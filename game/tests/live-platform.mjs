import fs from 'node:fs';
import crypto from 'node:crypto';

const BASE = (process.argv[2] || process.env.LIVE_BASE || 'http://127.0.0.1:8787').replace(/\/+$/, '');
const WS_BASE = BASE.replace(/^http/, 'ws');
const ROOM = `qa-plat-${Date.now().toString(36)}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function readDevVars(p) {
  const out = {};
  for (const raw of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(raw);
    if (!m) continue;
    let v = m[2];
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    out[m[1]] = v;
  }
  return out;
}

function b64url(bytes) {
  return Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function b64urlText(s) { return b64url(Buffer.from(s, 'utf8')); }

async function hmacSign(secret, data) {
  const key = await crypto.webcrypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.webcrypto.subtle.sign('HMAC', key, new TextEncoder().encode(data));
  return b64url(new Uint8Array(sig));
}
async function platformUsername(secret, uid) {
  // Must match game/worker/src/api.js platformUsername(): HMAC-SHA256(secret, "platform:<uid>") -> "p" + first 12 hex chars
  const key = await crypto.webcrypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const digest = await crypto.webcrypto.subtle.sign('HMAC', key, new TextEncoder().encode(`platform:${uid}`));
  const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  return `p${hex.slice(0, 12)}`;
}
async function signTicket(bridge, payload) {
  const part = b64urlText(JSON.stringify(payload));
  return `${part}.${await hmacSign(bridge, part)}`;
}

let failed = 0;
function check(name, cond, extra = '') {
  if (cond) console.log(`  ok   ${name}${extra ? ' — ' + extra : ''}`);
  else { failed++; console.log(`  FAIL ${name}${extra ? ' — ' + extra : ''}`); }
}

async function post(path, body) {
  const res = await fetch(`${BASE}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => null);
  return { res, data };
}
async function get(path, token) {
  const res = await fetch(`${BASE}${path}`, { headers: { authorization: `Bearer ${token}` } });
  const data = await res.json().catch(() => null);
  return { res, data };
}

async function connectWs(token) {
  return await new Promise((resolve, reject) => {
    const ws = new WebSocket(`${WS_BASE}/ws?room=${encodeURIComponent(ROOM)}&t=${encodeURIComponent(token)}`);
    const to = setTimeout(() => { try { ws.close(); } catch {} reject(new Error('welcome timeout')); }, 8000);
    ws.onmessage = (ev) => {
      let m; try { m = JSON.parse(ev.data); } catch { return; }
      if (m.t === 'welcome') { clearTimeout(to); resolve({ ws, welcome: m }); }
    };
    ws.onerror = () => { clearTimeout(to); reject(new Error('ws error')); };
    ws.onclose = (e) => { /* ignore after resolve */ };
  });
}

const env = readDevVars(new URL('../worker/.dev.vars', import.meta.url));
const BRIDGE = env.BRIDGE_TOKEN;
const GAME_JWT_SECRET = env.GAME_JWT_SECRET;
if (!BRIDGE || !GAME_JWT_SECRET) {
  console.error('missing BRIDGE_TOKEN or GAME_JWT_SECRET in game/worker/.dev.vars');
  process.exit(2);
}

const uid = `9${Date.now().toString().slice(-7)}`;
const displayName = 'أحمد علي';
const grade = 12;
const expectedUsername = await platformUsername(GAME_JWT_SECRET, uid); // matches server (secret = GAME_JWT_SECRET || BRIDGE_TOKEN)
const ticket = await signTicket(BRIDGE, { typ: 'play', uid, name: displayName, grade, exp: Date.now() + 60_000 });

console.log(`[live-platform] base=${BASE} room=${ROOM} uid=${uid}`);
console.log(`[live-platform] expected username=${expectedUsername} (derived, no secrets printed)`);

try {
  // 1) first login via platform ticket
  const r1 = await post('/api/auth/platform', { ticket });
  check('POST /api/auth/platform status 200', r1.res.status === 200, `status=${r1.res.status} err=${r1.data?.error || ''}`);
  check('ok=true', r1.data?.ok === true);
  check('created=true لأول دخول', r1.data?.created === true, `created=${r1.data?.created}`);
  check('platform=true', r1.data?.platform === true);
  check('displayName عربي صحيح', r1.data?.displayName === displayName, `displayName=${r1.data?.displayName}`);
  check('grade محفوظ', r1.data?.grade === grade, `grade=${r1.data?.grade}`);
  check('profile.username = الاسم المشتق', r1.data?.profile?.username === expectedUsername, `got=${r1.data?.profile?.username}`);
  check('token موجود', typeof r1.data?.token === 'string' && r1.data.token.length > 20);
  const token = r1.data?.token;
  const profileId = r1.data?.profile?.id;

  // 2) second login same ticket/uid -> same profile, created false
  const r2 = await post('/api/auth/platform', { ticket });
  check('الدخول التاني status 200', r2.res.status === 200, `status=${r2.res.status}`);
  check('created=false ثاني مرة', r2.data?.created === false, `created=${r2.data?.created}`);
  check('نفس profile.id', r2.data?.profile?.id === profileId, `id1=${profileId} id2=${r2.data?.profile?.id}`);
  check('نفس username', r2.data?.profile?.username === expectedUsername);

  // 3) GET /api/me with token
  const me = await get('/api/me', token);
  check('GET /api/me status 200', me.res.status === 200, `status=${me.res.status}`);
  check('/api/me يعيد نفس البروفايل', me.data?.profile?.id === profileId && me.data?.profile?.username === expectedUsername, `id=${me.data?.profile?.id} username=${me.data?.profile?.username}`);

  // 4) WS welcome
  const { ws, welcome } = await connectWs(token);
  try {
    check('WS welcome وصل', !!welcome && welcome.t === 'welcome');
    check('welcome.id = profile id', welcome.id === profileId, `welcome.id=${welcome?.id}`);
    check('welcome.you.name = username المشتق (هوية السيرفر)', welcome.you?.name === expectedUsername, `you.name=${welcome.you?.name}`);
    check('welcome.p2p موجود', !!welcome.p2p && typeof welcome.p2p.maxPeers === 'number', `p2p=${JSON.stringify(welcome.p2p)}`);
  } finally { try { ws.close(); } catch {} }

  // 5) bad ticket -> 401 ticket_invalid
  const bad = await post('/api/auth/platform', { ticket: 'bad.ticket' });
  check('تذكرة تالفة -> 401', bad.res.status === 401, `status=${bad.res.status}`);
  check('error=ticket_invalid', bad.data?.error === 'ticket_invalid', `error=${bad.data?.error}`);

  // 6) /api/register cannot claim platform username with 4-digit PIN
  const claim = await post('/api/register', { username: expectedUsername, pin: '1234', grade: 11 });
  check('/api/register على اسم المنصة بـ1234 مرفوض 401', claim.res.status === 401, `status=${claim.res.status}`);
  check('error=bad_pin', claim.data?.error === 'bad_pin', `error=${claim.data?.error}`);
} catch (err) {
  failed++;
  console.log(`  FAIL exception — ${err && err.stack || err}`);
}

console.log(`\n[live-platform] ${failed ? 'FAILED' : 'ALL PASSED'} (${failed} failures)`);
process.exit(failed ? 1 : 0);
