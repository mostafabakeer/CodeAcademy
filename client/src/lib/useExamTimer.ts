import { useEffect, useState, useRef, useCallback } from 'react';
import { getLocal, setLocal, removeLocal } from './storage';

const TIMER_PREFIX = 'exam_timer:';
const ATTEMPT_PREFIX = 'exam_attempt:';
const STORAGE_ROOT = 'codeacademy_';

interface DeadlineEntry {
  deadline: number;
}

interface AttemptEntry {
  startedAt: number;
}

function timerKey(examId: string, ownerId?: number | null): string {
  // مفتاح لكل مستخدم: وإلا استأنف الطالب التالي على نفس الجهاز عدّاد الطالب السابق.
  return `${TIMER_PREFIX}${ownerId ?? 'anon'}:${examId}`;
}

function attemptKey(examId: string, ownerId?: number | null): string {
  return `${ATTEMPT_PREFIX}${ownerId ?? 'anon'}:${examId}`;
}

function legacyTimerKey(examId: string): string {
  return TIMER_PREFIX + examId;
}

function rawTimerKey(examId: string, ownerId?: number | null): string {
  return STORAGE_ROOT + timerKey(examId, ownerId);
}

function readDeadline(examId: string, ownerId?: number | null): number | null {
  const parse = (raw: string | null): number | null => {
    if (!raw) return null;
    try {
      const entry = JSON.parse(raw) as DeadlineEntry;
      if (typeof entry?.deadline === 'number' && Number.isFinite(entry.deadline)) return entry.deadline;
    } catch {
      /* ignore */
    }
    return null;
  };

  const current = parse(getLocal(timerKey(examId, ownerId)));
  if (current !== null) return current;

  // المفتاح القديم (بلا مالك) قد يحمل وقت حساب آخر على جهاز مشترك،
  // فلا نتبنّاه أبداً — نحذفه مرة واحدة حتى لا يُسلَّم الامتحان فور الدخول.
  removeLocal(legacyTimerKey(examId));
  return null;
}

function writeDeadline(examId: string, ownerId: number | null | undefined, deadline: number): void {
  const entry: DeadlineEntry = { deadline };
  setLocal(timerKey(examId, ownerId), JSON.stringify(entry));
}

/** هل توجد محاولة امتحان مفتوحة لهذا المستخدم؟ (حتى لو لم يجب على أي سؤال) */
export function hasExamAttempt(examId: string, ownerId?: number | null): boolean {
  const raw = getLocal(attemptKey(examId, ownerId));
  if (!raw) return false;
  try {
    const entry = JSON.parse(raw) as AttemptEntry;
    return typeof entry?.startedAt === 'number' && Number.isFinite(entry.startedAt);
  } catch {
    return false;
  }
}

function writeAttemptMarker(examId: string, ownerId: number | null | undefined): void {
  const entry: AttemptEntry = { startedAt: Date.now() };
  setLocal(attemptKey(examId, ownerId), JSON.stringify(entry));
}

/**
 * يبدأ محاولة جديدة: يمسح أي مؤقّت/علامة قديمة، ثم يثبّت العلامة والموعد
 * معاً. كتابة الموعد هنا (لا انتظاراً لتأثير الهوك) تضمن أن إعادة التحميل
 * مباشرة بعد «ابدأ» لا تُعيد الوقت للرقم الأساسي.
 */
export function beginExamAttempt(
  examId: string,
  ownerId: number | null | undefined,
  durationMinutes?: number | null
): void {
  clearExamTimer(examId, ownerId);
  writeAttemptMarker(examId, ownerId);
  const minutes = Number(durationMinutes);
  if (Number.isFinite(minutes) && minutes > 0) {
    writeDeadline(examId, ownerId, Date.now() + minutes * 60_000);
  }
}

/** يتبنّى محاولة قديمة (مسودة موجودة بلا علامة) بلا المساس بوقتها المتبقي. */
export function adoptExamAttempt(examId: string, ownerId?: number | null): void {
  if (!hasExamAttempt(examId, ownerId)) writeAttemptMarker(examId, ownerId);
}

/** يُستدعى عند التسليم أو الإلغاء: ينهي المحاولة ويمسح مؤقّتها وعلامتها. */
export function clearExamTimer(examId: string, ownerId?: number | null): void {
  removeLocal(timerKey(examId, ownerId));
  removeLocal(legacyTimerKey(examId));
  removeLocal(attemptKey(examId, ownerId));
}

/** تنسيق ثابت حصري للعرض: `MM:SS` أو `H:MM:SS`. */
export function formatExamClock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

interface UseExamDeadlineOptions {
  examId: string | undefined;
  /** مدة الامتحان بالدقائق من بيانات الخادم؛ null/0/غير محدد = بلا عدّاد. */
  durationMinutes: number | null | undefined;
  /** هل المستخدم في طور أداء فعلي للامتحان الآن (لا مراجعة/نتيجة/شاشة ترحيب). */
  active: boolean;
  /** معرّف المستخدم لعزل المهلة بين الحسابات على نفس الجهاز. */
  ownerId?: number | null;
}

/**
 * يحسب/يحفظ/يزامن موعد نهاية الامتحان فقط — بلا أي مؤقّت React.
 *
 * المهلة محفوظة محليًا، فإعادة التحميل تستأنف من النقطة ذاتها بالضبط.
 * يستخدم setTimeout مع Page Visibility API لضمان العمل في التبويبات الخلفية.
 */
export function useExamDeadline({
  examId,
  durationMinutes,
  active,
  ownerId = null,
}: UseExamDeadlineOptions): { deadline: number | null } {
  const [deadline, setDeadline] = useState<number | null>(null);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // بدء العدّاد من جديد أو استئناؤه من مهلة محفوظة (مرة واحدة لكل امتحان).
  useEffect(() => {
    if (!examId || !durationMinutes || durationMinutes <= 0 || !active) {
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
        timeoutRef.current = null;
      }
      setDeadline(null);
      return;
    }
    // مهلة محفوظة انتهت أثناء غياب الطالب تُستأنف كما هي، فيُسلَّم الامتحان
    // تلقائياً فور العودة (المطلوب). أما المحاولة الجديدة فيُمسح مؤقّتها القديم
    // في ExamTake قبل تفعيل هذا الهوك، فلا يُسلَّم الامتحان فور أول دخول.
    const saved = readDeadline(examId, ownerId);
    const next = saved ?? Date.now() + durationMinutes * 60_000;
    if (!saved) writeDeadline(examId, ownerId, next);
    setDeadline(next);

    // نحسب الوقت المتبقي ونضبط setTimeout واحد فقط
    const remaining = next - Date.now();
    if (remaining > 0) {
      timeoutRef.current = setTimeout(() => {
        // الوقت انتهى — نعيد رسم الصفحة عبر تعيين deadline = 0
        setDeadline(0);
        timeoutRef.current = null;
      }, remaining);
    }

    return () => {
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
        timeoutRef.current = null;
      }
    };
  }, [examId, durationMinutes, active, ownerId]);

  // مزامنة دفاعية بين التبويبات لنفس المستخدم: إذا تغيّرت المهلة نتبنّاها.
  useEffect(() => {
    if (!examId) return;
    const key = rawTimerKey(examId, ownerId);
    const onStorage = (e: StorageEvent) => {
      if (!e.key || e.key !== key) return;
      setDeadline(readDeadline(examId, ownerId));
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [examId, ownerId]);

  return { deadline };
}

/**
 * هوك مخصص للعد التنازلي الموثوق الذي يعمل في التبويبات الخلفية
 * يستخدم setInterval + Page Visibility API + storage event لضمان التفعيل عند انتهاء الوقت
 */
export function useExamAutoSubmit(
  deadline: number | null,
  onExpire: () => void,
  enabled: boolean,
  isSubmitting?: boolean // حماية من الاستدعاء أثناء الإرسال اليدوي
): void {
  const onExpireRef = useRef(onExpire);
  const enabledRef = useRef(enabled);
  const submittedRef = useRef(false);
  const checkIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // تحديث المراجع عند التغير
  onExpireRef.current = onExpire;
  enabledRef.current = enabled;

  // دالة التحقق من انتهاء الوقت
  const checkExpired = useCallback(() => {
    // deadline === 0 تعني «انتهى الوقت» (يضبطها مؤقّت useExamDeadline)،
    // فلا نعتبرها «بلا مهلة» كما كان يحدث بـ !deadline.
    if (!enabledRef.current || deadline === null || submittedRef.current || isSubmitting) return false;

    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      submittedRef.current = true;
      onExpireRef.current();
      return true;
    }
    return false;
  }, [deadline, isSubmitting]);

  // التحقق الدوري (كل ثانية) - يعمل في التبويبات الخلفية في معظم المتصفحات الحديثة
  useEffect(() => {
    if (!enabled || deadline === null) {
      if (checkIntervalRef.current) {
        clearInterval(checkIntervalRef.current);
        checkIntervalRef.current = null;
      }
      submittedRef.current = false;
      return;
    }

    // فحص فوري
    checkExpired();

    // فحص دوري كل 1000ms
    checkIntervalRef.current = setInterval(() => {
      checkExpired();
    }, 1000);

    return () => {
      if (checkIntervalRef.current) {
        clearInterval(checkIntervalRef.current);
        checkIntervalRef.current = null;
      }
    };
  }, [enabled, deadline, checkExpired]);

  // Page Visibility API: نتحقق عند عودة التبويب للواجهة
  useEffect(() => {
    if (!enabled || deadline === null || submittedRef.current || isSubmitting) return;

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        checkExpired();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, [enabled, deadline, isSubmitting, checkExpired]);
}