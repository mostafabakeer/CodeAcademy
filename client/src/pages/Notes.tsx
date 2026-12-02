import { lazy, Suspense, memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { api } from '../api/client';
import { useLang } from '../i18n';
import { useUser } from '../store/authStore';
import { useBootstrapData } from '../lib/useBootstrapData';
import { formatBytes, formatSpeed } from '../lib/format';
import { StaleNotice, LoadError } from '../components/PageStatus';
import type { Note } from '../types/api';
import type { PdfProgress } from '../lib/pdfWatermark';

const Markdown = lazy(() => import('react-markdown'));

/**
 * كاش صغير لآخر الملفات المعالَجة: إعادة المحاولة أو إعادة فتح نفس الملاحظة
 * لا تعيد التحميل من الشبكة. نحدّ العدد والحجم حتى لا نستهلك ذاكرة الجهاز.
 */
const PDF_CACHE_LIMIT = 2;
const PDF_CACHE_MAX_BYTES = 25 * 1024 * 1024;
const pdfBlobCache = new Map<number, Blob>();

function cachePdfBlob(noteId: number, blob: Blob): void {
  if (blob.size > PDF_CACHE_MAX_BYTES) return;
  pdfBlobCache.delete(noteId);
  while (pdfBlobCache.size >= PDF_CACHE_LIMIT) {
    const oldest = pdfBlobCache.keys().next().value;
    if (oldest === undefined) break;
    pdfBlobCache.delete(oldest);
  }
  pdfBlobCache.set(noteId, blob);
}

function isAbort(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { name?: string }).name === 'AbortError';
}

/**
 * زر تحميل PDF مستقل بذاته: حالة التقدّم محبوسة داخل الكارت، فلا تعيد الصفحة
 * رسم كل الملاحظات مع كل تحديث نسبة (كان هذا سبب بطء/تقطيع صفحة المذكرات).
 */
const PdfDownloadButton = memo(function PdfDownloadButton({
  noteId,
  title,
  studentName,
  studentPhone,
  grade,
}: {
  noteId: number;
  title: string;
  studentName: string;
  studentPhone: string;
  grade: string;
}) {
  const { t } = useLang();
  const [status, setStatus] = useState<'idle' | 'working' | 'error'>('idle');
  const [progress, setProgress] = useState<PdfProgress | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const aliveRef = useRef(true);

  useEffect(() => {
    aliveRef.current = true;
    // نُحمّل pdf-lib في الخلفية بمجرد فتح الملاحظة، حتى يكون الضغط على
    // «تحميل» فورياً بدل انتظار ~430KB عند أول استخدام.
    const prefetch = window.setTimeout(() => {
      void import('../lib/pdfWatermark');
    }, 400);

    return () => {
      window.clearTimeout(prefetch);
      aliveRef.current = false;
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, []);

  const cancel = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setStatus('idle');
    setProgress(null);
  }, []);

  const start = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setStatus('working');
    setProgress(null);

    try {
      const safeTitle = title.replace(/[^a-zA-Z0-9؀-ۿ\s-]+/g, '').trim();
      const fileName = `${safeTitle || 'note'}.pdf`;

      // pdf-lib ~430KB: تُحمّل عند الحاجة فقط، والمتصفح يكاش الوحدة بعد أول مرة.
      const pdfLib = await import('../lib/pdfWatermark');

      let blob = pdfBlobCache.get(noteId) ?? null;
      if (!blob) {
        const result = await api<{ url: string }>(`/api/notes/${noteId}/pdf`, { signal: controller.signal });
        if (!result.url) throw new Error('missing pdf url');

        blob = await pdfLib.buildWatermarkedPDF(
          result.url,
          { studentName, studentPhone, grade },
          {
            signal: controller.signal,
            onProgress: (next) => {
              if (!controller.signal.aborted) setProgress(next);
            },
          },
        );
        cachePdfBlob(noteId, blob);
      }

      if (controller.signal.aborted) return;
      pdfLib.saveBlob(blob, fileName);
      if (aliveRef.current) {
        setStatus('idle');
        setProgress(null);
      }
    } catch (error) {
      if (controller.signal.aborted || isAbort(error)) return;
      if (aliveRef.current) {
        setStatus('error');
        setProgress(null);
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
    }
  }, [grade, noteId, studentName, studentPhone, title]);

  if (status === 'error') {
    return (
      <div className="mt-3 rounded-xl border border-fire-500/40 bg-fire-950/40 px-4 py-3">
        <p role="alert" className="text-sm text-fire-300">
          ⚠️ {t('note.pdfError')}
        </p>
        <button
          onClick={() => void start()}
          className="mt-2 btn-fire w-full rounded-lg px-4 py-2 text-sm font-bold text-white"
        >
          {t('note.retry')}
        </button>
      </div>
    );
  }

  if (status === 'working') {
    const percent = progress?.percent ?? null;
    const phase = progress?.phase;

    let phaseText = t('note.pdfPreparing');
    let detail = '';
    let speedText = '';

    if (phase === 'download') {
      phaseText = t('note.pdfDownloading');
      detail = progress && progress.total > 0
        ? `${formatBytes(progress.loaded)} / ${formatBytes(progress.total)}`
        : formatBytes(progress?.loaded ?? 0);
      speedText = formatSpeed(progress?.bytesPerSecond ?? 0);
    } else if (phase === 'watermark') {
      phaseText = t('note.pdfWatermarking');
      detail = t('note.pdfPageOf', { page: progress?.page ?? 0, pages: progress?.pages ?? 0 });
    } else if (phase === 'save') {
      phaseText = t('note.pdfSaving');
    }

    return (
      <div className="mt-3 rounded-xl border border-fire-500/25 bg-ink-900/60 p-4">
        <div className="mb-2 flex items-center justify-between gap-3 text-xs font-bold">
          <span className="text-fire-300">{phaseText}</span>
          {percent !== null && <span className="text-gray-300">{Math.round(percent)}%</span>}
        </div>

        <div
          className="h-2 overflow-hidden rounded-full bg-ink-700"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent !== null ? Math.round(percent) : undefined}
          aria-label={phaseText}
        >
          {percent !== null ? (
            <div
              className="h-full rounded-full bg-fire-500 transition-[width] duration-150"
              style={{ width: `${Math.max(2, Math.min(100, percent))}%` }}
            />
          ) : (
            <div className="h-full w-1/3 animate-pulse rounded-full bg-fire-500" />
          )}
        </div>

        <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-gray-400">
          <span className="truncate">{detail}</span>
          {speedText && <span className="shrink-0 tabular-nums">{speedText}</span>}
        </div>

        <button
          type="button"
          onClick={cancel}
          className="btn-ghost-fire mt-3 w-full rounded-lg px-4 py-2 text-xs font-bold"
        >
          {t('note.pdfCancel')}
        </button>
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={() => void start()}
      className="btn-fire w-full rounded-xl px-4 py-3 text-sm font-bold text-white touch-target"
    >
      ⬇️ {t('note.downloadPdf')}
    </button>
  );
});

const NoteCard = memo(function NoteCard({
  note,
  index,
  isOpen,
  onToggle,
  studentName,
  studentPhone,
  studentGrade,
}: {
  note: Note;
  index: number;
  isOpen: boolean;
  onToggle: (id: number) => void;
  studentName: string;
  studentPhone: string;
  studentGrade: string;
}) {
  const { t, lang } = useLang();
  const title = (lang === 'ar' ? note.title : note.titleEn || note.title) || '';

  return (
    <motion.div
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: Math.min(index, 10) * 0.03 }}
      className="note-card rounded-2xl overflow-hidden"
    >
      <button
        onClick={() => onToggle(note.id)}
        className="flex w-full items-center justify-between gap-3 p-5 text-start"
      >
        <div className="flex items-center gap-3">
          <span className="text-2xl">📄</span>
          <span className="font-extrabold">{title}</span>
        </div>
        <motion.span animate={{ rotate: isOpen ? 180 : 0 }} className="text-fire-400">
          ▾
        </motion.span>
      </button>

      <AnimatePresence initial={false}>
        {isOpen ? (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.25 }}
          >
            <div className="px-5 pb-5">
              {note.image && (
                <img
                  src={note.image}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  className="mb-3 max-h-60 w-full rounded-xl object-cover"
                />
              )}
              <div className="markdown-body text-sm">
                <Suspense fallback={<p className="text-gray-400">{t('common.loading')}</p>}>
                  <Markdown>{lang === 'ar' ? note.body : note.bodyEn || note.body}</Markdown>
                </Suspense>
              </div>

              {note.pdf && (
                <section className="mt-5 border-t border-ink-600 pt-4">
                  <PdfDownloadButton
                    noteId={note.id}
                    title={title}
                    studentName={studentName}
                    studentPhone={studentPhone}
                    grade={studentGrade}
                  />
                </section>
              )}
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </motion.div>
  );
});

export default function Notes() {
  const { t } = useLang();
  const user = useUser();
  const { data, error, retry } = useBootstrapData(user?.id);
  const allNotes = data?.notes ?? [];
  const [open, setOpen] = useState<number | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [touchStart, setTouchStart] = useState<number | null>(null);
  const loading = !data && !error;

  const studentName = user?.fullName || '';
  const studentPhone = user?.phone || '';
  const studentGrade = user?.grade || '';

  // Filter notes client-side with search
  const filteredNotes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return allNotes;
    return allNotes.filter(
      (n) =>
        ((n.title || '') + ' ' + (n.titleEn || '')).toLowerCase().includes(q) ||
        ((n.body || '') + ' ' + (n.bodyEn || '')).toLowerCase().includes(q),
    );
  }, [allNotes, searchQuery]);

  // Pull-to-refresh on mobile
  const handleTouchStart = (e: React.TouchEvent) => {
    setTouchStart(e.touches[0].clientY);
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (touchStart === null) return;
    const touchY = e.touches[0].clientY;
    const diff = touchY - touchStart;
    // Only trigger if at top of page and pulled down > 80px
    if (diff > 80 && window.scrollY === 0) {
      retry();
      setTouchStart(null);
    }
  };

  const handleTouchEnd = () => {
    setTouchStart(null);
  };

  // دالة ثابتة الهوية حتى لا تُعاد بطاقات الملاحظات بلا داعٍ.
  const handleToggle = useCallback((noteId: number) => {
    setOpen((prev) => (prev === noteId ? null : noteId));
  }, []);

  return (
    <div className="space-y-6">
      <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }}>
        <h1 className="text-2xl font-black sm:text-3xl">📖 {t('note.title')}</h1>
        <p className="mt-1 text-gray-400">{t('home.subtitle')}</p>
      </motion.div>

      {error && data && <StaleNotice message={error} onRetry={retry} />}

      {error && !data ? (
        <LoadError message={error} onRetry={retry} />
      ) : loading ? (
        <p className="text-gray-400">{t('common.loading')}</p>
      ) : filteredNotes.length === 0 ? (
        <p className="rounded-2xl border border-ink-600 bg-ink-900 p-8 text-center text-gray-400">
          {searchQuery ? t('note.noSearchResults') : t('note.noNotes')}
        </p>
      ) : (
        <div className="space-y-4">
          {/* Search input */}
          <div className="relative">
            <span className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-gray-500">
              🔍
            </span>
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t('note.searchPlaceholder')}
              className="input-fire w-full rounded-xl py-2.5 pe-10 ps-10 text-sm"
            />
          </div>

          {/* Notes list with pull-to-refresh */}
          <div
            onTouchStart={handleTouchStart}
            onTouchMove={handleTouchMove}
            onTouchEnd={handleTouchEnd}
            className="space-y-4"
          >
            {filteredNotes.map((note, index) => (
              <NoteCard
                key={note.id}
                note={note}
                index={index}
                isOpen={open === note.id}
                onToggle={handleToggle}
                studentName={studentName}
                studentPhone={studentPhone}
                studentGrade={studentGrade}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
