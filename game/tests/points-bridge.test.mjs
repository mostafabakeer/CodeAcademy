// ============================================================
// اختبارات جسر النقاط (المرحلة 2) — بدون شبكة حقيقية أو قاعدة بيانات.
//   node --test game/tests/points-bridge.test.mjs
// تغطي:
//   1) تطابق دوال التوقيع/التحقق بين كود المنصة (pointsCore.ts) وكود اللعبة (points.js).
//   2) /api/internal/points/credit-gc: التحقق من HMAC، إنشاء/ربط الحساب، الإيداع،
//      التكرار (idempotency)، التعارض، الحساب المحظور، وصلاحيات الإدخال.
//   3) /api/wallet و /api/wallet/convert: الخصم ثم إضافة النقاط على المنصة،
//      الإرجاع التلقائي للكوينز عند فشل المنصة، وإعادة المحاولة بنفس المفتاح.
// ============================================================
import test from 'node:test';
import assert from 'node:assert/strict';
import { apiFetch, platformUsername } from '../worker/src/api.js';
import { signToken } from '../worker/src/auth.js';
import {
  GC_PER_POINT,
  MAX_POINTS_PER_TRANSFER,
  TRANSFER_ID_RE,
  PLATFORM_UID_RE,
  bridgeSecret,
  platformBase,
  parsePoints,
  buildGameTransferId,
  signBridge,
  verifyBridge,
  requestPlatformCredit,
} from '../worker/src/points.js';
// كود المنصة (Deno TypeScript) — Node 24 يشغّل الملف لأنه بلا استيرادات خارجية.
import * as core from '../../supabase/functions/_shared/pointsCore.ts';

const BRIDGE = 'points-bridge-secret-for-tests';
const FALLBACK = 'bridge-token-fallback-for-tests';
const JWT = 'game-jwt-secret-for-tests';

function jsonRes(data, status = 200) {
  const body = data === undefined ? '' : JSON.stringify(data);
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => body,
    json: async () => (body ? JSON.parse(body) : null),
  };
}

function withFetchRaw(t, handler) {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const u = typeof url === 'string' ? url : String(url.url || url);
    const method = String(init.method || 'GET').toUpperCase();
    const raw = typeof init.body === 'string' ? init.body : '';
    let body = null;
    try { body = raw ? JSON.parse(raw) : null; } catch { body = raw; }
    const headers = new Headers(init.headers || {});
    calls.push({ url: u, method, body, raw, headers });
    return handler(u, { method, body, raw, headers, init });
  };
  t.after(() => { globalThis.fetch = original; });
  return calls;
}

function apiRequest(env, path, { method = 'GET', token, body, headers = {} } = {}) {
  const req = new Request(`https://game.local/api${path}`, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return apiFetch(req, env, new URL(req.url));
}

async function signedInternal(env, payload, { secret = BRIDGE, ts = Date.now(), signRaw, rawOverride } = {}) {
  const raw = signRaw !== undefined ? signRaw : JSON.stringify(payload);
  const { ts: tsStr, sig } = await core.signPointsRequest(secret, raw, ts);
  const req = new Request('https://game.local/api/internal/points/credit-gc', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-points-ts': tsStr,
      'x-points-sig': sig,
    },
    body: rawOverride ? rawOverride(raw) : raw,
  });
  return apiFetch(req, env, new URL(req.url));
}

// ---------------------------------------------------------------------------
// عالم وهمي: Supabase REST + RPCs الخاصة باللعبة (نفس منطق 013_point_bridge.sql)
// ---------------------------------------------------------------------------
function makeWorld() {
  const state = {
    profiles: [],
    transfers: [],
    audit: [],
    failRpc: new Set(),
  };
  let seq = 0;
  const nowIso = () => new Date().toISOString();
  const findProfile = (id) => state.profiles.find((p) => p.id === id) || null;

  function rpc(name, args = {}) {
    if (state.failRpc.has(name)) return { __fail: 500 };
    if (name === 'bridge_credit_gc') {
      const { p_id: id, p_profile: pid, p_points: points, p_gc: gc } = args;
      const p = findProfile(pid);
      if (!p) return { ok: false, error: 'profile_not_found' };
      if (p.banned) return { ok: false, error: 'banned' };
      if (!Number.isInteger(points) || points < 1 || points > MAX_POINTS_PER_TRANSFER) {
        return { ok: false, error: 'invalid_points' };
      }
      if (gc !== points * 10) return { ok: false, error: 'invalid_gc' };
      const existing = state.transfers.find((t) => t.id === id);
      if (existing) {
        if (existing.profile_id !== pid || existing.points !== points || existing.gc !== gc || existing.from_side !== 'platform') {
          return { ok: false, error: 'transfer_conflict', coins: p.coins };
        }
        if (existing.status === 'completed') {
          return { ok: true, replay: true, id, points, gc, coins: p.coins };
        }
        return { ok: false, error: 'transfer_conflict', coins: p.coins };
      }
      p.coins += gc;
      state.transfers.push({
        id, profile_id: pid, from_side: 'platform', points, gc,
        status: 'completed', created_at: nowIso(), completed_at: nowIso(),
      });
      state.audit.push({ kind: 'points_convert_in', actor: pid, payload: { transfer: id, points, gc } });
      return { ok: true, replay: false, id, points, gc, coins: p.coins };
    }
    if (name === 'bridge_debit_gc') {
      const { p_profile: pid, p_id: id, p_points: points } = args;
      const p = findProfile(pid);
      if (!p) return { ok: false, error: 'profile_not_found' };
      if (p.banned) return { ok: false, error: 'banned' };
      if (!Number.isInteger(points) || points < 1 || points > MAX_POINTS_PER_TRANSFER) {
        return { ok: false, error: 'invalid_points' };
      }
      if (!TRANSFER_ID_RE.test(String(id || ''))) return { ok: false, error: 'invalid_transfer' };
      const gc = points * 10;
      const existing = state.transfers.find((t) => t.id === id);
      if (existing) {
        if (existing.profile_id !== pid || existing.points !== points || existing.from_side !== 'game') {
          return { ok: false, error: 'transfer_conflict', coins: p.coins };
        }
        if (existing.status === 'pending' || existing.status === 'completed') {
          return {
            ok: true, replay: true, pending: existing.status === 'pending',
            id, points, gc, coins: p.coins,
          };
        }
        return { ok: false, error: 'transfer_closed', coins: p.coins };
      }
      if (p.coins < gc) return { ok: false, error: 'insufficient_gc', coins: p.coins, gc };
      p.coins -= gc;
      state.transfers.push({
        id, profile_id: pid, from_side: 'game', points, gc,
        status: 'pending', created_at: nowIso(), completed_at: null,
      });
      state.audit.push({ kind: 'points_convert_out', actor: pid, payload: { transfer: id, points, gc } });
      return { ok: true, replay: false, pending: true, id, points, gc, coins: p.coins };
    }
    if (name === 'bridge_complete_transfer') {
      const tr = state.transfers.find((x) => x.id === args.p_id);
      if (!tr) return { ok: false, error: 'not_found' };
      if (tr.status === 'completed') return { ok: true, already: true };
      if (tr.status !== 'pending') return { ok: false, error: 'transfer_' + tr.status };
      tr.status = 'completed';
      tr.completed_at = nowIso();
      return { ok: true, already: false };
    }
    if (name === 'bridge_refund_gc') {
      const tr = state.transfers.find((x) => x.id === args.p_id);
      if (!tr) return { ok: false, error: 'not_found' };
      const p = findProfile(tr.profile_id);
      if (tr.status === 'refunded') return { ok: true, already: true, refunded: false, coins: p.coins };
      if (tr.status !== 'pending') return { ok: false, error: 'transfer_' + tr.status, coins: p.coins };
      p.coins += tr.gc;
      tr.status = 'refunded';
      tr.completed_at = nowIso();
      state.audit.push({ kind: 'points_refund', actor: tr.profile_id, payload: { transfer: tr.id, points: tr.points, gc: tr.gc } });
      return { ok: true, already: false, refunded: true, coins: p.coins };
    }
    return { ok: false, error: 'unknown_rpc_' + name };
  }

  function rest(u, method, body) {
    if (u.startsWith('http://sb.local/rest/v1/rpc/')) {
      const name = u.slice('http://sb.local/rest/v1/rpc/'.length);
      const out = rpc(name, body || {});
      if (out && out.__fail) return jsonRes({ message: 'boom' }, out.__fail);
      return jsonRes(out);
    }
    if (u.startsWith('http://sb.local/rest/v1/profiles')) {
      if (method === 'POST') {
        seq += 1;
        const row = {
          id: `00000000-0000-4000-9000-${String(seq).padStart(12, '0')}`,
          avatar: null, level: 1, xp: 0, coins: 0, kills: 0, deaths: 0, streak: 0,
          equipped_weapon: 'w_saber', max_hp: 100, banned: false,
          ...body,
          username_lower: String(body.username || '').toLowerCase(),
        };
        state.profiles.push(row);
        return jsonRes([row], 201);
      }
      if (method === 'PATCH') {
        const id = decodeURIComponent(u.split('id=eq.')[1] || '').split('&')[0];
        const p = findProfile(id);
        if (p) Object.assign(p, body);
        return jsonRes(p ? [p] : []);
      }
      const param = (key) => {
        const m = new RegExp(`[?&]${key}=eq\\.([^&]+)`).exec(u);
        return m ? decodeURIComponent(m[1]) : null;
      };
      const id = param('id');
      const uid = param('platform_uid');
      const lower = param('username_lower');
      return jsonRes(state.profiles.filter((p) =>
        (id === null || p.id === id) &&
        (uid === null || p.platform_uid === uid) &&
        (lower === null || String(p.username).toLowerCase() === lower)));
    }
    if (u.startsWith('http://sb.local/rest/v1/point_transfers')) {
      const m = /profile_id=eq\.([^&]+)/.exec(u);
      const pid = m ? decodeURIComponent(m[1]) : null;
      const rows = state.transfers.filter((t) => pid === null || t.profile_id === pid);
      return jsonRes([...rows].reverse());
    }
    if (u.startsWith('http://sb.local/rest/v1/audit')) {
      if (method === 'POST') state.audit.push(body);
      return jsonRes([], 201);
    }
    return jsonRes({ error: 'unexpected ' + method + ' ' + u }, 500);
  }

  return { state, rest, rpc };
}

function makeEnv(extra = {}) {
  return {
    POINTS_BRIDGE_SECRET: BRIDGE,
    BRIDGE_TOKEN: 'other-bridge-token',
    GAME_JWT_SECRET: JWT,
    PIN_PEPPER: 'pepper-for-tests',
    SUPABASE_URL: 'http://sb.local',
    SUPABASE_SERVICE_KEY: 'service-key',
    MAIN_ORIGIN: 'https://main.example',
    ...extra,
  };
}

function addProfile(world, overrides = {}) {
  const id = overrides.id || `00000000-0000-4000-a000-${String(world.state.profiles.length + 1).padStart(12, '0')}`;
  const row = {
    id,
    username: 'player' + world.state.profiles.length,
    grade: 11,
    coins: 0,
    banned: false,
    platform_uid: null,
    display_name: null,
    ...overrides,
  };
  world.state.profiles.push(row);
  return row;
}

/** محاكي المنصة لاستدعاء /api/internal/points/credit (يتحقق من نفس توقيع pointsCore). */
function makePlatformSim() {
  const balances = new Map();
  const transfers = new Map();
  const sim = {
    mode: 'ok', // ok | throw | error | blocked | missing | conflict | bad_auth | unconfigured | lost
    calls: [],
    balances,
    transfers,
    handler: async (u, { raw, headers }) => {
      sim.calls.push({ u, raw, headers });
      if (u !== 'https://main.example/api/internal/points/credit') return jsonRes({ ok: false, error: 'bad_route' }, 404);
      if (sim.mode === 'bad_auth') return jsonRes({ ok: false, error: 'bad_signature' }, 401);
      if (sim.mode === 'unconfigured') return jsonRes({ ok: false, error: 'bridge_not_configured' }, 503);
      if (sim.mode === 'throw') throw new Error('network down');
      if (sim.mode === 'error') return jsonRes({ ok: false, error: 'server' }, 500);
      if (sim.mode === 'blocked') return jsonRes({ ok: false, error: 'blocked' }, 403);
      if (sim.mode === 'missing') return jsonRes({ ok: false, error: 'user_not_found' }, 404);
      if (sim.mode === 'conflict') return jsonRes({ ok: false, error: 'transfer_conflict' }, 409);

      const valid = await core.verifyPointsRequest(
        BRIDGE, raw, headers.get('x-points-ts'), headers.get('x-points-sig'),
      );
      if (!valid) return jsonRes({ ok: false, error: 'bad_signature' }, 401);
      const body = JSON.parse(raw);
      const prev = transfers.get(body.transferId);
      if (prev) {
        if (prev.uid !== body.uid || prev.points !== body.points) {
          return jsonRes({ ok: false, error: 'transfer_conflict' }, 409);
        }
        return jsonRes({ ok: true, replay: true, balance: balances.get(body.uid) || 0 });
      }
      if (!Number.isInteger(body.points) || body.gc !== body.points * 10) {
        return jsonRes({ ok: false, error: 'invalid_gc' }, 400);
      }
      transfers.set(body.transferId, { uid: body.uid, points: body.points, gc: body.gc });
      const balance = (balances.get(body.uid) || 0) + body.points;
      balances.set(body.uid, balance);
      // محاكاة «المنصة سجّلت النقاط لكن الرد ضاع في الشبكة».
      if (sim.mode === 'lost') {
        sim.mode = 'ok';
        throw new Error('response lost after commit');
      }
      return jsonRes({ ok: true, replay: false, balance });
    },
  };
  return sim;
}

function wire(t, world, platform) {
  return withFetchRaw(t, async (u, info) => {
    if (u.startsWith('http://sb.local/')) return world.rest(u, info.method, info.body);
    if (platform && u.startsWith('https://main.example/')) return platform.handler(u, info);
    return jsonRes({ error: 'unexpected fetch ' + info.method + ' ' + u }, 500);
  });
}

// ===========================================================================
// 1) دوال مساعدة + تطابق التوقيع بين المنصة واللعبة
// ===========================================================================
test('points helpers: parsePoints و buildGameTransferId و bridgeSecret و platformBase', () => {
  assert.equal(GC_PER_POINT, 10);
  assert.equal(GC_PER_POINT, core.GC_PER_POINT);
  assert.equal(MAX_POINTS_PER_TRANSFER, 1_000_000);
  assert.equal(MAX_POINTS_PER_TRANSFER, core.MAX_POINTS_PER_TRANSFER);

  assert.equal(parsePoints(1), 1);
  assert.equal(parsePoints(1_000_000), 1_000_000);
  assert.equal(parsePoints('7'), 7);
  assert.equal(parsePoints(' 12 '), 12);
  for (const bad of [0, -1, 1.5, 1_000_001, '0', '-3', '1.5', 'abc', '', null, undefined, NaN, Infinity, {}, []]) {
    assert.equal(parsePoints(bad), null, 'parsePoints يرفض: ' + String(bad));
    assert.equal(core.parsePoints(bad), null, 'core.parsePoints يرفض: ' + String(bad));
  }

  assert.equal(buildGameTransferId('client-key-01'), 'g:client-key-01');
  assert.equal(buildGameTransferId('  spaced-key-1  '), 'g:spaced-key-1');
  assert.match(buildGameTransferId(undefined), /^g:[0-9a-f-]{36}$/);
  assert.equal(buildGameTransferId('short'), null, 'مفتاح أقل من 6 أحرف');
  assert.equal(buildGameTransferId('bad key!'), null, 'رموز غير مسموحة');
  assert.equal(buildGameTransferId('x'.repeat(61)), null, 'أطول من 60');
  assert.equal(buildGameTransferId(123), null);

  assert.equal(bridgeSecret({ POINTS_BRIDGE_SECRET: 'a', BRIDGE_TOKEN: 'b' }), 'a');
  assert.equal(bridgeSecret({ BRIDGE_TOKEN: 'b' }), 'b');
  assert.equal(bridgeSecret({}), '');
  assert.equal(platformBase({}), 'https://codeacademy2.drcode.workers.dev');
  assert.equal(platformBase({ MAIN_ORIGIN: 'https://main.example/' }), 'https://main.example');
  assert.ok(PLATFORM_UID_RE.test('abc_1'));
  assert.ok(PLATFORM_UID_RE.test('501'));
  assert.equal(PLATFORM_UID_RE.test('has space'), false);
  assert.equal(PLATFORM_UID_RE.test(''), false);
  assert.equal(PLATFORM_UID_RE.test('x'.repeat(41)), false);
});

test('قاعدة نقاط الامتحان: كل 10% = نقطة بحد أقصى 10 (نفس قاعدة SQL)', () => {
  const cases = [[0, 0], [5, 0], [9, 0], [10, 1], [19, 1], [20, 2], [55, 5], [89, 8], [90, 9], [99, 9], [100, 10], [120, 10], [-20, 0]];
  for (const [score, expected] of cases) assert.equal(core.examAwardForScore(score), expected, `score ${score}`);
  assert.equal(core.examAwardForScore(NaN), 0);
});

test('توقيع الجسر متطابق بين كود المنصة (pointsCore) وكود اللعبة (points.js)', async (t) => {
  const raw = JSON.stringify({ transferId: 'g:abc-123', uid: '555', points: 3, gc: 30 });
  const now = 1_800_000_000_000;

  // المنصة توقّع → اللعبة تتحقق
  const fromPlatform = await core.signPointsRequest(BRIDGE, raw, now);
  assert.equal(await verifyBridge(BRIDGE, raw, fromPlatform.ts, fromPlatform.sig, now + 1000), true);
  assert.equal(await verifyBridge(BRIDGE, raw + ' ', fromPlatform.ts, fromPlatform.sig, now + 1000), false, 'أي تغيير في الجسم يبطل التوقيع');
  assert.equal(await verifyBridge('wrong-secret', raw, fromPlatform.ts, fromPlatform.sig, now + 1000), false);
  assert.equal(await verifyBridge(BRIDGE, raw, fromPlatform.ts, fromPlatform.sig, now + 6 * 60_000), false, 'طابع زمني أقدم من 5 دقائق');
  assert.equal(await verifyBridge(BRIDGE, raw, String(now + 6 * 60_000), fromPlatform.sig, now), false, 'طابع مستقبلي');
  assert.equal(await verifyBridge('', raw, fromPlatform.ts, fromPlatform.sig, now), false);
  assert.equal(await verifyBridge(BRIDGE, raw, 'abc', fromPlatform.sig, now), false);

  // اللعبة توقّع → المنصة تتحقق
  const fromGame = await signBridge(BRIDGE, raw, now);
  assert.equal(await core.verifyPointsRequest(BRIDGE, raw, fromGame.ts, fromGame.sig, now + 1000), true);
  assert.equal(await core.verifyPointsRequest(BRIDGE, raw + 'x', fromGame.ts, fromGame.sig, now + 1000), false);
  assert.equal(await core.verifyPointsRequest('wrong-secret', raw, fromGame.ts, fromGame.sig, now + 1000), false);
  assert.equal(await core.verifyPointsRequest(BRIDGE, raw, fromGame.ts, fromGame.sig, now + 6 * 60_000), false);
  assert.deepEqual(fromPlatform, fromGame, 'نفس الخوارزمية بالضبط');

  // requestPlatformCredit يرسل الجسم الخام + الترويسات الموقعة لنفس النقطة
  const calls = withFetchRaw(t, (u, { raw: sentRaw }) => jsonRes({ ok: true, balance: 9, replay: false }));
  const res = await requestPlatformCredit({ POINTS_BRIDGE_SECRET: BRIDGE, MAIN_ORIGIN: 'https://main.example' }, { transferId: 'g:abc-123', uid: '555', points: 3, gc: 30 });
  assert.equal(res.ok, true);
  assert.equal(res.balance, 9);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://main.example/api/internal/points/credit');
  assert.equal(
    await core.verifyPointsRequest(BRIDGE, calls[0].raw, calls[0].headers.get('x-points-ts'), calls[0].headers.get('x-points-sig')),
    true,
  );
  assert.deepEqual(JSON.parse(calls[0].raw), { transferId: 'g:abc-123', uid: '555', points: 3, gc: 30 });

  // بدون سر → bridge_not_configured بدون أي اتصال
  const noSecret = await requestPlatformCredit({}, { transferId: 'g:abc-123', uid: '555', points: 1, gc: 10 });
  assert.equal(noSecret.ok, false);
  assert.equal(noSecret.error, 'bridge_not_configured');
});

// ===========================================================================
// 2) /api/internal/points/credit-gc (المنصة → اللعبة)
// ===========================================================================
test('/internal/points/credit-gc: إيداع الكوينز، ربط الحساب تلقائيًا، والتكرار لا يضاعف الرصيد', async (t) => {
  const world = makeWorld();
  const calls = wire(t, world);
  const env = makeEnv();

  const payload = { transferId: 'p:client-key-001', uid: '501', points: 5, gc: 50, name: 'أحمد علي', grade: '12' };
  const r1 = await signedInternal(env, payload);
  assert.equal(r1.status, 200);
  const d1 = await r1.json();
  assert.equal(d1.ok, true);
  assert.equal(d1.replay, false);
  assert.equal(d1.coins, 50);
  assert.equal(d1.created, true);
  assert.equal(world.state.profiles.length, 1);
  const profile = world.state.profiles[0];
  assert.equal(d1.profileId, profile.id);
  assert.equal(profile.platform_uid, '501');
  assert.equal(profile.coins, 50);
  assert.equal(profile.grade, 12);
  assert.equal(profile.username, await platformUsername(env, '501'));
  assert.equal(world.state.transfers.length, 1);
  assert.equal(world.state.transfers[0].status, 'completed');
  assert.equal(world.state.transfers[0].from_side, 'platform');
  assert.equal(world.state.audit.filter((a) => a.kind === 'points_convert_in').length, 1);
  assert.ok(calls.every((c) => !c.url.startsWith('https://main.example')), 'لا يستدعي المنصة');

  // نفس العملية مرة تانية → replay بدون إيداع مضاعف ولا حساب جديد
  const r2 = await signedInternal(env, payload);
  assert.equal(r2.status, 200);
  const d2 = await r2.json();
  assert.equal(d2.ok, true);
  assert.equal(d2.replay, true);
  assert.equal(d2.coins, 50);
  assert.equal(d2.created, false);
  assert.equal(world.state.profiles.length, 1);
  assert.equal(world.state.transfers.length, 1);
  assert.equal(profile.coins, 50);

  // عملية تانية لنفس الطالب → نفس الحساب (بدون إنشاء جديد) والرصيد يتراكم
  const d3 = await (await signedInternal(env, { ...payload, transferId: 'p:client-key-002', points: 2, gc: 20 })).json();
  assert.equal(d3.ok, true);
  assert.equal(d3.replay, false);
  assert.equal(d3.created, false);
  assert.equal(d3.profileId, profile.id);
  assert.equal(d3.coins, 70);
  assert.equal(world.state.profiles.length, 1);
  assert.equal(profile.coins, 70);

  // نفس المعرّف بقيمة مختلفة → تعارض ولا يتغير الرصيد
  const conflict = await signedInternal(env, { ...payload, points: 6, gc: 60 });
  assert.equal(conflict.status, 409);
  assert.equal((await conflict.json()).error, 'transfer_conflict');
  assert.equal(profile.coins, 70);
});

test('/internal/points/credit-gc: يرفض التوقيع الغلط/القديم والحساب المحظور والمدخلات غير الصالحة', async (t) => {
  const world = makeWorld();
  wire(t, world);
  const env = makeEnv();
  const payload = { transferId: 'p:valid-key-001', uid: '601', points: 1, gc: 10, name: 'سارة', grade: 10 };

  // سر غلط / جسم معدّل بعد التوقيع / طابع قديم / طابع مستقبلي → 401 بدون أي كتابة
  assert.equal((await signedInternal(env, payload, { secret: 'not-the-secret' })).status, 401);
  assert.equal((await signedInternal(env, payload, { rawOverride: (raw) => raw.replace('"points":1', '"points":9') })).status, 401);
  assert.equal((await signedInternal(env, payload, { ts: Date.now() - 6 * 60_000 })).status, 401);
  assert.equal((await signedInternal(env, payload, { ts: Date.now() + 6 * 60_000 })).status, 401);
  assert.equal(world.state.profiles.length, 0);
  assert.equal(world.state.transfers.length, 0);

  // جسم ليس JSON صالحًا لكن موقّع → 400
  const badJson = await signedInternal(env, payload, { signRaw: 'not-json' });
  assert.equal(badJson.status, 400);
  assert.equal((await badJson.json()).error, 'bad_request');

  // تحقق من صحة المدخلات
  const cases = [
    [{ ...payload, transferId: 'short' }, 400, 'bad_request'],
    [{ ...payload, transferId: 'p:has space' }, 400, 'bad_request'],
    [{ ...payload, uid: 'a b' }, 400, 'bad_request'],
    [{ ...payload, uid: '' }, 400, 'bad_request'],
    [{ ...payload, points: 0, gc: 0 }, 400, 'invalid_points'],
    [{ ...payload, points: 1.5, gc: 15 }, 400, 'invalid_points'],
    [{ ...payload, points: 1_000_001, gc: 10_000_010 }, 400, 'invalid_points'],
    [{ ...payload, gc: 11 }, 400, 'invalid_gc'],
    [{ ...payload, gc: '10' }, 400, 'invalid_gc'],
    [{ ...payload, gc: 100 }, 400, 'invalid_gc'],
  ];
  for (const [body, status, error] of cases) {
    const res = await signedInternal(env, body);
    assert.equal(res.status, status, JSON.stringify(body));
    assert.equal((await res.json()).error, error, JSON.stringify(body));
  }
  assert.equal(world.state.profiles.length, 0);
  assert.equal(world.state.transfers.length, 0);

  // حساب محظور → 403 banned بدون إنشاء عملية
  const bannedUsername = await platformUsername(env, '602');
  world.state.profiles.push({
    id: '00000000-0000-4000-b000-000000000001', username: bannedUsername, username_lower: bannedUsername.toLowerCase(),
    grade: 11, coins: 5, banned: true, platform_uid: '602', display_name: 'محظور',
  });
  const banned = await signedInternal(env, { ...payload, transferId: 'p:banned-key-01', uid: '602' });
  assert.equal(banned.status, 403);
  assert.equal((await banned.json()).error, 'banned');
  assert.equal(world.state.profiles.length, 1);
  assert.equal(world.state.profiles[0].coins, 5);
  assert.equal(world.state.transfers.length, 0);
});

test('/internal/points/credit-gc: السر المشترك يرجع لـ BRIDGE_TOKEN، وبدون أي سر → 503', async (t) => {
  const world = makeWorld();
  wire(t, world);

  // POINTS_BRIDGE_SECRET غير مضبوط → يستخدم BRIDGE_TOKEN
  const envFallback = makeEnv({ POINTS_BRIDGE_SECRET: '', BRIDGE_TOKEN: FALLBACK });
  const payload = { transferId: 'p:fallback-key-1', uid: '701', points: 2, gc: 20, name: 'ليلى', grade: '11' };
  const ok = await signedInternal(envFallback, payload, { secret: FALLBACK });
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).coins, 20);

  // بدون السرين معًا → 503
  const envNone = makeEnv({ POINTS_BRIDGE_SECRET: '', BRIDGE_TOKEN: '' });
  const none = await signedInternal(envNone, { ...payload, transferId: 'p:nosecret-key-1' }, { secret: 'anything' });
  assert.equal(none.status, 503);
  assert.equal((await none.json()).error, 'bridge_not_configured');
  assert.equal(world.state.profiles.length, 1);
});

// ===========================================================================
// 3) /api/wallet + /api/wallet/convert (اللعبة → المنصة)
// ===========================================================================
test('/api/wallet: يرجع رصيد الكوينز وحالة الربط وآخر العمليات، ويحتاج جلسة صالحة', async (t) => {
  const world = makeWorld();
  wire(t, world);
  const env = makeEnv();
  const p = addProfile(world, { coins: 120, platform_uid: '801' });
  world.state.transfers.push(
    { id: 'p:older-key-01', profile_id: p.id, from_side: 'platform', points: 3, gc: 30, status: 'completed', created_at: '2026-01-01T00:00:00.000Z', completed_at: '2026-01-01T00:00:01.000Z' },
    { id: 'g:newer-key-01', profile_id: p.id, from_side: 'game', points: 2, gc: 20, status: 'pending', created_at: '2026-01-02T00:00:00.000Z', completed_at: null },
  );
  const token = await signToken({ pid: p.id, name: 'لاعب' }, JWT);

  const unauth = await apiRequest(env, '/wallet');
  assert.equal(unauth.status, 401);
  assert.equal((await unauth.json()).error, 'unauthorized');

  const res = await apiRequest(env, '/wallet', { token });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.ok, true);
  assert.equal(data.coins, 120);
  assert.equal(data.linked, true);
  assert.deepEqual(data.rate, { gcPerPoint: 10 });
  assert.equal(data.transfers.length, 2);
  assert.equal(data.transfers[0].id, 'g:newer-key-01');
  assert.equal(data.transfers[0].from, 'game');
  assert.equal(data.transfers[0].points, 2);
  assert.equal(data.transfers[0].gc, 20);
  assert.equal(data.transfers[0].status, 'pending');
  assert.equal(data.transfers[0].completedAt, null);
  assert.equal(data.transfers[1].from, 'platform');
  assert.equal(data.transfers[1].completedAt, '2026-01-01T00:00:01.000Z');

  // حساب غير مربوط بالمنصة
  const unlinked = addProfile(world, { coins: 40, platform_uid: null });
  const token2 = await signToken({ pid: unlinked.id, name: 'قديم' }, JWT);
  const d2 = await (await apiRequest(env, '/wallet', { token: token2 })).json();
  assert.equal(d2.ok, true);
  assert.equal(d2.coins, 40);
  assert.equal(d2.linked, false);
  assert.deepEqual(d2.transfers, []);

  // حساب محظور → 403
  p.banned = true;
  const banned = await apiRequest(env, '/wallet', { token });
  assert.equal(banned.status, 403);
  assert.equal((await banned.json()).error, 'banned');
});

test('/wallet/convert: يخصم الكوينز، يضيف النقاط على المنصة بتوقيع صحيح، وإعادة نفس المفتاح لا تخصم مرتين', async (t) => {
  const world = makeWorld();
  const platform = makePlatformSim();
  const calls = wire(t, world, platform);
  const env = makeEnv();
  const p = addProfile(world, { coins: 100, platform_uid: '901' });
  const token = await signToken({ pid: p.id, name: 'لاعب' }, JWT);

  const res = await apiRequest(env, '/wallet/convert', { method: 'POST', token, body: { points: 3, idempotencyKey: 'retry-key-001' } });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.ok, true);
  assert.equal(data.replay, false);
  assert.equal(data.points, 3);
  assert.equal(data.gc, 30);
  assert.equal(data.coins, 70);
  assert.equal(data.platformBalance, 3);

  // الحالة المحلية: خصم مرة واحدة + عملية مكتملة + تدقيق
  assert.equal(p.coins, 70);
  assert.equal(world.state.transfers.length, 1);
  assert.equal(world.state.transfers[0].id, 'g:retry-key-001');
  assert.equal(world.state.transfers[0].status, 'completed');
  assert.equal(world.state.transfers[0].from_side, 'game');
  assert.equal(world.state.audit.filter((a) => a.kind === 'points_convert_out').length, 1);

  // المنصة استلمت طلبًا واحدًا موقّعًا بالجسم الصحيح (المحاكي نفسه يتحقق من HMAC)
  assert.equal(platform.calls.length, 1);
  assert.equal(platform.calls[0].u, 'https://main.example/api/internal/points/credit');
  assert.deepEqual(JSON.parse(platform.calls[0].raw), { transferId: 'g:retry-key-001', uid: '901', points: 3, gc: 30 });
  assert.equal(platform.balances.get('901'), 3);

  // إعادة نفس المفتاح بعد النجاح → replay بدون أي خصم أو اتصال جديد بالمنصة
  const replay = await apiRequest(env, '/wallet/convert', { method: 'POST', token, body: { points: 3, idempotencyKey: 'retry-key-001' } });
  assert.equal(replay.status, 200);
  const rd = await replay.json();
  assert.equal(rd.ok, true);
  assert.equal(rd.replay, true);
  assert.equal(rd.coins, 70);
  assert.equal(p.coins, 70);
  assert.equal(platform.calls.length, 1);
  assert.equal(platform.balances.get('901'), 3);

  // نفس المفتاح بعدد نقاط مختلف → تعارض
  const conflict = await apiRequest(env, '/wallet/convert', { method: 'POST', token, body: { points: 4, idempotencyKey: 'retry-key-001' } });
  assert.equal(conflict.status, 409);
  assert.equal((await conflict.json()).error, 'transfer_conflict');
  assert.equal(p.coins, 70);
  assert.equal(platform.calls.length, 1);

  // عملية جديدة بمفتاح جديد → تكمل عادي (رصيد 70 يكفي 5 نقاط = 50 كوينز)
  const second = await apiRequest(env, '/wallet/convert', { method: 'POST', token, body: { points: 5 } });
  assert.equal(second.status, 200);
  const sd = await second.json();
  assert.equal(sd.ok, true);
  assert.equal(sd.gc, 50);
  assert.equal(sd.coins, 20);
  assert.equal(platform.balances.get('901'), 8);
  assert.match(JSON.parse(platform.calls[1].raw).transferId, /^g:[0-9a-f-]{36}$/);
  assert.ok(calls.some((c) => c.url.includes('/rpc/bridge_debit_gc')));
});

test('/wallet/convert: يرفض الحساب غير المرتبط والمدخلات والرصيد غير الكافي قبل أي خصم', async (t) => {
  const world = makeWorld();
  const platform = makePlatformSim();
  wire(t, world, platform);
  const env = makeEnv();

  const unlinked = addProfile(world, { coins: 500, platform_uid: null });
  const t1 = await signToken({ pid: unlinked.id, name: 'قديم' }, JWT);
  const r1 = await apiRequest(env, '/wallet/convert', { method: 'POST', token: t1, body: { points: 1, idempotencyKey: 'valid-key-001' } });
  assert.equal(r1.status, 403);
  assert.equal((await r1.json()).error, 'platform_required');
  assert.equal(unlinked.coins, 500);
  assert.equal(world.state.transfers.length, 0);

  const p = addProfile(world, { coins: 25, platform_uid: '902' });
  const token = await signToken({ pid: p.id, name: 'لاعب' }, JWT);

  const insufficient = await apiRequest(env, '/wallet/convert', { method: 'POST', token, body: { points: 3, idempotencyKey: 'valid-key-002' } });
  assert.equal(insufficient.status, 400);
  assert.deepEqual(await insufficient.json(), { ok: false, error: 'insufficient_gc', coins: 25, gc: 30 });
  assert.equal(p.coins, 25);

  const invalidCases = [
    [{ points: 0, idempotencyKey: 'valid-key-003' }, 400, 'invalid_points'],
    [{ points: -2, idempotencyKey: 'valid-key-003' }, 400, 'invalid_points'],
    [{ points: 1.5, idempotencyKey: 'valid-key-003' }, 400, 'invalid_points'],
    [{ points: 1_000_001, idempotencyKey: 'valid-key-003' }, 400, 'invalid_points'],
    [{ points: 1, idempotencyKey: 'bad key!' }, 400, 'invalid_transfer'],
    [{ points: 1, idempotencyKey: 'short' }, 400, 'invalid_transfer'],
    [{ points: 1, idempotencyKey: 77 }, 400, 'invalid_transfer'],
  ];
  for (const [body, status, error] of invalidCases) {
    const res = await apiRequest(env, '/wallet/convert', { method: 'POST', token, body });
    assert.equal(res.status, status, JSON.stringify(body));
    assert.equal((await res.json()).error, error, JSON.stringify(body));
  }
  assert.equal(p.coins, 25);
  assert.equal(world.state.transfers.length, 0);
  assert.equal(platform.calls.length, 0);
});

test('/wallet/convert: رفض المنصة القاطع (حظر/غير موجود/تعارض/توقيع/غير مهيأ) يرجّع الكوينز تلقائيًا ويقفل المفتاح', async (t) => {
  const cases = [
    ['blocked', 403, 'platform_blocked'],
    ['missing', 404, 'platform_account_missing'],
    ['conflict', 409, 'transfer_conflict'],
    ['bad_auth', 502, 'platform_unreachable'],
    ['unconfigured', 502, 'platform_unreachable'],
  ];
  for (const [mode, status, error] of cases) {
    const world = makeWorld();
    const platform = makePlatformSim();
    platform.mode = mode;
    wire(t, world, platform);
    const env = makeEnv();
    const p = addProfile(world, { coins: 100, platform_uid: '903' });
    const token = await signToken({ pid: p.id, name: 'لاعب' }, JWT);

    const res = await apiRequest(env, '/wallet/convert', { method: 'POST', token, body: { points: 2, idempotencyKey: 'fail-key-001' } });
    assert.equal(res.status, status, mode);
    const data = await res.json();
    assert.equal(data.ok, false, mode);
    assert.equal(data.error, error, mode);
    assert.equal(data.refunded, true, mode);
    assert.equal(data.pending, false, mode);
    assert.equal(data.coins, 100, mode);

    // الكوينز رجعت كاملة، والعملية اتقفلت كمرتجعة مع تدقيق
    assert.equal(p.coins, 100, mode);
    assert.equal(world.state.transfers.length, 1, mode);
    assert.equal(world.state.transfers[0].status, 'refunded', mode);
    assert.equal(world.state.audit.filter((a) => a.kind === 'points_convert_out').length, 1, mode);
    assert.equal(world.state.audit.filter((a) => a.kind === 'points_refund').length, 1, mode);
    assert.equal(platform.calls.length, 1, mode);
    assert.equal(platform.balances.get('903') || 0, 0, mode + ': النقاط لم تُضف');

    // إعادة استخدام نفس المفتاح بعد الإرجاع → transfer_closed بدون خصم جديد أو اتصال جديد
    platform.mode = 'ok';
    const replay = await apiRequest(env, '/wallet/convert', { method: 'POST', token, body: { points: 2, idempotencyKey: 'fail-key-001' } });
    assert.equal(replay.status, 409, mode + ' replay');
    assert.equal((await replay.json()).error, 'transfer_closed', mode + ' replay');
    assert.equal(p.coins, 100, mode + ' replay');
    assert.equal(platform.calls.length, 1, mode + ' replay');
    assert.equal(world.state.transfers.length, 1, mode + ' replay');
  }
});

test('/wallet/convert: فشل غامض (انقطاع شبكة/5xx/رد ضائع) لا يرجّع الكوينز ولا يضاعف النقاط — يفضل pending والمحاولة بنفس المفتاح تكمّل مرة واحدة', async (t) => {
  // 'throw': الطلب لم يصل للمنصة. 'error': المنصة ردت 500. 'lost': المنصة سجّلت النقاط لكن الرد ضاع.
  for (const mode of ['throw', 'error', 'lost']) {
    const world = makeWorld();
    const platform = makePlatformSim();
    platform.mode = mode;
    wire(t, world, platform);
    const env = makeEnv();
    const p = addProfile(world, { coins: 100, platform_uid: '906' });
    const token = await signToken({ pid: p.id, name: 'لاعب' }, JWT);

    const first = await apiRequest(env, '/wallet/convert', { method: 'POST', token, body: { points: 2, idempotencyKey: 'ambiguous-key-1' } });
    assert.equal(first.status, 502, mode);
    const d1 = await first.json();
    assert.equal(d1.ok, false, mode);
    assert.equal(d1.error, 'platform_unreachable', mode);
    assert.equal(d1.refunded, false, mode);
    assert.equal(d1.pending, true, mode);
    assert.equal(d1.coins, 80, mode);

    // الكوينز لسه مخصومة والعملية pending بدون أي إرجاع تلقائي (ممكن المنصة تكون أضافت النقاط فعلًا)
    assert.equal(p.coins, 80, mode);
    assert.equal(world.state.transfers.length, 1, mode);
    assert.equal(world.state.transfers[0].status, 'pending', mode);
    assert.equal(world.state.audit.filter((a) => a.kind === 'points_convert_out').length, 1, mode);
    assert.equal(world.state.audit.filter((a) => a.kind === 'points_refund').length, 0, mode);
    assert.equal(platform.calls.length, 1, mode);
    assert.equal(platform.balances.get('906') || 0, mode === 'lost' ? 2 : 0, mode);

    // إعادة المحاولة بنفس المفتاح بعد رجوع الخدمة: تكتمل العملية مرة واحدة بالضبط
    platform.mode = 'ok';
    const retry = await apiRequest(env, '/wallet/convert', { method: 'POST', token, body: { points: 2, idempotencyKey: 'ambiguous-key-1' } });
    assert.equal(retry.status, 200, mode);
    const d2 = await retry.json();
    assert.equal(d2.ok, true, mode);
    assert.equal(d2.points, 2, mode);
    assert.equal(d2.gc, 20, mode);
    assert.equal(d2.coins, 80, mode + ': مفيش خصم تاني');
    assert.equal(d2.platformBalance, 2, mode);
    assert.equal(p.coins, 80, mode);
    assert.equal(world.state.transfers.length, 1, mode);
    assert.equal(world.state.transfers[0].status, 'completed', mode);
    assert.equal(platform.calls.length, 2, mode);
    assert.equal(platform.transfers.size, 1, mode);
    assert.equal(platform.balances.get('906'), 2, mode + ': النقاط اتضافت مرة واحدة بالضبط');
    assert.equal(world.state.audit.filter((a) => a.kind === 'points_convert_out').length, 1, mode);
    assert.equal(world.state.audit.filter((a) => a.kind === 'points_refund').length, 0, mode);

    // أي محاولة تانية بنفس المفتاح بعد الاكتمال → replay بدون أي خصم أو اتصال جديد
    const third = await apiRequest(env, '/wallet/convert', { method: 'POST', token, body: { points: 2, idempotencyKey: 'ambiguous-key-1' } });
    assert.equal(third.status, 200, mode);
    assert.equal((await third.json()).replay, true, mode);
    assert.equal(p.coins, 80, mode);
    assert.equal(platform.calls.length, 2, mode);
  }
});

test('/wallet/convert: لو الإرجاع نفسه فشل بعد رفض قاطع، العملية تفضل pending والرد refunded=false وإعادة المحاولة بنفس المفتاح تصلحها', async (t) => {
  const world = makeWorld();
  const platform = makePlatformSim();
  platform.mode = 'missing';
  wire(t, world, platform);
  const env = makeEnv();
  const p = addProfile(world, { coins: 100, platform_uid: '904' });
  const token = await signToken({ pid: p.id, name: 'لاعب' }, JWT);

  world.state.failRpc.add('bridge_refund_gc');
  const res = await apiRequest(env, '/wallet/convert', { method: 'POST', token, body: { points: 2, idempotencyKey: 'refund-fail-001' } });
  assert.equal(res.status, 404);
  const data = await res.json();
  assert.equal(data.ok, false);
  assert.equal(data.error, 'platform_account_missing');
  assert.equal(data.refunded, false, 'لا يدّعي أن الإرجاع نجح');
  assert.equal(data.pending, true);
  assert.equal(data.coins, 80, 'الكوينز لسه مخصومة');
  assert.equal(p.coins, 80);
  assert.equal(world.state.transfers[0].status, 'pending');

  // بعد رجوع الخدمة: نفس المفتاح يكمل التحويل (pending → platform يضيف النقاط → completed) بدون خصم تاني
  world.state.failRpc.delete('bridge_refund_gc');
  platform.mode = 'ok';
  const retry = await apiRequest(env, '/wallet/convert', { method: 'POST', token, body: { points: 2, idempotencyKey: 'refund-fail-001' } });
  assert.equal(retry.status, 200);
  const rd = await retry.json();
  assert.equal(rd.ok, true);
  assert.equal(rd.replay, false);
  assert.equal(rd.points, 2);
  assert.equal(rd.gc, 20);
  assert.equal(rd.coins, 80, 'مفيش خصم تاني');
  assert.equal(rd.platformBalance, 2);
  assert.equal(p.coins, 80);
  assert.equal(world.state.transfers.length, 1);
  assert.equal(world.state.transfers[0].status, 'completed');
  assert.equal(platform.balances.get('904'), 2);
});
