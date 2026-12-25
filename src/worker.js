/**
 * DR Code — Cloudflare Worker
 *
 * يقدّم ملفات `client/dist` (SPA) وي proxies طلبات /api/* إلى Supabase Edge Function
 * على **نفس الأصل (same-origin)**.
 *
 * لماذا البروكسي؟
 * الكوكي `dr_code_token` كوكي HttpOnly لـ supabase.co. لو طلبه المتصفح مباشرة
 * من نطاق الموقع ف Become طلباً من طرف ثالث، و Safari (iOS) و Chrome على
 * الموبايل يحجبان الكوكي من الطرف الثالث ⇒ الـ API يرى الطلب بلا توكن ⇒ 401
 * "unauthorized" على الموبايل بينما يعمل على الكمبيوتر.
 * عبر البروكسي يصبح الكوكي first-party للنطاق نفسه ⇒ يعمل على كل الأجهزة.
 */

const SUPABASE_FN_BASE =
  'https://hgeugcmockvnfenhljlc.supabase.co/functions/v1/api';

const API_TIMEOUT_MS = 20_000;
const RETRY_DELAY_MS = 250;
const MAX_ATTEMPTS = 3;

/** يزيل Domain من Set-Cookie حتى يصير الكوكي host-only لنطاق الموقع. */
function normalizeSetCookie(cookie) {
  return cookie
    .replace(/;\s*domain=[^;]*/gi, '')
    // نفس الموقع => Lax يكفي ويسمح بالطلبات من نافذة أخرى
    .replace(/;\s*samesite=none/i, '; SameSite=Lax');
}

/**
 * كوكيز بنية Cloudflare التحتية (__cf*) مرتبطة بإعداد supabase.co،
 * فنسخها إلى نطاقنا بلا فائدة وقد تربك المتصفح، فتُستبعد.
 * نُبقي كوكي المصادقة وكوكيز التطبيق فقط.
 */
function isRelayableCookie(cookie) {
  return !/^\s*__cf/i.test(cookie);
}

/**
 * مدة كاش الحافة (ثوانٍ) للمسارات العامة — 0 يعني بلا كاش.
 * لا نضع هنا أي مسار يعتمد على المستخدم أو الجلسة.
 */
function cacheTtlFor(route, method) {
  if (method !== 'GET') return 0;
  const path = route.split('?')[0];
  // المتصدّرون ولوحات الأوائل تتغيّر بعد كل امتحان — دقيقة كافية وتخفّض
  // استدعاءات Supabase من كل طالب إلى نسخة واحدة لكل دقيقة.
  if (path === '/top-students' || path === '/latest-exam-top' || path === '/exam-leaderboards') {
    return 60;
  }
  // المحتوى العام (كتالوج الزوار) يتغيّر بتعديل الأدمن فقط.
  if (path === '/public/courses' || path.startsWith('/public/courses/')) return 120;
  // مفتاح VAPID شبه ثابت؛ النسخة نُبقيها دقيقة واحدة حتى لا يظهر رقم قديم بعد النشر.
  if (path === '/push/public-key') return 600;
  if (path === '/version') return 60;
  return 0;
}

async function proxyApi(request, url, ctx) {
  // "/api/auth/me?x=1" ⇒ "/auth/me?x=1"
  const route = url.pathname.replace(/^\/api(?=\/|$)/, '') || '/';
  const target = new URL(SUPABASE_FN_BASE + route);
  target.search = url.search;

  // ===== كاش الحافة للمسارات العامة =====
  // هذه المسارات لا تعتمد على الجلسة إطلاقاً، وكان كل طالب يوقظ دالة Supabase
  // (وCold Start) لقراءتها. caches.default مفتاحه الرابط فقط، لذلك نُدرج
  // هنا المسارات العامة حصراً — أي مسار مصادَق يبقى بلا كاش.
  const cacheTtl = cacheTtlFor(route, request.method);
  let cacheKey = null;
  if (cacheTtl > 0) {
    cacheKey = new Request(target.toString(), { method: 'GET' });
    const hit = await caches.default.match(cacheKey);
    if (hit) return hit;
  }

  const headers = new Headers(request.headers);
  headers.delete('host');
  // عنوان العميل الحقيقي من Cloudflare — نمسح ما أرسله المتصفح من
  // x-real-ip/x-forwarded-for (كان يسمح بتزوير IP وتجاوز كل حدود المعدل).
  const clientIp = request.headers.get('cf-connecting-ip');
  if (clientIp) {
    headers.set('x-real-ip', clientIp);
    headers.set('x-forwarded-for', clientIp);
  } else {
    headers.delete('x-real-ip');
    headers.delete('x-forwarded-for');
  }
  // ندعم الدالة المنشورة القديمة (x-path) والجديدة (المسار من الرابط)
  headers.set('x-path', route + url.search);
  headers.set('x-forwarded-host', url.host);

  const init = {
    method: request.method,
    headers,
    redirect: 'manual',
    signal: AbortSignal.timeout(API_TIMEOUT_MS),
  };
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    init.body = request.body;
    init.duplex = 'half';
  }

  // إعادة المحاولة تصلح انقطاع الشبكة المؤقت، وهو شائع على الموبايل.
  // نقتصر على GET/HEAD لأن إعادة POST قد تُنفّذ مرتين.
  const idempotent = request.method === 'GET' || request.method === 'HEAD';
  const attempts = idempotent ? MAX_ATTEMPTS : 1;

  let upstream;
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      upstream = await fetch(target.toString(), init);
      lastError = undefined;
      break;
    } catch (err) {
      lastError = err;
      if (attempt < attempts) {
        await new Promise((r) => setTimeout(r, RETRY_DELAY_MS * attempt));
      }
    }
  }

  if (!upstream) {
    // لا نُخفي السبب: بدون هذا السطر يتحول أي فشل شبكي إلى 502 غامض يصعب تشخيصه
    console.warn(
      `[api-proxy] ${request.method} ${target.pathname} فشل بعد ${attempts} محاولة:`,
      lastError?.message || lastError,
    );
    return new Response(
      JSON.stringify({ error: 'تعذّر الوصول للخادم، حاول مجدداً' }),
      { status: 502, headers: { 'content-type': 'application/json; charset=utf-8' } },
    );
  }

  const outHeaders = new Headers(upstream.headers);
  outHeaders.delete('set-cookie');
  outHeaders.delete('content-encoding');
  outHeaders.delete('content-length');
  const allCookies =
    typeof upstream.headers.getSetCookie === 'function'
      ? upstream.headers.getSetCookie()
      : [];
  const cookies = allCookies.filter(isRelayableCookie);
  for (const c of cookies) outHeaders.append('set-cookie', normalizeSetCookie(c));
  // نُخفي الكوكي عن الصفحة ونمنع التخزين المؤقت للاستجابات المصادَقة.
  const isCacheable = cacheTtl > 0 && upstream.ok && cookies.length === 0;
  if (isCacheable) {
    // مسار عام: نسمح للمتصفح وكاش الحافة بتخزينه (Vary بالمضغوط فقط).
    outHeaders.set('cache-control', `public, max-age=${cacheTtl}, s-maxage=${cacheTtl}`);
    outHeaders.set('vary', 'Accept-Encoding');
  } else {
    outHeaders.set('vary', 'Cookie, Origin');
    if (cookies.length) outHeaders.set('cache-control', 'private, no-store');
  }

  const response = new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: outHeaders,
  });

  if (isCacheable && cacheKey) {
    // بعد إرسال الرد للمستخدم — لا نؤخّره بكتابة الكاش.
    ctx?.waitUntil(caches.default.put(cacheKey, response.clone()).catch(() => {}));
  }

  return response;
}

// ===========================================================================
// جسر لوحة أدمن اللعبة (drcode-game)
// ---------------------------------------------------------------------------
// زر واحد في لوحة الموقع يفتح /admin على Worker اللعبة بتذكرة موقّعة قصيرة
// العمر (90 ثانية). اللعبة تستبدلها بجلسة أدمن تُحفظ في المتصفح، فلا تتكرر
// كلمة السر. التوقيع بـ BRIDGE_TOKEN (سر مشترك بين الـ Workerين).
// ===========================================================================
const GAME_TICKET_TTL_MS = 90_000;
const TICKET_TEXT = new TextEncoder();

function toB64url(bytes) {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function textToB64url(text) {
  return toB64url(TICKET_TEXT.encode(String(text)));
}

async function hmacSign(secret, data) {
  const key = await crypto.subtle.importKey(
    'raw',
    TICKET_TEXT.encode(String(secret)),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, TICKET_TEXT.encode(String(data)));
  return toB64url(new Uint8Array(sig));
}

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

async function gameAdminLink(request, env) {
  const origin = String(env.GAME_ORIGIN || '').replace(/\/+$/, '');
  if (!origin) {
    return jsonResponse({ ok: false, error: 'game_not_configured' }, 503);
  }

  // المسار الأساسي: الموقع يوقّع التذكرة محليًا بـ BRIDGE_TOKEN (أسرع ولا يمرّر الكوكي).
  if (env.BRIDGE_TOKEN) {
    // هوية المشرف من نفس كوكي الجلسة الذي يستخدمه الموقع.
    const meRes = await fetch(SUPABASE_FN_BASE + '/auth/me', {
      method: 'GET',
      headers: {
        cookie: request.headers.get('cookie') || '',
        authorization: request.headers.get('authorization') || '',
        'user-agent': request.headers.get('user-agent') || 'dr-code-worker',
      },
    });
    if (!meRes.ok) return jsonResponse({ ok: false, error: 'unauthorized' }, 401);

    const me = await meRes.json().catch(() => null);
    if (!me || !me.user || me.user.role !== 'admin') {
      return jsonResponse({ ok: false, error: 'forbidden' }, 403);
    }

    const exp = Date.now() + GAME_TICKET_TTL_MS;
    const payload = textToB64url(
      JSON.stringify({ sub: String(me.user.id), role: 'admin', name: me.user.fullName || '', exp }),
    );
    const sig = await hmacSign(env.BRIDGE_TOKEN, payload);
    return jsonResponse({
      ok: true,
      url: `${origin}/admin?t=${payload}.${sig}`,
      expiresIn: Math.round(GAME_TICKET_TTL_MS / 1000),
    });
  }

  // احتياطي (لم يُضبط BRIDGE_TOKEN على هذا الـ Worker بعد): نطلب من Worker اللعبة
  // التحقق من الكوكي بنفسه عبر /api/admin/sso-bridge وإصدار تذكرة. هكذا يعمل
  // الزر فورًا دون أي إعداد يدوي، ويبقى التحقق على أصل الموقع الثابت.
  const cookie = request.headers.get('cookie') || '';
  if (!cookie) return jsonResponse({ ok: false, error: 'unauthorized' }, 401);

  let bridgeRes;
  try {
    bridgeRes = await fetch(origin + '/api/admin/sso-bridge', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ cookie }),
    });
  } catch {
    return jsonResponse({ ok: false, error: 'game_unreachable' }, 502);
  }

  const data = await bridgeRes.json().catch(() => null);
  if (!bridgeRes.ok || !data || !data.ok || !data.ticket) {
    const status = bridgeRes.status >= 400 ? bridgeRes.status : 502;
    return jsonResponse({ ok: false, error: (data && data.error) || 'unauthorized' }, status);
  }

  return jsonResponse({
    ok: true,
    url: `${origin}/admin?t=${data.ticket}`,
    expiresIn: Math.round(GAME_TICKET_TTL_MS / 1000),
  });
}

// ===========================================================================
// جسر اللعب (drcode-game): زر «العب» للطالب المسجّل
// ---------------------------------------------------------------------------
// نفس فكرة تذكرة الأدمن لكن للطلاب: الموقع يتحقق من جلسة الطالب ثم يوقّع
// تذكرة قصيرة العمر (90 ثانية) بـ BRIDGE_TOKEN، واللعبة تستبدلها بجلسة لعب
// عبر `POST /api/auth/platform` (بدون PIN). لو BRIDGE_TOKEN غير مضبوط هنا،
// نرجع لمسار احتياطي تتحقق فيه اللعبة من كوكي الموقع عند MAIN_ORIGIN الثابت.
// ===========================================================================
async function gamePlayLink(request, env) {
  const origin = String(env.GAME_ORIGIN || '').replace(/\/+$/, '');
  if (!origin) {
    return jsonResponse({ ok: false, error: 'game_not_configured' }, 503);
  }

  const sendTicket = async (ticket) =>
    jsonResponse({
      ok: true,
      url: `${origin}/?pt=${encodeURIComponent(ticket)}`,
      expiresIn: Math.round(GAME_TICKET_TTL_MS / 1000),
    });

  // المسار الأساسي: الموقع يوقّع التذكرة محليًا بـ BRIDGE_TOKEN.
  if (env.BRIDGE_TOKEN) {
    const meRes = await fetch(SUPABASE_FN_BASE + '/auth/me', {
      method: 'GET',
      headers: {
        cookie: request.headers.get('cookie') || '',
        authorization: request.headers.get('authorization') || '',
        'user-agent': request.headers.get('user-agent') || 'dr-code-worker',
      },
    });
    if (!meRes.ok) return jsonResponse({ ok: false, error: 'unauthorized' }, 401);

    const me = await meRes.json().catch(() => null);
    const user = me && me.user;
    if (!user || user.id == null) return jsonResponse({ ok: false, error: 'unauthorized' }, 401);
    if (user.blocked) return jsonResponse({ ok: false, error: 'blocked' }, 403);

    const exp = Date.now() + GAME_TICKET_TTL_MS;
    const payload = textToB64url(
      JSON.stringify({
        typ: 'play',
        uid: String(user.id),
        name: String(user.fullName || ''),
        grade: Number(user.grade) || 11,
        exp,
      }),
    );
    const sig = await hmacSign(env.BRIDGE_TOKEN, payload);
    return sendTicket(`${payload}.${sig}`);
  }

  // احتياطي: نطلب من Worker اللعبة التحقق من الكوكي بنفسه عبر /api/auth/platform/bridge.
  const cookie = request.headers.get('cookie') || '';
  if (!cookie) return jsonResponse({ ok: false, error: 'unauthorized' }, 401);

  let bridgeRes;
  try {
    bridgeRes = await fetch(origin + '/api/auth/platform/bridge', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ cookie }),
    });
  } catch {
    return jsonResponse({ ok: false, error: 'game_unreachable' }, 502);
  }

  const data = await bridgeRes.json().catch(() => null);
  if (!bridgeRes.ok || !data || !data.ok || !data.ticket) {
    const status = bridgeRes.status >= 400 ? bridgeRes.status : 502;
    return jsonResponse({ ok: false, error: (data && data.error) || 'unauthorized' }, status);
  }
  return sendTicket(String(data.ticket));
}

export { gamePlayLink };

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const pathname = url.pathname;

    // 1) طلبات الـ API تُروَّج عبر نفس الأصل قبل أي شيء آخر
    if (pathname === '/api/game/admin-ticket') {
      if (request.method !== 'GET' && request.method !== 'POST') {
        return new Response('method not allowed', { status: 405 });
      }
      return gameAdminLink(request, env);
    }

    if (pathname === '/api/game/play-ticket') {
      if (request.method !== 'GET' && request.method !== 'POST') {
        return new Response('method not allowed', { status: 405 });
      }
      return gamePlayLink(request, env);
    }

    if (pathname === '/api' || pathname.startsWith('/api/')) {
      return proxyApi(request, url, ctx);
    }

    // مسارات الأصول الثابتة المعروفة (لا تمرّ بمنطق SPA/الـ prerender)
    const staticPaths = [
      '/assets/',
      '/sw.js',
      '/workbox-',
      '/manifest.webmanifest',
      '/logo.png',
      '/favicon.ico',
      '/pwa-192.png',
      '/pwa-512.png',
      '/pwa-maskable-512.png',
      '/login-hero.png',
      '/owner.png',
    ];

    // محرك Python: نفس الأصل أولاً (`/py-engine/<version>/`).
    //
    // توافق خلفي مهم: نسخ التطبيق القديمة المخزَّنة في متصفحات الطلاب ما زالت
    // تطلب المحرك من `/pyodide/<version>/` — المسار القديم الذي أُزيل. بدون
    // إعادة التوجيه هذه يرى هؤلاء الطلاب رسالة "تعذّر تجهيز محرك Python".
    //
    // ولا نسمح بتخزين 404 هنا: في نشر سابق غاب مجلد المحرك، فخزّن المتصفح
    // الردود الفارغة سنة كاملة (immutable) وظل الخطأ يظهر حتى بعد إصلاح النشر.
    if (pathname.startsWith('/py-engine/') || pathname.startsWith('/pyodide/')) {
      const target = pathname.startsWith('/pyodide/')
        ? `/py-engine/${pathname.slice('/pyodide/'.length)}`
        : pathname;
      const assetUrl = new URL(url);
      assetUrl.pathname = target;
      const response = await env.ASSETS.fetch(
        new Request(assetUrl.toString(), {
          method: request.method,
          headers: request.headers,
          redirect: 'manual',
        }),
      );
      if (response.status !== 404) return response;

      const headers = new Headers(response.headers);
      headers.set('cache-control', 'no-store');
      return new Response(response.body, {
        status: 404,
        statusText: response.statusText,
        headers,
      });
    }

    if (staticPaths.some((p) => pathname.startsWith(p))) {
      return env.ASSETS.fetch(request);
    }

    const hasExtension = /\.[a-z0-9]+$/i.test(pathname);

    if (hasExtension) {
      // ملفات ذات امتداد على الجذر: robots.txt / sitemap.xml / favicon ... (خدمة مباشرة)
      const assetResponse = await env.ASSETS.fetch(request);
      if (assetResponse.status !== 404) return assetResponse;
    } else {
      // مسارات صفحات (بلا امتداد): اخدم النسخة المُقدَّمة مسبقاً إن وُجدت
      const candidates =
        pathname === '/'
          ? ['/index.html']
          : [`${pathname}/index.html`, `${pathname}.html`];

      for (const candidate of candidates) {
        const candidateRequest = new Request(new URL(candidate, url.origin).toString(), {
          method: 'GET',
          headers: request.headers,
        });
        const candidateResponse = await env.ASSETS.fetch(candidateRequest);
        if (candidateResponse.status !== 404) return candidateResponse;
      }
    }

    // SPA fallback لباقي المسارات
    const indexRequest = new Request(new URL('/index.html', url.origin).toString(), {
      method: 'GET',
      headers: request.headers,
    });
    return env.ASSETS.fetch(indexRequest);
  },
};
