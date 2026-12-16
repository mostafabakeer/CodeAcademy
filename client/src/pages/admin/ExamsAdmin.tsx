import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { motion } from 'motion/react';
import { useLang } from '../../i18n';
import AdminPageHeader from './AdminPageHeader';
import { api } from '../../api/client';
import Modal from '../../components/Modal';
import GradeSelect from '../../components/GradeSelect';
import GradeBadge from '../../components/GradeBadge';
import AsyncButton from '../../components/AsyncButton';
import { confirmDialog } from '../../components/ConfirmDialog';
import { useAction } from '../../store/actionStore';

interface Course {
  id: number;
  title: string;
  titleEn: string;
}
interface Exam {
  id: number;
  courseId: number | null;
  title: string;
  titleEn: string;
  passingScore: number;
  timeLimit: number | null;
  order: number;
  grade?: string;
  allowRetake?: boolean;
  questionsCount?: number;
  isHidden?: boolean;
  createdAt?: number;
}
interface Question {
  id: number;
  type: 'mcq' | 'essay';
  points: number;
  text: string;
  textEn: string;
  options: { text: string; textEn: string }[];
  correctIndex: number;
  explanation?: string;
  explanationEn?: string;
  image?: string;
}

interface ImportIssue {
  index: number;
  field: string;
  message: string;
}
interface ImportReport {
  examId: number;
  mode: 'replace' | 'append';
  dryRun: boolean;
  strict: boolean;
  total: number;
  mcq: number;
  essay: number;
  answered: number;
  unanswered: number;
  optionCounts?: Record<string, number>;
  duplicateExact?: number;
  duplicateText?: number;
  errors: ImportIssue[];
  warnings: ImportIssue[];
  result?: { examId: number; questionsCount: number };
}

const emptyExam = { courseId: 0, title: '', titleEn: '', passingScore: 50, timeLimit: 0, order: 0, grade: 'all', allowRetake: false, isHidden: true };

export default function ExamsAdmin() {
  const { t, lang } = useLang();
  const run = useAction();
  const [courses, setCourses] = useState<Course[]>([]);
  const [exams, setExams] = useState<Exam[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  // نموذج الامتحان
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Exam | null>(null);
  const [form, setForm] = useState(emptyExam);
  // مدير الأسئلة
  const [qmExam, setQmExam] = useState<Exam | null>(null);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [qOpen, setQOpen] = useState(false);
  const [qEditing, setQEditing] = useState<Question | null>(null);
  const [qForm, setQForm] = useState({ type: 'mcq' as 'mcq' | 'essay', points: 1, text: '', textEn: '', options: ['', '', '', ''], optionsEn: ['', '', '', ''], correctIndex: 0, explanation: '', explanationEn: '' });
  const [qError, setQError] = useState('');
  // استيراد/تصدير الأسئلة
  const [importExam, setImportExam] = useState<Exam | null>(null);
  const [importText, setImportText] = useState('');
  const [importMode, setImportMode] = useState<'replace' | 'append'>('replace');
  const [importForce, setImportForce] = useState(false);
  const [importBusy, setImportBusy] = useState(false);
  const [importError, setImportError] = useState('');
  const [importReport, setImportReport] = useState<ImportReport | null>(null);

  const load = useCallback(async () => {
    try {
      const c = await api<{ courses: Course[] }>('/api/courses');
      setCourses(c.courses);
      const e = await api<{ exams: Exam[] }>('/api/exams');
      setExams(e.exams);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const loadQuestions = async (examId: number) => {
    try {
      const d = await api<{ questions: Question[] }>(`/api/admin/exams/${examId}/questions`);
      setQuestions(d.questions);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const openExam = () => {
    setEditing(null);
    setForm({ ...emptyExam, courseId: courses[0]?.id ?? 0 });
    setError('');
    setOpen(true);
  };
  const editExam = (e: Exam) => {
    setEditing(e);
    setForm({ courseId: e.courseId ?? 0, title: e.title, titleEn: e.titleEn || '', passingScore: e.passingScore, timeLimit: e.timeLimit ?? 0, order: e.order ?? 0, grade: e.grade || 'all', allowRetake: !!e.allowRetake, isHidden: !!e.isHidden });
    setError('');
    setOpen(true);
  };

  const submitExam = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    if (!form.title.trim()) return setError(t('errors.required'));
    try {
      const body = { ...form, timeLimit: form.timeLimit > 0 ? form.timeLimit : null, courseId: form.courseId || null };
      if (editing) await api(`/api/exams/${editing.id}`, { method: 'PUT', body: JSON.stringify(body) });
      else await api('/api/exams', { method: 'POST', body: JSON.stringify(body) });
      setOpen(false);
      load();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const removeExam = async (id: number) => {
    if (!(await confirmDialog({ title: t('confirm.deleteTitle'), message: t('confirm.deleteMessage'), danger: true, confirmText: t('common.delete') }))) return;
    try {
      await run(
        {
          key: `exam:delete:${id}`,
          label: t('action.delete'),
          kind: 'delete',
          successMessage: t('common.success'),
        },
        async () => {
          await api(`/api/exams/${id}`, { method: 'DELETE' });
          setExams((prev) => prev.filter((e) => e.id !== id));
        },
      );
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const toggleHidden = async (id: number, isHidden: boolean) => {
    try {
      await api(`/api/exams/${id}/toggle-hidden`, { method: 'POST', body: JSON.stringify({ isHidden }) });
      load();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const openImport = (e: Exam) => {
    setImportExam(e);
    setImportText('');
    setImportMode('replace');
    setImportForce(false);
    setImportError('');
    setImportReport(null);
  };

  const parseImportQuestions = (): unknown[] => {
    const parsed: unknown = JSON.parse(importText);
    if (Array.isArray(parsed)) return parsed;
    if (parsed && typeof parsed === 'object' && Array.isArray((parsed as { questions?: unknown[] }).questions)) {
      return (parsed as { questions: unknown[] }).questions;
    }
    throw new Error(t('admin.importParseError'));
  };

  const runImport = async (dryRun: boolean) => {
    if (!importExam) return;
    setImportBusy(true);
    setImportError('');
    setImportReport(null);
    try {
      const questions = parseImportQuestions();
      const res = await api<{ report: ImportReport; result?: { examId: number; questionsCount: number } }>(
        `/api/exams/${importExam.id}/questions/import`,
        {
          method: 'POST',
          body: JSON.stringify({
            questions,
            mode: importMode,
            dryRun,
            strict: true,
            expectedCount: questions.length,
            force: importForce,
          }),
        },
      );
      setImportReport({ ...res.report, result: res.result });
      if (!dryRun) {
        await loadQuestions(importExam.id);
        await load();
      }
    } catch (err) {
      const apiError = err as Error & { response?: { report?: ImportReport } };
      setImportError(apiError.message);
      if (apiError.response?.report) setImportReport(apiError.response.report);
    } finally {
      setImportBusy(false);
    }
  };

  const importFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      setImportText(await file.text());
      setImportError('');
      setImportReport(null);
    } catch (err) {
      setImportError((err as Error).message);
    }
  };

  const exportQuestions = async (e: Exam) => {
    try {
      const d = await api<{ questions: Question[] }>(`/api/admin/exams/${e.id}/questions`);
      const payload = {
        exam: {
          title: e.title,
          titleEn: e.titleEn,
          courseId: e.courseId,
          grade: e.grade,
          passingScore: e.passingScore,
          timeLimit: e.timeLimit,
          allowRetake: !!e.allowRetake,
        },
        questions: d.questions.map((q, index) => ({
          order: index + 1,
          type: q.type,
          points: q.points,
          text: q.text,
          textEn: q.textEn,
          options: q.options,
          correctIndex: q.correctIndex,
          explanation: q.explanation ?? '',
          explanationEn: q.explanationEn ?? '',
          image: q.image ?? '',
        })),
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `exam-${e.id}-questions.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const openQuestions = async (e: Exam) => {
    setQmExam(e);
    await loadQuestions(e.id);
  };

  const openNewQ = () => {
    setQEditing(null);
    setQForm({ type: 'mcq', points: 1, text: '', textEn: '', options: ['', '', '', ''], optionsEn: ['', '', '', ''], correctIndex: 0, explanation: '', explanationEn: '' });
    setQError('');
    setQOpen(true);
  };
  const editQ = (q: Question) => {
    setQEditing(q);
    setQForm({
      type: q.type,
      points: q.points,
      text: q.text,
      textEn: q.textEn || '',
      options: q.type === 'mcq' ? q.options.map((o) => o.text) : [],
      optionsEn: q.type === 'mcq' ? q.options.map((o) => o.textEn || '') : [],
      correctIndex: q.correctIndex,
      explanation: q.explanation || '',
      explanationEn: q.explanationEn || '',
    });
    setQError('');
    setQOpen(true);
  };

  const submitQ = async (e: FormEvent) => {
    e.preventDefault();
    setQError('');
    if (!qmExam) return;
    if (!qForm.text.trim()) return setQError(t('errors.required'));
    if (!Number.isInteger(qForm.points) || qForm.points <= 0) return setQError(t('admin.maxPoints'));
    if (qForm.type === 'essay') {
      try {
        const body = {
          type: 'essay',
          points: qForm.points,
          text: qForm.text,
          textEn: qForm.textEn,
          options: [],
          correctIndex: -1,
          explanation: '',
          explanationEn: '',
        };
        if (qEditing) await api(`/api/questions/${qEditing.id}`, { method: 'PUT', body: JSON.stringify(body) });
        else await api(`/api/exams/${qmExam.id}/questions`, { method: 'POST', body: JSON.stringify(body) });
        setQOpen(false);
        await loadQuestions(qmExam.id);
      } catch (err) {
        setQError((err as Error).message);
      }
      return;
    }
    // نربط كل خيار عربي بنظيره الإنجليزي *قبل* حذف الخيارات الفارغة،
    // ثم نعيد حساب موضع الإجابة الصحيحة بعد الحذف. سابقًا كانت `optionsEn`
    // تُقتطع بمؤشرها الأصلي فتنزاح الترجمات، و`correctIndex` قد يشير لخيار محذوف.
    const pairs = qForm.options.slice(0, 4).map((text, index) => ({
      text: text.trim(),
      textEn: (qForm.optionsEn[index] ?? '').trim(),
      sourceIndex: index,
    }));
    const kept = pairs.filter((p) => p.text !== '');
    if (kept.length < 2) return setQError(t('errors.required'));

    // تحسين: التحقق من صحة correctIndex بعد الفلترة
    // إذا كان correctIndex يشير لخيار تم حذفه (فارغ)، نضبطه إلى -1
    const mappedCorrect = kept.findIndex((p) => p.sourceIndex === qForm.correctIndex);

    // حماية إضافية: التأكد من أن mappedCorrect في نطاق الخيارات المحتفظ بها
    const finalCorrectIndex = (mappedCorrect >= 0 && mappedCorrect < kept.length) ? mappedCorrect : -1;

    // تحذير للمستخدم إذا تم إلغاء الإجابة الصحيحة
    if (mappedCorrect === -1 && qForm.correctIndex >= 0) {
      console.warn('[ExamsAdmin] Correct answer was removed because it was empty. correctIndex reset to -1');
    }

    try {
      const body = {
        type: 'mcq',
        points: qForm.points,
        text: qForm.text,
        textEn: qForm.textEn,
        options: kept.map(({ text, textEn }) => ({ text, textEn })),
        // -1 = لا توجد إجابة صحيحة (الخيار الصحيح كان فارغًا وحُذف) بدل تخمين خاطئ.
        correctIndex: finalCorrectIndex,
        explanation: qForm.explanation,
        explanationEn: qForm.explanationEn,
      };
      if (qEditing) await api(`/api/questions/${qEditing.id}`, { method: 'PUT', body: JSON.stringify(body) });
      else await api(`/api/exams/${qmExam.id}/questions`, { method: 'POST', body: JSON.stringify(body) });
      setQOpen(false);
      await loadQuestions(qmExam.id);
    } catch (err) {
      setQError((err as Error).message);
    }
  };

  const removeQ = async (id: number) => {
    if (!(await confirmDialog({ title: t('confirm.deleteTitle'), message: t('confirm.deleteMessage'), danger: true, confirmText: t('common.delete') }))) return;
    try {
      await run(
        {
          key: `question:delete:${id}`,
          label: t('action.delete'),
          kind: 'delete',
          successMessage: t('common.success'),
        },
        async () => {
          await api(`/api/questions/${id}`, { method: 'DELETE' });
          if (qmExam) await loadQuestions(qmExam.id);
        },
      );
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const clearQuestions = async () => {
    if (!qmExam) return;
    if (!(await confirmDialog({ title: t('common.delete'), message: t('admin.clearQuestionsConfirm'), danger: true, confirmText: t('common.delete') }))) return;
    try {
      await run(
        {
          key: `exam:clear-questions:${qmExam.id}`,
          label: t('admin.clearQuestions'),
          kind: 'delete',
          successMessage: t('admin.clearQuestionsDone'),
        },
        async () => {
          await api(`/api/exams/${qmExam.id}/questions`, { method: 'DELETE' });
          await loadQuestions(qmExam.id);
          await load();
        },
      );
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const courseName = (id: number | null) => {
    const c = courses.find((x) => x.id === id);
    return c ? (lang === 'ar' ? c.title : c.titleEn) : '—';
  };

  return (
    <div className="space-y-5">
      <AdminPageHeader
        icon="📝"
        title={t('admin.exams')}
        action={
          <button onClick={openExam} className="btn-fire w-full rounded-xl px-4 py-2.5 text-sm font-bold text-white sm:w-auto">
            + {t('admin.addExam')}
          </button>
        }
      />

      {error && <div className="rounded-xl border border-fire-500/40 bg-fire-950/40 px-4 py-3 text-sm text-fire-300">{error}</div>}

      {loading ? (
        <p className="text-gray-400">{t('common.loading')}</p>
      ) : exams.length === 0 ? (
        <p className="rounded-2xl border border-ink-600 bg-ink-900 p-8 text-center text-gray-400">{t('admin.noData')}</p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 grid-cols-admin-mobile">
          {exams.map((e, i) => (
            <motion.div key={e.id} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.03 }} className="card-fire rounded-2xl p-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <div className="truncate font-bold">{lang === 'ar' ? e.title : e.titleEn}</div>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-gray-500">
                    <GradeBadge grade={e.grade} />
                    <span className="truncate max-w-[200px] sm:max-w-none">
                      {courseName(e.courseId)} · {e.questionsCount ?? 0} {t('admin.questions')} · {t('admin.passingScore')} {e.passingScore}%
                    </span>
                    {!!e.allowRetake && <span className="rounded-full bg-amber-500/15 px-2 py-0.5 font-bold text-amber-300">↻ {t('admin.allowRetake')}</span>}
                  {e.isHidden && <span className="rounded-full bg-amber-500/15 px-2 py-0.5 font-bold text-amber-300">🔒 مخفي</span>}
                  {e.createdAt && (
                    <span className="rounded-full bg-gray-700/50 px-2 py-0.5 font-bold text-gray-300 text-xs">
                      📅 {new Date(e.createdAt).toLocaleDateString('ar-EG', { year: 'numeric', month: 'short', day: 'numeric' })}
                    </span>
                  )}
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-2 sm:flex sm:shrink-0">
                  <button onClick={() => openQuestions(e)} className="btn-ghost-fire rounded-lg px-2 py-2.5 text-xs font-bold sm:px-3 sm:py-1 touch-target">
                    {t('admin.questions')}
                  </button>
                  <button onClick={() => openImport(e)} className="btn-ghost-fire rounded-lg px-2 py-2.5 text-xs font-bold sm:px-3 sm:py-1 touch-target">
                    {t('admin.importQuestions')}
                  </button>
                  <button onClick={() => exportQuestions(e)} className="btn-ghost-fire rounded-lg px-2 py-2.5 text-xs font-bold sm:px-3 sm:py-1 touch-target">
                    {t('admin.exportQuestions')}
                  </button>
                  <button onClick={() => editExam(e)} className="btn-ghost-fire rounded-lg px-2 py-2.5 text-xs font-bold sm:px-3 sm:py-1 touch-target">
                    {t('common.edit')}
                  </button>
                  <button onClick={() => toggleHidden(e.id, !e.isHidden)} className="btn-ghost-fire rounded-lg px-2 py-2.5 text-xs font-bold sm:px-3 sm:py-1 touch-target">
                    {e.isHidden ? '👁️ إظهار' : '🔒 إخفاء'}
                  </button>
                  <button onClick={() => removeExam(e.id)} className="rounded-lg border border-fire-500/40 px-2 py-2.5 text-xs font-bold text-fire-300 sm:px-3 sm:py-1 touch-target">
                    {t('common.delete')}
                  </button>
                </div>
              </div>
            </motion.div>
          ))}
        </div>
      )}

      {/* نموذج الامتحان */}
      <Modal open={open} onClose={() => setOpen(false)} title={editing ? t('admin.editExam') : t('admin.addExam')}>
        <form onSubmit={submitExam} className="space-y-4">
          <div>
            <label className="mb-1.5 block text-sm font-semibold text-gray-300">{t('admin.course')} ({t('common.optional')})</label>
            <select className="input-fire w-full rounded-xl px-4 py-2.5" value={form.courseId} onChange={(e) => setForm({ ...form, courseId: Number(e.target.value) })}>
              <option value={0}>—</option>
              {courses.map((c) => (
                <option key={c.id} value={c.id}>
                  {lang === 'ar' ? c.title : c.titleEn}
                </option>
              ))}
            </select>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-sm font-semibold text-gray-300">{t('admin.examTitle')} *</label>
              <input className="input-fire w-full rounded-xl px-4 py-2.5" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-semibold text-gray-300">{t('admin.examTitleEn')}</label>
              <input className="input-fire w-full rounded-xl px-4 py-2.5" dir="ltr" value={form.titleEn} onChange={(e) => setForm({ ...form, titleEn: e.target.value })} />
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-sm font-semibold text-gray-300">{t('admin.passingScore')}</label>
              <input type="number" min={0} max={100} className="input-fire w-full rounded-xl px-4 py-2.5" value={form.passingScore} onChange={(e) => setForm({ ...form, passingScore: Number(e.target.value) })} />
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-semibold text-gray-300">{t('admin.timeLimitMin')}</label>
              <input type="number" min={0} className="input-fire w-full rounded-xl px-4 py-2.5" value={form.timeLimit} onChange={(e) => setForm({ ...form, timeLimit: Number(e.target.value) })} />
            </div>
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-semibold text-gray-300">{t('admin.grade')}</label>
            <GradeSelect value={form.grade} onChange={(v) => setForm({ ...form, grade: v })} />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-semibold text-gray-300">{t('admin.order')}</label>
            <input type="number" className="input-fire w-full rounded-xl px-4 py-2.5" value={form.order} onChange={(e) => setForm({ ...form, order: Number(e.target.value) })} />
          </div>
          <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-ink-600 bg-ink-900 px-4 py-3">
            <input
              type="checkbox"
              checked={form.allowRetake}
              onChange={(e) => setForm({ ...form, allowRetake: e.target.checked })}
              className="h-4 w-4 accent-fire-500"
            />
            <span className="text-sm font-semibold text-gray-300">{t('admin.allowRetake')}</span>
          </label>
          {error && <div className="rounded-xl border border-fire-500/40 bg-fire-950/40 px-4 py-2 text-sm text-fire-300">{error}</div>}
          <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-ink-600 bg-ink-900 px-4 py-3">
            <input
              type="checkbox"
              checked={form.isHidden}
              onChange={(e) => setForm({ ...form, isHidden: e.target.checked })}
              className="h-4 w-4 accent-fire-500"
            />
            <span className="text-sm font-semibold text-gray-300">
              {form.isHidden ? '🔒 إخفاء الامتحان عن الطلاب' : '👁️ إظهار الامتحان للطلاب'}
            </span>
          </label>
          <button type="submit" className="btn-fire w-full rounded-xl px-4 py-2.5 font-bold text-white">
            {t('common.save')}
          </button>
        </form>
      </Modal>

      {/* مدير الأسئلة */}
      <Modal open={!!qmExam} onClose={() => setQmExam(null)} title={qmExam ? `${t('admin.questions')} — ${lang === 'ar' ? qmExam.title : qmExam.titleEn}` : ''}>
        {questions.some((question) => question.type === 'essay') && (
          <p className="mb-4 rounded-xl border border-amber-500/20 bg-amber-500/5 px-4 py-2 text-sm font-bold text-amber-300">
            {t('exam.essaySection')}: {questions.filter((question) => question.type === 'essay').reduce((sum, question) => sum + question.points, 0)} {t('admin.maxPoints')}
          </p>
        )}
        <div className="mb-4 flex items-center justify-end gap-2">
          {!!qmExam?.isHidden && questions.length > 0 && (
            <button onClick={clearQuestions} className="rounded-xl border border-fire-500/40 px-3 py-2 text-xs font-bold text-fire-300">
              {t('admin.clearQuestions')}
            </button>
          )}
          <button onClick={openNewQ} className="btn-fire rounded-xl px-4 py-2 text-sm font-bold text-white">
            + {t('admin.addQuestion')}
          </button>
        </div>
        {questions.length === 0 ? (
          <p className="rounded-xl bg-ink-900 p-6 text-center text-gray-400">{t('admin.noData')}</p>
        ) : (
          <div className="space-y-3">
            {questions.map((q, i) => (
              <div key={q.id} className="rounded-xl border border-ink-600 bg-ink-900 p-4">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <p className="font-bold">
                      {i + 1}. {q.text}
                      <span className="ms-2 inline-block rounded bg-ink-700 px-2 py-0.5 text-xs font-bold text-gray-300">
                        {q.type === 'essay' ? t('admin.essayQuestion') : t('admin.mcqQuestion')}
                      </span>
                      {q.type === 'essay' && (
                        <span className="ms-2 inline-block rounded bg-amber-500/15 px-2 py-0.5 text-xs font-bold text-amber-300">
                          {q.points} {t('admin.maxPoints')}
                        </span>
                      )}
                      {q.type === 'mcq' && q.correctIndex < 0 && (
                        <span className="ml-2 inline-block rounded bg-amber-500/15 px-2 py-0.5 text-xs font-bold text-amber-300">
                          {t('admin.questionNoAnswer')}
                        </span>
                      )}
                    </p>
                    {q.type === 'mcq' && <div className="mt-1.5 space-y-0.5 text-sm text-gray-400">
                      {q.options.map((o, oi) => (
                        <div key={oi}>
                          {String.fromCharCode(65 + oi)}. {o.text} {oi === q.correctIndex && <span className="text-emerald-400">✓</span>}
                        </div>
                      ))}
                    </div>}
                  </div>
                  <div className="flex gap-2 sm:shrink-0">
                    <button onClick={() => editQ(q)} className="btn-ghost-fire flex-1 rounded-lg px-3 py-2.5 text-xs font-bold sm:flex-none sm:py-1">
                      {t('common.edit')}
                    </button>
                    <button onClick={() => removeQ(q.id)} className="flex-1 rounded-lg border border-fire-500/40 px-3 py-2.5 text-xs font-bold text-fire-300 sm:flex-none sm:py-1">
                      {t('common.delete')}
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </Modal>

      {/* نموذج السؤال */}
      <Modal open={qOpen} onClose={() => setQOpen(false)} title={qEditing ? t('common.edit') : t('admin.addQuestion')}>
        <form onSubmit={submitQ} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-sm font-semibold text-gray-300">{t('admin.questionType')}</label>
              <select
                className="input-fire w-full rounded-xl px-4 py-2.5"
                value={qForm.type}
                onChange={(e) => setQForm((current) => {
                  const type = e.target.value === 'essay' ? 'essay' : 'mcq';
                  const hasOptions = current.options.length > 0;
                  return {
                    ...current,
                    type,
                    // عند التبديل إلى مقالي، نمسح الخيارات — عند التبديل إلى MCQ نعيد تعيينها إذا كانت فارغة
                    options: type === 'mcq' ? (hasOptions ? current.options : ['', '', '', '']) : [],
                    optionsEn: type === 'mcq' ? (hasOptions ? current.optionsEn : ['', '', '', '']) : [],
                    correctIndex: type === 'mcq' && current.correctIndex < 0 ? 0 : current.correctIndex,
                  };
                })}
              >
                <option value="mcq">{t('admin.mcqQuestion')}</option>
                <option value="essay">{t('admin.essayQuestion')}</option>
              </select>
            </div>
            {qForm.type === 'essay' && (
              <div>
                <label className="mb-1.5 block text-sm font-semibold text-gray-300">{t('admin.maxPoints')}</label>
                <input
                  type="number"
                  min={1}
                  step={1}
                  className="input-fire w-full rounded-xl px-4 py-2.5"
                  value={qForm.points}
                  onChange={(e) => setQForm({ ...qForm, points: Number(e.target.value) })}
                />
              </div>
            )}
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-sm font-semibold text-gray-300">{t('admin.questionText')} *</label>
              <textarea className="input-fire w-full rounded-xl px-4 py-2.5" rows={2} value={qForm.text} onChange={(e) => setQForm({ ...qForm, text: e.target.value })} />
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-semibold text-gray-300">{t('admin.questionTextEn')}</label>
              <textarea className="input-fire w-full rounded-xl px-4 py-2.5" dir="ltr" rows={2} value={qForm.textEn} onChange={(e) => setQForm({ ...qForm, textEn: e.target.value })} />
            </div>
          </div>
          {qForm.type === 'mcq' && qForm.options.map((_, i) => (
            <div key={i} className="grid grid-cols-[30px_1fr] gap-2">
              <span className="flex items-center justify-center rounded-lg bg-ink-700 text-sm font-black text-gray-300">{String.fromCharCode(65 + i)}</span>
              <div className="grid gap-2 sm:grid-cols-2">
                <input className="input-fire rounded-xl px-3 py-2 text-sm" placeholder={t('admin.optionText', { n: i + 1 })} value={qForm.options[i]} onChange={(e) => setQForm({ ...qForm, options: qForm.options.map((o, oi) => (oi === i ? e.target.value : o)) })} />
                <input className="input-fire rounded-xl px-3 py-2 text-sm" dir="ltr" placeholder={t('admin.optionTextEn', { n: i + 1 })} value={qForm.optionsEn[i]} onChange={(e) => setQForm({ ...qForm, optionsEn: qForm.optionsEn.map((o, oi) => (oi === i ? e.target.value : o)) })} />
              </div>
            </div>
          ))}
          {qForm.type === 'mcq' && <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-sm font-semibold text-gray-300">{t('admin.questionExplanation')}</label>
              <textarea className="input-fire w-full rounded-xl px-4 py-2.5" rows={2} value={qForm.explanation} onChange={(e) => setQForm({ ...qForm, explanation: e.target.value })} placeholder={t('admin.explanationPlaceholder')} />
            </div>
            <div>
              <label className="mb-1.5 block text-sm font-semibold text-gray-300">{t('admin.questionExplanationEn')}</label>
              <textarea className="input-fire w-full rounded-xl px-4 py-2.5" dir="ltr" rows={2} value={qForm.explanationEn} onChange={(e) => setQForm({ ...qForm, explanationEn: e.target.value })} placeholder={t('admin.explanationPlaceholderEn')} />
            </div>
          </div>}
          {qForm.type === 'mcq' && <div>
            <label className="mb-1.5 block text-sm font-semibold text-gray-300">{t('admin.correctOption')} *</label>
            <select className="input-fire w-full rounded-xl px-4 py-2.5" value={qForm.correctIndex} onChange={(e) => setQForm({ ...qForm, correctIndex: Number(e.target.value) })}>
              {qForm.options.map((_, i) => (
                <option key={i} value={i}>
                  {String.fromCharCode(65 + i)}
                </option>
              ))}
            </select>
          </div>}
          {qError && <div className="rounded-xl border border-fire-500/40 bg-fire-950/40 px-4 py-2 text-sm text-fire-300">{qError}</div>}
          <button type="submit" className="btn-fire w-full rounded-xl px-4 py-2.5 font-bold text-white">
            {t('common.save')}
          </button>
        </form>
      </Modal>

      {/* استيراد أسئلة الامتحان */}
      <Modal
        open={!!importExam}
        onClose={() => setImportExam(null)}
        title={importExam ? `${t('admin.importTitle')} - ${lang === 'ar' ? importExam.title : importExam.titleEn}` : ''}
      >
        <div className="space-y-4">
          <p className="rounded-xl border border-ink-600 bg-ink-900 px-4 py-3 text-sm text-gray-300">
            {t('admin.importHint')}
          </p>
          {importExam && !importExam.isHidden && (
            <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
              {t('admin.importPublishedHint')}
            </p>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex cursor-pointer items-center justify-center rounded-xl border border-ink-600 bg-ink-900 px-4 py-3 text-sm font-bold text-gray-300 hover:border-fire-500/50">
              {t('admin.importFile')}
              <input
                type="file"
                accept=".json,application/json"
                className="hidden"
                onChange={(e) => importFile(e.target.files?.[0])}
              />
            </label>
            <select
              className="input-fire rounded-xl px-4 py-2.5"
              value={importMode}
              onChange={(e) => setImportMode(e.target.value === 'append' ? 'append' : 'replace')}
            >
              <option value="replace">{t('admin.importModeReplace')}</option>
              <option value="append">{t('admin.importModeAppend')}</option>
            </select>
          </div>
          <textarea
            dir="ltr"
            className="input-fire w-full rounded-xl px-4 py-2.5 font-mono text-xs"
            rows={10}
            placeholder='{"questions":[...]}'
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
          />
          <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-amber-500/20 bg-amber-500/5 px-4 py-3">
            <input
              type="checkbox"
              checked={importForce}
              onChange={(e) => setImportForce(e.target.checked)}
              className="h-4 w-4 accent-fire-500"
            />
            <span className="text-sm font-semibold text-amber-200">{t('admin.importForce')}</span>
          </label>
          {importError && <div className="rounded-xl border border-fire-500/40 bg-fire-950/40 px-4 py-2 text-sm text-fire-300">{importError}</div>}
          {importReport && (
            <div className="space-y-2 rounded-xl border border-ink-600 bg-ink-900 p-4 text-sm">
              <div className="flex flex-wrap gap-2 text-xs font-bold">
                <span className="rounded-full bg-ink-700 px-2 py-1">{t('admin.importExpected')}: {importReport.total}</span>
                <span className="rounded-full bg-emerald-500/15 px-2 py-1 text-emerald-300">{t('admin.importAnswered')}: {importReport.answered}</span>
                {importReport.unanswered > 0 && (
                  <span className="rounded-full bg-amber-500/15 px-2 py-1 text-amber-300">{t('admin.importUnanswered')}: {importReport.unanswered}</span>
                )}
                {!!importReport.duplicateText && (
                  <span className="rounded-full bg-amber-500/15 px-2 py-1 text-amber-300">{t('admin.importWarnings')}: {importReport.duplicateText}</span>
                )}
              </div>
              {importReport.errors.length > 0 ? (
                <div>
                  <p className="mb-1 font-bold text-fire-300">{t('admin.importErrors')} ({importReport.errors.length})</p>
                  <ul className="max-h-40 space-y-1 overflow-auto text-xs text-fire-200">
                    {importReport.errors.slice(0, 30).map((issue, index) => (
                      <li key={index}>[{issue.index}] {issue.field}: {issue.message}</li>
                    ))}
                  </ul>
                </div>
              ) : (
                <p className="font-bold text-emerald-300">{t('admin.importOk')}</p>
              )}
              {importReport.warnings.length > 0 && (
                <details className="text-xs text-amber-200">
                  <summary className="cursor-pointer font-bold">{t('admin.importWarnings')} ({importReport.warnings.length})</summary>
                  <ul className="mt-1 max-h-32 space-y-1 overflow-auto">
                    {importReport.warnings.slice(0, 30).map((issue, index) => (
                      <li key={index}>[{issue.index}] {issue.field}: {issue.message}</li>
                    ))}
                  </ul>
                </details>
              )}
              {importReport.result && (
                <p className="font-bold text-emerald-300">{t('admin.importDone', { count: importReport.result.questionsCount })}</p>
              )}
            </div>
          )}
          <div className="grid gap-2 sm:grid-cols-2">
            <button
              type="button"
              disabled={importBusy || !importText.trim()}
              onClick={() => runImport(true)}
              className="btn-ghost-fire rounded-xl px-4 py-2.5 text-sm font-bold disabled:opacity-50"
            >
              {t('admin.importDryRun')}
            </button>
            <button
              type="button"
              disabled={importBusy || !importText.trim()}
              onClick={() => runImport(false)}
              className="btn-fire rounded-xl px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50"
            >
              {importBusy ? t('common.loading') : t('admin.importRun')}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
