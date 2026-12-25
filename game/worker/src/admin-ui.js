// ============================================================================
// واجهة لوحة الأدمن (HTML + CSS + JS في صفحة واحدة بلا اعتماديات خارجية).
// ملاحظة: هذا الملف يُصدَّر كقالب نصي (template literal)، لذلك لا تستخدم
// علامات backtick أو ${ أو الشرطة المائلة العكسية داخل المحتوى.
// ============================================================================

export const ADMIN_HTML = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"/>
<meta name="theme-color" content="#070b14"/>
<title>إدارة عالم دكتور كود</title>
<link rel="preconnect" href="https://fonts.googleapis.com"/>
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin/>
<link href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;800&display=swap" rel="stylesheet"/>
<style>
:root{--bg:#070b14;--card:#101827;--card2:#0c1424;--line:#1e293b;--line2:#2b3d58;--txt:#eef2ff;--muted:#93a3ba;--gold:#fcd34d;--red:#fb7185;--green:#34d399;--cyan:#22d3ee;--violet:#8b5cf6;--amber:#f59e0b}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:radial-gradient(1100px 560px at 88% -12%,#0f2038 0%,transparent 62%),radial-gradient(800px 460px at -5% 0%,#171033 0%,transparent 56%),var(--bg);color:var(--txt);font-family:Cairo,system-ui,-apple-system,"Segoe UI",sans-serif;min-height:100vh;line-height:1.55}
button,input,select,textarea{font-family:inherit}
button{cursor:pointer;border:1px solid var(--line2);background:#162134;color:var(--txt);border-radius:10px;padding:8px 13px;min-height:38px;font-size:13px;font-weight:600;transition:background .15s,border-color .15s,transform .05s;white-space:nowrap;touch-action:manipulation}
button:hover{background:#1c2a42;border-color:#36506e}
button:active{transform:translateY(1px)}
button:focus-visible,input:focus-visible,select:focus-visible,textarea:focus-visible{outline:2px solid var(--cyan);outline-offset:1px}
button:disabled{opacity:.5;cursor:default;transform:none}
button.primary{background:linear-gradient(135deg,#0891b2,#7c3aed);border-color:transparent;color:#fff;font-weight:700}
button.primary:hover{filter:brightness(1.1)}
button.danger{border-color:#5b2530;color:var(--red);background:#1d1520}
button.danger:hover{background:#2a1822}
button.ghost{background:transparent}
button.sm{min-height:32px;padding:5px 9px;font-size:12px;border-radius:8px}
button.on{border-color:#1f6f4a;color:var(--green);background:#0f241c}
.hidden{display:none!important}
header{display:flex;align-items:center;gap:10px;padding:10px 18px;border-bottom:1px solid var(--line);position:sticky;top:0;background:#070b14e6;backdrop-filter:blur(10px);z-index:20}
.logo{width:38px;height:38px;flex:none;border-radius:11px;background:linear-gradient(135deg,var(--cyan),var(--violet));display:grid;place-items:center;font-weight:800;color:#06101f;font-size:14px}
header h1{font-size:16px;margin:0;flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.net{font-size:11px;border-radius:999px;padding:2px 9px;border:1px solid var(--line2);color:var(--muted);white-space:nowrap}
.net.ok{color:var(--green);border-color:#1f6f4a}
.net.bad{color:var(--red);border-color:#5b2530}
main{max-width:1180px;margin:0 auto;padding:14px 16px 60px}
.gate{max-width:420px;margin:12vh auto;background:var(--card);border:1px solid var(--line);border-radius:20px;padding:24px;text-align:center}
.gate input{width:100%;margin:14px 0;padding:13px 14px;border-radius:12px;border:1px solid var(--line2);background:#0d1526;color:var(--txt);font-size:15px;min-height:46px}
.tabs{display:flex;gap:6px;margin:0 0 14px;overflow-x:auto;-webkit-overflow-scrolling:touch;scrollbar-width:none;position:sticky;top:59px;z-index:10;background:#070b14f2;padding:8px 2px;border-bottom:1px solid var(--line);backdrop-filter:blur(8px)}
.tabs::-webkit-scrollbar{display:none}
.tabs button{flex:none;background:#0f1829}
.tabs button.on{background:linear-gradient(135deg,#0e7490,#6d28d9);border-color:transparent;color:#fff}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(128px,1fr));gap:9px;margin-bottom:14px}
.stat{background:var(--card);border:1px solid var(--line);border-radius:13px;padding:10px 12px;min-width:0}
.stat b{display:block;font-size:20px;line-height:1.3}
.stat span{color:var(--muted);font-size:11.5px}
.stat small{display:block;color:var(--muted);font-size:11px}
.card{background:var(--card);border:1px solid var(--line);border-radius:15px;padding:13px 14px;margin-bottom:13px}
.card.sub{background:var(--card2);border-radius:12px;margin-bottom:10px}
.card h2{font-size:14.5px;margin:0 0 8px;display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.row{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:9px}
.row:last-child{margin-bottom:0}
.grow{flex:1;min-width:150px}
input,select,textarea{background:#0d1526;border:1px solid var(--line2);color:var(--txt);border-radius:9px;padding:8px 10px;font-size:13px;min-height:38px;max-width:100%}
input[type=checkbox],input[type=radio]{min-height:0;width:18px;height:18px;accent-color:#22d3ee;padding:0;flex:none}
textarea{width:100%;min-height:76px;resize:vertical;line-height:1.6}
input:focus,select:focus,textarea:focus{border-color:var(--cyan)}
label.check{display:flex;gap:8px;align-items:flex-start;cursor:pointer}
label.check span{display:flex;flex-direction:column;gap:2px}
.field{display:flex;flex-direction:column;gap:4px;min-width:0}
.field .flabel{font-size:12.5px;font-weight:700}
.field em{font-style:normal}
.grid2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px 14px}
.grid3{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:9px 12px}
.grid4{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:9px 12px}
.wrap{overflow:auto;-webkit-overflow-scrolling:touch;border:1px solid var(--line);border-radius:12px;background:var(--card2)}
table{width:100%;border-collapse:collapse;font-size:12.5px}
th,td{padding:8px 9px;text-align:right;border-bottom:1px solid var(--line);vertical-align:middle}
th{color:var(--muted);font-weight:600;background:#0e1728;white-space:nowrap;font-size:12px}
tr:last-child td{border-bottom:0}
tbody tr:hover td{background:#121d31}
td.acts{white-space:nowrap}
td.acts button{margin-inline-start:4px}
.qtext{max-width:430px;min-width:180px;line-height:1.55}
.qtext .cor{display:block;color:var(--green);font-size:11.5px;margin-top:2px}
.tiny{font-size:11.5px;color:var(--muted)}
.muted{color:var(--muted)}
.empty{padding:22px 10px;text-align:center;color:var(--muted);font-size:12.5px}
.pill{display:inline-block;font-size:11px;border-radius:999px;padding:1px 8px;border:1px solid var(--line2);white-space:nowrap;line-height:1.7}
.pill.ok{color:var(--green);border-color:#1f6f4a;background:#0e241c}
.pill.no{color:var(--red);border-color:#5b2530;background:#241318}
.pill.warn{color:var(--gold);border-color:#6b531a;background:#221b0c}
.pill.info{color:var(--cyan);border-color:#155e75;background:#0b1c26}
.pill.vio{color:#c4b5fd;border-color:#4c3d8f;background:#171331}
.opt{display:flex;gap:7px;align-items:center;margin-bottom:6px}
.opt input[type=text]{flex:1;min-width:0}
.foot{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:10px}
.toast{position:fixed;bottom:18px;left:50%;transform:translateX(-50%) translateY(20px);background:#111c30;border:1px solid var(--line2);padding:10px 18px;border-radius:12px;opacity:0;transition:.22s;pointer-events:none;z-index:90;font-size:13px;max-width:92vw;text-align:center;box-shadow:0 10px 30px #0008}
.toast.show{opacity:1;transform:translateX(-50%) translateY(0)}
.toast.ok{border-color:#1f6f4a}
.toast.bad{border-color:#7f2a3a}
.errlist{margin:8px 0 0;padding:8px 10px;background:#241318;border:1px solid #5b2530;border-radius:9px;color:#fecdd3;font-size:12px;max-height:160px;overflow:auto}
.errlist div{margin-bottom:3px}
.detail-box{background:#0b1424;border:1px dashed var(--line2);border-radius:10px;padding:10px;display:flex;flex-direction:column;gap:10px}
.detail-box .kv{display:flex;flex-wrap:wrap;gap:6px 16px;font-size:12px;color:var(--muted)}
.detail-box .kv b{color:var(--txt);font-weight:600}
.hpbar{display:inline-block;width:64px;height:7px;border-radius:99px;background:#22304a;overflow:hidden;vertical-align:middle;margin-inline-start:5px}
.hpbar i{display:block;height:100%;background:var(--green)}
.bulkbar{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:9px;padding:9px 10px;background:#0e1a2e;border:1px solid #1e3a5f;border-radius:11px}
@media (max-width:760px){
 header{padding:8px 10px;gap:8px}
 header h1{font-size:13.5px}
 .logo{width:34px;height:34px;border-radius:9px;font-size:12px}
 main{padding:10px 9px 70px}
 .tabs{top:51px;margin:0 -9px 12px;padding:8px 9px;border-radius:0}
 .stats{grid-template-columns:repeat(2,minmax(0,1fr));gap:7px}
 .stat b{font-size:17px}
 .card{padding:11px 10px;border-radius:13px}
 .grid2,.grid3,.grid4{grid-template-columns:1fr}
 input,select,textarea{font-size:16px;min-height:42px}
 button{min-height:42px;padding:8px 12px}
 button.sm{min-height:36px}
 .row > .grow{min-width:0;flex:1 1 100%}
 .row > select,.row > input[type=number]{flex:1 1 130px;min-width:0}
 th,td{padding:7px 7px;font-size:12px}
 .qtext{max-width:240px;min-width:150px}
 th{font-size:11px}
 .toast{bottom:12px;max-width:94vw}
}
</style>
</head>
<body>
<header>
  <div class="logo">DR</div>
  <h1>إدارة عالم دكتور كود</h1>
  <span id="net" class="net">—</span>
  <button id="logout" class="hidden ghost">خروج</button>
</header>

<div id="gate" class="gate">
  <div class="logo" style="margin:0 auto 10px">DR</div>
  <h2 style="margin:0">لوحة الأدمن</h2>
  <p class="tiny">اكتب توكن الأدمن (ADMIN_TOKEN) للدخول.</p>
  <p class="tiny">أو ادخل من زر «أدمن اللعبة» في لوحة الموقع الأساسي — يفتحك مباشرة ويحفظ الجلسة تلقائيًا.</p>
  <input id="token" type="password" placeholder="التوكن" autocomplete="off"/>
  <button class="primary" id="gate-go" style="width:100%">دخول</button>
  <p id="gate-err" class="tiny" style="color:var(--red)"></p>
</div>

<main id="app" class="hidden">
  <div class="stats" id="stats"></div>
  <nav class="tabs" id="tabs">
    <button data-tab="live">مباشر</button>
    <button data-tab="lessons">الدروس</button>
    <button data-tab="questions">الأسئلة</button>
    <button data-tab="players">اللاعبون</button>
    <button data-tab="board">المتصدرون</button>
    <button data-tab="settings">الإعدادات</button>
    <button data-tab="reports">التقارير</button>
    <button data-tab="alerts">التنبيهات</button>
  </nav>

  <section id="tab-live" class="hidden">
    <div class="card">
      <h2>الحالة المباشرة للعالم <span class="pill info hidden" id="lv-lock">الغرفة مقفلة</span></h2>
      <div class="row">
        <button class="primary" data-act="lv-refresh">تحديث</button>
        <label class="tiny check" style="display:inline-flex;align-items:center;gap:6px;cursor:pointer"><input type="checkbox" id="lv-auto" checked/> تحديث تلقائي كل 4 ثوانٍ</label>
        <span id="lv-at" class="tiny"></span>
      </div>
      <div class="stats" id="lv-stats" style="margin-top:10px"></div>
      <p id="lv-arena" class="tiny" style="margin:0 0 8px"></p>
      <div class="wrap" id="lv-pwrap"><table id="lv-players"></table></div>
      <h2 style="margin-top:14px">قائمة الانتظار <span class="tiny" id="lv-qcount"></span></h2>
      <div class="wrap" id="lv-qwrap"><table id="lv-queue"></table></div>
    </div>
  </section>

  <section id="tab-lessons" class="hidden">
    <div class="card">
      <h2>الدروس</h2>
      <div class="row">
        <button class="primary" data-act="ls-new">+ درس جديد</button>
        <input id="ls-search" class="grow" type="search" placeholder="بحث بالعنوان أو الكود..."/>
        <select id="ls-grade">
          <option value="">كل الصفوف</option>
          <option value="10">الصف 10</option>
          <option value="11">الصف 11</option>
          <option value="12">الصف 12</option>
        </select>
        <button data-act="ls-reload">تحديث</button>
        <span id="ls-count" class="tiny"></span>
      </div>
    </div>
    <div class="card hidden" id="ls-form">
      <h2 id="ls-form-title">درس جديد</h2>
      <input type="hidden" id="lsf-id"/>
      <div class="grid3">
        <label class="field"><span class="flabel">الكود</span><input id="lsf-code" maxlength="24" placeholder="مثال: 1-1"/><span class="tiny">حروف إنجليزية وأرقام و . _ - فقط</span></label>
        <label class="field"><span class="flabel">عنوان الدرس</span><input id="lsf-title" maxlength="160" placeholder="اسم الدرس بالعربية"/></label>
        <label class="field"><span class="flabel">الصف</span><select id="lsf-grade"><option value="10">10</option><option value="11">11</option><option value="12">12</option></select></label>
        <label class="field"><span class="flabel">الفصل</span><input id="lsf-chapter" type="number" inputmode="numeric" min="0" max="999" value="1"/></label>
        <label class="field"><span class="flabel">الترتيب</span><input id="lsf-sort" type="number" inputmode="numeric" min="-10000" max="10000" value="0"/></label>
        <label class="field"><span class="flabel">المقرر</span><input id="lsf-course" maxlength="60" value="programming-ai"/></label>
      </div>
      <div class="foot">
        <label class="check tiny"><input type="checkbox" id="lsf-active"/><span><b>مفعّل</b> — تظهر أسئلته داخل اللعبة</span></label>
        <button class="primary" data-act="ls-save">حفظ الدرس</button>
        <button data-act="ls-cancel">إلغاء</button>
      </div>
    </div>
    <div class="wrap"><table id="ls-table"></table></div>
  </section>

  <section id="tab-questions" class="hidden">
    <div class="card">
      <h2>الأسئلة <span class="tiny" id="q-count"></span></h2>
      <div class="row">
        <button class="primary" data-act="q-new">+ سؤال جديد</button>
        <button data-act="q-import-toggle">استيراد JSON</button>
        <select id="q-lesson"><option value="">كل الدروس</option></select>
        <select id="q-difficulty">
          <option value="">كل المستويات</option>
          <option value="easy">سهل</option>
          <option value="medium">متوسط</option>
          <option value="hard">صعب</option>
        </select>
        <select id="q-status">
          <option value="">كل الحالات</option>
          <option value="active">مفعّل</option>
          <option value="inactive">مخفي</option>
        </select>
        <input id="q-search" class="grow" type="search" placeholder="بحث في نص السؤال..."/>
        <button data-act="q-refresh">تحديث</button>
      </div>
      <div class="bulkbar hidden" id="q-bulk">
        <span id="q-selcount" class="tiny"></span>
        <button class="sm" data-act="qb-activate">تفعيل</button>
        <button class="sm" data-act="qb-deactivate">إخفاء</button>
        <select id="qb-lesson" aria-label="الدرس المنقول إليه"></select>
        <button class="sm" data-act="qb-move">نقل إلى الدرس</button>
        <button class="sm danger" data-act="qb-delete">حذف</button>
        <button class="sm ghost" data-act="qb-clear">إلغاء التحديد</button>
      </div>
    </div>

    <div class="card hidden" id="q-import">
      <h2>استيراد أسئلة (JSON)</h2>
      <p class="tiny">الصق مصفوفة أسئلة أو كائنًا يحتوي <b>questions</b>. كل سؤال: <b>text</b> (أو <b>text_ar</b>)، <b>options</b> (خياران إلى 4)، <b>correct</b> أو <b>correct_index</b> (يبدأ من 0)، واختياريًا <b>difficulty</b> و<b>explanation</b> و<b>is_active</b>. الحد الأقصى 500 سؤال.</p>
      <div class="grid3" style="margin-top:8px">
        <label class="field"><span class="flabel">الدرس</span><select id="imp-lesson"></select></label>
        <label class="field"><span class="flabel">الصف</span><select id="imp-grade"><option value="10">10</option><option value="11">11</option><option value="12">12</option></select></label>
        <label class="field"><span class="flabel">المستوى الافتراضي</span><select id="imp-diff"><option value="easy">سهل</option><option value="medium" selected>متوسط</option><option value="hard">صعب</option></select></label>
      </div>
      <label class="field" style="margin-top:8px"><span class="flabel">الأسئلة (JSON)</span><textarea id="imp-json" dir="ltr" style="text-align:left" placeholder='[{"text":"...","options":["أ","ب","ج"],"correct":1,"difficulty":"easy"}]'></textarea></label>
      <div class="row" style="margin-top:8px">
        <label class="check tiny"><input type="checkbox" id="imp-skip"/><span><b>تجاهل الأسئلة غير الصالحة</b> — يستورد الصالح ويذكر أرقام الأخطاء</span></label>
      </div>
      <div class="foot">
        <button class="primary" data-act="imp-go">استيراد</button>
        <button data-act="imp-cancel">إغلاق</button>
      </div>
      <div id="imp-err" class="errlist hidden"></div>
    </div>

    <div class="card hidden" id="q-form">
      <h2 id="qf-title">سؤال جديد</h2>
      <input type="hidden" id="qf-id"/>
      <div class="grid3">
        <label class="field"><span class="flabel">الدرس</span><select id="qf-lesson"></select></label>
        <label class="field"><span class="flabel">الصف</span><select id="qf-grade"><option value="10">10</option><option value="11">11</option><option value="12">12</option></select></label>
        <label class="field"><span class="flabel">المستوى</span><select id="qf-difficulty"><option value="easy">سهل</option><option value="medium">متوسط</option><option value="hard">صعب</option></select></label>
      </div>
      <label class="field" style="margin-top:8px"><span class="flabel">نص السؤال</span><textarea id="qf-text" maxlength="2000" placeholder="اكتب نص السؤال..."></textarea></label>
      <div style="margin-top:8px">
        <span class="flabel">الخيارات <span class="tiny">(اختر دائرة الإجابة الصحيحة)</span></span>
        <div id="qf-options" style="margin-top:5px"></div>
        <button class="sm" data-act="qf-add-opt" id="qf-add-opt">+ إضافة خيار</button>
      </div>
      <label class="field" style="margin-top:8px"><span class="flabel">الشرح (اختياري)</span><textarea id="qf-expl" maxlength="2000" placeholder="لماذا هذه الإجابة صحيحة؟"></textarea></label>
      <div class="foot">
        <label class="check tiny"><input type="checkbox" id="qf-active" checked/><span><b>مفعّل</b></span></label>
        <button class="primary" data-act="qf-save">حفظ السؤال</button>
        <button data-act="qf-cancel">إلغاء</button>
      </div>
    </div>

    <div class="wrap"><table id="q-table"></table></div>
    <div class="row" style="margin-top:9px;justify-content:center">
      <button class="sm" data-act="q-prev" id="q-prev">السابق</button>
      <span id="q-page" class="tiny"></span>
      <button class="sm" data-act="q-next" id="q-next">التالي</button>
    </div>
  </section>

  <section id="tab-players" class="hidden">
    <div class="card">
      <h2>اللاعبون <span class="tiny" id="pl-count"></span></h2>
      <div class="row">
        <input id="pl-search" class="grow" type="search" placeholder="بحث باسم اللاعب..."/>
        <select id="pl-grade">
          <option value="">كل الصفوف</option>
          <option value="10">الصف 10</option>
          <option value="11">الصف 11</option>
          <option value="12">الصف 12</option>
        </select>
        <select id="pl-status">
          <option value="">الكل</option>
          <option value="active">نشط</option>
          <option value="banned">محظور</option>
        </select>
        <button data-act="pl-refresh">تحديث</button>
      </div>
      <p class="tiny" style="margin:6px 0 0">اضغط «تفاصيل» لعرض البطاقة الكاملة وتعديل النقاط أو الصف أو فك قفل PIN أو الطرد.</p>
    </div>
    <div class="wrap"><table id="pl-table"></table></div>
  </section>

  <section id="tab-board" class="hidden">
    <div class="card">
      <h2>المتصدرون</h2>
      <div class="row">
        <input id="bd-term" class="grow" maxlength="40" placeholder="اسم موسم محدد (اتركه فارغًا للترتيب العام)"/>
        <button class="primary" data-act="bd-load">عرض الترتيب</button>
      </div>
    </div>
    <div class="wrap" style="margin-bottom:13px"><table id="bd-table"></table></div>
    <div class="card">
      <h2>المواسم واللقطات</h2>
      <div class="row">
        <input id="bd-snap-term" class="grow" maxlength="40" placeholder="اسم الموسم للحفظ، مثال: 2026-T1"/>
        <button data-act="bd-snapshot">حفظ لقطة الموسم</button>
        <button data-act="bd-seasons">تحديث المواسم</button>
      </div>
      <p class="tiny" style="margin:6px 0 0">اللقطة تنسخ LP/KP/XP الحالي لكل اللاعبين تحت اسم الموسم (وتستبدل لقطة نفس الموسم إن وُجدت).</p>
    </div>
    <div class="wrap"><table id="bd-seasons"></table></div>
  </section>

  <section id="tab-settings" class="hidden">
    <div class="card">
      <h2>إعدادات اللعب</h2>
      <p class="tiny" style="margin:0 0 8px">تُطبَّق فورًا على الغرف المفتوحة بعد الحفظ. زر «إعادة الافتراضي» يملأ الحقول بالقيم الافتراضية فقط ثم اضغط «حفظ الإعدادات».</p>
      <div class="row">
        <button class="primary" data-act="st-save">حفظ الإعدادات</button>
        <button data-act="st-defaults">إعادة الافتراضي</button>
        <button data-act="st-reload">تحديث من الخادم</button>
        <span id="st-at" class="tiny"></span>
      </div>
    </div>
    <div id="st-groups"></div>
  </section>

  <section id="tab-reports" class="hidden">
    <div class="card">
      <h2>التقارير <span class="tiny" id="rp-count"></span></h2>
      <div class="row"><button class="primary" data-act="rp-reload">تحديث</button></div>
    </div>
    <div class="wrap"><table id="rp-table"></table></div>
  </section>

  <section id="tab-alerts" class="hidden">
    <div class="card">
      <h2>التنبيهات <span class="tiny" id="al-count"></span></h2>
      <div class="row"><button class="primary" data-act="al-reload">تحديث</button></div>
    </div>
    <div class="wrap"><table id="al-table"></table></div>
  </section>
</main>

<div id="toast" class="toast"></div>

<script>
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var TABS = ['live', 'lessons', 'questions', 'players', 'board', 'settings', 'reports', 'alerts'];
  var DIFF_AR = { easy: 'سهل', medium: 'متوسط', hard: 'صعب' };
  var ZONES_AR = { wilds: 'البراري', library: 'المكتبة', factory: 'المصنع', safe: 'الساحة الآمنة', arena: 'الحلبة', roads: 'الممرات' };
  var token = '';
  try { token = localStorage.getItem('drgame_admin_token') || ''; } catch (e) { token = ''; }
  var state = {
    tab: 'lessons', lessons: [], questions: [], qTotal: 0, qOffset: 0, qLimit: 50, selected: {}, qEditingId: '',
    players: [], openPlayer: '', settings: null, defaults: null, liveBusy: false, liveTimer: null, rep: [], alerts: []
  };

  var SETTINGS_UI = [
    { title: 'نقاط التعلم LP', note: 'تُمنح عند الإجابة الصحيحة ولا تُسرق.', items: [
      { key: 'daily_lp_cap', label: 'سقف LP اليومي', kind: 'int', min: 0, max: 100000, def: 200, hint: 'أقصى LP يكسبه اللاعب في اليوم (يتصفّر منتصف ليل UTC).' },
      { key: 'season_target_lp', label: 'هدف الموسم (LP)', kind: 'int', min: 100, max: 1000000, def: 1000, hint: 'الهدف الإجمالي لترتيب الموسم.' },
      { key: 'reward_lp_easy', label: 'LP للسؤال السهل', kind: 'int', min: 0, max: 1000, def: 10, hint: 'نقاط التعلم عند الإجابة الصحيحة.' },
      { key: 'reward_lp_medium', label: 'LP للسؤال المتوسط', kind: 'int', min: 0, max: 1000, def: 12, hint: 'نقاط التعلم عند الإجابة الصحيحة.' },
      { key: 'reward_lp_hard', label: 'LP للسؤال الصعب', kind: 'int', min: 0, max: 1000, def: 15, hint: 'نقاط التعلم عند الإجابة الصحيحة.' }
    ] },
    { title: 'نقاط KP والمنافسة', note: 'نقاط محمولة تُسرق عند القتل في PvP وتُودع في البنك.', items: [
      { key: 'reward_kp_easy', label: 'KP للسؤال السهل', kind: 'int', min: 0, max: 1000, def: 10, hint: 'نقاط KP المحمولة.' },
      { key: 'reward_kp_medium', label: 'KP للسؤال المتوسط', kind: 'int', min: 0, max: 1000, def: 16, hint: 'نقاط KP المحمولة.' },
      { key: 'reward_kp_hard', label: 'KP للسؤال الصعب', kind: 'int', min: 0, max: 1000, def: 25, hint: 'نقاط KP المحمولة.' },
      { key: 'streak_bonus_kp', label: 'مكافأة السلسلة (KP)', kind: 'int', min: 0, max: 1000, def: 6, hint: 'تُضاف كل 3 إجابات صحيحة متتالية.' },
      { key: 'arena_win_kp', label: 'مكافأة الفوز بالحلبة (KP)', kind: 'int', min: 0, max: 5000, def: 150, hint: 'KP للفائز الأخير في حدث الحلبة.' }
    ] },
    { title: 'الغرفة والحلبة و PvP', note: 'تُطبَّق فورًا على الغرف المفتوحة.', items: [
      { key: 'max_players', label: 'سعة الغرفة (عدد اللاعبين)', kind: 'int', min: 1, max: 200, def: 50, hint: 'الحد الأقصى للمتصلين معًا؛ الباقي يدخل قائمة الانتظار.' },
      { key: 'arena_interval_min', label: 'فاصل الحلبة (دقائق)', kind: 'int', min: 1, max: 240, def: 30, hint: 'الوقت بين نهاية حلبة وبداية التي تليها.' },
      { key: 'arena_duration_sec', label: 'مدة الحلبة (ثوانٍ)', kind: 'int', min: 30, max: 900, def: 180, hint: 'مدة حدث الحلبة.' },
      { key: 'pvp_enabled', label: 'PvP مفعّل', kind: 'bool', def: true, hint: 'إيقافه يمنع الهجمات ويوقف بدء أحداث الحلبة.' }
    ] }
  ];
  var SETTING_LABELS = {};
  SETTINGS_UI.forEach(function (g) { g.items.forEach(function (it) { SETTING_LABELS[it.key] = it.label; }); });

  var ERR_TEXT = {
    unauthorized: 'انتهت الجلسة — سجّل الدخول من جديد',
    bad_json: 'رد غير صالح من الخادم',
    server: 'خطأ في الخادم — حاول مجددًا',
    not_found: 'العنصر غير موجود',
    network: 'تعذّر الاتصال بالخادم — تحقق من الشبكة',
    code_exists: 'كود الدرس مستخدم بالفعل',
    code_required: 'كود الدرس مطلوب',
    code_invalid: 'الكود يقبل حروفًا إنجليزية وأرقامًا و . _ - فقط (حتى 24 خانة)',
    title_required: 'عنوان الدرس مطلوب',
    title_too_long: 'العنوان طويل جدًا',
    grade_invalid: 'الصف غير صالح (10 أو 11 أو 12)',
    chapter_invalid: 'رقم الفصل غير صالح',
    sort_invalid: 'الترتيب غير صالح',
    course_invalid: 'اسم المقرر غير صالح',
    lesson_has_questions: 'لا يمكن حذف درس يحتوي أسئلة (انقلها أو احذفها أولًا)',
    lesson_required: 'اختر الدرس أولًا',
    lesson_invalid: 'الدرس المحدد غير صالح',
    text_required: 'نص السؤال مطلوب (3 أحرف على الأقل)',
    text_too_long: 'نص السؤال طويل جدًا (الحد 2000)',
    options_required: 'أضف خيارين على الأقل',
    options_max4: 'الحد الأقصى 4 خيارات',
    option_empty: 'لا تترك خيارًا فارغًا في المنتصف',
    option_too_long: 'أحد الخيارات طويل جدًا',
    correct_index_invalid: 'حدد الإجابة الصحيحة',
    explanation_too_long: 'الشرح طويل جدًا (الحد 2000)',
    questions_required: 'أضف أسئلة للاستيراد',
    invalid_items: 'توجد أسئلة غير صالحة في الملف',
    no_valid_items: 'لا توجد أسئلة صالحة للاستيراد',
    too_many: 'العدد أكبر من الحد المسموح (500)',
    ids_required: 'حدد أسئلة أولًا',
    ids_invalid: 'اختيار غير صالح',
    bad_action: 'إجراء غير معروف',
    id_required: 'المعرّف مفقود',
    id_invalid: 'المعرّف غير صالح',
    no_changes: 'لم تُدخل أي تعديل',
    no_fields: 'لا توجد حقول للتعديل',
    no_settings: 'أرسل إعدادًا واحدًا على الأقل',
    unknown_key: 'مفتاح إعداد غير معروف',
    room_unreachable: 'تعذّر الوصول إلى غرفة اللعب',
    kick_failed: 'تعذّر طرد اللاعب',
    term_required: 'اكتب اسم الموسم أولًا',
    no_players: 'لا يوجد لاعبون'
  };
  function codeText(code) { return ERR_TEXT[code] || code || 'خطأ'; }
  function errMsg(b) {
    if (!b) return 'تعذّر الاتصال بالخادم';
    if (b.error === 'invalid_items' && b.errors && b.errors.length) {
      var nErr = b.errors.length;
      return (nErr === 1 ? 'يوجد خطأ واحد' : (nErr === 2 ? 'يوجد خطآن' : 'توجد ' + nErr + ' أخطاء')) +
        ' — ' + (nErr === 1 ? 'في' : (nErr === 2 ? 'أولهما في' : 'أولها في')) + ' السؤال رقم ' + (Number(b.errors[0].index) + 1) + ': ' + codeText(b.errors[0].error);
    }
    var e = String(b.error || '');
    if (b.key && SETTING_LABELS[b.key]) {
      if (e.indexOf('range_') === 0) return '«' + SETTING_LABELS[b.key] + '»: القيمة خارج النطاق المسموح';
      if (e.indexOf('bad_') === 0) return '«' + SETTING_LABELS[b.key] + '»: قيمة غير صالحة';
    }
    if (e.indexOf('bad_') === 0) {
      var adj = { lp: 'LP', kp: 'KP', bank: 'البنك', coins: 'العملات' };
      var k = e.slice(4);
      if (adj[k]) return 'قيمة ' + adj[k] + ' غير صالحة';
    }
    return ERR_TEXT[e] || e || 'خطأ غير معروف';
  }

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (ch) {
      return ch === '&' ? '&amp;' : ch === '<' ? '&lt;' : ch === '>' ? '&gt;' : ch === '"' ? '&quot;' : '&#39;';
    });
  }
  function num(v) { var n = Number(v); return Number.isFinite(n) ? n : 0; }
  function fmtNum(v) { return num(v).toLocaleString('en-US'); }
  function fmtDate(v) {
    if (!v) return '—';
    var d = new Date(v);
    if (isNaN(d.getTime())) return '—';
    try { return d.toLocaleDateString('ar-EG', { month: 'short', day: 'numeric' }) + ' ' + d.toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' }); }
    catch (e) { return d.toISOString().slice(0, 16).replace('T', ' '); }
  }
  function ago(v) {
    if (!v) return '—';
    var t = new Date(v).getTime();
    if (!Number.isFinite(t)) return '—';
    var s = Math.max(0, Math.round((Date.now() - t) / 1000));
    if (s < 45) return 'الآن';
    if (s < 3600) return 'قبل ' + Math.round(s / 60) + ' د';
    if (s < 86400) return 'قبل ' + Math.round(s / 3600) + ' س';
    return 'قبل ' + Math.round(s / 86400) + ' ي';
  }
  function fmtClock(ms) {
    var s = Math.max(0, Math.round(num(ms) / 1000));
    var m = Math.floor(s / 60);
    var r = s % 60;
    return m + ':' + (r < 10 ? '0' : '') + r;
  }
  function cut(v, max) { var s = String(v == null ? '' : v); return s.length > max ? s.slice(0, max) + '…' : s; }
  function toBool(v) { return v === true || v === 'true' || v === 1 || v === '1'; }

  function setNet(ok) {
    var el = $('net');
    if (!el) return;
    el.textContent = ok ? 'متصل' : 'غير متصل';
    el.className = 'net ' + (ok ? 'ok' : 'bad');
  }

  var toastTimer = null;
  function toast(text, kind) {
    var el = $('toast');
    if (!el) return;
    el.textContent = text;
    el.className = 'toast show ' + (kind === 'ok' ? 'ok' : kind === 'bad' ? 'bad' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.className = 'toast'; }, 2800);
  }

  async function api(path, opts) {
    opts = opts || {};
    var headers = { 'x-admin-token': token };
    var init = { method: opts.method || 'GET', headers: headers };
    if (opts.body !== undefined) {
      headers['content-type'] = 'application/json';
      init.body = JSON.stringify(opts.body);
    }
    var res;
    try {
      res = await fetch('/api' + path, init);
    } catch (e) {
      setNet(false);
      return { ok: false, error: 'network' };
    }
    setNet(true);
    var body = null;
    try { body = await res.json(); } catch (e) { body = { ok: false, error: 'bad_json' }; }
    if (res.status === 401 && path !== '/admin/sso' && path !== '/admin/sso-bridge') {
      logout();
      return { ok: false, error: 'unauthorized' };
    }
    if (body && typeof body === 'object' && body.ok === undefined) body.ok = res.ok;
    return body || { ok: false, error: 'bad_json' };
  }

  async function run(btn, fn) {
    if (btn && btn.disabled) return;
    var old = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = '...'; }
    try {
      await fn();
    } catch (e) {
      toast('خطأ غير متوقع: ' + String((e && e.message) || e), 'bad');
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = old; }
    }
  }
  // ------------------------------------------------------------------ auth
  function logout() {
    token = '';
    stopLivePoll();
    try { localStorage.removeItem('drgame_admin_token'); } catch (e) {}
    $('app').classList.add('hidden');
    $('logout').classList.add('hidden');
    $('gate').classList.remove('hidden');
  }

  async function exchangeSso() {
    var url;
    try { url = new URL(window.location.href); } catch (e) { return false; }
    var ticket = url.searchParams.get('t') || url.searchParams.get('ticket');
    if (!ticket) return false;
    url.searchParams.delete('t');
    url.searchParams.delete('ticket');
    window.history.replaceState(null, '', url.pathname + (url.search || '') + (url.hash || ''));
    try {
      var res = await fetch('/api/admin/sso', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ticket: ticket })
      });
      var data = await res.json().catch(function () { return null; });
      if (!res.ok || !data || !data.ok || !data.token) return false;
      token = data.token;
      try { localStorage.setItem('drgame_admin_token', token); } catch (e) {}
      return true;
    } catch (e) { return false; }
  }

  async function gateLogin() {
    var t = $('token').value.trim();
    if (!t) { $('gate-err').textContent = 'اكتب التوكن أولًا'; return; }
    var btn = $('gate-go');
    btn.disabled = true;
    $('gate-err').textContent = '';
    try {
      var res = await fetch('/api/admin/summary', { headers: { 'x-admin-token': t } });
      if (!res.ok) {
        $('gate-err').textContent = res.status === 401 ? 'التوكن غير صحيح' : 'تعذّر الدخول (' + res.status + ')';
        return;
      }
      token = t;
      try { localStorage.setItem('drgame_admin_token', t); } catch (e) {}
      $('token').value = '';
      await enter();
    } catch (e) {
      $('gate-err').textContent = 'تعذّر الاتصال بالخادم';
    } finally {
      btn.disabled = false;
    }
  }

  async function enter() {
    $('gate').classList.add('hidden');
    $('app').classList.remove('hidden');
    $('logout').classList.remove('hidden');
    setNet(true);
    var initial = String(location.hash || '').replace('#', '');
    if (TABS.indexOf(initial) < 0) {
      try { initial = localStorage.getItem('drgame_admin_tab') || 'lessons'; } catch (e) { initial = 'lessons'; }
    }
    if (TABS.indexOf(initial) < 0) initial = 'lessons';
    await Promise.all([loadSummary(), loadLessons()]);
    showTab(initial);
  }

  function showTab(name) {
    if (TABS.indexOf(name) < 0) name = 'lessons';
    state.tab = name;
    try { localStorage.setItem('drgame_admin_tab', name); } catch (e) {}
    TABS.forEach(function (t) {
      var sec = $('tab-' + t);
      if (sec) sec.classList.toggle('hidden', t !== name);
      var btn = document.querySelector('[data-tab="' + t + '"]');
      if (btn) btn.classList.toggle('on', t === name);
    });
    var active = document.querySelector('[data-tab="' + name + '"]');
    if (active && active.scrollIntoView) {
      try { active.scrollIntoView({ block: 'nearest', inline: 'center' }); } catch (e) {}
    }
    stopLivePoll();
    if (name === 'live') { loadLive(); startLivePoll(); }
    else if (name === 'lessons') loadLessons();
    else if (name === 'questions') { if (!state.lessons.length) loadLessons().then(loadQuestions); else loadQuestions(); }
    else if (name === 'players') loadPlayers();
    else if (name === 'board') loadBoard();
    else if (name === 'settings') loadSettings();
    else if (name === 'reports') loadReports();
    else if (name === 'alerts') loadAlerts();
  }

  // ------------------------------------------------------------------ summary
  function statHtml(value, label, extra) {
    return '<div class="stat"><b>' + value + '</b><span>' + label + '</span>' + (extra ? '<small>' + extra + '</small>' : '') + '</div>';
  }

  async function loadSummary() {
    var r = await api('/admin/summary');
    if (!r.ok) return;
    $('stats').innerHTML =
      statHtml(fmtNum(r.profiles), 'اللاعبون', fmtNum(r.banned) + ' محظور') +
      statHtml(fmtNum(r.lessons), 'الدروس', fmtNum(r.activeLessons) + ' مفعّل') +
      statHtml(fmtNum(r.questions), 'الأسئلة', fmtNum(r.activeQuestions) + ' مفعّل') +
      statHtml(fmtNum(r.openReports), 'بلاغات مفتوحة') +
      statHtml(fmtNum(r.openAlerts), 'تنبيهات مفتوحة');
  }

  // ------------------------------------------------------------------ live
  function stopLivePoll() {
    if (state.liveTimer) { clearInterval(state.liveTimer); state.liveTimer = null; }
  }
  function startLivePoll() {
    stopLivePoll();
    var auto = $('lv-auto');
    if (!auto || !auto.checked) return;
    state.liveTimer = setInterval(function () {
      if (document.hidden || state.tab !== 'live') return;
      var a = $('lv-auto');
      if (!a || !a.checked) return;
      loadLive();
    }, 4000);
  }

  async function loadLive() {
    if (state.liveBusy) return;
    state.liveBusy = true;
    try {
      var r = await api('/admin/live');
      if (!r.ok) {
        $('lv-lock').classList.add('hidden');
        $('lv-stats').innerHTML = '<div class="stat" style="grid-column:1/-1"><b>تعذّر التحديث</b><span>' + esc(errMsg(r)) + '</span></div>';
        $('lv-arena').textContent = '';
        $('lv-players').innerHTML = '';
        $('lv-queue').innerHTML = '';
        $('lv-qcount').textContent = '';
        $('lv-at').textContent = 'آخر محاولة ' + fmtDate(new Date().toISOString());
        return;
      }
      renderLive(r);
    } finally {
      state.liveBusy = false;
    }
  }

  function renderLive(r) {
    var now = num(r.now) || Date.now();
    var arena = r.arena || {};
    var st = r.settings || {};
    var players = r.players || [];
    var queue = r.queue || [];
    var lock = $('lv-lock');
    if (r.locked) lock.classList.remove('hidden'); else lock.classList.add('hidden');

    var arenaValue, arenaLabel;
    if (arena.active) {
      arenaValue = fmtClock(num(arena.remaining) * 1000);
      arenaLabel = 'الحلبة جارية';
    } else if (arena.nextAt) {
      arenaValue = fmtClock(Math.max(0, num(arena.nextAt) - now));
      arenaLabel = 'الحلبة القادمة بعد';
    } else {
      arenaValue = '—';
      arenaLabel = 'الحلبة';
    }
    $('lv-stats').innerHTML =
      statHtml(fmtNum(r.online) + ' / ' + fmtNum(r.capacity), 'المتصلون الآن', 'السعة ' + fmtNum(r.capacity)) +
      statHtml(fmtNum(r.queued), 'في قائمة الانتظار') +
      statHtml(arenaValue, arenaLabel) +
      statHtml(st.pvpEnabled === false ? 'موقوف' : 'مفعّل', 'PvP', 'الحلبة كل ' + fmtNum(st.arenaIntervalMin) + ' د · ' + fmtNum(st.arenaDurationSec) + ' ث') +
      statHtml(st.dailyLpCap != null ? fmtNum(st.dailyLpCap) : '—', 'سقف LP اليومي');

    if (arena.active) {
      $('lv-arena').textContent = 'الحلبة جارية — متبقٍ ' + fmtClock(num(arena.remaining) * 1000) + ' — مشاركون: ' + fmtNum(arena.participants) + ' — نصف القطر: ' + fmtNum(arena.radius) + (arena.winner ? ' — الفائز الأخير: ' + arena.winner : '');
    } else {
      $('lv-arena').textContent = 'لا توجد حلبة جارية الآن.' + (arena.winner ? ' الفائز الأخير: ' + arena.winner : '');
    }
    $('lv-at').textContent = 'آخر تحديث ' + fmtDate(new Date().toISOString());

    if (!players.length) {
      $('lv-players').innerHTML = '<tbody><tr><td class="empty">لا يوجد لاعبون متصلون الآن.</td></tr></tbody>';
    } else {
      var h = '<thead><tr><th>اللاعب</th><th>الصف</th><th>المستوى</th><th>LP</th><th>KP</th><th>البنك</th><th>عملات</th><th>الصحة</th><th>المنطقة</th><th>الحالة</th><th>في الغرفة</th><th></th></tr></thead><tbody>';
      players.forEach(function (p) {
        var hp = Math.max(0, Math.min(100, Math.round((num(p.hp) / Math.max(1, num(p.maxHp) || 100)) * 100)));
        h += '<tr>' +
          '<td><b>' + esc(p.name || '—') + '</b><div class="tiny" dir="ltr" style="text-align:right">' + esc(cut(p.id || '', 13)) + '</div></td>' +
          '<td>' + esc(p.grade != null ? p.grade : '—') + '</td>' +
          '<td>' + fmtNum(p.level) + '</td>' +
          '<td>' + fmtNum(p.lp) + '</td>' +
          '<td>' + fmtNum(p.kp) + '</td>' +
          '<td>' + fmtNum(p.bank) + '</td>' +
          '<td>' + fmtNum(p.coins) + '</td>' +
          '<td>' + fmtNum(p.hp) + '/' + fmtNum(p.maxHp) + '<span class="hpbar"><i style="width:' + hp + '%"></i></span></td>' +
          '<td>' + esc(ZONES_AR[p.zone] || p.zone || '—') + '</td>' +
          '<td>' + (p.alive ? '<span class="pill ok">حي</span>' : '<span class="pill no">مُنتظر</span>') + ' ' + (p.pvp ? '<span class="pill no">PvP</span>' : '<span class="pill ok">آمن</span>') + '</td>' +
          '<td class="tiny">' + esc(ago(p.joined)) + '</td>' +
          '<td class="acts"><button class="sm danger" data-act="live-kick" data-id="' + esc(p.id) + '" data-name="' + esc(p.name || '') + '">طرد</button></td>' +
          '</tr>';
      });
      $('lv-players').innerHTML = h + '</tbody>';
    }

    $('lv-qcount').textContent = queue.length ? '(' + fmtNum(queue.length) + ')' : '';
    if (!queue.length) {
      $('lv-queue').innerHTML = '<tbody><tr><td class="empty">قائمة الانتظار فارغة.</td></tr></tbody>';
    } else {
      var qh = '<thead><tr><th>#</th><th>اللاعب</th><th>ينتظر منذ</th><th></th></tr></thead><tbody>';
      queue.forEach(function (q) {
        qh += '<tr><td>' + fmtNum(q.position) + '</td><td>' + esc(q.name || '—') + ' <span class="tiny" dir="ltr">' + esc(cut(q.pid || '', 13)) + '</span></td><td class="tiny">' + esc(ago(q.at)) + '</td>' +
          '<td class="acts"><button class="sm danger" data-act="live-kick" data-id="' + esc(q.pid) + '" data-name="' + esc(q.name || '') + '">إزالة</button></td></tr>';
      });
      $('lv-queue').innerHTML = qh + '</tbody>';
    }
  }
  // ------------------------------------------------------------------ lessons
  function lessonById(id) {
    for (var i = 0; i < state.lessons.length; i += 1) if (state.lessons[i].id === id) return state.lessons[i];
    return null;
  }
  function lessonLabel(l) { return l.code + ' — ' + l.title_ar + ' (صف ' + l.grade + ')'; }

  function fillLessonSelect(sel, lessons, current, withAll) {
    if (!sel) return;
    var html = withAll ? '<option value="">' + (withAll === true ? 'كل الدروس' : esc(withAll)) + '</option>' : '';
    lessons.forEach(function (l) {
      html += '<option value="' + esc(l.id) + '">' + esc(lessonLabel(l)) + '</option>';
    });
    if (!lessons.length && !withAll) html = '<option value="">— لا توجد دروس —</option>';
    sel.innerHTML = html;
    if (current && lessons.some(function (l) { return l.id === current; })) sel.value = current;
    else if (withAll) sel.value = '';
    else if (lessons.length) sel.value = lessons[0].id;
  }

  function renderLessonSelects() {
    var ql = $('q-lesson');
    var curQ = ql ? ql.value : '';
    fillLessonSelect(ql, state.lessons, curQ, true);
    if (curQ && ql && !state.lessons.some(function (l) { return l.id === curQ; })) ql.value = '';
    fillLessonSelect($('imp-lesson'), state.lessons, $('imp-lesson').value, null);
    fillLessonSelect($('qf-lesson'), state.lessons, $('qf-lesson').value, null);
    fillLessonSelect($('qb-lesson'), state.lessons, $('qb-lesson').value, null);
  }

  async function loadLessons() {
    var r = await api('/admin/lessons');
    if (!r.ok) { toast(errMsg(r), 'bad'); return; }
    state.lessons = r.lessons || [];
    renderLessonSelects();
    renderLessons();
  }

  function renderLessons() {
    var q = ($('ls-search').value || '').trim().toLowerCase();
    var grade = $('ls-grade').value;
    var list = state.lessons.filter(function (l) {
      if (grade && String(l.grade) !== grade) return false;
      if (q && String(l.code).toLowerCase().indexOf(q) < 0 && String(l.title_ar).toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
    $('ls-count').textContent = list.length + ' من ' + state.lessons.length + ' درس';
    if (!list.length) {
      $('ls-table').innerHTML = '<tbody><tr><td class="empty">' + (state.lessons.length ? 'لا توجد دروس مطابقة للبحث.' : 'لا توجد دروس بعد — اضغط «+ درس جديد».') + '</td></tr></tbody>';
      return;
    }
    var h = '<thead><tr><th>الكود</th><th>العنوان</th><th>الصف</th><th>الفصل</th><th>الترتيب</th><th>الأسئلة</th><th>الحالة</th><th>إجراءات</th></tr></thead><tbody>';
    list.forEach(function (l) {
      var c = l.questions || { total: 0, active: 0, easy: 0, medium: 0, hard: 0 };
      var id = esc(l.id);
      h += '<tr>' +
        '<td><b dir="ltr" style="display:inline-block">' + esc(l.code) + '</b></td>' +
        '<td>' + esc(l.title_ar) + '<div class="tiny">' + esc(l.course || '') + '</div></td>' +
        '<td>' + esc(l.grade) + '</td>' +
        '<td>' + fmtNum(l.chapter) + '</td>' +
        '<td>' + fmtNum(l.sort) + '</td>' +
        '<td>' + fmtNum(c.total) + ' <span class="tiny">(' + fmtNum(c.active) + ' مفعّل)<br>سهل ' + fmtNum(c.easy) + ' · متوسط ' + fmtNum(c.medium) + ' · صعب ' + fmtNum(c.hard) + '</span></td>' +
        '<td>' + (l.is_active ? '<span class="pill ok">مفعّل</span>' : '<span class="pill">مخفي</span>') + '</td>' +
        '<td class="acts">' +
          '<button class="sm" data-act="ls-edit" data-id="' + id + '">تعديل</button>' +
          '<button class="sm" data-act="ls-toggle" data-id="' + id + '">' + (l.is_active ? 'إخفاء' : 'تفعيل') + '</button>' +
          '<button class="sm" data-act="ls-to-questions" data-id="' + id + '">الأسئلة</button>' +
          '<button class="sm danger" data-act="ls-del" data-id="' + id + '">حذف</button>' +
        '</td>' +
      '</tr>';
    });
    $('ls-table').innerHTML = h + '</tbody>';
  }

  function openLessonForm(lesson) {
    var l = lesson || null;
    $('ls-form-title').textContent = l ? 'تعديل الدرس: ' + l.code : 'درس جديد';
    $('lsf-id').value = l ? l.id : '';
    $('lsf-code').value = l ? l.code : '';
    $('lsf-title').value = l ? l.title_ar : '';
    $('lsf-grade').value = String(l ? l.grade : 11);
    $('lsf-chapter').value = l ? l.chapter : 1;
    $('lsf-sort').value = l ? l.sort : (state.lessons.length + 1) * 10;
    $('lsf-course').value = l ? (l.course || 'programming-ai') : 'programming-ai';
    $('lsf-active').checked = l ? !!l.is_active : false;
    $('ls-form').classList.remove('hidden');
    if ($('ls-form').scrollIntoView) { try { $('ls-form').scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (e) {} }
    try { $('lsf-code').focus(); } catch (e) {}
  }
  function closeLessonForm() {
    $('ls-form').classList.add('hidden');
    $('lsf-id').value = '';
  }

  async function saveLesson() {
    var id = $('lsf-id').value;
    var body = {
      code: $('lsf-code').value.trim(),
      title_ar: $('lsf-title').value.trim(),
      grade: Number($('lsf-grade').value),
      chapter: Number($('lsf-chapter').value),
      sort: Number($('lsf-sort').value),
      course: $('lsf-course').value.trim() || 'programming-ai',
      is_active: $('lsf-active').checked
    };
    if (id) body.id = id;
    var r = await api('/admin/lesson', { method: 'POST', body: body });
    if (!r.ok) { toast(errMsg(r) + (r.error === 'code_exists' && body.code ? ': ' + body.code : ''), 'bad'); return; }
    toast(id ? 'تم حفظ الدرس' : 'تمت إضافة الدرس', 'ok');
    closeLessonForm();
    await Promise.all([loadLessons(), loadSummary()]);
  }

  async function toggleLesson(id) {
    var l = lessonById(id);
    if (!l) return;
    var r = await api('/admin/lesson', { method: 'POST', body: { id: id, is_active: !l.is_active } });
    if (!r.ok) { toast(errMsg(r), 'bad'); return; }
    toast(r.lesson && r.lesson.is_active ? 'تم تفعيل الدرس' : 'تم إخفاء الدرس', 'ok');
    await Promise.all([loadLessons(), loadSummary()]);
  }

  async function deleteLesson(id) {
    var l = lessonById(id);
    if (!l) return;
    var total = l.questions && l.questions.total ? l.questions.total : 0;
    var msg = total > 0
      ? 'حذف الدرس «' + l.title_ar + '» مع ' + total + ' سؤالًا مرتبطًا به؟ لا يمكن التراجع.'
      : 'حذف الدرس «' + l.title_ar + '»؟';
    if (!window.confirm(msg)) return;
    var r = await api('/admin/lesson?id=' + encodeURIComponent(id) + (total > 0 ? '&force=1' : ''), { method: 'DELETE' });
    if (!r.ok) { toast(errMsg(r), 'bad'); return; }
    toast('تم حذف الدرس' + (total > 0 ? ' وأسئلته' : ''), 'ok');
    await Promise.all([loadLessons(), loadSummary()]);
  }
  // ------------------------------------------------------------------ questions
  function questionById(id) {
    for (var i = 0; i < state.questions.length; i += 1) if (state.questions[i].id === id) return state.questions[i];
    return null;
  }

  async function loadQuestions() {
    var p = [];
    var lesson = $('q-lesson').value;
    if (lesson) p.push('lesson_id=' + encodeURIComponent(lesson));
    var diff = $('q-difficulty').value;
    if (diff) p.push('difficulty=' + encodeURIComponent(diff));
    var status = $('q-status').value;
    if (status) p.push('status=' + encodeURIComponent(status));
    var search = $('q-search').value.trim();
    if (search) p.push('search=' + encodeURIComponent(search));
    p.push('limit=' + state.qLimit);
    p.push('offset=' + state.qOffset);
    var r = await api('/admin/questions?' + p.join('&'));
    if (!r.ok) { toast(errMsg(r), 'bad'); return; }
    state.questions = r.questions || [];
    state.qTotal = num(r.total);
    state.selected = {};
    if (state.qOffset > 0 && state.qOffset >= state.qTotal) {
      state.qOffset = Math.max(0, Math.floor(Math.max(0, state.qTotal - 1) / state.qLimit) * state.qLimit);
      return loadQuestions();
    }
    renderQuestions();
  }

  function renderQuestions() {
    var codes = {};
    state.lessons.forEach(function (l) { codes[l.id] = l.code; });
    var list = state.questions;
    $('q-count').textContent = state.qTotal ? '(' + fmtNum(state.qTotal) + ')' : '';
    if (!list.length) {
      $('q-table').innerHTML = '<tbody><tr><td class="empty">لا توجد أسئلة مطابقة. جرّب تغيير الفلاتر أو أضف سؤالًا جديدًا.</td></tr></tbody>';
      $('q-bulk').classList.add('hidden');
      $('q-page').textContent = '';
      $('q-prev').disabled = true;
      $('q-next').disabled = true;
      return;
    }
    var allSel = list.every(function (q) { return !!state.selected[q.id]; });
    var h = '<thead><tr>' +
      '<th><input type="checkbox" id="q-all" title="تحديد الكل"' + (allSel ? ' checked' : '') + '/></th>' +
      '<th>السؤال</th><th>الدرس</th><th>المستوى</th><th>الصف</th><th>الحالة</th><th>إجراءات</th>' +
      '</tr></thead><tbody>';
    list.forEach(function (q) {
      var id = esc(q.id);
      var opts = Array.isArray(q.options) ? q.options : [];
      var cor = opts[Number(q.correct_index)] != null ? opts[Number(q.correct_index)] : '—';
      var diff = q.difficulty || 'medium';
      h += '<tr>' +
        '<td><input type="checkbox" data-qcheck="1" value="' + id + '"' + (state.selected[q.id] ? ' checked' : '') + '/></td>' +
        '<td class="qtext">' + esc(cut(q.text_ar, 160)) +
          '<span class="cor">✓ ' + esc(cut(cor, 90)) + '</span>' +
          (q.explanation_ar ? '<span class="tiny">' + esc(cut(q.explanation_ar, 100)) + '</span>' : '') +
        '</td>' +
        '<td dir="ltr" style="text-align:right">' + esc(codes[q.lesson_id] || '—') + '</td>' +
        '<td><span class="pill ' + (diff === 'easy' ? 'ok' : diff === 'hard' ? 'no' : 'warn') + '">' + esc(DIFF_AR[diff] || diff) + '</span></td>' +
        '<td>' + esc(q.grade) + '</td>' +
        '<td>' + (q.is_active ? '<span class="pill ok">مفعّل</span>' : '<span class="pill">مخفي</span>') + '</td>' +
        '<td class="acts">' +
          '<button class="sm" data-act="q-edit" data-id="' + id + '">تعديل</button>' +
          '<button class="sm" data-act="q-copy" data-id="' + id + '">نسخ</button>' +
          '<button class="sm" data-act="q-toggle" data-id="' + id + '">' + (q.is_active ? 'إخفاء' : 'تفعيل') + '</button>' +
          '<button class="sm danger" data-act="q-del" data-id="' + id + '">حذف</button>' +
        '</td>' +
      '</tr>';
    });
    $('q-table').innerHTML = h + '</tbody>';
    updateBulkBar();
    var from = state.qOffset + 1;
    var to = state.qOffset + list.length;
    $('q-page').textContent = 'عرض ' + fmtNum(from) + '–' + fmtNum(to) + ' من ' + fmtNum(state.qTotal);
    $('q-prev').disabled = state.qOffset <= 0;
    $('q-next').disabled = state.qOffset + list.length >= state.qTotal;
  }

  function updateBulkBar() {
    var ids = Object.keys(state.selected);
    var bar = $('q-bulk');
    if (ids.length) bar.classList.remove('hidden'); else bar.classList.add('hidden');
    $('q-selcount').textContent = 'محدد: ' + fmtNum(ids.length);
  }

  function renderQuestionOptions(options, correct) {
    var opts = Array.isArray(options) ? options.slice(0) : [];
    var n = Math.max(2, Math.min(4, opts.length || 2));
    while (opts.length < n) opts.push('');
    var c = Number(correct);
    if (!Number.isInteger(c) || c < 0 || c >= n) c = 0;
    var html = '';
    for (var i = 0; i < n; i += 1) {
      html += '<div class="opt" data-opt="' + i + '">' +
        '<input type="radio" name="qf-correct" value="' + i + '"' + (i === c ? ' checked' : '') + ' title="الإجابة الصحيحة"/>' +
        '<input type="text" class="opt-text" maxlength="500" placeholder="الخيار ' + (i + 1) + '" value="' + esc(opts[i] || '') + '"/>' +
        (n > 2 ? '<button type="button" class="sm danger" data-act="qf-remove-opt" data-i="' + i + '">حذف</button>' : '') +
        '</div>';
    }
    $('qf-options').innerHTML = html;
    $('qf-add-opt').classList.toggle('hidden', n >= 4);
  }

  function collectOptions() {
    var rows = Array.prototype.slice.call(document.querySelectorAll('#qf-options .opt'));
    var options = [];
    var correct = -1;
    rows.forEach(function (row, i) {
      var input = row.querySelector('.opt-text');
      var radio = row.querySelector('input[type="radio"]');
      options.push(input ? input.value.trim() : '');
      if (radio && radio.checked) correct = i;
    });
    return { options: options, correct: correct };
  }

  function openQuestionForm(q, presetLessonId) {
    if (!state.lessons.length) { toast('أضف درسًا أولًا من تبويب الدروس', 'bad'); return; }
    var lessonId = q && q.lesson_id ? q.lesson_id : (presetLessonId || $('qf-lesson').value || $('q-lesson').value || '');
    renderLessonSelects();
    $('qf-lesson').value = lessonId;
    if (!$('qf-lesson').value) $('qf-lesson').value = state.lessons[0].id;
    state.qEditingId = q && q.id ? q.id : '';
    $('qf-id').value = state.qEditingId;
    $('qf-title').textContent = state.qEditingId ? 'تعديل السؤال' : 'سؤال جديد';
    $('qf-grade').value = String((q && q.grade) || 11);
    $('qf-difficulty').value = (q && q.difficulty) || 'medium';
    $('qf-text').value = q ? (q.text_ar || '') : '';
    $('qf-expl').value = q ? (q.explanation_ar || '') : '';
    $('qf-active').checked = q ? q.is_active !== false : true;
    var opts = q && Array.isArray(q.options) ? q.options : [];
    var correct = q && q.options && q.options.length ? Number(q.correct_index) : 0;
    renderQuestionOptions(opts, correct);
    $('q-form').classList.remove('hidden');
    if ($('q-form').scrollIntoView) { try { $('q-form').scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (e) {} }
    try { $('qf-text').focus(); } catch (e) {}
  }

  function closeQuestionForm() {
    $('q-form').classList.add('hidden');
    state.qEditingId = '';
    $('qf-id').value = '';
  }

  async function saveQuestion() {
    var col = collectOptions();
    if (col.correct < 0) { toast('حدد الإجابة الصحيحة أولًا', 'bad'); return; }
    var body = {
      lesson_id: $('qf-lesson').value,
      grade: Number($('qf-grade').value),
      difficulty: $('qf-difficulty').value,
      text_ar: $('qf-text').value.trim(),
      options: col.options,
      correct_index: col.correct,
      explanation_ar: $('qf-expl').value.trim(),
      is_active: $('qf-active').checked
    };
    if (state.qEditingId) body.id = state.qEditingId;
    var editing = !!state.qEditingId;
    var r = await api('/admin/question', { method: 'POST', body: body });
    if (!r.ok) { toast(errMsg(r), 'bad'); return; }
    toast(editing ? 'تم حفظ السؤال' : 'تمت إضافة السؤال', 'ok');
    closeQuestionForm();
    await Promise.all([loadQuestions(), loadLessons(), loadSummary()]);
  }

  async function toggleQuestion(id) {
    var q = questionById(id);
    if (!q) return;
    var body = {
      id: q.id,
      lesson_id: q.lesson_id,
      grade: q.grade,
      difficulty: q.difficulty,
      text_ar: q.text_ar,
      options: q.options,
      correct_index: q.correct_index,
      explanation_ar: q.explanation_ar || '',
      is_active: !q.is_active
    };
    var r = await api('/admin/question', { method: 'POST', body: body });
    if (!r.ok) { toast(errMsg(r), 'bad'); return; }
    toast(r.question && r.question.is_active ? 'تم تفعيل السؤال' : 'تم إخفاء السؤال', 'ok');
    await Promise.all([loadQuestions(), loadLessons(), loadSummary()]);
  }

  async function deleteQuestion(id) {
    var q = questionById(id);
    if (!q) return;
    if (!window.confirm('حذف هذا السؤال نهائيًا؟')) return;
    var r = await api('/admin/question?id=' + encodeURIComponent(id), { method: 'DELETE' });
    if (!r.ok) { toast(errMsg(r), 'bad'); return; }
    delete state.selected[id];
    toast('تم حذف السؤال', 'ok');
    await Promise.all([loadQuestions(), loadLessons(), loadSummary()]);
  }

  async function bulkAction(action) {
    var ids = Object.keys(state.selected);
    if (!ids.length) { toast('حدد أسئلة أولًا', 'bad'); return; }
    var body = { ids: ids, action: action };
    if (action === 'move') {
      body.lesson_id = $('qb-lesson').value;
      if (!body.lesson_id) { toast('اختر الدرس المنقول إليه', 'bad'); return; }
    }
    if (action === 'delete' && !window.confirm('حذف ' + ids.length + ' سؤالًا نهائيًا؟')) return;
    var r = await api('/admin/questions/bulk', { method: 'POST', body: body });
    if (!r.ok) { toast(errMsg(r), 'bad'); return; }
    var affected = r.affected != null ? r.affected : ids.length;
    toast('تم تنفيذ الإجراء على ' + fmtNum(affected) + ' سؤال', 'ok');
    state.selected = {};
    await Promise.all([loadQuestions(), loadLessons(), loadSummary()]);
  }

  function toggleImport(show) {
    var box = $('q-import');
    var open = show === undefined ? box.classList.contains('hidden') : !!show;
    box.classList.toggle('hidden', !open);
    if (open) { renderLessonSelects(); box.scrollIntoView && box.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
  }

  async function runImport() {
    var errBox = $('imp-err');
    errBox.classList.add('hidden');
    errBox.innerHTML = '';
    var raw = $('imp-json').value.trim();
    if (!raw) { toast('الصق الأسئلة بصيغة JSON أولًا', 'bad'); return; }
    var parsed;
    try { parsed = JSON.parse(raw); } catch (e) {
      errBox.innerHTML = '<div>تعذّر قراءة JSON: ' + esc(String((e && e.message) || e)) + '</div>';
      errBox.classList.remove('hidden');
      toast('صيغة JSON غير صحيحة', 'bad');
      return;
    }
    var list = Array.isArray(parsed) ? parsed : (parsed && Array.isArray(parsed.questions) ? parsed.questions : null);
    if (!list) { toast('توقّعت مصفوفة أسئلة أو كائنًا فيه questions', 'bad'); return; }
    var lessonId = $('imp-lesson').value;
    if (!lessonId) { toast('اختر الدرس أولًا', 'bad'); return; }
    var defDiff = $('imp-diff').value;
    var items = list.map(function (it) {
      it = it && typeof it === 'object' ? it : {};
      var o = {
        text_ar: it.text_ar != null ? it.text_ar : it.text,
        options: it.options,
        correct_index: it.correct_index != null ? it.correct_index : it.correct,
        difficulty: it.difficulty || defDiff,
        explanation_ar: it.explanation_ar != null ? it.explanation_ar : (it.explanation != null ? it.explanation : ''),
        is_active: it.is_active
      };
      if (o.correct_index != null && o.correct_index !== '') o.correct_index = Number(o.correct_index);
      return o;
    });
    var r = await api('/admin/import', {
      method: 'POST',
      body: { lesson_id: lessonId, grade: Number($('imp-grade').value), questions: items, skip_invalid: $('imp-skip').checked }
    });
    if (!r.ok) {
      toast(errMsg(r), 'bad');
      if (r.errors && r.errors.length) {
        errBox.innerHTML = r.errors.slice(0, 40).map(function (e) {
          return '<div>السؤال رقم ' + (Number(e.index) + 1) + ': ' + esc(codeText(e.error)) + '</div>';
        }).join('');
        errBox.classList.remove('hidden');
      }
      return;
    }
    if (r.errors && r.errors.length) {
      errBox.innerHTML = r.errors.slice(0, 40).map(function (e) {
        return '<div>تم تجاهل السؤال رقم ' + (Number(e.index) + 1) + ': ' + esc(codeText(e.error)) + '</div>';
      }).join('');
      errBox.classList.remove('hidden');
    }
    toast('تم استيراد ' + fmtNum(r.inserted) + ' سؤال' + (r.skipped ? ' وتجاهل ' + fmtNum(r.skipped) : ''), 'ok');
    $('imp-json').value = '';
    await Promise.all([loadQuestions(), loadLessons(), loadSummary()]);
  }
  // ------------------------------------------------------------------ players
  function playerById(id) {
    for (var i = 0; i < state.players.length; i += 1) if (state.players[i].id === id) return state.players[i];
    return null;
  }
  function replacePlayer(p) {
    if (!p || !p.id) return;
    for (var i = 0; i < state.players.length; i += 1) {
      if (state.players[i].id === p.id) {
        for (var k in p) { if (Object.prototype.hasOwnProperty.call(p, k)) state.players[i][k] = p[k]; }
        return;
      }
    }
  }

  async function loadPlayers() {
    var p = [];
    var s = $('pl-search').value.trim();
    if (s) p.push('search=' + encodeURIComponent(s));
    var g = $('pl-grade').value;
    if (g) p.push('grade=' + encodeURIComponent(g));
    var st = $('pl-status').value;
    if (st) p.push('status=' + encodeURIComponent(st));
    var r = await api('/admin/players' + (p.length ? '?' + p.join('&') : ''));
    if (!r.ok) { toast(errMsg(r), 'bad'); return; }
    state.players = r.players || [];
    renderPlayers();
  }

  function renderPlayers() {
    var list = state.players;
    $('pl-count').textContent = '(' + fmtNum(list.length) + ')';
    if (!list.length) {
      $('pl-table').innerHTML = '<tbody><tr><td class="empty">لا يوجد لاعبون مطابقون.</td></tr></tbody>';
      return;
    }
    var h = '<thead><tr><th>اللاعب</th><th>الصف</th><th>المستوى</th><th>LP</th><th>KP</th><th>البنك</th><th>عملات</th><th>قتل/موت</th><th>الحالة</th><th>آخر ظهور</th><th>إجراءات</th></tr></thead><tbody>';
    list.forEach(function (p) {
      var id = esc(p.id);
      var open = state.openPlayer === p.id;
      h += '<tr>' +
        '<td><b>' + esc(p.username || '—') + '</b><div class="tiny" dir="ltr" style="text-align:right">' + esc(cut(p.id || '', 13)) + '</div></td>' +
        '<td>' + esc(p.grade != null ? p.grade : '—') + '</td>' +
        '<td>' + fmtNum(p.level) + '</td>' +
        '<td>' + fmtNum(p.lp) + '</td>' +
        '<td>' + fmtNum(p.kp) + '</td>' +
        '<td>' + fmtNum(p.bank) + '</td>' +
        '<td>' + fmtNum(p.coins) + '</td>' +
        '<td>' + fmtNum(p.kills) + ' / ' + fmtNum(p.deaths) + '</td>' +
        '<td>' + (p.banned ? '<span class="pill no">محظور</span>' : '<span class="pill ok">نشط</span>') + '</td>' +
        '<td class="tiny" title="' + esc(fmtDate(p.last_seen)) + '">' + esc(ago(p.last_seen)) + '</td>' +
        '<td class="acts">' +
          '<button class="sm" data-act="pl-detail" data-id="' + id + '">' + (open ? 'إخفاء' : 'تفاصيل') + '</button>' +
          '<button class="sm" data-act="pl-kick" data-id="' + id + '" data-name="' + esc(p.username || '') + '">طرد</button>' +
          '<button class="sm ' + (p.banned ? '' : 'danger') + '" data-act="pl-ban" data-id="' + id + '" data-banned="' + (p.banned ? '1' : '0') + '" data-name="' + esc(p.username || '') + '">' + (p.banned ? 'فك الحظر' : 'حظر') + '</button>' +
        '</td>' +
      '</tr>';
      if (open) {
        var gradeOpts = '';
        [10, 11, 12].forEach(function (g) {
          gradeOpts += '<option value="' + g + '"' + (Number(p.grade) === g ? ' selected' : '') + '>' + g + '</option>';
        });
        var pinLock = p.pin_locked_until && new Date(p.pin_locked_until).getTime() > Date.now()
          ? '<span class="pill warn">مقفل حتى ' + esc(fmtDate(p.pin_locked_until)) + '</span>'
          : '<span class="pill ok">غير مقفل</span>';
        h += '<tr><td colspan="11"><div class="detail-box">' +
          '<div class="kv">' +
            '<span>XP: <b>' + fmtNum(p.xp) + '</b></span>' +
            '<span>صحيح/خطأ: <b>' + fmtNum(p.correct) + ' / ' + fmtNum(p.wrong) + '</b></span>' +
            '<span>AP: <b>' + fmtNum(p.ap) + '</b></span>' +
            '<span>banked_gc: <b>' + fmtNum(p.banked_gc) + '</b></span>' +
            '<span>مسجّل: <b>' + esc(fmtDate(p.created_at)) + '</b></span>' +
            '<span>آخر ظهور: <b>' + esc(fmtDate(p.last_seen)) + '</b></span>' +
            '<span>محاولات PIN الفاشلة: <b>' + fmtNum(p.pin_fails) + '</b></span>' +
            '<span>قفل PIN: ' + pinLock + '</span>' +
          '</div>' +
          '<div class="row" style="margin:0">' +
            '<label class="tiny">الصف: <select data-plgrade="1" data-id="' + id + '">' + gradeOpts + '</select></label>' +
            '<button class="sm" data-act="pl-grade-save" data-id="' + id + '">حفظ الصف</button>' +
            '<button class="sm" data-act="pl-reset-pin" data-id="' + id + '">تصفير قفل PIN</button>' +
          '</div>' +
          '<div>' +
            '<div class="tiny" style="margin-bottom:5px">تعديل النقاط (أدخل الفرق: موجب للزيادة، سالب للنقصان):</div>' +
            '<div class="grid4">' +
              '<label class="field"><span class="tiny">LP</span><input type="number" inputmode="numeric" step="1" placeholder="0" data-adj="lp" data-id="' + id + '"/></label>' +
              '<label class="field"><span class="tiny">KP</span><input type="number" inputmode="numeric" step="1" placeholder="0" data-adj="kp" data-id="' + id + '"/></label>' +
              '<label class="field"><span class="tiny">البنك</span><input type="number" inputmode="numeric" step="1" placeholder="0" data-adj="bank" data-id="' + id + '"/></label>' +
              '<label class="field"><span class="tiny">العملات</span><input type="number" inputmode="numeric" step="1" placeholder="0" data-adj="coins" data-id="' + id + '"/></label>' +
            '</div>' +
            '<div class="foot"><button class="sm primary" data-act="pl-adj-apply" data-id="' + id + '">تطبيق التعديل</button></div>' +
          '</div>' +
        '</div></td></tr>';
      }
    });
    $('pl-table').innerHTML = h + '</tbody>';
  }

  async function kickPlayer(id, name) {
    if (!window.confirm('طرد «' + (name || 'اللاعب') + '» من الغرفة الآن؟')) return;
    var r = await api('/admin/player', { method: 'POST', body: { id: id, action: 'kick' } });
    if (!r.ok) { toast(errMsg(r), 'bad'); return; }
    if (r.kicked === 'online') toast('تم طرد اللاعب من الغرفة', 'ok');
    else if (r.kicked === 'queued') toast('تمت إزالة اللاعب من قائمة الانتظار', 'ok');
    else toast('اللاعب غير متصل بالغرفة الآن');
    if (state.tab === 'live') loadLive();
  }

  async function banPlayer(id, banned, name) {
    if (banned && !window.confirm('حظر «' + (name || 'اللاعب') + '»؟ لن يستطيع اللعب حتى فك الحظر.')) return;
    var r = await api('/admin/player', { method: 'POST', body: { id: id, banned: !!banned } });
    if (!r.ok) { toast(errMsg(r), 'bad'); return; }
    var kicked = banned && (r.kicked === 'online' || r.kicked === 'queued');
    toast(banned ? ('تم حظر اللاعب' + (kicked ? ' وطرده من الغرفة' : '')) : 'تم فك الحظر', 'ok');
    replacePlayer(r.player);
    await loadSummary();
    if (state.tab === 'players') renderPlayers();
    else if (state.tab === 'reports') loadReports();
    else if (state.tab === 'alerts') loadAlerts();
    else if (state.tab === 'live') loadLive();
  }

  async function resetPlayerPin(id) {
    var r = await api('/admin/player', { method: 'POST', body: { id: id, action: 'reset_pin' } });
    if (!r.ok) { toast(errMsg(r), 'bad'); return; }
    replacePlayer(r.player);
    toast('تم تصفير محاولات PIN وفك القفل', 'ok');
    renderPlayers();
  }

  async function savePlayerGrade(id) {
    var sel = document.querySelector('[data-plgrade][data-id="' + id + '"]');
    if (!sel) return;
    var r = await api('/admin/player', { method: 'POST', body: { id: id, action: 'set_grade', grade: Number(sel.value) } });
    if (!r.ok) { toast(errMsg(r), 'bad'); return; }
    replacePlayer(r.player);
    toast('تم تحديث الصف', 'ok');
    renderPlayers();
  }

  async function applyPlayerAdjust(id) {
    var inputs = document.querySelectorAll('[data-adj]');
    var body = { id: id, action: 'adjust' };
    var any = false;
    var badInput = false;
    Array.prototype.forEach.call(inputs, function (inp) {
      if (inp.getAttribute('data-id') !== id) return;
      var raw = String(inp.value == null ? '' : inp.value).trim();
      if (!raw) return;
      var n = Number(raw);
      if (!Number.isFinite(n) || Math.round(n) !== n) { badInput = true; return; }
      if (n === 0) return;
      body[inp.getAttribute('data-adj')] = n;
      any = true;
    });
    if (badInput) { toast('أدخل أرقامًا صحيحة في حقول التعديل', 'bad'); return; }
    if (!any) { toast('أدخل قيمة واحدة على الأقل (موجبة أو سالبة)', 'bad'); return; }
    var r = await api('/admin/player', { method: 'POST', body: body });
    if (!r.ok) { toast(errMsg(r), 'bad'); return; }
    replacePlayer(r.player);
    var labels = { lp: 'LP', kp: 'KP', bank: 'البنك', coins: 'العملات' };
    var parts = [];
    if (r.deltas) Object.keys(r.deltas).forEach(function (k) {
      var d = num(r.deltas[k]);
      parts.push((labels[k] || k) + ' ' + (d > 0 ? '+' : '') + d);
    });
    toast('تم تعديل النقاط' + (parts.length ? ': ' + parts.join('، ') : ''), 'ok');
    renderPlayers();
  }
  // ------------------------------------------------------------------ reports
  async function loadReports() {
    var r = await api('/admin/reports');
    if (!r.ok) { toast(errMsg(r), 'bad'); return; }
    state.rep = r.reports || [];
    renderReports();
  }

  function renderReports() {
    var list = state.rep;
    var open = list.filter(function (x) { return !x.resolved; }).length;
    $('rp-count').textContent = list.length ? '(' + fmtNum(open) + ' مفتوح من ' + fmtNum(list.length) + ')' : '';
    if (!list.length) {
      $('rp-table').innerHTML = '<tbody><tr><td class="empty">لا توجد بلاغات.</td></tr></tbody>';
      return;
    }
    var h = '<thead><tr><th>#</th><th>السبب</th><th>المُبلِّغ</th><th>الهدف</th><th>الوقت</th><th>الحالة</th><th>إجراءات</th></tr></thead><tbody>';
    list.forEach(function (rp) {
      var id = esc(rp.id);
      var reporter = rp.reporter && rp.reporter.username ? rp.reporter.username : '—';
      var target = rp.target || null;
      var tname = target && target.username ? target.username : '—';
      var acts = '<button class="sm" data-act="rp-toggle" data-id="' + id + '" data-resolved="' + (rp.resolved ? '1' : '0') + '">' + (rp.resolved ? 'إعادة فتح' : 'معالجة') + '</button>';
      if (target && target.id) {
        acts += '<button class="sm" data-act="rp-kick" data-target="' + esc(target.id) + '" data-name="' + esc(tname) + '">طرد</button>' +
          '<button class="sm ' + (target.banned ? '' : 'danger') + '" data-act="rp-ban" data-target="' + esc(target.id) + '" data-banned="' + (target.banned ? '1' : '0') + '" data-name="' + esc(tname) + '">' + (target.banned ? 'فك الحظر' : 'حظر') + '</button>';
      }
      h += '<tr>' +
        '<td>' + id + '</td>' +
        '<td class="qtext" style="max-width:300px;min-width:140px">' + esc(cut(rp.reason, 260)) + '</td>' +
        '<td>' + esc(reporter) + '</td>' +
        '<td>' + esc(tname) + (target && target.id ? ' <span class="tiny">(صف ' + esc(target.grade) + ')</span> ' + (target.banned ? '<span class="pill no">محظور</span>' : '') : '') + '</td>' +
        '<td class="tiny">' + esc(fmtDate(rp.at)) + '</td>' +
        '<td>' + (rp.resolved ? '<span class="pill ok">تمت المعالجة</span>' : '<span class="pill warn">مفتوح</span>') + '</td>' +
        '<td class="acts">' + acts + '</td>' +
      '</tr>';
    });
    $('rp-table').innerHTML = h + '</tbody>';
  }

  async function toggleReport(id, resolved) {
    var r = await api('/admin/report', { method: 'POST', body: { id: Number(id), resolved: !resolved } });
    if (!r.ok) { toast(errMsg(r), 'bad'); return; }
    toast(resolved ? 'أُعيد فتح البلاغ' : 'تمت معالجة البلاغ', 'ok');
    await Promise.all([loadReports(), loadSummary()]);
  }

  // ------------------------------------------------------------------ alerts
  function detailText(d) {
    if (d == null) return '—';
    if (typeof d === 'string') return cut(d, 140);
    if (typeof d !== 'object') return String(d);
    var parts = [];
    Object.keys(d).forEach(function (k) {
      var v = d[k];
      parts.push(k + ': ' + (v && typeof v === 'object' ? JSON.stringify(v) : String(v)));
    });
    return cut(parts.join(' · ') || '—', 170);
  }

  async function loadAlerts() {
    var r = await api('/admin/alerts');
    if (!r.ok) { toast(errMsg(r), 'bad'); return; }
    state.alerts = r.alerts || [];
    renderAlerts();
  }

  function renderAlerts() {
    var list = state.alerts;
    var open = list.filter(function (x) { return !x.resolved; }).length;
    $('al-count').textContent = list.length ? '(' + fmtNum(open) + ' مفتوح من ' + fmtNum(list.length) + ')' : '';
    if (!list.length) {
      $('al-table').innerHTML = '<tbody><tr><td class="empty">لا توجد تنبيهات.</td></tr></tbody>';
      return;
    }
    var h = '<thead><tr><th>#</th><th>النوع</th><th>اللاعب</th><th>التفاصيل</th><th>الوقت</th><th>الحالة</th><th>إجراءات</th></tr></thead><tbody>';
    list.forEach(function (al) {
      var id = esc(al.id);
      var prof = al.profile || null;
      var uname = prof && prof.username ? prof.username : '—';
      var acts = '<button class="sm" data-act="al-toggle" data-id="' + id + '" data-resolved="' + (al.resolved ? '1' : '0') + '">' + (al.resolved ? 'إعادة فتح' : 'معالجة') + '</button>';
      if (prof && prof.id) {
        acts += '<button class="sm" data-act="al-kick" data-target="' + esc(prof.id) + '" data-name="' + esc(uname) + '">طرد</button>' +
          '<button class="sm ' + (prof.banned ? '' : 'danger') + '" data-act="al-ban" data-target="' + esc(prof.id) + '" data-banned="' + (prof.banned ? '1' : '0') + '" data-name="' + esc(uname) + '">' + (prof.banned ? 'فك الحظر' : 'حظر') + '</button>';
      }
      h += '<tr>' +
        '<td>' + id + '</td>' +
        '<td dir="ltr" style="text-align:right">' + esc(al.kind || '—') + '</td>' +
        '<td>' + esc(uname) + (prof && prof.id ? ' <span class="tiny">(صف ' + esc(prof.grade) + ')</span> ' + (prof.banned ? '<span class="pill no">محظور</span>' : '') : '') + '</td>' +
        '<td class="tiny" style="max-width:300px">' + esc(detailText(al.detail)) + '</td>' +
        '<td class="tiny">' + esc(fmtDate(al.created_at)) + '</td>' +
        '<td>' + (al.resolved ? '<span class="pill ok">تمت المعالجة</span>' : '<span class="pill warn">مفتوح</span>') + '</td>' +
        '<td class="acts">' + acts + '</td>' +
      '</tr>';
    });
    $('al-table').innerHTML = h + '</tbody>';
  }

  async function toggleAlert(id, resolved) {
    var r = await api('/admin/alert', { method: 'POST', body: { id: Number(id), resolved: !resolved } });
    if (!r.ok) { toast(errMsg(r), 'bad'); return; }
    toast(resolved ? 'أُعيد فتح التنبيه' : 'تمت معالجة التنبيه', 'ok');
    await Promise.all([loadAlerts(), loadSummary()]);
  }

  // ------------------------------------------------------------------ settings
  function defaultsFromSpec() {
    var d = {};
    SETTINGS_UI.forEach(function (g) { g.items.forEach(function (it) { d[it.key] = it.def; }); });
    return d;
  }

  function renderSettingsForm(values) {
    var v = values || defaultsFromSpec();
    var html = '';
    SETTINGS_UI.forEach(function (g) {
      html += '<div class="card"><h2>' + esc(g.title) + '</h2><p class="tiny" style="margin:0 0 10px">' + esc(g.note) + '</p><div class="grid2">';
      g.items.forEach(function (it) {
        var cur = v[it.key] != null ? v[it.key] : it.def;
        if (it.kind === 'bool') {
          html += '<label class="field check" style="justify-content:center;background:#0d1526;border:1px solid var(--line2);border-radius:9px;padding:9px 11px">' +
            '<input type="checkbox" data-set="' + it.key + '"' + (cur ? ' checked' : '') + '/>' +
            '<span><b>' + esc(it.label) + '</b><span class="tiny">' + esc(it.hint) + '</span></span></label>';
        } else {
          html += '<label class="field">' +
            '<span class="flabel">' + esc(it.label) + ' <em class="tiny">(' + fmtNum(it.min) + '–' + fmtNum(it.max) + ' · افتراضي ' + fmtNum(it.def) + ')</em></span>' +
            '<input type="number" inputmode="numeric" step="1" data-set="' + it.key + '" min="' + it.min + '" max="' + it.max + '" value="' + esc(cur) + '"/>' +
            '<span class="tiny">' + esc(it.hint) + '</span>' +
          '</label>';
        }
      });
      html += '</div></div>';
    });
    $('st-groups').innerHTML = html;
  }

  function collectSettings() {
    var out = {};
    var failed = null;
    SETTINGS_UI.forEach(function (g) {
      g.items.forEach(function (it) {
        if (failed) return;
        var el = document.querySelector('[data-set="' + it.key + '"]');
        if (!el) return;
        if (it.kind === 'bool') { out[it.key] = !!el.checked; return; }
        var raw = String(el.value == null ? '' : el.value).trim();
        var n = Number(raw);
        if (!raw || !Number.isFinite(n) || Math.round(n) !== n || n < it.min || n > it.max) {
          failed = '«' + it.label + '»: أدخل رقمًا صحيحًا بين ' + fmtNum(it.min) + ' و ' + fmtNum(it.max);
          return;
        }
        out[it.key] = Math.round(n);
      });
    });
    if (failed) { toast(failed, 'bad'); return null; }
    return out;
  }

  async function loadSettings() {
    var r = await api('/admin/settings');
    if (!r.ok) { toast(errMsg(r), 'bad'); return; }
    state.settings = r.settings || {};
    state.defaults = r.defaults || defaultsFromSpec();
    renderSettingsForm(state.settings);
    $('st-at').textContent = 'آخر تحميل ' + fmtDate(new Date().toISOString());
  }

  async function saveSettings() {
    var values = collectSettings();
    if (!values) return;
    var r = await api('/admin/settings', { method: 'POST', body: { settings: values } });
    if (!r.ok) { toast(errMsg(r), 'bad'); return; }
    if (r.settings) { state.settings = r.settings; renderSettingsForm(r.settings); }
    var roomOk = r.room && r.room.ok;
    toast(roomOk ? 'تم حفظ الإعدادات وتطبيقها على الغرفة فورًا' : 'تم حفظ الإعدادات — تعذّر إبلاغ الغرفة الآن وستُطبَّق خلال دقيقة', 'ok');
    if (r.room && r.room.capacity != null) $('st-at').textContent = 'السعة الحالية للغرفة: ' + fmtNum(r.room.capacity) + ' · ' + fmtDate(new Date().toISOString());
  }
  // ------------------------------------------------------------------ board / seasons
  async function loadBoard() {
    var term = $('bd-term').value.trim();
    var r = await api('/admin/leaderboard' + (term ? '?term=' + encodeURIComponent(term) : ''));
    if (!r.ok) { toast(errMsg(r), 'bad'); return; }
    var rows = r.rows || [];
    if (!rows.length) {
      $('bd-table').innerHTML = '<tbody><tr><td class="empty">' + (term ? 'لا توجد نتائج للموسم «' + esc(term) + '».' : 'لا يوجد لاعبون في الترتيب بعد.') + '</td></tr></tbody>';
      return;
    }
    var h = '<thead><tr><th>#</th><th>اللاعب</th><th>الصف</th><th>المستوى</th><th>LP</th><th>KP</th><th>البنك</th><th>عملات</th><th>XP</th><th>قتل/موت</th></tr></thead><tbody>';
    rows.forEach(function (row, i) {
      var uname = (row.profile && row.profile.username) || row.username || '—';
      var grade = (row.profile && row.profile.grade != null) ? row.profile.grade : (row.grade != null ? row.grade : '—');
      h += '<tr>' +
        '<td>' + (i + 1) + '</td>' +
        '<td><b>' + esc(uname) + '</b></td>' +
        '<td>' + esc(grade) + '</td>' +
        '<td>' + fmtNum(row.level) + '</td>' +
        '<td><b>' + fmtNum(row.lp) + '</b></td>' +
        '<td>' + fmtNum(row.kp) + '</td>' +
        '<td>' + fmtNum(row.bank) + '</td>' +
        '<td>' + fmtNum(row.coins) + '</td>' +
        '<td>' + fmtNum(row.xp) + '</td>' +
        '<td>' + fmtNum(row.kills) + ' / ' + fmtNum(row.deaths) + '</td>' +
      '</tr>';
    });
    $('bd-table').innerHTML = h + '</tbody>';
  }

  async function loadSeasons() {
    var r = await api('/admin/seasons');
    if (!r.ok) { toast(errMsg(r), 'bad'); return; }
    var list = r.seasons || [];
    if (!list.length) {
      $('bd-seasons').innerHTML = '<tbody><tr><td class="empty">لا توجد لقطات مواسم محفوظة بعد.</td></tr></tbody>';
      return;
    }
    var h = '<thead><tr><th>الموسم</th><th>عدد اللاعبين</th><th>أفضل 3</th></tr></thead><tbody>';
    list.forEach(function (s) {
      var top = (s.top || []).map(function (t) { return (t.username || '—') + ' (' + fmtNum(t.lp) + ')'; }).join(' · ') || '—';
      h += '<tr><td dir="ltr" style="text-align:right"><b>' + esc(s.term) + '</b></td><td>' + fmtNum(s.count) + '</td><td>' + esc(top) + '</td></tr>';
    });
    $('bd-seasons').innerHTML = h + '</tbody>';
  }

  async function snapshotSeason() {
    var term = $('bd-snap-term').value.trim();
    if (!term) { try { $('bd-snap-term').focus(); } catch (e) {} toast('اكتب اسم الموسم أولًا', 'bad'); return; }
    if (!window.confirm('حفظ لقطة الموسم «' + term + '» لكل اللاعبين؟')) return;
    var r = await api('/admin/season/snapshot', { method: 'POST', body: { term: term } });
    if (!r.ok) { toast(errMsg(r), 'bad'); return; }
    toast('تم حفظ اللقطة لـ ' + fmtNum(r.saved) + ' لاعب', 'ok');
    loadSeasons();
  }

  // ------------------------------------------------------------------ events
  function onAction(act, el) {
    var id = el.getAttribute('data-id') || '';
    var name = el.getAttribute('data-name') || '';
    switch (act) {
      case 'lv-refresh': run(el, loadLive); break;
      case 'live-kick': run(el, function () { return kickPlayer(id, name); }); break;

      case 'ls-new': openLessonForm(null); break;
      case 'ls-reload': run(el, loadLessons); break;
      case 'ls-edit': { var l = lessonById(id); if (l) openLessonForm(l); break; }
      case 'ls-toggle': run(el, function () { return toggleLesson(id); }); break;
      case 'ls-del': run(el, function () { return deleteLesson(id); }); break;
      case 'ls-save': run(el, saveLesson); break;
      case 'ls-cancel': closeLessonForm(); break;
      case 'ls-to-questions': $('q-lesson').value = id; state.qOffset = 0; showTab('questions'); openQuestionForm(null, id); break;

      case 'q-new': openQuestionForm(null, $('q-lesson').value); break;
      case 'q-refresh': run(el, loadQuestions); break;
      case 'q-import-toggle': toggleImport(); break;
      case 'imp-go': run(el, runImport); break;
      case 'imp-cancel': toggleImport(false); break;
      case 'qf-add-opt': addOption(); break;
      case 'qf-remove-opt': removeOption(Number(el.getAttribute('data-i'))); break;
      case 'qf-save': run(el, saveQuestion); break;
      case 'qf-cancel': closeQuestionForm(); break;
      case 'q-edit': { var q = questionById(id); if (q) openQuestionForm(q); break; }
      case 'q-copy': {
        var src = questionById(id);
        if (src) { var copy = JSON.parse(JSON.stringify(src)); copy.id = ''; openQuestionForm(copy); }
        break;
      }
      case 'q-toggle': run(el, function () { return toggleQuestion(id); }); break;
      case 'q-del': run(el, function () { return deleteQuestion(id); }); break;
      case 'qb-activate': case 'qb-deactivate': case 'qb-delete': case 'qb-move':
        run(el, function () { return bulkAction(act.slice(3)); });
        break;
      case 'qb-clear': state.selected = {}; renderQuestions(); break;
      case 'q-prev':
        if (state.qOffset > 0) { state.qOffset = Math.max(0, state.qOffset - state.qLimit); run(el, loadQuestions); }
        break;
      case 'q-next':
        if (state.qOffset + state.qLimit < state.qTotal) { state.qOffset += state.qLimit; run(el, loadQuestions); }
        break;

      case 'pl-refresh': run(el, loadPlayers); break;
      case 'pl-detail': state.openPlayer = state.openPlayer === id ? '' : id; renderPlayers(); break;
      case 'pl-kick': run(el, function () { return kickPlayer(id, name); }); break;
      case 'pl-ban': run(el, function () { return banPlayer(id, el.getAttribute('data-banned') !== '1', name); }); break;
      case 'pl-grade-save': run(el, function () { return savePlayerGrade(id); }); break;
      case 'pl-reset-pin': run(el, function () { return resetPlayerPin(id); }); break;
      case 'pl-adj-apply': run(el, function () { return applyPlayerAdjust(id); }); break;

      case 'bd-load': run(el, loadBoard); break;
      case 'bd-snapshot': run(el, snapshotSeason); break;
      case 'bd-seasons': run(el, loadSeasons); break;

      case 'st-save': run(el, saveSettings); break;
      case 'st-defaults': renderSettingsForm(state.defaults || defaultsFromSpec()); toast('تمت تعبئة القيم الافتراضية — اضغط «حفظ الإعدادات» لتطبيقها'); break;
      case 'st-reload': run(el, loadSettings); break;

      case 'rp-reload': run(el, loadReports); break;
      case 'rp-toggle': run(el, function () { return toggleReport(id, el.getAttribute('data-resolved') === '1'); }); break;
      case 'al-reload': run(el, loadAlerts); break;
      case 'al-toggle': run(el, function () { return toggleAlert(id, el.getAttribute('data-resolved') === '1'); }); break;

      case 'rp-kick': case 'al-kick':
        run(el, function () { return kickPlayer(el.getAttribute('data-target') || '', name); });
        break;
      case 'rp-ban': case 'al-ban':
        run(el, function () { return banPlayer(el.getAttribute('data-target') || '', el.getAttribute('data-banned') !== '1', name); });
        break;
    }
  }

  document.addEventListener('click', function (ev) {
    var target = ev.target;
    if (!target || !target.closest) return;
    var tabBtn = target.closest('[data-tab]');
    if (tabBtn) { showTab(tabBtn.getAttribute('data-tab')); return; }
    var el = target.closest('[data-act]');
    if (!el) return;
    onAction(el.getAttribute('data-act'), el);
  });

  document.addEventListener('change', function (ev) {
    var t = ev.target;
    if (!t || !t.getAttribute) return;
    if (t.id === 'q-all') {
      if (t.checked) state.questions.forEach(function (q) { state.selected[q.id] = true; });
      else state.selected = {};
      renderQuestions();
      return;
    }
    if (t.getAttribute('data-qcheck')) {
      if (t.checked) state.selected[t.value] = true; else delete state.selected[t.value];
      var all = $('q-all');
      if (all) all.checked = state.questions.length > 0 && state.questions.every(function (q) { return !!state.selected[q.id]; });
      updateBulkBar();
      return;
    }
    if (t.id === 'q-lesson' || t.id === 'q-difficulty' || t.id === 'q-status') { state.qOffset = 0; loadQuestions(); return; }
    if (t.id === 'pl-grade' || t.id === 'pl-status') { loadPlayers(); return; }
    if (t.id === 'ls-grade') { renderLessons(); return; }
    if (t.id === 'lv-auto') { startLivePoll(); return; }
  });

  var qSearchTimer = null;
  var plSearchTimer = null;
  document.addEventListener('input', function (ev) {
    var t = ev.target;
    if (!t || !t.id) return;
    if (t.id === 'q-search') {
      clearTimeout(qSearchTimer);
      qSearchTimer = setTimeout(function () { state.qOffset = 0; loadQuestions(); }, 320);
    } else if (t.id === 'pl-search') {
      clearTimeout(plSearchTimer);
      plSearchTimer = setTimeout(function () { loadPlayers(); }, 320);
    } else if (t.id === 'ls-search') {
      renderLessons();
    }
  });

  function addOption() {
    var col = collectOptions();
    if (col.options.length >= 4) return;
    col.options.push('');
    renderQuestionOptions(col.options, col.correct < 0 ? 0 : col.correct);
  }

  function removeOption(idx) {
    var col = collectOptions();
    if (col.options.length <= 2 || idx < 0 || idx >= col.options.length) return;
    col.options.splice(idx, 1);
    var c = col.correct;
    if (c === idx) c = 0;
    else if (c > idx) c -= 1;
    renderQuestionOptions(col.options, c < 0 ? 0 : c);
  }

  // ------------------------------------------------------------------ boot
  function bindStatic() {
    $('gate-go').addEventListener('click', gateLogin);
    $('token').addEventListener('keydown', function (ev) { if (ev.key === 'Enter') gateLogin(); });
    $('logout').addEventListener('click', logout);
    window.addEventListener('online', function () { setNet(true); });
    window.addEventListener('offline', function () { setNet(false); });
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden && state.tab === 'live' && token) loadLive();
    });
  }

  async function boot() {
    bindStatic();
    await exchangeSso();
    if (token) {
      try { await enter(); } catch (e) { toast('تعذّر تحميل اللوحة', 'bad'); }
      return;
    }
    setNet(true);
    try { $('token').focus(); } catch (e) {}
  }

  boot();
})();
</script>
</body>
</html>`;
