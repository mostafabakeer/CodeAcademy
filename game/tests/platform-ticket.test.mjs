// ============================================================
// اختبارات جسر المنصة ← اللعبة (Phase 4a) — بدون شبكة حقيقية.
//   node --test game/tests/platform-ticket.test.mjs
// تغطي:
//   1) المنصة (src/worker.js): gamePlayLink يوقّع تذكرة لعب قصيرة العمر
//      (أو يرجع للمسار الاحتياطي لو BRIDGE_TOKEN غير مضبوط).
//   2) اللعبة (game/worker/src/api.js): playTicketData / platformUsername.
//   3) مسار /api/auth/platform كاملًا مع Supabase REST وهمي في الذاكرة:
//      إنشاء حساب لأول مرة، إعادة الاستخدام لنفس الطالب، رفض التذكرة التالفة،
//      منع الحساب الموقوف، وأن /api/register بالـ PIN لا يستطيع ادعاء الحساب.
// ============================================================
import test from 'node:test';
import assert from 'node:assert/strict';
import { gamePlayLink } from '../../src/worker.js';
import {
  playTicketData,
  platformUsername,
  apiFetch,
  normalizeDisplayName,
  isValidDisplayName,
  isReservedDisplayName,
} from '../worker/src/api.js';
import { verifyToken, readCookie } from '../worker/src/auth.js';
import { hmacSign, textToB64url } from '../worker/src/admin.js';

const BRIDGE = 'bridge-secret-for-tests';
const JWT = 'game-jwt-secret-for-tests';
const NOW = Date.now();

function jsonRes(data, status = 200) {
  const body = data === undefined ? '' : JSON.stringify(data);
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => body,
    json: async () => (body ? JSON.parse(body) : null),
  };
}

async function signTicket(payload, secret = BRIDGE) {
  const part = textToB64url(JSON.stringify(payload));
  return `${part}.${await hmacSign(secret, part)}`;
}

async function withFetch(t, handler) {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const u = typeof url === 'string' ? url : String(url.url || url);
    const method = String(init.method || 'GET').toUpperCase();
    let body = init.body;
    try { body = body ? JSON.parse(body) : null; } catch { /* keep raw */ }
    calls.push({ url: u, method, body, headers: init.headers });
    return handler(u, { method, body, init });
  };
  t.after(() => { globalThis.fetch = original; });
  return calls;
}

// ---------------------------------------------------------------- المنصة
test('gamePlayLink: يوقّع تذكرة لعب صالحة من جلسة الطالب (BRIDGE_TOKEN على المنصة)', async (t) => {
  const calls = await withFetch(t, (u) => {
    if (u.endsWith('/auth/me')) {
      return jsonRes({ user: { id: 42, role: 'student', fullName: 'أحمد علي', grade: '12', blocked: false } });
    }
    return jsonRes({ error: 'unexpected' }, 500);
  });
  const req = new Request('https://site.example/api/game/play-ticket', { headers: { cookie: 'dr_code_token=abc' } });
  const res = await gamePlayLink(req, { GAME_ORIGIN: 'https://game.example/', BRIDGE_TOKEN: BRIDGE });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.ok, true);
  assert.ok(data.url.startsWith('https://game.example/?pt='));
  assert.ok(data.expiresIn > 0 && data.expiresIn <= 90);
  // نادينا /auth/me مع كوكي الطالب نفسه
  assert.equal(calls.length, 1);
  assert.ok(calls[0].url.endsWith('/auth/me'));
  assert.equal(calls[0].headers.cookie, 'dr_code_token=abc');
  // اللعبة تقبل التذكرة
  const pt = new URL(data.url).searchParams.get('pt');
  const parsed = await playTicketData({ BRIDGE_TOKEN: BRIDGE }, pt);
  assert.deepEqual(parsed, { uid: '42', name: 'أحمد علي', grade: 12 });
  // مفاتيح تانية أو تلاعب → مرفوض
  assert.equal(await playTicketData({ BRIDGE_TOKEN: 'other-secret' }, pt), null);
  const [payload, sig] = pt.split('.');
  const tampered = `${payload}.${sig.slice(0, -2)}${sig.endsWith('A') ? 'BB' : 'AA'}`;
  assert.equal(await playTicketData({ BRIDGE_TOKEN: BRIDGE }, tampered), null);
});

test('gamePlayLink: حساب موقوف → 403 blocked، جلسة غير صالحة → 401، بدون GAME_ORIGIN → 503', async (t) => {
  let me = { ok: true, user: { id: 7, fullName: 'x', grade: '11', blocked: true } };
  await withFetch(t, () => jsonRes(me.ok ? { user: me.user } : { error: 'unauthorized' }, me.ok ? 200 : 401));
  const req = new Request('https://site.example/api/game/play-ticket', { headers: { cookie: 'c=1' } });
  const blocked = await gamePlayLink(req, { GAME_ORIGIN: 'https://game.example', BRIDGE_TOKEN: BRIDGE });
  assert.equal(blocked.status, 403);
  assert.equal((await blocked.json()).error, 'blocked');

  me = { ok: false, user: null };
  const unauth = await gamePlayLink(req, { GAME_ORIGIN: 'https://game.example', BRIDGE_TOKEN: BRIDGE });
  assert.equal(unauth.status, 401);

  const noOrigin = await gamePlayLink(req, { BRIDGE_TOKEN: BRIDGE });
  assert.equal(noOrigin.status, 503);
  assert.equal((await noOrigin.json()).error, 'game_not_configured');
});

test('gamePlayLink: المسار الاحتياطي (بدون BRIDGE_TOKEN على المنصة) يطلب تذكرة من اللعبة', async (t) => {
  const ticket = await signTicket({ typ: 'play', uid: '5', name: 'سارة', grade: 10, exp: NOW + 60_000 });
  const calls = await withFetch(t, (u, { method, body }) => {
    assert.ok(u === 'https://game.example/api/auth/platform/bridge', 'endpoint الاحتياطي الصحيح: ' + u);
    assert.equal(method, 'POST');
    assert.equal(body.cookie, 'dr_code_token=zzz');
    return jsonRes({ ok: true, ticket, expiresIn: 90 });
  });
  const req = new Request('https://site.example/api/game/play-ticket', { headers: { cookie: 'dr_code_token=zzz' } });
  const res = await gamePlayLink(req, { GAME_ORIGIN: 'https://game.example' });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(calls.length, 1);
  assert.equal(new URL(data.url).searchParams.get('pt'), ticket);
});

// ---------------------------------------------------------------- اللعبة: التذكرة واسم المستخدم
test('playTicketData: يرفض المنتهي، المستقبلي جدًا، نوع admin، والصيغ الغلط', async () => {
  const env = { BRIDGE_TOKEN: BRIDGE };
  const ok = await playTicketData(env, await signTicket({ typ: 'play', uid: '9', name: 'نور', grade: 11, exp: NOW + 60_000 }));
  assert.deepEqual(ok, { uid: '9', name: 'نور', grade: 11 });

  assert.equal(await playTicketData(env, await signTicket({ typ: 'play', uid: '9', exp: NOW - 1000 })), null, 'منتهية');
  assert.equal(await playTicketData(env, await signTicket({ typ: 'play', uid: '9', exp: NOW + 60 * 60_000 })), null, 'مستقبلية جدًا');
  assert.equal(await playTicketData(env, await signTicket({ role: 'admin', sub: '1', exp: NOW + 60_000 })), null, 'تذكرة أدمن مش تذكرة لعب');
  assert.equal(await playTicketData(env, await signTicket({ typ: 'play', uid: 'a b', exp: NOW + 60_000 })), null, 'uid غلط');
  assert.equal(await playTicketData(env, 'not-a-ticket'), null);
  assert.equal(await playTicketData({}, await signTicket({ typ: 'play', uid: '9', exp: NOW + 60_000 })), null, 'بدون BRIDGE_TOKEN');
  // grade غلط → الافتراضي 11
  const g = await playTicketData(env, await signTicket({ typ: 'play', uid: '9', grade: 99, exp: NOW + 60_000 }));
  assert.equal(g.grade, 11);
});

test('platformUsername: ثابت لكل طالب، مختلف بين الطلاب والسر، ومطابق لصيغة أسماء اللعبة', async () => {
  const env = { GAME_JWT_SECRET: JWT, BRIDGE_TOKEN: BRIDGE };
  const a1 = await platformUsername(env, '1001');
  const a2 = await platformUsername(env, '1001');
  const b = await platformUsername(env, '1002');
  const otherSecret = await platformUsername({ GAME_JWT_SECRET: 'another-secret' }, '1001');
  assert.equal(a1, a2);
  assert.notEqual(a1, b);
  assert.notEqual(a1, otherSecret, 'الاسم مشتق من السر — لا يمكن تخمينه بدون السر');
  for (const u of [a1, b, otherSecret]) assert.match(u, /^[A-Za-z0-9_]{3,16}$/);
});

// ---------------------------------------------------------------- اللعبة: مسار /api/auth/platform كاملًا
function makeGameEnv() {
  const env = {
    BRIDGE_TOKEN: BRIDGE,
    GAME_JWT_SECRET: JWT,
    PIN_PEPPER: 'pepper-for-tests',
    SUPABASE_URL: 'http://sb.local',
    SUPABASE_SERVICE_KEY: 'service-key',
  };
  const store = { profiles: [], audit: [] };
  let seq = 0;
  const handler = (u, { method, body }) => {
    if (u.startsWith('http://sb.local/rest/v1/profiles')) {
      if (method === 'POST') {
        seq += 1;
        const row = {
          id: `00000000-0000-4000-8000-${String(seq).padStart(12, '0')}`,
          avatar: null, level: 1, xp: 0, coins: 0, kills: 0, deaths: 0, streak: 0,
          equipped_weapon: 'w_saber', max_hp: 100, banned: false, ...body,
        };
        store.profiles.push(row);
        return jsonRes([row], 201);
      }
      if (method === 'PATCH') {
        const id = decodeURIComponent(u.split('id=eq.')[1] || '').split('&')[0];
        const p = store.profiles.find((x) => x.id === id);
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
      return jsonRes(
        store.profiles.filter(
          (p) =>
            (id === null || p.id === id) &&
            (uid === null || p.platform_uid === uid) &&
            (lower === null || String(p.username).toLowerCase() === lower),
        ),
      );
    }
    if (u.startsWith('http://sb.local/rest/v1/inventory')) {
      return jsonRes([], 200);
    }
    if (u.startsWith('http://sb.local/rest/v1/audit')) {
      if (method === 'POST') store.audit.push(body);
      return jsonRes([], 201);
    }
    return jsonRes({ error: 'unexpected ' + u }, 500);
  };
  return { env, store, handler };
}

const post = (path, body) =>
  new Request(`https://game.local/api${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
const call = (env, path, body) => apiFetch(post(path, body), env, new URL(`https://game.local/api${path}`));

/** طلب كامل بترويسات مخصّصة (كوكي/أوريجين) مع جسم JSON اختياري. */
function callFull(env, path, { method = 'GET', body, headers = {}, origin = 'https://game.local' } = {}) {
  const req = new Request(`${origin}/api${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...headers,
    },
    body: body !== undefined && method !== 'GET' ? JSON.stringify(body) : undefined,
  });
  return apiFetch(req, env, new URL(req.url));
}

function cookieToken(res, name = 'drc_session') {
  const raw = res.headers.get('set-cookie') || '';
  const m = new RegExp(`${name}=([^;]*)`).exec(raw);
  return m ? decodeURIComponent(m[1]) : '';
}

test('/api/auth/platform: أول دخول ينشئ حساب لعبة مربوط بالطالب، والدخول التاني يعيد نفس الحساب', async (t) => {
  const { env, store, handler } = makeGameEnv();
  await withFetch(t, handler);
  const ticket = await signTicket({ typ: 'play', uid: '77', name: 'أحمد علي', grade: 12, exp: NOW + 60_000 });

  const r1 = await call(env, '/auth/platform', { ticket });
  assert.equal(r1.status, 200);
  const d1 = await r1.json();
  assert.equal(d1.ok, true);
  assert.equal(d1.created, true);
  assert.equal(d1.platform, true);
  assert.equal(d1.displayName, 'أحمد علي');
  assert.equal(d1.grade, 12);
  const username = await platformUsername(env, '77');
  assert.equal(d1.profile.username, username);
  assert.match(username, /^[A-Za-z0-9_]{3,16}$/);
  assert.equal(store.profiles.length, 1);
  // الـ PIN المخزّن عشوائي غير قابل للتخمين (مش 4–6 أرقام)
  assert.match(store.profiles[0].pin_hash, /^hmac\$/);
  assert.equal(store.audit.filter((a) => a.kind === 'register' && a.payload?.platform).length, 1);

  // توكن اللعبة صالح ويشير لنفس البروفايل
  const sess = await verifyToken(d1.token, JWT);
  assert.equal(sess.pid, store.profiles[0].id);
  assert.equal(sess.auth, 'platform');

  // الدخول التاني بنفس التذكرة/الطالب → نفس الحساب، بدون إنشاء جديد
  const r2 = await call(env, '/auth/platform', { ticket });
  const d2 = await r2.json();
  assert.equal(d2.ok, true);
  assert.equal(d2.created, false);
  assert.equal(d2.profile.id, d1.profile.id);
  assert.equal(store.profiles.length, 1);

  // طالب تاني → حساب تاني
  const other = await signTicket({ typ: 'play', uid: '78', name: 'سارة', grade: 10, exp: NOW + 60_000 });
  const d3 = await (await call(env, '/auth/platform', { ticket: other })).json();
  assert.equal(d3.created, true);
  assert.notEqual(d3.profile.id, d1.profile.id);
  assert.equal(store.profiles.length, 2);
});

test('/api/auth/platform/bridge: يتحقق من كوكي المنصة عند MAIN_ORIGIN الثابت ويصدر تذكرة لعب', async (t) => {
  const { env } = makeGameEnv();
  env.MAIN_ORIGIN = 'https://main.example';
  const calls = await withFetch(t, (u, { init }) => {
    assert.ok(u === 'https://main.example/api/auth/me', 'لازم MAIN_ORIGIN الثابت: ' + u);
    assert.equal(init.headers.cookie, 'dr_code_token=ok');
    return jsonRes({ user: { id: 501, role: 'student', fullName: 'ليلى', grade: '10', blocked: false } });
  });
  const res = await call(env, '/auth/platform/bridge', { cookie: 'dr_code_token=ok' });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.ok, true);
  assert.equal(calls.length, 1);
  assert.deepEqual(await playTicketData(env, data.ticket), { uid: '501', name: 'ليلى', grade: 10 });

  // بدون كوكي → 401
  const anon = await call(env, '/auth/platform/bridge', {});
  assert.equal(anon.status, 401);
});

test('/api/auth/platform: تذكرة غلط → 401، وحساب موقوف → 403، و/PIN العادي لا يستطيع ادعاء الحساب', async (t) => {
  const { env, store, handler } = makeGameEnv();
  await withFetch(t, handler);

  const bad = await call(env, '/auth/platform', { ticket: 'abc.def' });
  assert.equal(bad.status, 401);
  assert.equal((await bad.json()).error, 'ticket_invalid');
  assert.equal(store.profiles.length, 0);

  const ticket = await signTicket({ typ: 'play', uid: '88', name: 'مريم', grade: 11, exp: NOW + 60_000 });
  const first = await (await call(env, '/auth/platform', { ticket })).json();
  assert.equal(first.ok, true);

  // محاولة ادعاء اسم الحساب من /api/register بـ PIN من 4 أرقام → مرفوضة
  const claim = await call(env, '/register', { username: first.profile.username, pin: '1234', grade: 11 });
  assert.equal(claim.status, 401);
  assert.equal((await claim.json()).error, 'bad_pin');
  assert.equal(store.profiles.length, 1);

  // حظر الحساب من الإدارة → جسر المنصة يرفض
  store.profiles[0].banned = true;
  const banned = await call(env, '/auth/platform', { ticket });
  assert.equal(banned.status, 403);
  assert.equal((await banned.json()).error, 'banned');
});

// ---------------------------------------------------------------- الهوية الدائمة + الكوكي + الاسم
test('/api/auth/platform: يربط الحساب بـ platform_uid ويحفظ display_name ويصدر كوكي HttpOnly، والاسم المعدّل من اللعبة هو اللي يفضل', async (t) => {
  const { env, store, handler } = makeGameEnv();
  await withFetch(t, handler);
  const ticket = await signTicket({ typ: 'play', uid: '101', name: 'أحمد علي', grade: 12, exp: NOW + 60_000 });

  const r1 = await callFull(env, '/auth/platform', { method: 'POST', body: { ticket } });
  assert.equal(r1.status, 200);
  const d1 = await r1.json();
  const setCookie = r1.headers.get('set-cookie') || '';
  assert.match(setCookie, /^drc_session=/);
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /SameSite=Lax/);
  assert.match(setCookie, /Path=\//);
  assert.match(setCookie, /Max-Age=2592000/);
  assert.match(setCookie, /Secure/);
  assert.equal(cookieToken(r1), d1.token);
  assert.equal(
    readCookie(new Request('https://game.local/', { headers: { cookie: `x=1; drc_session=${encodeURIComponent(d1.token)}` } }), 'drc_session'),
    d1.token,
  );
  assert.equal(d1.profile.displayName, 'أحمد علي');
  assert.equal(d1.profile.platform, true);
  assert.equal(store.profiles.length, 1);
  assert.equal(store.profiles[0].platform_uid, '101');
  assert.equal(store.profiles[0].display_name, 'أحمد علي');
  assert.ok(store.profiles[0].platform_linked_at);

  // /me بالكوكي فقط يرجع توكن منصة مجدد + كوكي 30 يوم
  const me = await callFull(env, '/me', {
    headers: { cookie: `drc_session=${encodeURIComponent(d1.token)}` },
  });
  assert.equal(me.status, 200);
  const md = await me.json();
  assert.equal(md.profile.displayName, 'أحمد علي');
  assert.match(me.headers.get('set-cookie') || '', /Max-Age=2592000/);
  const refreshed = await verifyToken(md.token, JWT);
  assert.equal(refreshed.pid, d1.profile.id);
  assert.equal(refreshed.auth, 'platform');

  // تغيير الاسم من اللعبة بالكوكي فقط (بدون Authorization) + محاولة تمرير حقول أخرى
  const rename = await callFull(env, '/profile/name', {
    method: 'POST',
    headers: { cookie: `drc_session=${encodeURIComponent(d1.token)}` },
    body: { displayName: '  نجم   الكود  ', grade: 10, coins: 999999, platform_uid: 'hacker' },
  });
  assert.equal(rename.status, 200);
  const rd = await rename.json();
  assert.equal(rd.ok, true);
  assert.equal(rd.profile.displayName, 'نجم الكود');
  assert.equal(store.profiles[0].display_name, 'نجم الكود');
  assert.equal(store.profiles[0].grade, 12, 'الصف لا يتغير من طلب الاسم');
  assert.equal(store.profiles[0].coins, 0, 'الكوينز لا تتغير من طلب الاسم');
  assert.equal(store.profiles[0].platform_uid, '101');
  assert.ok(store.profiles[0].name_changed_at);
  assert.equal(store.audit.filter((a) => a.kind === 'rename').length, 1);

  // دخول تاني من المنصة بتذكرة فيها اسم مختلف → نفس الحساب والاسم المعدّل يفضل
  const again = await signTicket({ typ: 'play', uid: '101', name: 'اسم تاني', grade: 11, exp: NOW + 60_000 });
  const d2 = await (await callFull(env, '/auth/platform', { method: 'POST', body: { ticket: again } })).json();
  assert.equal(d2.ok, true);
  assert.equal(d2.created, false);
  assert.equal(d2.profile.id, d1.profile.id);
  assert.equal(d2.displayName, 'نجم الكود');
  assert.equal(d2.profile.displayName, 'نجم الكود');
  assert.equal(store.profiles.length, 1);
  assert.equal(store.profiles[0].grade, 11, 'الصف من المنصة يُحدَّث');
});

test('/api/auth/platform: البحث بـ platform_uid أولًا حتى لو تغيّر username المشتق من السر', async (t) => {
  const { env, store, handler } = makeGameEnv();
  await withFetch(t, handler);
  const ticket = await signTicket({ typ: 'play', uid: '202', name: 'ليلى', grade: 10, exp: NOW + 60_000 });
  const d1 = await (await callFull(env, '/auth/platform', { method: 'POST', body: { ticket } })).json();
  assert.equal(d1.ok, true);
  assert.equal(store.profiles.length, 1);

  // محاكاة دوران السر: اسم المستخدم المشتق اتغيّر في القاعدة
  store.profiles[0].username = 'rotated_name';
  store.profiles[0].username_lower = 'rotated_name';
  const d2 = await (await callFull(env, '/auth/platform', { method: 'POST', body: { ticket } })).json();
  assert.equal(d2.ok, true);
  assert.equal(d2.created, false);
  assert.equal(d2.profile.id, d1.profile.id);
  assert.equal(store.profiles.length, 1);
});

test('/register + /me + /logout: كوكي جلسة للتوكن، تجديده من /me بالكوكي فقط، ومسحه عند الخروج', async (t) => {
  const { env, handler } = makeGameEnv();
  await withFetch(t, handler);
  const reg = await callFull(env, '/register', { method: 'POST', body: { username: 'ahmed_code', pin: '1234', grade: 11 } });
  assert.equal(reg.status, 200);
  const rd = await reg.json();
  assert.equal(rd.profile.displayName, 'ahmed_code');
  const sc = reg.headers.get('set-cookie') || '';
  assert.match(sc, /^drc_session=/);
  assert.match(sc, /HttpOnly/);
  assert.match(sc, /Max-Age=604800/);
  assert.equal(cookieToken(reg), rd.token);

  const t0 = await verifyToken(cookieToken(reg), JWT);
  assert.equal(t0.pid, rd.profile.id);
  assert.equal(t0.auth, undefined);

  // /me بالكوكي فقط → توكن جديد + كوكي جديدة
  const me = await callFull(env, '/me', { headers: { cookie: `drc_session=${encodeURIComponent(rd.token)}` } });
  assert.equal(me.status, 200);
  const md = await me.json();
  assert.equal(md.ok, true);
  assert.equal(md.profile.id, rd.profile.id);
  assert.ok(md.token);
  assert.equal(cookieToken(me), md.token);
  assert.match(me.headers.get('set-cookie') || '', /HttpOnly/);
  const t1 = await verifyToken(md.token, JWT);
  assert.equal(t1.pid, rd.profile.id);

  // توكن أفضل من الكوكي لو الاتنين موجودين
  const me2 = await callFull(env, '/me', {
    headers: { cookie: 'drc_session=garbage', authorization: `Bearer ${md.token}` },
  });
  assert.equal(me2.status, 200);

  // بدون توكن/كوكي → 401
  assert.equal((await callFull(env, '/me')).status, 401);

  // تسجيل الخروج يمسح الكوكي
  const out = await callFull(env, '/logout', { method: 'POST' });
  assert.equal(out.status, 200);
  const outSc = out.headers.get('set-cookie') || '';
  assert.match(outSc, /^drc_session=;/);
  assert.match(outSc, /Max-Age=0/);
  assert.match(outSc, /HttpOnly/);
  assert.equal(cookieToken(out), '');
});

test('/api/profile/name: تحقق الاسم، المحجوز، التقادم (24 ساعة)، نفس الاسم بدون عقوبة، وسجل التدقيق', async (t) => {
  const { env, store, handler } = makeGameEnv();
  await withFetch(t, handler);
  const reg = await callFull(env, '/register', { method: 'POST', body: { username: 'ahmed_code', pin: '1234', grade: 11 } });
  const { token } = await reg.json();
  const auth = { authorization: `Bearer ${token}` };
  const rename = (displayName, headers = auth) =>
    callFull(env, '/profile/name', { method: 'POST', headers, body: { displayName } });

  // بدون جلسة
  assert.equal((await rename('نور', {})).status, 401);

  // أسماء غير صالحة
  for (const bad of ['', 'a', ' a ', 'أحمد@', '😀😀', '---', '   ']) {
    const r = await rename(bad);
    assert.equal(r.status, 400, `مرفوض: ${JSON.stringify(bad)}`);
    assert.equal((await r.json()).error, 'name_invalid');
  }
  // أسماء محجوزة (مع تطبيع الهمزات/التشكيل/المسافات)
  for (const reserved of ['admin', 'Admin', 'Doctor', 'مدرس', 'أدمن', 'مُشرف']) {
    const r = await rename(reserved);
    assert.equal(r.status, 400, `محجوز: ${reserved}`);
    assert.equal((await r.json()).error, 'name_reserved');
  }
  assert.equal(store.profiles[0].display_name, undefined, 'لا تغيير في القاعدة بعد الطلبات المرفوضة');

  // تغيير صالح مع تطبيع (مسافات زيادة + محرف صفري العرض)
  const ok1 = await rename('  نور\u200B   الدين  ');
  assert.equal(ok1.status, 200);
  const ok1d = await ok1.json();
  assert.equal(ok1d.ok, true);
  assert.equal(ok1d.profile.displayName, 'نور الدين');
  assert.match(ok1d.cooldownUntil, /^\d{4}-\d{2}-\d{2}T/);
  const until = Date.parse(ok1d.cooldownUntil);
  assert.ok(until - Date.now() > 23 * 3600 * 1000 && until - Date.now() <= 24 * 3600 * 1000);
  const changedAt = store.profiles[0].name_changed_at;
  assert.ok(changedAt);
  assert.equal(store.profiles[0].display_name, 'نور الدين');
  const renameAudits = () => store.audit.filter((a) => a.kind === 'rename');
  assert.equal(renameAudits().length, 1);
  assert.equal(renameAudits()[0].payload.from, 'ahmed_code');
  assert.equal(renameAudits()[0].payload.to, 'نور الدين');
  // /me يرى الاسم الجديد
  const me = await (await callFull(env, '/me', { headers: auth })).json();
  assert.equal(me.profile.displayName, 'نور الدين');

  // نفس الاسم خلال فترة التقادم → نجاح بدون تغيير
  const same = await rename('نور الدين');
  assert.equal(same.status, 200);
  const sd = await same.json();
  assert.equal(sd.ok, true);
  assert.equal(sd.unchanged, true);
  assert.equal(store.profiles[0].name_changed_at, changedAt, 'لا تتغير لحظة آخر تغيير');
  assert.equal(renameAudits().length, 1);

  // اسم مختلف خلال 24 ساعة → 429 مع موعد متاح
  const cool = await rename('نور تاني');
  assert.equal(cool.status, 429);
  const cd = await cool.json();
  assert.equal(cd.error, 'name_cooldown');
  assert.equal(cd.until, ok1d.cooldownUntil);
  assert.equal(store.profiles[0].display_name, 'نور الدين');

  // بعد مرور 24 ساعة → مسموح
  store.profiles[0].name_changed_at = new Date(Date.now() - 25 * 3600 * 1000).toISOString();
  const ok2 = await rename('نور تاني');
  assert.equal(ok2.status, 200);
  const ok2d = await ok2.json();
  assert.equal(ok2d.ok, true);
  assert.equal(ok2d.profile.displayName, 'نور تاني');
  assert.equal(renameAudits().length, 2);
});

test('CORS: قائمة مسموحة ديناميكية مع credentials، ورفض الأصل الغريب، وبدون Origin → *', async (t) => {
  const { env, handler } = makeGameEnv();
  await withFetch(t, handler);
  const reg = await callFull(env, '/register', { method: 'POST', body: { username: 'cors_user', pin: '1234', grade: 11 } });
  const { token } = await reg.json();

  // preflight من أصل المنصة المسموح
  const pre = await callFull(env, '/profile/name', {
    method: 'OPTIONS',
    headers: {
      origin: 'https://codeacademy2.drcode.workers.dev',
      'access-control-request-method': 'POST',
      'access-control-request-headers': 'authorization,content-type',
    },
  });
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get('access-control-allow-origin'), 'https://codeacademy2.drcode.workers.dev');
  assert.equal(pre.headers.get('access-control-allow-credentials'), 'true');
  assert.match(pre.headers.get('access-control-allow-headers') || '', /authorization/);

  // طلب فعلي من أصل مسموح
  const ok = await callFull(env, '/me', {
    headers: { origin: 'https://codeacademy2.drcode.workers.dev', authorization: `Bearer ${token}` },
  });
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('access-control-allow-origin'), 'https://codeacademy2.drcode.workers.dev');
  assert.equal(ok.headers.get('access-control-allow-credentials'), 'true');
  assert.equal(ok.headers.get('vary'), 'Origin');
  assert.equal(ok.headers.get('cache-control'), 'no-store');

  // أصل غريب → ممنوع
  const evil = await callFull(env, '/health', { headers: { origin: 'https://evil.example' } });
  assert.equal(evil.status, 200);
  assert.equal(evil.headers.get('access-control-allow-origin'), null);
  assert.equal(evil.headers.get('access-control-allow-credentials'), null);

  // نفس الأصل (اللعبة نفسها) → مسموح حتى لو مش في القائمة
  const same = await callFull(env, '/health', { headers: { origin: 'https://game.local' } });
  assert.equal(same.headers.get('access-control-allow-origin'), 'https://game.local');

  // بدون Origin → * بدون credentials
  const anon = await callFull(env, '/health');
  assert.equal(anon.headers.get('access-control-allow-origin'), '*');
  assert.equal(anon.headers.get('access-control-allow-credentials'), null);

  // env.ALLOWED_ORIGINS يضيف أصلًا مخصصًا
  env.ALLOWED_ORIGINS = 'https://custom.example/, https://two.example';
  const custom = await callFull(env, '/health', { headers: { origin: 'https://custom.example' } });
  assert.equal(custom.headers.get('access-control-allow-origin'), 'https://custom.example');
  assert.equal(custom.headers.get('access-control-allow-credentials'), 'true');
});

test('display name helpers: التطبيع، الصلاحية، والمحجوز', () => {
  assert.equal(normalizeDisplayName('  أحمد\u200B   علي  '), 'أحمد علي');
  assert.equal(normalizeDisplayName('abcdefghijklmnopq'), 'abcdefghijklmnop');
  assert.equal(normalizeDisplayName(null), '');
  assert.equal(isValidDisplayName('نور_2026'), true);
  assert.equal(isValidDisplayName('a'), false);
  assert.equal(isValidDisplayName('--'), false);
  assert.equal(isValidDisplayName('😀😀'), false);
  assert.equal(isValidDisplayName('___'), false, 'لازم حرف أو رقم');
  assert.equal(isReservedDisplayName('  Dr_Code '), true);
  assert.equal(isReservedDisplayName('أَدْمِن'), true);
  assert.equal(isReservedDisplayName('نور'), false);
});
