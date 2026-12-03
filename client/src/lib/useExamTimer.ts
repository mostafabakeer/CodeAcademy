import { useEffect, useState, useRef, useCallback } from 'react';
import { getLocal, setLocal, removeLocal } from './storage';

const TIMER_PREFIX = 'exam_timer:';
const STORAGE_ROOT = 'codeacademy_';

interface DeadlineEntry {
  deadline: number;
}

function timerKey(examId: string, ownerId?: number | null): string {
  // مفتاح لكل مستخدم: وإلا استأنف الطالب التالي على نفس الجهاز عدّاد الطالب السابق.
  return `${TIMER_PREFIX}${ownerId ?? 'anon'}:${examId}`;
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

  // ترحيل المفتاح القديم (بلا مالك) مرة واحدة حتى لا يفقد الطالب وقته المتبقي.
  const legacy = parse(getLocal(legacyTimerKey(examId)));
  if (legacy !== null) {
    writeDeadline(examId, ownerId, legacy);
    removeLocal(legacyTimerKey(examId));
  }
  return legacy;
}

function writeDeadline(examId: string, ownerId: number | null | undefined, deadline: number): void {
  const entry: DeadlineEntry = { deadline };
  setLocal(timerKey(examId, ownerId), JSON.stringify(entry));
}

/** يُستدعى عند التسليم الناجح أو بدء محاولة جديدة لمسح أي مهلة قديمة. */
export function clearExamTimer(examId: string, ownerId?: number | null): void {
  removeLocal(timerKey(examId, ownerId));
  removeLocal(legacyTimerKey(examId));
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
}: UseExamDeadlineOptions): { deadline: number | null; expiredOnLoad: boolean } {
  const [deadline, setDeadline] = useState<number | null>(null);
  const [expiredOnLoad, setExpiredOnLoad] = useState(false);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // بدء العدّاد من جديد أو استئناؤه من مهلة محفوظة (مرة واحدة لكل امتحان).
  useEffect(() => {
    if (!examId || !durationMinutes || durationMinutes <= 0 || !active) {
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
        timeoutRef.current = null;
      }
      setDeadline(null);
      setExpiredOnLoad(false);
      return;
    }
    const saved = readDeadline(examId, ownerId);
    // مهلة محفوظة من محاولة سابقة انتهت أثناء غياب الطالب: لا نسلّم فوراً
    // بمجرد فتح الصفحة — نُظهر شاشة واضحة تشرح انتهاء الوقت وتتيح التسليم.
    if (saved !== null && saved <= Date.now()) {
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
        timeoutRef.current = null;
      }
      setDeadline(saved);
      setExpiredOnLoad(true);
      return;
    }
    const next = saved ?? Date.now() + durationMinutes * 60_000;
    if (!saved) writeDeadline(examId, ownerId, next);
    setDeadline(next);
    setExpiredOnLoad(false);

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

  return { deadline, expiredOnLoad };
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