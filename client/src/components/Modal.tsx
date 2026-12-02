import { useEffect, useRef, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { useLang } from '../i18n';
import { lockScroll } from '../lib/scrollLock';

export default function Modal({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  const { t } = useLang();
  const panelRef = useRef<HTMLDivElement>(null);

  // إغلاق بزر Escape + إعادة التركيز لعنصر الفتح عند الإغلاق + حبس التركيز داخل النافذة.
  useEffect(() => {
    if (!open) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return;
      const el = panelRef.current;
      if (!el) return;
      const focusables = el.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    // قفل مركزي بعدّاد مرجعي: لا يتعارض مع شاشات/قوائم أخرى مفتوحة.
    const releaseScrollLock = lockScroll();
    const t0 = setTimeout(() => panelRef.current?.focus(), 10);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      releaseScrollLock();
      clearTimeout(t0);
      previouslyFocused?.focus?.();
    };
  }, [open]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
          role="presentation"
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 backdrop-blur-sm sm:items-center sm:p-6"
        >
          <motion.div
            ref={panelRef}
            role="dialog"
            aria-modal="true"
            aria-label={title}
            tabIndex={-1}
            initial={{ opacity: 0, scale: 0.92, y: 16 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 8 }}
            transition={{ duration: 0.2 }}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (e.key === 'Escape') onClose();
            }}
            className="card-fire max-h-[88dvh] w-full max-w-md overflow-y-auto overscroll-contain rounded-t-3xl p-4 pb-[calc(1rem_+_env(safe-area-inset-bottom))] shadow-2xl outline-none sm:max-w-xl sm:rounded-3xl sm:p-6"
          >
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-ink-600 sm:hidden" aria-hidden="true" />
            <div className="mb-4 sm:mb-5 flex items-center justify-between gap-2">
              <h2 className="text-base sm:text-lg font-black shrink-0">{title}</h2>
              <button onClick={onClose} className="btn-ghost-fire rounded-lg px-3 py-1.5 text-sm font-bold shrink-0">
                {t('common.close')} ✕
              </button>
            </div>
            {children}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
