# عالم دكتور كود — النسخة التجريبية

لعبة تعليمية ثنائية الأبعاد (منظر علوي) متعددة اللاعبين، مبنية على:
- **Cloudflare Worker** (`drcode-game`) + **Durable Object** للغرفة والوقت الحقيقي.
- **Supabase B** (مشروع منفصل تمامًا عن موقع الإنتاج) لقاعدة البيانات.
- **Canvas2D + JavaScript (Vite)** للعميل، عربي RTL، ومصمّمة **بالعرض 16:9** (Landscape) مع شاشة «لف الموبايل».

> الإنتاج (`src/worker.js` + Worker A + Supabase A) **لم يُلمس**. كل شيء هنا معزول.

---

## البنية

```
game/
├── client/                 # الواجهة (Vite + Three.js)
│   ├── index.html
│   ├── public/             # icon.svg + manifest.webmanifest + sw.js (تخزين دائم)
│   └── src/                # main.js / world.js / style.css
├── worker/                 # Cloudflare Worker
│   ├── wrangler.toml       # اسم Worker + ربط Durable Object + assets
│   └── src/
│       ├── index.js        # التوجيه: /ws و /api و /admin و assets
│       ├── room.js         # GameRoom (Durable Object): الجلسات، البنك، الحركة، الطابور، القدرات
│       ├── api.js          # الدخول بالـ PIN، الأسئلة، المتجر، التخصيص، طاقة الإجابات
│       ├── admin.js        # لوحة الأدمن + واجهتها العربية
│       ├── auth.js         # توكن HMAC + تشفير الـ PIN
│       └── db.js           # عميل Supabase REST (service role)
└── db/                     # ترحيلات Supabase بالترتيب
    ├── 001_game_schema.sql
    ├── 002_functions.sql
    ├── 003_ap_economy.sql
    ├── 004_hardening.sql
    ├── 005_atomic_answer.sql
    ├── 006_alerts.sql
    ├── 007_skins.sql
    └── 008_weapons_powers.sql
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
- الدخول بتوكن `ADMIN_TOKEN` (يُدخل مرة واحدة ويُحفظ محليًا).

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

## قواعد اللعب (النسخة التجريبية)

- الدخول: اسم مستعار + رقم سري 4–6 أرقام (يُخزَّن مشفّرًا، وقفل 15 دقيقة بعد 5 محاولات).
- جزيرة واحدة مشتركة `room=main` لكل الصفوف؛ الأسئلة شخصية حسب الصف.
- 5 مناطق: الساحة الآمنة، المكتبة، المصنع، البراري الرقمية، حلبة المعرفة.
- **PvP متاح في كل العالم ما عدا الساحة الآمنة** (البراري، الحلبة، والممرات بينها).
- البنك يعمل **عبر WebSocket فقط** داخل الساحة الآمنة — 4 GC = 1 AP، والباقي يظل في الجيب قابلًا للسرقة.
- مناعة 15 ثانية بعد الدخول/الإحياء، قفل 3 دقائق لنفس الضحية، ومنع الهروب أثناء القتال (10 ثوانٍ).
- **6 أسلحة** بأنواع مختلفة: سيف مبتدئ (قريب)، عصا طاقة (مشروع + إبطاء)، سيف النخبة (ضرر عالي)، درع طاقة (يصد 20)، قنبلة كود (انفجار جماعي)، رمح كهربائي (يصيب هدفين).
- **4 قدرات خارقة** بطاقة 0–100: اندفاع (بايثون)، درع 40 (الساحة الآمنة)، تجميد (جافاسكريبت)، صاعقة 25 في دايرة 8م (النخبة). الطاقة تتشحن **+8 لكل إجابة صحيحة** و**+20 لكل قتلة** فقط.
- شات بعبارات جاهزة فقط.
- 25 لاعبًا للغرفة + طابور انتظار.
- جلسة 30 دقيقة يحكمها السيرفر، ومع انتهائها يُحوَّل الجيب تلقائيًا.
- ميزانية الاتصالات اليومية تقفل الدخول الجديد عند 80%.
- **تحميل مرة واحدة:** Service Worker يخزّن الواجهة والأصول في الكاش؛ الزيارات التالية تفتح فورًا وتستدعي API/WS فقط. رسالة «فيه نسخة جديدة» عند التحديث.
- الأداء: دقة ديناميكية (0.7×–1.35×)، ظلال blob بدل الظلال الحقيقية، ومواد Lambert خفيفة.

---

## الفحص

سكربتات الفحص موجودة في `%TEMP%\opencode` على جهاز التطوير:
`e2e.mjs`، `session_expiry.mjs`، `admin_e2e.mjs`، `queue_test.mjs`.

آخر نتيجة: **e2e 17/17**، **session expiry 5/5**، **queue 5/5**.
