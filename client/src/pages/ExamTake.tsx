import { memo, useEffect, useRef, useState, useCallback, useId, type CSSProperties } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { motion } from 'motion/react';
import { useLang } from '../i18n';
import { api } from '../api/client';
import { useAuthStore } from '../store/authStore';
import ProgressBar from '../components/ProgressBar';
import Confetti from '../components/Confetti';
import { useExamDeadline, formatExamClock, clearExamTimer, useExamAutoSubmit, hasExamAttempt, adoptExamAttempt, beginExamAttempt } from '../lib/useExamTimer';
import { touchStreak } from '../lib/streak';
import { playSuccessChime, unlockAudio } from '../lib/sound';
import { EXAM_MAX_POINTS, examPointsForScore, examPointsFromResults } from '../lib/stats';

interface Question {
  id: number;
  type: 'mcq' | 'essay';
  points: number;
  text: string;
  textEn: string;
  options: { text: string; textEn: string }[];
  correctIndex?: number;
  explanation?: string;
  explanationEn?: string;
}

interface SavedResult {
  best?: number;
  score?: number;
  correct?: number;
  total?: number;
  attempts?: number;
  answers?: Record<string, number>;
}

interface EssayQuestionResult {
  id: number;
  text: string;
  textEn: string;
  points: number;
  answer: string;
  grade: { score: number; comment: string } | null;
}

interface ExamData {
  exam: { id: number; title: string; titleEn: string; timeLimit: number | null; passingScore: number; allowRetake?: boolean };
  questions: Question[];
  lastResult?: SavedResult | null;
  pendingSubmission?: { id: number; status: 'pending_review'; submittedAt: number } | null;
  lastSubmission?: {
    id: number;
    status: 'graded';
    attemptNumber: number;
    submittedAt: number;
    score: number | null;
    mcqScore: number;
    mcqTotal: number;
    earnedPoints: number;
    maximumPoints: number;
    essayQuestions: { id: number; text: string; textEn: string; points: number }[];
    essayAnswers: Record<string, string>;
    essayGrades: Record<string, { score: number; comment: string }>;
  } | null;
}

interface ReviewItem {
  id: number;
  text: string;
  textEn: string;
  options: { text: string; textEn: string }[];
  given: number | undefined;
  correctIndex: number;
  isCorrect: boolean;
  explanation: string;
  explanationEn: string;
}
interface Result {
  score: number;
  best: number;
  passed: boolean;
  correct: number;
  total: number;
  attempts: number;
  review: ReviewItem[];
  essayReview?: EssayQuestionResult[];
  mcqScore?: number;
  earnedPoints?: number;
  maximumPoints?: number;
}

interface ExamDraft {
  answers: Record<number, number>;
  essayAnswers: Record<number, string>;
}

type SubmissionResponse =
  | (Result & { status?: 'graded' })
  | { status: 'pending_review'; submissionId: number; submittedAt: number };

// يبني المراجعة من الأسئلة + إجابات محفوظة (يُستخدم لمراجعة النتيجة عند العودة).
// المراجعة تُبنى دائماً من إجابات الطالب (لا تختفي). الإجابة الصحيحة تُحدَّد إن توفرت،
// وإلا نضع correctIndex = -1 ونشير إلى أن التصحيح الدقيق غير متاح (بدل التخمين الخاطئ).
function buildReview(questions: Question[], answers: Record<string, number>): ReviewItem[] {
  return questions
    .filter((q) => q.correctIndex !== undefined && q.correctIndex !== null && q.correctIndex >= 0)
    .map((q) => {
      const given = answers[String(q.id)];
      const correctIndex = q.correctIndex!;
      const isCorrect = given !== undefined && given === correctIndex;
      return {
        id: q.id,
        text: q.text,
        textEn: q.textEn,
        options: q.options,
        given,
        correctIndex,
        isCorrect,
        explanation: q.explanation ?? '',
        explanationEn: q.explanationEn ?? '',
      };
    });
}

// يدمج مراجعة الخادم (تحمل correctIndex/isCorrect/explanation) مع نصوص الأسئلة المحلية
// (المعروضة للطالب) لضمان ظهور نص السؤال والخيارات دائماً — حتى لو لم يُرجع الخادم options.
function mergeReviewWithOptions(review: ReviewItem[], questions: Question[]): ReviewItem[] {
  const byId = new Map(questions.map((q) => [q.id, q]));
  return review.map((r) => {
    const q = byId.get(r.id);
    return {
      ...r,
      text: q?.text ?? r.text,
      textEn: q?.textEn ?? r.textEn,
      options: (q?.options && q.options.length ? q.options : r.options) ?? [],
    };
  });
}

// نحفظ تصحيح المحاولة محلياً (بما فيه الأجوبة الصحيحة + الشرح) حتى نعرض مراجعة صحيحة
// عند العودة دون الاعتماد على كشف correctIndex من الباك اند. (صفر استعلامات إضافية — معالجة في المتصفح)
//
// المفاتيح مقيّدة بمالك الجهاز: بدون ذلك كان الطالب التالي يرى مراجعة (وأجوبة صحيحة)
// الطالب السابق على نفس الموبايل. ونقرأ المفتاح القديم مرة واحدة للترحيل فقط.
function examOwnerKey(ownerId?: number | null): string {
  return ownerId ? String(ownerId) : 'anon';
}

function reviewKey(examId: string, ownerId?: number | null): string {
  return `exam_review_${examOwnerKey(ownerId)}_${examId}`;
}
function legacyReviewKey(examId: string): string {
  return `exam_review_${examId}`;
}

function saveReviewLocally(examId: string, ownerId: number | null | undefined, review: ReviewItem[]): void {
  try {
    localStorage.setItem(reviewKey(examId, ownerId), JSON.stringify(review));
    localStorage.removeItem(legacyReviewKey(examId));
  } catch {
    /* تجاهل أخطاء التخزين */
  }
}
function loadReviewLocally(examId: string, ownerId?: number | null): ReviewItem[] | null {
  try {
    const key = reviewKey(examId, ownerId);
    let raw = localStorage.getItem(key);
    if (!raw) {
      const legacy = localStorage.getItem(legacyReviewKey(examId));
      if (legacy) {
        // ترحيل مرة واحدة ثم حذف المفتاح المشترك.
        localStorage.setItem(key, legacy);
        localStorage.removeItem(legacyReviewKey(examId));
        raw = legacy;
      }
    }
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ReviewItem[];
    if (!Array.isArray(parsed)) return null;
    const clean = parsed.filter(
      (r) =>
        r &&
        typeof r.id === 'number' &&
        Number.isInteger(r.correctIndex) &&
        r.correctIndex >= 0 &&
        Array.isArray(r.options) &&
        r.options.length > 0
    );
    return clean.length ? clean : null;
  } catch {
    return null;
  }
}

// ===== مسودة إجابات الامتحان الجاري: تبقى محفوظة بعد إعادة التحميل، وتُمحى عند التسليم =====

function draftKey(examId: string, ownerId?: number | null): string {
  return `exam_draft_${examOwnerKey(ownerId)}_${examId}`;
}
function legacyDraftKey(examId: string): string {
  return `exam_draft_${examId}`;
}

function clearDraft(examId: string, ownerId?: number | null): void {
  try {
    localStorage.removeItem(draftKey(examId, ownerId));
    localStorage.removeItem(legacyDraftKey(examId));
  } catch {
    /* تجاهل أخطاء التخزين */
  }
}

/** يقرأ إجابات محفوظة لامتحان جارٍ — مع تحقق كامل من الأنواع لمنع أي قيمة خاطئة. */
function loadDraft(examId: string | undefined, ownerId?: number | null): ExamDraft {
  if (!examId) return { answers: {}, essayAnswers: {} };
  try {
    const key = draftKey(examId, ownerId);
    let raw = localStorage.getItem(key);
    if (!raw) {
      const legacy = localStorage.getItem(legacyDraftKey(examId));
      if (legacy) {
        localStorage.setItem(key, legacy);
        localStorage.removeItem(legacyDraftKey(examId));
        raw = legacy;
      }
    }
    if (!raw) return { answers: {}, essayAnswers: {} };
    const parsed = JSON.parse(raw) as { answers?: Record<string, unknown>; essayAnswers?: Record<string, unknown> };
    if (!parsed || typeof parsed !== 'object') return { answers: {}, essayAnswers: {} };
    const answers: Record<number, number> = {};
    for (const [k, v] of Object.entries(parsed.answers ?? {})) {
      const qid = Number(k);
      if (Number.isInteger(qid) && typeof v === 'number' && v >= 0) answers[qid] = v;
    }
    const essayAnswers: Record<number, string> = {};
    for (const [k, v] of Object.entries(parsed.essayAnswers ?? {})) {
      const qid = Number(k);
      if (Number.isInteger(qid) && typeof v === 'string') essayAnswers[qid] = v;
    }
    return { answers, essayAnswers };
  } catch {
    return { answers: {}, essayAnswers: {} };
  }
}

// مكوّن مشترك لعرض ملخص النتيجة + مراجعة الأخطاء (يُستخدم في شاشة النتيجة وعند إعادة الدخول)
function ReviewPanel({ review, result, canRetake, onRetake, onBack, celebrate = false, pointsGained = 0, examPoints = null }: { review: ReviewItem[]; result: Result; canRetake: boolean; onRetake: () => void; onBack: () => void; celebrate?: boolean; pointsGained?: number; examPoints?: { earned: number; thisExam: number; total: number } | null }) {
  const { t, lang } = useLang();
  const [burst, setBurst] = useState(false);

  // احتفال مرة واحدة فقط عند عرض نتيجة تسليم جديد (لا عند إعادة فتح نتيجة قديمة).
  useEffect(() => {
    if (!celebrate || !result.passed) return;
    setBurst(true);
    playSuccessChime();
    const timer = window.setTimeout(() => setBurst(false), 3200);
    return () => window.clearTimeout(timer);
  }, [celebrate, result.passed]);

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <Confetti show={burst} />
      <motion.div role="status" aria-live="polite" initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} className="card-fire rounded-3xl p-8 text-center">
        <motion.div
          initial={{ scale: 0.4, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ type: 'spring', stiffness: 200, damping: 15 }}
          className={`mx-auto mb-4 flex h-28 w-28 items-center justify-center rounded-full text-5xl ${
            result.passed ? 'bg-emerald-500/20' : 'bg-fire-500/20'
          }`}
        >
          {result.passed ? '🎉' : '😔'}
        </motion.div>
        <h1 className="text-2xl font-black">
          {result.passed ? t('exam.passed') : t('exam.failed')} — {result.score}%
        </h1>
        <p className="mt-2 text-gray-400">
          {result.essayReview?.length
            ? `${t('exam.mcqScore')}: ${result.correct}/${result.total}`
            : `${t('exam.results')}: ${result.correct}/${result.total}`}
          {' · '}
          {result.score}%
        </p>
        {(result.mcqScore !== undefined || result.essayReview?.length) && (
          <div className="mx-auto mt-4 max-w-md rounded-xl border border-ink-700 bg-ink-900/70 p-4 text-start">
            <h2 className="mb-2 text-sm font-bold text-gray-200">{t('exam.resultBreakdown')}</h2>
            {result.earnedPoints !== undefined && result.maximumPoints !== undefined && (
              <p className="text-sm font-bold text-white">
                {t('exam.finalScore')}: {result.earnedPoints} / {result.maximumPoints} ({result.score}%)
              </p>
            )}
            {result.mcqScore !== undefined && (
              <p className="text-sm text-gray-300">{t('exam.mcqScore')}: {result.mcqScore}%</p>
            )}
            {!!result.essayReview?.length && (
              <p className="mt-1 text-sm text-gray-300">
                {t('exam.essaySection')}: {result.essayReview.reduce((sum, item) => sum + (item.grade?.score ?? 0), 0)}
                {' / '}
                {result.essayReview.reduce((sum, item) => sum + item.points, 0)}
              </p>
            )}
          </div>
        )}
        {celebrate && result.passed && (
          <p className="mt-2 text-sm font-bold text-emerald-300">
            {pointsGained > 0
              ? t('celebration.pointsAdded', { points: pointsGained })
              : t('celebration.pointsRecorded')}
          </p>
        )}
        {examPoints && (
          <div className="mt-2 space-y-1">
            <p className="text-sm font-bold text-fire-300">
              {examPoints.earned > 0
                ? t('celebration.examPointsEarned', { points: examPoints.earned, max: EXAM_MAX_POINTS })
                : t('celebration.examPointsBest', { points: examPoints.thisExam, max: EXAM_MAX_POINTS })}
            </p>
            <p className="text-xs font-semibold text-gray-400">
              {t('celebration.examPointsTotal', { points: examPoints.total })}
            </p>
          </div>
        )}
        <div className="mx-auto mt-4 max-w-xs">
          <ProgressBar value={result.score} />
        </div>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          {canRetake && (
            <button onClick={onRetake} className="btn-fire rounded-xl px-6 py-2.5 font-bold text-white">
              {t('exam.retake')}
            </button>
          )}
          <button onClick={onBack} className="btn-ghost-fire rounded-xl px-6 py-2.5 font-bold">
            {t('common.back')}
          </button>
        </div>
      </motion.div>

      {!!result.essayReview?.length && (
        <div className="card-fire rounded-2xl p-6">
          <h2 className="mb-4 text-lg font-extrabold">✍️ {t('exam.essayFeedback')}</h2>
          <div className="space-y-4">
            {result.essayReview.map((item, index) => (
              <article key={item.id} className="rounded-xl border border-ink-700 bg-ink-900 p-4">
                <p className="font-bold">{index + 1}. {lang === 'ar' ? item.text : item.textEn || item.text}</p>
                <p className="mt-2 whitespace-pre-wrap break-words text-sm text-gray-300">
                  {t('exam.yourAnswer')}: {item.answer || '—'}
                </p>
                <p className="mt-2 text-sm font-bold text-emerald-300">
                  {t('exam.essayPoints')}: {item.grade?.score ?? 0} / {item.points}
                </p>
                {item.grade?.comment && (
                  <p className="mt-2 rounded-lg border border-ink-700 bg-ink-950 px-3 py-2 text-sm text-gray-300">
                    <span className="font-bold">{t('exam.essayComment')}: </span>{item.grade.comment}
                  </p>
                )}
              </article>
            ))}
          </div>
        </div>
      )}

      {review.length > 0 && <div className="card-fire rounded-2xl p-6">
        <h2 className="mb-4 text-lg font-extrabold">📋 {t('exam.review')}</h2>
        <div className="space-y-4">
          {review.map((q, i) => (
            <div key={q.id} className={`rounded-xl border p-4 ${q.isCorrect ? 'border-emerald-500/40 bg-emerald-500/5' : 'border-fire-500/40 bg-fire-500/5'}`}>
              <p className="font-bold">
                {i + 1}. {lang === 'ar' ? q.text : q.textEn}
              </p>
              <div className="mt-2 space-y-1 text-sm">
                {q.given !== undefined ? (
                  <p className={q.isCorrect ? 'text-emerald-300' : 'text-fire-300'}>
                    <span className="font-bold">{q.isCorrect ? '✔ ' : '✘ '}</span>
                    {t('exam.yourAnswer')}: {String.fromCharCode(65 + q.given)}. {lang === 'ar' ? q.options?.[q.given]?.text : q.options?.[q.given]?.textEn}
                  </p>
                ) : (
                  <p className="text-gray-500">{t('exam.yourAnswer')}: —</p>
                )}
                {q.correctIndex >= 0 ? (
                  <p className="text-emerald-300">
                    {t('exam.correctAnswer')}: {String.fromCharCode(65 + q.correctIndex)}. {lang === 'ar' ? q.options?.[q.correctIndex]?.text : q.options?.[q.correctIndex]?.textEn}
                  </p>
                ) : (
                  <p className="text-amber-300/80">{t('exam.noCorrectAvailable')}</p>
                )}
              </div>
              {!q.isCorrect && (lang === 'ar' ? q.explanation : q.explanationEn || q.explanation) ? (
                <div className="mt-2 rounded-lg border border-ink-600 bg-ink-900/60 px-3 py-2 text-sm text-gray-300">
                  <span className="font-bold text-fire-300">💡 {t('exam.explanation')}: </span>
                  {lang === 'ar' ? q.explanation : q.explanationEn || q.explanation}
                </div>
              ) : null}
            </div>
          ))}
        </div>
      </div>}
    </div>
  );
}

/**
 * شرر المؤقّت: قيم ثابتة (بلا Math.random) حتى لا تتغيّر مع كل إعادة رسم.
 * كل شرارة تنزل من أعلى الدائرة للأسفل — استعارة بصرية لسقوط الوقت.
 */
const TIMER_EMBERS = Array.from({ length: 9 }, (_, i) => ({
  x: 14 + ((i * 23) % 72),
  size: 2 + (i % 2),
  duration: 1.2 + ((i * 5) % 7) / 10,
  delay: ((i * 11) % 14) / 10,
  drift: ((i % 3) - 1) * 5,
}));

/**
 * مؤقّت دائري صغير في أول الصفحة: حلقة تقدّم SVG تتفرّغ مع الوقت، وشرر نار
 * يتساقط في الفراغ داخلها. مكوّن مستقل حتى لا يُعيد رسم صفحة الامتحان كلها
 * كل ثانية.
 */
const ExamTimerRing = memo(function ExamTimerRing({
  deadline,
  enabled,
  totalMs,
  size = 84,
}: {
  deadline: number;
  enabled: boolean;
  totalMs?: number | null;
  size?: number;
}) {
  const { t } = useLang();
  const rawId = useId();
  const gradientId = `exam-ring-grad-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const [remainingMs, setRemainingMs] = useState(() => Math.max(0, deadline - Date.now()));

  useEffect(() => {
    const tick = () => {
      const left = Math.max(0, deadline - Date.now());
      // تحديث الحالة عند تغيّر الثانية المعروضة فقط (لا عند كل نبضة).
      setRemainingMs((prev) => (Math.ceil(prev / 1000) === Math.ceil(left / 1000) ? prev : left));
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [deadline, enabled]);

  const total = totalMs && totalMs > 0 ? totalMs : null;
  const ratio = total ? Math.max(0, Math.min(1, remainingMs / total)) : 1;
  const critical = remainingMs <= 60_000;
  const warning = !critical && remainingMs <= 5 * 60_000;
  const tone = critical ? 'exam-ring--critical' : warning ? 'exam-ring--warning' : '';
  const clock = formatExamClock(remainingMs);

  // حلقة نصف قطرها 44 داخل viewBox 100×100.
  const radius = 44;
  const circumference = 2 * Math.PI * radius;

  return (
    <div
      className={`exam-ring ${tone}`}
      style={{ width: size, height: size }}
      role="timer"
      title={`${t('exam.timeLeft')} — ${clock}`}
      aria-label={`${t('exam.timeLeft')} ${clock}`}
    >
      {/* الشرر داخل الفراغ الدائري، خلف الأرقام */}
      <div className="exam-ring__embers" aria-hidden="true">
        {TIMER_EMBERS.map((ember, i) => (
          <span
            key={i}
            className="timer-ember"
            style={
              {
                '--x': `${ember.x}%`,
                '--s': `${ember.size}px`,
                '--dur': `${ember.duration}s`,
                '--delay': `${ember.delay}s`,
                '--drift': `${ember.drift}px`,
                '--fall': `${size - 10}px`,
              } as CSSProperties
            }
          />
        ))}
      </div>
      <svg viewBox="0 0 100 100" className="exam-ring__svg" aria-hidden="true">
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#fbbf24" />
            <stop offset="55%" stopColor="#f97316" />
            <stop offset="100%" stopColor="#f43f4e" />
          </linearGradient>
        </defs>
        <circle cx="50" cy="50" r={radius} className="exam-ring__track" />
        <circle
          cx="50"
          cy="50"
          r={radius}
          className="exam-ring__progress"
          stroke={`url(#${gradientId})`}
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - ratio)}
          transform="rotate(-90 50 50)"
        />
      </svg>
      <div className="exam-ring__center">
        <span className="exam-ring__flame" aria-hidden="true">🔥</span>
        <span className={`exam-ring__time ${clock.length > 5 ? 'exam-ring__time--long' : ''}`}>{clock}</span>
      </div>
    </div>
  );
});

export default function ExamTake() {
  const { id } = useParams();
  const { t, lang } = useLang();
  const navigate = useNavigate();
  const applyExamResult = useAuthStore((s) => s.applyExamResult);
  const markExamPending = useAuthStore((s) => s.markExamPending);
  const user = useAuthStore((s) => s.user);
  const ownerId = user?.id ?? null;
  const [data, setData] = useState<ExamData | null>(null);
  const [answers, setAnswers] = useState<Record<number, number>>(() => loadDraft(id, ownerId).answers);
  const [essayAnswers, setEssayAnswers] = useState<Record<number, string>>(() => loadDraft(id, ownerId).essayAnswers);
  const [result, setResult] = useState<Result | null>(null);
  const [pendingReview, setPendingReview] = useState(false);
  const [pointsGained, setPointsGained] = useState(0);
  const [examPoints, setExamPoints] = useState<{ earned: number; thisExam: number; total: number } | null>(null);
  const [showSavedReview, setShowSavedReview] = useState(false);
  const [reviewData, setReviewData] = useState<ExamData | null>(null);
  const [loadingReview, setLoadingReview] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [attemptInProgress, setAttemptInProgress] = useState(false);
  const [error, setError] = useState('');
  const [autoSubmitted, setAutoSubmitted] = useState(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    let active = true;
    mountedRef.current = true;
    setLoading(true);
    setError('');
    setReviewData(null);
    setShowSavedReview(false);
    const draft = loadDraft(id, ownerId);
    setAnswers(draft.answers);
    setEssayAnswers(draft.essayAnswers);
    api<ExamData>(`/api/exams/${id}`)
      .then((d) => {
        if (active) {
          setData(d);
          setPendingReview(!!d.pendingSubmission);
          if (d.lastResult) {
            applyExamResult({
              examId: Number(id),
              best: d.lastResult.best ?? d.lastResult.score ?? 0,
              score: d.lastResult.score ?? 0,
              correct: d.lastResult.correct ?? 0,
              total: d.lastResult.total ?? 0,
              attempts: d.lastResult.attempts ?? 0,
            });
          }
          // مسودة موجودة = محاولة جارية (ربما إعادة) بعد إعادة تحميل الصفحة → نستأنفها.
          // أول فتح بلا مسودة = شاشة بداية؛ المؤقّت لا يبدأ إلا بعد ضغط "ابدأ".
          const hasDraft = Object.keys(draft.answers).length + Object.keys(draft.essayAnswers).length > 0;
          // المحاولة تُعرَّف بعلامة صريحة أو بمسودة قديمة (ترقية). لا نعتمد على
          // المسودة وحدها: الطالب قد يكون بدأ ولم يجب بعد، فكان المؤقّت يُمسح
          // عند كل إعادة تحميل ويعود الوقت للرقم الأساسي.
          const marker = !!id && hasExamAttempt(id, ownerId);
          const inProgress = !d.pendingSubmission && (hasDraft || marker);
          if (inProgress) {
            if (!marker && id) adoptExamAttempt(id, ownerId);
          } else if (id) {
            // لا محاولة مفتوحة ⇒ مؤقّت يتيم من نسخة سابقة: نمسحه ليبدأ الطالب بوقت كامل.
            clearExamTimer(id, ownerId);
          }
          setAttemptInProgress(inProgress);
        }
      })
      .catch((e) => {
        if (!active) return;
        const err = e as Error & { status?: number; code?: string };
        // تعامل خاص مع انتهاء الجلسة / تسجيل الدخول من جهاز آخر
        if (err.status === 401) {
          if (err.code === 'session_revoked') {
            setError('تم تسجيل الدخول من جهاز آخر. سيتم توجيهك لتسجيل الدخول.');
            if (id) {
              clearDraft(id, ownerId);
              clearExamTimer(id, ownerId);
            }
            setTimeout(() => {
              if (mountedRef.current) navigate('/login', { replace: true });
            }, 2000);
          } else {
            setError('انتهت صلاحية الجلسة، يرجى تسجيل الدخول مجدداً.');
            if (id) {
              clearDraft(id, ownerId);
              clearExamTimer(id, ownerId);
            }
            setTimeout(() => {
              if (mountedRef.current) navigate('/login', { replace: true });
            }, 2000);
          }
        } else {
          setError(err.message);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      mountedRef.current = false;
    };
  }, [id, applyExamResult, reloadKey, ownerId]);

  const answeredCount = data?.questions.filter((question) =>
    question.type === 'mcq' ? answers[question.id] !== undefined : !!essayAnswers[question.id]?.trim(),
  ).length ?? 0;
  const remaining = data ? data.questions.length - answeredCount : 0;

  // حفظ تلقائي للإجابات أثناء الكتابة (مسودة جارية بعد إعادة التحميل) — تُمسح عند التسليم.
  // لا نكتب مسودة إلا في محاولة جارية فعلية، حتى لا تُنشأ مسودة فارغة تُشوّش الاستئناف.
  // مؤجّل 400ms: الكتابة على كل ضغطة مفتاح كانت تسبب ركوداً في الأسئلة المقالية الطويلة.
  useEffect(() => {
    if (!id || !attemptInProgress) return;
    const handle = window.setTimeout(() => {
      try {
        localStorage.setItem(draftKey(id, ownerId), JSON.stringify({ answers, essayAnswers }));
      } catch {
        /* تجاهل أخطاء التخزين */
      }
    }, 400);
    return () => window.clearTimeout(handle);
  }, [id, ownerId, answers, essayAnswers, attemptInProgress]);

  const submit = async () => {
    if (!id || submitting) return;
    // نفتح سياق الصوت داخل تفاعل المستخدم حتى تُسمح نغمة النجاح بعد وصول الرد.
    unlockAudio();

    // Validation: تأكد من إرسال essayAnswers دائماً (حتى لو فارغة)
    const essayQuestions = data?.questions.filter((q) => q.type === 'essay') ?? [];
    const sanitizedEssayAnswers: Record<number, string> = {};

    for (const q of essayQuestions) {
      const answer = essayAnswers[q.id] ?? '';
      sanitizedEssayAnswers[q.id] = answer.trim();
    }

    setSubmitting(true);
    setError('');
    try {
      const res = await api<SubmissionResponse>(`/api/exams/${id}/submit`, {
        method: 'POST',
        body: JSON.stringify({ answers, essayAnswers: sanitizedEssayAnswers }),
      });
      if (!mountedRef.current) return;
      setAttemptInProgress(false);
      // تسليم امتحان = نشاط دراسي يحسب في سلسلة الحماس اليومية.
      touchStreak();
      if (id) {
        clearDraft(id, ownerId);
        clearExamTimer(id, ownerId);
      }
      if (res.status === 'pending_review') {
        markExamPending(Number(id));
        setPendingReview(true);
        setResult(null);
        return;
      }

      setPendingReview(false);
      setResult(res);
      if (data) saveReviewLocally(id, ownerId, mergeReviewWithOptions(res.review, data.questions));
      const before = useAuthStore.getState().stats?.points ?? 0;
      const examPointsBefore = examPointsFromResults(useAuthStore.getState().examResults);
      applyExamResult({
        examId: Number(id),
        best: res.best,
        score: res.score,
        correct: res.correct,
        total: res.total,
        attempts: res.attempts ?? (data?.lastResult?.attempts ?? 0) + 1,
      });
      const after = useAuthStore.getState().stats?.points ?? 0;
      const examPointsAfter = examPointsFromResults(useAuthStore.getState().examResults);
      setPointsGained(Math.max(0, after - before));
      setExamPoints({
        earned: Math.max(0, examPointsAfter - examPointsBefore),
        thisExam: examPointsForScore(res.best),
        total: examPointsAfter,
      });
    } catch (e) {
      if (!mountedRef.current) return;
      const err = e as Error & { status?: number; code?: string; detail?: string; response?: unknown };
      console.error('[ExamTake] Submit error:', { message: err.message, status: err.status, code: err.code, detail: err.detail, response: err.response });
      // تعامل خاص مع انتهاء الجلسة / تسجيل الدخول من جهاز آخر
      if (err.status === 401) {
        if (err.code === 'session_revoked') {
          setError('تم تسجيل الدخول من جهاز آخر. سيتم توجيهك لتسجيل الدخول.');
          // تنظيف المسودة والمؤقت قبل التوجيه
          if (id) {
            clearDraft(id, ownerId);
            clearExamTimer(id, ownerId);
          }
          setTimeout(() => {
            if (mountedRef.current) navigate('/login', { replace: true });
          }, 2000);
        } else {
          setError('انتهت صلاحية الجلسة، يرجى تسجيل الدخول مجدداً.');
          if (id) {
            clearDraft(id, ownerId);
            clearExamTimer(id, ownerId);
          }
          setTimeout(() => {
            if (mountedRef.current) navigate('/login', { replace: true });
          }, 2000);
        }
      } else if (err.status === 500) {
        // خطأ خادم داخلي - تسجيل تفاصيل أكثر
        const detail = err.detail ? ` - ${err.detail}` : '';
        const responseStr = err.response ? ` | Response: ${JSON.stringify(err.response)}` : '';
        setError(`خطأ في الخادم (500): ${err.message}${detail}${responseStr}`);
      } else {
        // تضمين تفاصيل أكثر للخطأ
        const detail = err.detail ? ` - ${err.detail}` : '';
        setError(`${err.message}${detail}`);
      }
    } finally {
      if (mountedRef.current) setSubmitting(false);
    }
  };

  const retake = () => {
    if (id) {
      clearDraft(id, ownerId);
      // محاولة جديدة بوقت كامل من أول لحظة (وليس مسحاً فقط).
      beginExamAttempt(id, ownerId, data?.exam.timeLimit ?? null);
    }
    setResult(null);
    setPointsGained(0);
    setExamPoints(null);
    setAnswers({});
    setEssayAnswers({});
    setAutoSubmitted(false);
    setPendingReview(false);
    setError('');
    setSubmitting(false);
    setShowSavedReview(false);
    setAttemptInProgress(true);
  };

  /**
   * عرض مراجعة المحاولة السابقة. في الامتحانات المسموح بإعادتها لا يُرسل الخادم
   * الإجابات الصحيحة/الشرح إلا عند طلب المراجعة صراحةً (‎?review=1) — وإلا استطاع
   * الطالب قراءتها من الشبكة قبل بدء محاولة جديدة.
   */
  const openSavedReview = async () => {
    if (!id) return;
    if (reviewData) {
      setShowSavedReview(true);
      return;
    }
    setLoadingReview(true);
    setError('');
    try {
      const d = await api<ExamData>(`/api/exams/${id}?review=1`);
      setReviewData(d);
      setShowSavedReview(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoadingReview(false);
    }
  };

  // عدّاد الامتحان المرن: مهلة من timeLimit (دقائق)، تُستأنف من موعدها المحفوظ
  // بعد أي إعادة تحميل، وتُسلّم الإجابات تلقائيًا عند بلوغ الصفر.
  // الحساب هنا للموعد فقط؛ العدّ التنازلي المرئي داخل <ExamTimerRing/>.
  const { deadline } = useExamDeadline({
    examId: id,
    durationMinutes: data?.exam.timeLimit ?? null,
    active: attemptInProgress && !!data && !result && !pendingReview && !showSavedReview,
    ownerId,
  });

  // التسليم التلقائي الموثوق: يعمل حتى في التبويبات الخلفية
  const handleAutoSubmit = useCallback(() => {
    setAutoSubmitted(true);
    submit();
  }, [submit]);

  useExamAutoSubmit(
    deadline,
    handleAutoSubmit,
    attemptInProgress && !!data && !result && !pendingReview && !showSavedReview && !submitting && !loading,
    submitting // حماية: لا يستدعي auto-submit أثناء الإرسال اليدوي
  );

  if (loading) return <p className="text-gray-400">{t('common.loading')}</p>;
  if (!data) {
    return (
      <div className="mx-auto max-w-lg space-y-4 rounded-3xl border border-ink-600 bg-ink-900 p-8 text-center">
        <p className="text-gray-300">{error || t('errors.generic')}</p>
        <div className="flex flex-wrap justify-center gap-3">
          <button onClick={() => setReloadKey((key) => key + 1)} className="btn-fire rounded-xl px-5 py-2.5 font-bold text-white">
            {t('common.retry')}
          </button>
          <button onClick={() => navigate('/exams')} className="btn-ghost-fire rounded-xl px-5 py-2.5 font-bold">
            {t('common.back')}
          </button>
        </div>
      </div>
    );
  }

  const { exam, questions } = data;
  const canRetake = !!exam.allowRetake;
  const essayMaxPoints = questions
    .filter((question) => question.type === 'essay')
    .reduce((sum, question) => sum + question.points, 0);

  if (pendingReview || data.pendingSubmission) {
    return (
      <div className="mx-auto max-w-xl">
        <motion.div role="status" aria-live="polite" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="card-fire rounded-3xl p-8 text-center">
          <div className="mx-auto mb-4 flex h-20 w-20 items-center justify-center rounded-full bg-amber-500/20 text-4xl">⏳</div>
          <h1 className="text-2xl font-black">{t('exam.underReview')}</h1>
          <p className="mt-3 leading-relaxed text-gray-300">{t('exam.underReviewDetails')}</p>
          <button onClick={() => navigate('/exams')} className="btn-ghost-fire mt-6 w-full rounded-xl px-6 py-2.5 font-bold">
            {t('common.back')}
          </button>
        </motion.div>
      </div>
    );
  }

  // شاشة البداية: المؤقّت لا يبدأ إلا بعد ضغط "ابدأ" — كان يبدأ بمجرد فتح الرابط،
  // فخسارة وقت بسبب تنقّل خاطئ كانت ممكنة.
  if (!attemptInProgress && !data.lastResult) {
    return (
      <div className="mx-auto max-w-lg">
        <motion.div initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} className="card-fire rounded-3xl p-8 text-center">
          <div className="mx-auto mb-4 flex h-20 w-20 items-center justify-center rounded-full bg-fire-500/20 text-4xl">📝</div>
          <h1 className="text-2xl font-black">{lang === 'ar' ? exam.title : exam.titleEn}</h1>
          <div className="mt-5 space-y-2 rounded-xl bg-ink-900 p-4 text-start text-sm text-gray-300">
            <p>❓ {questions.length} {t('exam.questionsCount')}</p>
            {essayMaxPoints > 0 && <p>✍️ {t('exam.essaySection')}: {essayMaxPoints} {t('admin.maxPoints')}</p>}
            {exam.timeLimit ? <p>⏱️ {exam.timeLimit} {t('exam.timeLimit')}</p> : null}
            <p>🎯 {t('admin.passingScore')}: {exam.passingScore}%</p>
          </div>
          {error && <div className="mt-4 rounded-xl border border-fire-500/40 bg-fire-950/40 px-4 py-3 text-sm text-fire-300">{error}</div>}
          <button
            onClick={() => {
              // محاولة جديدة تبدأ من الصفر: نمسح أي مهلة قديمة ونثبّت الموعد
              // الجديد فوراً حتى لا تُعيد إعادةُ التحميل الوقتَ للرقم الأساسي.
              if (id) beginExamAttempt(id, ownerId, exam.timeLimit);
              setError('');
              setAttemptInProgress(true);
            }}
            disabled={questions.length === 0}
            className="btn-fire mt-6 w-full rounded-xl px-6 py-3 font-bold text-white disabled:opacity-50"
          >
            {t('common.start')}
          </button>
          {questions.length === 0 && <p className="mt-3 text-sm text-gray-400">{t('exam.noQuestions')}</p>}
          <button onClick={() => navigate('/exams')} className="btn-ghost-fire mt-3 w-full rounded-xl px-6 py-2.5 font-bold">
            {t('common.back')}
          </button>
        </motion.div>
      </div>
    );
  }

  // نتيجة/مراجعة مُخزّنة من آخر محاولة.
  // أولوية: تصحيح المحاولة المحفوظ محلياً عند التسليم (دقيق — يتضمن الأجوبة الصحيحة + الشرح).
  // fallback: نبنيه في المتصفح من lastResult.answers — يُعرض دائماً (لا يختفي)،
  //           وتُحدَّد الإجابة الصحيحة ضمن المراجعة إن توفرت، وإلا نشير إلى عدم توفرها.
  const reviewSource = reviewData ?? data;
  const localReviews = reviewSource.lastResult ? loadReviewLocally(String(id), ownerId) : null;
  const savedReview = localReviews && localReviews.length
    ? localReviews
    : reviewSource.lastResult?.answers
      ? buildReview(reviewSource.questions, reviewSource.lastResult.answers)
      : null;
  const savedEssayReview: EssayQuestionResult[] = reviewSource.lastSubmission?.status === 'graded'
    ? reviewSource.lastSubmission.essayQuestions.map((question) => ({
        ...question,
        answer: reviewSource.lastSubmission?.essayAnswers[String(question.id)] ?? '',
        grade: reviewSource.lastSubmission?.essayGrades[String(question.id)] ?? null,
      }))
    : [];
  const savedResult: Result | null = reviewSource.lastResult && (savedReview !== null || reviewSource.lastSubmission?.status === 'graded')
    ? {
        score: reviewSource.lastResult.score ?? 0,
        best: reviewSource.lastResult.best ?? reviewSource.lastResult.score ?? 0,
        // النجاح على أفضل نتيجة — نفس قاعدة قائمة الامتحانات.
        passed: (reviewSource.lastResult.best ?? reviewSource.lastResult.score ?? 0) >= (exam.passingScore ?? 50),
        correct: savedReview?.filter((r) => r.isCorrect).length ?? reviewSource.lastResult.correct ?? 0,
        total: savedReview?.length ?? reviewSource.lastResult.total ?? 0,
        attempts: reviewSource.lastResult.attempts ?? 1,
        review: savedReview ?? [],
        essayReview: savedEssayReview,
        mcqScore: reviewSource.lastSubmission?.status === 'graded' && reviewSource.lastSubmission.mcqTotal > 0
          ? reviewSource.lastSubmission.mcqScore
          : undefined,
        earnedPoints: reviewSource.lastSubmission?.status === 'graded' ? reviewSource.lastSubmission.earnedPoints : undefined,
        maximumPoints: reviewSource.lastSubmission?.status === 'graded' ? reviewSource.lastSubmission.maximumPoints : undefined,
      }
    : null;

  // أدّى الامتحان من قبل ولا يسمح الأدمن بإعادته → نعرض النتيجة + مراجعة الأخطاء دائماً (حتى بعد الخروج والعودة)
  if (data.lastResult && !canRetake) {
    if (savedResult) {
      return (
        <ReviewPanel
          review={savedResult.review}
          result={savedResult}
          canRetake={false}
          onRetake={() => {}}
          onBack={() => navigate('/exams')}
        />
      );
    }
    // لا تتوفر مراجعة (لا محفوظة محليًا ولا إجابات من الخادم): لا نفتح الامتحان من جديد،
    // لأن المحاولة مسجّلة والإعادة غير مسموحة.
    return (
      <div className="mx-auto max-w-lg">
        <motion.div initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} className="card-fire rounded-3xl p-8 text-center">
          <div className="mx-auto mb-4 flex h-20 w-20 items-center justify-center rounded-full bg-emerald-500/20 text-4xl">✅</div>
          <h1 className="text-2xl font-black">{lang === 'ar' ? exam.title : exam.titleEn}</h1>
          <p className="mt-2 text-sm font-bold text-gray-300">{t('exam.doneOnce')}</p>
          <p className="mt-1 text-xs text-gray-500">{t('exam.cannotRetake')}</p>
          <p className="mt-4 rounded-xl bg-ink-900 p-4 text-sm leading-relaxed text-gray-400">{t('exam.completedNoReview')}</p>
          <button onClick={() => navigate('/exams')} className="btn-ghost-fire mt-5 w-full rounded-xl px-6 py-2.5 font-bold">
            {t('common.back')}
          </button>
        </motion.div>
      </div>
    );
  }

  // شاشة النتيجة (بعد التسليم مباشرة في نفس الجلسة)
  if (result) {
    const viewReview = data ? mergeReviewWithOptions(result.review, data.questions) : result.review;
    return (
      <ReviewPanel
        review={viewReview}
        result={{ ...result, review: viewReview }}
        canRetake={canRetake}
        onRetake={retake}
        onBack={() => navigate('/exams')}
        celebrate
        pointsGained={pointsGained}
        examPoints={examPoints}
      />
    );
  }

  // أدّى الامتحان من قبل ويسمح الأدمن بإعادته + اختار عرض مراجعة آخر محاولة
  if (data.lastResult && canRetake && savedResult && showSavedReview) {
    return (
      <ReviewPanel
        review={savedResult.review}
        result={savedResult}
        canRetake={canRetake}
        onRetake={retake}
        onBack={() => navigate('/exams')}
      />
    );
  }

  // أدّى الامتحان من قبل ويسمح بإعادته → شاشة ترحيب مع خيار استعراض آخر محاولة قبل الإعادة.
  // شرط `!attemptInProgress` ضروري: بدونه تعود شاشة الترحيب فورًا بعد الضغط على "إعادة الامتحان".
  if (data.lastResult && canRetake && savedResult && !attemptInProgress) {
    return (
      <div className="mx-auto max-w-lg">
        <motion.div initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} className="card-fire rounded-3xl p-8 text-center">
          <div className="mx-auto mb-4 flex h-20 w-20 items-center justify-center rounded-full bg-amber-500/20 text-4xl">📋</div>
          <h1 className="text-2xl font-black">{lang === 'ar' ? exam.title : exam.titleEn}</h1>
          <p className="mt-2 text-sm text-gray-400">{t('exam.retakeBeforeReview')}</p>
          <div className="mt-5 grid grid-cols-2 gap-3">
            <div className="rounded-xl bg-ink-900 p-4">
              <div className="text-xs text-gray-500">{t('exam.bestScore')}</div>
              <div className="text-2xl font-black text-fire-400">{savedResult.best}%</div>
            </div>
            <div className="rounded-xl bg-ink-900 p-4">
              <div className="text-xs text-gray-500">{t('exam.attempts')}</div>
              <div className="text-2xl font-black text-gray-200">{data.lastResult.attempts ?? 1}</div>
            </div>
          </div>
          <button onClick={() => void openSavedReview()} disabled={loadingReview} className="btn-fire mt-6 w-full rounded-xl px-6 py-2.5 font-bold text-white disabled:opacity-50">
            🔍 {loadingReview ? t('common.loading') : t('exam.viewLastReview')}
          </button>
          <button onClick={retake} className="btn-ghost-fire mt-3 w-full rounded-xl px-6 py-2.5 font-bold">
            {t('exam.retake')}
          </button>
        </motion.div>
      </div>
    );
  }

  return (
    <div className={`mx-auto max-w-3xl space-y-6 ${deadline !== null ? 'exam-page--timed' : ''}`}>
      {/* مؤقّت دائري صغير أعلى الصفحة، يظل ثابتاً تحت الهيدر أثناء السكرول */}
      {deadline !== null && (
        <div className="exam-ring-dock">
          <ExamTimerRing
            deadline={deadline}
            enabled={!!data && !submitting && !loading}
            totalMs={exam.timeLimit ? exam.timeLimit * 60_000 : null}
          />
        </div>
      )}

      {/* تنبيه التسليم التلقائي */}
      {autoSubmitted && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-300 animate-pulse" role="alert">
          ⏰ انتهى الوقت، تم تسليم الامتحان تلقائياً
        </div>
      )}

      <div className="card-fire rounded-2xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-xl font-black">📋 {lang === 'ar' ? exam.title : exam.titleEn}</h1>
          <div className="flex items-center gap-3 text-sm text-gray-400">
            {exam.timeLimit ? <span>⏱️ {exam.timeLimit} {t('exam.timeLimit')}</span> : null}
            <span>
              {answeredCount}/{questions.length} {t('exam.questionsCount')}
            </span>
          </div>
        </div>
        <ProgressBar value={questions.length ? (answeredCount / questions.length) * 100 : 0} className="mt-3" />
        {essayMaxPoints > 0 && (
          <p className="mt-2 text-xs font-bold text-amber-300">
            {t('exam.essaySection')}: {essayMaxPoints} {t('admin.maxPoints')}
          </p>
        )}
        {remaining > 0 && <p className="mt-1 text-xs text-ember-400">{t('exam.unansweredWarning')} ({remaining})</p>}
      </div>

      {error && <div className="rounded-xl border border-fire-500/40 bg-fire-950/40 px-4 py-3 text-sm text-fire-300">{error}</div>}

      <div className="space-y-5">
        {questions.map((q, qi) => (
          <motion.div key={q.id} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: qi * 0.05 }} className="card-fire rounded-2xl p-5">
            <p className="font-bold">
              <span className="text-fire-400">{t('exam.question')} {qi + 1} {t('exam.of')} {questions.length}.</span> {lang === 'ar' ? q.text : q.textEn || q.text}
            </p>
            {q.type === 'essay' ? (
              <div className="mt-4 space-y-2">
                <p className="text-xs font-bold text-amber-300">{t('exam.essayMaxPoints', { points: q.points })}</p>
                <div className="relative rounded-xl bg-emerald-500/5 border border-emerald-500/30 p-1">
                  <div className="absolute top-2 right-2 left-2 flex items-center justify-between pointer-events-none">
                    <span className="text-xs font-bold text-emerald-300/80 bg-emerald-500/10 px-2 py-0.5 rounded-full">
                      ✍️ {t('exam.essayAnswerArea')}
                    </span>
                  </div>
                  <textarea
                    rows={8}
                    value={essayAnswers[q.id] ?? ''}
                    onChange={(event) => setEssayAnswers((current) => ({ ...current, [q.id]: event.target.value }))}
                    placeholder={t('exam.essayAnswer')}
                    aria-label={lang === 'ar' ? q.text : q.textEn || q.text}
                    className="input-fire w-full rounded-xl px-4 py-4 leading-relaxed bg-transparent focus:ring-emerald-500/30 focus:border-emerald-500 resize-y min-h-[160px]"
                  />
                </div>
              </div>
            ) : (
              <div className="mt-4 space-y-2">
                {q.options.map((opt, oi) => {
                  const selected = answers[q.id] === oi;
                  return (
                    <button
                      key={oi}
                      onClick={() => setAnswers((a) => ({ ...a, [q.id]: oi }))}
                      className={`flex w-full items-center gap-3 rounded-xl border px-4 py-3 text-start text-sm transition-all ${
                        selected ? 'border-fire-500 bg-fire-500/15 font-bold' : 'border-ink-600 bg-ink-900 hover:border-fire-500/50'
                      }`}
                    >
                      <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-black ${selected ? 'bg-gradient-to-br from-fire-600 to-ember-500 text-white' : 'bg-ink-700 text-gray-300'}`}>
                        {String.fromCharCode(65 + oi)}
                      </span>
                      {lang === 'ar' ? opt.text : opt.textEn || opt.text}
                    </button>
                  );
                })}
              </div>
            )}
          </motion.div>
        ))}
      </div>

      {questions.length === 0 && <p className="rounded-2xl border border-ink-600 bg-ink-900 p-8 text-center text-gray-400">{t('exam.noQuestions')}</p>}

      {questions.length > 0 && (
        <div className="flex items-center justify-between gap-3">
          <button onClick={() => navigate('/exams')} className="btn-ghost-fire rounded-xl px-5 py-2.5 text-sm font-bold">
            {t('common.back')}
          </button>
          <button onClick={submit} disabled={submitting} className="btn-fire rounded-xl px-6 py-2.5 font-bold text-white disabled:opacity-50">
            {submitting ? t('common.loading') : t('exam.submit')}
          </button>
        </div>
      )}

    </div>
  );
}
