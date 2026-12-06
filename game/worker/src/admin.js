import { restJson } from './db.js';

// ---------------------------------------------------------------------------
// Minimal admin backend for the trial build.
// Auth: a single ADMIN_TOKEN Worker secret sent as `x-admin-token`.
// Everything else (players, questions, reports) is served from the game schema.
// ---------------------------------------------------------------------------

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET,POST,DELETE,OPTIONS',
  'access-control-allow-headers': 'authorization,content-type,x-admin-token',
  'access-control-max-age': '86400',
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...CORS },
  });
}

const q = (v) => encodeURIComponent(String(v));

function roomName(raw) {
  return String(raw || 'main').toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 40) || 'main';
}

// نداء داخلي لغرفة اللعب (Durable Object) بأمر إداري.
async function pushRoomCommand(env, room, pathname) {
  const id = env.ROOMS.idFromName(`island-v5-${roomName(room)}`);
  return env.ROOMS.get(id).fetch(
    new Request(`https://room.internal${pathname}`, {
      headers: { 'x-room-token': env.GAME_JWT_SECRET },
    }),
  );
}

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const A = new TextEncoder().encode(a);
  const B = new TextEncoder().encode(b);
  if (A.length !== B.length) return false;
  let diff = 0;
  for (let i = 0; i < A.length; i += 1) diff |= A[i] ^ B[i];
  return diff === 0;
}

// ---------------------------------------------------------------------------
// SSO من لوحة الموقع الأساسي: الموقع يُوقّع تذكرة قصيرة العمر بـ BRIDGE_TOKEN،
// واللعبة تستبدلها بجلسة أدمن طويلة تُحفظ في المتصفح — فلا كلمة سر كل مرة.
// ---------------------------------------------------------------------------
const ADMIN_SESSION_TTL_MS = 180 * 24 * 60 * 60 * 1000; // 6 أشهر
const SSO_TEXT = new TextEncoder();

function toB64url(bytes) {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function fromB64url(str) {
  const s = String(str).replace(/-/g, '+').replace(/_/g, '/');
  return atob(s + '='.repeat((4 - (s.length % 4)) % 4));
}
function textToB64url(text) {
  return toB64url(SSO_TEXT.encode(String(text)));
}
function readB64urlJson(str) {
  try {
    return JSON.parse(fromB64url(str));
  } catch {
    return null;
  }
}
async function hmacSign(secret, data) {
  const key = await crypto.subtle.importKey(
    'raw',
    SSO_TEXT.encode(String(secret)),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, SSO_TEXT.encode(String(data)));
  return toB64url(new Uint8Array(sig));
}

/** تذكرة الموقع الأساسي: `<base64url(payload)>.<sig>` موقّعة بـ BRIDGE_TOKEN. */
async function adminSessionFromTicket(env, ticket) {
  if (!env.BRIDGE_TOKEN || !ticket) return null;
  const parts = String(ticket).split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expected = await hmacSign(env.BRIDGE_TOKEN, payload);
  if (!safeEqual(sig, expected)) return null;
  const data = readB64urlJson(payload);
  if (!data || data.role !== 'admin') return null;
  if (!(Number(data.exp) > Date.now())) return null;

  const exp = Date.now() + ADMIN_SESSION_TTL_MS;
  const body = textToB64url(JSON.stringify({ role: 'admin', sub: String(data.sub || ''), exp }));
  const signature = await hmacSign(env.GAME_JWT_SECRET, body);
  return { token: `a1.${body}.${signature}`, expiresAt: exp };
}

/** جلسة أدمن اللعبة الموقّعة (تُقبل بدل ADMIN_TOKEN في الترويسة). */
async function verifyAdminSession(env, token) {
  if (!env.GAME_JWT_SECRET || typeof token !== 'string' || !token.startsWith('a1.')) return false;
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  const [, body, sig] = parts;
  const expected = await hmacSign(env.GAME_JWT_SECRET, body);
  if (!safeEqual(sig, expected)) return false;
  const data = readB64urlJson(body);
  return !!data && data.role === 'admin' && Number(data.exp) > Date.now();
}

function cleanQuestion(body) {  const options = Array.isArray(body.options)
    ? body.options.map((o) => String(o || '').trim()).filter(Boolean)
    : [];
  const text = String(body.text_ar || '').trim();
  const correct = Number(body.correct_index);
  const difficulty = ['easy', 'medium', 'hard'].includes(body.difficulty)
    ? body.difficulty
    : 'medium';
  const explanation = String(body.explanation_ar || '').trim();
  const grade = Number(body.grade);

  if (text.length < 3) return { error: 'text_required' };
  if (options.length < 2) return { error: 'options_required' };
  if (!Number.isInteger(correct) || correct < 0 || correct >= options.length) {
    return { error: 'correct_index_invalid' };
  }
  if (![10, 11, 12].includes(grade)) return { error: 'grade_invalid' };

  return {
    row: {
      text_ar: text,
      options,
      correct_index: correct,
      difficulty,
      explanation_ar: explanation || null,
      grade,
    },
  };
}

async function readBody(request) {
  try {
    return await request.json();
  } catch {
    return {};
  }
}

export async function adminFetch(request, env, url, path) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

  // استبدال تذكرة الموقع الأساسي بجلسة أدمن اللعبة (لا تحتاج توكنًا مسبقًا).
  if (path === '/admin/sso' && request.method === 'POST') {
    const body = await readBody(request);
    const session = await adminSessionFromTicket(env, String(body.ticket || ''));
    if (!session) return json({ ok: false, error: 'invalid_ticket' }, 401);
    return json({ ok: true, ...session });
  }

  // جسر احتياطي (لا يحتاج BRIDGE_TOKEN على Worker الموقع):
  // الموقع يمرّر كوكي جلسته، ونتحقق منه مباشرة من /api/auth/me على أصل الموقع
  // الثابت (MAIN_ORIGIN) ثم نُصدر تذكرة موقّعة بـ BRIDGE_TOKEN الموجود هنا.
  // الأصل ثابت وليس قادمًا من الطلب حتى لا يستطيع أحد تزوير خادم مصادقة.
  if (path === '/admin/sso-bridge' && request.method === 'POST') {
    const body = await readBody(request);
    const cookie = String(body.cookie || '');
    const mainOrigin = String(env.MAIN_ORIGIN || 'https://codeacademy2.drcode.workers.dev').replace(/\/+$/, '');
    if (!cookie) return json({ ok: false, error: 'unauthorized' }, 401);
    if (!env.BRIDGE_TOKEN) return json({ ok: false, error: 'bridge_not_configured' }, 503);

    let meRes;
    try {
      meRes = await fetch(mainOrigin + '/api/auth/me', {
        method: 'GET',
        headers: { cookie, accept: 'application/json' },
      });
    } catch {
      return json({ ok: false, error: 'main_unreachable' }, 502);
    }
    if (!meRes.ok) return json({ ok: false, error: 'unauthorized' }, 401);
    const me = await meRes.json().catch(() => null);
    if (!me || !me.user || me.user.role !== 'admin') {
      return json({ ok: false, error: 'forbidden' }, 403);
    }

    const exp = Date.now() + 90_000;
    const payload = textToB64url(
      JSON.stringify({ sub: String(me.user.id || ''), role: 'admin', name: String(me.user.fullName || ''), exp }),
    );
    const sig = await hmacSign(env.BRIDGE_TOKEN, payload);
    return json({ ok: true, ticket: payload + '.' + sig });
  }

  const token = request.headers.get('x-admin-token') || '';
  let authorized = !!env.ADMIN_TOKEN && safeEqual(token, env.ADMIN_TOKEN);
  if (!authorized) authorized = await verifyAdminSession(env, token);
  if (!authorized) {
    return json({ ok: false, error: 'unauthorized' }, 401);
  }

  try {
    // ------------------------------------------------------------- summary
    if (path === '/admin/summary') {
      const [profiles, questions, lessons, reports, alerts] = await Promise.all([
        restJson(env, 'profiles?select=id,banned'),
        restJson(env, 'questions?select=id,is_active'),
        restJson(env, 'lessons?select=id,is_active'),
        restJson(env, 'reports?resolved=eq.false&select=id'),
        restJson(env, 'alerts?resolved=eq.false&select=id'),
      ]);
      return json({
        ok: true,
        profiles: Array.isArray(profiles) ? profiles.length : 0,
        banned: (profiles || []).filter((p) => p.banned).length,
        questions: Array.isArray(questions) ? questions.length : 0,
        activeQuestions: (questions || []).filter((x) => x.is_active).length,
        lessons: Array.isArray(lessons) ? lessons.length : 0,
        activeLessons: (lessons || []).filter((x) => x.is_active).length,
        openReports: Array.isArray(reports) ? reports.length : 0,
        openAlerts: Array.isArray(alerts) ? alerts.length : 0,
      });
    }

    // ------------------------------------------------------------- lessons
    if (path === '/admin/lessons' && request.method === 'GET') {
      const rows = await restJson(env, 'lessons?select=*&order=sort.asc');
      const counts = await restJson(env, 'questions?select=lesson_id,is_active');
      const byLesson = {};
      for (const row of counts || []) {
        byLesson[row.lesson_id] = byLesson[row.lesson_id] || { total: 0, active: 0 };
        byLesson[row.lesson_id].total += 1;
        if (row.is_active) byLesson[row.lesson_id].active += 1;
      }
      return json({
        ok: true,
        lessons: (rows || []).map((l) => ({
          ...l,
          questions: byLesson[l.id] || { total: 0, active: 0 },
        })),
      });
    }

    if (path === '/admin/lesson' && request.method === 'POST') {
      const body = await readBody(request);
      const id = String(body.id || '');
      if (!id) return json({ ok: false, error: 'id_required' }, 400);
      const updated = await restJson(env, `lessons?id=eq.${q(id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ is_active: !!body.is_active }),
      });
      return json({ ok: true, lesson: updated && updated[0] });
    }

    // ------------------------------------------------------------- questions
    if (path === '/admin/questions' && request.method === 'GET') {
      const lessonId = String(url.searchParams.get('lesson_id') || '');
      let filter = 'questions?select=*&order=created_at.desc&limit=500';
      if (lessonId) filter += `&lesson_id=eq.${q(lessonId)}`;
      const rows = await restJson(env, filter);
      return json({ ok: true, questions: rows || [] });
    }

    if (path === '/admin/question' && request.method === 'POST') {
      const body = await readBody(request);
      const id = String(body.id || '');
      const lessonId = String(body.lesson_id || '');
      if (!lessonId) return json({ ok: false, error: 'lesson_required' }, 400);

      const parsed = cleanQuestion(body);
      if (parsed.error) return json({ ok: false, error: parsed.error }, 400);

      if (id) {
        const updated = await restJson(env, `questions?id=eq.${q(id)}`, {
          method: 'PATCH',
          body: JSON.stringify({
            ...parsed.row,
            lesson_id: lessonId,
            is_active: body.is_active !== false,
          }),
        });
        return json({ ok: true, question: updated && updated[0] });
      }

      const created = await restJson(env, 'questions', {
        method: 'POST',
        body: JSON.stringify({
          ...parsed.row,
          lesson_id: lessonId,
          is_active: body.is_active !== false,
        }),
      });
      return json({ ok: true, question: created && created[0] });
    }

    if (path === '/admin/question' && request.method === 'DELETE') {
      const id = String(url.searchParams.get('id') || '');
      if (!id) return json({ ok: false, error: 'id_required' }, 400);
      await restJson(env, `questions?id=eq.${q(id)}`, { method: 'DELETE' });
      return json({ ok: true });
    }

    // Bulk import: { lesson_id, grade, questions: [...] }
    if (path === '/admin/import' && request.method === 'POST') {
      const body = await readBody(request);
      const lessonId = String(body.lesson_id || '');
      const list = Array.isArray(body.questions) ? body.questions : [];
      if (!lessonId || !list.length) return json({ ok: false, error: 'bad_request' }, 400);

      const rows = [];
      for (const item of list) {
        const parsed = cleanQuestion({ grade: body.grade, ...item });
        if (parsed.error) {
          return json({ ok: false, error: parsed.error, index: rows.length }, 400);
        }
        rows.push({ ...parsed.row, lesson_id: lessonId, is_active: item.is_active !== false });
      }

      const created = await restJson(env, 'questions', {
        method: 'POST',
        body: JSON.stringify(rows),
      });
      return json({ ok: true, inserted: Array.isArray(created) ? created.length : rows.length });
    }

    // ------------------------------------------------------------- players
    if (path === '/admin/players' && request.method === 'GET') {
      const search = String(url.searchParams.get('search') || '').trim();
      let filter =
        'profiles?select=id,username,grade,level,xp,coins,ap,banked_gc,kills,deaths,banned,created_at,last_seen&order=last_seen.desc&limit=100';
      if (search) filter += `&username=ilike.*${q(search)}*`;
      const rows = await restJson(env, filter);
      return json({ ok: true, players: rows || [] });
    }

    if (path === '/admin/player' && request.method === 'POST') {
      const body = await readBody(request);
      const id = String(body.id || '');
      if (!id) return json({ ok: false, error: 'id_required' }, 400);
      const updated = await restJson(env, `profiles?id=eq.${q(id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ banned: !!body.banned }),
      });
      return json({ ok: true, player: updated && updated[0] });
    }

    // ------------------------------------------------------------- reports
    if (path === '/admin/reports' && request.method === 'GET') {
      const rows = await restJson(
        env,
        'reports?select=*,reporter:profiles!reports_reporter_fkey(username),target:profiles!reports_target_fkey(username)&order=at.desc&limit=100',
      );
      return json({ ok: true, reports: rows || [] });
    }

    if (path === '/admin/report' && request.method === 'POST') {
      const body = await readBody(request);
      const id = Number(body.id);
      if (!Number.isFinite(id)) return json({ ok: false, error: 'id_required' }, 400);
      const updated = await restJson(env, `reports?id=eq.${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ resolved: !!body.resolved }),
      });
      return json({ ok: true, report: updated && updated[0] });
    }

    // ------------------------------------------------------------- alerts
    if (path === '/admin/alerts' && request.method === 'GET') {
      const rows = await restJson(
        env,
        'alerts?select=*,profile:profiles!alerts_profile_id_fkey(username,grade,banned)&order=created_at.desc&limit=100',
      );
      return json({ ok: true, alerts: rows || [] });
    }

    if (path === '/admin/alert' && request.method === 'POST') {
      const body = await readBody(request);
      const id = Number(body.id);
      if (!Number.isFinite(id)) return json({ ok: false, error: 'id_required' }, 400);
      const updated = await restJson(env, `alerts?id=eq.${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ resolved: !!body.resolved }),
      });
      return json({ ok: true, alert: updated && updated[0] });
    }

    // ------------------------------------------------------------- settings
    if (path === '/admin/settings' && request.method === 'GET') {
      const rows = await restJson(env, 'settings?select=key,value,updated_at');
      const values = {};
      for (const row of rows || []) {
        const v = row.value && typeof row.value === 'object' ? row.value.value : row.value;
        values[row.key] = v;
      }
      return json({ ok: true, settings: values, raw: rows || [] });
    }

    if (path === '/admin/settings' && request.method === 'POST') {
      const body = await readBody(request);
      const input = body && typeof body.settings === 'object' ? body.settings : body;
      const SPEC = {
        daily_lp_cap: { min: 0, max: 100000 },
        season_target_lp: { min: 100, max: 1000000 },
        arena_interval_min: { min: 1, max: 240 },
        arena_duration_sec: { min: 30, max: 900 },
        pvp_enabled: { bool: true },
      };
      const rows = [];
      for (const [key, spec] of Object.entries(SPEC)) {
        if (!input || !(key in input)) continue;
        let value;
        if (spec.bool) {
          value = input[key] === true || input[key] === 'true' || input[key] === 1;
        } else {
          const n = Math.round(Number(input[key]));
          if (!Number.isFinite(n)) return json({ ok: false, error: `bad_${key}` }, 400);
          if (n < spec.min || n > spec.max) return json({ ok: false, error: `range_${key}` }, 400);
          value = n;
        }
        rows.push({ key, value: { value }, updated_at: new Date().toISOString() });
      }
      if (!rows.length) return json({ ok: false, error: 'no_settings' }, 400);

      await restJson(env, 'settings', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
        body: JSON.stringify(rows),
      });

      // نجبر غرفة اللعب على إعادة تحميل الإعدادات فورًا.
      try {
        await pushRoomCommand(env, 'main', '/internal/reload-settings');
      } catch { /* الغرفة قد تكون خاملة — ستحدّث نفسها خلال دقيقة */ }

      return json({ ok: true, saved: rows.map((r) => r.key) });
    }

    // ------------------------------------------------------------- live room
    if (path === '/admin/live' && request.method === 'GET') {
      const room = roomName(url.searchParams.get('room'));
      const res = await pushRoomCommand(env, room, '/internal/live');
      const text = await res.text();
      return new Response(text, {
        status: res.status,
        headers: { 'content-type': 'application/json; charset=utf-8', ...CORS },
      });
    }

    // ------------------------------------------------------------- leaderboard
    if (path === '/admin/leaderboard' && request.method === 'GET') {
      const term = String(url.searchParams.get('term') || '').trim();
      if (term) {
        const rows = await restJson(
          env,
          `term_ranking?term=eq.${q(term)}&select=lp,kp,xp,level,kills,deaths,updated_at,profile:profiles!term_ranking_profile_id_fkey(username,grade)&order=lp.desc&limit=100`,
        );
        return json({ ok: true, term, rows: rows || [] });
      }
      const rows = await restJson(
        env,
        'profiles?banned=eq.false&select=username,grade,level,lp,kp,bank,coins,xp,kills,deaths&order=lp.desc&limit=100',
      );
      return json({ ok: true, term: null, rows: rows || [] });
    }

    // ------------------------------------------------------------- seasons
    if (path === '/admin/seasons' && request.method === 'GET') {
      const rows = await restJson(
        env,
        'term_ranking?select=term,lp,profile:profiles!term_ranking_profile_id_fkey(username)&order=lp.desc&limit=2000',
      );
      const byTerm = new Map();
      for (const row of rows || []) {
        if (!byTerm.has(row.term)) byTerm.set(row.term, []);
        byTerm.get(row.term).push(row);
      }
      const seasons = [...byTerm.entries()].map(([term, list]) => ({
        term,
        count: list.length,
        top: list.slice(0, 3).map((x) => ({ username: x.profile?.username || '—', lp: x.lp })),
      }));
      return json({ ok: true, seasons });
    }

    if (path === '/admin/season/snapshot' && request.method === 'POST') {
      const body = await readBody(request);
      const term = String(body.term || '').trim().slice(0, 40);
      if (!term) return json({ ok: false, error: 'term_required' }, 400);
      const profiles = await restJson(
        env,
        'profiles?select=id,lp,kp,xp,level,kills,deaths&limit=10000',
      );
      const rows = (profiles || []).map((p) => ({
        profile_id: p.id,
        term,
        lp: p.lp || 0,
        kp: p.kp || 0,
        xp: p.xp || 0,
        level: p.level || 1,
        kills: p.kills || 0,
        deaths: p.deaths || 0,
        updated_at: new Date().toISOString(),
      }));
      if (!rows.length) return json({ ok: false, error: 'no_players' }, 400);
      await restJson(env, 'term_ranking?on_conflict=profile_id,term', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify(rows),
      });
      return json({ ok: true, term, saved: rows.length });
    }

    return json({ ok: false, error: 'not_found' }, 404);
  } catch (err) {
    return json({ ok: false, error: 'server', detail: String(err && err.message).slice(0, 300) }, 500);
  }
}

export const ADMIN_HTML = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>إدارة عالم دكتور كود</title>
<link href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;800&display=swap" rel="stylesheet"/>
<style>
:root{--bg:#08080d;--card:#14141f;--line:#262638;--txt:#eef2ff;--muted:#9aa3b8;--gold:#ffd76e;--red:#ff8a95;--green:#4ade80;--accent:#22d3ee}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--txt);font-family:Cairo,system-ui,sans-serif}
header{display:flex;align-items:center;gap:14px;padding:16px 20px;border-bottom:1px solid var(--line);position:sticky;top:0;background:#08080dee;backdrop-filter:blur(10px);z-index:5}
.logo{width:40px;height:40px;border-radius:12px;background:linear-gradient(135deg,var(--accent),#7c3aed);display:grid;place-items:center;font-weight:800}
h1{font-size:18px;margin:0;flex:1}
button{cursor:pointer;border:1px solid var(--line);background:#1b1b2b;color:var(--txt);border-radius:10px;padding:8px 14px;font-family:inherit}
button.primary{background:linear-gradient(135deg,var(--accent),#7c3aed);border:0;font-weight:700}
button.danger{border-color:#5b2530;color:var(--red)}
button.on{border-color:#1f6f4a;color:var(--green)}
button:disabled{opacity:.5;cursor:default}
main{max-width:1100px;margin:0 auto;padding:18px}
.gate{max-width:420px;margin:14vh auto;background:var(--card);border:1px solid var(--line);border-radius:20px;padding:24px;text-align:center}
.gate input{width:100%;margin:14px 0;padding:13px 14px;border-radius:12px;border:1px solid var(--line);background:#0d0d17;color:var(--txt);font-family:inherit;font-size:15px}
.hidden{display:none!important}
.tabs{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:16px}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px;margin-bottom:18px}
.stat{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:12px}
.stat b{display:block;font-size:22px}
.stat span{color:var(--muted);font-size:12px}
table{width:100%;border-collapse:collapse;background:var(--card);border-radius:14px;overflow:hidden;font-size:13px}
th,td{padding:9px 10px;text-align:right;border-bottom:1px solid var(--line);vertical-align:top}
th{color:var(--muted);font-weight:600;background:#10101a}
tr:last-child td{border-bottom:0}
.wrap{overflow:auto;border:1px solid var(--line);border-radius:14px}
.row{display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-bottom:10px}
.card{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:14px;margin-bottom:16px}
.card h2{font-size:15px;margin:0 0 10px}
input,select,textarea{background:#0d0d17;border:1px solid var(--line);color:var(--txt);border-radius:10px;padding:9px 11px;font-family:inherit;font-size:13px}
textarea{width:100%;min-height:60px;resize:vertical}
.grow{flex:1;min-width:160px}
.opt{display:flex;gap:8px;align-items:center;margin-bottom:6px}
.opt input[type=text]{flex:1}
.tiny{font-size:11.5px;color:var(--muted)}
.pill{font-size:11px;border-radius:999px;padding:2px 9px;border:1px solid var(--line)}
.ok{color:var(--green);border-color:#1f6f4a}
.no{color:var(--red);border-color:#5b2530}
#toast{position:fixed;bottom:20px;left:50%;transform:translateX(-50%);background:#161625;border:1px solid var(--line);padding:10px 18px;border-radius:12px;opacity:0;transition:.25s;pointer-events:none;z-index:50}
#toast.show{opacity:1}
</style>
</head>
<body>
<header>
  <div class="logo">DR</div>
  <h1>إدارة عالم دكتور كود</h1>
  <button id="logout" class="hidden">خروج</button>
</header>

<div id="gate" class="gate">
  <div class="logo" style="margin:0 auto 10px">DR</div>
  <h2 style="margin:0">لوحة الأدمن</h2>
  <p class="tiny">اكتب توكن الأدمن (ADMIN_TOKEN) للدخول.</p>
  <p class="tiny">أو ادخل من زر «أدمن اللعبة» في لوحة الموقع الأساسي — يفتحك مباشرة ويحفظ الجلسة تلقائيًا.</p>
  <input id="token" type="password" placeholder="التوكن" autocomplete="off"/>
  <button class="primary" id="gate-go" style="width:100%">دخول</button>
  <p id="gate-err" class="tiny" style="color:var(--red)"></p>
</div>

<main id="app" class="hidden">
  <div class="stats" id="stats"></div>
  <div class="tabs">
    <button data-tab="live">مباشر</button>
    <button data-tab="lessons" class="on">الدروس</button>
    <button data-tab="questions">الأسئلة</button>
    <button data-tab="players">اللاعبون</button>
    <button data-tab="board">المتصدرون</button>
    <button data-tab="settings">الإعدادات</button>
    <button data-tab="reports">التقارير</button>
    <button data-tab="alerts">التنبيهات</button>
  </div>

  <section id="tab-live" class="hidden">
    <div class="card">
      <h2>الحالة المباشرة للعالم</h2>
      <div class="row">
        <button class="primary" id="lv-refresh">تحديث</button>
        <label class="tiny"><input type="checkbox" id="lv-auto" checked/> تحديث تلقائي كل 5 ثوانٍ</label>
        <span id="lv-at" class="tiny"></span>
      </div>
      <div class="stats" id="lv-stats" style="margin-top:12px"></div>
      <div class="wrap"><table id="lv-players"></table></div>
    </div>
  </section>

  <section id="tab-settings" class="hidden">
    <div class="card">
      <h2>إعدادات اللعب</h2>
      <p class="tiny">تُطبَّق على الغرف المفتوحة فور الحفظ، وعلى كل لاعب يدخل بعدها. القيم المتاحة: سقف LP اليومي، هدف الموسم، مدة وفاصل الحلبة، تشغيل PvP.</p>
      <div class="stats" style="grid-template-columns:repeat(auto-fit,minmax(200px,1fr))">
        <label class="stat"><span>سقف LP اليومي</span><input id="s-lpcap" type="number" min="0" max="100000" style="width:100%;margin-top:8px"/></label>
        <label class="stat"><span>هدف الموسم (LP)</span><input id="s-season" type="number" min="100" max="1000000" style="width:100%;margin-top:8px"/></label>
        <label class="stat"><span>فاصل الحلبة (دقائق)</span><input id="s-arena-int" type="number" min="1" max="240" style="width:100%;margin-top:8px"/></label>
        <label class="stat"><span>مدة الحلبة (ثوانٍ)</span><input id="s-arena-dur" type="number" min="30" max="900" style="width:100%;margin-top:8px"/></label>
        <label class="stat"><span>PvP مفعّل</span><input id="s-pvp" type="checkbox" style="width:auto;margin-top:12px"/></label>
      </div>
      <div class="row" style="margin-top:14px">
        <button class="primary" id="s-save">حفظ الإعدادات</button>
        <button id="s-reload">إعادة القراءة</button>
        <span id="s-info" class="tiny"></span>
      </div>
    </div>
  </section>

  <section id="tab-board" class="hidden">
    <div class="card">
      <h2>المتصدرون</h2>
      <div class="row">
        <input id="b-term" class="grow" placeholder="اسم موسم مؤرشف (اتركه فارغًا للترتيب الحالي)"/>
        <button id="b-load">عرض</button>
      </div>
      <div class="wrap" style="margin-top:10px"><table id="board"></table></div>
    </div>

    <div class="card">
      <h2>أرشيف المواسم</h2>
      <p class="tiny">أرشفة الترتيب الحالي تحفظ نسخة ثابتة (LP/KP/XP/المستوى) باسم الموسم دون تغيير أي بيانات لاعب.</p>
      <div class="row">
        <input id="se-term" class="grow" placeholder="اسم الموسم، مثال: term1-2026"/>
        <button class="primary" id="se-snap">أرشفة الترتيب الحالي</button>
      </div>
      <div class="wrap" style="margin-top:10px"><table id="seasons"></table></div>
    </div>
  </section>

  <section id="tab-lessons">
    <div class="card">
      <h2>الدروس</h2>
      <p class="tiny">فعّل الدرس بعد ما تضيف أسئلته. الأسئلة المخفية متظهرش في اللعبة.</p>
      <div class="wrap"><table id="lessons"></table></div>
    </div>
  </section>

  <section id="tab-questions" class="hidden">
    <div class="card">
      <h2>الأسئلة</h2>
      <div class="row">
        <select id="q-lesson" class="grow"></select>
        <button id="q-refresh">عرض</button>
      </div>
      <div class="wrap"><table id="questions"></table></div>
    </div>

    <div class="card">
      <h2 id="form-title">سؤال جديد</h2>
      <input type="hidden" id="f-id"/>
      <div class="row">
        <input id="f-text" class="grow" placeholder="نص السؤال"/>
        <select id="f-grade">
          <option value="11">صف 2 ثانوي</option>
          <option value="10">صف 1 ثانوي</option>
          <option value="12">صف 3 ثانوي</option>
        </select>
        <select id="f-diff">
          <option value="easy">سهل</option>
          <option value="medium">متوسط</option>
          <option value="hard">صعب</option>
        </select>
      </div>
      <div id="f-options"></div>
      <div class="row">
        <input id="f-expl" class="grow" placeholder="الشرح (يظهر بعد الإجابة)"/>
        <button class="primary" id="f-save">حفظ</button>
        <button id="f-clear">جديد</button>
      </div>
      <p class="tiny">الصح = الخيار المحدد في الراديو.</p>
    </div>

    <div class="card">
      <h2>استيراد JSON</h2>
      <p class="tiny">مثال: [{"text_ar":"...","options":["أ","ب","ج","د"],"correct_index":0,"difficulty":"easy","explanation_ar":"..."}]</p>
      <textarea id="imp-json" placeholder='[{"text_ar":"...","options":["..."],"correct_index":0}]'></textarea>
      <div class="row" style="margin-top:8px">
        <button class="primary" id="imp-go">استيراد للدرس المختار</button>
        <span id="imp-result" class="tiny"></span>
      </div>
    </div>
  </section>

  <section id="tab-players" class="hidden">
    <div class="card">
      <h2>اللاعبون</h2>
      <div class="row">
        <input id="p-search" class="grow" placeholder="ابحث بالاسم"/>
        <button id="p-refresh">بحث</button>
      </div>
      <div class="wrap"><table id="players"></table></div>
    </div>
  </section>

  <section id="tab-reports" class="hidden">
    <div class="card">
      <h2>التقارير</h2>
      <button id="r-refresh">تحديث</button>
      <div class="wrap" style="margin-top:10px"><table id="reports"></table></div>
    </div>
  </section>

  <section id="tab-alerts" class="hidden">
    <div class="card">
      <h2>تنبيهات الاقتصاد</h2>
      <p class="tiny">تنبيه تلقائي عند تحويل 300 نقطة (AP) أو أكثر في يوم واحد — للمراجعة قبل أي إجراء.</p>
      <button id="a-refresh">تحديث</button>
      <div class="wrap" style="margin-top:10px"><table id="alerts"></table></div>
    </div>
  </section>
</main>

<div id="toast"></div>

<script>
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
let token = localStorage.getItem('drgame_admin_token') || '';
let lessons = [];
let currentLesson = '';

function toast(text) {
  const el = $('toast');
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(window.__tt);
  window.__tt = setTimeout(() => el.classList.remove('show'), 2600);
}

async function api(path, options = {}) {
  const headers = { 'content-type': 'application/json', 'x-admin-token': token, ...(options.headers || {}) };
  const res = await fetch('/api' + path, { ...options, headers });
  const body = await res.json().catch(() => ({ ok: false, error: 'bad_json' }));
  if (res.status === 401) { logout(); throw new Error('unauthorized'); }
  return body;
}

function logout() {
  token = '';
  try { setLiveAuto(false); } catch { /* dashboard not ready yet */ }
  localStorage.removeItem('drgame_admin_token');
  $('app').classList.add('hidden');
  $('logout').classList.add('hidden');
  $('gate').classList.remove('hidden');
}

async function loadSummary() {
  const r = await api('/admin/summary');
  if (!r.ok) return;
  $('stats').innerHTML = [
    ['اللاعبون', r.profiles],
    ['المحظورون', r.banned],
    ['الأسئلة', r.questions + ' (' + r.activeQuestions + ' مفعّل)'],
    ['الدروس المفعّلة', r.activeLessons + '/' + r.lessons],
    ['تقارير مفتوحة', r.openReports],
    ['تنبيهات مفتوحة', r.openAlerts],
  ].map(([k, v]) => '<div class="stat"><b>' + esc(v) + '</b><span>' + k + '</span></div>').join('');
}

async function loadLessons() {
  const r = await api('/admin/lessons');
  if (!r.ok) return;
  lessons = r.lessons || [];
  $('lessons').innerHTML = '<tr><th>الكود</th><th>العنوان</th><th>الصف</th><th>الأسئلة</th><th>الحالة</th><th></th></tr>' +
    lessons.map((l) => '<tr><td>' + esc(l.code) + '</td><td>' + esc(l.title_ar) + '</td><td>' + l.grade + '</td><td>' +
      l.questions.active + '/' + l.questions.total + '</td><td><span class="pill ' + (l.is_active ? 'ok' : 'no') + '">' +
      (l.is_active ? 'مفعّل' : 'مخفي') + '</span></td><td><button data-lesson="' + l.id + '" data-on="' + (l.is_active ? '0' : '1') + '">' +
      (l.is_active ? 'إخفاء' : 'تفعيل') + '</button></td></tr>').join('');

  $('lessons').onclick = async (e) => {
    const id = e.target?.dataset?.lesson;
    if (!id) return;
    const on = e.target.dataset.on === '1';
    const r2 = await api('/admin/lesson', { method: 'POST', body: JSON.stringify({ id, is_active: on }) });
    if (r2.ok) { toast(on ? 'تم تفعيل الدرس' : 'تم إخفاء الدرس'); loadLessons(); loadSummary(); }
    else toast(r2.error || 'فشل');
  };

  const sel = $('q-lesson');
  sel.innerHTML = lessons.map((l) => '<option value="' + l.id + '">' + esc(l.code + ' · ' + l.title_ar) + '</option>').join('');
  if (!currentLesson && lessons[0]) currentLesson = lessons[0].id;
  if (currentLesson) sel.value = currentLesson;
}

function optionRow(i, value) {
  return '<div class="opt"><input type="radio" name="correct" value="' + i + '"' + (i === 0 ? ' checked' : '') + '/>' +
    '<input type="text" data-opt="' + i + '" value="' + esc(value || '') + '" placeholder="الخيار ' + (i + 1) + '"/></div>';
}

function resetForm() {
  $('f-id').value = '';
  $('f-text').value = '';
  $('f-expl').value = '';
  $('f-grade').value = '11';
  $('f-diff').value = 'medium';
  $('f-options').innerHTML = [0, 1, 2, 3].map((i) => optionRow(i, '')).join('');
  $('form-title').textContent = 'سؤال جديد';
}

function editQuestion(q) {
  $('f-id').value = q.id;
  $('f-text').value = q.text_ar || '';
  $('f-expl').value = q.explanation_ar || '';
  $('f-grade').value = String(q.grade || 11);
  $('f-diff').value = q.difficulty || 'medium';
  const opts = Array.isArray(q.options) ? q.options : [];
  $('f-options').innerHTML = [0, 1, 2, 3].map((i) => optionRow(i, opts[i] || '')).join('');
  const radio = document.querySelector('input[name=correct][value="' + (q.correct_index || 0) + '"]');
  if (radio) radio.checked = true;
  $('form-title').textContent = 'تعديل سؤال';
  $('f-text').focus();
}

async function loadQuestions() {
  const r = await api('/admin/questions?lesson_id=' + encodeURIComponent(currentLesson));
  if (!r.ok) return;
  const rows = r.questions || [];
  $('questions').innerHTML = '<tr><th>السؤال</th><th>الصعوبة</th><th>الحالة</th><th></th></tr>' +
    (rows.length ? rows.map((x) => '<tr><td>' + esc(x.text_ar) + '<div class="tiny">الصح: ' +
      esc((x.options || [])[x.correct_index] || '—') + '</div></td><td>' + esc(x.difficulty) + '</td><td>' +
      (x.is_active ? 'مفعّل' : 'مخفي') + '</td><td><button data-edit="' + x.id + '">تعديل</button> <button class="danger" data-del="' + x.id + '">حذف</button></td></tr>').join('')
      : '<tr><td colspan="4" class="tiny">مفيش أسئلة للدرس ده</td></tr>');

  $('questions').onclick = async (e) => {
    const editId = e.target?.dataset?.edit;
    const delId = e.target?.dataset?.del;
    if (editId) {
      const q = rows.find((x) => x.id === editId);
      if (q) { editQuestion(q); window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' }); }
    }
    if (delId) {
      if (!confirm('حذف السؤال نهائياً؟')) return;
      const r2 = await api('/admin/question?id=' + encodeURIComponent(delId), { method: 'DELETE' });
      if (r2.ok) { toast('تم الحذف'); loadQuestions(); loadSummary(); }
      else toast(r2.error || 'فشل');
    }
  };
}

async function saveQuestion() {
  const id = $('f-id').value;
  const options = [...document.querySelectorAll('[data-opt]')].map((el) => el.value.trim());
  const correct = Number(document.querySelector('input[name=correct]:checked')?.value || 0);
  const body = {
    id: id || undefined,
    lesson_id: currentLesson,
    grade: Number($('f-grade').value),
    difficulty: $('f-diff').value,
    text_ar: $('f-text').value,
    options,
    correct_index: correct,
    explanation_ar: $('f-expl').value,
  };
  const r = await api('/admin/question', { method: 'POST', body: JSON.stringify(body) });
  if (r.ok) { toast(id ? 'تم التعديل' : 'تمت الإضافة'); resetForm(); loadQuestions(); loadSummary(); }
  else toast(r.error || 'فشل الحفظ');
}

async function loadPlayers() {
  const r = await api('/admin/players?search=' + encodeURIComponent($('p-search').value.trim()));
  if (!r.ok) return;
  $('players').innerHTML = '<tr><th>الاسم</th><th>الصف</th><th>المستوى</th><th>GC</th><th>AP</th><th>قتل/موت</th><th>الحالة</th><th></th></tr>' +
    (r.players || []).map((p) => '<tr><td>' + esc(p.username) + '</td><td>' + p.grade + '</td><td>' + p.level + '</td><td>' + p.coins +
      '</td><td>' + p.ap + '</td><td>' + p.kills + '/' + p.deaths + '</td><td><span class="pill ' + (p.banned ? 'no' : 'ok') + '">' +
      (p.banned ? 'محظور' : 'نشط') + '</span></td><td><button class="' + (p.banned ? '' : 'danger') + '" data-ban="' + p.id +
      '" data-on="' + (p.banned ? '0' : '1') + '">' + (p.banned ? 'فك الحظر' : 'حظر') + '</button></td></tr>').join('');

  $('players').onclick = async (e) => {
    const id = e.target?.dataset?.ban;
    if (!id) return;
    const on = e.target.dataset.on === '1';
    const r2 = await api('/admin/player', { method: 'POST', body: JSON.stringify({ id, banned: on }) });
    if (r2.ok) { toast(on ? 'تم الحظر' : 'تم فك الحظر'); loadPlayers(); loadSummary(); }
    else toast(r2.error || 'فشل');
  };
}

async function loadReports() {
  const r = await api('/admin/reports');
  if (!r.ok) return;
  $('reports').innerHTML = '<tr><th>المُبلِّغ</th><th>الهدف</th><th>السبب</th><th>الوقت</th><th>الحالة</th><th></th></tr>' +
    ((r.reports || []).length ? r.reports.map((x) => '<tr><td>' + esc(x.reporter?.username || '—') + '</td><td>' +
      esc(x.target?.username || '—') + '</td><td>' + esc(x.reason) + '</td><td class="tiny">' + esc(x.at) +
      '</td><td>' + (x.resolved ? 'تم' : 'مفتوح') + '</td><td><button data-res="' + x.id + '" data-on="' +
      (x.resolved ? '0' : '1') + '">' + (x.resolved ? 'إعادة فتح' : 'تم') + '</button></td></tr>').join('')
      : '<tr><td colspan="6" class="tiny">مفيش تقارير</td></tr>');

  $('reports').onclick = async (e) => {
    const id = e.target?.dataset?.res;
    if (!id) return;
    const on = e.target.dataset.on === '1';
    const r2 = await api('/admin/report', { method: 'POST', body: JSON.stringify({ id: Number(id), resolved: on }) });
    if (r2.ok) { toast('تم التحديث'); loadReports(); loadSummary(); }
    else toast(r2.error || 'فشل');
  };
}

async function loadAlerts() {
  const r = await api('/admin/alerts');
  if (!r.ok) return;
  const rows = r.alerts || [];
  $('alerts').innerHTML = '<tr><th>اللاعب</th><th>النوع</th><th>التفاصيل</th><th>الوقت</th><th>الحالة</th><th></th></tr>' +
    (rows.length ? rows.map((x) => '<tr><td>' + esc(x.profile?.username || '—') + '</td><td>' + esc(x.kind) +
      '</td><td class="tiny">' + esc(JSON.stringify(x.detail || {})) + '</td><td class="tiny">' + esc(x.created_at) +
      '</td><td>' + (x.resolved ? 'تمت المراجعة' : 'مفتوح') + '</td><td><button data-alert="' + x.id + '" data-on="' +
      (x.resolved ? '0' : '1') + '">' + (x.resolved ? 'إعادة فتح' : 'تمت المراجعة') + '</button></td></tr>').join('')
      : '<tr><td colspan="6" class="tiny">مفيش تنبيهات</td></tr>');

  $('alerts').onclick = async (e) => {
    const id = e.target?.dataset?.alert;
    if (!id) return;
    const on = e.target.dataset.on === '1';
    const r2 = await api('/admin/alert', { method: 'POST', body: JSON.stringify({ id: Number(id), resolved: on }) });
    if (r2.ok) { toast('تم التحديث'); loadAlerts(); loadSummary(); }
    else toast(r2.error || 'فشل');
  };
}

// ---------------------------------------------------------------- live
const ZONE_LABEL = { safe: 'الساحة الآمنة', library: 'المكتبة', factory: 'المصنع', wilds: 'البراري', arena: 'الحلبة' };
let liveTimer = null;

async function loadLive() {
  let r;
  try {
    r = await api('/admin/live');
  } catch {
    return;
  }
  if (!r.ok) { $('lv-stats').innerHTML = '<div class="stat"><b>—</b><span>تعذّر قراءة الحالة</span></div>'; return; }
  $('lv-at').textContent = 'آخر تحديث: ' + new Date().toLocaleTimeString('ar-EG');
  const ar = r.arena || {};
  $('lv-stats').innerHTML = [
    ['متصلون الآن', (r.online || 0) + ' / ' + (r.capacity || 0)],
    ['في قائمة الانتظار', r.queued || 0],
    ['الحلبة', ar.active ? 'جارية · متبقٍ ' + ar.remaining + 'ث' : 'غير مفعّلة'],
    ['نصف القطر', ar.radius || 0],
    ['سقف LP اليومي', r.settings?.dailyLpCap ?? '—'],
    ['PvP', r.settings?.pvpEnabled ? 'مفعّل' : 'موقوف'],
  ].map(([k, v]) => '<div class="stat"><b>' + esc(v) + '</b><span>' + k + '</span></div>').join('');

  const rows = r.players || [];
  $('lv-players').innerHTML = '<tr><th>اللاعب</th><th>المستوى</th><th>LP</th><th>KP</th><th>كوينز</th><th>الصحة</th><th>المنطقة</th></tr>' +
    (rows.length ? rows.map((p) => '<tr><td>' + esc(p.name) + '</td><td>' + p.level + '</td><td>' + p.lp + '</td><td>' + p.kp +
      '</td><td>' + p.coins + '</td><td>' + Math.max(0, Math.round(p.hp)) + '/' + p.maxHp + '</td><td>' +
      '<span class="pill ' + (p.zone === 'safe' ? 'ok' : p.pvp ? 'no' : '') + '">' +
      esc(ZONE_LABEL[p.zone] || 'الفضاء المفتوح') + (p.alive ? '' : ' · ساقط') + '</span></td></tr>').join('')
      : '<tr><td colspan="7" class="tiny">مفيش حد متصل دلوقتي</td></tr>');
}

function setLiveAuto(on) {
  clearInterval(liveTimer);
  liveTimer = on ? setInterval(loadLive, 5000) : null;
}

// ---------------------------------------------------------------- settings
async function loadSettings() {
  const r = await api('/admin/settings');
  if (!r.ok) return toast(r.error || 'فشل قراءة الإعدادات');
  const s = r.settings || {};
  $('s-lpcap').value = s.daily_lp_cap ?? 200;
  $('s-season').value = s.season_target_lp ?? 1000;
  $('s-arena-int').value = s.arena_interval_min ?? 30;
  $('s-arena-dur').value = s.arena_duration_sec ?? 180;
  $('s-pvp').checked = s.pvp_enabled !== false;
  const latest = (r.raw || []).map((x) => x.updated_at).filter(Boolean).sort().pop();
  $('s-info').textContent = latest ? 'آخر تعديل: ' + new Date(latest).toLocaleString('ar-EG') : '';
}

async function saveSettings() {
  const body = {
    settings: {
      daily_lp_cap: Number($('s-lpcap').value),
      season_target_lp: Number($('s-season').value),
      arena_interval_min: Number($('s-arena-int').value),
      arena_duration_sec: Number($('s-arena-dur').value),
      pvp_enabled: $('s-pvp').checked,
    },
  };
  const r = await api('/admin/settings', { method: 'POST', body: JSON.stringify(body) });
  if (r.ok) { toast('تم حفظ الإعدادات وتطبيقها'); loadSettings(); }
  else {
    const err = String(r.error || '');
    const msg = err.startsWith('range_') ? 'القيمة خارج النطاق المسموح' : err.startsWith('bad_') ? 'قيمة غير صحيحة' : (err || 'فشل الحفظ');
    toast(msg);
  }
}

// ---------------------------------------------------------------- leaderboard / seasons
async function loadBoard() {
  const term = $('b-term').value.trim();
  const r = await api('/admin/leaderboard' + (term ? '?term=' + encodeURIComponent(term) : ''));
  if (!r.ok) return toast(r.error || 'فشل');
  const rows = r.rows || [];
  $('board').innerHTML = '<tr><th>#</th><th>اللاعب</th><th>الصف</th><th>المستوى</th><th>LP</th><th>KP</th><th>البنك</th><th>كوينز</th><th>قتل/موت</th></tr>' +
    (rows.length ? rows.map((p, i) => {
      const name = p.profile ? p.profile.username : p.username;
      const grade = p.profile ? p.profile.grade : p.grade;
      return '<tr><td>' + (i + 1) + '</td><td>' + esc(name) + '</td><td>' + (grade ?? '—') + '</td><td>' + p.level +
        '</td><td>' + p.lp + '</td><td>' + p.kp + '</td><td>' + (p.bank ?? '—') + '</td><td>' + (p.coins ?? '—') +
        '</td><td>' + (p.kills ?? 0) + '/' + (p.deaths ?? 0) + '</td></tr>';
    }).join('') : '<tr><td colspan="9" class="tiny">مفيش بيانات</td></tr>');
}

async function loadSeasons() {
  const r = await api('/admin/seasons');
  if (!r.ok) return;
  const list = r.seasons || [];
  $('seasons').innerHTML = '<tr><th>الموسم</th><th>عدد اللاعبين</th><th>المتصدرون</th></tr>' +
    (list.length ? list.map((s) => '<tr><td>' + esc(s.term) + '</td><td>' + s.count + '</td><td class="tiny">' +
      s.top.map((t, i) => (i + 1) + '. ' + esc(t.username) + ' (' + t.lp + ')').join(' · ') + '</td></tr>').join('')
      : '<tr><td colspan="3" class="tiny">مفيش مواسم مؤرشفة</td></tr>');
}

async function snapshotSeason() {
  const term = $('se-term').value.trim();
  if (!term) return toast('اكتب اسم الموسم الأول');
  if (!confirm('أرشفة الترتيب الحالي باسم "' + term + '"؟')) return;
  const r = await api('/admin/season/snapshot', { method: 'POST', body: JSON.stringify({ term }) });
  if (r.ok) { toast('تم أرشفة ' + r.saved + ' لاعب'); loadSeasons(); $('b-term').value = term; loadBoard(); }
  else toast(r.error || 'فشل');
}

function showTab(name) {
  document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === name));
  ['live', 'lessons', 'questions', 'players', 'board', 'settings', 'reports', 'alerts'].forEach((t) => $('tab-' + t).classList.toggle('hidden', t !== name));
  if (name !== 'live') setLiveAuto(false);
  if (name === 'live') { loadLive(); setLiveAuto($('lv-auto').checked); }
  if (name === 'players') loadPlayers();
  if (name === 'reports') loadReports();
  if (name === 'alerts') loadAlerts();
  if (name === 'settings') loadSettings();
  if (name === 'board') { loadBoard(); loadSeasons(); }
  if (name === 'questions') { loadQuestions(); }
}

async function enter() {
  $('gate').classList.add('hidden');
  $('app').classList.remove('hidden');
  $('logout').classList.remove('hidden');
  resetForm();
  await Promise.all([loadSummary(), loadLessons()]);
  await loadQuestions();
}

/** تبادل تذكرة الموقع الأساسي (‎?t=‎) بجلسة أدمن تُحفظ تلقائيًا. */
async function exchangeSso() {
  let url;
  try {
    url = new URL(window.location.href);
  } catch {
    return false;
  }
  const ticket = url.searchParams.get('t') || url.searchParams.get('ticket');
  if (!ticket) return false;

  // تنظيف الرابط فورًا حتى لا تبقى التذكرة في السجل أو عند إعادة التحميل.
  url.searchParams.delete('t');
  url.searchParams.delete('ticket');
  window.history.replaceState(null, '', url.pathname + (url.search || '') + (url.hash || ''));

  try {
    const res = await fetch('/api/admin/sso', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ticket }),
    });
    const data = await res.json().catch(() => ({}));
    if (!data || !data.token) return false;
    token = data.token;
    localStorage.setItem('drgame_admin_token', token);
    return true;
  } catch {
    return false;
  }
}

async function boot() {
  if (await exchangeSso()) {
    $('token').value = token;
    enter();
    return;
  }
  if (!token) return;
  try {
    const r = await api('/admin/summary');
    if (r.ok) enter();
  } catch { /* stay on the gate */ }
}

$('gate-go').onclick = async () => {
  token = $('token').value.trim();
  if (!token) return;
  try {
    const r = await api('/admin/summary');
    if (!r.ok) throw new Error('bad');
    localStorage.setItem('drgame_admin_token', token);
    $('gate-err').textContent = '';
    enter();
  } catch {
    $('gate-err').textContent = 'التوكن غلط';
  }
};
$('token').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('gate-go').click(); });
$('logout').onclick = logout;
document.querySelector('.tabs').onclick = (e) => { const t = e.target?.dataset?.tab; if (t) showTab(t); };
$('q-refresh').onclick = () => { currentLesson = $('q-lesson').value; loadQuestions(); };
$('q-lesson').onchange = () => { currentLesson = $('q-lesson').value; loadQuestions(); };
$('f-save').onclick = saveQuestion;
$('f-clear').onclick = resetForm;
$('p-refresh').onclick = loadPlayers;
$('p-search').addEventListener('keydown', (e) => { if (e.key === 'Enter') loadPlayers(); });
$('r-refresh').onclick = loadReports;
$('a-refresh').onclick = loadAlerts;
$('lv-refresh').onclick = loadLive;
$('lv-auto').onchange = () => setLiveAuto($('lv-auto').checked);
$('s-save').onclick = saveSettings;
$('s-reload').onclick = loadSettings;
$('b-load').onclick = loadBoard;
$('b-term').addEventListener('keydown', (e) => { if (e.key === 'Enter') loadBoard(); });
$('se-snap').onclick = snapshotSeason;
$('imp-go').onclick = async () => {
  let list;
  try { list = JSON.parse($('imp-json').value); } catch { return toast('JSON غير صالح'); }
  if (!Array.isArray(list)) return toast('لازم يكون JSON array');
  const body = { lesson_id: currentLesson, grade: Number($('f-grade').value), questions: list };
  const r = await api('/admin/import', { method: 'POST', body: JSON.stringify(body) });
  if (r.ok) { $('imp-result').textContent = 'تمت إضافة ' + r.inserted + ' سؤال'; loadQuestions(); loadSummary(); }
  else $('imp-result').textContent = 'خطأ: ' + (r.error || '');
};

resetForm();
boot();
</script>
</body>
</html>`;
