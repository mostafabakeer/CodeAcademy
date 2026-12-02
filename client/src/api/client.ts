import { SUPABASE_URL } from '../config';
import { readStoredToken, writeStoredToken, clearStoredToken } from '../lib/sessionToken';
import { clearSessionSnapshot, getSessionSnapshot } from '../lib/localStore';
import { clearBootstrapCache } from '../lib/content';
import { refreshContentSync, signalContentChange } from '../lib/contentSync';

const AUTH_FAIL_KEY = 'dr_code_lastAuthFail';

/** حدث داخلي: الخادم أبطل الجلسة لأن نفس الحساب دخل من جهاز آخر. */
export const SESSION_REVOKED_EVENT = 'dr:session-revoked';

/**
 * الخادم يبطل جلسات الأدمن القديمة عند الدخول من جهاز جديد. نسجّل السبب
 * لتعرض صفحة الدخول رسالة واضحة، ونطلق حدثاً حتى يخرج الجهاز القديم فوراً.
 */
function markSessionRevoked(): void {
  try {
    localStorage.setItem(
      AUTH_FAIL_KEY,
      JSON.stringify({ at: Date.now(), status: 401, reason: 'revoked' } satisfies AuthFailRecord),
    );
  } catch {
    /* ignore */
  }
  clearSessionSnapshot();
  try {
    window.dispatchEvent(new CustomEvent(SESSION_REVOKED_EVENT));
  } catch {
    /* ignore */
  }
}

/* =================== تشخيص الجلسات =================== */

interface TokenPayload {
  iat?: number;
  exp?: number;
}

export interface AuthFailRecord {
  at: number;
  status: number;
  reason: string;
}

/** فك جزء payload من JWT بدون مكتبات (قراءة iat/exp فقط للتشخيص). */
function decodeJwtPayload<T = TokenPayload>(token: string): T | null {
  try {
    const part = token.split('.')[1];
    if (!part) return null;
    const b64 = part.replace(/-/g, '+').replace(/_/g, '/');
    const bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes)) as T;
  } catch {
    return null;
  }
}

/** يسجّل سبب فشل المصادقة الحقيقي لقراءته لاحقاً في صفحة الدخول (بدل التخمين). */
export function recordAuthFailure(status: number, token: string | null): void {
  let reason = 'unknown';
  if (status === 401 && token) {
    const payload = decodeJwtPayload(token);
    if (payload?.exp && payload.exp * 1000 < Date.now()) reason = 'expired';
    else if (payload) reason = 'invalid';
    else reason = 'malformed';
  } else if (status === 401) {
    reason = 'no-token';
  } else if (status === 403) {
    reason = 'blocked';
  } else if (status === 404) {
    reason = 'missing-user';
  } else if (status === 0) {
    reason = 'network';
  } else if (status >= 500) {
    reason = 'server';
  }
  try {
    localStorage.setItem(AUTH_FAIL_KEY, JSON.stringify({ at: Date.now(), status, reason }));
  } catch {
    /* ignore */
  }
}

/** التشخيص صالح لـ 10 دقائق فقط — لا تعرض رسالة قديمة على صفحة الدخول لاحقًا. */
const AUTH_FAIL_TTL = 10 * 60_000;

export function getLastAuthFail(): AuthFailRecord | null {
  try {
    const raw = localStorage.getItem(AUTH_FAIL_KEY);
    if (!raw) return null;
    const rec = JSON.parse(raw) as AuthFailRecord;
    if (!rec || typeof rec.at !== 'number' || Date.now() - rec.at > AUTH_FAIL_TTL) return null;
    return rec;
  } catch {
    return null;
  }
}

export function clearAuthFail(): void {
  try {
    localStorage.removeItem(AUTH_FAIL_KEY);
  } catch {
    /* ignore */
  }
}

export class ApiError extends Error {
  status: number;
  code?: string;
  detail?: string;
  response?: unknown;

  constructor(message: string, status: number, options?: { code?: string; detail?: string; response?: unknown }) {
    super(message);
    this.status = status;
    this.code = options?.code;
    this.detail = options?.detail;
    this.response = options?.response;
  }
}

export interface ApiOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  headers?: Record<string, string>;
  signal?: AbortSignal;
}

type InvokeBody = File | Blob | ArrayBuffer | FormData | ReadableStream<Uint8Array> | Record<string, any> | string;

function normalizeBody(body: unknown): InvokeBody {
  if (typeof body === 'string') {
    const t = body.trim();
    if ((t.startsWith('{') && t.endsWith('}')) || (t.startsWith('[') && t.endsWith(']'))) {
      try {
        return JSON.parse(t);
      } catch {
        /* keep raw string */
      }
    }
  }
  return body as InvokeBody;
}

function errorMessage(res: Response): Promise<string> {
  return res
    .json()
    .then((parsed) => apiErrorMessage(parsed, res.status))
    .catch(() => (res.status >= 500 ? 'تعذر الاتصال بالخادم، حاول مجدداً' : `Request failed (${res.status})`));
}

/** يبني رسالة خطأ من جسم الاستجابة بعد تحليله (أو من status لو تعذّر التحليل). */
function apiErrorMessage(parsed: unknown, status: number): string {
  const body = parsed as { error?: string; detail?: string } | null;
  if (body?.detail) return `${body.error}: ${body.detail}`;
  if (body?.error) return body.error;
  return status >= 500 ? 'تعذر الاتصال بالخادم، حاول مجدداً' : `Request failed (${status})`;
}

/** مهلة موحدة للطلبات — تمنع سبينرًا أبديًا عند انقطاع صامت. */
const REQUEST_TIMEOUT_MS = 15_000;

/**
 * يدمج إشارة المهلة مع إشارة المستدعي (الإلغاء) بدل استبدالها.
 * كان `signal` القادم من `useBootstrapData` يُهمل بالكامل، فيبقى الطلب معلّقاً
 * حتى المهلة ويُحوَّل إلى "خطأ شبكة" بدل الإلغاء.
 */
function linkSignals(timeoutSignal: AbortSignal, callerSignal?: AbortSignal): AbortSignal {
  if (!callerSignal) return timeoutSignal;
  if (callerSignal.aborted) return AbortSignal.abort(callerSignal.reason);
  // AbortSignal.any مدعوم في المتصفحات الحديثة؛ نربط يدوياً كبديل آمن.
  if (typeof AbortSignal.any === 'function') return AbortSignal.any([timeoutSignal, callerSignal]);
  const merged = new AbortController();
  const abort = (source: AbortSignal) => () => merged.abort(source.reason);
  timeoutSignal.addEventListener('abort', abort(timeoutSignal), { once: true });
  callerSignal.addEventListener('abort', abort(callerSignal), { once: true });
  return merged.signal;
}

function fetchWithTimeout(
  url: string,
  init: RequestInit,
  callerSignal?: AbortSignal,
): { promise: Promise<Response>; didTimeout: () => boolean } {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, REQUEST_TIMEOUT_MS);
  const promise = fetch(url, { ...init, signal: linkSignals(controller.signal, callerSignal) }).finally(() =>
    clearTimeout(timer),
  );
  return { promise, didTimeout: () => timedOut };
}

/**
 * عناوين الـ API بالترتيب المفضّل.
 *
 * في الإنتاج نستدعي `/api` على نفس الأصل (Worker يمرّره إلى Supabase)، وهذا
 * ضروري وليس تحسيناً: الكوكي HttpOnly للـ supabase.co كان يُحظر على الموبايل
 * لأنه كوكي طرف ثالث ⇒ 401 unauthorized. نفس الأصل يجعله first-party.
 * نُبقي العنوان المباشر كبديل لو كان الموقع مُقدَّماً من سيرفر لا يمرّر /api.
 * في التطوير المحلي لا يوجد بروكسي، فنستخدم Supabase مباشرة.
 */
function apiTargets(): string[] {
  const supabase = `${SUPABASE_URL}/functions/v1/api`;
  // Use ONLY proxy in dev to avoid CORS issues
  // In production, try /api first (same origin), then fallback to direct Supabase
  return import.meta.env.DEV ? ['/api'] : ['/api', supabase];
}

/**
 * مسارات المصادقة التي لا نعيد المحاولة عليها عند 401 (لأنها ذاتية المصادقة).
 * - /auth/me: قراءة الجلسة
 * - /auth/login, /auth/register, /auth/logout: عمليات مصادقة
 * - /auth/refresh: تحديث الجلسة (لو موجود)
 */
const AUTH_PATHS_NO_RETRY = new Set([
  '/auth/me',
  '/auth/login',
  '/auth/register',
  '/auth/logout',
  '/auth/refresh',
  '/auth/forgot-password',
  '/auth/reset-password',
]);

/** هل المسار مسار مصادقة ذاتي لا يستدعي إعادة المحاولة عند 401؟ */
function isAuthPathNoRetry(route: string): boolean {
  return AUTH_PATHS_NO_RETRY.has(route);
}

/** مسارات تُصدر توكناً جديداً في جسم الاستجابة — يُحفظ فوراً كنسخة احتياطية. */
const TOKEN_ISSUING_PATHS = new Set(['/auth/login', '/auth/register', '/auth/me', '/auth/refresh']);

/** يضيف نسخة التوكن الاحتياطية (localStorage) إن وُجدت — الكوكي يبقى الأساس. */
function authHeaders(base: Record<string, string>): Record<string, string> {
  const token = readStoredToken();
  return token ? { ...base, Authorization: `Bearer ${token}` } : { ...base };
}

/**
 * تجديد الجلسة عبر `/auth/me`:
 * - الكوكي موجود ⇒ الخادم يجدّده ويعيد إصداره.
 * - الكوكي ضاع (Safari/ITP، مسح بيانات الموقع) ⇒ التوكن الاحتياطي ينجح ويُعاد الكوكي.
 * نستخدم fetch خاماً (لا `api`) لتجنّب أي حلقة أو تكرار.
 */
let refreshInFlight: Promise<boolean> | null = null;

async function refreshSession(base: string): Promise<boolean> {
  // single-flight: عدة طلبات تفشل بـ401 في نفس اللحظة كانت كلها تنادي
  // /auth/me (3 طلبات لكل صفحة بعد انتهاء الجلسة). نشارك نفس الوعد.
  if (refreshInFlight) return refreshInFlight;

  refreshInFlight = (async () => {
    try {
      const res = await fetch(`${base}/auth/me`, {
        method: 'GET',
        headers: authHeaders({ 'x-path': '/auth/me' }),
        credentials: 'include',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (!res.ok) {
        res.body?.cancel().catch(() => {});
        return false;
      }
      const data = (await res.json().catch(() => null)) as { token?: unknown } | null;
      writeStoredToken(data?.token);
      return true;
    } catch {
      return false;
    }
  })().finally(() => {
    refreshInFlight = null;
  });

  return refreshInFlight;
}

export async function api<T = any>(path: string, options: ApiOptions = {}): Promise<T> {
  const { method = 'GET', body, headers, signal } = options;
  const route = path.startsWith('/api') ? path.slice(4) || '/' : path || '/';

  const requestHeaders: Record<string, string> = { 'x-path': route, ...headers };
  // الكوكي HttpOnly يُرسل تلقائياً مع credentials: 'include'، ونضيف نسخة
  // التوكن الاحتياطية (لو وُجدت) كـ Bearer حتى لا يطرد المستخدم لو ضاع الكوكي.

  let payload: BodyInit | undefined;
  if (body !== undefined) {
    const normalized = normalizeBody(body);
    if (typeof normalized === 'string') {
      payload = normalized;
    } else if (normalized instanceof Blob || normalized instanceof FormData || normalized instanceof ArrayBuffer) {
      payload = normalized;
    } else {
      requestHeaders['Content-Type'] = 'application/json';
      payload = JSON.stringify(normalized);
    }
  }

  const targets = apiTargets();
  let lastFailure: ApiError | null = null;

  // للطلبات المحمية (غير مسارات المصادقة)، نحاول مرة واحدة عند 401 لتحديث الكوكي
  const shouldRetryOn401 = !isAuthPathNoRetry(route);
  // لا نعيد إرسال طلب قد يكون نُفّذ فعلاً على الخادم (POST/PUT/DELETE) إلى وجهة
  // ثانية. الشبكة قد تنقطع بعد وصول الطلب، وإعادة إرساله تُنشئ عنصراً مكرراً أو
  // تُسلّم الامتحان مرتين. القراءات فقط (GET/HEAD) آمنة للتكرار.
  const safeToRetryAcrossTargets = method === 'GET';

  for (const base of targets) {
    let res: Response;
    const { promise, didTimeout } = fetchWithTimeout(
      `${base}${route}`,
      {
        method,
        headers: authHeaders(requestHeaders),
        credentials: 'include', // مهم: يرسل الكوكي HttpOnly تلقائياً
        body: payload,
      },
      signal,
    );
    try {
      res = await promise;
    } catch (err) {
      // إلغاء من المستدعي (Unmount/تغيير مستخدم) — نمرّره كما هو ليُتجاهل في الكاش.
      if (signal?.aborted) throw err;
      if (err instanceof DOMException && err.name === 'AbortError') throw err;
      const message = didTimeout()
        ? 'انتهت مهلة الاتصال بالخادم، حاول مجدداً'
        : 'تعذّر الاتصال بالخادم، تحقق من اتصالك بالإنترنت ثم حاول مجدداً';
      // الوجهة التالية قد تعمل (مثلاً البروكسي معطل فنرجع لـ Supabase مباشرة)
      lastFailure = new ApiError(message, 0);
      // غير آمن: الطلب ربما وصل ونُفّذ قبل انقطاع الشبكة ⇒ لا تكرار.
      if (!safeToRetryAcrossTargets) throw lastFailure;
      continue;
    }

    if (res.status === 404) {
      // 404有两种含义，必须区分，否则会产生误导性报错和重复执行风险：
      //  a) الصفحة ردّت HTML ⇒ هذه الوجهة ليست الـ API إطلاقاً (سيرفر ثابت بلا
      //     بروكسي، أو SPA fallback) ⇒ نجرّب الوجهة التالية.
      //  b) ردّ الـ API نفسه 404 ⇒ المسار غير موجود على الخادم (غالباً لأن
      //     التحديثات لم تُنشر). حينها لا نعيد المحاولة: على غير GET قد يعني
      //     ذلك تنفيذ العملية مرتين.
      const contentType = res.headers.get('content-type') || '';
      const isHtmlFallback = contentType.includes('text/html');
      res.body?.cancel().catch(() => {});

      if (isHtmlFallback) {
        lastFailure = new ApiError('الخادم لا يوفّر واجهة الـ API على هذا النطاق', 0, { code: 'no_api' });
        continue;
      }
      throw new ApiError(
        `المسار غير موجود على الخادم (404): ${method} ${route} — تأكد من نشر آخر تحديثات الـ API`,
        404,
        { code: 'not_found' }
      );
    }

    if (res.status === 204) return undefined as T;

    // 401 على مسار محمي: نحاول تجديد الجلسة مرة واحدة (كوكي أو Bearer احتياطي).
    if (res.status === 401) {
      // نقرأ الجسم قبل إلغائه: الخادم يميّز «جلسة أُبطلت من جهاز آخر»
      // (code: session_revoked) عن انتهاء الصلاحية العادي.
      const unauthorized = (await res.json().catch(() => null)) as
        | { code?: string; error?: string; detail?: string }
        | null;

      if (unauthorized?.code === 'session_revoked') {
        // لا نعيد المحاولة: تجديد الجلسة هنا يمنح الجهاز القديم توكناً جديداً
        // ويلغي فكرة «الأدمن على جهاز واحد».
        clearStoredToken();
        markSessionRevoked();
        throw new ApiError(
          unauthorized.error || 'تم تسجيل الدخول من جهاز آخر',
          401,
          { code: 'session_revoked', detail: unauthorized.detail, response: unauthorized }
        );
      }

      if (!shouldRetryOn401) {
        // مسار مصادقة ذاتي. 401 من /auth/me ⇒ النسخة المحلية لم تعد صالحة.
        if (route === '/auth/me') clearStoredToken();
        throw new ApiError(
          'انتهت صلاحية الجلسة، يرجى تسجيل الدخول مجدداً',
          401,
          { code: 'unauthorized', detail: unauthorized?.detail, response: unauthorized }
        );
      }

      if (!(await refreshSession(base))) {
        // الخادم رفض الكوكي والتوكن الاحتياطي معاً ⇒ لا فائدة من إرسالهما مجدداً.
        clearStoredToken();
        throw new ApiError(
          'انتهت صلاحية الجلسة، يرجى تسجيل الدخول مجدداً',
          401,
          { code: 'refresh_failed' }
        );
      }

      // أعد المحاولة مرة واحدة فقط بعد التجديد.
      const { promise: retryPromise } = fetchWithTimeout(
        `${base}${route}`,
        { method, headers: authHeaders(requestHeaders), credentials: 'include', body: payload },
        signal,
      );
      let retryRes: Response;
      try {
        retryRes = await retryPromise;
      } catch (err) {
        if (signal?.aborted) throw err;
        if (err instanceof DOMException && err.name === 'AbortError') throw err;
        throw new ApiError('فشل تحديث الجلسة، يرجى تسجيل الدخول مجدداً', 401, { code: 'retry_failed' });
      }
      if (retryRes.status === 204) return undefined as T;
      const retryParsed = await retryRes.json().catch(() => ({}));
      if (!retryRes.ok) {
        if (retryRes.status === 401) clearStoredToken();
        const body = retryParsed as { error?: string; detail?: string; code?: string } | null;
        throw new ApiError(
          apiErrorMessage(retryParsed, retryRes.status),
          retryRes.status,
          { code: body?.code, detail: body?.detail, response: body }
        );
      }
      if (TOKEN_ISSUING_PATHS.has(route)) {
        writeStoredToken((retryParsed as { token?: unknown } | null)?.token);
      }
      if (route === '/auth/logout') clearStoredToken();
      return retryParsed as T;
    }

    let parsed: unknown;
    try {
      parsed = await res.json();
    } catch {
      // 200 بغير JSON = صفحة SPA بدلاً من استجابة API ⇒ الوجهة غير صالحة
      res.body?.cancel().catch(() => {});
      lastFailure = new ApiError('الخادم أعاد استجابة غير صالحة', 502, { code: 'invalid_response' });
      // لا نعيد إرسال طلب تعديل قد يكون نُفّذ إلى وجهة أخرى.
      if (!safeToRetryAcrossTargets) throw lastFailure;
      continue;
    }

    if (!res.ok) {
      const body = parsed as { error?: string; detail?: string; code?: string } | null;
      throw new ApiError(
        apiErrorMessage(parsed, res.status),
        res.status,
        { code: body?.code, detail: body?.detail, response: body }
      );
    }
    // احفظ أي توكن جديد يصدره الخادم (login/register/me) كنسخة احتياطية.
    if (TOKEN_ISSUING_PATHS.has(route)) {
      writeStoredToken((parsed as { token?: unknown } | null)?.token);
    }
    if (route === '/auth/logout') clearStoredToken();
    // Invalidate bootstrap cache after admin mutations that change content.
    // `route` هنا بلا بادئة `/api` (تُزال في بداية الدالة)، لذا يجب أن تطابق
    // المسارات الفعلية للـ API (مثل: /exams, /lessons, /admin/users...).
    const adminMutationPaths = [
      '/exams', '/lessons', '/notes', '/courses', '/questions',
      '/admin/users', '/admin/top-students', '/admin/config',
    ];
    const isAdminMutation = adminMutationPaths.some(p => route.startsWith(p)) &&
      ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method);
    if (isAdminMutation) {
      const uid = getSessionSnapshot()?.user?.id ?? getCurrentUserId();
      clearBootstrapCache(uid || null);
      // إبلاغ الواجهة فوراً (والتبويبات الأخرى عبر BroadcastChannel) بدل انتظار
      // دورة الاستطلاع القادمة. هذا هو ما كان يجعل المحتوى المضاف لا يظهر.
      const entity = route.startsWith('/admin/top-students')
        ? 'top_students'
        : route.replace(/^\/+/, '').split('/')[0] || 'content';
      signalContentChange(entity);
      refreshContentSync();
    }
    return parsed as T;
  }

  throw lastFailure ?? new ApiError('تعذّر الاتصال بالخادم، حاول مجدداً', 0);
}

/**
 * إرسال «أفضل جهد» لا يُلغى عند إغلاق الصفحة (pagehide) — يستخدم keepalive.
 *
 * لا نستخدم `api()` هنا: مهلة 15 ثانية و`AbortSignal` قد يُلغي الطلب أثناء
 * إغلاق التبويب. نجرب الوجهة الأولى فقط حتى لا نكرر الكتابة على الخادم؛
 * والطابور المحلي في progressSync يعوّض أي فشل في المرة التالية.
 */
export function apiKeepalive(path: string, body: unknown): void {
  const route = path.startsWith('/api') ? path.slice(4) || '/' : path || '/';
  const headers = authHeaders({ 'x-path': route, 'Content-Type': 'application/json' });
  let payload: string;
  try {
    payload = JSON.stringify(body);
  } catch {
    return;
  }
  const base = apiTargets()[0];
  try {
    void fetch(`${base}${route}`, {
      method: 'POST',
      headers,
      credentials: 'include',
      body: payload,
      keepalive: true,
    }).catch(() => {});
  } catch {
    /* أفضل جهد — لا نرمي داخل pagehide */
  }
}

// Helper to get current user ID from the stored session token
function getCurrentUserId(): number {
  // التوكن محفوظ ككائن JSON `{ v, token, exp }` وليس JWT خاماً — الكود
  // القديم كان يفكّه كـJWT فيفشل دائماً ويرجع 0.
  const token = readStoredToken();
  if (!token) return 0;
  try {
    const part = token.split('.')[1];
    if (!part) return 0;
    const payload = JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/'))) as {
      id?: unknown;
      sub?: unknown;
    };
    const id = Number(payload?.id ?? payload?.sub);
    return Number.isFinite(id) && id > 0 ? id : 0;
  } catch {
    return 0;
  }
}

// end of api client helpers

