/**
 * قفل تمرير مركزي بعدّاد مرجعي.
 *
 * المشكلة التي يحلّها: كان كل من `Modal` و`ActionOverlay` و`AdminLayout` يكتب
 * `document.body.style.overflow = 'hidden'` ويحفظ القيمة القديمة ويرجّعها
 * بنفسه. عند تداخل قفلين (مودال مفتوح + شاشة رفع) كان الترتيب يفسد القيمة
 * النهائية، فيبقى `overflow: hidden` عالقاً على الجسم ويتوقف تمرير الموقع كله.
 *
 * الحل: القفل الفعلي يُطبّق مرة واحدة فقط عند أول مالك، ولا يُفكّ إلا عند خروج
 * آخر مالك. كل استدعاء يرجع دالة إفراج آمنة (idempotent) تصلح للاستخدام
 * مباشرة في cleanup الخاص بـ useEffect.
 */

interface LockSnapshot {
  scrollY: number;
  htmlOverflow: string;
  htmlOverscroll: string;
  htmlScrollBehavior: string;
  bodyOverflow: string;
  bodyOverscroll: string;
  bodyPosition: string;
  bodyTop: string;
  bodyLeft: string;
  bodyRight: string;
  bodyWidth: string;
  bodyPaddingRight: string;
}

const owners = new Set<symbol>();
let snapshot: LockSnapshot | null = null;

function canUseDOM(): boolean {
  return typeof window !== 'undefined' && typeof document !== 'undefined';
}

/** iOS لا يحترم `overflow: hidden` على الجسم دائماً، فنحتاج تثبيت الموضع. */
function needsFixedBody(): boolean {
  if (!canUseDOM()) return false;
  const ua = navigator.userAgent;
  if (/iP(hone|ad|od)/.test(ua)) return true;
  // iPadOS 13+ يقدّم نفسه كـ Macintosh.
  return navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
}

function applyLock(): void {
  const body = document.body;
  const html = document.documentElement;
  const scrollY = window.scrollY || window.pageYOffset || 0;
  // عرض شريط التمرير الذي سيختفي — نعوّضه حتى لا "تنط" الصفحة أفقياً.
  const scrollbarWidth = Math.max(0, window.innerWidth - html.clientWidth);

  snapshot = {
    scrollY,
    htmlOverflow: html.style.overflow,
    htmlOverscroll: html.style.overscrollBehavior,
    htmlScrollBehavior: html.style.scrollBehavior,
    bodyOverflow: body.style.overflow,
    bodyOverscroll: body.style.overscrollBehavior,
    bodyPosition: body.style.position,
    bodyTop: body.style.top,
    bodyLeft: body.style.left,
    bodyRight: body.style.right,
    bodyWidth: body.style.width,
    bodyPaddingRight: body.style.paddingRight,
  };

  html.style.overflow = 'hidden';
  html.style.overscrollBehavior = 'none';
  body.style.overflow = 'hidden';
  body.style.overscrollBehavior = 'none';

  if (scrollbarWidth > 0) {
    const current = Number.parseFloat(getComputedStyle(body).paddingRight) || 0;
    body.style.paddingRight = `${current + scrollbarWidth}px`;
  }

  if (needsFixedBody()) {
    body.style.position = 'fixed';
    body.style.top = `-${scrollY}px`;
    body.style.left = '0';
    body.style.right = '0';
    body.style.width = '100%';
  }

  body.setAttribute('data-scroll-lock', 'true');
}

function restoreLock(): void {
  const saved = snapshot;
  snapshot = null;
  if (!saved) return;

  const body = document.body;
  const html = document.documentElement;

  html.style.overflow = saved.htmlOverflow;
  html.style.overscrollBehavior = saved.htmlOverscroll;
  body.style.overflow = saved.bodyOverflow;
  body.style.overscrollBehavior = saved.bodyOverscroll;
  body.style.position = saved.bodyPosition;
  body.style.top = saved.bodyTop;
  body.style.left = saved.bodyLeft;
  body.style.right = saved.bodyRight;
  body.style.width = saved.bodyWidth;
  body.style.paddingRight = saved.bodyPaddingRight;
  body.removeAttribute('data-scroll-lock');

  // نمنع `scroll-behavior: smooth` من تحريك الصفحة عند استرجاع الموضع.
  html.style.scrollBehavior = 'auto';
  window.scrollTo(0, saved.scrollY);
  html.style.scrollBehavior = saved.htmlScrollBehavior;
}

/**
 * يقفل تمرير الصفحة ويُرجع دالة إفراج. استدعِ دالة الإفراج في cleanup.
 * الاستدعاءات المتداخلة آمنة: القفل يبقى فعّالاً حتى يخرج آخر مالك.
 */
export function lockScroll(): () => void {
  if (!canUseDOM()) return () => {};

  const token = Symbol('scroll-lock');
  if (owners.size === 0) applyLock();
  owners.add(token);

  let released = false;
  return () => {
    if (released) return;
    released = true;
    owners.delete(token);
    if (owners.size === 0) restoreLock();
  };
}

/** هل يوجد مالك واحد على الأقل يقفل التمرير الآن؟ */
export function isScrollLocked(): boolean {
  return owners.size > 0;
}

/**
 * شبكة أمان: تُفكّ كل الأقفال وتُرجَع أنماط الجسم لحالتها الأصلية.
 * تُستخدم فقط عند اكتشاف قفل "يتيم" (لا يوجد مودال/شاشة في الصفحة).
 */
export function forceResetScrollLock(): void {
  owners.clear();
  restoreLock();
}
