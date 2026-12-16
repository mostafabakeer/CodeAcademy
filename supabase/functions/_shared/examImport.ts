/**
 * التحقق من دفعة أسئلة الامتحان قبل حفظها.
 *
 * يُستخدم من:
 *  - POST /exams/:id/questions/import  (dry-run + الحفظ)
 *  - حارس النشر (toggle-hidden / PUT /exams/:id)
 *
 * يعالج المشاكل القديمة:
 *  - قبول الخيارات كنصوص أو كائنات {text, textEn} مع تطبيع موحّد.
 *  - رفض correctIndex خارج النطاق بدل رسالة عامة.
 *  - ترقيم order تلقائيًا 1..N بدون فجوات أو تكرار.
 *  - كشف تكرار النص (تحذير) والتكرار التام (تحذير مع عدّاد).
 */

export interface ExamImportOption {
  text: string;
  textEn: string;
}

export interface ExamImportQuestion {
  type: 'mcq' | 'essay';
  points: number;
  text: string;
  textEn: string;
  options: ExamImportOption[];
  correctIndex: number;
  image: string;
  explanation: string;
  explanationEn: string;
  order: number;
}

export interface ExamImportIssue {
  /** -1 للمشاكل العامة على مستوى الدفعة. */
  index: number;
  field: string;
  message: string;
}

export interface ExamImportStats {
  total: number;
  mcq: number;
  essay: number;
  answered: number;
  unanswered: number;
  optionCounts: Record<string, number>;
  duplicateExact: number;
  duplicateText: number;
}

export interface ExamImportResult {
  ok: boolean;
  questions: ExamImportQuestion[];
  errors: ExamImportIssue[];
  warnings: ExamImportIssue[];
  stats: ExamImportStats;
}

export interface ExamImportOptions {
  /** strict = جاهز للنشر: يمنع correctIndex = -1 ويشترط اكتمال البيانات. */
  strict?: boolean;
  /** عدد الأسئلة المتوقع (اختياري). */
  expectedCount?: number;
  /** فحص التكرار (يُعطَّل في حارس النشر للامتحانات القديمة). */
  checkDuplicates?: boolean;
  /** الحد الأقصى لعدد الأسئلة في الدفعة. */
  maxQuestions?: number;
}

const DEFAULT_MAX_QUESTIONS = 500;

function asString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function issue(index: number, field: string, message: string): ExamImportIssue {
  return { index, field, message };
}

function emptyStats(): ExamImportStats {
  return {
    total: 0,
    mcq: 0,
    essay: 0,
    answered: 0,
    unanswered: 0,
    optionCounts: {},
    duplicateExact: 0,
    duplicateText: 0,
  };
}

/**
 * يطبّع سؤالًا واحدًا ويعيده مع مشاكل/تحذيرات.
 * ملاحظة: لا يرمي استثناءات؛ كل الأخطاء تُجمع في المصفوفات.
 */
function normalizeQuestion(
  raw: unknown,
  index: number,
  strict: boolean,
  errors: ExamImportIssue[],
  warnings: ExamImportIssue[],
): ExamImportQuestion | null {
  if (!isRecord(raw)) {
    errors.push(issue(index, 'question', 'السؤال يجب أن يكون كائنًا (JSON object)'));
    return null;
  }

  const text = asString(raw.text ?? raw.t);
  if (!text) {
    errors.push(issue(index, 'text', 'نص السؤال مطلوب'));
  }

  const rawType = raw.type === undefined || raw.type === null || raw.type === '' ? 'mcq' : raw.type;
  if (rawType !== 'mcq' && rawType !== 'essay') {
    errors.push(issue(index, 'type', 'نوع السؤال يجب أن يكون mcq أو essay'));
    return null;
  }
  const type = rawType as 'mcq' | 'essay';

  const rawPoints = raw.points === undefined || raw.points === null || raw.points === '' ? 1 : Number(raw.points);
  if (!Number.isInteger(rawPoints) || rawPoints <= 0) {
    errors.push(issue(index, 'points', 'الدرجة يجب أن تكون عددًا صحيحًا أكبر من صفر'));
  }

  let options: ExamImportOption[] = [];
  if (type === 'mcq') {
    // توافق مع الصيغة القديمة المختصرة: { t, o, c }.
    const rawOptions = raw.options ?? raw.o;
    if (!Array.isArray(rawOptions)) {
      errors.push(issue(index, 'options', 'الخيارات مطلوبة لسؤال الاختيار من متعدد'));
    } else {
      let hadStringOptions = false;
      options = rawOptions.map((option, optionIndex): ExamImportOption => {
        if (typeof option === 'string') {
          // توافق مع الصيغة القديمة: نص فقط.
          hadStringOptions = true;
          return { text: option.trim(), textEn: '' };
        }
        if (!isRecord(option)) {
          errors.push(issue(index, `options[${optionIndex}]`, 'الخيار يجب أن يكون نصًا أو كائنًا {text, textEn}'));
          return { text: '', textEn: '' };
        }
        const optionText = asString(option.text);
        if (!optionText) {
          errors.push(issue(index, `options[${optionIndex}].text`, 'نص الخيار مطلوب'));
        }
        return { text: optionText, textEn: asString(option.textEn) };
      });

      if (hadStringOptions) {
        warnings.push(issue(index, 'options', 'خيارات نصية قديمة — تم تحويلها إلى {text, textEn}'));
      }

      if (options.length < 2) {
        errors.push(issue(index, 'options', 'يجب أن يحتوي السؤال على خيارين على الأقل'));
      }
      if (options.length !== 4) {
        warnings.push(issue(index, 'options', `عدد الخيارات ${options.length} (المعتاد 4)`));
      }
      options.forEach((option, optionIndex) => {
        if (!option.text) {
          // سبق تسجيل خطأ محدد أعلاه، لكن نضمن عدم وجود خيار فارغ صامت.
          if (!errors.some((e) => e.index === index && e.field === `options[${optionIndex}].text`)) {
            errors.push(issue(index, `options[${optionIndex}].text`, 'نص الخيار مطلوب'));
          }
        }
      });
    }
  }

  // توافق مع الصيغة القديمة: c بدل correctIndex.
  const rawCorrectValue = raw.correctIndex ?? raw.c;
  const rawCorrect = rawCorrectValue === undefined || rawCorrectValue === null || rawCorrectValue === ''
    ? -1
    : Number(rawCorrectValue);

  if (type === 'mcq') {
    if (!Number.isInteger(rawCorrect)) {
      errors.push(issue(index, 'correctIndex', 'الإجابة الصحيحة يجب أن تكون رقم خيار صحيحًا'));
    } else if (rawCorrect < -1 || rawCorrect >= options.length) {
      errors.push(issue(index, 'correctIndex', `الإجابة الصحيحة خارج النطاق (0..${Math.max(options.length - 1, 0)})`));
    } else if (strict && rawCorrect < 0) {
      errors.push(issue(index, 'correctIndex', 'سؤال بلا إجابة صحيحة — غير مسموح عند النشر/الاستيراد الصارم'));
    }
  }

  const rawOrder = raw.order === undefined || raw.order === null || raw.order === '' ? index + 1 : Number(raw.order);
  if (!Number.isInteger(rawOrder) || rawOrder < 0) {
    warnings.push(issue(index, 'order', 'ترتيب غير صالح — سيُعاد ترقيمه تلقائيًا'));
  }

  return {
    type,
    points: Number.isInteger(rawPoints) && rawPoints > 0 ? rawPoints : 1,
    text,
    textEn: asString(raw.textEn),
    options,
    correctIndex: type === 'essay' ? -1 : (Number.isInteger(rawCorrect) ? rawCorrect : -1),
    image: asString(raw.image),
    explanation: asString(raw.explanation),
    explanationEn: asString(raw.explanationEn),
    order: Number.isInteger(rawOrder) && rawOrder >= 0 ? rawOrder : index + 1,
  };
}

function duplicateKey(question: ExamImportQuestion): string {
  const optionsKey = question.options.map((option) => option.text).join('\u0001');
  return `${question.type}\u0000${question.text}\u0000${optionsKey}\u0000${question.correctIndex}`;
}

export function validateExamQuestions(raw: unknown, options: ExamImportOptions = {}): ExamImportResult {
  const strict = options.strict !== false;
  const checkDuplicates = options.checkDuplicates !== false;
  const maxQuestions = options.maxQuestions ?? DEFAULT_MAX_QUESTIONS;
  const errors: ExamImportIssue[] = [];
  const warnings: ExamImportIssue[] = [];
  const stats = emptyStats();

  if (!Array.isArray(raw)) {
    errors.push(issue(-1, 'questions', 'البيانات يجب أن تكون مصفوفة أسئلة'));
    return { ok: false, questions: [], errors, warnings, stats };
  }

  if (raw.length === 0) {
    errors.push(issue(-1, 'questions', 'لا توجد أسئلة في الدفعة'));
  }

  if (raw.length > maxQuestions) {
    errors.push(issue(-1, 'questions', `عدد الأسئلة يتجاوز الحد الأقصى (${maxQuestions})`));
  }

  if (options.expectedCount !== undefined && options.expectedCount !== raw.length) {
    errors.push(issue(-1, 'expectedCount', `عدد الأسئلة ${raw.length} لا يطابق العدد المتوقع ${options.expectedCount}`));
  }

  const questions: ExamImportQuestion[] = [];
  raw.forEach((item, index) => {
    const normalized = normalizeQuestion(item, index, strict, errors, warnings);
    if (normalized) questions.push(normalized);
  });

  // ترتيب مستقر حسب order ثم إعادة ترقيم متصل 1..N.
  const withOriginalIndex = questions.map((question, index) => ({ question, index }));
  withOriginalIndex.sort((a, b) => {
    if (a.question.order !== b.question.order) return a.question.order - b.question.order;
    return a.index - b.index;
  });

  const seenOrders = new Map<number, number>();
  withOriginalIndex.forEach(({ question }) => {
    seenOrders.set(question.order, (seenOrders.get(question.order) ?? 0) + 1);
  });
  for (const [order, count] of seenOrders) {
    if (count > 1) {
      warnings.push(issue(-1, 'order', `الترتيب ${order} مكرر ${count} مرات — سيُعاد ترقيمه تلقائيًا`));
    }
  }

  const ordered = withOriginalIndex.map(({ question }, index) => ({ ...question, order: index + 1 }));

  stats.total = ordered.length;
  stats.mcq = ordered.filter((question) => question.type === 'mcq').length;
  stats.essay = ordered.filter((question) => question.type === 'essay').length;
  stats.answered = ordered.filter((question) => question.type === 'essay' || question.correctIndex >= 0).length;
  stats.unanswered = ordered.filter((question) => question.type === 'mcq' && question.correctIndex < 0).length;

  for (const question of ordered) {
    if (question.type !== 'mcq') continue;
    const key = String(question.options.length);
    stats.optionCounts[key] = (stats.optionCounts[key] ?? 0) + 1;
  }

  if (checkDuplicates) {
    const exactKeys = new Map<string, number>();
    const textKeys = new Map<string, number>();

    ordered.forEach((question, index) => {
      const exact = duplicateKey(question);
      const previousExact = exactKeys.get(exact);
      if (previousExact !== undefined) {
        stats.duplicateExact += 1;
        warnings.push(issue(index, 'duplicate', `سؤال مكرر تمامًا مثل السؤال رقم ${previousExact + 1} — تأكد أنه مقصود`));
      } else {
        exactKeys.set(exact, index);
      }

      const textKey = `${question.type}\u0000${question.text}`;
      const previousText = textKeys.get(textKey);
      if (previousText !== undefined) {
        stats.duplicateText += 1;
        warnings.push(issue(index, 'text', `نص مكرر مثل السؤال رقم ${previousText + 1} (قد يكون مقصودًا لنماذج مختلفة)`));
      } else {
        textKeys.set(textKey, index);
      }
    });
  }

  return { ok: errors.length === 0, questions: ordered, errors, warnings, stats };
}
