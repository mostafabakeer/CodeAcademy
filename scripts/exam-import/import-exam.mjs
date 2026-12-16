#!/usr/bin/env node
/**
 * استيراد أسئلة امتحان دفعة واحدة (فحص → استيراد → تحقق → نشر).
 *
 * أمثلة:
 *   node scripts/exam-import/import-exam.mjs --file payload.json --exam 54 --dry-run
 *   node scripts/exam-import/import-exam.mjs --file payload.json --exam 54 --mode replace --publish
 *   node scripts/exam-import/import-exam.mjs --file payload.json --create --title "امتحان الوحدة الأولى" \
 *     --course 2 --grade bac2 --passing 70 --time 40 --publish
 *
 * المتغيرات البيئية:
 *   DRCODE_API    عنوان الـ API (افتراضي: https://codeacademy2.drcode.workers.dev/api)
 *   DRCODE_TOKEN  توكن الأدمن (أو مرّر --token)
 */

import { readFile } from 'node:fs/promises';

const DEFAULT_API = 'https://codeacademy2.drcode.workers.dev/api';

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) {
      args._.push(token);
      continue;
    }
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith('--')) {
      args[key] = next;
      i += 1;
    } else {
      args[key] = true;
    }
  }
  return args;
}

function usage() {
  console.log(`
Usage:
  node scripts/exam-import/import-exam.mjs --file <payload.json> [options]

Options:
  --api <url>          API base (default: ${DEFAULT_API})
  --token <jwt>        Admin token (default: env DRCODE_TOKEN)
  --exam <id>          Existing exam id (required unless --create)
  --file <path>        JSON payload: questions array or { exam, questions }
  --mode <replace|append>   Default: replace
  --dry-run            Validate only, no writes
  --expected <n>       Expected question count (default: payload length)
  --force              Allow replacing a published exam / an exam with attempts
  --publish            Unhide the exam after import + verification
  --create             Create a new exam first (hidden by default)
  --title <text>       Exam title (with --create)
  --title-en <text>    Exam title (English)
  --course <id>        Course id
  --grade <grade>      Grade (default: bac2)
  --passing <0-100>    Passing score (default: 70)
  --time <minutes>     Time limit in minutes (default: 0 = none)
  --retake             Allow retake
  --visible            Create visible (default: hidden)
`);
}

function fail(message, details) {
  console.error(`\n✖ ${message}`);
  if (details) console.error(JSON.stringify(details, null, 2));
  process.exit(1);
}

function printReport(report) {
  if (!report) return;
  console.log('\n— تقرير الفحص —');
  console.log(`  إجمالي: ${report.total ?? 0} | MCQ: ${report.mcq ?? 0} | مقالي: ${report.essay ?? 0}`);
  console.log(`  بإجابة: ${report.answered ?? 0} | بلا إجابة: ${report.unanswered ?? 0}`);
  if (report.optionCounts) console.log(`  توزيع عدد الخيارات: ${JSON.stringify(report.optionCounts)}`);
  if (report.duplicateExact) console.log(`  تكرار تام: ${report.duplicateExact}`);
  if (report.duplicateText) console.log(`  نص مكرر (تحذير): ${report.duplicateText}`);
  if (report.errors?.length) {
    console.log(`\n  أخطاء (${report.errors.length}):`);
    for (const error of report.errors.slice(0, 40)) {
      console.log(`   - [${error.index}] ${error.field}: ${error.message}`);
    }
    if (report.errors.length > 40) console.log(`   ... و${report.errors.length - 40} خطأ آخر`);
  }
  if (report.warnings?.length) {
    console.log(`\n  تحذيرات (${report.warnings.length}):`);
    for (const warning of report.warnings.slice(0, 20)) {
      console.log(`   - [${warning.index}] ${warning.field}: ${warning.message}`);
    }
    if (report.warnings.length > 20) console.log(`   ... و${report.warnings.length - 20} تحذير آخر`);
  }
}

async function request(api, token, pathname, options = {}) {
  const response = await fetch(`${api}${pathname}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...(options.headers ?? {}),
    },
  });
  const text = await response.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = { raw: text };
  }
  return { response, body };
}

function normalizePayload(raw) {
  if (Array.isArray(raw)) return { exam: null, questions: raw };
  if (raw && typeof raw === 'object' && Array.isArray(raw.questions)) {
    return { exam: raw.exam ?? null, questions: raw.questions };
  }
  fail('صيغة الملف غير صحيحة: توقّع مصفوفة أسئلة أو { questions: [...] }');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || args.h) {
    usage();
    return;
  }

  const api = String(args.api || process.env.DRCODE_API || DEFAULT_API).replace(/\/+$/, '');
  const token = String(args.token || process.env.DRCODE_TOKEN || '').trim();
  if (!token) fail('التوكن مطلوب: مرّر --token أو اضبط DRCODE_TOKEN');

  if (!args.file) fail('مرّر --file <payload.json>');
  const raw = JSON.parse(await readFile(String(args.file), 'utf8'));
  const payload = normalizePayload(raw);
  const meta = { ...(payload.exam ?? {}) };

  const mode = args.mode === 'append' ? 'append' : 'replace';
  const dryRun = args['dry-run'] === true;
  const force = args.force === true;
  const publish = args.publish === true;
  const expected = args.expected !== undefined ? Number(args.expected) : payload.questions.length;

  let examId = args.exam !== undefined ? Number(args.exam) : null;
  let createdForDryRun = false;

  if (args.create) {
    const title = String(args.title || meta.title || '').trim();
    if (!title) fail('--create يحتاج --title');
    const body = {
      title,
      titleEn: String(args['title-en'] || meta.titleEn || ''),
      courseId: args.course !== undefined ? Number(args.course) : (meta.courseId ? Number(meta.courseId) : null),
      grade: String(args.grade || meta.grade || 'bac2'),
      passingScore: args.passing !== undefined ? Number(args.passing) : Number(meta.passingScore ?? 70),
      timeLimit: args.time !== undefined ? Number(args.time) : (meta.timeLimit ? Number(meta.timeLimit) : null),
      allowRetake: args.retake === true || !!meta.allowRetake,
      isHidden: args.visible !== true,
      order: Number(meta.order ?? 0),
    };
    const { response, body: created } = await request(api, token, '/exams', {
      method: 'POST',
      body: JSON.stringify(body),
    });
    if (!response.ok) fail(`فشل إنشاء الامتحان (${response.status})`, created);
    examId = Number(created?.exam?.id);
    createdForDryRun = dryRun;
    console.log(`✔ أُنشئ الامتحان #${examId} (${body.isHidden ? 'مخفي' : 'ظاهر'})`);
  }

  if (!examId || !Number.isInteger(examId)) fail('مرّر --exam <id> أو استخدم --create');

  async function cleanupTempExam() {
    if (!createdForDryRun || !examId) return;
    const { response } = await request(api, token, `/exams/${examId}`, { method: 'DELETE' });
    console.log(response.ok ? `✔ حُذف الامتحان المؤقت #${examId}` : `⚠ تعذّر حذف الامتحان المؤقت #${examId} — احذفه يدويًا.`);
    createdForDryRun = false;
  }

  const importBody = {
    questions: payload.questions,
    mode,
    strict: true,
    expectedCount: Number.isInteger(expected) ? expected : undefined,
    force,
  };

  const { response: dryResponse, body: dryBody } = await request(api, token, `/exams/${examId}/questions/import`, {
    method: 'POST',
    body: JSON.stringify({ ...importBody, dryRun: true }),
  });
  printReport(dryBody?.report);
  if (!dryResponse.ok) {
    await cleanupTempExam();
    fail(`الفحص فشل (${dryResponse.status}): ${dryBody?.error ?? ''}`, dryBody);
  }

  if (dryRun) {
    await cleanupTempExam();
    console.log('\n✔ الفحص سليم (dry-run). لم تُكتب أي بيانات دائمة.');
    return;
  }

  const { response: importResponse, body: importBodyResult } = await request(api, token, `/exams/${examId}/questions/import`, {
    method: 'POST',
    body: JSON.stringify({ ...importBody, dryRun: false }),
  });
  if (!importResponse.ok) fail(`الاستيراد فشل (${importResponse.status}): ${importBodyResult?.error ?? ''}`, importBodyResult);
  console.log(`✔ تم استيراد ${importBodyResult?.result?.questionsCount ?? payload.questions.length} سؤالًا`);

  // تحقق مستقل بعد الكتابة.
  const { response: verifyResponse, body: verifyBody } = await request(api, token, `/admin/exams/${examId}/questions`);
  if (!verifyResponse.ok) fail(`تعذّر التحقق (${verifyResponse.status})`, verifyBody);
  const questions = verifyBody?.questions ?? [];
  const orderOk = questions.every((question, index) => Number(question.order) === index + 1);
  const optionsOk = questions.every((question) => question.type !== 'mcq' || (Array.isArray(question.options) && question.options.length >= 2));
  const answersOk = questions.every((question) => question.type !== 'mcq' || (Number.isInteger(question.correctIndex) && question.correctIndex >= 0));
  console.log(`  تحقق: العدد=${questions.length} | الترتيب=${orderOk ? 'سليم' : 'غير متصل'} | الخيارات=${optionsOk ? 'سليمة' : 'ناقصة'} | الإجابات=${answersOk ? 'مكتملة' : 'ناقصة'}`);
  if (!orderOk || !optionsOk || !answersOk || questions.length !== payload.questions.length) {
    fail('التحقق بعد الاستيراد لم يمر — راجع الامتحان يدويًا');
  }

  if (publish) {
    // لا نستدعي toggle-hidden على امتحان ظاهر بالفعل: هذا كان يمسح published_at.
    const { response: examResponse, body: examBody } = await request(api, token, `/exams/${examId}`);
    if (examResponse.ok && examBody?.exam?.isHidden === false) {
      console.log(`ℹ الامتحان #${examId} ظاهر بالفعل — لا حاجة لإعادة النشر.`);
    } else {
      const { response: publishResponse, body: publishBody } = await request(api, token, `/exams/${examId}/toggle-hidden`, {
        method: 'POST',
        body: JSON.stringify({ isHidden: false }),
      });
      if (!publishResponse.ok) fail(`فشل النشر (${publishResponse.status}): ${publishBody?.error ?? ''}`, publishBody);
      console.log(`✔ تم نشر الامتحان #${examId} للطلاب`);
    }
  } else {
    console.log(`ℹ الامتحان #${examId} ما زال مخفيًا. للنشر: أضف --publish أو استخدم زر الإظهار في الأدمن.`);
  }

  console.log('\n✔ اكتمل الاستيراد بنجاح.');
}

main().catch((error) => fail(error?.message ?? String(error)));
