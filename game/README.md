# عالم دكتور كود — النسخة التجريبية

لعبة تعليمية ثنائية الأبعاد (منظر علوي)، مبنية على:
- **Cloudflare Worker** (`drcode-game`) + **Durable Object** للغرفة والوقت الحقيقي.
- **Supabase B** (مشروع منفصل تمامًا عن موقع الإنتاج) لقاعدة البيانات.
- **Canvas2D + JavaScript (Vite)** للعميل، عربي RTL، ومصمّمة **بالعرض 16:9** (Landscape) مع شاشة «لف الموبايل».

> **ملاحظة مهمة عن الحالة الحالية:** العميل 2D الموجود في `client/` لعبة **فردية محلية** — يحفظ الملف في `localStorage` ويلعب ضد بوتات، ولا يتصل بالـ Worker. سيرفر الـ Worker وقاعدة البيانات ولوحة الأدمن موجودة ومستقلة، وهي أساس نسخة اللعب الجماعي التي ستُوصَل بالعميل لاحقًا.

> الإنتاج (`src/worker.js` + Worker A + Supabase A) **لم يُلمس**. كل شيء هنا معزول.

---

> **الإصدار الحالي: `0.9.0`** — نسخة محلية (لم تُنشَر؛ المنشور يبقى `0.6.0`).

---

## البنية

```
game/
├── client/                 # الواجهة (Vite + Canvas2D)
│   ├── index.html
│   ├── public/             # icon.svg + manifest.webmanifest + sw.js (تخزين دائم)
│   │   └── portraits/      # صور الشخصيات (اختيارية) + README.md بمواصفاتها
│   └── src/
│       ├── main.js         # نقطة الدخول: القائمة، التخصيص، المتجر، البنك
│       ├── style.css
│       └── game/           # محرك اللعبة المحلي (Canvas2D)
│           ├── config.js   # الإصدار + الشخصيات + الاقتصاد + الموازنة
│           ├── render.js   # رسم العالم والتوكن الدائري للشخصيات
│           ├── assets.js   # لودر بورتريهات /portraits/<kit>.png مع بديل برمجي
│           ├── game.js     # الحلقة والمنطق والذكاء للبوتات
│           └── ...         # entities / audio / input / world / ui / utils
├── worker/                 # Cloudflare Worker
│   ├── wrangler.toml       # اسم Worker + ربط Durable Object + assets
│   └── src/
│       ├── index.js        # التوجيه: /ws و /api و /admin و assets
│       ├── room.js         # GameRoom (Durable Object): الجلسات، البنك، الحركة، الطابور، القدرات
│       ├── api.js          # الدخول بالـ PIN، الأسئلة، المتجر، التخصيص، طاقة الإجابات
│       ├── admin.js        # لوحة الأدمن + واجهتها العربية
│       ├── auth.js         # توكن HMAC + تشفير الـ PIN
│       └── db.js           # عميل Supabase REST (service role)
├── db/                     # ترحيلات Supabase بالترتيب
│   ├── 001_game_schema.sql
│   ├── 002_functions.sql
│   ├── 003_ap_economy.sql
│   ├── 004_hardening.sql
│   ├── 005_atomic_answer.sql
│   ├── 006_alerts.sql
│   ├── 007_skins.sql
│   ├── 008_weapons_powers.sql
│   ├── 009_game_settings.sql
│   ├── 010_rpc_kp.sql
│   └── 011_quiz_stats.sql
├── spikes/                 # Spike المحرك (Canvas 2.5D ضد Phaser 3) — القرار: Canvas
│   ├── README.md / report.md
│   ├── assets/             # أطلس البطل (Blender) + الإطارات
│   ├── canvas/ · phaser/   # نسختا المقارنة
│   └── tools/              # سكربتات التوليد والتصيير
└── ASSETS-LICENSES.md      # سجل الأصول والتراخيص
```

---

## التشغيل المحلي

```bash
# الواجهة
cd game/client
npm install
npm run dev          # http://localhost:5173 (يحتاج Worker شغّال على 8787)

# الـ Worker
cd game/worker
npx wrangler dev     # http://localhost:8787
```

`vite.config.js` يوجّه `/api` و `/ws` إلى `http://localhost:8787`.

---

## النشر

```bash
# 1) بناء الواجهة (لازم بعد أي تعديل في client)
cd game/client
npm run build

# 2) نشر الـ Worker مع الأصول
cd game/worker
npx wrangler deploy
```

### الأسرار المطلوبة على الـ Worker

| السر | الوظيفة |
| --- | --- |
| `SUPABASE_URL` | رابط مشروع Supabase B (متغيّر عادي في `wrangler.toml`) |
| `SUPABASE_SERVICE_KEY` | مفتاح service role (سري) |
| `GAME_JWT_SECRET` | توقيع توكن اللاعبين |
| `PIN_PEPPER` | تدعيم تشفير الـ PIN |
| `ADMIN_TOKEN` | توكن لوحة الأدمن |
| `BRIDGE_TOKEN` | جسر الموقع/الأسئلة (إن استُخدم) |

```bash
npx wrangler secret put ADMIN_TOKEN
npx wrangler secret put PIN_PEPPER
# ... إلخ
```

---

## قاعدة البيانات

طبّق الترحيلات بالترتيب على **Supabase B** فقط:

```
db/001_game_schema.sql
db/002_functions.sql
db/003_ap_economy.sql
db/004_hardening.sql     # صلاحيات + PIN + فهارس
db/005_atomic_answer.sql # RPC تسجيل الإجابة في معاملة واحدة
db/006_alerts.sql        # تنبيهات/إشعارات الأدمن
db/007_skins.sql         # أعمدة المظهر
db/008_weapons_powers.sql # 6 أسلحة بأنواع قتال مختلفة
db/009_game_settings.sql # LP/KP/البنك + جدول الإعدادات + أرشيف المواسم
db/010_rpc_kp.sql        # دوال KP الآمنة
db/011_quiz_stats.sql    # إحصائيات الأسئلة
```

كل الجداول والدوال داخل schema اسمه `game`، والصلاحيات مسحوبة من `anon` و `authenticated`.

---

## لوحة الأدمن (Dashboard)

- الرابط: `https://<worker-url>/admin`
- **من لوحة الموقع الأساسي:** زر «🎮 أدمن اللعبة» يفتحها مباشرة. الموقع يتحقق من
  جلسة المشرف ثم يوقّع تذكرة قصيرة العمر (90 ثانية)؛ اللعبة تستبدلها بجلسة أدمن
  تُحفظ في المتصفح **180 يومًا** — فلا كلمة سر بعد أول مرة.
- الدخول المباشر بتوكن `ADMIN_TOKEN` يبقى متاحًا كخيار احتياطي (يُدخل مرة واحدة ويُحفظ محليًا).

**التبويبات الثمانية:**

| التبويب | ما يفعله |
| --- | --- |
| **مباشر** | حالة العالم الآن: المتصلون/السعة، قائمة الانتظار، حالة الحلبة (الوقت المتبقي ونصف القطر)، جدول اللاعبين (المستوى، LP، KP، الكوينز، الصحة، المنطقة، PvP). تحديث تلقائي كل 5 ثوانٍ. |
| **الدروس** | تفعيل/إخفاء الدروس، وعدد الأسئلة المفعّلة لكل درس. |
| **الأسئلة** | إضافة/تعديل/حذف، واستيراد JSON بالجملة، مع تحديد الإجابة الصحيحة والشرح. |
| **اللاعبون** | البحث، عرض الإحصائيات، حظر/فك حظر. |
| **المتصدرون** | ترتيب LP الحالي، أو ترتيب موسم مؤرشف بالاسم. |
| **الإعدادات** | سقف LP اليومي، هدف الموسم، فاصل الحلبة (دقائق)، مدة الحلبة (ثوانٍ)، تشغيل/إيقاف PvP — **تُطبَّق فورًا** على الغرف المفتوحة. |
| **التقارير** | بلاغات اللاعبين ومراجعتها. |
| **التنبيهات** | تنبيهات الاقتصاد (تحويلات AP كبيرة) للمراجعة. |

**نقاط النهاية الإدارية:**

```
GET  /api/admin/summary            ملخص عام
POST /api/admin/sso                استبدال تذكرة الموقع بجلسة أدمن (a1.)
POST /api/admin/sso-bridge         تحقق احتياطي من كوكي الموقع عبر MAIN_ORIGIN
GET  /api/admin/settings           قراءة إعدادات اللعب
POST /api/admin/settings           حفظ الإعدادات + إجبار الغرفة على إعادة التحميل
GET  /api/admin/live               لقطة حية من Durable Object (/internal/live)
GET  /api/admin/leaderboard        ترتيب LP الحالي (?term= لموسم مؤرشف)
GET  /api/admin/seasons            قائمة المواسم المؤرشفة + أفضل 3
POST /api/admin/season/snapshot    أرشفة الترتيب الحالي باسم موسم (upsert)
GET  /api/admin/lessons|questions|players|reports|alerts
POST /api/admin/lesson|question|player|report|alert
POST /api/admin/import
```

> كل الطلبات تحتاج ترويسة `x-admin-token`، واللوحة تُحدِّث الغرفة عبر نداء داخلي محمي بـ `GAME_JWT_SECRET` (بلا حاجة لإعادة نشر).

---

## صور الشخصيات (Portraits) — إصدار 0.9.0

الشخصيات في العالم تُرسم الآن كـ**توكنات دائرية** احترافية:

- بورتريه داخل دائرة + إطار متدرّج بلون الشخصية (Nova / Cipher / Bolt / Guard / Hazza / Lumen).
- **قوس صحة** حول الإطار (أخضر ← أصفر ← أحمر) + شارة المستوى على الإطار + الاسم أسفل التوكن.
- ظل أرضي، هالة بلون الشخصية، لمعة زجاجية، والسلاح وخط التصويب يدوران مع زاوية التصويب (وخلف التوكن عند التصويب لأعلى).
- ترتيب عمق 2.5D (Y-sort) مع ظلال وأسطح مرفوعة.

**إضافة الصور:**

ضع ملفات PNG في `client/public/portraits/` بالأسماء:
`nova.png` · `cipher.png` · `bolt.png` · `guard.png` · `hazza.png` · `lumen.png`

المواصفات الكاملة في [`client/public/portraits/README.md`](client/public/portraits/README.md) (512×512، خلفية شفافة).
بدون صور تعمل اللعبة تلقائيًا ببورتريه برمجي بديل من شكل الشخصية — بمجرد إضافة الصور وإعادة `npm run build` تظهر داخل التوكنات بدون أي تعديل كود.
كل صورة تُسجَّل في [`ASSETS-LICENSES.md`](ASSETS-LICENSES.md).

> لودر الصور في `client/src/game/assets.js`، والرسم في `drawPlayer` داخل `client/src/game/render.js`.

---

## قواعد اللعب (النسخة الحالية)

- **العميل الحالي (2D):** لعبة فردية محلية — الاسم والشخصية والملف في `localStorage`، والخصوم بوتات. لا يوجد تسجيل دخول سيرفر ولا بنك أونلاين.
- **السيرفر (Worker + Supabase + الأدمن):** بنية اللعب الجماعي 2D: جزيرة واحدة `room=main`، 5 مناطق، PvP، بنك 4 GC = 1 AP، طابور **50 لاعبًا** (`MAX_PLAYERS` في `room.js`). جاهزة للتوصيل بالعميل في مرحلة لاحقة.
- مناعة 3 ثوانٍ بعد الإحياء، قفل 3 دقائق لنفس الضحية، ومنع الهروب أثناء القتال (10 ثوانٍ).
- **6 أسلحة** بأنواع مختلفة: سيف مبتدئ (قريب)، عصا طاقة (مشروع + إبطاء)، سيف النخبة (ضرر عالي)، درع طاقة (يصد 20)، قنبلة كود (انفجار جماعي)، رمح كهربائي (يصيب هدفين).
- شات بعبارات جاهزة فقط.
- **50 لاعبًا للغرفة** + طابور انتظار.
- جلسة 30 دقيقة يحكمها السيرفر، ومع انتهائها يُحوَّل الجيب تلقائيًا.
- ميزانية الاتصالات اليومية تقفل الدخول الجديد عند 80%.
- **تحميل مرة واحدة:** Service Worker يخزّن الواجهة والأصول في الكاش؛ الزيارات التالية تفتح فورًا من الكاش.
- الأداء: رسم Canvas2D خفيف ودقة ديناميكية حسب الجهاز.

### ملاحظات API معروفة (السيرفر)

- `POST /api/avatar` يقصّ `hair ≤ 5` و`outfit ≤ 6`، بينما العميل 0.9.0 يعرض خيارات أكثر (شعر/أزياء/قبعات/آثار) — عند الربط بالـ Worker يجب توسيع القص أو إزالة الحد.
- `GET /api/bank` يرجع خطأ `use_ws` (البنك يُدار عبر WebSocket/الغرفة) — ليس عطلًا.
- `GET /api/leaderboard` العام لا يدعم `?term=` (يرجع أعلى 25 حسب `total_earned`)؛ ترتيب المواسم المؤرشفة متاح عبر `GET /api/admin/leaderboard?term=...` فقط.

---

## الفحص

سكربتات الفحص موجودة في `%TEMP%\opencode` على جهاز التطوير:
`e2e.mjs`، `session_expiry.mjs`، `admin_e2e.mjs`، `queue_test.mjs`.

آخر نتيجة: **e2e 17/17**، **session expiry 5/5**، **queue 5/5**.
