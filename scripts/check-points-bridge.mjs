#!/usr/bin/env node
// ============================================================================
//  فحص سريع (آمن) لجسر النقاط بعد النشر — لا يحتاج أي بيانات دخول ولا يعدّل شيئًا.
//
//  يستخدم:
//    node scripts/check-points-bridge.mjs
//  متغيرات اختيارية:
//    PLATFORM_ORIGIN (افتراضي https://codeacademy2.drcode.workers.dev)
//    GAME_ORIGIN     (افتراضي https://drcode-game.drcode-game.workers.dev)
//
//  الفحوصات:
//    1) GET  {platform}/api/version               → 200 + apiVersion
//    2) POST {platform}/api/internal/points/credit  بدون توقيع → 401 bad_signature
//       (503 bridge_not_configured معناها السر POINTS_BRIDGE_SECRET مش مضبوط)
//    3) POST {game}/api/internal/points/credit-gc   بدون توقيع → 401 bad_signature
//    4) GET  {platform}/api/wallet                 بدون تسجيل دخول → 401
//    5) GET  {game}/api/wallet                     بدون تسجيل دخول → 401
// ============================================================================

const PLATFORM_ORIGIN = String(process.env.PLATFORM_ORIGIN || 'https://codeacademy2.drcode.workers.dev').replace(/\/+$/, '');
const GAME_ORIGIN = String(process.env.GAME_ORIGIN || 'https://drcode-game.drcode-game.workers.dev').replace(/\/+$/, '');
const TIMEOUT_MS = 15_000;

let failures = 0;
let warnings = 0;

function ok(msg) { console.log(`  \x1b[32m✔\x1b[0m ${msg}`); }
function fail(msg) { failures++; console.log(`  \x1b[31m✘\x1b[0m ${msg}`); }
function warn(msg) { warnings++; console.log(`  \x1b[33m!\x1b[0m ${msg}`); }
function info(msg) { console.log(`    ${msg}`); }

async function call(method, url, { body, headers } = {}) {
  let lastErr;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await fetch(url, {
        method,
        headers: { accept: 'application/json', ...(headers || {}) },
        body,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const text = await res.text();
      let data = null;
      try { data = text ? JSON.parse(text) : null; } catch { /* non-JSON */ }
      return { ok: true, status: res.status, data, text };
    } catch (err) {
      lastErr = err;
      if (attempt === 1) await new Promise((r) => setTimeout(r, 800));
    }
  }
  return { ok: false, error: String((lastErr && lastErr.message) || lastErr) };
}

async function checkVersion() {
  console.log(`\n[1/5] نسخة المنصة — GET ${PLATFORM_ORIGIN}/api/version`);
  const r = await call('GET', `${PLATFORM_ORIGIN}/api/version`);
  if (!r.ok) return fail(`تعذّر الاتصال: ${r.error}`);
  if (r.status !== 200) return fail(`HTTP ${r.status}: ${r.text.slice(0, 200)}`);
  const v = r.data && r.data.apiVersion;
  if (!v) return fail(`الرد لا يحتوي apiVersion: ${r.text.slice(0, 200)}`);
  ok(`apiVersion = ${v}`);
  if (v !== '2026.12.27.1') {
    warn('النسخة المنشورة مختلفة عن 2026.12.27.1 المتوقعة من الكود — تأكد أن Edge Function api اتنشرت بعد آخر تعديل.');
  }
}

async function checkUnsignedBridge(label, url, step) {
  console.log(`\n[${step}/5] ${label} — POST ${url} (بدون توقيع)`);
  const r = await call('POST', url, {
    body: '{}',
    headers: { 'content-type': 'application/json' },
  });
  if (!r.ok) return fail(`تعذّر الاتصال: ${r.error}`);
  const err = r.data && r.data.error;
  if (r.status === 401 && err === 'bad_signature') {
    return ok('الطلب غير الموقّع مرفوض (401 bad_signature) — المسار منشور.');
  }
  if (r.status === 503 && err === 'bridge_not_configured') {
    return fail('المسار منشور لكن السر POINTS_BRIDGE_SECRET (أو BRIDGE_TOKEN) غير مضبوط على الخادم.');
  }
  if (r.status === 401 && err === 'unauthorized') {
    return fail('الخادم المنشور بيرد "unauthorized" قبل ما يوصل للمسار — غالبًا النسخة القديمة لسه منشورة (المسار الجديد مش موجود).');
  }
  fail(`رد غير متوقع: HTTP ${r.status} ${r.text.slice(0, 200)}`);
}

async function checkWalletAuth(label, url, step) {
  console.log(`\n[${step}/5] ${label} — GET ${url} (بدون تسجيل دخول)`);
  const r = await call('GET', url);
  if (!r.ok) return fail(`تعذّر الاتصال: ${r.error}`);
  if (r.status === 401 || r.status === 403) {
    return ok(`محمي بـ HTTP ${r.status} كما هو متوقع.`);
  }
  if (r.status === 404) {
    return fail('المسار غير موجود (404) — انشر النسخة الجديدة من الخادم.');
  }
  fail(`رد غير متوقع: HTTP ${r.status} ${r.text.slice(0, 200)}`);
}

console.log('فحص جسر النقاط (قراءة فقط)');
console.log(`  المنصة: ${PLATFORM_ORIGIN}`);
console.log(`  اللعبة: ${GAME_ORIGIN}`);

await checkVersion();
await checkUnsignedBridge('المنصة: استقبال نقاط من اللعبة', `${PLATFORM_ORIGIN}/api/internal/points/credit`, 2);
await checkUnsignedBridge('اللعبة: استقبال كوينز من المنصة', `${GAME_ORIGIN}/api/internal/points/credit-gc`, 3);
await checkWalletAuth('المنصة: محفظة النقاط', `${PLATFORM_ORIGIN}/api/wallet`, 4);
await checkWalletAuth('اللعبة: محفظة الكوينز', `${GAME_ORIGIN}/api/wallet`, 5);

console.log('');
if (failures > 0) {
  console.log(`النتيجة: ${failures} فحص فاشل، ${warnings} تحذير.`);
  process.exit(1);
}
console.log(`النتيجة: كل الفحوصات نجحت${warnings ? ` (${warnings} تحذير)` : ''}.`);
