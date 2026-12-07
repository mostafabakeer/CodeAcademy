# عالم دكتور كود — التوثيق الكامل وحالة المشروع

> **آخر تحديث:** 2026-12-07
> **الإصدار المعتمد:** `0.6.0` (النسخة **2D**)
> **الكوميت المعتمد:** `9a9e077` — «اعتماد نسخة 2D وحذف محرك 3D + إصلاحات أمان»
> **حالة المستودع:** نظيف (`git status` بلا تعديلات)
> **الموقع المنشور:** <https://drcode-game.drcode-game.workers.dev>

---

## 1. نظرة سريعة

«عالم دكتور كود» لعبة تعليمية عربية **ثنائية الأبعاد (منظر علوي)** داخل مشروع `CodeAcademy`.
تعتمد النسخة الحالية على عميل **فردي محلي** (Canvas2D) يعمل كاملًا في المتصفح ويحفظ التقدم في
`localStorage`، بينما توجد خلفية سيرفر كاملة (Cloudflare Worker + Durable Object + Supabase B
+ لوحة أدمن) تمثّل أساس نسخة **اللعب الجماعي** المقرر توصيلها بالعميل في مرحلة لاحقة.

تم في هذه المرحلة:

1. **اعتماد نسخة 2D نهائيًا** والرجوع إليها من تاريخ git بدل إعادة كتابتها.
2. **حذف كل شغل محرك 3D** من المشروع (الملف اليتيم + حزمة `three` + مراجعها).
3. **إصلاح كل المشاكل المكتشفة** (توجيه `/admin`، بادئة الغرفة، كود ميت، الإصدارات، الكاش).
4. **بناء ونشر** النسخة 2D والتحقق منها آليًا وبصريًا.
5. **توثيق المشروع** في هذا الملف (ما تم، ما لم يتم، المخاطر، وخطة الإكمال).

> ⚠️ **لم يُلمس موقع الإنتاج** (`src/worker.js` + Worker A + Supabase A). كل هذا العمل معزول
> داخل `game/` وعلى Worker مستقل (`drcode-game`) وقاعدة Supabase مستقلة (Supabase B).

---

## 2. القرارات المعتمدة

| القرار | التفصيل |
| --- | --- |
| **2D هي النسخة الرسمية** | لا تطوير 3D بعد الآن. شغل 3D محفوظ كنسخة احتياطية خارج المستودع فقط. |
| **الرجوع من git لا إعادة الكتابة** | استُعيدت نسخة 2D المودَعة في الكوميت `cc230fc` (إصدار 0.4.1) ثم رُفعت إلى 0.6.0 بالإصلاحات. |
| **حذف `three` بالكامل** | حُذف `game/client/src/world.js` القديم (3D يتيم يستورد `three` ولا يستخدمه العميل 2D) وحُذفت الحزمة من `node_modules` و`package.json`/`package-lock.json`. |
| **عدم لمس قاعدة البيانات** | ترحيلات `009/010/011` خاصة بالنسخة 2D وتعمل كما هي. |
| **اللعب الجماعي مؤجَّل** | العميل الحالي فردي محلي؛ توصيله بالسيرفر مشروع لاحق موثّق في القسم 8. |
| **لا حذف بلا نسخة احتياطية** | نسخة شغل 3D كاملة محفوظة في `%TEMP%\opencode\backup-3d` (التفاصيل في القسم 9). |

---

## 3. بنية المشروع

```
D:\CodeAcademy\
├── game\
│   ├── PROJECT-STATUS.md        ← هذا الملف
│   ├── README.md                ← دليل التشغيل والنشر المختصر
│   ├── client\                  ← الواجهة (Vite + Canvas2D + عربي RTL)
│   │   ├── index.html
│   │   ├── public\
│   │   │   ├── icon.svg
│   │   │   ├── manifest.webmanifest
│   │   │   └── sw.js            ← Service Worker (كاش drgame-v3)
│   │   └── src\
│   │       ├── main.js          ← نقطة الدخول: المنيو + تشغيل المحرك
│   │       ├── style.css
│   │       └── game\
│   │           ├── config.js    ← الإصدار + موازين اللعب + HUD
│   │           ├── game.js      ← المحرك: العالم، الصناديق، اللاعب، الحفظ
│   │           ├── world.js     ← خريطة 2D (مناطق، جدران، نقاط)
│   │           ├── entities.js  ← اللاعب/البوتات/الصناديق
│   │           ├── render.js    ← الرسم على Canvas2D
│   │           ├── input.js     ← لوحة المفاتيح واللمس
│   │           ├── ui.js        ← نوافذ السؤال/المتجر/البنك/التخصيص/المتصدرين
│   │           ├── audio.js     ← مؤثرات صوتية
│   │           └── utils.js     ← رياضيات وتصادم
│   └── worker\                  ← Cloudflare Worker (drcode-game)
│       ├── wrangler.toml        ← اسم الـWorker + DO + assets + vars
│       └── src\
│           ├── index.js         ← التوجيه: /ws و /api و /admin و assets
│           ├── room.js          ← GameRoom (Durable Object): الوقت الحقيقي والمنطق
│           ├── api.js           ← REST: تسجيل، أسئلة، بنك، متجر، متصدرون
│           ├── admin.js         ← لوحة الأدمن + واجهتها العربية
│           ├── auth.js          ← توكن HMAC + تشفير PIN
│           └── db.js            ← عميل Supabase REST (service role)
│   └── db\                      ← ترحيلات Supabase B بالترتيب (001 → 011)
└── .env.game.local              ← أسرار النشر (مستثنى من git عبر .gitignore)
```

### 3.1 العميل (`game/client`)

- **التقنية:** Vite 6 + JavaScript خام + Canvas2D. بلا أُطُر UI وبلا `three`.
- **العرض:** 16:9 أفقي (Landscape) مع شاشة «لف الموبايل» عند الحاجة.
- **اللغة:** عربية RTL بخط عربي، واجهات داخل `<canvas>` وDOM.
- **الإصدار:** `GAME_VERSION = '0.6.0'` في `src/game/config.js`.
- **التخزين:** `STORAGE_KEY = 'drcode_world_profile_v2'` و`SETTINGS_KEY = 'drcode_world_settings_v2'`.
- **الوضع:** لعبة **فردية محلية**؛ لا `fetch` ولا `WebSocket` ولا استدعاء لأي `/api`.

مكونات المحرك:

| الملف | الدور |
| --- | --- |
| `main.js` | شاشة البداية: الاسم، الصف (10/11/12)، الرقم السري، الشخصية، زر الدخول؛ ثم يشغّل `Game`. |
| `game/game.js` | حلقة اللعب، الحركة، الصناديق (`openBox`)، الأسئلة (`answerQuestion`)، البوتات، الحفظ، `snapshot()`. |
| `game/world.js` | خريطة 2D: 3600×2400، خمس مناطق، جدران وتصادم، نقاط البنك/المتجر/المتصدرين. |
| `game/entities.js` | اللاعب والبوتات والصناديق والحالات (صحة، إحياء، مناعة). |
| `game/render.js` | رسم العالم والشخصيات والصناديق والأجواء على Canvas. |
| `game/ui.js` | نوافذ السؤال والنتيجة، المتجر، البنك، تخصيص الشخصية، المتصدرون. |
| `game/input.js` | حركة WASD/الأسهم + اللمس + التفاعل. |
| `game/audio.js` | مؤثرات صوتية خفيفة. |
| `game/config.js` | الإصدار، موازين اللعب (`BALANCE`)، المكافآت (`REWARDS`)، الألوان والخطوط. |
| `game/utils.js` | رياضيات، تصادم دائرة/مستطيل، عشوائيات. |

### 3.2 الـWorker (`game/worker`)

- **الاسم:** `drcode-game`، يعمل على `workers.dev`.
- **الرابط الحي:** `https://drcode-game.drcode-game.workers.dev`.
- **الغرفة:** Durable Object باسم `GameRoom`، تُنشأ لكل غرفة بالمعرّف `island-v5-<room>` (الغرفة الافتراضية `main`).
- **توجيه `index.js`:**

| المسار | المعالجة |
| --- | --- |
| `/admin`, `/admin/*` | لوحة الإدارة (HTML عربي) |
| `/api/*` | REST API |
| `/ws` | WebSocket إلى Durable Object |
| غير ذلك | الأصول الثابتة من `../client/dist` عبر binding `ASSETS` |

- **`run_worker_first`** مضبوط على `["/admin", "/admin/*", "/api/*", "/ws"]` — بدونه كان `/admin`
  يُخدَم كصفحة لعبة (SPA fallback).
- **متغيّرات `wrangler.toml`:** `SUPABASE_URL` (Supabase B)، `GAME_VERSION = "0.6.0"`،
  `MAIN_ORIGIN` (للتحقق من جلسة الأدمن في مسار SSO).
- **الأسرار (Secrets):** `SUPABASE_SERVICE_KEY`، `GAME_JWT_SECRET`، `PIN_PEPPER`، `ADMIN_TOKEN`،
  `BRIDGE_TOKEN` (اختياري).

### 3.3 الـAPI (اللاعب)

| المسار | الوظيفة |
| --- | --- |
| `GET /api/health` | فحص الصحة والإصدار |
| `POST /api/register` | تسجيل/دخول بالاسم + PIN + الصف |
| `GET /api/me` | الملف الشخصي الكامل |
| `GET /api/chest` | صندوق سؤال قريب |
| `POST /api/answer` | تسجيل إجابة (RPC ذرّية) |
| `GET /api/bank` | حالة البنك (4 GC = 1 AP) |
| `POST /api/avatar` | حفظ مظهر الشخصية |
| `GET /api/shop` | المتجر |
| `POST /api/buy` / `POST /api/equip` | شراء/تجهيز |
| `GET /api/leaderboard` | المتصدرون (`?term=` لموسم مؤرشف) |
| `POST /api/report` | بلاغ عن لاعب |

المسارات الإدارية (`/api/admin/*`) تتطلب ترويسة `x-admin-token` أو جلسة SSO، وتشمل:
`summary`, `sso`, `sso-bridge`, `settings`, `live`, `leaderboard`, `seasons`, `season/snapshot`,
`lessons`, `questions`, `players`, `reports`, `alerts`, `import`.

### 3.4 قاعدة البيانات (Supabase B)

مشروع مستقل تمامًا عن موقع الإنتاج، وكل الجداول والدوال داخل schema اسمه `game`
والصلاحيات مسحوبة من `anon` و`authenticated`.

| الترحيل | المحتوى |
| --- | --- |
| `001_game_schema.sql` | الجداول الأساسية (profiles، questions، lessons، attempts…) |
| `002_functions.sql` | دوال مساعدة |
| `003_ap_economy.sql` | اقتصاد AP |
| `004_hardening.sql` | صلاحيات + PIN + فهارس |
| `005_atomic_answer.sql` | RPC تسجيل الإجابة في معاملة واحدة |
| `006_alerts.sql` | تنبيهات الأدمن |
| `007_skins.sql` | أعمدة المظهر |
| `008_weapons_powers.sql` | 6 أسلحة |
| `009_game_settings.sql` | LP/KP/البنك + `game.settings` + `game.term_ranking` |
| `010_rpc_kp.sql` | `bank_kp` و`claim_kp` |
| `011_quiz_stats.sql` | إحصائيات الأسئلة |

### 3.5 لوحة الأدمن (`/admin`)

ثمانية تبويبات: **مباشر، الدروس، الأسئلة، اللاعبون، المتصدرون، الإعدادات، التقارير، التنبيهات**.
تفتح من زر «🎮 أدمن اللعبة» في لوحة الموقع عبر تذكرة SSO قصيرة العمر (90 ثانية) تُستبدل بجلسة
محفوظة 180 يومًا، مع إمكانية الدخول المباشر بـ`ADMIN_TOKEN` كخيار احتياطي.

---

## 4. ما تم إنجازه في هذه المرحلة

### 4.1 اعتماد 2D وحذف 3D

- [x] استعادة نسخة 2D المودَعة في git وإرجاع المشروع إليها.
- [x] حفظ نسخة أمان كاملة لشغل 3D خارج المستودع (`%TEMP%\opencode\backup-3d`).
- [x] حذف `game/client/src/world.js` القديم (3D يتيم، 1396 سطرًا، يستورد `three`).
- [x] حذف `client-3d-archive.zip` من المستودع.
- [x] إزالة حزمة `three` من `package.json` و`package-lock.json` و`node_modules`
      (تم التأكد أن `node_modules\three` غير موجود).
- [x] التأكد من عدم وجود أي مرجع لـ `three` / `THREE` / `WebGLRenderer` في ملفات المستودع
      (باستثناء `node_modules` و`dist`).

### 4.2 الإصلاحات

| الإصلاح | الملف | الأثر |
| --- | --- | --- |
| `run_worker_first` للمسارات الديناميكية | `worker/wrangler.toml` | `/admin` و`/api` و`/ws` تُعالَج في الـWorker بدل SPA fallback |
| بادئة الغرفة `island-v4` → `island-v5` | `worker/src/index.js`, `worker/src/admin.js` | غرفة نظيفة بلا حالة قديمة |
| حذف `grantEnergy` الميت | `worker/src/api.js` | إزالة كود غير مستخدم ومخزّن طاقة قديم |
| رفع الإصدار إلى `0.6.0` | `wrangler.toml`, `config.js`, `package.json` | توحيد الإصدار عبر السيرفر والعميل |
| كاش الـSW `drgame-v2` → `drgame-v3` | `client/public/sw.js` | تجنّب تقديم أصول قديمة |
| تصحيح `README.md` | `game/README.md` | توضيح أن العميل 2D فردي محلي والسيرفر غير موصول |
| فحص صياغة كل ملفات الـWorker | `worker/src/*.js` | `node --check` نجح للجميع |

### 4.3 البناء والنشر

- [x] `npm run build` نجح.
- [x] المخرجات: بلا `THREE`، `index-Dmql9_XC.js` (100.82KB)، `index-ChHjNUF-.css` (29.91KB)،
      `index.html` (12.24KB).
- [x] النشر نجح عبر `npx wrangler@4.137.0 deploy --config game/worker/wrangler.toml`.
- [x] `GET /api/health` → `{"ok":true,"version":"0.6.0","schema":"game"}` (تم التأكد مرة أخرى عند كتابة هذا الملف).

### 4.4 الاختبارات

| الاختبار | النتيجة |
| --- | --- |
| **E2E API/WS** (`qa-2d.mjs`) | ✅ register، `/api/me`، WS `welcome` (x=1800,y=1330,hp=100,count=1,boxes=23)، `admin/live`، `admin/settings` |
| **الفحص البصري للصفحة الرئيسية** | ✅ المنيو `flex`، `#menu-portrait`، حقول الاسم/الصف/الرقم السري، إصدار v0.6.0، Canvas متحرك، HUD، 5 بوتات، 23 صندوقًا |
| **Console وأخطاء الشبكة** | ✅ نظيف، لا طلبات 4xx/5xx |
| **الدخول للعالم والخروج** | ✅ `#btn-exit` → `#exit-confirm` → يعود للمنيو |
| **صندوق سؤال وإجابة** | ✅ فتح `q16` (medium) وإجابة صحيحة: lp 0→10، kp 0→10، coins 25→29، xp 0→12؛ الثانية: lp 20، kp 10، coins 33، xp 24، correct 2، وحُفظت في `localStorage` بالاسم الصحيح |
| **اللوحات** | ✅ المتجر (991 حرفًا)، المتصدرون (775)، تخصيص الشخصية (727) تفتح وتغلق |
| **`/admin`** | ✅ صفحة دخول «إدارة عالم دكتور كود» + `#gate-go`، Console نظيف |
| **لوحة البنك** | ⚠️ لم تُفتح في الفحص الآلي (انتقال التركيز/الحالة) — غير معطِّلة، لم يُتحقق منها نهائيًا |

---

## 5. ما لم يتم (مؤجَّل أو يحتاج إجراءً)

| # | البند | الحالة | الملاحظة |
| --- | --- | --- | --- |
| 1 | **توصيل العميل بالسيرفر (لعب جماعي حقيقي)** | ❌ مؤجَّل | العميل الحالي فردي محلي؛ لا يستدعي `/api` ولا يفتح `/ws`. السيرفر جاهز لكنه غير مستخدم. |
| 2 | **حذف حسابَي اختبار `qa…`** | ❌ لم يُنفَّذ | أُنشئا أثناء الفحص في Supabase B؛ يُفضَّل حذفهما. |
| 3 | **تدوير الأسرار** | ❌ لم يُنفَّذ | أسرار `.env.game.local` ظهرت في محادثات سابقة؛ يجب `wrangler secret put` للأسرار الخمسة بعد التسليم. |
| 4 | **فحص لوحة البنك بصريًا** | ⚠️ ناقص | الزر/اللوحة موجودان؛ يحتاج فحصًا يدويًا أو Playwright مع انتظار حالة. |
| 5 | **تسجيل Service Worker في العميل 2D** | ℹ️ غير مفعّل | `sw.js` موجود بنسخة `drgame-v3` لكن العميل 2D لا يسجّله؛ الأصول تُخدَم من الـWorker مباشرة. |
| 6 | **بقايا حالة بعد إغلاق نافذة السؤال** | ℹ️ غير مؤثرة | `game.currentQuestion` و`activeBox` لا يُصفَّران؛ يُستبدلان عند فتح صندوق جديد. |
| 7 | **اختبارات آلية داخل المستودع** | ❌ غير موجودة | سكربتات الفحص في `%TEMP%\opencode` على جهاز التطوير فقط (`qa-2d.mjs`, `e2e.mjs`, …). |
| 8 | **CI/CD** | ❌ غير موجود | البناء والنشر يدويان. |
| 9 | **مراجعة أمنية للـAPI** | ⚠️ جزئية | CORS `*`، ونقاط إدارية محمية بتوكن/SSO؛ تحتاج مراجعة قبل الاعتماد الجماعي. |
| 10 | **نسخة 3D** | 🗄️ مؤرشفة | ليست جزءًا من المشروع؛ النسخة الاحتياطية خارج المستودع. |

---

## 6. الحالة الحالية للخدمة

| البند | القيمة |
| --- | --- |
| رابط اللعبة | <https://drcode-game.drcode-game.workers.dev> |
| `/api/health` | `{"ok":true,"version":"0.6.0","schema":"game"}` |
| `/admin` | تعمل (صفحة دخول) |
| نوع اللعب | فردي محلي ضد بوتات |
| التخزين | `localStorage` |
| الحفظ السحابي | غير مستخدم من العميل |
| المستودع | `9a9e077` + هذا الملف، `git status` نظيف |
| موقع الإنتاج | **لم يُلمس** |

---

## 7. التشغيل المحلي

```powershell
# 1) الواجهة
cd D:\CodeAcademy\game\client
npm install
npm run dev        # http://localhost:5173

# 2) الـWorker (اختياري — العميل 2D لا يحتاجه للعب)
cd D:\CodeAcademy\game\worker
npx wrangler dev   # http://localhost:8787
```

`vite.config.js` يوجّه `/api` و`/ws` إلى `http://localhost:8787` عند الحاجة.

### البناء

```powershell
cd D:\CodeAcademy\game\client
npm run build      # المخرجات في game/client/dist
```

### النشر

```powershell
cd D:\CodeAcademy
npx wrangler@4.137.0 deploy --config game/worker/wrangler.toml
```

> ملاحظة: النشر قد يستغرق أكثر من مهلة الطرفية ثم ينجح. **تحقق دائمًا** من
> `/api/health` قبل إعادة المحاولة.

---

## 8. خطة توصيل اللعب الجماعي (المرحلة القادمة)

الهدف: تحويل العميل من فردي محلي إلى لاعب متصل بالـWorker مع الحفاظ على اللعب الفردي كخيار.

1. **طبقة جلسة:** تسجيل/دخول عبر `/api/register`، تخزين التوكن، واستدعاء `/api/me`.
2. **اتصال WS:** فتح `/ws`، استقبال `welcome`/`you`، ومزامنة الحركة `{t:'mv',x,y}`.
3. **صناديق موثوقة:** استبدال مولّد الصناديق المحلي بـ`/api/chest` و`/api/answer`.
4. **الاقتصاد:** البنك عبر `/api/bank`، المتجر عبر `/api/shop` و`/api/buy`، والمتصدرون عبر `/api/leaderboard`.
5. **القتال الجماعي:** استبدال البوتات بلاعبين حقيقيين، مع الحلبة وPvP وقواعد المناعة/القفل من `room.js`.
6. **وضع هجين:** السماح باللعب المحلي عند فشل الاتصال أو تعطّله.
7. **اختبارات:** نقل سكربتات الفحص إلى المستودع تحت `game/tests/` وتشغيلها في CI.

> عند تنفيذ هذه المرحلة يجب أن يبقى الملف الشخصي المحلي متوافقًا (`drcode_world_profile_v2`)
> أو يُضاف ترحيل بسيط حتى لا يفقد اللاعبون تقدمهم المحلي.

---

## 9. التراجع (Rollback)

### أ) التراجع عن هذه المرحلة بالكامل (العودة إلى 3D)

نسخة الأمان في: `%TEMP%\opencode\backup-3d`

| الملف | المحتوى |
| --- | --- |
| `game-src\` | نسخة كاملة من `game/` قبل الحذف |
| `3d-work.patch` | فرق git كامل لشغل 3D (677KB) |
| `client-3d-archive.zip` | أرشيف أصول العميل 3D |
| `HEAD.txt` / `status.txt` | مرجع الكوميت وحالة العمل |

الطريقة الأبسط:

```powershell
# 1) احفظ الحالة الحالية أولًا
git -C D:\CodeAcademy status
# 2) استعد ملفات 3D من النسخة الاحتياطية
Copy-Item -Recurse -Force "$env:TEMP\opencode\backup-3d\game-src\*" "D:\CodeAcademy\game\"
# 3) أعد تثبيت الحزم (three) ثم ابنِ وانشر
cd D:\CodeAcademy\game\client
npm install
npm run build
```

### ب) التراجع البرمجي عن آخر كوميت فقط

```powershell
git -C D:\CodeAcademy revert 9a9e077     # يعيد حالة ما قبل اعتماد 2D
```

### ج) استرجاع ملف/إصدار محدد

```powershell
git -C D:\CodeAcademy checkout cc230fc -- game/
```

---

## 10. الأمان والملاحظات الحرجة

1. **`D:\CodeAcademy\.env.game.local`** يحتوي أسرار Cloudflare وSupabase B، وهو مستثنى من git
   (`git check-ignore` يؤكد ذلك) — لكن **يجب تدوير الأسرار** لأنه ظهر في محادثات سابقة.
2. **CORS** في `api.js` مضبوط على `*`؛ مناسب للتجربة، ويُفضَّل تقييده على أصل اللعبة عند الإنتاج.
3. **`ADMIN_TOKEN`** يبقى خيارًا احتياطيًا؛ المسار الأساسي هو SSO من لوحة الموقع.
4. **`localStorage` مشترك** بين تبويبات نفس الأصل؛ لا تعتمد على تبويبين مفتوحين في وقت واحد
   أثناء الاختبار (تبويب قديم قد يعيد كتابة ملف شخصي قديم).
5. **`/admin` يعتمد على `run_worker_first`**؛ أي تغيير في إعداد `assets` قد يعيد كسر الصفحة.
6. **الغرفة `island-v5`**: تغيير البادئة يُنشئ غرفة جديدة بحالة فارغة (مقصود عند الترقية).

---

## 11. سجل الأوامر المرجعية

```powershell
# فحص صحة الخدمة
Invoke-RestMethod https://drcode-game.drcode-game.workers.dev/api/health

# فحص صياغة ملفات الـWorker
Get-ChildItem D:\CodeAcademy\game\worker\src\*.js | ForEach-Object { node --check $_.FullName }

# التأكد من خلو المشروع من three
Get-ChildItem D:\CodeAcademy\game -Recurse -File |
  Where-Object { $_.FullName -notmatch 'node_modules|\\dist\\' } |
  Select-String -Pattern 'three|THREE|WebGLRenderer'

# حالة المستودع
git -C D:\CodeAcademy status --short
git -C D:\CodeAcademy log --oneline -3
```

---

## 12. الملفات والمراجع

| المرجع | المسار |
| --- | --- |
| هذا الملف | `D:\CodeAcademy\game\PROJECT-STATUS.md` |
| دليل التشغيل | `D:\CodeAcademy\game\README.md` |
| إعداد الـWorker | `D:\CodeAcademy\game\worker\wrangler.toml` |
| نواة العميل | `D:\CodeAcademy\game\client\src\game\game.js` |
| نواة السيرفر | `D:\CodeAcademy\game\worker\src\room.js` |
| نسخة 3D الاحتياطية | `%TEMP%\opencode\backup-3d\` |
| اختبار E2E الناجح | `%TEMP%\opencode\qa-2d.mjs` |

---

**الخلاصة:** المشروع الآن نسخة **2D** نظيفة، مبنية ومنشورة وتعمل، بلا أي أثر لمحرك 3D، مع
خلفية سيرفر ولوحة أدمن جاهزتين للربط. المتبقي الأساسي هو **توصيل العميل بالسيرفر** (لعب جماعي)
إضافة إلى **تدوير الأسرار** و**تنظيف حسابات الاختبار**، وكلها موثّقة أعلاه كخطوات تالية واضحة.
