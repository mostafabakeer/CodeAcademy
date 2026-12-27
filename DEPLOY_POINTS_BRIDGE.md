# نشر جسر النقاط (محفظة النقاط + تحويل النقاط ↔ الكوينز + حماية PvP)

> الحالة: الكود والتests جاهزين محليًا، لكن الإنتاج لسه على النسخة القديمة.
> آخر فحص (بدون أي تعديل على الإنتاج): `node scripts/check-points-bridge.mjs`
> - المنصة: `apiVersion = 2026.11.19.3` (المسارات الجديدة `/api/wallet` و `/api/internal/points/credit` بترجع 404).
> - اللعبة: `POST /api/internal/points/credit-gc` بترجع `401 unauthorized` (يعني الـ Worker المنشور أقدم من الكود اللي فيه المسار).

## المشروعان

| | مشروع المنصة (A) | مشروع اللعبة (B) |
|---|---|---|
| Supabase project ref | `hgeugcmockvnfenhljlc` | `jtbcwaydcpzckbijxeps` |
| Cloudflare Worker | `codeacademy2` → `https://codeacademy2.drcode.workers.dev` | `drcode-game` → `https://drcode-game.drcode-game.workers.dev` |
| الملفات | `supabase/migrations/029_point_wallets.sql`، `supabase/functions/api/index.ts`، `_shared/points*.ts`، `_shared/version.ts` | `game/db/012_platform_identity.sql`، `game/db/013_point_bridge.sql`، `game/worker/src/*`، `game/client/dist` |

## 1) تطبيق قواعد البيانات (إضافي وآمن — مفيش حذف)

**المنصة (A):** طبّق `supabase/migrations/029_point_wallets.sql`

- CLI: `supabase db push --project-ref hgeugcmockvnfenhljlc` (أو `deploy.ps1`)
- أو يدويًا من GitHub Actions → workflow **Apply SQL Migration** → `file = supabase/migrations/029_point_wallets.sql`
- أو SQL Editor في داشبورد المشروع (A)

**اللعبة (B):** طبّق بالترتيب `game/db/012_platform_identity.sql` ثم `game/db/013_point_bridge.sql`

- SQL Editor في داشبورد المشروع (B) (مشروع اللعبة منفصل عن `supabase db push` بتاع المنصة)
- أو Management API:
  `POST https://api.supabase.com/v1/projects/jtbcwaydcpzckbijxeps/database/query` بالـ SQL كـ `{ "query": "..." }`

> لو `supabase db push` اشتكى إن كائنات موجودة بالفعل، استخدم SQL Editor / Apply SQL Migration بدلًا منه.

## 2) سر الجسر المشترك (نفس القيمة على الطرفين)

```powershell
$secret = -join ((48..57)+(97..102) | Get-Random -Count 64 | ForEach-Object {[char]$_})
```

- **المنصة (Edge Function):**
  ```powershell
  supabase secrets set POINTS_BRIDGE_SECRET=$secret GAME_ORIGIN=https://drcode-game.drcode-game.workers.dev --project-ref hgeugcmockvnfenhljlc
  ```
- **Worker اللعبة:**
  ```powershell
  cd game\worker
  npx --yes wrangler@4.137.0 secret put POINTS_BRIDGE_SECRET   # الصق نفس القيمة
  ```
  تأكد إن `MAIN_ORIGIN` في `game/worker/wrangler.toml` = `https://codeacademy2.drcode.workers.dev` (أو الدومين المخصص).

> لو `POINTS_BRIDGE_SECRET` مش موجود، الكود بيرجع لـ `BRIDGE_TOKEN` القديم. المهم إن القيمة النهائية للسر متطابقة على الطرفين.

## 3) نشر Worker اللعبة + واجهة اللعبة

```powershell
cd game\client
npm run build          # يحدّث game\client\dist (فيه زر المحفظة 🪙)
cd ..\worker
npx --yes wrangler@4.137.0 deploy
```
(محتاج `CLOUDFLARE_API_TOKEN` و `CLOUDFLARE_ACCOUNT_ID` في البيئة، أو `wrangler login`.)

## 4) نشر Edge Function بتاعة المنصة

```powershell
supabase functions deploy api --no-verify-jwt --project-ref hgeugcmockvnfenhljlc
```
أو GitHub Actions → **Deploy Backend (Supabase)** → `run_migrations = false` (لو طبّقت الـ SQL يدويًا) و `functions = api`.

- `API_VERSION` في الكود اترفع لـ `2026.12.27.1`؛ الـ workflow بيتأكد إن المنشور مطابق.
- لو الدومين مختلف عن الافتراضي (`https://drcode-game.drcode-game.workers.dev`) لازم تحدّث `GAME_ORIGIN` في الخطوة 2 و`GAME_ORIGIN` في `wrangler.toml` الجذر.

## 5) نشر واجهة المنصة (فيها `PointsWallet`)

- الأسهل: push/merge على `main` → workflow **Deploy Client to Cloudflare** (أو `workflow_dispatch`).
- أو محليًا: `npm run build` ثم `npx --yes wrangler@4.137.0 deploy` من جذر الريبو (يحتاج متغيرات `VITE_SUPABASE_URL` و `VITE_SITE_URL` وقت البناء).

## 6) التحقق بعد النشر

```powershell
node scripts/check-points-bridge.mjs
```
لازم تطلع الخمس فحوصات ناجحة:
1. `apiVersion = 2026.12.27.1`
2. `POST /api/internal/points/credit` بدون توقيع → `401 bad_signature` (مش 503)
3. `POST /api/internal/points/credit-gc` بدون توقيع → `401 bad_signature` (مش 503/unauthorized)
4. `GET /api/wallet` (منصة) بدون جلسة → `401`
5. `GET /api/wallet` (لعبة) بدون جلسة → `401`

### تجربة يدوية سريعة (بحساب طالب)
1. طالب يحل امتحان: 10 صح من 10 → 10 نقاط، ومرة تانية نفس الامتحان ما بتزيدش.
2. من **المنصة → الملف الشخصي → محفظة النقاط**: حوّل مثلًا 2 نقطة → المفروض +20 كوينز في اللعبة والرصيد يقل 2.
3. من **اللعبة → زر 🪙**: حوّل 10 كوينز → نقطة واحدة على المنصة.
4. جرّب نفس الطلب مرتين (نفس المفتاح) → مفيش خصم/إضافة مزدوجة.
5. PvP: لاعب لسه جاوب أقل من 10 إجابات صح → مش بيقدر يهجم على لاعبين ومحدش يقدر يقتله.

## ملاحظات
- كل الـ migrations إضافية (`create table if not exists` / `create or replace function`)؛ الرجوع للنسخة القديمة من الكود آمن من ناحية السكيما.
- لو حصل انقطاع وسط تحويل، العملية تفضل `pending` لغاية إعادة المحاولة بنفس المفتاح؛ راجع `point_transfers` / `game.point_transfers` لو محتاج تسوية يدوية.
