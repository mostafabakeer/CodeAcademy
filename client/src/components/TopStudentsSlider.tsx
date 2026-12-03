import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useLang } from '../i18n';
import { loadSlider, type SliderSlide } from '../lib/content';

const AUTOPLAY_MS = 5000;

interface Props {
  /** شرائح جاهزة (اختياري). لو لم تُمرّر، يجلب المكوّن الشرائح بنفسه. */
  slides?: SliderSlide[];
  className?: string;
  /**
   * `card`: سلايدر مستقل بأسهم ونقاط وكابشن.
   * `background`: صور متحركة تملأ خلفية القسم الأب (بدون أي عناصر تحكم).
   */
  variant?: 'card' | 'background';
  /** صورة احتياطية تظهر لو لا توجد شرائح (لوضع الخلفية فقط). */
  fallbackSrc?: string;
}

/** سلايدر صور متحرك لصفحة الأوائل — تحميل ذاتي، تبديل تلقائي، سحب على الموبايل. */
export default function TopStudentsSlider({
  slides: provided,
  className = '',
  variant = 'card',
  fallbackSrc,
}: Props) {
  const { t, lang } = useLang();
  const reducedMotion = useReducedMotion();
  const rtl = lang === 'ar';
  const [slides, setSlides] = useState<SliderSlide[]>(provided ?? []);
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const touchStart = useRef<number | null>(null);

  useEffect(() => {
    if (provided) {
      setSlides(provided);
      return;
    }
    let alive = true;
    loadSlider().then((s) => {
      if (alive) setSlides(s);
    });
    return () => {
      alive = false;
    };
  }, [provided]);

  const count = slides.length;

  useEffect(() => {
    if (index >= count) setIndex(0);
  }, [count, index]);

  const go = useCallback(
    (dir: number) => {
      if (count <= 1) return;
      setIndex((i) => (i + dir + count) % count);
    },
    [count],
  );

  // تبديل تلقائي — يتوقف عند المرور بالماوس أو تقليل الحركة.
  useEffect(() => {
    if (count <= 1 || paused || reducedMotion) return;
    const id = window.setInterval(() => setIndex((i) => (i + 1) % count), AUTOPLAY_MS);
    return () => window.clearInterval(id);
  }, [count, paused, reducedMotion]);

  // تحميل مسبق للصورة التالية (بلا تعطيل العرض).
  useEffect(() => {
    if (count <= 1) return;
    const next = slides[(index + 1) % count];
    if (next?.image) {
      const img = new Image();
      img.src = next.image;
    }
  }, [index, count, slides]);

  const current = slides[index];

  // وضع الخلفية: صور متحركة تملأ القسم الأب، وبدون أي عناصر تحكم.
  // لو لا توجد شرائح نشطة نستخدم صورة احتياطية (مثل صورة الهيرو القديمة).
  if (variant === 'background') {
    if (!current) {
      if (!fallbackSrc) return null;
      return (
        <img
          src={fallbackSrc}
          alt=""
          fetchPriority="high"
          className={`pointer-events-none absolute inset-0 h-full w-full object-cover object-top ${className}`}
        />
      );
    }
    return (
      <div className={`pointer-events-none absolute inset-0 overflow-hidden ${className}`} aria-hidden="true">
        <AnimatePresence initial={false}>
          <motion.img
            key={`${current.id}-${index}`}
            src={current.image}
            alt=""
            draggable={false}
            className="absolute inset-0 h-full w-full select-none object-cover object-center"
            initial={{ opacity: 0, scale: reducedMotion ? 1 : 1.12 }}
            animate={{ opacity: 1, scale: 1.04 }}
            exit={{ opacity: 0 }}
            transition={{
              opacity: { duration: reducedMotion ? 0 : 0.9, ease: 'easeOut' },
              scale: { duration: reducedMotion ? 0 : 7, ease: 'linear' },
            }}
            loading={index === 0 ? 'eager' : 'lazy'}
            fetchPriority={index === 0 ? 'high' : 'auto'}
          />
        </AnimatePresence>
      </div>
    );
  }

  if (!current) return null;

  const title = rtl ? current.titleAr || current.titleEn : current.titleEn || current.titleAr;
  const subtitle = rtl
    ? current.subtitleAr || current.subtitleEn
    : current.subtitleEn || current.subtitleAr;

  const external = /^https?:\/\//i.test(current.link);
  const cta = current.link ? (
    external ? (
      <a
        href={current.link}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex rounded-xl bg-white/15 px-4 py-2 text-sm font-bold text-white backdrop-blur transition-colors hover:bg-white/25"
      >
        {t('top.sliderCta')} ↗
      </a>
    ) : (
      <Link
        to={current.link}
        className="inline-flex rounded-xl bg-white/15 px-4 py-2 text-sm font-bold text-white backdrop-blur transition-colors hover:bg-white/25"
      >
        {t('top.sliderCta')}
      </Link>
    )
  ) : null;

  return (
    <motion.section
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5 }}
      className={`relative overflow-hidden rounded-3xl border border-fire-500/25 bg-ink-900 shadow-2xl shadow-fire-950/50 ${className}`}
      aria-roledescription="carousel"
      aria-label={t('top.sliderLabel')}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onTouchStart={(e) => {
        touchStart.current = e.touches[0]?.clientX ?? null;
      }}
      onTouchEnd={(e) => {
        if (touchStart.current == null) return;
        const dx = (e.changedTouches[0]?.clientX ?? 0) - touchStart.current;
        touchStart.current = null;
        if (Math.abs(dx) > 40) go(dx > 0 ? -1 : 1);
      }}
    >
      <div className="relative aspect-[16/9] w-full sm:aspect-[16/6]">
        <AnimatePresence initial={false}>
          <motion.img
            key={`${current.id}-${index}`}
            src={current.image}
            alt={title || t('top.sliderLabel')}
            draggable={false}
            className="absolute inset-0 h-full w-full select-none object-cover"
            initial={{ opacity: 0, scale: reducedMotion ? 1 : 1.05 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reducedMotion ? 0 : 0.6, ease: 'easeOut' }}
            loading={index === 0 ? 'eager' : 'lazy'}
            fetchPriority={index === 0 ? 'high' : 'auto'}
          />
        </AnimatePresence>

        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-ink-950/90 via-ink-950/25 to-transparent" />

        {(title || subtitle || cta) && (
          <div className="absolute inset-x-0 bottom-0 z-10 p-5 text-start sm:p-7">
            {title && (
              <motion.h2
                key={`t-${current.id}-${index}`}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: reducedMotion ? 0 : 0.15 }}
                className="text-xl font-black text-white drop-shadow sm:text-2xl md:text-3xl"
              >
                {title}
              </motion.h2>
            )}
            {subtitle && (
              <motion.p
                key={`s-${current.id}-${index}`}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: reducedMotion ? 0 : 0.25 }}
                className="mt-1.5 max-w-2xl text-sm font-medium text-gray-200/90 sm:text-base"
              >
                {subtitle}
              </motion.p>
            )}
            {cta && <div className="mt-4">{cta}</div>}
          </div>
        )}

        {count > 1 && (
          <>
            <button
              type="button"
              onClick={() => go(-1)}
              aria-label={t('top.sliderPrev')}
              className="absolute start-3 top-1/2 z-20 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full border border-white/20 bg-ink-950/50 text-xl font-black text-white backdrop-blur transition-colors hover:bg-ink-950/80"
            >
              {rtl ? '›' : '‹'}
            </button>
            <button
              type="button"
              onClick={() => go(1)}
              aria-label={t('top.sliderNext')}
              className="absolute end-3 top-1/2 z-20 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full border border-white/20 bg-ink-950/50 text-xl font-black text-white backdrop-blur transition-colors hover:bg-ink-950/80"
            >
              {rtl ? '‹' : '›'}
            </button>

            <div className="absolute inset-x-0 bottom-3 z-20 flex justify-center gap-2">
              {slides.map((s, i) => (
                <button
                  key={s.id || i}
                  type="button"
                  onClick={() => setIndex(i)}
                  aria-label={t('top.sliderGoTo', { n: i + 1 })}
                  aria-current={i === index}
                  className={`h-2 rounded-full transition-all ${
                    i === index ? 'w-6 bg-fire-400' : 'w-2 bg-white/50 hover:bg-white/80'
                  }`}
                />
              ))}
            </div>
          </>
        )}
      </div>
    </motion.section>
  );
}
