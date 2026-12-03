import { useCallback, useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { useLang } from '../../i18n';
import AdminPageHeader from './AdminPageHeader';
import { api } from '../../api/client';
import { uploadFile } from '../../api/upload';
import AsyncButton from '../../components/AsyncButton';
import { confirmDialog } from '../../components/ConfirmDialog';
import { useAction } from '../../store/actionStore';
import { optimizeImageFile, formatFileSize } from '../../lib/imageOptimize';

interface Slide {
  id: string;
  image: string;
  titleAr: string;
  titleEn: string;
  subtitleAr: string;
  subtitleEn: string;
  link: string;
  order: number;
  active: boolean;
}

const MAX_SLIDES = 20;

function newSlide(index: number): Slide {
  return {
    id: `slide-${Date.now()}-${index}`,
    image: '',
    titleAr: '',
    titleEn: '',
    subtitleAr: '',
    subtitleEn: '',
    link: '',
    order: index,
    active: true,
  };
}

/** إدارة صور السلايدر المتحرك أعلى صفحة الأوائل. */
export default function SliderAdmin() {
  const { t } = useLang();
  const run = useAction();
  const [slides, setSlides] = useState<Slide[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [uploadingId, setUploadingId] = useState<string | null>(null);
  const [uploadInfo, setUploadInfo] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const loadAbortRef = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    loadAbortRef.current?.abort();
    const controller = new AbortController();
    loadAbortRef.current = controller;
    setLoading(true);
    setError('');
    try {
      const d = await api<{ slides: Slide[] }>('/api/admin/slider', { signal: controller.signal });
      if (controller.signal.aborted) return;
      setSlides(Array.isArray(d.slides) ? d.slides : []);
    } catch (e) {
      if (!controller.signal.aborted) setError((e as Error).message);
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    return () => loadAbortRef.current?.abort();
  }, [load]);

  const patch = (id: string, next: Partial<Slide>) => {
    setSaved(false);
    setSlides((prev) => prev.map((s) => (s.id === id ? { ...s, ...next } : s)));
  };

  const addSlide = () => {
    setSaved(false);
    setError('');
    setSlides((prev) => {
      if (prev.length >= MAX_SLIDES) {
        setError(t('admin.sliderMax', { n: MAX_SLIDES }));
        return prev;
      }
      return [...prev, newSlide(prev.length)];
    });
  };

  const removeSlide = async (id: string) => {
    if (
      !(await confirmDialog({
        title: t('confirm.deleteTitle'),
        message: t('admin.sliderDeleteConfirm'),
        danger: true,
        confirmText: t('common.delete'),
      }))
    )
      return;
    setSaved(false);
    setSlides((prev) => prev.filter((s) => s.id !== id).map((s, i) => ({ ...s, order: i })));
  };

  const move = (index: number, dir: -1 | 1) => {
    setSaved(false);
    setSlides((prev) => {
      const target = index + dir;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      [next[index], next[target]] = [next[target], next[index]];
      return next.map((s, i) => ({ ...s, order: i }));
    });
  };

  const onUpload = async (id: string, file: File | undefined) => {
    if (!file) return;
    setUploadingId(id);
    setError('');
    setSaved(false);
    try {
      await run({ key: `slider:upload:${id}`, label: t('action.upload'), kind: 'upload' }, async () => {
        // ضغط تلقائي: أقصى عرض 1920px بجودة WebP 0.8 لتقليل زمن التحميل.
        const optimized = await optimizeImageFile(file, {
          maxWidth: 1920,
          maxHeight: 1080,
          quality: 0.8,
        });
        const url = await uploadFile('images', optimized);
        patch(id, { image: url });
        if (optimized.size < file.size) {
          setUploadInfo((prev) => ({
            ...prev,
            [id]: t('admin.imageCompressed', {
              before: formatFileSize(file.size),
              after: formatFileSize(optimized.size),
            }),
          }));
        }
      });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setUploadingId(null);
    }
  };

  const save = async () => {
    // حماية: لا تحفظ قبل اكتمال التحميل (كان حفظاً بقائمة فارغة يمسح السلايدر).
    if (loading || saving) return;
    setError('');
    setSaved(false);
    const invalid = slides.find((s) => !s.image.trim());
    if (invalid) return setError(t('admin.sliderImageRequired'));
    if (slides.length === 0) {
      const ok = await confirmDialog({
        title: t('confirm.deleteTitle'),
        message: t('admin.sliderClearConfirm'),
        danger: true,
        confirmText: t('common.delete'),
      });
      if (!ok) return;
    }
    setSaving(true);
    try {
      await run(
        { key: 'slider:save', label: t('action.save'), kind: 'save', successMessage: t('common.success') },
        async () => {
          const payload = slides.map((s, i) => ({ ...s, order: i }));
          const d = await api<{ slides: Slide[] }>('/api/admin/slider', {
            method: 'PUT',
            body: JSON.stringify({ slides: payload }),
          });
          setSlides(Array.isArray(d.slides) ? d.slides : payload);
          setSaved(true);
        },
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <AdminPageHeader
        icon="🖼️"
        title={t('admin.sliderTitle')}
        subtitle={t('admin.sliderSubtitle')}
        action={
          <>
            <button
              type="button"
              onClick={addSlide}
              className="btn-ghost-fire rounded-xl px-4 py-2.5 text-sm font-bold"
            >
              + {t('admin.sliderAdd')}
            </button>
            <AsyncButton
              type="button"
              actionKey="slider:save"
              busy={saving}
              onClick={save}
              disabled={loading || saving}
              className="btn-fire rounded-xl px-5 py-2.5 text-sm font-bold text-white"
            >
              {t('common.save')}
            </AsyncButton>
          </>
        }
      />

      {error && (
        <div className="rounded-xl border border-fire-500/40 bg-fire-950/40 px-4 py-3 text-sm text-fire-300" role="alert">
          {error}
        </div>
      )}

      {saved && (
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-950/30 px-4 py-3 text-sm text-emerald-300" role="status">
          ✓ {t('admin.sliderSaved')}
        </div>
      )}

      {loading ? (
        <p className="text-gray-400" aria-live="polite">{t('common.loading')}</p>
      ) : slides.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-ink-600 bg-ink-900 p-8 text-center">
          <div className="text-3xl">🖼️</div>
          <p className="mt-3 text-gray-400">{t('admin.sliderEmpty')}</p>
          <button type="button" onClick={addSlide} className="btn-fire mt-4 rounded-xl px-5 py-2.5 text-sm font-bold text-white">
            + {t('admin.sliderAdd')}
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {slides.map((s, index) => (
            <motion.article
              key={s.id}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.25 }}
              className="card-fire rounded-2xl p-4"
            >
              <div className="flex flex-col gap-4 lg:flex-row">
                {/* الصورة */}
                <div className="shrink-0 lg:w-64">
                  <div className="relative aspect-video overflow-hidden rounded-xl bg-ink-800 ring-1 ring-fire-500/20">
                    {s.image ? (
                      <img src={s.image} alt={s.titleAr || `slide ${index + 1}`} loading="lazy" decoding="async" className="h-full w-full object-cover" />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-3xl text-gray-600" aria-hidden="true">🖼️</div>
                    )}
                    <span className="absolute start-2 top-2 rounded-full bg-ink-950/70 px-2 py-0.5 text-[11px] font-black text-white">
                      {index + 1}
                    </span>
                  </div>
                  <input
                    type="file"
                    accept="image/*"
                    aria-label={t('admin.sliderUpload')}
                    onChange={(e) => {
                      onUpload(s.id, e.target.files?.[0]);
                      e.currentTarget.value = '';
                    }}
                    className="input-fire mt-2 w-full rounded-xl px-3 py-2 text-xs"
                  />
                  {uploadingId === s.id && (
                    <p className="mt-1 text-xs text-ember-400" aria-live="polite">{t('admin.uploading')}...</p>
                  )}
                  <p className="mt-1 text-[11px] leading-relaxed text-gray-500">
                    {t('admin.imageCompressHint')}
                  </p>
                  {uploadInfo[s.id] && (
                    <p className="mt-1 text-[11px] font-bold text-emerald-400" aria-live="polite">
                      ✓ {uploadInfo[s.id]}
                    </p>
                  )}
                </div>

                {/* الحقول */}
                <div className="min-w-0 flex-1 space-y-3">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-gray-400">{t('admin.sliderTitleAr')}</label>
                      <input
                        className="input-fire w-full rounded-xl px-3 py-2 text-sm"
                        value={s.titleAr}
                        maxLength={120}
                        onChange={(e) => patch(s.id, { titleAr: e.target.value })}
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-gray-400">{t('admin.sliderTitleEn')}</label>
                      <input
                        className="input-fire w-full rounded-xl px-3 py-2 text-sm"
                        dir="ltr"
                        value={s.titleEn}
                        maxLength={120}
                        onChange={(e) => patch(s.id, { titleEn: e.target.value })}
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-gray-400">{t('admin.sliderSubtitleAr')}</label>
                      <input
                        className="input-fire w-full rounded-xl px-3 py-2 text-sm"
                        value={s.subtitleAr}
                        maxLength={200}
                        onChange={(e) => patch(s.id, { subtitleAr: e.target.value })}
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-gray-400">{t('admin.sliderSubtitleEn')}</label>
                      <input
                        className="input-fire w-full rounded-xl px-3 py-2 text-sm"
                        dir="ltr"
                        value={s.subtitleEn}
                        maxLength={200}
                        onChange={(e) => patch(s.id, { subtitleEn: e.target.value })}
                      />
                    </div>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-gray-400">{t('admin.sliderLink')}</label>
                    <input
                      className="input-fire w-full rounded-xl px-3 py-2 text-sm"
                      dir="ltr"
                      placeholder="/courses"
                      value={s.link}
                      onChange={(e) => patch(s.id, { link: e.target.value })}
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-2 border-t border-ink-800 pt-3">
                    <button
                      type="button"
                      onClick={() => patch(s.id, { active: !s.active })}
                      aria-pressed={s.active}
                      className={`rounded-lg px-3 py-1.5 text-xs font-bold transition-colors ${
                        s.active
                          ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30'
                          : 'bg-ink-800 text-gray-400 ring-1 ring-ink-600'
                      }`}
                    >
                      {s.active ? `✓ ${t('admin.sliderActive')}` : t('admin.sliderInactive')}
                    </button>
                    <button
                      type="button"
                      onClick={() => move(index, -1)}
                      disabled={index === 0}
                      className="rounded-lg border border-ink-600 px-3 py-1.5 text-xs font-bold text-gray-300 disabled:opacity-40"
                      aria-label={t('admin.sliderMoveUp')}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      onClick={() => move(index, 1)}
                      disabled={index === slides.length - 1}
                      className="rounded-lg border border-ink-600 px-3 py-1.5 text-xs font-bold text-gray-300 disabled:opacity-40"
                      aria-label={t('admin.sliderMoveDown')}
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      onClick={() => removeSlide(s.id)}
                      className="ms-auto rounded-lg border border-fire-500/40 px-3 py-1.5 text-xs font-bold text-fire-300"
                    >
                      {t('common.delete')}
                    </button>
                  </div>
                </div>
              </div>
            </motion.article>
          ))}

          <div className="flex justify-end">
            <AsyncButton
              type="button"
              actionKey="slider:save"
              busy={saving}
              onClick={save}
              disabled={loading || saving}
              className="btn-fire rounded-xl px-6 py-2.5 text-sm font-bold text-white"
            >
              {t('common.save')}
            </AsyncButton>
          </div>
        </div>
      )}
    </div>
  );
}
