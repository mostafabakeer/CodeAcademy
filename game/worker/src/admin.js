import { restJson, restCount } from './db.js';
import {
  SETTINGS_DEFAULTS,
  buildSettingsRows,
  normalizeValues,
  unwrapSetting,
} from './game-settings.js';
import { ADMIN_HTML } from './admin-ui.js';

export { ADMIN_HTML };

// ---------------------------------------------------------------------------
// Admin backend for the trial build.
// Auth: ADMIN_TOKEN secret or an a1. admin session (SSO ticket exchange).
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
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (v) => UUID_RE.test(String(v || ''));
const GRADES = [10, 11, 12];
const DIFFICULTIES = ['easy', 'medium', 'hard'];
const MAX_IMPORT = 500;
const MAX_BULK = 500;

function clampInt(raw, min, max, fallback) {
  if (raw === null || raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function sanitizeSearch(raw, max = 60) {
  return String(raw || '').replace(/[*,()%"\\]/g, ' ').trim().slice(0, max);
}

function roomName(raw) {
  return String(raw || 'main').toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 40) || 'main';
}

// نداء داخلي لغرفة اللعب (Durable Object) بأمر إداري.
async function pushRoomCommand(env, room, pathname, opts = {}) {
  const id = env.ROOMS.idFromName(`island-v5-${roomName(room)}`);
  const headers = { 'x-room-token': env.GAME_JWT_SECRET };
  const init = { method: opts.method || 'GET', headers };
  if (opts.body !== undefined) {
    headers['content-type'] = 'application/json';
    init.body = JSON.stringify(opts.body);
  }
  return env.ROOMS.get(id).fetch(new Request(`https://room.internal${pathname}`, init));
}

async function roomJson(env, room, pathname, opts = {}) {
  try {
    const res = await pushRoomCommand(env, room, pathname, opts);
    const data = await res.json().catch(() => null);
    return { ok: res.ok, status: res.status, data };
  } catch (err) {
    return {
      ok: false,
      status: 502,
      data: { ok: false, error: 'room_unreachable', detail: String(err && err.message).slice(0, 200) },
    };
  }
}

export function safeEqual(a, b) {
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

export function toB64url(bytes) {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function fromB64url(str) {
  const s = String(str).replace(/-/g, '+').replace(/_/g, '/');
  return atob(s + '='.repeat((4 - (s.length % 4)) % 4));
}
export function textToB64url(text) {
  return toB64url(SSO_TEXT.encode(String(text)));
}
export function readB64urlJson(str) {
  try {
    // fromB64url يرجع نصًا ثنائيًا (بايت لكل حرف) — لازم نفكّه UTF-8 قبل JSON.parse
    // وإلا الأسماء العربية في تذاكر جسر المنصة تطلع مشوّشة.
    const bin = fromB64url(str);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
}
export async function hmacSign(secret, data) {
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

const MAX_Q_TEXT = 2000;
const MAX_Q_OPTION = 500;
const MAX_Q_EXPL = 2000;

function cleanQuestion(body) {
  const rawOptions = Array.isArray(body.options)
    ? body.options.map((o) => String(o ?? '').trim())
    : [];
  // نسمح بخيارين إلى أربعة؛ ونحذف الفراغات في النهاية فقط (لا نقبل فجوة في المنتصف
  // لأن حذفها يغيّر ترتيب correct_index).
  while (rawOptions.length && !rawOptions[rawOptions.length - 1]) rawOptions.pop();
  // نقبل الأسماء المختصرة (text / correct / explanation) أيضًا لتسهيل الاستيراد.
  const textRaw = body.text_ar != null ? body.text_ar : body.text;
  const text = String(textRaw == null ? '' : textRaw).trim();
  const correctRaw = body.correct_index != null ? body.correct_index : body.correct;
  const correct = correctRaw === null || correctRaw === undefined || correctRaw === '' ? NaN : Number(correctRaw);
  const difficulty = DIFFICULTIES.includes(body.difficulty) ? body.difficulty : 'medium';
  const explRaw = body.explanation_ar != null ? body.explanation_ar : body.explanation;
  const explanation = String(explRaw == null ? '' : explRaw).trim();
  const grade = body.grade != null && body.grade !== '' ? Number(body.grade) : 11;

  if (text.length < 3) return { error: 'text_required' };
  if (text.length > MAX_Q_TEXT) return { error: 'text_too_long' };
  if (rawOptions.length < 2) return { error: 'options_required' };
  if (rawOptions.length > 4) return { error: 'options_max4' };
  if (rawOptions.some((o) => !o)) return { error: 'option_empty' };
  if (rawOptions.some((o) => o.length > MAX_Q_OPTION)) return { error: 'option_too_long' };
  if (!Number.isInteger(correct) || correct < 0 || correct >= rawOptions.length) {
    return { error: 'correct_index_invalid' };
  }
  if (!GRADES.includes(grade)) return { error: 'grade_invalid' };
  if (explanation.length > MAX_Q_EXPL) return { error: 'explanation_too_long' };

  return {
    row: {
      text_ar: text,
      options: rawOptions,
      correct_index: correct,
      difficulty,
      explanation_ar: explanation || null,
      grade,
    },
  };
}

function cleanLessonFields(body) {
  const has = (k) => Object.prototype.hasOwnProperty.call(body, k);
  const out = {};
  if (has('is_active')) out.is_active = !!body.is_active;
  if (has('title_ar')) {
    const t = String(body.title_ar || '').trim();
    if (t.length < 2) return { error: 'title_required' };
    if (t.length > 160) return { error: 'title_too_long' };
    out.title_ar = t;
  }
  if (has('grade')) {
    const g = Number(body.grade);
    if (!GRADES.includes(g)) return { error: 'grade_invalid' };
    out.grade = g;
  }
  if (has('chapter')) {
    const c = Number(body.chapter);
    if (!Number.isInteger(c) || c < 0 || c > 999) return { error: 'chapter_invalid' };
    out.chapter = c;
  }
  if (has('sort')) {
    const s = Number(body.sort);
    if (!Number.isInteger(s) || s < -10000 || s > 10000) return { error: 'sort_invalid' };
    out.sort = s;
  }
  if (has('code')) {
    const code = String(body.code || '').trim();
    if (!/^[A-Za-z0-9._-]{1,24}$/.test(code)) return { error: 'code_invalid' };
    out.code = code;
  }
  if (has('course')) {
    const c = String(body.course || '').trim();
    if (c.length < 1 || c.length > 60) return { error: 'course_invalid' };
    out.course = c;
  }
  return { fields: out };
}

function dbErrorCode(err, fallback) {
  const msg = String((err && err.message) || err || '');
  if (/duplicate key|23505|_key\b/i.test(msg)) return 'duplicate';
  return fallback;
}

async function readBody(request) {
  try {
    return await request.json();
  } catch {
    return {};
  }
}

async function readSettingsValues(env) {
  const rows = await restJson(env, 'settings?select=key,value,updated_at');
  const rawMap = {};
  for (const row of rows || []) rawMap[row.key] = unwrapSetting(row.value);
  return { values: normalizeValues(rawMap), raw: rows || [] };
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
      const [rows, counts] = await Promise.all([
        restJson(env, 'lessons?select=*&order=sort.asc,grade.asc,code.asc'),
        restJson(env, 'questions?select=lesson_id,difficulty,is_active'),
      ]);
      const byLesson = {};
      for (const row of counts || []) {
        const b = byLesson[row.lesson_id] || (byLesson[row.lesson_id] = {
          total: 0, active: 0, easy: 0, medium: 0, hard: 0,
        });
        b.total += 1;
        if (row.is_active) {
          b.active += 1;
          if (row.difficulty === 'easy' || row.difficulty === 'medium' || row.difficulty === 'hard') {
            b[row.difficulty] += 1;
          }
        }
      }
      return json({
        ok: true,
        lessons: (rows || []).map((l) => ({
          ...l,
          questions: byLesson[l.id] || { total: 0, active: 0, easy: 0, medium: 0, hard: 0 },
        })),
      });
    }

    if (path === '/admin/lesson' && request.method === 'POST') {
      const body = await readBody(request);
      const id = String(body.id || '');
      const parsed = cleanLessonFields(body);
      if (parsed.error) return json({ ok: false, error: parsed.error }, 400);
      const fields = parsed.fields;

      if (id) {
        if (!isUuid(id)) return json({ ok: false, error: 'id_invalid' }, 400);
        if (!Object.keys(fields).length) return json({ ok: false, error: 'no_fields' }, 400);
        try {
          const updated = await restJson(env, `lessons?id=eq.${q(id)}`, {
            method: 'PATCH',
            body: JSON.stringify(fields),
          });
          if (!updated || !updated[0]) return json({ ok: false, error: 'not_found' }, 404);
          return json({ ok: true, lesson: updated[0] });
        } catch (err) {
          const code = dbErrorCode(err, 'save_failed');
          return json({ ok: false, error: code === 'duplicate' ? 'code_exists' : code }, code === 'duplicate' ? 409 : 500);
        }
      }

      // إنشاء درس جديد
      if (!fields.code) return json({ ok: false, error: 'code_required' }, 400);
      if (!fields.title_ar) return json({ ok: false, error: 'title_required' }, 400);
      const firstSeg = Number(String(fields.code).split(/[.-]/)[0]);
      const row = {
        code: fields.code,
        title_ar: fields.title_ar,
        grade: fields.grade || 11,
        chapter: fields.chapter != null ? fields.chapter : (Number.isInteger(firstSeg) && firstSeg >= 0 ? firstSeg : 1),
        sort: fields.sort != null ? fields.sort : 0,
        course: fields.course || 'programming-ai',
        is_active: fields.is_active === true,
      };
      try {
        const created = await restJson(env, 'lessons', {
          method: 'POST',
          body: JSON.stringify(row),
        });
        return json({ ok: true, lesson: created && created[0] });
      } catch (err) {
        const code = dbErrorCode(err, 'save_failed');
        return json({ ok: false, error: code === 'duplicate' ? 'code_exists' : code }, code === 'duplicate' ? 409 : 500);
      }
    }

    if (path === '/admin/lesson' && request.method === 'DELETE') {
      const id = String(url.searchParams.get('id') || '');
      if (!isUuid(id)) return json({ ok: false, error: 'id_invalid' }, 400);
      const force = ['1', 'true'].includes(String(url.searchParams.get('force') || ''));
      const cnt = await restCount(env, `questions?lesson_id=eq.${q(id)}&select=id&limit=1`);
      const linked = Number(cnt.count) || 0;
      if (linked > 0 && !force) {
        return json({ ok: false, error: 'lesson_has_questions', count: linked }, 409);
      }
      await restJson(env, `lessons?id=eq.${q(id)}`, { method: 'DELETE' });
      return json({ ok: true, deleted: true, questions_deleted: linked });
    }

    // ------------------------------------------------------------- questions
    if (path === '/admin/questions' && request.method === 'GET') {
      const lessonId = String(url.searchParams.get('lesson_id') || '').trim();
      const difficulty = String(url.searchParams.get('difficulty') || '').trim();
      const status = String(url.searchParams.get('status') || '').trim();
      const search = sanitizeSearch(url.searchParams.get('search') || '');
      const limit = clampInt(url.searchParams.get('limit'), 1, 200, 50);
      const offset = clampInt(url.searchParams.get('offset'), 0, 100000, 0);

      let filter = `questions?select=*&order=created_at.desc&limit=${limit}&offset=${offset}`;
      if (lessonId && isUuid(lessonId)) filter += `&lesson_id=eq.${q(lessonId)}`;
      if (DIFFICULTIES.includes(difficulty)) filter += `&difficulty=eq.${q(difficulty)}`;
      if (status === 'active') filter += '&is_active=eq.true';
      if (status === 'inactive') filter += '&is_active=eq.false';
      if (search) filter += `&text_ar=ilike.*${q(search)}*`;

      const { rows, count } = await restCount(env, filter);
      return json({
        ok: true,
        questions: Array.isArray(rows) ? rows : [],
        total: count == null ? (Array.isArray(rows) ? rows.length : 0) : count,
        limit,
        offset,
      });
    }

    if (path === '/admin/question' && request.method === 'POST') {
      const body = await readBody(request);
      const id = String(body.id || '');
      const lessonId = String(body.lesson_id || '');
      if (!lessonId) return json({ ok: false, error: 'lesson_required' }, 400);
      if (!isUuid(lessonId)) return json({ ok: false, error: 'lesson_invalid' }, 400);

      const parsed = cleanQuestion(body);
      if (parsed.error) return json({ ok: false, error: parsed.error }, 400);

      if (id) {
        if (!isUuid(id)) return json({ ok: false, error: 'id_invalid' }, 400);
        const patch = { ...parsed.row, lesson_id: lessonId };
        if ('is_active' in body) patch.is_active = body.is_active !== false;
        const updated = await restJson(env, `questions?id=eq.${q(id)}`, {
          method: 'PATCH',
          body: JSON.stringify(patch),
        });
        if (!updated || !updated[0]) return json({ ok: false, error: 'not_found' }, 404);
        return json({ ok: true, question: updated[0] });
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
      if (!isUuid(id)) return json({ ok: false, error: 'id_invalid' }, 400);
      await restJson(env, `questions?id=eq.${q(id)}`, { method: 'DELETE' });
      return json({ ok: true });
    }

    // إجراءات جماعية على الأسئلة: تفعيل/إخفاء/نقل/حذف.
    if (path === '/admin/questions/bulk' && request.method === 'POST') {
      const body = await readBody(request);
      const action = String(body.action || '');
      const ids = Array.isArray(body.ids)
        ? [...new Set(body.ids.map((x) => String(x || '').trim()).filter(Boolean))]
        : [];
      if (!ids.length) return json({ ok: false, error: 'ids_required' }, 400);
      if (ids.length > MAX_BULK) return json({ ok: false, error: 'too_many', max: MAX_BULK }, 400);
      if (!ids.every(isUuid)) return json({ ok: false, error: 'ids_invalid' }, 400);
      const inList = `in.(${ids.map((x) => q(x)).join(',')})`;

      if (action === 'activate' || action === 'deactivate') {
        const updated = await restJson(env, `questions?id=${inList}`, {
          method: 'PATCH',
          body: JSON.stringify({ is_active: action === 'activate' }),
        });
        return json({ ok: true, action, affected: Array.isArray(updated) ? updated.length : ids.length });
      }
      if (action === 'delete') {
        await restJson(env, `questions?id=${inList}`, { method: 'DELETE' });
        return json({ ok: true, action, affected: ids.length });
      }
      if (action === 'move') {
        const lessonId = String(body.lesson_id || '');
        if (!isUuid(lessonId)) return json({ ok: false, error: 'lesson_required' }, 400);
        const updated = await restJson(env, `questions?id=${inList}`, {
          method: 'PATCH',
          body: JSON.stringify({ lesson_id: lessonId }),
        });
        return json({ ok: true, action, affected: Array.isArray(updated) ? updated.length : ids.length });
      }
      return json({ ok: false, error: 'bad_action' }, 400);
    }

    // Bulk import: { lesson_id, grade, questions: [...], skip_invalid? }
    if (path === '/admin/import' && request.method === 'POST') {
      const body = await readBody(request);
      const lessonId = String(body.lesson_id || '');
      const list = Array.isArray(body.questions) ? body.questions : [];
      const skipInvalid = body.skip_invalid === true;
      if (!lessonId) return json({ ok: false, error: 'lesson_required' }, 400);
      if (!isUuid(lessonId)) return json({ ok: false, error: 'lesson_invalid' }, 400);
      if (!list.length) return json({ ok: false, error: 'questions_required' }, 400);
      if (list.length > MAX_IMPORT) return json({ ok: false, error: 'too_many', max: MAX_IMPORT }, 400);

      const rows = [];
      const errors = [];
      for (let i = 0; i < list.length; i += 1) {
        const item = list[i] && typeof list[i] === 'object' && !Array.isArray(list[i]) ? list[i] : {};
        const parsed = cleanQuestion({
          grade: body.grade,
          difficulty: body.difficulty || 'medium',
          ...item,
        });
        if (parsed.error) {
          errors.push({ index: i, error: parsed.error });
          continue;
        }
        rows.push({ ...parsed.row, lesson_id: lessonId, is_active: item.is_active !== false });
      }
      if (errors.length && !skipInvalid) {
        return json({ ok: false, error: 'invalid_items', inserted: 0, errors }, 400);
      }
      if (!rows.length) return json({ ok: false, error: 'no_valid_items', inserted: 0, errors }, 400);

      const created = await restJson(env, 'questions', {
        method: 'POST',
        body: JSON.stringify(rows),
      });
      return json({
        ok: true,
        inserted: Array.isArray(created) ? created.length : rows.length,
        skipped: errors.length,
        errors,
      });
    }

    // ------------------------------------------------------------- players
    if (path === '/admin/players' && request.method === 'GET') {
      const search = sanitizeSearch(url.searchParams.get('search') || '');
      const grade = String(url.searchParams.get('grade') || '');
      const status = String(url.searchParams.get('status') || '');
      let filter =
        'profiles?select=id,username,grade,level,xp,lp,kp,bank,coins,ap,banked_gc,kills,deaths,correct,wrong,banned,pin_fails,pin_locked_until,created_at,last_seen&order=last_seen.desc&limit=200';
      if (search) filter += `&username=ilike.*${q(search)}*`;
      if (['10', '11', '12'].includes(grade)) filter += `&grade=eq.${grade}`;
      if (status === 'banned') filter += '&banned=eq.true';
      if (status === 'active') filter += '&banned=eq.false';
      const rows = await restJson(env, filter);
      return json({ ok: true, players: rows || [] });
    }

    if (path === '/admin/player' && request.method === 'POST') {
      const body = await readBody(request);
      const id = String(body.id || '');
      if (!id) return json({ ok: false, error: 'id_required' }, 400);
      if (!isUuid(id)) return json({ ok: false, error: 'id_invalid' }, 400);
      const action = String(body.action || '');

      if (action === 'kick') {
        const r = await roomJson(env, 'main', '/internal/action', {
          method: 'POST',
          body: { action: 'kick', pid: id, reason: 'kicked' },
        });
        if (!r.ok || !r.data || !r.data.ok) {
          return json({ ok: false, error: (r.data && r.data.error) || 'kick_failed' }, 502);
        }
        return json({ ok: true, kicked: r.data.was || 'offline' });
      }

      if (action === 'reset_pin') {
        const updated = await restJson(env, `profiles?id=eq.${q(id)}`, {
          method: 'PATCH',
          body: JSON.stringify({ pin_fails: 0, pin_locked_until: null }),
        });
        if (!updated || !updated[0]) return json({ ok: false, error: 'not_found' }, 404);
        return json({ ok: true, player: updated[0] });
      }

      if (action === 'set_grade') {
        const grade = Number(body.grade);
        if (!GRADES.includes(grade)) return json({ ok: false, error: 'grade_invalid' }, 400);
        const updated = await restJson(env, `profiles?id=eq.${q(id)}`, {
          method: 'PATCH',
          body: JSON.stringify({ grade }),
        });
        if (!updated || !updated[0]) return json({ ok: false, error: 'not_found' }, 404);
        return json({ ok: true, player: updated[0] });
      }

      if (action === 'adjust') {
        const rows = await restJson(env, `profiles?id=eq.${q(id)}&select=id,username,lp,kp,bank,coins`);
        const cur = rows && rows[0];
        if (!cur) return json({ ok: false, error: 'not_found' }, 404);
        const keys = ['lp', 'kp', 'bank', 'coins'];
        const fields = {};
        const deltas = {};
        for (const key of keys) {
          if (!(key in body)) continue;
          const d = Math.round(Number(body[key]));
          if (!Number.isFinite(d) || d < -1000000 || d > 1000000) {
            return json({ ok: false, error: `bad_${key}` }, 400);
          }
          if (d !== 0) {
            const before = Number(cur[key]) || 0;
            const next = Math.max(0, Math.min(100000000, before + d));
            fields[key] = next;
            deltas[key] = next - before;
          }
        }
        if (!Object.keys(fields).length) return json({ ok: false, error: 'no_changes' }, 400);
        const updated = await restJson(env, `profiles?id=eq.${q(id)}`, {
          method: 'PATCH',
          body: JSON.stringify(fields),
        });
        await restJson(env, 'audit', {
          method: 'POST',
          body: JSON.stringify({
            kind: 'admin_adjust',
            actor: 'admin',
            payload: { profile_id: id, username: cur.username, deltas },
          }),
        }).catch(() => {});
        return json({ ok: true, player: updated && updated[0], deltas });
      }

      // الافتراضي: حظر/فك حظر. الحظر يطرد اللاعب المتصل فورًا من الغرفة.
      const banned = !!body.banned;
      const updated = await restJson(env, `profiles?id=eq.${q(id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ banned }),
      });
      if (!updated || !updated[0]) return json({ ok: false, error: 'not_found' }, 404);
      let kicked = null;
      if (banned) {
        const r = await roomJson(env, 'main', '/internal/action', {
          method: 'POST',
          body: { action: 'kick', pid: id, reason: 'banned' },
        });
        if (r.ok && r.data && r.data.ok) kicked = r.data.was || null;
      }
      return json({ ok: true, player: updated[0], kicked });
    }

    // ------------------------------------------------------------- reports
    if (path === '/admin/reports' && request.method === 'GET') {
      const rows = await restJson(
        env,
        'reports?select=*,reporter:profiles!reports_reporter_fkey(id,username),target:profiles!reports_target_fkey(id,username,grade,banned)&order=at.desc&limit=100',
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
        'alerts?select=*,profile:profiles!alerts_profile_id_fkey(id,username,grade,banned)&order=created_at.desc&limit=100',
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
      const { values, raw } = await readSettingsValues(env);
      return json({ ok: true, settings: values, defaults: SETTINGS_DEFAULTS, raw });
    }

    if (path === '/admin/settings' && request.method === 'POST') {
      const body = await readBody(request);
      const input = body && typeof body.settings === 'object' && body.settings ? body.settings : body;
      const built = buildSettingsRows(input);
      if (built.error) {
        return json({ ok: false, error: built.error, key: built.key || null }, 400);
      }

      await restJson(env, 'settings', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
        body: JSON.stringify(built.rows),
      });

      // نجبر غرفة اللعب على إعادة تحميل الإعدادات فورًا (وتطبيقها على المتصلين).
      const r = await roomJson(env, 'main', '/internal/reload-settings');
      const room = r.ok && r.data ? { ok: true, capacity: r.data.capacity, settings: r.data.settings } : { ok: false };

      const { values } = await readSettingsValues(env);
      return json({ ok: true, saved: built.rows.map((x) => x.key), settings: values, room });
    }

    // ------------------------------------------------------------- live room
    if (path === '/admin/live' && request.method === 'GET') {
      const room = roomName(url.searchParams.get('room'));
      const r = await roomJson(env, room, '/internal/live');
      if (!r.ok || !r.data) {
        return json({ ok: false, error: (r.data && r.data.error) || 'room_unreachable', detail: r.data && r.data.detail }, 502);
      }
      return json(r.data);
    }

    // ------------------------------------------------------------- leaderboard
    if (path === '/admin/leaderboard' && request.method === 'GET') {
      const term = sanitizeSearch(url.searchParams.get('term') || '', 40);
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
        top: list.slice(0, 3).map((x) => ({ username: (x.profile && x.profile.username) || '—', lp: x.lp })),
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
