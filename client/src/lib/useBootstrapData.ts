import { useCallback, useEffect, useRef, useState } from 'react';
import {
  bootstrapAgeMs,
  getBootstrapSync,
  invalidateTopStudentCaches,
  loadBootstrap,
  MEMORY_CACHE_TTL,
  type BootstrapData,
} from './content';
import { subscribeContentSync } from './contentSync';
import { useToastStore } from '../store/toastStore';

/** بعد هذه المدة نعتبر المحتوى قديماً بما يكفي للتحديث في الخلفية. */
const REFRESH_AFTER_MS = MEMORY_CACHE_TTL;

export interface BootstrapState {
  data: BootstrapData | null;
  reloading: boolean;
  error: string | null;
  retry: () => void;
  isSyncing: boolean;
  lastSyncAt: number | null;
}

/**
 * محتوى المستخدم مع استمرارية كاملة بعد إعادة التحميل:
 * - القيمة الابتدائية تأتي فورًا من آخر نسخة محفوظة (localStorage) حتى لو انتهت صلاحيتها.
 * - ثم يُحدَّث من الشبكة في الخلفية دون إفراغ الصفحة.
 * - فشل التحديث لا يمسح البيانات — يُعاد الخطأ فقط ليُعرض بتنبيه مع إعادة محاولة.
 * - التحديث الحيّ يأتي من مدير مزامنة واحد على مستوى التطبيق (contentSync)،
 *   فلا يفتح كل مكوّن حلقة استطلاع خاصة به.
 */
export function useBootstrapData(userId: number | null | undefined): BootstrapState {
  const [data, setData] = useState<BootstrapData | null>(() => (userId != null ? getBootstrapSync(userId) : null));
  const [reloading, setReloading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const [lastSyncAt, setLastSyncAt] = useState<number | null>(null);
  const idRef = useRef<number | null | undefined>(userId);
  const abortRef = useRef<AbortController | null>(null);
  const syncAbortRef = useRef<AbortController | null>(null);
  const toast = useToastStore((s) => s.push);

  const run = useCallback(
    (force: boolean) => {
      if (userId == null) return;

      // إلغاء الطلب السابق إذا كان قيد التنفيذ
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setReloading(true);
      loadBootstrap(userId, force, controller.signal)
        .then((b) => {
          if (idRef.current !== userId || controller.signal.aborted) return;
          setData(b);
          setError(null);
          if (!force) setIsSyncing(false);
        })
        .catch((err) => {
          if (controller.signal.aborted || err?.name === 'AbortError') return;
          if (idRef.current !== userId) return;
          setError(err instanceof Error ? err.message : 'تعذّر تحديث المحتوى');
          if (!force) setIsSyncing(false);
        })
        .finally(() => {
          if (idRef.current === userId) setReloading(false);
        });
    },
    [userId]
  );

  /** تغيّر محتوى على الخادم: أبطِل كاش الأوائل وجلّب bootstrap محدّثاً. */
  const handleContentChange = useCallback(
    (entity: string) => {
      if (userId == null) return;

      // كاش الأوائل/لوحات الصدارة منفصل عن bootstrap ويجب إبطاله صراحةً،
      // وإلا بقيت صفحة «الأوائل» تعرض نسخة قديمة حتى انتهاء الـ TTL.
      invalidateTopStudentCaches();

      // «الأوائل» لم تعد جزءاً من bootstrap — لا داعي لإعادة تنزيله بسببها.
      if (entity === 'top_students') {
        setLastSyncAt(Date.now());
        return;
      }

      syncAbortRef.current?.abort();
      const controller = new AbortController();
      syncAbortRef.current = controller;

      setIsSyncing(true);
      loadBootstrap(userId, true, controller.signal)
      .then((b) => {
        if (idRef.current !== userId || controller.signal.aborted) return;
        setData(b);
        setError(null);
        setLastSyncAt(Date.now());
        setIsSyncing(false);

        // إظهار Toast صغير (اختياري - كل 30 ثانية كحد أقصى)
        const now = Date.now();
        const lastToast = (window as any).__lastContentSyncToast || 0;
        if (now - lastToast > 30_000) {
          (window as any).__lastContentSyncToast = now;
          toast('info', 'تم تحديث المحتوى');
        }
      })
      .catch(() => {
        if (idRef.current === userId && !controller.signal.aborted) setIsSyncing(false);
      })
      .finally(() => {
        if (syncAbortRef.current === controller) syncAbortRef.current = null;
      });
  }, [userId, toast]);

  useEffect(() => {
    idRef.current = userId;
    if (userId == null) {
      const timer = window.setTimeout(() => {
        setData(null);
        setReloading(false);
        setError(null);
        setIsSyncing(false);
        setLastSyncAt(null);
      }, 0);
      return () => window.clearTimeout(timer);
    }

    let timer: number | undefined;
    const sync = getBootstrapSync(userId);
    // نعرض نسخة هذا المستخدم فقط — ولو لم توجد نُفرغ بيانات المستخدم السابق
    // فوراً بدل إظهارها حتى ينتهي الجلب (تسريب بين حسابين على نفس الجهاز).
    timer = window.setTimeout(() => setData(sync), 0);
    // لا نطلق طلب bootstrap عند كل mount: البيانات الحديثة تُعرض فوراً بلا شبكة.
    // الجلب يحدث عند انتهاء صلاحيتها، أو عند تغيّر نسخة المحتوى (المزامنة الحيّة).
    const age = bootstrapAgeMs(userId);
    const fresh = sync !== null && age !== null && age < REFRESH_AFTER_MS;
    if (!fresh) {
      const runTimer = window.setTimeout(() => run(false), 0);
      return () => {
        window.clearTimeout(runTimer);
        if (timer) window.clearTimeout(timer);
        abortRef.current?.abort();
      };
    }

    return () => {
      if (timer) window.clearTimeout(timer);
      abortRef.current?.abort();
    };
  }, [userId, run]);

  // الاشتراك في مدير المزامنة المشترك (Polling واحد لكل التطبيق، لا لكل مكوّن).
  useEffect(() => {
    if (userId == null) return;
    return subscribeContentSync(handleContentChange);
  }, [userId, handleContentChange]);

  // العودة للتبويب بعد فترة: حدّث فقط إذا انتهت صلاحية النسخة المحفوظة.
  useEffect(() => {
    if (userId == null || typeof document === 'undefined') return;
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      const age = bootstrapAgeMs(userId);
      if (age === null || age >= REFRESH_AFTER_MS) run(false);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [userId, run]);

  // تنظيف طلب المزامنة عند إلغاء التركيب/تغيّر المستخدم.
  useEffect(() => {
    return () => {
      syncAbortRef.current?.abort();
      syncAbortRef.current = null;
    };
  }, [userId]);

  const retry = useCallback(() => run(true), [run]);

  return { data, reloading, error, retry, isSyncing, lastSyncAt };
}
