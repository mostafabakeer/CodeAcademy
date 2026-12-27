import { restJson, rpc } from './db.js';
import { signToken, verifyToken, bearer, readCookie, hashPin, verifyPin } from './auth.js';
import { adminFetch, hmacSign, safeEqual, readB64urlJson, textToB64url } from './admin.js';
import {
  GC_PER_POINT,
  TRANSFER_ID_RE,
  PLATFORM_UID_RE,
  bridgeSecret,
  parsePoints,
  buildGameTransferId,
  verifyBridge,
  requestPlatformCredit,
} from './points.js';

const COIN_BY_DIFFICULTY = { easy: 10, medium: 15, hard: 25 };
const COOLDOWN_HOURS = 12;

// ---------------------------------------------------------------------------
// Session cookie + CORS. The game is normally opened on its own origin, so
// cookies are first-party; the allowlist only matters for local dev and the
// main platform origin.
// ---------------------------------------------------------------------------
const SESSION_COOKIE = 'drc_session';
const PLATFORM_SESSION_TTL = 60 * 60 * 24 * 30; // 30 days
const LEGACY_SESSION_TTL = 60 * 60 * 24 * 7; // 7 days
const NAME_CHANGE_COOLDOWN_MS = 24 * 60 * 60 * 1000;

export const DEFAULT_DISPLAY_NAME = 'طالب_كود';
const DISPLAY_NAME_RE = /^[A-Za-z0-9_\u0600-\u06FF ]{2,16}$/;
const DISPLAY_NAME_HAS_CONTENT = /[A-Za-z0-9\u0621-\u064A\u0660-\u0669\u066E-\u06D3]/;

const DEFAULT_ALLOWED_ORIGINS = [
  'https://drcode-game.drcode-game.workers.dev',
  'https://codeacademy2.drcode.workers.dev',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:8080',
  'http://127.0.0.1:8080',
  'http://localhost:8787',
  'http://127.0.0.1:8787',
];

function allowedOrigins(env) {
  const set = new Set(DEFAULT_ALLOWED_ORIGINS);
  for (const raw of [env.MAIN_ORIGIN, env.ALLOWED_ORIGINS]) {
    for (const item of String(raw || '').split(',')) {
      const origin = item.trim().replace(/\/+$/, '');
      if (origin) set.add(origin);
    }
  }
  return set;
}

function corsHeaders(request, env) {
  const origin = request.headers.get('origin');
  const headers = {
    'access-control-allow-methods': 'GET,POST,OPTIONS',
    'access-control-allow-headers': 'authorization,content-type',
    'access-control-max-age': '86400',
  };
  if (!origin) {
    headers['access-control-allow-origin'] = '*';
    return headers;
  }
  let sameOrigin = false;
  try { sameOrigin = new URL(request.url).origin === origin; } catch { /* ignore */ }
  if (sameOrigin || allowedOrigins(env).has(origin)) {
    headers['access-control-allow-origin'] = origin;
    headers['access-control-allow-credentials'] = 'true';
    headers['vary'] = 'Origin';
  }
  return headers;
}

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...extraHeaders,
    },
  });
}

function sessionCookie(request, token, maxAge) {
  let secure = true;
  try { secure = new URL(request.url).protocol === 'https:'; } catch { /* default secure */ }
  const parts = [
    `${SESSION_COOKIE}=${token ? encodeURIComponent(token) : ''}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${Math.max(0, Math.floor(maxAge))}`,
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

function requestToken(request) {
  return bearer(request) || readCookie(request, SESSION_COOKIE);
}

const q = (v) => encodeURIComponent(String(v));
const inList = (arr) => `(${arr.map((v) => `"${v}"`).join(',')})`;

async function session(request, env) {
  const body = await verifyToken(requestToken(request), env.GAME_JWT_SECRET);
  if (!body || !body.pid) return null;
  return body;
}

// ---------------------------------------------------------------------------
// Display names. Stored per profile, editable only through POST /profile/name.
// Platform-sourced fields (uid, grade, role) never come from this endpoint.
// ---------------------------------------------------------------------------
export function normalizeDisplayName(raw) {
  return String(raw == null ? '' : raw)
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 16)
    .trim();
}

export function isValidDisplayName(name) {
  return typeof name === 'string' && DISPLAY_NAME_RE.test(name) && DISPLAY_NAME_HAS_CONTENT.test(name);
}

function reservedKey(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[\s_\-.]+/g, '');
}

const RESERVED_NAME_KEYS = new Set([
  'admin', 'administrator', 'admins', 'drcode', 'drcodeadmin', 'doctorcode', 'doctor', 'dr',
  'teacher', 'teachers', 'moderator', 'mod', 'owner', 'root', 'system', 'support', 'staff',
  'official', 'management', 'developer',
  'ادمن', 'الادمن', 'دكتور', 'دكتوركود', 'المعلم', 'معلم', 'مدرس', 'المدرس', 'اداره', 'الاداره',
  'مشرف', 'المشرف', 'دعم', 'الدعم', 'رسمى', 'رسمي', 'مطور', 'المطور', 'مؤسس', 'المؤسس',
].map(reservedKey));

export function isReservedDisplayName(name) {
  return RESERVED_NAME_KEYS.has(reservedKey(name));
}

function displayNameOf(profile) {
  const stored = normalizeDisplayName(profile && profile.display_name);
  if (stored && isValidDisplayName(stored)) return stored;
  return normalizeDisplayName(profile && profile.username) || DEFAULT_DISPLAY_NAME;
}

function initialDisplayName(rawName) {
  const name = normalizeDisplayName(rawName);
  if (isValidDisplayName(name) && !isReservedDisplayName(name)) return name;
  return DEFAULT_DISPLAY_NAME;
}

async function getProfile(env, id) {
  const rows = await restJson(env, `profiles?id=eq.${q(id)}&select=*`);
  return rows && rows[0] ? rows[0] : null;
}

// ---------------------------------------------------------------------------
// جسر المنصة ← اللعبة (تذكرة لعب موقّعة بـ BRIDGE_TOKEN).
// ---------------------------------------------------------------------------
// الموقع يوقّع تذكرة قصيرة العمر: `<base64url(payload)>.<hmac BRIDGE_TOKEN>`.
// حمولتها: { typ: 'play', uid: <معرّف الطالب في المنصة>, name, grade, exp }.
// اللعبة تستبدلها بجلسة لعبة (GAME_JWT_SECRET) لحساب لعبة مربوط بالمنصة.
// حساب اللعبة يُنشأ بـ PIN عشوائي غير قابل للتخمين (64 حرف hex) فلا يمكن
// ادعاؤه عبر /api/register (الذي يقبل PIN من 4–6 أرقام فقط)، ويبقى مسار
// الاسم + PIN يعمل كما هو للحسابات القديمة/المستقلة.
// ---------------------------------------------------------------------------
const PLAY_TICKET_TTL_MS = 90_000;
const PLAY_TICKET_MAX_FUTURE_MS = 10 * 60 * 1000;

function randomHex(bytes = 32) {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * اسم مستخدم لعبة ثابت ومشتق من معرّف حساب المنصة:
 * `p` + أول 12 حرفًا من HMAC-SHA256(سر اللعبة, "platform:<uid>") بنظام hex.
 * النتيجة 13 حرفًا من [a-f0-9p] (تحقق شرط username_format) وغير قابلة للتخمين
 * بدون السر، فلا يستطيع أحد حجز اسم حساب طالب قبل أول دخول له.
 */
export async function platformUsername(env, uid) {
  const secret = String(env.GAME_JWT_SECRET || env.BRIDGE_TOKEN || '');
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const digest = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`platform:${uid}`));
  const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  return `p${hex.slice(0, 12)}`;
}

/** يتحقق من تذكرة اللعب (توقيع + صلاحية + نوع) ويرجع حمولتها النظيفة أو null. */
export async function playTicketData(env, ticket) {
  if (!env.BRIDGE_TOKEN || typeof ticket !== 'string' || !ticket) return null;
  const parts = ticket.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expected = await hmacSign(env.BRIDGE_TOKEN, payload);
  if (!safeEqual(sig, expected)) return null;
  const data = readB64urlJson(payload);
  if (!data || data.typ !== 'play') return null;
  const now = Date.now();
  const exp = Number(data.exp);
  if (!(exp > now) || exp > now + PLAY_TICKET_MAX_FUTURE_MS) return null;
  const uid = String(data.uid == null ? '' : data.uid).trim();
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(uid)) return null;
  const gradeNum = Number(data.grade);
  return {
    uid,
    name: String(data.name || '').slice(0, 80),
    grade: [10, 11, 12].includes(gradeNum) ? gradeNum : 11,
  };
}

/** يجيب حساب اللعبة المرتبط بالمنصة أو ينشئه (مع تسوية سباق الإنشاء المزدوج). */
async function platformProfile(env, username, grade, uid, rawName) {
  const lower = username.toLowerCase();
  const findByUid = async () => {
    if (!uid) return null;
    try {
      const rows = await restJson(env, `profiles?platform_uid=eq.${q(uid)}&select=*`);
      return rows && rows[0] ? rows[0] : null;
    } catch {
      return null;
    }
  };
  const findByName = async () => {
    const rows = await restJson(env, `profiles?username_lower=eq.${q(lower)}&select=*`);
    return rows && rows[0] ? rows[0] : null;
  };

  let profile = await findByUid();
  if (!profile) profile = await findByName();
  let created = false;
  const nowIso = new Date().toISOString();

  if (!profile) {
    const pepper = env.PIN_PEPPER || env.GAME_JWT_SECRET;
    try {
      const rows = await restJson(env, 'profiles', {
        method: 'POST',
        body: JSON.stringify({
          username,
          grade,
          pin_hash: await hashPin(randomHex(32), pepper),
          platform_uid: uid,
          platform_linked_at: nowIso,
          display_name: initialDisplayName(rawName),
        }),
      });
      profile = rows && rows[0];
      created = true;
    } catch (err) {
      profile = (await findByUid()) || (await findByName());
      if (!profile) throw err;
    }
  }

  if (profile) {
    // Backfill old platform accounts and keep platform-owned fields in sync.
    // display_name is only seeded when empty: a name edited in-game wins.
    const patch = {};
    if (!profile.platform_uid) {
      patch.platform_uid = uid;
      patch.platform_linked_at = profile.platform_linked_at || nowIso;
    }
    if (Number(profile.grade) !== Number(grade)) patch.grade = grade;
    if (!normalizeDisplayName(profile.display_name)) {
      patch.display_name = initialDisplayName(rawName);
    }
    if (Object.keys(patch).length) {
      try {
        const rows = await restJson(env, `profiles?id=eq.${q(profile.id)}`, {
          method: 'PATCH',
          body: JSON.stringify(patch),
        });
        if (rows && rows[0]) profile = rows[0];
        else Object.assign(profile, patch);
      } catch {
        Object.assign(profile, patch);
      }
    }
  }
  return { profile, created };
}

export async function apiFetch(request, env, url) {
  const path = url.pathname.replace(/^\/api/, '') || '/';

  // Admin endpoints carry their own CORS/token handling.
  if (path === '/admin' || path.startsWith('/admin/')) {
    return adminFetch(request, env, url, path);
  }

  const cors = corsHeaders(request, env);
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

  const res = await apiHandle(request, env, url);
  const headers = new Headers(res.headers);
  for (const [key, value] of Object.entries(cors)) headers.set(key, value);
  return new Response(res.body, { status: res.status, headers });
}

async function apiHandle(request, env, url) {
  const path = url.pathname.replace(/^\/api/, '') || '/';

  try {
    // ---------- public ----------
    if (path === '/health') {
      return json({ ok: true, version: env.GAME_VERSION, schema: 'game' });
    }

    // جسر النقاط: المنصة تستدعي هذا المسار بتوقيع HMAC بعد خصم النقاط،
    // فنضيف الكوينز لحساب اللعبة المرتبط بنفس معرّف الطالب (idempotent).
    if (path === '/internal/points/credit-gc' && request.method === 'POST') {
      return creditGcFromPlatform(request, env);
    }

    // جسر المنصة: استبدال تذكرة اللعب الموقّعة بجلسة لعبة (بدون PIN).
    if (path === '/auth/platform' && request.method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const ticket = await playTicketData(env, String(body.ticket || ''));
      if (!ticket) return json({ ok: false, error: 'ticket_invalid' }, 401);

      const username = await platformUsername(env, ticket.uid);
      const { profile, created } = await platformProfile(
        env, username, ticket.grade, ticket.uid, ticket.name,
      );
      if (!profile) return json({ ok: false, error: 'server' }, 500);
      if (profile.banned) return json({ ok: false, error: 'banned' }, 403);

      if (created) {
        await restJson(env, 'audit', {
          method: 'POST',
          body: JSON.stringify({
            kind: 'register',
            actor: profile.id,
            payload: { username, grade: ticket.grade, platform: true },
          }),
        }).catch(() => {});
      }

      const displayName = displayNameOf(profile);
      const token = await signToken(
        { pid: profile.id, name: displayName, auth: 'platform' },
        env.GAME_JWT_SECRET,
        PLATFORM_SESSION_TTL,
      );
      return json({
        ok: true,
        token,
        created,
        profile: publicProfile(profile),
        displayName,
        grade: profile.grade,
        platform: true,
      }, 200, { 'set-cookie': sessionCookie(request, token, PLATFORM_SESSION_TTL) });
    }

    // احتياطي جسر المنصة (لو BRIDGE_TOKEN غير مضبوط على Worker الموقع):
    // الـ Worker يتحقق من كوكي جلسة المنصة عند MAIN_ORIGIN الثابت ثم يوقّع تذكرة.
    if (path === '/auth/platform/bridge' && request.method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const cookie = String(body.cookie || '');
      if (!cookie) return json({ ok: false, error: 'unauthorized' }, 401);
      if (!env.BRIDGE_TOKEN) return json({ ok: false, error: 'bridge_not_configured' }, 503);
      const mainOrigin = String(env.MAIN_ORIGIN || 'https://codeacademy2.drcode.workers.dev').replace(/\/+$/, '');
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
      const user = me && me.user;
      if (!user || user.id == null) return json({ ok: false, error: 'unauthorized' }, 401);
      if (user.blocked) return json({ ok: false, error: 'blocked' }, 403);
      const exp = Date.now() + PLAY_TICKET_TTL_MS;
      const payload = textToB64url(JSON.stringify({
        typ: 'play',
        uid: String(user.id),
        name: String(user.fullName || ''),
        grade: Number(user.grade) || 11,
        exp,
      }));
      const sig = await hmacSign(env.BRIDGE_TOKEN, payload);
      return json({ ok: true, ticket: `${payload}.${sig}`, expiresIn: Math.round(PLAY_TICKET_TTL_MS / 1000) });
    }

    // Public logout: clears the first-party HttpOnly session cookie.
    if (path === '/logout' && request.method === 'POST') {
      return json({ ok: true }, 200, { 'set-cookie': sessionCookie(request, '', 0) });
    }

    if (path === '/register' && request.method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const username = String(body.username || '').trim();
      const pin = String(body.pin || '').trim();
      const grade = Number(body.grade) || 11;
      const pepper = env.PIN_PEPPER || env.GAME_JWT_SECRET;

      if (!/^[A-Za-z0-9_]{3,16}$/.test(username)) {
        return json({ ok: false, error: 'username_invalid' }, 400);
      }
      if (!/^\d{4,6}$/.test(pin)) {
        return json({ ok: false, error: 'pin_invalid' }, 400);
      }
      if (![10, 11, 12].includes(grade)) {
        return json({ ok: false, error: 'grade_invalid' }, 400);
      }

      const lower = username.toLowerCase();
      const existing = await restJson(
        env,
        `profiles?username_lower=eq.${q(lower)}&select=*`,
      );

      let profile = existing && existing[0];
      let created = false;

      if (!profile) {
        try {
          const rows = await restJson(env, 'profiles', {
            method: 'POST',
            body: JSON.stringify({ username, grade, pin_hash: await hashPin(pin, pepper) }),
          });
          profile = rows && rows[0];
          created = true;
        } catch (err) {
          // Two clients registered the same name at once — the loser re-reads.
          const again = await restJson(
            env,
            `profiles?username_lower=eq.${q(lower)}&select=*`,
          );
          profile = again && again[0];
          if (!profile) throw err;
        }
      }

      if (!profile) return json({ ok: false, error: 'server' }, 500);
      if (profile.banned) return json({ ok: false, error: 'banned' }, 403);

      if (!profile.pin_hash) {
        // Legacy trial account created before PINs existed: first login claims it.
        const pinHash = await hashPin(pin, pepper);
        await restJson(env, `profiles?id=eq.${q(profile.id)}`, {
          method: 'PATCH',
          body: JSON.stringify({ pin_hash: pinHash, pin_fails: 0, pin_locked_until: null }),
        });
        profile.pin_hash = pinHash;
      } else {
        if (profile.pin_locked_until && new Date(profile.pin_locked_until) > new Date()) {
          return json({ ok: false, error: 'pin_locked', until: profile.pin_locked_until }, 429);
        }

        const okPin = await verifyPin(pin, profile.pin_hash, pepper);
        if (!okPin) {
          const fails = (Number(profile.pin_fails) || 0) + 1;
          const locked = fails >= 5 ? new Date(Date.now() + 15 * 60 * 1000).toISOString() : null;
          await restJson(env, `profiles?id=eq.${q(profile.id)}`, {
            method: 'PATCH',
            body: JSON.stringify({ pin_fails: fails, pin_locked_until: locked }),
          });
          await restJson(env, 'audit', {
            method: 'POST',
            body: JSON.stringify({
              kind: 'login_failed',
              actor: profile.id,
              payload: { username: profile.username, fails, locked: !!locked },
            }),
          }).catch(() => {});
          return json({ ok: false, error: locked ? 'pin_locked' : 'bad_pin' }, locked ? 429 : 401);
        }

        if (Number(profile.pin_fails) > 0 || profile.pin_locked_until) {
          await restJson(env, `profiles?id=eq.${q(profile.id)}`, {
            method: 'PATCH',
            body: JSON.stringify({ pin_fails: 0, pin_locked_until: null }),
          });
        }
      }

      if (created) {
        await restJson(env, 'audit', {
          method: 'POST',
          body: JSON.stringify({
            kind: 'register',
            actor: profile.id,
            payload: { username, grade },
          }),
        }).catch(() => {});
      }

      const token = await signToken(
        { pid: profile.id, name: displayNameOf(profile) },
        env.GAME_JWT_SECRET,
        LEGACY_SESSION_TTL,
      );
      return json({ ok: true, token, created, profile: publicProfile(profile) }, 200, {
        'set-cookie': sessionCookie(request, token, LEGACY_SESSION_TTL),
      });
    }

    // ---------- authenticated ----------
    const sess = await session(request, env);
    if (!sess) return json({ ok: false, error: 'unauthorized' }, 401);

    const profile = await getProfile(env, sess.pid);
    if (!profile) return json({ ok: false, error: 'profile_missing' }, 404);
    if (profile.banned) return json({ ok: false, error: 'banned' }, 403);

    // ---------- محفظة الكوينز وجسر النقاط ----------
    if (path === '/wallet') {
      const transfers = await restJson(
        env,
        `point_transfers?profile_id=eq.${q(profile.id)}&select=id,from_side,points,gc,status,created_at,completed_at&order=created_at.desc&limit=20`,
      ).catch(() => []);
      return json({
        ok: true,
        coins: Number(profile.coins) || 0,
        linked: !!profile.platform_uid,
        rate: { gcPerPoint: GC_PER_POINT },
        transfers: (transfers || []).map((t) => ({
          id: t.id,
          from: t.from_side,
          points: Number(t.points) || 0,
          gc: Number(t.gc) || 0,
          status: t.status,
          at: t.created_at || null,
          completedAt: t.completed_at || null,
        })),
      });
    }

    if (path === '/wallet/convert' && request.method === 'POST') {
      const body = await request.json().catch(() => ({}));
      return convertCoinsToPoints(env, profile, body);
    }

    if (path === '/me') {
      const inventory = await restJson(
        env,
        `inventory?profile_id=eq.${q(profile.id)}&select=item_id,acquired_at`,
      );
      const isPlatform = sess.auth === 'platform';
      const ttl = isPlatform ? PLATFORM_SESSION_TTL : LEGACY_SESSION_TTL;
      const token = await signToken(
        { pid: profile.id, name: displayNameOf(profile), ...(isPlatform ? { auth: 'platform' } : {}) },
        env.GAME_JWT_SECRET,
        ttl,
      );
      return json({ ok: true, token, profile: publicProfile(profile), inventory }, 200, {
        'set-cookie': sessionCookie(request, token, ttl),
      });
    }

    if (path === '/profile/name' && request.method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const next = normalizeDisplayName(body.displayName);
      if (!isValidDisplayName(next)) return json({ ok: false, error: 'name_invalid' }, 400);
      if (isReservedDisplayName(next)) return json({ ok: false, error: 'name_reserved' }, 400);

      const current = displayNameOf(profile);
      const last = profile.name_changed_at ? Date.parse(profile.name_changed_at) : NaN;
      const untilMs = Number.isFinite(last) ? last + NAME_CHANGE_COOLDOWN_MS : 0;
      if (next === current) {
        return json({
          ok: true,
          unchanged: true,
          profile: publicProfile(profile),
          cooldownUntil: untilMs > Date.now() ? new Date(untilMs).toISOString() : null,
        });
      }
      if (untilMs > Date.now()) {
        return json({ ok: false, error: 'name_cooldown', until: new Date(untilMs).toISOString() }, 429);
      }

      const changedAt = new Date().toISOString();
      const updated = await restJson(env, `profiles?id=eq.${q(profile.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ display_name: next, name_changed_at: changedAt }),
      });
      const row = updated && updated[0]
        ? updated[0]
        : { ...profile, display_name: next, name_changed_at: changedAt };
      await restJson(env, 'audit', {
        method: 'POST',
        body: JSON.stringify({ kind: 'rename', actor: profile.id, payload: { from: current, to: next } }),
      }).catch(() => {});
      return json({
        ok: true,
        profile: publicProfile(row),
        // Derived from the stored changedAt so the value matches what the next
        // request computes from profile.name_changed_at (no 1ms drift).
        cooldownUntil: new Date(Date.parse(changedAt) + NAME_CHANGE_COOLDOWN_MS).toISOString(),
      });
    }

    if (path === '/chest') {
      const zone = String(url.searchParams.get('zone') || 'py');
      return json(await pickChest(env, profile, zone));
    }

    if (path === '/answer' && request.method === 'POST') {
      const body = await request.json().catch(() => ({}));
      return json(await answer(env, profile, body));
    }

    if (path === '/bank') {
      // Banking is only possible through the game socket: the Durable Object
      // is the only place that knows the player's real position, so a plain
      // HTTP request can never prove "I am standing in the safe zone".
      return json({ ok: false, error: 'use_ws' }, 400);
    }

    if (path === '/avatar' && request.method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const clamp = (v, n) => Math.max(0, Math.min(n - 1, Number(v) || 0));
      const avatar = {
        ...(profile.avatar || {}),
        skin: clamp(body.skin, 5),
        hair: clamp(body.hair, 5),
        outfit: clamp(body.outfit, 6),
      };
      const updated = await restJson(env, `profiles?id=eq.${q(profile.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ avatar }),
      });
      return json({ ok: true, profile: publicProfile(updated[0]) });
    }

    if (path === '/shop') {
      const items = await restJson(env, 'items?active=eq.true&select=*&order=sort.asc');
      const inventory = await restJson(
        env,
        `inventory?profile_id=eq.${q(profile.id)}&select=item_id`,
      );
      const owned = new Set((inventory || []).map((r) => r.item_id));
      return json({
        ok: true,
        items,
        owned: [...owned],
        coins: profile.coins,
        ap: profile.ap,
      });
    }

    if (path === '/buy' && request.method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const result = await rpc(env, 'buy_item', {
        p_profile: profile.id,
        p_item: String(body.itemId || ''),
      });
      return json(result);
    }

    if (path === '/equip' && request.method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const itemId = String(body.itemId || '');
      if (!itemId) return json({ ok: false, error: 'bad_request' }, 400);

      // The starter saber is always owned; everything else must be in the
      // player's inventory to be equipped.
      let kind = itemId === 'w_saber' ? 'weapon' : null;
      if (!kind) {
        const rows = await restJson(
          env,
          `inventory?profile_id=eq.${q(profile.id)}&item_id=eq.${q(itemId)}&select=item_id,items(kind)`,
        );
        const row = rows && rows[0];
        if (!row) return json({ ok: false, error: 'not_owned' }, 400);
        kind = row.items?.kind || null;
      }
      if (kind !== 'weapon' && kind !== 'skin') {
        return json({ ok: false, error: 'not_equippable' }, 400);
      }

      const patch =
        kind === 'weapon' ? { equipped_weapon: itemId } : { equipped_skin: itemId };
      const updated = await restJson(env, `profiles?id=eq.${q(profile.id)}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      return json({ ok: true, profile: publicProfile(updated[0]) });
    }

    if (path === '/leaderboard') {
      const rows = await restJson(
        env,
        'profiles?banned=eq.false&select=username,coins,total_earned,kills,level,xp&order=total_earned.desc&limit=25',
      );
      return json({ ok: true, rows });
    }

    if (path === '/report' && request.method === 'POST') {
      const body = await request.json().catch(() => ({}));
      await restJson(env, 'reports', {
        method: 'POST',
        body: JSON.stringify({
          reporter: profile.id,
          target: body.target || null,
          reason: String(body.reason || '').slice(0, 200),
        }),
      });
      return json({ ok: true });
    }

    return json({ ok: false, error: 'not_found' }, 404);
  } catch (err) {
    return json({ ok: false, error: 'server', detail: String(err && err.message).slice(0, 300) }, 500);
  }
}

function publicProfile(p) {
  return {
    id: p.id,
    username: p.username,
    displayName: displayNameOf(p),
    platform: !!p.platform_uid,
    nameChangedAt: p.name_changed_at || null,
    grade: p.grade,
    avatar: p.avatar,
    level: p.level,
    xp: p.xp,
    coins: p.coins,
    ap: p.ap,
    kills: p.kills,
    deaths: p.deaths,
    streak: p.streak,
    weapon: p.equipped_weapon,
    skin: p.equipped_skin || null,
    maxHp: p.max_hp,
    speedMul: Number(p.speed_mul) || 1,
    damageReduction: Number(p.damage_reduction) || 0,
  };
}

// ---------------------------------------------------------------------------
// Points bridge: platform → game (credit GC). HMAC-signed, idempotent by
// transfer id. Finds/creates the game profile by platform uid so students
// who never opened the game still receive their coins.
// ---------------------------------------------------------------------------
async function creditGcFromPlatform(request, env) {
  const secret = bridgeSecret(env);
  if (!secret) return json({ ok: false, error: 'bridge_not_configured' }, 503);

  const rawBody = await request.text();
  const valid = await verifyBridge(
    secret,
    rawBody,
    request.headers.get('x-points-ts'),
    request.headers.get('x-points-sig'),
  );
  if (!valid) return json({ ok: false, error: 'bad_signature' }, 401);

  let body;
  try { body = JSON.parse(rawBody); } catch { return json({ ok: false, error: 'bad_request' }, 400); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return json({ ok: false, error: 'bad_request' }, 400);
  }

  const transferId = typeof body.transferId === 'string' ? body.transferId : '';
  const uid = typeof body.uid === 'string' ? body.uid.trim() : '';
  const points = parsePoints(body.points);
  const gc = typeof body.gc === 'number' ? body.gc : NaN;
  if (!TRANSFER_ID_RE.test(transferId) || !PLATFORM_UID_RE.test(uid)) {
    return json({ ok: false, error: 'bad_request' }, 400);
  }
  if (points === null) return json({ ok: false, error: 'invalid_points' }, 400);
  if (!Number.isInteger(gc) || gc !== points * GC_PER_POINT) {
    return json({ ok: false, error: 'invalid_gc' }, 400);
  }

  const gradeNum = Number(body.grade);
  const grade = [10, 11, 12].includes(gradeNum) ? gradeNum : 11;
  const username = await platformUsername(env, uid);

  let profile;
  let created = false;
  try {
    const linked = await platformProfile(env, username, grade, uid, body.name);
    profile = linked.profile;
    created = linked.created;
  } catch (err) {
    console.error('[points] platformProfile failed:', String(err && err.message).slice(0, 200));
    return json({ ok: false, error: 'server' }, 500);
  }
  if (!profile) return json({ ok: false, error: 'server' }, 500);
  if (profile.banned) return json({ ok: false, error: 'banned' }, 403);

  let result;
  try {
    result = await rpc(env, 'bridge_credit_gc', {
      p_id: transferId,
      p_profile: profile.id,
      p_points: points,
      p_gc: gc,
    });
  } catch (err) {
    console.error('[points] bridge_credit_gc failed:', String(err && err.message).slice(0, 200));
    return json({ ok: false, error: 'server' }, 500);
  }
  if (!result || result.ok !== true) {
    const err = String((result && result.error) || 'server');
    const status = err === 'banned' ? 403
      : err === 'profile_not_found' ? 404
      : err === 'transfer_conflict' ? 409
      : /^invalid_/.test(err) ? 400
      : 500;
    return json({ ok: false, error: err }, status);
  }

  return json({
    ok: true,
    replay: !!result.replay,
    coins: Number(result.coins) || 0,
    profileId: profile.id,
    created,
  });
}

// ---------------------------------------------------------------------------
// Points bridge: game → platform (debit GC, then credit points via HMAC).
// Debits locally first, calls the platform, refunds locally on any failure.
// ---------------------------------------------------------------------------
async function convertCoinsToPoints(env, profile, body) {
  if (!profile.platform_uid) {
    return json({ ok: false, error: 'platform_required', coins: Number(profile.coins) || 0 }, 403);
  }
  const points = parsePoints(body && body.points);
  if (points === null) return json({ ok: false, error: 'invalid_points' }, 400);
  const transferId = buildGameTransferId(body && body.idempotencyKey);
  if (!transferId) return json({ ok: false, error: 'invalid_transfer' }, 400);
  const gc = points * GC_PER_POINT;

  // Step 1: debit GC atomically (idempotent by transfer id).
  let debit;
  try {
    debit = await rpc(env, 'bridge_debit_gc', {
      p_profile: profile.id,
      p_id: transferId,
      p_points: points,
    });
  } catch (err) {
    console.error('[points] bridge_debit_gc failed:', String(err && err.message).slice(0, 200));
    return json({ ok: false, error: 'server' }, 500);
  }
  if (!debit || debit.ok !== true) {
    const err = String((debit && debit.error) || 'server');
    const coins = Number(debit && debit.coins) || 0;
    if (err === 'insufficient_gc') {
      return json({ ok: false, error: 'insufficient_gc', coins, gc }, 400);
    }
    if (err === 'banned') return json({ ok: false, error: 'banned' }, 403);
    if (err === 'transfer_closed' || err === 'transfer_conflict') {
      return json({ ok: false, error: err, coins }, 409);
    }
    if (/^invalid_/.test(err)) return json({ ok: false, error: err }, 400);
    return json({ ok: false, error: 'server' }, 500);
  }
  const coinsAfterDebit = Number(debit.coins) || 0;

  // Replay of a transfer that was already credited on the platform.
  if (debit.replay === true && debit.pending === false) {
    return json({ ok: true, replay: true, points, gc, coins: coinsAfterDebit });
  }

  // Step 2: credit platform points (idempotent on the platform side).
  const credit = await requestPlatformCredit(env, {
    transferId,
    uid: profile.platform_uid,
    points,
    gc,
  });
  if (credit.ok) {
    try {
      await rpc(env, 'bridge_complete_transfer', { p_id: transferId });
    } catch (err) {
      // The transfer stays pending; retrying with the same key completes it idempotently.
      console.error('[points] bridge_complete_transfer failed:', String(err && err.message).slice(0, 200));
    }
    return json({
      ok: true,
      replay: false,
      points,
      gc,
      coins: coinsAfterDebit,
      platformBalance: credit.balance,
    });
  }

  // Ambiguous failure (network drop / timeout / 5xx): the platform may have
  // credited the points even though we got no clear answer. Never refund in
  // that case — leave the transfer pending so retrying with the same
  // idempotency key replays the platform credit idempotently and completes it.
  const creditStatus = Number(credit.status) || 0;
  const definitive = credit.error === 'bridge_not_configured'
    || credit.error === 'blocked'
    || credit.error === 'user_not_found'
    || credit.error === 'transfer_conflict'
    || (creditStatus >= 400 && creditStatus < 500);
  if (!definitive) {
    return json({
      ok: false,
      error: 'platform_unreachable',
      refunded: false,
      pending: true,
      coins: coinsAfterDebit,
    }, 502);
  }

  // Step 3: the platform definitively refused → refund GC locally.
  let coins = coinsAfterDebit;
  let refunded = false;
  try {
    const refund = await rpc(env, 'bridge_refund_gc', { p_id: transferId });
    if (refund && refund.ok) {
      refunded = true;
      coins = Number(refund.coins);
      if (!Number.isFinite(coins)) coins = coinsAfterDebit;
    }
  } catch (err) {
    console.error('[points] bridge_refund_gc failed:', String(err && err.message).slice(0, 200));
  }

  if (credit.error === 'blocked') {
    return json({ ok: false, error: 'platform_blocked', refunded, pending: !refunded, coins }, 403);
  }
  if (credit.error === 'user_not_found') {
    return json({ ok: false, error: 'platform_account_missing', refunded, pending: !refunded, coins }, 404);
  }
  if (credit.error === 'transfer_conflict') {
    return json({ ok: false, error: 'transfer_conflict', refunded, pending: !refunded, coins }, 409);
  }
  return json({ ok: false, error: 'platform_unreachable', refunded, pending: !refunded, coins }, 502);
}

async function pickChest(env, profile, zone) {
  const lessons = await restJson(
    env,
    `lessons?grade=eq.${q(profile.grade)}&is_active=eq.true&select=id`,
  );
  if (!lessons || !lessons.length) {
    return { ok: true, empty: true, reason: 'no_lessons' };
  }

  const ids = lessons.map((l) => l.id);
  const pool = await restJson(
    env,
    `questions?grade=eq.${q(profile.grade)}&is_active=eq.true&lesson_id=in.${inList(ids)}&select=id`,
  );
  if (!pool || !pool.length) {
    return { ok: true, empty: true, reason: 'no_questions' };
  }

  const since = new Date(Date.now() - COOLDOWN_HOURS * 3600 * 1000).toISOString();
  const recent = await restJson(
    env,
    `answer_log?profile_id=eq.${q(profile.id)}&at=gte.${q(since)}&select=question_id`,
  );
  const blocked = new Set((recent || []).map((r) => r.question_id));
  const available = pool.filter((p) => !blocked.has(p.id));
  if (!available.length) {
    return { ok: true, empty: true, reason: 'cooldown' };
  }

  const pick = available[Math.floor(Math.random() * available.length)];
  const rows = await restJson(
    env,
    `questions?id=eq.${q(pick.id)}&select=id,text_ar,options,difficulty,lesson_id`,
  );
  const item = rows && rows[0];
  if (!item) return { ok: true, empty: true, reason: 'no_questions' };

  const [lesson] = await restJson(env, `lessons?id=eq.${q(item.lesson_id)}&select=code,title_ar`);

  // Short-lived signed ticket: the answer endpoint refuses anything that was
  // not issued by /chest in the last 30 seconds, so the 15-second timer is
  // enforced by the server and not only by the client.
  const ticket = await signToken(
    { pid: profile.id, q: item.id, p: 'quiz' },
    env.GAME_JWT_SECRET,
    30,
  );

  return {
    ok: true,
    zone,
    question: {
      id: item.id,
      text: item.text_ar,
      options: item.options,
      difficulty: item.difficulty,
      lesson: lesson ? `${lesson.code} · ${lesson.title_ar}` : '',
      coins: COIN_BY_DIFFICULTY[item.difficulty] ?? 15,
      ticket,
    },
  };
}

async function answer(env, profile, body) {
  const questionId = String(body.questionId || '');
  const choice = Number(body.choice);
  const ticket = String(body.ticket || '');
  if (!questionId || !Number.isInteger(choice) || choice < 0 || choice > 3) {
    return { ok: false, error: 'bad_request' };
  }

  // The ticket binds this answer to one player + one question and expires
  // after 30 seconds (issued by /chest). Replaying an old ticket fails.
  const claim = await verifyToken(ticket, env.GAME_JWT_SECRET);
  if (!claim || claim.p !== 'quiz' || claim.pid !== profile.id || claim.q !== questionId) {
    return { ok: false, error: 'expired' };
  }

  // One atomic transaction: cooldown check, coin/xp/streak update and the
  // answer log happen together, so two parallel requests cannot double-award.
  try {
    const result = await rpc(env, 'submit_answer', {
      p_profile: profile.id,
      p_question: questionId,
      p_choice: choice,
    });
    if (!result) return { ok: false, error: 'server' };
    return result;
  } catch {
    return { ok: false, error: 'server' };
  }
}
