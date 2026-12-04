# عالم دكتور كود — النسخة التجريبية

لعبة تعليمية ثلاثية الأبعاد متعددة اللاعبين، مبنية على:
- **Cloudflare Worker** (`drcode-game`) + **Durable Object** للغرفة والوقت الحقيقي.
- **Supabase B** (مشروع منفصل تمامًا عن موقع الإنتاج) لقاعدة البيانات.
- **Three.js** للعميل، عربي RTL، ومصمّمة عموديًا 9:16 مع إطار عمودي على الشاشات العريضة.

> الإنتاج (`src/worker.js` + Worker A + Supabase A) **لم يُلمس**. كل شيء هنا معزول.

---

## البنية

```
game/
├── client/                 # الواجهة (Vite + Three.js)
│   ├── index.html
│   ├── public/             # icon.svg + manifest.webmanifest
│   └── src/                # main.js / world.js / style.css
├── worker/                 # Cloudflare Worker
│   ├── wrangler.toml       # اسم Worker + ربط Durable Object + assets
│   └── src/
│       ├── index.js        # التوجيه: /ws و /api و /admin و assets
│       ├── room.js         # GameRoom (Durable Object): الجلسات، البنك، الحركة، الطابور
│       ├── api.js          # الدخول بالـ PIN، الأسئلة، المتجر، التخصيص
│       ├── admin.js        # لوحة الأدمن + واجهتها العربية
│       ├── auth.js         # توكن HMAC + تشفير الـ PIN
│       └── db.js           # عميل Supabase REST (service role)
└── db/                     # ترحيلات Supabase بالترتيب
    ├── 001_game_schema.sql
    ├── 002_functions.sql
    ├── 003_ap_economy.sql
    ├── 004_hardening.sql
    └── 005_atomic_answer.sql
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
```

كل الجداول والدوال داخل schema اسمه `game`، والصلاحيات مسحوبة من `anon` و `authenticated`.

---

## لوحة الأدمن

- الرابط: `https://<worker-url>/admin`
- الدخول بتوكن `ADMIN_TOKEN` (يُدخل مرة واحدة ويُحفظ محليًا).
- تشمل: ملخص الإحصائيات، تفعيل/إخفاء الدروس، إضافة/تعديل/حذف/استيراد الأسئلة، حظر/فك حظر اللاعبين، والتقارير.

---

## قواعد اللعب (النسخة التجريبية)

- الدخول: اسم مستعار + رقم سري 4–6 أرقام (يُخزَّن مشفّرًا، وقفل 15 دقيقة بعد 5 محاولات).
- جزيرة واحدة مشتركة `room=main` لكل الصفوف؛ الأسئلة شخصية حسب الصف.
- 4 مناطق: الساحة الآمنة، غابة بايثون، مدينة جافاسكريبت، ساحة النخبة (PvP).
- البنك يعمل **عبر WebSocket فقط** داخل الساحة الآمنة — 4 GC = 1 AP، والباقي يظل في الجيب قابلًا للسرقة.
- PvP في ساحة النخبة فقط: مناعة 15 ثانية بعد الدخول/الإحياء، قفل 3 دقائق لنفس الضحية، ومنع الهروب أثناء القتال.
- شات بعبارات جاهزة فقط.
- 25 لاعبًا للغرفة + طابور انتظار.
- جلسة 30 دقيقة يحكمها السيرفر، ومع انتهائها يُحوَّل الجيب تلقائيًا.
- ميزانية الاتصالات اليومية تقفل الدخول الجديد عند 80%.

---

## الفحص

سكربتات الفحص موجودة في `%TEMP%\opencode` على جهاز التطوير:
`e2e.mjs`، `session_expiry.mjs`، `admin_e2e.mjs`، `queue_test.mjs`.

آخر نتيجة: **e2e 17/17**، **session expiry 5/5**، **queue 5/5**.
