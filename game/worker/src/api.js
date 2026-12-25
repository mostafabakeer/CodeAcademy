import { restJson, rpc } from './db.js';
import { signToken, verifyToken, bearer, hashPin, verifyPin } from './auth.js';
import { adminFetch, hmacSign, safeEqual, readB64urlJson, textToB64url } from './admin.js';

const COIN_BY_DIFFICULTY = { easy: 10, medium: 15, hard: 25 };
const COOLDOWN_HOURS = 12;

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET,POST,OPTIONS',
  'access-control-allow-headers': 'authorization,content-type',
  'access-control-max-age': '86400',
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...CORS },
  });
}

const q = (v) => encodeURIComponent(String(v));
const inList = (arr) => `(${arr.map((v) => `"${v}"`).join(',')})`;

async function session(request, env) {
  const body = await verifyToken(bearer(request), env.GAME_JWT_SECRET);
  if (!body || !body.pid) return null;
  return body;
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
async function platformProfile(env, username, grade) {
  const lower = username.toLowerCase();
  const find = async () => {
    const rows = await restJson(env, `profiles?username_lower=eq.${q(lower)}&select=*`);
    return rows && rows[0] ? rows[0] : null;
  };
  let profile = await find();
  let created = false;
  if (!profile) {
    const pepper = env.PIN_PEPPER || env.GAME_JWT_SECRET;
    try {
      const rows = await restJson(env, 'profiles', {
        method: 'POST',
        body: JSON.stringify({ username, grade, pin_hash: await hashPin(randomHex(32), pepper) }),
      });
      profile = rows && rows[0];
      created = true;
    } catch (err) {
      profile = await find();
      if (!profile) throw err;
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

  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

  try {
    // ---------- public ----------
    if (path === '/health') {
      return json({ ok: true, version: env.GAME_VERSION, schema: 'game' });
    }

    // جسر المنصة: استبدال تذكرة اللعب الموقّعة بجلسة لعبة (بدون PIN).
    if (path === '/auth/platform' && request.method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const ticket = await playTicketData(env, String(body.ticket || ''));
      if (!ticket) return json({ ok: false, error: 'ticket_invalid' }, 401);

      const username = await platformUsername(env, ticket.uid);
      const { profile, created } = await platformProfile(env, username, ticket.grade);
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

      const token = await signToken(
        { pid: profile.id, name: profile.username, auth: 'platform' },
        env.GAME_JWT_SECRET,
      );
      return json({
        ok: true,
        token,
        created,
        profile: publicProfile(profile),
        displayName: ticket.name,
        grade: ticket.grade,
        platform: true,
      });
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

      const token = await signToken({ pid: profile.id, name: profile.username }, env.GAME_JWT_SECRET);
      return json({ ok: true, token, created, profile: publicProfile(profile) });
    }

    // ---------- authenticated ----------
    const sess = await session(request, env);
    if (!sess) return json({ ok: false, error: 'unauthorized' }, 401);

    const profile = await getProfile(env, sess.pid);
    if (!profile) return json({ ok: false, error: 'profile_missing' }, 404);
    if (profile.banned) return json({ ok: false, error: 'banned' }, 403);

    if (path === '/me') {
      const inventory = await restJson(
        env,
        `inventory?profile_id=eq.${q(profile.id)}&select=item_id,acquired_at`,
      );
      return json({ ok: true, profile: publicProfile(profile), inventory });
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
