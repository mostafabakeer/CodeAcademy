# شبكة P2P / WebRTC — توثيق فني

> **النطاق:** `game/client/src/net/` (العميل) + `game/worker/src/signaling.js` و`room.js` (السيرفر) + `game/tests/`.
> **الحالة:** منفَّذ ومفحوص محليًا على الفرع `p2p/webrtc` — **لم يُنشَر بعد**.
> **آخر تحديث:** 2026-12-25.

---

## 1. الهدف والفكرة

اللاعبون القريبون من بعضهم في العالم يتصلون **مباشرة** (WebRTC DataChannel) وتبقى حركتهم
بينهم، فلا تمرّ الحركة عبر Cloudflare Worker ولا Durable Object ولا قاعدة البيانات.
الدور الوحيد للسيرفر (Durable Object الغرفة الموجود أصلًا) هو:

1. حساب **المجموعة القريبة** لكل لاعب من إحداثيات حضور **خشنة** (مرة كل ~ثانية).
2. تمرير رسائل **الإشارة** (offer / answer / ice / bye) — صغيرة ونادرة.
3. **relay محدود** جدًا للاعبين اللي فشل اتصالهم المباشر (fallback).

**التكلفة الصفرية:** لا خدمة جديدة ولا Durable Object جديد ولا TURN مدفوع.
الـ DO هو `GameRoom` نفسه (`island-v5-<room>`)، والـ ICE الافتراضي STUN مجاني فقط:

```
stun:stun.cloudflare.com:3478
stun:stun.l.google.com:19302
```

TURN اختياري تمامًا عبر `env.ICE_SERVERS` (JSON بشكل `RTCIceServer[]`) — مش مطلوب للتشغيل.

```
        ┌─────────────── اللاعب A ───────────────┐          ┌───────── اللاعب B ─────────┐
        │  SignalingClient (WS خفيف)              │          │  SignalingClient (WS)       │
        │   ├─ pos   (~1 هرتز، حضور خشن)          │          │   ├─ pos / sig / rly        │
        │   ├─ sig   (offer/answer/ice/bye)       │          │                             │
        │   ├─ rly   (fallback محدود فقط)         │          │                             │
        │   └─ WebRTCConnectionManager            │          │                             │
        │        └─ PeerConnection (RTCPeerConnection)       │                             │
        └───────────────┬───────────────┬─────────┘          └──────────────┬──────────────┘
                        │               │                                   │
              WS (JSON) │               │  DataChannel drc.m (19B ثنائي)    │
                        │               │  + drc.e (JSON موثوق)             │
                        ▼               └─────────── مباشر P2P ─────────────┘
        ┌──────────────────────────────────────────┐
        │  GameRoom (Durable Object) — الغرفة       │
        │   • computePeers / recomputeGroups        │
        │   • handleSignal  (offer/answer/ice/bye)  │
        │   • handleRelay   (حد 25/ث، 512 بايت)     │
        │   • p2p stats → /internal/live            │
        └──────────────────────────────────────────┘
                        ✗  لا حركة لاعبة واحدة في PostgreSQL أو Supabase
```

> **ملاحظة مهمة عن حالة اللعب الحالية:** الحركة والمظهر البعيدان (`remotePlayers`) طبقة
> **عرض** فقط (presentation-level). اللعب نفسه (الأسئلة، الصناديق، المكافآت، القتال مع البعيدين)
> ما زال محليًا في العميل. بروتوكول اللعب القديم في الـ DO (`mv` / `interact` / `answer` / `atk` /
> `bank`) موجود لكن العميل لا يستخدمه بعد — توصيله هو **المرحلة 4** (انظر §12).

---

## 2. الملفات

| الملف | الدور |
| --- | --- |
| `game/worker/src/signaling.js` | `P2P` (الثوابت)، `computePeers`، `recomputeGroups`، `handleSignal`، `handleRelay`، `iceServers` |
| `game/worker/src/room.js` | دمج `pos` / `sig` / `rly` في `webSocketMessage`، `welcome.p2p`، إحصاءات `p2p` في `/internal/live`، `p2pPeers` ضمن حالة اللاعب |
| `game/client/src/net/protocol.js` | ترميز/فك ترميز `drc.m` (19 بايت) و`drc.e` (JSON)، `seqNewer`، حالات الحركة والأنيميشن |
| `game/client/src/net/signaling.js` | `SignalingClient`: WS مع إعادة اتصال (backoff) و heartbeat 15ث، دوال `sendSignal` / `sendRelay` |
| `game/client/src/net/peer.js` | `PeerConnection`: غلاف `RTCPeerConnection` + القناتان `drc.m` و`drc.e` |
| `game/client/src/net/proximity.js` | `ProximityGroupManager`: عضوية المجموعة، ميزانية الاتصالات، cooldown لمنع الحلقات |
| `game/client/src/net/sync.js` | `InterpolationBuffer` (عرض بتأخير 100ms) و`SendRateAdapter` (معدل الإرسال 5–18 هرتز حسب الحركة والضغط) |
| `game/client/src/net/connectionManager.js` | المنسّق: المُبادر، glare rollback، ICE المبكر، watchdog، relay fallback + ترقية، القيود على relay |
| `game/client/src/net/metrics.js` | عدّادات (rx/tx/bytes/rate/signal/relay/failures/reconnects/rtt) |
| `game/client/src/net/diagnostics.js` | لافتة عربية واضحة لحالة الاتصال (HUD) |
| `game/client/src/game/game.js` | `initNet` / `updateNet` / `applyRemoteSample` / `ensureRemotePlayer` / `updateRemotePlayers` / `onRemoteEvent` / `netLabel` |
| `game/client/src/main.js` | «العب أونلاين» عبر `/api/register` بالـ PIN، ثم `startGame(netCfg)` |
| `game/tests/net.test.mjs` | 18 اختبار وحدة (`node --test`) |
| `game/tests/platform-ticket.test.mjs` | 8 اختبارات وحدة لجسر المنصة ← اللعبة (Phase 4أ) |
| `game/tests/live-multi.mjs` | اختبار حي متعدد اللاعبين (WS) ضد `wrangler dev` محلي |
| `game/tests/mock-supabase.mjs` | Supabase REST وهمي على `54399` للاختبار المحلي |

---

## 3. قناة WebSocket مع السيرفر (Signaling)

الاتصال: `GET /ws?room=<room>&t=<game JWT>` — نفس نقطة الغرفة الحالية (لا مسار جديد).

### 3.1 الرسائل من العميل إلى الـ DO

| الرسالة | الشكل | معدل/حدود |
| --- | --- | --- |
| حضور خشن | `{ t:'pos', x, y, angle }` | ~1 هرتز + heartbeat كل 3ث لو واقف + فورًا عند تحرّك > 26 وحدة (وقفل 250ms على الأقل). حد السيرفر: `SPEED_BASE*2.4*dt + 220` ورفض القيم خارج حدود العالم. أول `pos` بعد الظهور: أقصى قفزة 220 وحدة من نقطة الظهور. |
| إشارة | `{ t:'sig', to:<pid>, kind:'offer'|'answer'|'ice'|'bye', d:<payload> }` | `SIG_RATE_MAX = 60` كل 10 ثوانٍ لكل لاعب؛ حجم `JSON.stringify(d)` ≤ 16,384 حرف؛ `to != self`؛ لازم المستقبل أونلاين، وإلا `sig_err offline` (ما عدا `bye`). |
| relay | `{ t:'rly', to:<pid>, d:{ k:'m', b:<base64 19B> } \| { k:'e', d:<event> } }` | `RLY_RATE_MAX = 25`/ثانية لكل لاعب؛ حجم `d` ≤ 512 بايت؛ الرفض **صامت**. |

> كل رسالة واردة من اللاعب تمرّ أيضًا على العدّاد العام `RATE_MAX = 25` رسالة/ثانية في
> `webSocketMessage` (وإلا `{t:'error', reason:'rate'}`). أي `pos` + إشارة + relay كلها من نفس
> الميزانية.

### 3.2 الرسائل من الـ DO إلى العميل

| الرسالة | الشكل | متى |
| --- | --- | --- |
| إعدادات P2P | داخل `welcome`: `p2p: { on:true, proto:1, maxPeers:5, radius:900, exitRadius:1125, ice:[...], peers:[<pid>...] }` | عند الدخول |
| تحديث المجموعة | `{ t:'p2p', peers:[<pid>...] }` | **عند التغيير فقط** (مقارنة القائمة القديمة بالجديدة) |
| إشارة مُمرَّرة | `{ t:'sig', from:<pid>, kind, d }` | من `handleSignal` |
| خطأ إشارة | `{ t:'sig_err', to, reason }` — `bad_request` \| `rate` \| `too_large` \| `offline` \| `far` | للمرسل |
| relay مُمرَّر | `{ t:'rly', from:<pid>, d }` | من `handleRelay` |

### 3.3 حماية النطاق (منع إزعاج البعيدين)

`P2P.RANGE_MAX = 1800` وحدة:

- `handleSignal` يرفض أي إشارة بين لاعبين أبعد من 1800 (`sig_err` بسبب `far`).
- `handleRelay` يتجاهل بصمت أي relay بين لاعبين أبعد من 1800.

السبب: الحضور الخشن بيتأخر ~ثانية، فلاعب ممكن يخرج من المجموعة ويبعت رسالة أخيرة؛
1800 = ضعف نصف قطر الدخول تقريبًا، يسمح بهذا التأخر ويمنع المراسلة العشوائية للغرفة كلها.

### 3.4 إعدادات العميل (SignalingClient)

- إعادة اتصال تلقائية بـ backoff: `500ms → 1s → 2s → 4s → 8s → 15s → 30s` (+ عشوائية ≤ 250ms).
- `ping` كل 15 ثانية.
- عنوان الـ WS: `location.host` افتراضيًا، أو `window.__NET_SERVER__` للاختبارات.

---

## 4. المجموعة القريبة (Proximity Groups)

الثوابت في `game/worker/src/signaling.js` (`P2P`):

| الثابت | القيمة | المعنى |
| --- | --- | --- |
| `GROUP_SIZE` | 6 | حجم المجموعة القريبة شاملًا اللاعب نفسه |
| `MAX_PEERS` | 5 | أقصى عدد جيران لكل لاعب (مش full mesh) |
| `INBOUND_MAX` | 8 | أقصى عدد اتصالات واردة يقبلها العميل فوق جيرانه |
| `RADIUS_IN` | 900 | نصف قطر الدخول للمجموعة (وحدات عالم) |
| `RADIUS_OUT` | 1125 | نصف قطر الخروج (hysteresis = 1.25×) |
| `RECOMPUTE_MS` | 600 | أقل فترة بين إعادتي حساب للمجموعات |

خوارزمية `computePeers(selfId, players, prevPeers)`:

1. الجيران الحاليون (في `prevPeers`) **يُبقَون** ما دامت المسافة ≤ 1125.
2. الباقي يُملأ بأقرب **الجدد** داخل نصف قطر 900.
3. الترتيب: الأقرب أولًا، ثم أبجديًا بالـ id — والقصّ عند 5.
4. **`recomputeGroups`** يحسب للجميع، ويُرسل `{t:'p2p'}` و`save()` **فقط لمن تغيّرت قائمته**.
   يُستدعى: عند `pos` (مُقيّد بـ 600ms)، من الـ tick كل 250ms (مُقيّد بـ 600ms)، وبقوة (`force`) عند
   دخول/خروج لاعب.
5. تغيير المجموعة يُخزَّن في `st.p2pPeers` (داخل حالة اللاعب في الـ DO).

نتيجة الاختبار الحي: 8 لاعبين في مجموعة واحدة → كل واحد عنده **5 جيران بالضبط**، وعدد رسائل
`p2p` لكل عميل 6–12 رسالة إجمالًا في الرحلة كلها (مش بث مستمر).

---

## 5. بروتوكول P2P على DataChannel

قناتان في نفس `RTCPeerConnection` (`bundlePolicy: 'max-bundle'`):

| القناة | النوع | الإعداد | الاستخدام |
| --- | --- | --- | --- |
| `drc.m` | ثنائي 19 بايت | `ordered:false, maxRetransmits:0` | تحديثات الحركة (ممكن تفقد، مش مهم) |
| `drc.e` | JSON نصي | `ordered:true` (موثوق مرتب) | `hello` / `state` / `event` / `ping` / `pong` / `bye` |

### 5.1 حزمة الحركة `drc.m` — 19 بايت (little-endian)

| البايت | النوع | الحقل | ملاحظات |
| --- | --- | --- | --- |
| 0 | u8 | الرأس | `(PROTOCOL_VERSION << 4) \| MOVE_TYPE` = `0x11` (v1، نوع 1) |
| 1–2 | u16 | `seq` | يلتف عند 65536؛ يُقارَن بـ `seqNewer(a,b) = ((a-b)&0xffff) !== 0 && < 0x8000` |
| 3–6 | f32 | `x` | إحداثي عالم |
| 7–10 | f32 | `y` | إحداثي عالم |
| 11–12 | i16 | `angle` | الزاوية بالتقدير الدائري × 1000 (المدى ±3.14 راديان) |
| 13 | u8 | `move` | `0 IDLE · 1 WALK · 2 SPRINT · 3 DASH · 4 ATTACK` |
| 14 | u8 | `anim` | `0 IDLE · 1 WALK · 2 RUN · 3 ATTACK · 4 DASH · 5 DEAD · 6 HURT` |
| 15–18 | u32 | `time` | ms (`Date.now() >>> 0`) |

**التحقق عند الاستقبال (`decodeMove`):** الطول لازم 19 بالضبط؛ الرأس لازم `0x11`؛
`x/y/angle` لازم أرقامًا منتهية؛ `x,y` داخل `[-5000, 20000]`. أي حزمة تالفة تُرفض بصمت.

**العرض (`InterpolationBuffer`, `sync.js`):**

- آخر 24 عينة كحد أقصى، والعرض بتأخير ثابت 100ms.
- تُرفض العينات القديمة (`!seqNewer`).
- قفزة > 420 وحدة تُعتبر انتقالًا مفاجئًا (تُقصّ/تُعرض مباشرة بدل الاستيفاء الطويل).
- فجوة > 1200ms تُصفّر المخزن.
- `SendRateAdapter`: 5 هرتز واقف، 14 هرتز متحرك، وحتى 18 هرتز لو RTT < 45ms والجيران ≤ 3؛
  يزيد الفاصل عند ضغط القناة (bufferedAmount).

### 5.2 قناة الأحداث `drc.e` — JSON ≤ 2048 بايت

الشكل العام: `{ "v": 1, "t": "<type>", ... }` — `decodeEvent` يرفض ما طوله > 2048 أو إصداره ≠ 1.

| `t` | البيانات | متى |
| --- | --- | --- |
| `hello` | `{ p: { name, avatar, level, weapon, kit } }` | أول ما تفتح القناة (أو عند ترقية relay) |
| `state` | حالة اللاعب (hp/alive/weapon/...) | عند تغيّر الحالة، بفاصل أدنى `STATE_MIN_MS = 150ms`، وعند فتح القناة |
| `event` | أحداث لعب مستقبلية | عند الحاجة |
| `ping` / `pong` | لقياس RTT | دوريًا |
| `bye` | مغادرة نظيفة | عند إزالة الطرف |

---

## 6. دورة حياة الاتصال (ConnectionManager)

الثوابت في `connectionManager.js`:

| الثابت | القيمة | المعنى |
| --- | --- | --- |
| `POS_INTERVAL_MS` | 1000 | إرسال حضور خشن كل ثانية أثناء الحركة على الأقل |
| `POS_HEARTBEAT_MS` | 3000 | نبضة حضور لو واقف (إذا ما اتبعتش pos خلال 3ث) |
| `POS_MOVE_EPS` | 26 | تغيّر أكبر من كده يستاهل `pos` فوري (مع قفل ≥ 250ms) |
| `DIAL_FALLBACK_MS` | 3500 | لو الـ id أكبر (مش المُبادر): ننتظر 3.5ث ثم نبدأ احتياطيًا |
| `GRACE_MS` | 4500 | مهلة سماح بعد `disconnected` قبل التحويل لـ relay |
| `CONNECT_TIMEOUT_MS` | 8000 | watchdog: اتصال ماوصلش `connected` خلال 8ث → relay |
| `RELAY_MOVE_MS` | 250 | أقصى 4 هرتز لحركة relay لكل طرف |
| `RELAY_IDLE_MS` | 1500 | واقف من غير حركة → نبضة خامدة فقط (توفير على السيرفر) |
| `RELAY_EVENT_MAX` | 380 | أقصى طول JSON للحدث فوق relay (هامش تحت حد 512 بايت) |

### 6.1 من يبدأ الاتصال؟ (منع التصادم / Glare)

- **المُبادر** = صاحب الـ id الأصغر أبجديًا (UUID hex). الطرف الأكبر **ينتظر** `DIAL_FALLBACK_MS`
  وبعدها يبدأ هو كاحتياط لو مفيش offer وصل.
- لو حصلت offer من طرف أنا بادرت له أصلًا → **glare rollback**: نتخلى عن المحاولة المحلية
  ونقبل الواردة (الأصغر يفوز).
- الاتصالات الواردة تُقبل حتى `inboundMax = 8` طرفًا (فوق الجيران الخمسة) لأن جارًا قد يبادر
  لطرف مش في قائمته (القوائم غير متماثلة بالضرورة).
- `ProximityGroupManager` يفرض: ≤ 5 اتصالات صادرة، ≤ 8 واردة إضافية، cooldown `dwellMs = 1500ms`
  قبل إعادة محاولة نفس الطرف (يمنع حلقات إعادة الاتصال).
- عند إزالة طرف: `bye` على `drc.e` + `sig bye` عبر WS + إغلاق الـ PC.

### 6.2 مراحل الاتصال

1. `welcome.p2p` يحدد `iceServers`، `maxPeers`، والقائمة الأولية.
2. `{t:'p2p', peers}` → `applyGroup` → يضيف الجدد ويحذف الخارجين.
3. المُبادر ينشئ `PeerConnection` ويرسل `offer`؛ الطرف الآخر يرد بـ `answer`؛
   الاثنان يتبادلان `ice` (والـ ICE اللي يوصل قبل الـ offer يُخزَّن في `earlyIce` ويُطبَّق لاحقًا).
4. لو أي طرف ماوصلش `connected` خلال **8 ثوانٍ** → watchdog → **relay**.
   (هذا ما يحدث بشكل طبيعي في شبكات تحجب UDP أو في المتصفح المدمج.)
5. أي رسالة relay واردة من طرف قريب → تُرقّى تلقائيًا لعلاقة relay (مع `hello` + `state`) حتى
   لو الطرف التاني ما وصلنيش watchdog بعد.
6. `disconnected` → مهلة سماح 4.5ث → لو لسه مش `connected` → relay.
7. الطرف اللي إحنا عليه relay ووصل offer/answer ناجح → اتصال مباشر ونتخلص من relay.
8. لو الطرف اختفى (bye أو فشل) → إزالة من المجموعة والمخزن وعرض اللاعب البعيد.

### 6.3 قيود رسائل relay من جهة العميل

- حركة: `{ k:'m', b:<base64(19B)> }` — تُرسل عند تغيّر الموقع (> 1.5 وحدة) أو تغيّر `move`/`anim`،
  بحد أقصى 4 هرتز، **أو** نبضة خاملة كل 1.5 ثانية لو مفيش أي تغيير.
- أحداث: `{ k:'e', d:<event> }` — فقط إذا كان طول `JSON.stringify({v:1,t,...})` ≤ 380 حرف (وإلا
  يُتجاهل — الأحداث الكبيرة لا تُرسل فوق relay).
- السيرفر بدوره يرفض > 25/ث أو > 512 بايت أو خارج النطاق.

---

## 7. ICE والتكلفة

- الافتراضي من السيرفر (`iceServers(env)`): STUN فقط (Cloudflare + Google) — **مجاني**.
- `env.ICE_SERVERS` (اختياري): JSON لمصفوفة `RTCIceServer[]` لو رغبت في إضافة TURN لاحقًا
  (مش مطلوب؛ التصميم يعمل بـ STUN + relay الـ DO المحدود).
- الـ DO الجديد؟ **لا يوجد**. نفس `GameRoom` (`island-v5-<room>`) — لا زيادة في تكلفة الـ DO.
- لا حركة لاعبة تمر على PostgreSQL أو Supabase Realtime — `pos` الخشن فقط في ذاكرة الـ DO
  (ويُحفظ ضمن حالة اللاعب في SQLite الخاصة بالـ DO كأي حقل آخر).
- `welcome.p2p` و`p2p` و`sig` و`rly` رسائل صغيرة (JSON). relay محدود بـ 25/ث و512 بايت.

### تقدير الحمل (بدون ادّعاءات)

| الحالة | الحمل على السيرفر لكل لاعب |
| --- | --- |
| جار متصل WebRTC مباشر | `pos` ~1/ث + heartbeat WS 1/15ث + ping/pong دوري — لا حركة |
| جار عبر relay | + ≤ 4 حركة/ث أثناء الحركة أو ~0.67/ث واقف (نبضة 1500ms) + أحداث ≤ 380 حرف |
| المجموعات | إعادة حساب واحدة كل 600ms للغرفة كلها + رسالة `p2p` فقط عند التغيير |

> ⚠️ **لم يُجرَ load test حقيقي بأعداد كبيرة.** الاختبار الحي تم بـ 8 عملاء WS فقط
> (انظر §9). لا يصح الادّعاء بدعم 1000 لاعب قبل قياس فعلي.

---

## 8. دمج العميل (`game.js` / `main.js`)

- **الدخول:** checkbox «العب أونلاين» في القائمة → `POST /api/register` (اسم إنجليزي
  `^[A-Za-z0-9_]{3,16}$` + PIN 4–6) → توكن JWT للـ WS. الوضع المحلي (بدون إنترنت) باقٍ كما هو.
- `Game.initNet()` يمرّر `token` و`iceServers` إلى `WebRTCConnectionManager` ويعرّضه في `window.__net`
  (وكذلك `window.__game` للاختبار).
- `updateNet(dt)` (تُستدعى كل إطار من حلقة اللعبة) ترسل حالة اللاعب المحلية.
- **اللاعب البعيد:** `ensureRemotePlayer(peerId, profile)` يضيف لاعبًا في `remotePlayers`
  ويدخله في `players` (للرسم بالتوكن الدائري نفسه)، مع `InterpolationBuffer` باسم
  `p2p_<username>` لتمييزه.
- `applyRemoteSample(peerId, sample)` يغذّي المخزن؛ `updateRemotePlayers(dt)` يعرض العينة
  المستوفاة (بتأخير 100ms) ويحرّك اللاعب البعيد.
- `onRemoteEvent(peerId, msg)` يتعامل مع `hello`/`state`/`bye`.
- **اللافتة:** `diagnostics.js` + عنصر `#hud-net` في HUD: مثال
  «🟢 مباشر 0 · relay 1 · مجموعة 1» مع tooltip فيه إحصاءات إضافية.
- **ملاحظة تشغيل:** في التبويب غير المركّز يوقف المتصفح `requestAnimationFrame`، فلا تتحدث حلقة
  اللعبة (`game.time` ثابت) — لكن WS والـ callbacks شغالة. هذا سلوك متصفح وليس عطل شبكة.

---

## 9. الاختبارات — ما تم التحقق منه فعلًا

### 9.1 اختبارات الوحدة (`game/tests/net.test.mjs`) — 18/18

```powershell
node --test --test-timeout=15000 --test-reporter=spec game/tests/net.test.mjs
```

تغطي: ترميز/فك ترميز الحركة (19 بايت، رفض التالف/الإصدار الغلط/القيم الشاذة)، مقارنة `seq`
عبر الالتفاف، أحداث `drc.e`، `computePeers` (الحد 5، hysteresis 900/1125، الأولوية للجيران
الحاليين)، `recomputeGroups` (التغييرات فقط)، `handleSignal` (تمرير، رفض الذاتي/الجهل/التكرار/الحد
60/10ث/الحجم >16KB/البعيد `far`)، `handleRelay` (حد 25/ث، 512 بايت، البعيد مرفوض)،
`iceServers`، `ProximityGroupManager` (الميزانية، cooldown، الوارد)، `InterpolationBuffer`،
`SendRateAdapter`، `ConnectionManager` (عرض وارد + glare + ICE مبكر + fallback relay +
أحداث/حركة relay + قيد 4 هرتز + النبضة الخاملة + watchdog 8ث + ترقية relay + الرسائل العربية
التشخيصية).

### 9.2 اختبار حي متعدد اللاعبين (`game/tests/live-multi.mjs`) — 8 عملاء WS

```powershell
# 1) Supabase وهمي (REST) على 54399:
node game/tests/mock-supabase.mjs 54399
# 2) Wrangler محلي على 8787 (من game/worker):
npx wrangler dev --ip 127.0.0.1 --port 8787 --var SUPABASE_URL:http://127.0.0.1:54399
# 3) التشغيل:
node game/tests/live-multi.mjs
```

آخر نتيجة **ALL PASSED**:

- `welcome.p2p` موجود: `{ on:true, proto:1, maxPeers:5, radius:900, exitRadius:1125, ice:[STUN] }`.
- 8 لاعبين متقاربين → كل واحد عنده **5 جيران بالضبط** (مش full mesh)، والقوائم فيها ids صحيحة
  بدون النفس وبدون تكرار.
- `p2p` updates خفيفة: `[6,6,5,4,3,1,1,1]` في مرحلة التجمع.
- relay بين جيران: 40 رسالة سريعة → استلم الطرف الآخر **25** فقط + `error rate` للمرسل؛
  رسالة > 512 بايت مرفوضة؛ رسالة صغيرة تمر.
- فرّق اللاعبين تدريجيًا (حركة واقعية بخطوات) لمجموعتين على مسافة ~3400 → كل لاعب جيرانه **3**
  من نفس مجموعته فقط.
- إشارة `offer` للبعيد → `sig_err { reason:'far' }` ولا تصل للمستقبل.
- relay للبعيد مرفوض (0)، وللقريب يمر (1).

### 9.3 اختبار حيّ بمتصفحين (Chrome المدمج في بيئة التطوير) — عبر relay

- لاعبان `p2p_alice` و`p2p_bob` في غرفة `main` على نفس الـ bundle: الاتصال استقر على **relay**
  بعد watchdog؛ الأسماء ظهرت في الطرفين.
- حركة `bob` (x 1800 → 2001) وصلت لـ `alice`: آخر عينة `seq=105` عند `(2001, 1321)`،
  وطبقة العرض حرّكت اللاعب البعيد لنفس الإحداثيات.
- العكس: محاكاة حركة `alice` (x 1800 → 1608) وصلت لـ `bob` عبر relay، واللاعب البعيد اتحرك
  إلى ~`(1632, 1246)` ثم يتقارب مع الاستيفاء.
- **لم يتحقق** في هذا الاختبار: اتصال WebRTC **مباشر** (بدون relay) — لأن متصفح بيئة التطوير
  المدمج (Electron/Chrome 152) لا يجمع أي ICE candidates (`c=IN IP4 0.0.0.0`، 0 مرشحين).
  يحتاج اختبارًا في Chrome/Edge/Firefox حقيقي (خطوات §10).

### 9.4 اختبارات جسر المنصة ← اللعبة (Phase 4أ)

```powershell
node --test --test-timeout=15000 --test-reporter=spec game/tests/platform-ticket.test.mjs
```

**8/8 ناجحة** (مع `net.test.mjs`: 26/26):

- `gamePlayLink` في الموقع: يتحقق من جلسة الطالب عبر `/auth/me` ثم يوقّع تذكرة
  `{ typ:'play', uid, name, grade, exp }` بـ `BRIDGE_TOKEN` ويعيد `url` على شكل
  `<GAME_ORIGIN>/?pt=<ticket>`؛ حساب موقوف → 403، جلسة غير صالحة → 401، بدون `GAME_ORIGIN` → 503.
- المسار الاحتياطي (بدون `BRIDGE_TOKEN` على الموقع): يستدعي `POST <GAME>/api/auth/platform/bridge`
  بكوكي المنصة، واللعبة تتحقق من `/api/auth/me` عند `MAIN_ORIGIN` الثابت وتصدر التذكرة.
- `playTicketData`: يرفض المنتهي/المستقبلي جدًا/نوع `admin`/الـ `uid` غير الصالح/التوقيع المغيّر،
  ويحوّل `grade` غير الصالح إلى 11.
- `platformUsername`: ثابت لكل طالب، مختلف بين الطلاب، ومشتق من السر (HMAC-SHA256) فلا يمكن تخمينه.
- `/api/auth/platform`: أول دخول ينشئ بروفايل لعبة بـ `pin_hash` عشوائي (HMAC لـ 32 بايت hex
  غير قابل للتخمين عبر `/api/register`)، والدخول التاني يعيد نفس البروفايل بدون إنشاء،
  و`/api/register` بالـ PIN لا يستطيع ادعاء الحساب (401 `bad_pin`)، والحساب الموقوف → 403.

**اختبار حي محلي** (ضد `wrangler dev` 8787 + `mock-supabase` 54399، بعد `npm run build` في
`game/client`): تذكرة موقّعة بـ `BRIDGE_TOKEN` من `.dev.vars` → `/api/auth/platform` يرجع 200
`created:true` ثم `created:false` بنفس البروفايل، توكن اللعبة يعمل على `/api/me`، التذاكر
التالفة/المنتهية/تذكرة الأدمن → 401، والبروفايل في الـ DB بـ `pin_hash` من نوع `hmac$`،
والـ bundle المخدوم (`index-CryR-z3g.js`) يحتوي معالجة `/api/auth/platform` و`pt`.

---

## 10. اختبار WebRTC المباشر في متصفح حقيقي (خطوات)

1. `cd game/client && npm run build` ثم شغّل `wrangler dev` محليًا من `game/worker` (كما في §9.2)
   مع `mock-supabase` (أو Supabase B).
2. افتح `http://127.0.0.1:8787` في **نافذتين** بمتصفح حقيقي (مثال: Chrome عادي + Chrome
   نافذة خاصة، أو جهازان على نفس الشبكة/جهازين مختلفين).
3. في كل نافذة: اسم إنجليزي مختلف + PIN `1234` + تفعيل «العب أونلاين» → دخول.
4. في الـ Console (أو من `window.__net.status()`):
   - قبل: `direct: 0, relay: 0` → بعد ثوانٍ: `direct: 1` و`relay: 0` إن نجح الاتصال المباشر.
   - `window.__net.status().metrics` لازم يبيّن `signalTx/signalRx > 0` و`relayTx/relayRx = 0`.
   - تحقق أن `window.__net.peers.size >= 1` وأن `relayPeers` فاضية.
5. حرّك اللاعب في نافذة → لازم الثاني يشوف اللاعب البعيد يتحرك بسلاسة.
6. اختبار الحجب (TURN/relay): شغّل أحد المتصفحين بشبكة تحجب UDP (أو استخدم devtools
   Network conditions / جدار ناري) → بعد 8 ثوانٍ لازم يتحول إلى `relay: 1` وتستمر الحركة بمعدل أقل.
7. لاختبار 6+ لاعبين حقيقيين: افتح 6–8 نوافذ/أجهزة في نفس المنطقة → كل لاعب لازم يشوف
   **5 جيران كحد أقصى** (`group: 5`) والـ `p2p updates` محدودة.

---

## 11. الحدود الحالية والمخاطر (بصراحة)

1. **اللعب الجماعي الحقيقي غير موصول بعد:** اللاعبون البعيدون يُعرضون ويتحركون، لكن الأسئلة
   والصناديق والمكافآت والقتال بين اللاعبين لسه محلية. بروتوكول الـ DO القديم
   (`mv/interact/answer/atk/bank`) جاهز لكن غير مستخدم من العميل.
2. **WebRTC المباشر غير متحقق في المتصفح المدمج** (0 ICE candidates) — تم التحقق من relay فقط
   حيًّا بمتصفحين؛ مسار WebRTC المباشر مغطى باختبارات وحدة بعناصر وهمية فقط (بدون شبكة حقيقية).
3. **لا load test حقيقي** بأعداد كبيرة أو ظروف شبكة سيئة (فقد حزم، ليتنسي عالية).
4. **relay مش بديل عن WebRTC:** مصمم للفشل الاستثنائي (معدل منخفض جدًا، 512 بايت، 25/ث).
   لو نسبة كبيرة من اللاعبين فشلوا في الاتصال المباشر (شبكات مؤسسية صارمة)، الحمل على الـ DO
   هيزيد — الحل: TURN اختياري عبر `ICE_SERVERS` (قد يكون مدفوعًا، خارج نطاق التكلفة الصفرية).
5. **الدخول من المنصة (Phase 4أ) منفَّذ على الفرع محليًا:** زر «🎮 العب» للطالب المسجّل يطلب
   `/api/game/play-ticket` ← تذكرة قصيرة العمر (90 ثانية) ← `<GAME>/?pt=<ticket>` ←
   `POST /api/auth/platform` ← جلسة لعبة لحساب مربوط بالطالب (بدون PIN). الدخول بالـ PIN
   (`/api/register`) باقٍ للحسابات المستقلة/القديمة. **غير منشور** (يحتاج `BRIDGE_TOKEN` متطابقًا
   على الـ Workerين و`GAME_ORIGIN` على الموقع)، ولم يُختبر بعد في متصفح حقيقي من زر الموقع.
6. **خدمة الـ WS:** لا يوجد حد «اتصال واحد لكل لاعب» في جزء الـ P2P (الـ DO الأصلي بيقفل
   الاتصال القديم لنفس الـ pid عند فتح WS جديد — انظر `room.js`).
7. **`window.__net` و`window.__game`** مكشوفان للاختبار/التشخيص — مقبول للتطوير، لازم مراجعة
   قبل الإنتاج.

---

## 12. الخطوات التالية (مقترحة)

- **Phase 4أ — جسر المنصة ودخول اللاعب ✅ (منفَّذ محليًا، غير منشور):** تذكرة لعب موقّعة بـ
  `BRIDGE_TOKEN` من الموقع (`GET /api/game/play-ticket`، مع مسار احتياطي عبر
  `POST /api/auth/platform/bridge` يتحقق من كوكي المنصة عند `MAIN_ORIGIN`) → `POST /api/auth/platform`
  في Worker اللعبة → إنشاء/ربط بروفايل لعبة باسم مشتق من `uid` (HMAC) مع `pin_hash` عشوائي غير
  قابل للتخمين → game JWT؛ والعميل يقرأ `?pt=` ويمسحه من الرابط ويدخل تلقائيًا؛ وزر «🎮 العب»
  ظاهر في `Navbar` للمستخدم المسجّل. الاختبارات: `platform-ticket.test.mjs` 8/8 + اختبار حي محلي
  (§9.4). المتبقي: اختبار المتصفح الحقيقي والنشر.
- **Phase 4ب — توصيل بروتوكول اللعب للـ DO:** أسئلة/إجابات/بنك/قتال server-authoritative مع
  الحفاظ على الحركة على P2P.
- **Phase 5 — الشخصيات والواجهة ولوحة الأدمن:** عرض إحصاءات `p2p` (موجودة في `/internal/live`)
  في لوحة الأدمن، وتحسين الشخصيات/الواجهة.
- **Phase 6 — load tests، تحديث `game/README.md` و`game/PROJECT-STATUS.md`، ثم النشر بإذن
  المستخدم، واختبار WebRTC في متصفح حقيقي.**

---

## 13. مرجع سريع للأوامر

```powershell
# اختبارات الوحدة
node --test --test-timeout=15000 --test-reporter=spec game/tests/net.test.mjs
node --test --test-timeout=15000 --test-reporter=spec game/tests/platform-ticket.test.mjs

# بناء العميل (بعد أي تعديل في game/client)
cd D:\CodeAcademy\game\client; npm run build

# سيرفر محلي للاختبار الحي (mock Supabase على 54399 + wrangler على 8787)
node game\tests\mock-supabase.mjs 54399
cd D:\CodeAcademy\game\worker
npx wrangler dev --ip 127.0.0.1 --port 8787 --var SUPABASE_URL:http://127.0.0.1:54399

# الاختبار الحي
node game\tests\live-multi.mjs

# بعد إعادة البناء: لازم إعادة تشغيل wrangler dev وإلا الأصول الجديدة ترجع 404
```
