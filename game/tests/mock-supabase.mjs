// ============================================================
// Mock Supabase REST محلي لاختبار الـ Worker + الـ DO محليًا بدون لمس الإنتاج.
//   node game/tests/mock-supabase.mjs [port]
// يشغّل خادم HTTP صغير على 127.0.0.1:54399 ويحاكي جداول schema game
// المستخدمة في /api/register و GameRoom (profiles/sessions/settings/rpc...).
// ============================================================
import http from 'node:http';
import crypto from 'node:crypto';

const PORT = Number(process.argv[2]) || 54399;
const profiles = [];
const sessions = [];

function send(res, status, body) {
  const text = body === undefined ? '' : JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-range': Array.isArray(body) ? `0-${Math.max(0, body.length - 1)}/${body.length}` : '0-0/0',
  });
  res.end(text);
}

function eqFilter(params, key) {
  const v = params.get(key);
  if (!v) return undefined;
  const m = /^eq\.(.*)$/.exec(v);
  return m ? m[1] : undefined;
}

function handle(method, url, body) {
  const parts = url.pathname.replace(/^\/rest\/v1\/?/, '').split('/').filter(Boolean);
  const table = parts[0] || '';
  const params = url.searchParams;

  if (table === 'rpc') {
    if (parts[1] === 'bank_kp') return { status: 200, body: { ok: true } };
    if (parts[1] === 'claim_kp') return { status: 200, body: 0 };
    return { status: 200, body: { ok: false, error: 'mock' } };
  }

  if (table === 'profiles') {
    if (method === 'GET') {
      const id = eqFilter(params, 'id');
      const uid = eqFilter(params, 'platform_uid');
      const uname = eqFilter(params, 'username_lower');
      const rows = profiles.filter(
        (p) =>
          (id ? p.id === id : true) &&
          (uid ? p.platform_uid === uid : true) &&
          (uname ? p.username_lower === uname : true),
      );
      return { status: 200, body: rows };
    }
    if (method === 'POST') {
      const b = body || {};
      const row = {
        id: crypto.randomUUID(),
        username: b.username,
        username_lower: String(b.username || '').toLowerCase(),
        grade: b.grade || 11,
        pin_hash: b.pin_hash || null,
        pin_fails: 0,
        pin_locked_until: null,
        banned: false,
        avatar: null,
        level: 1, xp: 0, lp: 0, kp: 0, bank: 0, coins: 25, max_hp: 100,
        kills: 0, deaths: 0, correct: 0, wrong: 0,
        lp_today: 0, lp_day: '', equipped_weapon: 'w_saber',
        created_at: new Date().toISOString(),
        ...b,
      };
      row.username_lower = String(row.username || '').toLowerCase();
      profiles.push(row);
      return { status: 201, body: [row] };
    }
    if (method === 'PATCH') {
      const id = eqFilter(params, 'id');
      const hit = profiles.filter((p) => (id ? p.id === id : true));
      for (const p of hit) Object.assign(p, body || {});
      return { status: 200, body: hit };
    }
  }

  if (table === 'sessions') {
    if (method === 'GET') {
      const pid = eqFilter(params, 'profile_id');
      const rows = sessions.filter((s) => (!pid || s.profile_id === pid) && s.ended_at === null);
      return { status: 200, body: rows };
    }
    if (method === 'POST') {
      const b = body || {};
      const row = { id: crypto.randomUUID(), profile_id: b.profile_id, started_at: new Date().toISOString(), ended_at: null, coins_earned: 0 };
      sessions.push(row);
      return { status: 201, body: [row] };
    }
    if (method === 'PATCH') {
      const id = eqFilter(params, 'id');
      const hit = sessions.filter((s) => (id ? s.id === id : true));
      for (const s of hit) Object.assign(s, body || {});
      return { status: 200, body: hit };
    }
  }

  if (table === 'settings') return { status: 200, body: [] };
  if (method === 'GET') return { status: 200, body: [] };
  return { status: 201, body: [{ ...body, id: crypto.randomUUID() }] };
}

const server = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    let body = null;
    try { body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : null; } catch { body = null; }
    let out;
    try {
      out = handle(req.method, new URL(req.url, `http://127.0.0.1:${PORT}`), body);
    } catch (err) {
      out = { status: 500, body: { error: String(err && err.message) } };
    }
    console.log(`[mock-supabase] ${req.method} ${req.url.slice(0, 120)} -> ${out.status}`);
    send(res, out.status, out.body);
  });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[mock-supabase] listening on http://127.0.0.1:${PORT} (LOCAL ONLY — not production data)`);
});
