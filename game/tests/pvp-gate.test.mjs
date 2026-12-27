// ============================================================
// اختبارات بوابة PvP (10 إجابات صحيحة من الصناديق قبل السماح بالقتال)
//   node --test game/tests/pvp-gate.test.mjs
// تغطي:
//   1) اللاعب الجديد يبدأ مقفول (welcome / snapshot / join).
//   2) المقفول ممنوع يهجم (pvp_locked) ومحدش يقدر يأذيه (protected + killPlayerLocked).
//   3) الحلبة بتتجاهل المقفولين تمامًا (مش مشارك، مفيش ضرر انكماش، مش بيفوز).
//   4) العدّاد بيزيد بس من إجابة صحيحة على صندوق، كل صندوق مرة واحدة في الجلسة،
//      وبيقف عند 10، وبيطلع بث pvp_unlock وبيفتح الهجوم فورًا.
//   5) الإحياء بعد الموت مايصفّرش العدّاد، والخروج وإعادة الدخول (جلسة جديدة) يصفّره.
//   6) مسار /internal/answer (جسر المنصة) مش بيحسب في البوابة.
// ============================================================
import test from 'node:test';
import assert from 'node:assert/strict';
import { GameRoom } from '../worker/src/room.js';

const realNow = Date.now;
const JWT = 'room-token-for-tests';
const BASE_CLOCK = 1_900_000_000_000;
let clock = BASE_CLOCK;

const flush = () => new Promise((r) => setImmediate(r));
const advance = (ms) => { clock += ms; };

class FakeSocket {
  constructor(state) {
    this.state = state;
    this.attachment = null;
    this.inbox = [];
  }
  send(raw) { this.inbox.push(JSON.parse(raw)); }
  serializeAttachment(v) { this.attachment = v == null ? v : JSON.parse(JSON.stringify(v)); }
  deserializeAttachment() { return this.attachment || {}; }
  close() { this.state.sockets.delete(this); }
  drain() { const out = this.inbox.slice(); this.inbox.length = 0; return out; }
  find(type, pred = () => true) { return this.inbox.find((m) => m.t === type && pred(m)) || null; }
}

class FakeState {
  constructor() {
    this.sockets = new Set();
    this._alarm = null;
    const self = this;
    this.storage = {
      async get() { return null; },
      async put() {},
      async getAlarm() { return self._alarm; },
      async setAlarm(at) { self._alarm = at; },
    };
  }
  async blockConcurrencyWhile(fn) { await fn(); }
  acceptWebSocket(ws) { this.sockets.add(ws); }
  getWebSockets() { return [...this.sockets]; }
}

function makeProfile(id) {
  return {
    id, username: `user_${id}`, display_name: `لاعب ${id}`, grade: 11, avatar: {},
    level: 20, xp: 2000, lp: 0, kp: 0, bank: 0, coins: 0, max_hp: 100,
    kills: 0, deaths: 0, correct: 0, wrong: 0, lp_today: 0, lp_day: '',
    equipped_weapon: null, banned: false,
  };
}

function setup(t, ids) {
  clock = BASE_CLOCK;
  Date.now = () => clock;
  const profiles = {};
  for (const id of ids) profiles[id] = makeProfile(id);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    const method = String(init.method || 'GET').toUpperCase();
    const respond = (body) => ({ ok: true, status: 200, text: async () => (body === undefined ? '' : JSON.stringify(body)) });
    if (u.includes('/rest/v1/rpc/')) return respond({ ok: true, bank: 0, kp: 0 });
    if (u.includes('/rest/v1/sessions')) {
      if (method === 'POST') return respond([{ id: `sess-${clock}`, started_at: new Date(clock).toISOString() }]);
      return respond([]);
    }
    if (u.includes('/rest/v1/profiles')) {
      if (method === 'PATCH') return respond([]);
      const m = /[?&]id=eq\.([^&]+)/.exec(u);
      const id = m ? decodeURIComponent(m[1]) : '';
      return respond(profiles[id] ? [profiles[id]] : []);
    }
    return respond([]);
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
    Date.now = realNow;
  });
  const state = new FakeState();
  const room = new GameRoom(state, { GAME_JWT_SECRET: JWT });
  let qseq = 0;
  room.pickQuestion = async () => ({ id: `q${++qseq}`, text: 'سؤال تجريبي', options: ['خطأ', 'صح'], correct: 1 });
  return { room, state, profiles };
}

async function join(room, state, pid) {
  await flush();
  const ws = new FakeSocket(state);
  state.acceptWebSocket(ws);
  const stats = await room.loadStats(pid);
  await room.admit(ws, pid, stats, { id: `sess-${pid}-${clock}`, endsAt: clock + 30 * 60 * 1000, resumed: true });
  return ws;
}

function stOf(room, pid) {
  const entry = room.byPid(pid);
  assert.ok(entry, `player ${pid} should be online`);
  return entry.st;
}

async function send(room, ws, msg) {
  ws.drain();
  await room.webSocketMessage(ws, JSON.stringify(msg));
  return ws.drain();
}

async function answerBox(room, ws, pid, boxId, { correct = true, advanceMs = 1200 } = {}) {
  const box = room.boxes.find((b) => b.id === boxId);
  assert.ok(box, `box ${boxId} should exist`);
  box.active = true;
  box.respawnAt = 0;
  const st = stOf(room, pid);
  advance(advanceMs);
  st.x = box.x;
  st.y = box.y;
  const quizMsgs = await send(room, ws, { t: 'interact' });
  const quiz = quizMsgs.find((m) => m.t === 'quiz');
  assert.ok(quiz, `expected quiz for ${boxId}`);
  assert.equal(quiz.boxId, boxId);
  const resMsgs = await send(room, ws, { t: 'answer', choice: correct ? 1 : 0 });
  const res = resMsgs.find((m) => m.t === 'quiz_result');
  assert.ok(res, `expected quiz_result for ${boxId}`);
  return res;
}

function unlockFx(st, map = {}) {
  st.pvpCorrect = 10;
  st.pvpBoxes = map;
  st.protectionUntil = 0;
  st.immunityUntil = 0;
}

test('بوابة PvP: اللاعب الجديد يبدأ مقفول في welcome و snapshot و join', async (t) => {
  const { room, state } = setup(t, ['a', 'b']);
  const a = await join(room, state, 'a');
  const aWelcome = a.find('welcome');
  assert.deepEqual(aWelcome.you.pvp, { correct: 0, needed: 10, unlocked: false });

  const b = await join(room, state, 'b');
  const bWelcome = b.find('welcome');
  const aInSnapshot = bWelcome.players.find((p) => p.id === 'a');
  assert.ok(aInSnapshot);
  assert.equal(aInSnapshot.pvpUnlocked, false);

  const joinMsg = a.find('join', (m) => m.p.id === 'b');
  assert.ok(joinMsg);
  assert.equal(joinMsg.p.pvpUnlocked, false);
});

test('بوابة PvP: المقفول ممنوع يهجم، ومحدش يقدر يأذيه، وبعد الفتح الهجوم يشتغل', async (t) => {
  const { room, state } = setup(t, ['a', 'b']);
  const a = await join(room, state, 'a');
  const b = await join(room, state, 'b');
  const sa = stOf(room, 'a');
  const sb = stOf(room, 'b');
  // خارج الساحة الآمنة (البراري) ومن غير حماية المبتدئين عشان نعزل البوابة.
  sa.x = 1800; sa.y = 1800; sa.protectionUntil = 0; sa.immunityUntil = 0;
  sb.x = 1840; sb.y = 1800; sb.protectionUntil = 0; sb.immunityUntil = 0;

  // 1) مهاجم مقفول ضد ضحية مفتوحة → pvp_locked
  unlockFx(sb);
  advance(400);
  let out = await send(room, a, { t: 'atk', target: 'b' });
  let err = out.find((m) => m.t === 'error');
  assert.ok(err, 'locked attacker must get an error');
  assert.equal(err.reason, 'pvp_locked');
  assert.equal(err.correct, 0);
  assert.equal(err.needed, 10);
  assert.equal(sb.hp, 100, 'target must not lose hp');
  assert.equal(sa.lastCombatAt, 0, 'locked attacker must not start combat');

  // 2) مهاجم مفتوح ضد ضحية مقفولة → protected
  unlockFx(sa);
  sb.pvpCorrect = 0; sb.pvpBoxes = {};
  advance(400);
  out = await send(room, a, { t: 'atk', target: 'b' });
  err = out.find((m) => m.t === 'error');
  assert.ok(err);
  assert.equal(err.reason, 'protected');
  assert.equal(sb.hp, 100, 'gate-locked victim must not lose hp');
  assert.equal(sa.lastCombatAt, 0, 'no combat state on refused attack');

  // 3) محاولة قتل مباشرة (حلبة/أي مسار داخلي) للمقفول → مرفوضة
  const entryB = room.byPid('b');
  await room.killPlayerLocked(entryB, 'a', clock);
  assert.equal(sb.alive, true);
  assert.equal(sb.hp, 100);
  assert.equal(sb.deaths, 0);

  // 4) الاتنين مفتوحين → الضربة تتحسب
  unlockFx(sa);
  unlockFx(sb);
  advance(400);
  b.drain();
  out = await send(room, a, { t: 'atk', target: 'b' });
  assert.equal(out.some((m) => m.t === 'error'), false, 'unlocked attack should not error');
  assert.equal(stOf(room, 'b').hp, 66);
  const hit = b.find('hit', (m) => m.id === 'b');
  assert.ok(hit, 'hit broadcast should reach victim');
  assert.equal(hit.by, 'a');
  assert.equal(hit.dmg, 34);
});

test('بوابة PvP: الحلبة بتتجاهل المقفولين (مش مشارك، مفيش ضرر انكماش، مش بيفوز)', async (t) => {
  const { room, state } = setup(t, ['locked', 'b', 'c']);
  await join(room, state, 'locked');
  const b = await join(room, state, 'b');
  const c = await join(room, state, 'c');
  const sLocked = stOf(room, 'locked');
  const sb = stOf(room, 'b');
  const sc = stOf(room, 'c');
  for (const s of [sLocked, sb, sc]) { s.protectionUntil = 0; s.immunityUntil = 0; }
  unlockFx(sb);
  unlockFx(sc);

  const ev = room.arena;
  room.startArenaLocked(clock);
  // locked خارج نصف قطر الانكماش بس جوه أقصى نصف قطر (380) — كان هياخد ضرر لو كان مشارك.
  sLocked.x = 2100; sLocked.y = 480; // d = 300
  sb.x = 2050; sb.y = 480;           // d = 250
  sc.x = 1800; sc.y = 480;           // d = 0

  advance(100_000); // 100 ثانية → نصف القطر ≈ 217
  await room.updateArena(clock);
  assert.equal(ev.participants.has('locked'), false, 'locked player must not be an arena participant');
  assert.equal(ev.participants.has('b'), true);
  assert.equal(ev.participants.has('c'), true);
  assert.equal(stOf(room, 'locked').hp, 100, 'locked player takes no shrink damage');
  assert.equal(stOf(room, 'b').hp, 93, 'unlocked participant outside radius takes shrink damage');
  assert.equal(stOf(room, 'c').hp, 100, 'unlocked participant at center is safe');

  // b يموت (مسموح لأنه مفتوح) → آخر واحد متبقي في المشاركين هو c، مش locked.
  await room.killPlayerLocked(room.byPid('b'), null, clock);
  assert.equal(stOf(room, 'b').alive, false);
  c.drain();
  advance(1_000);
  await room.updateArena(clock);
  assert.equal(ev.active, false, 'arena should end with one participant left');
  const win = c.find('arena_win');
  assert.ok(win, 'only the unlocked participant should win');
  const endMsg = c.find('arena_end');
  assert.ok(endMsg && endMsg.winner === 'c');
});

test('بوابة PvP: العدّاد من الصناديق فقط، كل صندوق مرة واحدة، يقف عند 10، ويفتح القتال', async (t) => {
  const { room, state } = setup(t, ['a', 'b', 'c']);
  const a = await join(room, state, 'a');
  const b = await join(room, state, 'b');

  // إجابة غلط → مفيش عدّ
  let res = await answerBox(room, a, 'a', 'box_0', { correct: false });
  assert.equal(res.correct, false);
  assert.deepEqual(res.pvp, { correct: 0, needed: 10, unlocked: false });

  // إجابة صح على box_0 → 1 (بعد ما يعدّي كولداون الإجابة الغلط 6 ثواني)
  advance(6_500);
  res = await answerBox(room, a, 'a', 'box_0', { correct: true });
  assert.equal(res.correct, true);
  assert.deepEqual(res.pvp, { correct: 1, needed: 10, unlocked: false });
  assert.equal(res.pvpUnlockedNow, false);

  // نفس الصندوق تاني بعد ما يرجع → مايزيدش
  advance(12_000);
  res = await answerBox(room, a, 'a', 'box_0', { correct: true });
  assert.equal(res.pvp.correct, 1, 'same box must count once per session');

  // 9 صناديق جديدة → يوصل 10 ويفتح
  b.drain();
  for (let i = 1; i <= 9; i++) {
    res = await answerBox(room, a, 'a', `box_${i}`, { correct: true });
    assert.equal(res.pvp.correct, i + 1, `after box_${i}`);
    if (i < 9) {
      assert.equal(res.pvp.unlocked, false);
      assert.equal(res.pvpUnlockedNow, false);
    }
  }
  assert.deepEqual(res.pvp, { correct: 10, needed: 10, unlocked: true });
  assert.equal(res.pvpUnlockedNow, true);
  assert.equal(stOf(room, 'a').pvpCorrect, 10);

  // بث pvp_unlock للاعبين التانيين
  const unlockMsg = b.find('pvp_unlock', (m) => m.id === 'a');
  assert.ok(unlockMsg, 'other players should receive pvp_unlock');
  assert.equal(unlockMsg.name, stOf(room, 'a').name);

  // صندوق 11 → العدّاد يقف عند 10 ومفيش فتح جديد
  res = await answerBox(room, a, 'a', 'box_10', { correct: true });
  assert.deepEqual(res.pvp, { correct: 10, needed: 10, unlocked: true });
  assert.equal(res.pvpUnlockedNow, false);
  assert.equal(Object.keys(stOf(room, 'a').pvpBoxes).length, 10);

  // لاعب تالت داخل جديد → snapshot بيوضح إن a مفتوح
  const c = await join(room, state, 'c');
  const cWelcome = c.find('welcome');
  assert.equal(cWelcome.players.find((p) => p.id === 'a').pvpUnlocked, true);
  assert.equal(cWelcome.players.find((p) => p.id === 'b').pvpUnlocked, false);

  // دلوقتي a يقدر يهجم على b (بعد ما نفتح b ونبعّدهم عن الساحة الآمنة)
  unlockFx(stOf(room, 'a'));
  unlockFx(stOf(room, 'b'));
  stOf(room, 'a').x = 1800; stOf(room, 'a').y = 1800;
  stOf(room, 'b').x = 1830; stOf(room, 'b').y = 1800;
  advance(400);
  c.drain(); b.drain();
  const out = await send(room, a, { t: 'atk', target: 'b' });
  assert.equal(out.some((m) => m.t === 'error'), false);
  assert.equal(stOf(room, 'b').hp, 66);
  assert.ok(b.find('hit', (m) => m.id === 'b'));
});

test('بوابة PvP: الإحياء يحافظ على العدّاد، والخروج وإعادة الدخول يصفّره، وجسر المنصة لا يحسب', async (t) => {
  const { room, state } = setup(t, ['a', 'c']);
  const a = await join(room, state, 'a');
  await join(room, state, 'c');

  for (let i = 0; i < 10; i++) await answerBox(room, a, 'a', `box_${i}`, { correct: true });
  assert.equal(stOf(room, 'a').pvpCorrect, 10);
  assert.equal(stOf(room, 'a').alive, true);

  // موت وإحياء (بعد الفتح): العدّاد يفضل 10
  const sa = stOf(room, 'a');
  sa.alive = false;
  sa.hp = 0;
  sa.respawnAt = clock + 3000;
  advance(3_500);
  await room.tick();
  const afterRespawn = stOf(room, 'a');
  assert.equal(afterRespawn.alive, true, 'player should respawn');
  assert.equal(afterRespawn.pvpCorrect, 10, 'respawn must keep gate count');
  assert.equal(Object.keys(afterRespawn.pvpBoxes).length, 10);

  // مسار جسر المنصة /internal/answer مش بيزوّد عدّاد البوابة
  const resp = await room.fetch(new Request('https://room.internal/internal/answer', {
    method: 'POST',
    headers: { 'x-room-token': JWT, 'content-type': 'application/json' },
    body: JSON.stringify({ pid: 'c', lp: 10, kp: 10, coins: 4, xp: 12 }),
  }));
  assert.equal(resp.status, 200);
  const sc = stOf(room, 'c');
  assert.equal(sc.pvpCorrect, 0);
  assert.equal(sc.pvpBoxes && Object.keys(sc.pvpBoxes).length, 0);

  // /internal/live بيوضح حالة البوابة
  const liveRes = await room.fetch(new Request('https://room.internal/internal/live', {
    headers: { 'x-room-token': JWT },
  }));
  const live = await liveRes.json();
  const liveA = live.players.find((p) => p.id === 'a');
  const liveC = live.players.find((p) => p.id === 'c');
  assert.equal(liveA.pvpLocked, false);
  assert.equal(liveA.pvpCorrect, 10);
  assert.equal(liveC.pvpLocked, true);
  assert.equal(liveC.pvpCorrect, 0);

  // خروج وإعادة دخول = جلسة جديدة → العدّاد يتصفّر
  await room.dropSocket(a);
  const a2 = await join(room, state, 'a');
  const welcome = a2.find('welcome');
  assert.deepEqual(welcome.you.pvp, { correct: 0, needed: 10, unlocked: false });
  const fresh = stOf(room, 'a');
  assert.equal(fresh.pvpCorrect, 0);
  assert.deepEqual(fresh.pvpBoxes, {});
});
