/* =================== Content Synchronization ===================

مزامنة المحتوى الحيّة — **وحدة واحدة مشتركة** لكل التطبيق.

لماذا ليست Hook؟
كانت النسخة السابقة تُصدَّر كدالة تستخدم `useState/useRef/useEffect` ثم
تُنادى داخل `import().then(...)` من `useBootstrapData` — أي خارج دورة render
لمكوّن React. النتيجة كانت `Invalid hook call` ورفض Promise غير معالج،
فلم تبدأ المزامنة أبداً. كذلك كانت حلقة الاستطلاع لا تعيد جدولة نفسها لأن
`abortCtrl.current` لم يُسنَد في أي مكان.

الحل: مدير واحد على مستوى الوحدة (module-level):
- مؤقّت واحد فقط لكل التطبيق مهما كان عدد الصفحات/المكوّنات المشتركة.
- `AbortController` حقيقي يُلغى عند الإيقاف.
- يتوقف فعلياً عندما يكون التبويب مخفياً، ويستعلم فوراً عند العودة.
- `subscribeContentSync` تشترك في التغييرات، وتبدأ المزامنة تلقائياً.
*/

const DEFAULT_POLLING_INTERVAL = 20_000; // 20 ثانية

export type ContentSyncStrategy = 'polling' | 'realtime' | 'off';

export type ContentChangeListener = (entity: string) => void;

/**
 * يكتشف استراتيجية المزامنة بناءً على متغيرات البيئة.
 * يمكن استخدامه مباشرة في الاختبارات دون استدعاء hooks React.
 */
export function detectStrategy(): ContentSyncStrategy {
  if (typeof window !== 'undefined') {
    const viteEnv = (window as any).VITE_CONTENT_SYNC;
    if (viteEnv === 'off') return 'off';
    if (viteEnv === 'realtime') return 'realtime';
  }
  if (typeof window !== 'undefined' && (window as any).VITE_SUPABASE_ANON_KEY) {
    return 'realtime';
  }
  return 'polling';
}

/* ---------------- الحالة المشتركة ---------------- */

const listeners = new Set<ContentChangeListener>();
let started = false;
let pollTimer: ReturnType<typeof setTimeout> | null = null;
let inFlight: AbortController | null = null;
let lastVersion: number | null = null;
let visibilityBound = false;
let intervalMs = DEFAULT_POLLING_INTERVAL;
let channel: BroadcastChannel | null = null;

/** قناة دائمة لاستقبال إشارات التبويبات الأخرى (بدل انتظار دورة الاستطلاع). */
function openChannel(): void {
  if (typeof window === 'undefined' || !window.BroadcastChannel || channel) return;
  try {
    channel = new BroadcastChannel('dr-content-sync');
    channel.onmessage = (event: MessageEvent) => {
      const entity = typeof event.data?.entity === 'string' && event.data.entity ? event.data.entity : 'content';
      notify(entity);
    };
  } catch {
    channel = null;
  }
}

function closeChannel(): void {
  try {
    channel?.close();
  } catch {
    /* ignore */
  }
  channel = null;
}

function notify(entity: string): void {
  listeners.forEach((listener) => {
    try {
      listener(entity);
    } catch {
      /* مستمع واحد لا يجوز أن يوقف الباقين */
    }
  });
}

/** يبث تغيير محتوى محلياً (تفاؤلي) ويُبلّغ التبويبات الأخرى عبر BroadcastChannel. */
export function signalContentChange(entity: string): void {
  try {
    if (typeof window !== 'undefined' && window.BroadcastChannel) {
      const bc = new BroadcastChannel('dr-content-sync');
      bc.postMessage({ entity });
      bc.close();
    }
  } catch {
    /* ignore */
  }
  // التبويب الحالي لا يستلم رسالة BroadcastChannel التي أرسلها بنفسه.
  notify(entity);
}

/** استعلام واحد عن نسخة المحتوى. */
async function pollOnce(): Promise<void> {
  if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
  if (inFlight) return;

  const controller = new AbortController();
  inFlight = controller;
  try {
    // استيراد ديناميكي لتجنّب الاعتماد الدائري مع api/client.
    const { api } = await import('../api/client');
    const res = await api<{ version?: number; entity?: string }>('/api/content-version', {
      signal: controller.signal,
    });
    const version = Number(res?.version);
    if (!Number.isFinite(version)) return;

    if (lastVersion !== null && version !== lastVersion) {
      notify(typeof res?.entity === 'string' && res.entity ? res.entity : 'content');
    }
    lastVersion = version;
  } catch {
    // فشل الشبكة/الإلغاء: نُبقي آخر نسخة معروفة ونحاول في الدورة القادمة.
  } finally {
    if (inFlight === controller) inFlight = null;
  }
}

function clearTimer(): void {
  if (pollTimer !== null) {
    clearTimeout(pollTimer);
    pollTimer = null;
  }
}

async function loop(): Promise<void> {
  if (!started) return;
  await pollOnce();
  if (!started) return;
  // مخفي الآن؟ لا نجدول مؤقّتاً — onVisibilityChange يعيد التشغيل عند العودة.
  if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
  clearTimer();
  pollTimer = setTimeout(() => {
    pollTimer = null;
    void loop();
  }, intervalMs);
}

function onVisibilityChange(): void {
  if (!started) return;
  if (document.visibilityState === 'visible') {
    // العودة للتبويب: استعلم فوراً بدل انتظار بقية الدورة.
    clearTimer();
    void loop();
  } else {
    // مخفي: أوقف المؤقّت حتى لا نستهلك بطارية/شبكة بلا داعٍ.
    clearTimer();
  }
}

function bindVisibility(): void {
  if (visibilityBound || typeof document === 'undefined') return;
  document.addEventListener('visibilitychange', onVisibilityChange);
  visibilityBound = true;
}

function unbindVisibility(): void {
  if (!visibilityBound || typeof document === 'undefined') return;
  document.removeEventListener('visibilitychange', onVisibilityChange);
  visibilityBound = false;
}

/** يبدأ المزامنة مرة واحدة فقط. الاستدعاء المتكرر آمن ولا يضيف مؤقّتات. */
export function startContentSync(options: { intervalMs?: number } = {}): void {
  if (typeof window === 'undefined') return;
  if (options.intervalMs && options.intervalMs >= 5_000) intervalMs = options.intervalMs;
  if (started) return;
  if (detectStrategy() === 'off') return;

  started = true;
  // لا نصفّر lastVersion: لو تغيّر المحتوى أثناء توقّف المزامنة (تنقّل/خروج)
  // نكتشفه في أول استعلام بعد العودة بدل تفويته.
  openChannel();
  bindVisibility();
  void loop();
}

/** يوقف المزامنة ويلغي أي طلب جارٍ. */
export function stopContentSync(): void {
  started = false;
  clearTimer();
  inFlight?.abort();
  inFlight = null;
  closeChannel();
  unbindVisibility();
}

/**
 * يشترك في تغييرات المحتوى ويبدأ المزامنة تلقائياً.
 * يعيد دالة إلغاء الاشتراك (آمنة للاستدعاء أكثر من مرة).
 */
export function subscribeContentSync(listener: ContentChangeListener): () => void {
  listeners.add(listener);
  startContentSync();
  return () => {
    listeners.delete(listener);
    // لا مستمعين (تسجيل خروج/إغلاق آخر صفحة) ⇒ أوقف الاستطلاع بدل إرسال طلبات بلا فائدة.
    if (listeners.size === 0) stopContentSync();
  };
}

/** استعلام فوري (مثلاً بعد نجاح عملية أدمن). */
export function refreshContentSync(): void {
  if (!started) {
    // لا مستمعين ⇒ لا داعي لبدء استطلاع لا يستهلكه أحد.
    if (listeners.size > 0) startContentSync();
    return;
  }
  clearTimer();
  void loop();
}
