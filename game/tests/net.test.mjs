// ============================================================
// اختبارات شبكة P2P/WebRTC (Node --test بدون متصفح)
//   node --test game/tests/net.test.mjs
// ============================================================
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  PROTOCOL_VERSION, MOVE_BYTES,
  encodeMove, decodeMove, encodeEvent, decodeEvent,
  seqNewer, normalizeAngle, angleDelta,
} from '../client/src/net/protocol.js';
import {
  P2P, computePeers, recomputeGroups, handleSignal, handleRelay, iceServers,
} from '../worker/src/signaling.js';
import { ProximityGroupManager } from '../client/src/net/proximity.js';
import { InterpolationBuffer, SendRateAdapter } from '../client/src/net/sync.js';
import { WebRTCConnectionManager } from '../client/src/net/connectionManager.js';
import { formatNetLabel, netStatusDetails } from '../client/src/net/diagnostics.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tick = () => new Promise((r) => setTimeout(r, 0));

// ---------------------------------------------------------------- protocol
test('protocol: encodeMove/decodeMove round-trip في 19 بايت', () => {
  const buf = encodeMove({ seq: 4660, x: 1800.5, y: 1245.25, angle: 0.785, move: 2, anim: 3, time: 123456789 });
  assert.equal(buf.byteLength, MOVE_BYTES);
  const m = decodeMove(buf);
  assert.equal(m.seq, 4660);
  assert.ok(Math.abs(m.x - 1800.5) < 0.01);
  assert.ok(Math.abs(m.y - 1245.25) < 0.01);
  assert.ok(Math.abs(m.angle - 0.785) < 0.002);
  assert.equal(m.move, 2);
  assert.equal(m.anim, 3);
  assert.equal(m.time, 123456789);
});

test('protocol: decodeMove يرفض التالف/القديم/الشاذ', () => {
  assert.equal(decodeMove(new ArrayBuffer(10)), null);
  const bad = encodeMove({ seq: 1, x: 100, y: 100, angle: 0, move: 0, anim: 0, time: 1 });
  new DataView(bad).setUint8(0, 0x21); // إصدار مختلف
  assert.equal(decodeMove(bad), null);
  const nan = encodeMove({ seq: 1, x: NaN, y: 100, angle: 0, move: 0, anim: 0, time: 1 });
  assert.equal(decodeMove(nan), null);
  const far = encodeMove({ seq: 1, x: 99999, y: 100, angle: 0, move: 0, anim: 0, time: 1 });
  assert.equal(decodeMove(far), null);
});

test('protocol: seqNewer يلف حول 16-بت', () => {
  assert.equal(seqNewer(1, 0), true);
  assert.equal(seqNewer(0, 65535), true);
  assert.equal(seqNewer(65535, 0), false);
  assert.equal(seqNewer(5, 5), false);
  assert.equal(seqNewer(32768, 0), false); // فرق 32768 = غامض → نرفض
});

test('protocol: الزوايا والأحداث', () => {
  assert.ok(Math.abs(normalizeAngle(Math.PI * 3) - -Math.PI) < 1e-9 || Math.abs(normalizeAngle(Math.PI * 3) - Math.PI) < 1e-9);
  assert.ok(Math.abs(angleDelta(3.0, -3.0) - (Math.PI * 2 - 6.0)) < 1e-9);
  const raw = encodeEvent('hello', { p: { name: 'سارة' } });
  const msg = decodeEvent(raw);
  assert.equal(msg.t, 'hello');
  assert.equal(msg.v, PROTOCOL_VERSION);
  assert.equal(msg.p.name, 'سارة');
  assert.equal(decodeEvent('not json'), null);
  assert.equal(decodeEvent(JSON.stringify({ v: 99, t: 'hello' })), null);
  assert.equal(decodeEvent('x'.repeat(5000)), null);
});

// ---------------------------------------------------------------- proximity (server side)
test('computePeers: يختار أقرب MAX_PEERS فقط (مش full mesh)', () => {
  const players = [{ pid: 'a', x: 1000, y: 1000 }];
  const dists = { b: 100, c: 200, d: 300, e: 400, f: 500, g: 600, h: 700, i: 800, j: 950 };
  for (const [pid, d] of Object.entries(dists)) players.push({ pid, x: 1000 + d, y: 1000 });
  const peers = computePeers('a', players, []);
  assert.deepEqual(peers, ['b', 'c', 'd', 'e', 'f']);
  assert.equal(peers.length, P2P.MAX_PEERS);
  assert.ok(!peers.includes('j'), 'خارج نصف قطر الدخول (950 > 900)');
});

test('computePeers: hysteresis — القريب القديم يفضل حتى 1125 والجديد يحتاج <= 900', () => {
  const players = [
    { pid: 'a', x: 1000, y: 1000 },
    { pid: 'b', x: 1100, y: 1000 }, // 100
    { pid: 'c', x: 1200, y: 1000 }, // 200
    { pid: 'd', x: 1300, y: 1000 }, // 300
    { pid: 'e', x: 1400, y: 1000 }, // 400
    { pid: 'old', x: 1950, y: 1000 }, // 950 — خارج الدخول، جوه الخروج
    { pid: 'new', x: 2000, y: 1000 }, // 1000 — خارج الدخول
    { pid: 'gone', x: 2300, y: 1000 }, // 1300 — خارج الخروج
  ];
  // old محفوظ من قبل → يفضل أولًا ثم نملأ بأقرب الجدد
  const kept = computePeers('a', players, ['old', 'gone']);
  assert.equal(kept[0], 'old');
  assert.ok(!kept.includes('gone'));
  assert.ok(!kept.includes('new'));
  assert.deepEqual(kept, ['old', 'b', 'c', 'd', 'e']);
  // new مش محفوظ → مش داخل
  assert.ok(!computePeers('a', players, []).includes('new'));
});

// ---------------------------------------------------------------- proximity (client side)
test('ProximityGroupManager: ميزانية الاتصالات + منع التكرار + cooldown', () => {
  const added = [];
  const removed = [];
  const mgr = new ProximityGroupManager({
    selfId: 'me', maxPeers: 5, inboundMax: 8, dwellMs: 60_000,
    onPeerAdd: (id, info) => added.push([id, info.dial]),
    onPeerRemove: (id) => removed.push(id),
  });
  mgr.applyGroup(['a', 'b', 'c', 'd', 'e', 'f', 'a', 'me', '']);
  assert.equal(mgr.size(), 5);
  assert.deepEqual(mgr.dialIds(), ['a', 'b', 'c', 'd', 'e']);
  assert.equal(added.length, 5);
  // نفس القائمة مرة تانية → مفيش تكرار
  mgr.applyGroup(['a', 'b', 'c', 'd', 'e']);
  assert.equal(added.length, 5);
  // خروج b → إزالة + cooldown يمنع الرجوع الفوري
  mgr.applyGroup(['a', 'c', 'd', 'e']);
  assert.deepEqual(removed, ['b']);
  mgr.applyGroup(['a', 'b', 'c', 'd', 'e']);
  assert.equal(mgr.has('b'), false, 'لسه في الـ cooldown');
  assert.equal(mgr.dialCount(), 4);
  // وارد مش في القائمة: يُقبل وبيحترم inboundMax، ومش بيتشال بـ applyGroup
  for (let i = 0; i < 12; i++) mgr.acceptInbound(`in${i}`);
  assert.equal(mgr.size(), 5 + 8);
  assert.equal(mgr.acceptInbound('in99'), false);
  assert.equal(mgr.acceptInbound('me'), false);
  mgr.applyGroup([]);
  assert.equal(mgr.has('in0'), true, 'الوارد لا يُدار بـ applyGroup');
  // release يسمح بالعودة بعد الـ cooldown (dwell=0)
  const fast = new ProximityGroupManager({ selfId: 'me', dwellMs: 0 });
  fast.applyGroup(['x']); fast.applyGroup([]); fast.applyGroup(['x']);
  assert.equal(fast.has('x'), true);
});

// ---------------------------------------------------------------- server signaling (fake room)
function makeRoom() {
  const entries = new Map();
  const room = {
    env: {},
    p2p: { recomputeAt: 0, signal: 0, relay: 0, groupChanges: 0 },
    sigRate: new Map(),
    rlyRate: new Map(),
    save() {},
    meta(ws) { return ws.meta; },
    send(ws, msg) { ws.sent.push(msg); },
    byPid(pid) { return entries.get(pid) || null; },
    online() { return [...entries.values()]; },
  };
  function add(pid, x, y) {
    const ws = { pid, sent: [], meta: null };
    const st = { pid, x, y, p2pPeers: [] };
    ws.meta = { pid, st };
    entries.set(pid, { ws, st });
    return ws;
  }
  return { room, add };
}

test('handleSignal: تمرير offer/answer/ice/bye مع رفض الذاتي/الجهل/التكرار', () => {
  const { room, add } = makeRoom();
  const a = add('a', 1000, 1000);
  const b = add('b', 1100, 1000);
  const now = 5000;
  assert.equal(handleSignal(room, a, a.meta, { to: 'b', kind: 'offer', d: { sdp: 'x' } }, now), true);
  assert.deepEqual(b.sent.at(-1), { t: 'sig', from: 'a', kind: 'offer', d: { sdp: 'x' } });
  assert.equal(room.p2p.signal, 1);
  // لنفسه
  assert.equal(handleSignal(room, a, a.meta, { to: 'a', kind: 'offer', d: {} }, now), false);
  assert.equal(a.sent.at(-1).reason, 'bad_request');
  // نوع غير معروف
  assert.equal(handleSignal(room, a, a.meta, { to: 'b', kind: 'hack', d: {} }, now), false);
  // غير متصل
  assert.equal(handleSignal(room, a, a.meta, { to: 'zz', kind: 'offer', d: {} }, now), false);
  assert.equal(a.sent.at(-1).reason, 'offline');
  // bye لغير متصل = صامت
  assert.equal(handleSignal(room, a, a.meta, { to: 'zz', kind: 'bye', d: {} }, now), false);
  // حجم كبير
  assert.equal(handleSignal(room, a, a.meta, { to: 'b', kind: 'ice', d: { pad: 'x'.repeat(20000) } }, now), false);
  assert.equal(a.sent.at(-1).reason, 'too_large');
  // حد المعدل: 60 رسالة في 10 ثواني
  room.sigRate.clear();
  let ok = 0;
  for (let i = 0; i < 61; i++) {
    if (handleSignal(room, a, a.meta, { to: 'b', kind: 'ice', d: { candidate: i } }, now + i)) ok++;
  }
  assert.equal(ok, 60);
  assert.equal(a.sent.at(-1).reason, 'rate');
  // بعد انتهاء النافذة يفتح تاني
  assert.equal(handleSignal(room, a, a.meta, { to: 'b', kind: 'ice', d: {} }, now + 20_000), true);
  // لاعب بعيد خارج نطاق المجموعة القريبة → مرفوض
  const far = add('far', 6000, 6000);
  assert.equal(handleSignal(room, a, a.meta, { to: 'far', kind: 'offer', d: {} }, now + 20_000), false);
  assert.equal(a.sent.at(-1).reason, 'far');
  assert.equal(far.sent.length, 0);
});

test('handleRelay: حد 25/ثانية + حد 512 بايت', () => {
  const { room, add } = makeRoom();
  const a = add('a', 1000, 1000);
  const b = add('b', 1100, 1000);
  const now = 1000;
  assert.equal(handleRelay(room, a, a.meta, { to: 'b', d: { k: 'e', d: { v: 1, t: 'event', e: 'say', x: 'سلام' } } }, now), true);
  assert.equal(b.sent.at(-1).t, 'rly');
  assert.equal(b.sent.at(-1).from, 'a');
  // الرسالة الكبيرة بتتحسب من حد المعدل (الحماية قبل تحليل المحتوى) لكن مش بتتبعت
  const relayedBefore = b.sent.length;
  assert.equal(handleRelay(room, a, a.meta, { to: 'b', d: { k: 'e', pad: 'x'.repeat(600) } }, now), false);
  assert.equal(b.sent.length, relayedBefore);
  let ok = 0;
  for (let i = 0; i < 30; i++) {
    if (handleRelay(room, a, a.meta, { to: 'b', d: { k: 'm', b: 'AAAA' } }, now)) ok++;
  }
  assert.equal(ok, 23, 'اتنين اتحسبوا قبل الحلقة (رسالة ناجحة + رسالة كبيرة) → فاضل 23 من 25');
  assert.equal(b.sent.length, relayedBefore + 23);
  // بعد انتهاء النافذة يرجع يشتغل
  assert.equal(handleRelay(room, a, a.meta, { to: 'b', d: { k: 'm', b: 'AAAA' } }, now + 1001), true);
  assert.equal(handleRelay(room, a, a.meta, { to: 'a', d: {} }, now + 3000), false);
  assert.equal(handleRelay(room, a, a.meta, { to: 'ghost', d: {} }, now + 3000), false);
  // relay للاعب بعيد → مرفوض (مش بنبعت relay لغير القريبين)
  const far = add('far', 6000, 6000);
  assert.equal(handleRelay(room, a, a.meta, { to: 'far', d: { k: 'm', b: 'AAAA' } }, now + 3000), false);
  assert.equal(far.sent.length, 0);
});

test('recomputeGroups: يرسل التغييرات فقط ويحترم throttle + force', () => {
  const { room, add } = makeRoom();
  const a = add('a', 1000, 1000);
  const b = add('b', 1100, 1000);
  const c = add('c', 1200, 1000);
  assert.equal(recomputeGroups(room, 1000, false), 3);
  assert.deepEqual(a.sent.at(-1), { t: 'p2p', peers: ['b', 'c'] });
  assert.deepEqual(b.sent.at(-1), { t: 'p2p', peers: ['a', 'c'] });
  assert.deepEqual(c.sent.at(-1), { t: 'p2p', peers: ['b', 'a'] }); // حسب القرب: b أقرب
  const before = a.sent.length;
  // داخل نافذة RECOMPUTE (600ms) → مفيش شغل
  assert.equal(recomputeGroups(room, 1100, false), 0);
  assert.equal(a.sent.length, before);
  // نفس المواقع بعد النافذة → مفيش رسائل جديدة
  assert.equal(recomputeGroups(room, 2000, false), 0);
  // c ابتعد → التغييرات فقط
  c.meta.st.x = 3200;
  c.meta.st.y = 2200;
  assert.equal(recomputeGroups(room, 3000, true), 3); // a و b (فقدوا c) و c (بقت فاضية)
  assert.deepEqual(a.sent.at(-1), { t: 'p2p', peers: ['b'] });
  assert.deepEqual(b.sent.at(-1), { t: 'p2p', peers: ['a'] });
  assert.deepEqual(c.sent.at(-1), { t: 'p2p', peers: [] });
  assert.equal(room.p2p.groupChanges, 6);
});

test('iceServers: STUN مجاني افتراضي + ICE_SERVERS من البيئة', () => {
  const def = iceServers({});
  assert.ok(def[0].urls.some((u) => u.includes('stun.cloudflare.com')));
  assert.ok(def[0].urls.some((u) => u.includes('stun.l.google.com')));
  const custom = iceServers({ ICE_SERVERS: JSON.stringify([{ urls: 'turn:t.example:3478', username: 'u', credential: 'p' }]) });
  assert.equal(custom[0].urls, 'turn:t.example:3478');
  assert.deepEqual(iceServers({ ICE_SERVERS: 'not-json' }), def);
});

// ---------------------------------------------------------------- sync
test('InterpolationBuffer: يرفض القديم ويلعّن بين عينتين ويعيد الضبط عند القفز', () => {
  const buf = new InterpolationBuffer({ delayMs: 100 });
  assert.equal(buf.empty, true);
  assert.equal(buf.push({ seq: 10, x: 0, y: 0, angle: 0, move: 1, anim: 1 }, 1000), true);
  assert.equal(buf.push({ seq: 9, x: 5, y: 5, angle: 0, move: 1, anim: 1 }, 1010), false, 'seq أقدم مرفوض');
  assert.equal(buf.push({ seq: 10, x: 5, y: 5, angle: 0, move: 1, anim: 1 }, 1010), false, 'مكرر مرفوض');
  assert.equal(buf.push({ seq: 11, x: 100, y: 0, angle: Math.PI / 2, move: 1, anim: 1 }, 1100), true);
  // الهدف = 1100 - 100 = 1000 → أول عينة
  let s = buf.sample(1100);
  assert.equal(s.x, 0);
  // الهدف = 1150 - 100 = 1050 → منتصف المسافة
  s = buf.sample(1150);
  assert.ok(Math.abs(s.x - 50) < 1e-6);
  assert.ok(Math.abs(s.angle - Math.PI / 4) < 1e-6);
  // الهدف أحدث من كل العينات → الأحدث
  s = buf.sample(5000);
  assert.equal(s.x, 100);
  // قفزة كبيرة → مسح العينات القديمة
  assert.equal(buf.push({ seq: 12, x: 2000, y: 0, angle: 0, move: 1, anim: 1 }, 1200), true);
  assert.equal(buf.samples.length, 1);
  // لف seq حول 65535
  const wrap = new InterpolationBuffer({ delayMs: 0 });
  assert.equal(wrap.push({ seq: 65535, x: 0, y: 0, angle: 0 }, 0), true);
  assert.equal(wrap.push({ seq: 0, x: 1, y: 0, angle: 0 }, 10), true);
  assert.equal(wrap.push({ seq: 65535, x: 2, y: 0, angle: 0 }, 20), false);
});

test('SendRateAdapter: متحرك أسرع من واقف + الضغط والزحمة يقللوا المعدل', () => {
  const r = new SendRateAdapter();
  const moving = r.intervalMs({ moving: true, peers: 1, dt: 0.016 });
  const idle = r.intervalMs({ moving: false, peers: 1, dt: 0.016 });
  assert.ok(moving < idle);
  const r2 = new SendRateAdapter();
  const p0 = r2.intervalMs({ moving: true, peers: 1, dt: 0.016 });
  r2.notePressure(0.5);
  const p1 = r2.intervalMs({ moving: true, peers: 1, dt: 0 });
  assert.ok(p1 > p0, 'الضغط يبطّئ الإرسال');
  const r3 = new SendRateAdapter();
  r3.lastInterval = 0;
  const few = r3.intervalMs({ moving: true, peers: 1, dt: 0 });
  r3.lastInterval = 0;
  const many = r3.intervalMs({ moving: true, peers: 5, dt: 0 });
  assert.ok(many > few, 'أكتر من 3 أطراف يقلل المعدل');
});

// ---------------------------------------------------------------- connection manager (fakes)
class FakeSignaling {
  constructor(opts) {
    this.opts = opts;
    this.sent = [];
    this.signals = [];
    this.relays = [];
    this.closed = false;
    this.connected = true;
  }
  connect() { this.opts.onOpen({ reconnected: false }); }
  send(obj) { this.sent.push(obj); return true; }
  sendSignal(to, kind, d) { this.signals.push({ to, kind, d }); return true; }
  sendRelay(to, d) { this.relays.push({ to, d }); return true; }
  close() { this.closed = true; this.connected = false; }
  emit(msg) { this.opts.onMessage(msg); }
}

class FakePeer {
  constructor(o) {
    this.o = o;
    this.peerId = o.peerId;
    this.initiator = o.initiator;
    this.started = 0;
    this.offers = [];
    this.answers = [];
    this.ice = [];
    this.moves = [];
    this.events = [];
    this.closed = false;
    this.state = 'new';
    this.connected = false;
    this.moveOpen = false;
    this.eventOpen = false;
  }
  start() {
    this.started++;
    if (this.initiator) { this.state = 'connecting'; this.o.signal('offer', { sdp: `offer-${this.peerId}` }); }
    return Promise.resolve();
  }
  handleOffer(sdp) { this.offers.push(sdp); return Promise.resolve(); }
  handleAnswer(sdp) { this.answers.push(sdp); return Promise.resolve(); }
  addIce(c) { this.ice.push(c); return Promise.resolve(); }
  sendMove(buf) { this.moves.push(buf); return this.moveOpen; }
  sendEvent(type, data) { this.events.push({ type, data }); return this.eventOpen; }
  close() { this.closed = true; this.state = 'closed'; }
  connect() {
    this.state = 'connected';
    this.connected = true;
    this.moveOpen = true;
    this.eventOpen = true;
    this.o.onEventOpen?.();
    this.o.onState?.('connected');
  }
}

function makeManager(extra = {}) {
  const signals = [];
  const peers = [];
  const events = { moves: [], msgs: [], gone: [], status: [] };
  const mgr = new WebRTCConnectionManager({
    room: 'main',
    token: 'tok',
    localProfile: { name: 'أليس', avatar: { skin: 1, hair: 2, outfit: 0, hat: 0, trail: 1 }, level: 7, weapon: 1, kit: 'nova' },
    onRemoteMove: (id, sample) => events.moves.push([id, sample]),
    onRemoteEvent: (id, msg) => events.msgs.push([id, msg]),
    onRemoteGone: (id) => events.gone.push(id),
    onStatus: (s) => events.status.push(s),
    createSignaling: (opts) => { const s = new FakeSignaling(opts); signals.push(s); return s; },
    createPeer: (opts) => { const p = new FakePeer(opts); peers.push(p); return p; },
    ...extra,
  });
  return { mgr, signals, peers, events };
}

test('ConnectionManager: welcome → مجموعة → مبادر أصغر id → حركة ثنائية + حضور خشن', async (t) => {
  const { mgr, signals, peers, events } = makeManager();
  t.after(() => mgr.stop());
  mgr.start();
  const sig = signals[0];
  assert.equal(sig.opts.room, 'main');
  sig.emit({ t: 'welcome', id: 'alice', p2p: { on: true, proto: 1, maxPeers: 5, ice: [{ urls: 'stun:test' }], peers: [] } });
  assert.equal(mgr.selfId, 'alice');
  assert.deepEqual(mgr.iceServers, [{ urls: 'stun:test' }]);
  assert.equal(mgr.status().mode, 'online');

  // مجموعة جديدة: bob → alice أصغر → تبدأ الاتصال فورًا
  sig.emit({ t: 'p2p', peers: ['bob'] });
  await tick();
  assert.equal(peers.length, 1);
  const bob = peers[0];
  assert.equal(bob.initiator, true);
  assert.equal(bob.started, 1);
  assert.ok(sig.signals.some((s) => s.to === 'bob' && s.kind === 'offer' && s.d.sdp === 'offer-bob'));

  // اكتمل الاتصال → hello + state
  bob.connect();
  const hello = bob.events.find((e) => e.type === 'hello');
  assert.ok(hello);
  assert.equal(hello.data.p.name, 'أليس');
  assert.equal(hello.data.p.level, 7);
  assert.equal(hello.data.s.h, 100);

  // حضور خشن (pos) — أول استدعاء يبعت فورًا + أول state
  mgr.setLocalState({ x: 1810.5, y: 1240.25, angle: 1.25, move: 1, anim: 1, alive: true, hp: 100, weapon: 1 });
  const pos = sig.sent.find((m) => m.t === 'pos');
  assert.ok(pos, 'لازم يبعت pos');
  assert.equal(pos.x, 1810.5);
  assert.equal(pos.y, 1240.3); // الحضور الخشن يُدوَّر لأقرب 0.1
  const st = bob.events.find((e) => e.type === 'state');
  assert.ok(st, 'لازم يبعت state');
  assert.deepEqual(st.data.s, { a: 1, h: 100, w: 1, an: 1 });
  // مش هيبعت pos تاني خلال أقل من ثانية بدون قفزة
  mgr.setLocalState({ x: 1815, y: 1240, angle: 1.3, move: 1, anim: 1 });
  assert.equal(sig.sent.filter((m) => m.t === 'pos').length, 1);

  // حركة ثنائية 19 بايت عبر drc.m
  await sleep(90);
  mgr.setLocalState({ x: 1900, y: 1240, angle: 0.5, move: 2, anim: 2, alive: true, hp: 100, weapon: 1 });
  assert.ok(bob.moves.length >= 1, 'لازم يبعت move على القناة الثنائية');
  for (const b of bob.moves) assert.equal(b.byteLength, MOVE_BYTES);
  // ممكن تبقى أول عينة اتبعتت فورًا مع أول setLocalState، فنتأكد إن آخر حركة هي x=1900
  const decoded = decodeMove(bob.moves.at(-1));
  assert.ok(Math.abs(decoded.x - 1900) < 0.01);
  assert.equal(decoded.seq, bob.moves.length);
  assert.equal(decoded.move, 2);
  assert.equal(decoded.anim, 2);

  // استقبال حركة من bob (الإحصائيات الداخلية تُحسب في PeerConnection الحقيقي مش في المدير)
  bob.o.onMove(decodeMove(encodeMove({ seq: 77, x: 2100, y: 1300, angle: -1, move: 1, anim: 2, time: 5 })));
  assert.equal(events.moves.at(-1)[0], 'bob');
  assert.ok(Math.abs(events.moves.at(-1)[1].x - 2100) < 0.01);

  mgr.stop();
  assert.equal(sig.closed, true);
  assert.equal(mgr.peers.size, 0);
});

test('ConnectionManager: عرض وارد + glare + ICE مبكر + fallback relay + أحداث/حركة relay', async (t) => {
  const { mgr, signals, peers, events } = makeManager();
  t.after(() => mgr.stop());
  mgr.start();
  const sig = signals[0];
  sig.emit({ t: 'welcome', id: 'm1', p2p: { on: true, ice: [{ urls: 'stun:x' }], maxPeers: 5, peers: [] } });

  // ICE بيوصل قبل الـ offer → يتخزن مؤقتًا
  sig.emit({ t: 'sig', from: 'zcarol', kind: 'ice', d: { candidate: { candidate: 'cand-1' } } });
  sig.emit({ t: 'sig', from: 'zcarol', kind: 'offer', d: { sdp: 'sdp-carol' } });
  await tick(); await tick();
  assert.equal(peers.length, 1);
  const carol = peers[0];
  assert.equal(carol.initiator, false);
  assert.equal(carol.peerId, 'zcarol');
  assert.deepEqual(carol.offers, ['sdp-carol']);
  assert.equal(carol.ice.length, 1);
  assert.equal(mgr.proximity.has('zcarol'), true);

  // عرض من طرف أنا مُبادر له (glare) و id بتاعي أصغر → أتجاهله
  sig.emit({ t: 'p2p', peers: ['zbig'] }); // m1 < zbig → أنا مبادر
  await tick();
  const big = peers.find((p) => p.peerId === 'zbig');
  assert.ok(big && big.initiator);
  const before = big.handleOffer;
  sig.emit({ t: 'sig', from: 'zbig', kind: 'offer', d: { sdp: 'sdp-big' } });
  await tick();
  assert.equal(big.offers.length, 0, 'أصغر id يتجاهل عرض الخصم');
  void before;

  // فشل اتصال zcarol → relay
  carol.o.onState('failed');
  assert.equal(mgr.peers.has('zcarol'), false);
  assert.equal(mgr.relayPeers.has('zcarol'), true);
  assert.equal(mgr.metrics.snapshot().failures, 1);
  assert.equal(mgr.status().relay, 1);
  const relayHello = sig.relays.find((r) => r.to === 'zcarol' && r.d.k === 'e' && r.d.d.t === 'hello');
  assert.ok(relayHello, 'hello يتبعت عبر relay بعد الفشل');

  // حدث عام → مباشر لـ zbig (لو القناة مفتوحة) + relay لـ zcarol
  big.connect();
  mgr.setLocalState({ x: 1500, y: 1200, angle: 0, move: 0, anim: 0, alive: true, hp: 100, weapon: 0 });
  await sleep(90);
  mgr.sendEvent('event', { e: 'say', x: 'أهلًا' });
  assert.ok(big.events.some((e) => e.type === 'event' && e.data.e === 'say' && e.data.x === 'أهلًا'));
  const relaySay = sig.relays.find((r) => r.to === 'zcarol' && r.d.k === 'e' && r.d.d.t === 'event');
  assert.ok(relaySay);
  assert.equal(relaySay.d.d.e, 'say');

  // استقبال hello وحركة من zcarol عبر relay
  sig.emit({ t: 'rly', from: 'zcarol', d: { k: 'e', d: { v: PROTOCOL_VERSION, t: 'hello', p: { name: 'Carol' } } } });
  assert.equal(events.msgs.at(-1)[0], 'zcarol');
  assert.equal(events.msgs.at(-1)[1].t, 'hello');
  const b64 = Buffer.from(new Uint8Array(encodeMove({ seq: 5, x: 1234, y: 567, angle: 0.25, move: 1, anim: 1, time: 1 }))).toString('base64');
  sig.emit({ t: 'rly', from: 'zcarol', d: { k: 'm', b: b64 } });
  assert.equal(events.moves.at(-1)[0], 'zcarol');
  assert.ok(Math.abs(events.moves.at(-1)[1].x - 1234) < 0.01);
  // relay من طرف غير معروف يُرفض
  const n = events.msgs.length;
  sig.emit({ t: 'rly', from: 'stranger', d: { k: 'e', d: { v: PROTOCOL_VERSION, t: 'hello', p: {} } } });
  assert.equal(events.msgs.length, n);
  // relay كبير/مشوه يُرفض
  sig.emit({ t: 'rly', from: 'zcarol', d: { k: 'm', b: 'AAAA' } });
  assert.equal(events.moves.length, 1);

  // bye من zcarol → إزالة كاملة
  sig.emit({ t: 'sig', from: 'zcarol', kind: 'bye', d: {} });
  assert.equal(mgr.relayPeers.has('zcarol'), false);
  assert.equal(mgr.proximity.has('zcarol'), false);
  assert.ok(events.gone.includes('zcarol'));

  // خروج zbig من المجموعة → إغلاق اتصاله
  sig.emit({ t: 'p2p', peers: [] });
  assert.equal(mgr.peers.has('zbig'), false);
  assert.ok(big.closed);
  assert.ok(events.gone.includes('zbig'));

  // زومبي: الطرف الأكبر يستنى عرض الطرف الأصغر، ولو جه عرض يتقبل
  const m2 = makeManager();
  t.after(() => m2.mgr.stop());
  m2.mgr.start();
  m2.signals[0].emit({ t: 'welcome', id: 'zzz', p2p: { ice: [], maxPeers: 5, peers: [] } });
  m2.signals[0].emit({ t: 'p2p', peers: ['aaa'] });
  await tick();
  assert.equal(m2.peers.length, 0, 'الأكبر يستنى الطرف الأصغر يبدأ');
  assert.equal(m2.mgr._dialTimers.has('aaa'), true);
  m2.signals[0].emit({ t: 'sig', from: 'aaa', kind: 'offer', d: { sdp: 'sdp-aaa' } });
  await tick(); await tick();
  assert.equal(m2.peers.length, 1);
  assert.equal(m2.peers[0].initiator, false);
  assert.equal(m2.mgr._dialTimers.has('aaa'), false);
  m2.mgr.stop();

  // stop() بينضف كله
  mgr.stop();
  assert.equal(sig.closed, true);
  assert.equal(mgr.peers.size, 0);
  assert.equal(mgr.proximity.size(), 0);
});

test('ConnectionManager: relay move بيحترم معدل ~4 هرتز لكل طرف', async (t) => {
  const { mgr, signals, peers, events } = makeManager();
  t.after(() => mgr.stop());
  mgr.start();
  const sig = signals[0];
  sig.emit({ t: 'welcome', id: 'm1', p2p: { ice: [{ urls: 'stun:x' }], maxPeers: 5, peers: [] } });
  sig.emit({ t: 'sig', from: 'zpeer', kind: 'offer', d: { sdp: 's' } });
  await tick(); await tick();
  peers[0].o.onState('failed');
  const relayBefore = sig.relays.filter((r) => r.d.k === 'm').length;
  // 20 محاولة إرسال سريعة (≤ 1ms بينها) → relay move مرة واحدة فقط بسبب RELAY_MOVE_MS=250
  for (let i = 0; i < 20; i++) {
    mgr.rate.lastInterval = 0; // نجبر معدل الحركة المباشر على الإرسال السريع
    mgr._lastMoveSentAt = -Infinity;
    mgr.setLocalState({ x: 100 + i * 10, y: 100, angle: 0, move: 1, anim: 1, alive: true, hp: 100 });
  }
  const relayMoves = sig.relays.filter((r) => r.d.k === 'm').length - relayBefore;
  assert.equal(relayMoves, 1, 'relay الحركة محدود بـ 250ms');
  const relayMsg = sig.relays.find((r) => r.d.k === 'm');
  const decoded = decodeMove(Buffer.from(relayMsg.d.b, 'base64'));
  assert.ok(decoded && decoded.seq >= 1);
  assert.ok(events);
  // واقف من غير حركة: بعد 260ms (أكتر من 250ms) لازم مفيش relay move جديد لنفس الموضع
  const beforeIdle = sig.relays.filter((r) => r.d.k === 'm').length;
  await sleep(260);
  mgr.rate.lastInterval = 0;
  mgr._lastMoveSentAt = -Infinity;
  mgr.setLocalState({ x: 100, y: 100, angle: 0, move: 1, anim: 1, alive: true, hp: 100 });
  mgr.rate.lastInterval = 0;
  mgr._lastMoveSentAt = -Infinity;
  mgr.setLocalState({ x: 100, y: 100, angle: 0, move: 1, anim: 1, alive: true, hp: 100 });
  assert.equal(sig.relays.filter((r) => r.d.k === 'm').length, beforeIdle, 'واقف → مفيش relay moves متكررة');
  // أول حركة بعدها بترسل فورًا
  mgr.rate.lastInterval = 0;
  mgr._lastMoveSentAt = -Infinity;
  mgr.setLocalState({ x: 160, y: 100, angle: 0, move: 1, anim: 1, alive: true, hp: 100 });
  assert.equal(sig.relays.filter((r) => r.d.k === 'm').length, beforeIdle + 1, 'الحركة بترسل relay move');
  assert.ok(decodeMove(Buffer.from(sig.relays.filter((r) => r.d.k === 'm').at(-1).d.b, 'base64')).x > 150);
  mgr.stop();
});

test('ConnectionManager: watchdog للاتصال المعلّق → relay + استقبال relay من طرف قريب يرقّيه لـ relay', async (t) => {
  const { mgr, signals, peers, events } = makeManager({ connectTimeoutMs: 40 });
  t.after(() => mgr.stop());
  mgr.start();
  const sig = signals[0];
  sig.emit({ t: 'welcome', id: 'aaa', p2p: { ice: [], maxPeers: 5, peers: [] } });
  sig.emit({ t: 'p2p', peers: ['bbb'] });
  await tick();
  assert.equal(peers.length, 1);
  // الاتصال المباشر فضل 'new' (مثلاً ICE ماجابش أي مرشحين) → الـ watchdog لازم يحوّله relay
  await sleep(80);
  assert.equal(mgr.peers.has('bbb'), false);
  assert.equal(mgr.relayPeers.has('bbb'), true);
  assert.equal(mgr.metrics.snapshot().failures >= 1, true);
  assert.ok(sig.relays.some((r) => r.to === 'bbb' && r.d.k === 'e' && r.d.d.t === 'hello'));

  // طرف تاني 'ccc' اتصاله المباشر شغال محليًا لكنه بعتلنا relay → نرقّيه ونقفل الاتصال المباشر ونرد عبر relay
  sig.emit({ t: 'p2p', peers: ['bbb', 'ccc'] });
  await tick();
  const c = peers.find((p) => p.peerId === 'ccc');
  assert.ok(c);
  c.connect();
  assert.equal(mgr.relayPeers.has('ccc'), false);
  assert.equal(mgr.status().direct, 1);
  sig.emit({ t: 'rly', from: 'ccc', d: { k: 'e', d: { v: PROTOCOL_VERSION, t: 'hello', p: { name: 'C' } } } });
  assert.equal(mgr.relayPeers.has('ccc'), true);
  assert.equal(c.closed, true);
  assert.equal(events.msgs.at(-1)[0], 'ccc');
  // عند الترقية لـ relay لازم نبعت hello لـ ccc كذلك (بدونها الطرف التاني مش هيعرف مين إحنا)
  assert.ok(sig.relays.some((r) => r.to === 'ccc' && r.d.k === 'e' && r.d.d.t === 'hello'), 'لازم hello عبر relay عند الترقية');
  mgr.sendEvent('event', { e: 'say', x: 'hi' });
  assert.ok(sig.relays.some((r) => r.to === 'ccc' && r.d.k === 'e' && r.d.d.t === 'event'));
});

// ---------------------------------------------------------------- diagnostics
test('diagnostics: لافتة عربية واضحة لكل حالة', () => {
  assert.equal(formatNetLabel(null), '');
  assert.match(formatNetLabel({ mode: 'connecting' }), /الاتصال/);
  assert.match(formatNetLabel({ mode: 'joining' }), /الدخول/);
  assert.match(formatNetLabel({ mode: 'reconnecting' }), /إعادة الاتصال/);
  assert.match(formatNetLabel({ mode: 'online', direct: 2, relay: 0, group: 3, queue: 0, metrics: { rttMs: 42 } }), /مباشر 2.*مجموعة 3.*42ms/);
  assert.match(formatNetLabel({ mode: 'online', direct: 1, relay: 1, group: 2, queue: 0, metrics: {} }), /relay 1/);
  assert.match(formatNetLabel({ mode: 'online', queue: 4 }), /الانتظار/);
  assert.match(formatNetLabel({ mode: 'online', closedReason: 'replaced' }), /تبويب/);
  const d = netStatusDetails({ mode: 'online', wsOpen: true, direct: 1, relay: 0, group: 1, metrics: { rttMs: 10 } });
  assert.equal(d.ws, 'open');
  assert.equal(d.rttMs, 10);
});
