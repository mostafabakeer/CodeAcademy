// ============================================================
// اختبار حي متعدد اللاعبين (Node WS) ضد wrangler dev المحلي فقط.
//   node game/tests/live-multi.mjs [baseUrl] [n]
// الافتراضي: http://127.0.0.1:8787 و 8 لاعبين في غرفة معزولة (qa-multi-<time>).
// يتحقق من:
//   1) welcome فيه إعدادات p2p (maxPeers=5، proto، ice).
//   2) مع 8 لاعبين متقاربين: كل لاعب يستلم قائمة p2p فيها 5 جيران بالضبط (مش full mesh).
//   3) relay بين جيران: حد 25/ثانية + رفض > 512 بايت + رسالة صغيرة تمر.
//   4) بعد تفريقهم لمجموعتين بعيدتين (حركة تدريجية واقعية): القوائم تتحدث للجيران القريبين فقط.
//   5) إشارة/relay للبعيد مرفوضة، وللقريب تمر.
// ============================================================

const BASE = (process.argv[2] || process.env.LIVE_BASE || 'http://127.0.0.1:8787').replace(/\/+$/, '');
const WS_BASE = BASE.replace(/^http/, 'ws');
const N = Number(process.argv[3]) || 8;
const ROOM = `qa-multi-${Date.now().toString(36)}`;
const PIN = '1234';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let failed = 0;
function check(name, cond, extra = '') {
  if (cond) console.log(`  ok   ${name}${extra ? ' — ' + extra : ''}`);
  else { failed++; console.log(`  FAIL ${name}${extra ? ' — ' + extra : ''}`); }
}

async function register(username) {
  const res = await fetch(`${BASE}/api/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, pin: PIN, grade: 11 }),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok || !body || !body.token) throw new Error(`register ${username} failed: ${res.status} ${JSON.stringify(body)}`);
  return body.token;
}

class Client {
  constructor(name, token) {
    this.name = name;
    this.token = token;
    this.msgs = [];
    this.welcome = null;
    this.peers = null;
    this.peerUpdates = 0;
    this.relays = [];
    this.sigErrs = [];
    this.offers = [];
    this.rateErrors = 0;
    this.id = '';
  }
  connect() {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(`${WS_BASE}/ws?room=${encodeURIComponent(ROOM)}&t=${encodeURIComponent(this.token)}`);
      this.ws = ws;
      const to = setTimeout(() => reject(new Error(`${this.name}: welcome timeout`)), 8000);
      ws.onerror = (e) => { clearTimeout(to); reject(new Error(`${this.name}: ws error ${e.message || ''}`)); };
      ws.onclose = (e) => { this.closed = { code: e.code, reason: e.reason }; };
      ws.onmessage = (ev) => {
        let m; try { m = JSON.parse(ev.data); } catch { return; }
        this.msgs.push(m);
        if (m.t === 'welcome') { this.welcome = m; this.id = m.id; clearTimeout(to); resolve(this); }
        else if (m.t === 'p2p') { this.peers = m.peers; this.peerUpdates++; }
        else if (m.t === 'rly') this.relays.push(m);
        else if (m.t === 'sig_err') this.sigErrs.push(m);
        else if (m.t === 'sig' && m.kind === 'offer') this.offers.push(m);
        else if (m.t === 'error' && m.reason === 'rate') this.rateErrors++;
      };
    });
  }
  send(obj) { try { this.ws.send(JSON.stringify(obj)); return true; } catch { return false; } }
  pos(x, y) { this.lastPos = { x, y }; return this.send({ t: 'pos', x, y, angle: 0 }); }
  /** حركة تدريجية واقعية: خطوة كل ~0.7 ثانية (أقل من حد القفزة في السيرفر ~640 وحدة). */
  async walkTo(x, y, steps = 6) {
    const from = { ...this.lastPos };
    for (let k = 1; k <= steps; k++) {
      await sleep(700);
      this.pos(Math.round(from.x + ((x - from.x) * k) / steps), Math.round(from.y + ((y - from.y) * k) / steps));
    }
  }
  close() { try { this.ws.close(); } catch {} }
}

async function waitFor(clients, predicate, timeoutMs = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (clients.every(predicate)) return true;
    await sleep(150);
  }
  return clients.every(predicate);
}
const peerDetail = (clients) => clients.map((c, i) => `${i}:${(c.peers || []).map((p) => clients.findIndex((x) => x.id === p)).join('|')}`).join('  ');

const clients = [];
try {
  console.log(`[live-multi] base=${BASE} room=${ROOM} n=${N}`);
  const tokens = await Promise.all(Array.from({ length: N }, (_, i) => register(`p2p_l${i}`)));
  for (let i = 0; i < N; i++) clients.push(await new Client(`p2p_l${i}`, tokens[i]).connect());
  console.log(`[live-multi] connected: ${clients.map((c) => c.name + ':' + c.id.slice(0, 6)).join(', ')}`);

  // --- 1) welcome p2p config
  const w0 = clients[0].welcome;
  check('welcome.p2p موجود', !!(w0 && w0.p2p), JSON.stringify({ on: w0?.p2p?.on, proto: w0?.p2p?.proto, maxPeers: w0?.p2p?.maxPeers, radius: w0?.p2p?.radius, ice: w0?.p2p?.ice }));
  check('maxPeers = 5', w0?.p2p?.maxPeers === 5);
  check('STUN افتراضي موجود', Array.isArray(w0?.p2p?.ice) && w0.p2p.ice.some((s) => JSON.stringify(s.urls).includes('stun:')));

  // --- 2) مجموعة قريبة من 8 لاعبين حول نقطة الظهور (1800,1330) — ضمن حد أول pos (220 وحدة)
  const cluster = (i) => ({ x: 1800 + (i % 4) * 60, y: 1330 + Math.floor(i / 4) * 60 });
  for (const [i, c] of clients.entries()) c.pos(cluster(i).x, cluster(i).y);
  const allHaveFive = await waitFor(clients, (c) => Array.isArray(c.peers) && c.peers.length === 5);
  const ids = new Set(clients.map((c) => c.id));
  check('كل لاعب عنده 5 جيران بالضبط (مش full mesh)', allHaveFive, `sizes=[${clients.map((c) => (c.peers || []).length).join(',')}]`);
  check('القوائم فيها ids صحيحة بدون النفس وبدون تكرار', clients.every((c) => (c.peers || []).every((p) => ids.has(p) && p !== c.id) && new Set(c.peers).size === c.peers.length));
  check('p2p updates خفيفة (مش بث مستمر)', clients.every((c) => c.peerUpdates <= 12), clients.map((c) => c.peerUpdates).join(','));

  // --- 3) relay بين جيران: حد 25/ثانية + حد 512 بايت
  await sleep(1100);
  const a = clients[0], b = clients[1];
  check('a و b جيران', a.peers.includes(b.id) && b.peers.includes(a.id));
  for (let i = 0; i < 40; i++) a.send({ t: 'rly', to: b.id, d: { k: 'm', b: 'AAAA' } });
  await sleep(500);
  check('relay: استلم <= 25 خلال ثانية', b.relays.length > 0 && b.relays.length <= 25, `استلم ${b.relays.length}`);
  check('relay: فيه rate error للمرسل', a.rateErrors > 0, `rateErrors=${a.rateErrors}`);
  await sleep(1300);
  b.relays.length = 0;
  a.send({ t: 'rly', to: b.id, d: { k: 'e', pad: 'x'.repeat(600) } });
  await sleep(300);
  check('relay: رسالة > 512 بايت مرفوضة', b.relays.length === 0);
  await sleep(900);
  b.relays.length = 0;
  a.send({ t: 'rly', to: b.id, d: { k: 'e', d: { v: 1, t: 'hello', p: { name: 'test' } } } });
  await sleep(300);
  check('relay: رسالة صغيرة تمر للجيران', b.relays.length === 1 && b.relays[0].from === a.id, `relays=${b.relays.length}`);

  // --- 4) تفريقهم لمجموعتين: زوجي (300..480, 300) وفردي (3120..3240, 2350) — مسافة ~3400 بين المجموعتين
  const farPos = (i) => (i % 2 === 0 ? { x: 300 + (i / 2) * 60, y: 300 } : { x: 3300 - Math.floor(i / 2) * 60, y: 2350 });
  await Promise.all(clients.map((c, i) => c.walkTo(farPos(i).x, farPos(i).y, 6)));
  const splitOk = await waitFor(clients, (c) => {
    const i = clients.indexOf(c);
    const mine = clients.filter((o, j) => j !== i && j % 2 === i % 2).map((o) => o.id).sort();
    const got = [...(c.peers || [])].sort();
    return got.length === mine.length && got.every((x, k) => x === mine[k]);
  }, 8000);
  check('بعد التفريق: كل لاعب جيرانه = نفس المجموعة القريبة فقط (3 لكل واحد)', splitOk, `sizes=[${clients.map((c) => (c.peers || []).length).join(',')}]`);
  if (!splitOk) console.log('   peers detail:', peerDetail(clients));

  // --- 5) إشارة/relay للبعيد مرفوضة، وللقريب تمر
  await sleep(1100);
  const far = clients[7]; // فردي → مجموعة تانية بعيدة
  const near = clients[2]; // زوجي → نفس مجموعة a
  far.offers.length = 0; far.relays.length = 0; near.relays.length = 0; a.sigErrs.length = 0;
  a.send({ t: 'sig', to: far.id, kind: 'offer', d: { sdp: 'x' } });
  await sleep(300);
  check('إشارة offer للاعب بعيد → sig_err far ومش بتوصل', a.sigErrs.some((e) => e.to === far.id && e.reason === 'far') && far.offers.length === 0, `sigErrs=${JSON.stringify(a.sigErrs)} offers=${far.offers.length}`);
  check('a لسه شايف far كجاره في القائمة؟', !(a.peers || []).includes(far.id) && a.peers.includes(near.id), `a.peers=[${a.peers.map((p) => clients.findIndex((x) => x.id === p)).join('|')}]`);
  await sleep(1100);
  a.send({ t: 'rly', to: far.id, d: { k: 'e', d: { v: 1, t: 'hello', p: { name: 'x' } } } });
  a.send({ t: 'rly', to: near.id, d: { k: 'e', d: { v: 1, t: 'hello', p: { name: 'x' } } } });
  await sleep(350);
  check('relay للبعيد مرفوض، وللقريب يمر', far.relays.length === 0 && near.relays.length === 1 && near.relays[0].from === a.id, `far=${far.relays.length} near=${near.relays.length}`);
  console.log(`  info p2p updates total per client: [${clients.map((c) => c.peerUpdates).join(',')}]`);
  console.log(`  info rate errors per client: [${clients.map((c) => c.rateErrors).join(',')}]`);
  console.log(`  info final peers: ${peerDetail(clients)}`);
} catch (err) {
  failed++;
  console.error('[live-multi] ERROR', (err && err.stack) || err);
} finally {
  for (const c of clients) c.close();
}
await sleep(150);
console.log(failed ? `[live-multi] FAILED (${failed})` : '[live-multi] ALL PASSED');
process.exit(failed ? 1 : 0);
