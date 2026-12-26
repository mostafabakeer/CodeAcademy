// Live Phase 4b authority smoke test (local wrangler + mock-supabase)
// Usage: node game/tests/live-authority.mjs [base=http://127.0.0.1:8787]
import assert from 'node:assert/strict';

const BASE = process.argv[2] || 'http://127.0.0.1:8787';
const WS = BASE.replace('http', 'ws') + '/ws?room=main&token=';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function once(ws, pred, ms = 5000) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => { cleanup(); reject(new Error('timeout waiting for message')); }, ms);
    const onMsg = (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (pred(msg)) { cleanup(); resolve(msg); }
    };
    const onClose = () => { cleanup(); reject(new Error('ws closed')); };
    const cleanup = () => { clearTimeout(t); ws.removeEventListener('message', onMsg); ws.removeEventListener('close', onClose); };
    ws.addEventListener('message', onMsg);
    ws.addEventListener('close', onClose);
  });
}

async function register(name) {
  const res = await fetch(BASE + '/api/register', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username: name, pin: '1234', grade: 9 }),
  });
  const data = await res.json();
  assert.equal(res.ok, true, 'register failed: ' + JSON.stringify(data));
  assert.ok(data.token);
  return data;
}

async function connect(token) {
  const ws = new WebSocket(WS + encodeURIComponent(token));
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', () => reject(new Error('ws error')), { once: true });
  });
  return ws;
}

async function main() {
  const nameA = 'auth_a_' + Date.now().toString(36).slice(-4);
  const nameB = 'auth_b_' + Date.now().toString(36).slice(-4);
  const a = await register(nameA);
  const b = await register(nameB);
  const wsA = await connect(a.token);
  const wsB = await connect(b.token);

  const welcomeA = await once(wsA, (m) => m.t === 'welcome');
  const welcomeB = await once(wsB, (m) => m.t === 'welcome');
  assert.equal(welcomeA.p2p?.auth, true, 'welcomeA missing p2p.auth');
  assert.equal(welcomeB.p2p?.auth, true, 'welcomeB missing p2p.auth');
  assert.ok(typeof welcomeA.id === 'string' && welcomeA.id);
  console.log('welcome auth ok, ids', welcomeA.id, welcomeB.id);

  // Move A near box_0 (330,580) using authoritative mv
  wsA.send(JSON.stringify({ t: 'mv', x: 330, y: 580, angle: 0 }));
  await sleep(200);

  // Interact -> quiz (server keeps correct answer)
  wsA.send(JSON.stringify({ t: 'interact' }));
  const quiz = await once(wsA, (m) => m.t === 'quiz' || m.t === 'hint' || m.t === 'error', 4000);
  assert.equal(quiz.t, 'quiz', 'expected quiz got ' + JSON.stringify(quiz));
  assert.equal(quiz.question.correct, undefined, 'server must not leak correct answer');
  assert.ok(Array.isArray(quiz.question.options) && quiz.question.options.length >= 2);
  console.log('quiz ok (no correct leaked), q=', quiz.question.text.slice(0, 30));

  // Wrong answer / timeout path (-1) should be handled server-side
  wsA.send(JSON.stringify({ t: 'answer', choice: -1 }));
  const qr = await once(wsA, (m) => m.t === 'quiz_result', 4000);
  assert.equal(qr.correct, false);
  assert.ok(['timeout', 'expired', 'wrong'].includes(qr.error) || qr.cooldown > 0 || qr.correctText);
  console.log('quiz_result timeout ok', { error: qr.error, cooldown: qr.cooldown, hasCorrectText: !!qr.correctText });

  // Bank attempt with no KP should get hint
  wsA.send(JSON.stringify({ t: 'mv', x: 1800, y: 1058, angle: 0 }));
  await sleep(150);
  wsA.send(JSON.stringify({ t: 'interact' }));
  const bankMsg = await once(wsA, (m) => m.t === 'hint' || m.t === 'banked' || m.t === 'error', 4000);
  assert.equal(bankMsg.t, 'hint');
  console.log('bank no-kp hint ok', bankMsg.text);

  // Combat: place both in arena-ish free area, B attacks A (A has protection maybe; but just check message flow)
  wsA.send(JSON.stringify({ t: 'mv', x: 1000, y: 1000, angle: 0 }));
  wsB.send(JSON.stringify({ t: 'mv', x: 1020, y: 1000, angle: Math.PI }));
  await sleep(250);
  wsB.send(JSON.stringify({ t: 'atk', target: welcomeA.id }));
  const atkMsg = await once(wsB, (m) => ['hit', 'error', 'hint'].includes(m.t), 4000).catch(() => null);
  // may be protected or pvp rules; but server must respond deterministically, not crash
  console.log('atk response', atkMsg);

  // Speed sanity: normal move accepted (no snap)
  wsA.send(JSON.stringify({ t: 'mv', x: 1010, y: 1000, angle: 0, d: 1 }));
  const snap = await once(wsA, (m) => m.t === 'snap', 700).catch(() => null);
  assert.equal(snap, null, 'normal dash-adjacent move should not snap');
  console.log('no-snap ok');

  wsA.close(); wsB.close();
  console.log('LIVE AUTHORITY SMOKE: PASS');
}

main().catch((e) => { console.error(e); process.exit(1); });
