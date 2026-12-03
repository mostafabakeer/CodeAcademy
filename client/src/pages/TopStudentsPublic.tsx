import { useState, useEffect, useMemo } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { motion } from 'motion/react';
import { useLang } from '../i18n';
import { useUser } from '../store/authStore';
import {
  loadTopStudents,
  loadLatestExamTop,
  loadExamLeaderboards,
  groupTopStudentsByGrade,
  tiedRankIds,
  type TopStudent,
  type LatestExamTop,
  type ExamLeaderboard,
} from '../lib/content';
import { subscribeContentSync } from '../lib/contentSync';
import Sparkles from '../components/Sparkles';
import DoctorCode from '../components/DoctorCode';
import Seo from '../components/Seo';
import TopStudentsSlider from '../components/TopStudentsSlider';
import { TopStudentCard, LatestExamCard, ExamLeaderboardCard } from '../components/TopStudentsShared';
import { GRADE_ACCENT, GRADE_KEYS, GRADE_LABEL_KEY } from '../lib/grades';

export default function TopStudentsPublic() {
  const { t, lang } = useLang();
  const user = useUser();
  const navigate = useNavigate();
  const [students, setStudents] = useState<TopStudent[]>([]);
  const [latestTop, setLatestTop] = useState<Record<string, LatestExamTop>>({});
  const [boards, setBoards] = useState<ExamLeaderboard[]>([]);
  const [loadingTop, setLoadingTop] = useState(true);
  const [loadingBoards, setLoadingBoards] = useState(true);
  const [error, setError] = useState('');
  const [boardsError, setBoardsError] = useState('');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [gradeFilter, setGradeFilter] = useState('all');
  /** يزداد عند وصول حدث تغيير محتوى ⇒ إعادة جلب متجاوزةً الكاش. */
  const [refreshTick, setRefreshTick] = useState(0);

  // Debounce search
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 300);
    return () => clearTimeout(timer);
  }, [search]);

  // أي إضافة/تعديل/حذف في «الأوائل» أو الامتحانات تُحدّث الصفحة فوراً.
  // للمستخدم المسجّل فقط: الزائر العام لا يملك جلسة، فلا نطلق استطلاعاً يرفض بـ401.
  useEffect(() => {
    if (!user) return;
    return subscribeContentSync((entity) => {
      if (entity === 'top_students' || entity === 'exams' || entity === 'content') {
        setRefreshTick((n) => n + 1);
      }
    });
  }, [user]);

  // قائمة الأوائل — تتأثر بالبحث والفلتر فقط.
  useEffect(() => {
    let alive = true;
    setLoadingTop(true);
    setError('');
    loadTopStudents({ search: debouncedSearch, grade: gradeFilter }, refreshTick > 0)
      .then((list) => {
        if (alive) setStudents(list);
      })
      .catch((e: Error) => {
        if (alive) setError(e.message);
      })
      .finally(() => {
        if (alive) setLoadingTop(false);
      });
    return () => {
      alive = false;
    };
  }, [debouncedSearch, gradeFilter, refreshTick]);

  // أقسام الامتحانات — لا تتأثر بالبحث فلا ترتعش أثناء الكتابة.
  useEffect(() => {
    let alive = true;
    setLoadingBoards(true);
    setBoardsError('');
    const force = refreshTick > 0;
    Promise.allSettled([loadLatestExamTop(force), loadExamLeaderboards(force)])
      .then(([l, b]) => {
        if (!alive) return;
        if (l.status === 'fulfilled') setLatestTop(l.value);
        if (b.status === 'fulfilled') setBoards(b.value);
        setBoardsError(b.status === 'rejected' ? (b.reason as Error).message : '');
      })
      .finally(() => {
        if (alive) setLoadingBoards(false);
      });
    return () => {
      alive = false;
    };
  }, [refreshTick]);

  const grouped = useMemo(() => groupTopStudentsByGrade(students), [students]);
  const visibleGrades = useMemo(
    () => GRADE_KEYS.filter((g) => (grouped[g]?.length ?? 0) > 0),
    [grouped],
  );

  const handleLogin = () => navigate('/login');
  const handleRegister = () => navigate('/register');

  return (
    <div className="space-y-8">
      <Seo title={t('top.title')} description={t('top.subtitle')} path="/top-students" />

      {/* سلايدر الصور — يُدار من لوحة الأدمن، ويختفي تماماً لو لا توجد صور نشطة */}
      <TopStudentsSlider />

      {/* Hero Section */}
      <motion.section
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5 }}
        className="relative overflow-hidden rounded-3xl border border-fire-500/25 shadow-2xl shadow-fire-950/60"
      >
        <img
          src="/login-hero.webp"
          alt=""
          fetchPriority="high"
          className="pointer-events-none absolute inset-0 h-full w-full object-cover object-top"
        />
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-ink-950/85 via-ink-950/55 to-ink-950/92" />
        <Sparkles />

        <div className="relative z-10 p-6 sm:p-8 md:p-10">
          <div className="mb-8 flex flex-col items-center gap-4 text-center sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-3">
              <motion.div
                initial={{ scale: 0.85, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={{ delay: 0.15, type: 'spring', stiffness: 200, damping: 18 }}
                className="h-16 w-16 overflow-hidden rounded-full border-2 border-fire-500/40 bg-ink-800 shadow-xl shadow-fire-900/50 animate-flame sm:h-20 sm:w-20"
              >
                <img src="/owner.webp" alt={t('top.founder')} loading="lazy" decoding="async" className="h-full w-full object-cover" />
              </motion.div>
              <div>
                <motion.h1 initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.2 }} className="text-2xl font-black sm:text-3xl">
                  <span className="text-fire-gradient">{t('top.title')}</span>
                </motion.h1>
                <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.3 }} className="mt-1.5 flex flex-wrap items-center justify-center gap-1.5 sm:justify-start">
                  <span className="text-sm font-black">{lang === 'ar' ? 'مصطفى بكير' : 'Mostafa Bakir'}</span>
                  <span className="text-xs text-gray-400">{t('top.founderTitle')}</span>
                </motion.div>
              </div>
            </div>

            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.4 }} className="flex flex-col gap-3 sm:flex-row">
              <Link to="/register" onClick={handleRegister} className="btn-fire flex items-center gap-2 rounded-xl px-6 py-3 text-base font-bold text-white">
                🚀 {t('top.joinNow')}
              </Link>
              <Link to="/login" onClick={handleLogin} className="btn-ghost-fire flex items-center gap-2 rounded-xl px-6 py-3 text-base font-bold">
                🔐 {t('nav.login')}
              </Link>
            </motion.div>
          </div>

          <motion.p
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 0.35 }}
            className="mx-auto max-w-3xl text-center text-lg font-bold leading-relaxed text-gray-200 sm:text-left"
          >
            {t('top.publicSubtitle')}
          </motion.p>
        </div>
      </motion.section>

      {/* أوائل الموقع على مر الزمان — مجمّع حسب الصف */}
      <motion.section
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.1, duration: 0.5 }}
        className="space-y-5"
      >
        <div className="flex flex-col items-center gap-2 text-center md:flex-row md:items-center md:justify-between">
          <h2 className="text-xl font-black md:text-2xl">🏆 {t('top.allTimeTitle')}</h2>
          <Link to="/login" className="btn-ghost-fire rounded-xl px-4 py-2 text-sm font-bold">
            {t('top.viewFullRanking')}
          </Link>
        </div>

        {/* فلتر البحث فوق القائمة التي يفلترها */}
        <div className="card-fire rounded-2xl p-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative min-w-0 flex-1">
              <span className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-gray-500">🔍</span>
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t('admin.searchStudents')}
                className="input-fire w-full rounded-xl py-2.5 pe-10 ps-10 text-sm"
              />
            </div>
            <select
              value={gradeFilter}
              onChange={(e) => setGradeFilter(e.target.value)}
              className="input-fire w-full rounded-xl px-3.5 py-2.5 text-sm sm:w-auto"
            >
              <option value="all">{t('admin.gradeAll')}</option>
              {GRADE_KEYS.map((g) => (
                <option key={g} value={g}>
                  {t(GRADE_LABEL_KEY[g])}
                </option>
              ))}
            </select>
          </div>
        </div>

        {loadingTop ? (
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-24 animate-pulse rounded-2xl bg-ink-800/60" />
            ))}
          </div>
        ) : error ? (
          <div className="rounded-2xl border border-fire-500/30 bg-fire-950/30 px-4 py-6 text-center text-sm text-fire-300">
            ⚠️ {t('top.loadError')}
          </div>
        ) : visibleGrades.length === 0 ? (
          <p className="card-fire rounded-2xl px-4 py-6 text-center text-sm text-gray-400">{t('top.empty')}</p>
        ) : (
          <div className="space-y-8">
            {visibleGrades.map((g) => {
              const list = grouped[g] ?? [];
              const tied = tiedRankIds(list);
              return (
                <div key={g} className="space-y-3">
                  <div className="flex items-center gap-2.5">
                    <span className="text-lg font-black text-fire-gradient">{t(GRADE_LABEL_KEY[g])}</span>
                    <span className="rounded-full border border-fire-500/25 bg-fire-500/10 px-2 py-0.5 text-[11px] font-bold text-fire-300">
                      {list.length}
                    </span>
                    <div className="h-px flex-1 bg-gradient-to-l from-transparent via-fire-500/25 to-transparent" />
                  </div>
                  <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                    {list.map((s, i) => (
                      <TopStudentCard
                        key={s.id}
                        s={s}
                        i={i}
                        to={`/top-students/${s.id}`}
                        tied={tied.has(s.id)}
                      />
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </motion.section>

      {/* أوائل آخر امتحان لكل مرحلة */}
      <motion.section
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.2, duration: 0.5 }}
        className="space-y-5"
      >
        <div className="flex flex-col items-center gap-2 text-center md:flex-row md:items-center md:justify-between">
          <div>
            <h2 className="text-xl font-black md:text-2xl">⚡ {t('top.autoTitle')}</h2>
            <p className="mt-1 text-sm text-gray-400">{t('top.autoSubtitle')}</p>
          </div>
          <span className="rounded-full border border-dashed border-white/25 px-3 py-1 text-xs font-bold text-gray-300">
            {t('top.subsidiaryBadge')}
          </span>
        </div>

        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {GRADE_KEYS.map((g) => (
            <LatestExamCard
              key={g}
              entry={latestTop?.[g]}
              loading={loadingBoards}
              error={boardsError}
              accent={GRADE_ACCENT[g]}
              grade={g}
            />
          ))}
        </div>
      </motion.section>

      {/* أوائل كل امتحان — أعلى ٣ لكل امتحان، الأحدث أولًا */}
      <motion.section
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.25, duration: 0.5 }}
        className="space-y-5"
      >
        <div className="flex flex-col items-center gap-2 text-center md:flex-row md:items-center md:justify-between">
          <div>
            <h2 className="text-xl font-black md:text-2xl">📚 {t('top.everyExamTitle')}</h2>
            <p className="mt-1 text-sm text-gray-400">{t('top.everyExamSubtitle')}</p>
          </div>
          <span className="rounded-full border border-dashed border-white/25 px-3 py-1 text-xs font-bold text-gray-300">
            {t('top.everyExamParticipants')}
          </span>
        </div>

        {loadingBoards ? (
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-44 animate-pulse rounded-2xl bg-ink-800/60" />
            ))}
          </div>
        ) : boards.length === 0 ? (
          <p className="card-fire rounded-2xl px-4 py-8 text-center text-sm text-gray-400">
            {t('top.everyExamEmpty')}
          </p>
        ) : (
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {boards.map((b, i) => (
              <ExamLeaderboardCard key={b.examId} board={b} i={i} />
            ))}
          </div>
        )}
      </motion.section>

      {/* CTA Section */}
      <motion.section
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.3, duration: 0.5 }}
        className="relative overflow-hidden rounded-3xl border border-fire-500/25 bg-gradient-to-br from-ink-800 via-ink-850 to-ink-900 p-6 sm:p-8 text-center"
      >
        <div className="pointer-events-none absolute -top-24 -end-24 h-72 w-72 rounded-full bg-fire-600/25 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-24 -start-10 h-72 w-72 rounded-full bg-ember-500/20 blur-3xl" />
        <Sparkles />

        <div className="relative z-10">
          <DoctorCode size="md" className="mx-auto mb-4" />
          <h3 className="text-2xl font-black sm:text-3xl">{t('top.ctaTitle')}</h3>
          <p className="mx-auto mt-3 max-w-xl text-gray-300">{t('top.ctaSubtitle')}</p>
          <div className="mt-6 flex flex-col items-center gap-3 sm:flex-row sm:justify-center">
            <Link to="/register" onClick={handleRegister} className="btn-fire rounded-xl px-8 py-3 text-lg font-bold text-white">
              🚀 {t('top.joinNow')}
            </Link>
            <Link to="/login" onClick={handleLogin} className="btn-ghost-fire rounded-xl px-8 py-3 text-lg font-bold">
              {t('nav.login')}
            </Link>
          </div>
        </div>
      </motion.section>
    </div>
  );
}
