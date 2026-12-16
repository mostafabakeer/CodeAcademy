# استيراد أسئلة الامتحانات (Exam Import)

هذا المسار يضيف طريقة آمنة وسريعة لإضافة أسئلة امتحان كاملة دفعة واحدة، بدل إدخالها سؤالًا-بسؤال من لوحة الأدمن.

## المكوّنات

| المكوّن | الملف | الوظيفة |
|---|---|---|
| Migration | `supabase/migrations/028_exam_question_import.sql` | دوال `replace_exam_questions` و`delete_exam_questions` داخل معاملة واحدة (ذرّية). |
| Validator | `supabase/functions/_shared/examImport.ts` | تطبيع/تحقق موحّد للأسئلة (خيارات، إجابة، ترتيب، تكرار). |
| API | `supabase/functions/api/index.ts` | `POST /exams/:id/questions/import` و`DELETE /exams/:id/questions` + حارس النشر. |
| CLI | `scripts/exam-import/import-exam.mjs` | فحص → استيراد → تحقق → نشر من سطر الأوامر. |
| UI | `client/src/pages/admin/ExamsAdmin.tsx` | استيراد/تصدير من لوحة الأدمن مع معاينة وتقرير. |

## صيغة الملف

مصفوفة أسئلة مباشرة، أو كائن يحتوي `exam` و`questions`:

```json
{
  "exam": {
    "title": "امتحان الوحدة الأولى",
    "titleEn": "",
    "courseId": 2,
    "grade": "bac2",
    "passingScore": 70,
    "timeLimit": 40,
    "allowRetake": true
  },
  "questions": [
    {
      "order": 1,
      "type": "mcq",
      "points": 1,
      "text": "نص السؤال",
      "textEn": "",
      "options": [
        { "text": "أ", "textEn": "" },
        { "text": "ب", "textEn": "" },
        { "text": "ج", "textEn": "" },
        { "text": "د", "textEn": "" }
      ],
      "correctIndex": 2,
      "explanation": "",
      "explanationEn": ""
    }
  ]
}
```

- `options` تُقبل ككائنات `{text, textEn}` أو كنصوص قديمة (تُحوَّل تلقائيًا مع تحذير).
- تُقبل أيضًا الصيغة المختصرة القديمة `{ "t": "...", "o": ["..."], "c": 1 }` مباشرة.
- `correctIndex` يبدأ من 0. في وضع `strict` (الافتراضي) لا يُقبل `-1`.
- `order` اختياري؛ لو حُذف أو تكرر يُعاد ترقيمه تلقائيًا 1..N.
- الحد الأقصى الافتراضي 500 سؤال في الدفعة.

## CLI

```bash
# فحص فقط بدون كتابة
node scripts/exam-import/import-exam.mjs --file payload.json --exam 54 --dry-run

# استبدال أسئلة امتحان مخفي ثم نشر
node scripts/exam-import/import-exam.mjs --file payload.json --exam 54 --mode replace --publish

# إنشاء امتحان جديد (مخفي) واستيراد أسئلته ثم نشره
node scripts/exam-import/import-exam.mjs --file payload.json --create \
  --title "امتحان الوحدة الأولى" --course 2 --grade bac2 --passing 70 --time 40 --publish
```

المتغيرات: `DRCODE_API` (افتراضي `https://codeacademy2.drcode.workers.dev/api`) و`DRCODE_TOKEN`.

> الأفضل دائمًا: إنشاء/إبقاء الامتحان **مخفيًا** → استيراد → تحقق → نشر. حارس النشر يمنع إظهار امتحان بلا أسئلة أو بأسئلة ناقصة.

## API

### `POST /exams/:id/questions/import`

```json
{
  "mode": "replace",
  "dryRun": true,
  "strict": true,
  "expectedCount": 80,
  "force": false,
  "questions": [ ... ]
}
```

- `dryRun: true` يرجع تقريرًا فقط (`report`) بدون كتابة.
- `replace` يستبدل كل الأسئلة ذريًّا، و`append` يضيف بعد الموجود.
- يرفض `replace` لامتحان منشور أو له محاولات إلا مع `force: true`.
- يرجع `400` مع `code: "IMPORT_INVALID"` وتقرير مفصّل عند وجود أخطاء.

### `DELETE /exams/:id/questions`

يحذف كل أسئلة الامتحان (يتطلب أن يكون مخفيًا أو `?force=1`).

## حارس النشر

عند محاولة إظهار امتحان (`toggle-hidden` أو `PUT /exams/:id` بحالة غير مخفية):

- بلا أسئلة → `PUBLISH_EMPTY`.
- يوجد سؤال MCQ بلا إجابة صحيحة أو خيارات ناقصة → `PUBLISH_INVALID` مع تقرير.

هذا يمنع إرسال إشعار Push لامتحان مكسور.

## ملاحظات

- الاستيراد لا يعتمد على نص السؤال كهوية؛ الترتيب هو `order` ويُعاد ترقيمه، لذا تكرار النص بين نماذج الكتاب آمن.
- التكرار التام (نفس النص + نفس الخيارات + نفس الإجابة) يظهر كتحذير مع عدّاد، لأن كتب التقييمات قد تعيد السؤال نفسه بين النماذج.
- إعادة تشغيل نفس الملف بوضع `replace` آمنة ونتيجتها نفسها (idempotent).
