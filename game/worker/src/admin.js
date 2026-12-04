import { restJson } from './db.js';

// ---------------------------------------------------------------------------
// Minimal admin backend for the trial build.
// Auth: a single ADMIN_TOKEN Worker secret sent as `x-admin-token`.
// Everything else (players, questions, reports) is served from the game schema.
// ---------------------------------------------------------------------------

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET,POST,DELETE,OPTIONS',
  'access-control-allow-headers': 'authorization,content-type,x-admin-token',
  'access-control-max-age': '86400',
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...CORS },
  });
}

const q = (v) => encodeURIComponent(String(v));

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const A = new TextEncoder().encode(a);
  const B = new TextEncoder().encode(b);
  if (A.length !== B.length) return false;
  let diff = 0;
  for (let i = 0; i < A.length; i += 1) diff |= A[i] ^ B[i];
  return diff === 0;
}

function cleanQuestion(body) {
  const options = Array.isArray(body.options)
    ? body.options.map((o) => String(o || '').trim()).filter(Boolean)
    : [];
  const text = String(body.text_ar || '').trim();
  const correct = Number(body.correct_index);
  const difficulty = ['easy', 'medium', 'hard'].includes(body.difficulty)
    ? body.difficulty
    : 'medium';
  const explanation = String(body.explanation_ar || '').trim();
  const grade = Number(body.grade);

  if (text.length < 3) return { error: 'text_required' };
  if (options.length < 2) return { error: 'options_required' };
  if (!Number.isInteger(correct) || correct < 0 || correct >= options.length) {
    return { error: 'correct_index_invalid' };
  }
  if (![10, 11, 12].includes(grade)) return { error: 'grade_invalid' };

  return {
    row: {
      text_ar: text,
      options,
      correct_index: correct,
      difficulty,
      explanation_ar: explanation || null,
      grade,
    },
  };
}

async function readBody(request) {
  try {
    return await request.json();
  } catch {
    return {};
  }
}

export async function adminFetch(request, env, url, path) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

  const token = request.headers.get('x-admin-token') || '';
  if (!env.ADMIN_TOKEN || !safeEqual(token, env.ADMIN_TOKEN)) {
    return json({ ok: false, error: 'unauthorized' }, 401);
  }

  try {
    // ------------------------------------------------------------- summary
    if (path === '/admin/summary') {
      const [profiles, questions, lessons, reports] = await Promise.all([
        restJson(env, 'profiles?select=id,banned'),
        restJson(env, 'questions?select=id,is_active'),
        restJson(env, 'lessons?select=id,is_active'),
        restJson(env, 'reports?resolved=eq.false&select=id'),
      ]);
      return json({
        ok: true,
        profiles: Array.isArray(profiles) ? profiles.length : 0,
        banned: (profiles || []).filter((p) => p.banned).length,
        questions: Array.isArray(questions) ? questions.length : 0,
        activeQuestions: (questions || []).filter((x) => x.is_active).length,
        lessons: Array.isArray(lessons) ? lessons.length : 0,
        activeLessons: (lessons || []).filter((x) => x.is_active).length,
        openReports: Array.isArray(reports) ? reports.length : 0,
      });
    }

    // ------------------------------------------------------------- lessons
    if (path === '/admin/lessons' && request.method === 'GET') {
      const rows = await restJson(env, 'lessons?select=*&order=sort.asc');
      const counts = await restJson(env, 'questions?select=lesson_id,is_active');
      const byLesson = {};
      for (const row of counts || []) {
        byLesson[row.lesson_id] = byLesson[row.lesson_id] || { total: 0, active: 0 };
        byLesson[row.lesson_id].total += 1;
        if (row.is_active) byLesson[row.lesson_id].active += 1;
      }
      return json({
        ok: true,
        lessons: (rows || []).map((l) => ({
          ...l,
          questions: byLesson[l.id] || { total: 0, active: 0 },
        })),
      });
    }

    if (path === '/admin/lesson' && request.method === 'POST') {
      const body = await readBody(request);
      const id = String(body.id || '');
      if (!id) return json({ ok: false, error: 'id_required' }, 400);
      const updated = await restJson(env, `lessons?id=eq.${q(id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ is_active: !!body.is_active }),
      });
      return json({ ok: true, lesson: updated && updated[0] });
    }

    // ------------------------------------------------------------- questions
    if (path === '/admin/questions' && request.method === 'GET') {
      const lessonId = String(url.searchParams.get('lesson_id') || '');
      let filter = 'questions?select=*&order=created_at.desc&limit=500';
      if (lessonId) filter += `&lesson_id=eq.${q(lessonId)}`;
      const rows = await restJson(env, filter);
      return json({ ok: true, questions: rows || [] });
    }

    if (path === '/admin/question' && request.method === 'POST') {
      const body = await readBody(request);
      const id = String(body.id || '');
      const lessonId = String(body.lesson_id || '');
      if (!lessonId) return json({ ok: false, error: 'lesson_required' }, 400);

      const parsed = cleanQuestion(body);
      if (parsed.error) return json({ ok: false, error: parsed.error }, 400);

      if (id) {
        const updated = await restJson(env, `questions?id=eq.${q(id)}`, {
          method: 'PATCH',
          body: JSON.stringify({
            ...parsed.row,
            lesson_id: lessonId,
            is_active: body.is_active !== false,
          }),
        });
        return json({ ok: true, question: updated && updated[0] });
      }

      const created = await restJson(env, 'questions', {
        method: 'POST',
        body: JSON.stringify({
          ...parsed.row,
          lesson_id: lessonId,
          is_active: body.is_active !== false,
        }),
      });
      return json({ ok: true, question: created && created[0] });
    }

    if (path === '/admin/question' && request.method === 'DELETE') {
      const id = String(url.searchParams.get('id') || '');
      if (!id) return json({ ok: false, error: 'id_required' }, 400);
      await restJson(env, `questions?id=eq.${q(id)}`, { method: 'DELETE' });
      return json({ ok: true });
    }

    // Bulk import: { lesson_id, grade, questions: [...] }
    if (path === '/admin/import' && request.method === 'POST') {
      const body = await readBody(request);
      const lessonId = String(body.lesson_id || '');
      const list = Array.isArray(body.questions) ? body.questions : [];
      if (!lessonId || !list.length) return json({ ok: false, error: 'bad_request' }, 400);

      const rows = [];
      for (const item of list) {
        const parsed = cleanQuestion({ grade: body.grade, ...item });
        if (parsed.error) {
          return json({ ok: false, error: parsed.error, index: rows.length }, 400);
        }
        rows.push({ ...parsed.row, lesson_id: lessonId, is_active: item.is_active !== false });
      }

      const created = await restJson(env, 'questions', {
        method: 'POST',
        body: JSON.stringify(rows),
      });
      return json({ ok: true, inserted: Array.isArray(created) ? created.length : rows.length });
    }

    // ------------------------------------------------------------- players
    if (path === '/admin/players' && request.method === 'GET') {
      const search = String(url.searchParams.get('search') || '').trim();
      let filter =
        'profiles?select=id,username,grade,level,xp,coins,ap,banked_gc,kills,deaths,banned,created_at,last_seen&order=last_seen.desc&limit=100';
      if (search) filter += `&username=ilike.*${q(search)}*`;
      const rows = await restJson(env, filter);
      return json({ ok: true, players: rows || [] });
    }

    if (path === '/admin/player' && request.method === 'POST') {
      const body = await readBody(request);
      const id = String(body.id || '');
      if (!id) return json({ ok: false, error: 'id_required' }, 400);
      const updated = await restJson(env, `profiles?id=eq.${q(id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ banned: !!body.banned }),
      });
      return json({ ok: true, player: updated && updated[0] });
    }

    // ------------------------------------------------------------- reports
    if (path === '/admin/reports' && request.method === 'GET') {
      const rows = await restJson(
        env,
        'reports?select=*,reporter:profiles!reports_reporter_fkey(username),target:profiles!reports_target_fkey(username)&order=at.desc&limit=100',
      );
      return json({ ok: true, reports: rows || [] });
    }

    if (path === '/admin/report' && request.method === 'POST') {
      const body = await readBody(request);
      const id = Number(body.id);
      if (!Number.isFinite(id)) return json({ ok: false, error: 'id_required' }, 400);
      const updated = await restJson(env, `reports?id=eq.${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ resolved: !!body.resolved }),
      });
      return json({ ok: true, report: updated && updated[0] });
    }

    return json({ ok: false, error: 'not_found' }, 404);
  } catch (err) {
    return json({ ok: false, error: 'server', detail: String(err && err.message).slice(0, 300) }, 500);
  }
}

export const ADMIN_HTML = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>إدارة عالم دكتور كود</title>
<link href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;800&display=swap" rel="stylesheet"/>
<style>
:root{--bg:#08080d;--card:#14141f;--line:#262638;--txt:#eef2ff;--muted:#9aa3b8;--gold:#ffd76e;--red:#ff8a95;--green:#4ade80;--accent:#22d3ee}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--txt);font-family:Cairo,system-ui,sans-serif}
header{display:flex;align-items:center;gap:14px;padding:16px 20px;border-bottom:1px solid var(--line);position:sticky;top:0;background:#08080dee;backdrop-filter:blur(10px);z-index:5}
.logo{width:40px;height:40px;border-radius:12px;background:linear-gradient(135deg,var(--accent),#7c3aed);display:grid;place-items:center;font-weight:800}
h1{font-size:18px;margin:0;flex:1}
button{cursor:pointer;border:1px solid var(--line);background:#1b1b2b;color:var(--txt);border-radius:10px;padding:8px 14px;font-family:inherit}
button.primary{background:linear-gradient(135deg,var(--accent),#7c3aed);border:0;font-weight:700}
button.danger{border-color:#5b2530;color:var(--red)}
button.on{border-color:#1f6f4a;color:var(--green)}
button:disabled{opacity:.5;cursor:default}
main{max-width:1100px;margin:0 auto;padding:18px}
.gate{max-width:420px;margin:14vh auto;background:var(--card);border:1px solid var(--line);border-radius:20px;padding:24px;text-align:center}
.gate input{width:100%;margin:14px 0;padding:13px 14px;border-radius:12px;border:1px solid var(--line);background:#0d0d17;color:var(--txt);font-family:inherit;font-size:15px}
.hidden{display:none!important}
.tabs{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:16px}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px;margin-bottom:18px}
.stat{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:12px}
.stat b{display:block;font-size:22px}
.stat span{color:var(--muted);font-size:12px}
table{width:100%;border-collapse:collapse;background:var(--card);border-radius:14px;overflow:hidden;font-size:13px}
th,td{padding:9px 10px;text-align:right;border-bottom:1px solid var(--line);vertical-align:top}
th{color:var(--muted);font-weight:600;background:#10101a}
tr:last-child td{border-bottom:0}
.wrap{overflow:auto;border:1px solid var(--line);border-radius:14px}
.row{display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-bottom:10px}
.card{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:14px;margin-bottom:16px}
.card h2{font-size:15px;margin:0 0 10px}
input,select,textarea{background:#0d0d17;border:1px solid var(--line);color:var(--txt);border-radius:10px;padding:9px 11px;font-family:inherit;font-size:13px}
textarea{width:100%;min-height:60px;resize:vertical}
.grow{flex:1;min-width:160px}
.opt{display:flex;gap:8px;align-items:center;margin-bottom:6px}
.opt input[type=text]{flex:1}
.tiny{font-size:11.5px;color:var(--muted)}
.pill{font-size:11px;border-radius:999px;padding:2px 9px;border:1px solid var(--line)}
.ok{color:var(--green);border-color:#1f6f4a}
.no{color:var(--red);border-color:#5b2530}
#toast{position:fixed;bottom:20px;left:50%;transform:translateX(-50%);background:#161625;border:1px solid var(--line);padding:10px 18px;border-radius:12px;opacity:0;transition:.25s;pointer-events:none;z-index:50}
#toast.show{opacity:1}
</style>
</head>
<body>
<header>
  <div class="logo">DR</div>
  <h1>إدارة عالم دكتور كود</h1>
  <button id="logout" class="hidden">خروج</button>
</header>

<div id="gate" class="gate">
  <div class="logo" style="margin:0 auto 10px">DR</div>
  <h2 style="margin:0">لوحة الأدمن</h2>
  <p class="tiny">اكتب توكن الأدمن (ADMIN_TOKEN) للدخول.</p>
  <input id="token" type="password" placeholder="التوكن" autocomplete="off"/>
  <button class="primary" id="gate-go" style="width:100%">دخول</button>
  <p id="gate-err" class="tiny" style="color:var(--red)"></p>
</div>

<main id="app" class="hidden">
  <div class="stats" id="stats"></div>
  <div class="tabs">
    <button data-tab="lessons" class="on">الدروس</button>
    <button data-tab="questions">الأسئلة</button>
    <button data-tab="players">اللاعبون</button>
    <button data-tab="reports">التقارير</button>
  </div>

  <section id="tab-lessons">
    <div class="card">
      <h2>الدروس</h2>
      <p class="tiny">فعّل الدرس بعد ما تضيف أسئلته. الأسئلة المخفية متظهرش في اللعبة.</p>
      <div class="wrap"><table id="lessons"></table></div>
    </div>
  </section>

  <section id="tab-questions" class="hidden">
    <div class="card">
      <h2>الأسئلة</h2>
      <div class="row">
        <select id="q-lesson" class="grow"></select>
        <button id="q-refresh">عرض</button>
      </div>
      <div class="wrap"><table id="questions"></table></div>
    </div>

    <div class="card">
      <h2 id="form-title">سؤال جديد</h2>
      <input type="hidden" id="f-id"/>
      <div class="row">
        <input id="f-text" class="grow" placeholder="نص السؤال"/>
        <select id="f-grade">
          <option value="11">صف 2 ثانوي</option>
          <option value="10">صف 1 ثانوي</option>
          <option value="12">صف 3 ثانوي</option>
        </select>
        <select id="f-diff">
          <option value="easy">سهل</option>
          <option value="medium">متوسط</option>
          <option value="hard">صعب</option>
        </select>
      </div>
      <div id="f-options"></div>
      <div class="row">
        <input id="f-expl" class="grow" placeholder="الشرح (يظهر بعد الإجابة)"/>
        <button class="primary" id="f-save">حفظ</button>
        <button id="f-clear">جديد</button>
      </div>
      <p class="tiny">الصح = الخيار المحدد في الراديو.</p>
    </div>

    <div class="card">
      <h2>استيراد JSON</h2>
      <p class="tiny">مثال: [{"text_ar":"...","options":["أ","ب","ج","د"],"correct_index":0,"difficulty":"easy","explanation_ar":"..."}]</p>
      <textarea id="imp-json" placeholder='[{"text_ar":"...","options":["..."],"correct_index":0}]'></textarea>
      <div class="row" style="margin-top:8px">
        <button class="primary" id="imp-go">استيراد للدرس المختار</button>
        <span id="imp-result" class="tiny"></span>
      </div>
    </div>
  </section>

  <section id="tab-players" class="hidden">
    <div class="card">
      <h2>اللاعبون</h2>
      <div class="row">
        <input id="p-search" class="grow" placeholder="ابحث بالاسم"/>
        <button id="p-refresh">بحث</button>
      </div>
      <div class="wrap"><table id="players"></table></div>
    </div>
  </section>

  <section id="tab-reports" class="hidden">
    <div class="card">
      <h2>التقارير</h2>
      <button id="r-refresh">تحديث</button>
      <div class="wrap" style="margin-top:10px"><table id="reports"></table></div>
    </div>
  </section>
</main>

<div id="toast"></div>

<script>
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
let token = localStorage.getItem('drgame_admin_token') || '';
let lessons = [];
let currentLesson = '';

function toast(text) {
  const el = $('toast');
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(window.__tt);
  window.__tt = setTimeout(() => el.classList.remove('show'), 2600);
}

async function api(path, options = {}) {
  const headers = { 'content-type': 'application/json', 'x-admin-token': token, ...(options.headers || {}) };
  const res = await fetch('/api' + path, { ...options, headers });
  const body = await res.json().catch(() => ({ ok: false, error: 'bad_json' }));
  if (res.status === 401) { logout(); throw new Error('unauthorized'); }
  return body;
}

function logout() {
  token = '';
  localStorage.removeItem('drgame_admin_token');
  $('app').classList.add('hidden');
  $('logout').classList.add('hidden');
  $('gate').classList.remove('hidden');
}

async function loadSummary() {
  const r = await api('/admin/summary');
  if (!r.ok) return;
  $('stats').innerHTML = [
    ['اللاعبون', r.profiles],
    ['المحظورون', r.banned],
    ['الأسئلة', r.questions + ' (' + r.activeQuestions + ' مفعّل)'],
    ['الدروس المفعّلة', r.activeLessons + '/' + r.lessons],
    ['تقارير مفتوحة', r.openReports],
  ].map(([k, v]) => '<div class="stat"><b>' + esc(v) + '</b><span>' + k + '</span></div>').join('');
}

async function loadLessons() {
  const r = await api('/admin/lessons');
  if (!r.ok) return;
  lessons = r.lessons || [];
  $('lessons').innerHTML = '<tr><th>الكود</th><th>العنوان</th><th>الصف</th><th>الأسئلة</th><th>الحالة</th><th></th></tr>' +
    lessons.map((l) => '<tr><td>' + esc(l.code) + '</td><td>' + esc(l.title_ar) + '</td><td>' + l.grade + '</td><td>' +
      l.questions.active + '/' + l.questions.total + '</td><td><span class="pill ' + (l.is_active ? 'ok' : 'no') + '">' +
      (l.is_active ? 'مفعّل' : 'مخفي') + '</span></td><td><button data-lesson="' + l.id + '" data-on="' + (l.is_active ? '0' : '1') + '">' +
      (l.is_active ? 'إخفاء' : 'تفعيل') + '</button></td></tr>').join('');

  $('lessons').onclick = async (e) => {
    const id = e.target?.dataset?.lesson;
    if (!id) return;
    const on = e.target.dataset.on === '1';
    const r2 = await api('/admin/lesson', { method: 'POST', body: JSON.stringify({ id, is_active: on }) });
    if (r2.ok) { toast(on ? 'تم تفعيل الدرس' : 'تم إخفاء الدرس'); loadLessons(); loadSummary(); }
    else toast(r2.error || 'فشل');
  };

  const sel = $('q-lesson');
  sel.innerHTML = lessons.map((l) => '<option value="' + l.id + '">' + esc(l.code + ' · ' + l.title_ar) + '</option>').join('');
  if (!currentLesson && lessons[0]) currentLesson = lessons[0].id;
  if (currentLesson) sel.value = currentLesson;
}

function optionRow(i, value) {
  return '<div class="opt"><input type="radio" name="correct" value="' + i + '"' + (i === 0 ? ' checked' : '') + '/>' +
    '<input type="text" data-opt="' + i + '" value="' + esc(value || '') + '" placeholder="الخيار ' + (i + 1) + '"/></div>';
}

function resetForm() {
  $('f-id').value = '';
  $('f-text').value = '';
  $('f-expl').value = '';
  $('f-grade').value = '11';
  $('f-diff').value = 'medium';
  $('f-options').innerHTML = [0, 1, 2, 3].map((i) => optionRow(i, '')).join('');
  $('form-title').textContent = 'سؤال جديد';
}

function editQuestion(q) {
  $('f-id').value = q.id;
  $('f-text').value = q.text_ar || '';
  $('f-expl').value = q.explanation_ar || '';
  $('f-grade').value = String(q.grade || 11);
  $('f-diff').value = q.difficulty || 'medium';
  const opts = Array.isArray(q.options) ? q.options : [];
  $('f-options').innerHTML = [0, 1, 2, 3].map((i) => optionRow(i, opts[i] || '')).join('');
  const radio = document.querySelector('input[name=correct][value="' + (q.correct_index || 0) + '"]');
  if (radio) radio.checked = true;
  $('form-title').textContent = 'تعديل سؤال';
  $('f-text').focus();
}

async function loadQuestions() {
  const r = await api('/admin/questions?lesson_id=' + encodeURIComponent(currentLesson));
  if (!r.ok) return;
  const rows = r.questions || [];
  $('questions').innerHTML = '<tr><th>السؤال</th><th>الصعوبة</th><th>الحالة</th><th></th></tr>' +
    (rows.length ? rows.map((x) => '<tr><td>' + esc(x.text_ar) + '<div class="tiny">الصح: ' +
      esc((x.options || [])[x.correct_index] || '—') + '</div></td><td>' + esc(x.difficulty) + '</td><td>' +
      (x.is_active ? 'مفعّل' : 'مخفي') + '</td><td><button data-edit="' + x.id + '">تعديل</button> <button class="danger" data-del="' + x.id + '">حذف</button></td></tr>').join('')
      : '<tr><td colspan="4" class="tiny">مفيش أسئلة للدرس ده</td></tr>');

  $('questions').onclick = async (e) => {
    const editId = e.target?.dataset?.edit;
    const delId = e.target?.dataset?.del;
    if (editId) {
      const q = rows.find((x) => x.id === editId);
      if (q) { editQuestion(q); window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' }); }
    }
    if (delId) {
      if (!confirm('حذف السؤال نهائياً؟')) return;
      const r2 = await api('/admin/question?id=' + encodeURIComponent(delId), { method: 'DELETE' });
      if (r2.ok) { toast('تم الحذف'); loadQuestions(); loadSummary(); }
      else toast(r2.error || 'فشل');
    }
  };
}

async function saveQuestion() {
  const id = $('f-id').value;
  const options = [...document.querySelectorAll('[data-opt]')].map((el) => el.value.trim());
  const correct = Number(document.querySelector('input[name=correct]:checked')?.value || 0);
  const body = {
    id: id || undefined,
    lesson_id: currentLesson,
    grade: Number($('f-grade').value),
    difficulty: $('f-diff').value,
    text_ar: $('f-text').value,
    options,
    correct_index: correct,
    explanation_ar: $('f-expl').value,
  };
  const r = await api('/admin/question', { method: 'POST', body: JSON.stringify(body) });
  if (r.ok) { toast(id ? 'تم التعديل' : 'تمت الإضافة'); resetForm(); loadQuestions(); loadSummary(); }
  else toast(r.error || 'فشل الحفظ');
}

async function loadPlayers() {
  const r = await api('/admin/players?search=' + encodeURIComponent($('p-search').value.trim()));
  if (!r.ok) return;
  $('players').innerHTML = '<tr><th>الاسم</th><th>الصف</th><th>المستوى</th><th>GC</th><th>AP</th><th>قتل/موت</th><th>الحالة</th><th></th></tr>' +
    (r.players || []).map((p) => '<tr><td>' + esc(p.username) + '</td><td>' + p.grade + '</td><td>' + p.level + '</td><td>' + p.coins +
      '</td><td>' + p.ap + '</td><td>' + p.kills + '/' + p.deaths + '</td><td><span class="pill ' + (p.banned ? 'no' : 'ok') + '">' +
      (p.banned ? 'محظور' : 'نشط') + '</span></td><td><button class="' + (p.banned ? '' : 'danger') + '" data-ban="' + p.id +
      '" data-on="' + (p.banned ? '0' : '1') + '">' + (p.banned ? 'فك الحظر' : 'حظر') + '</button></td></tr>').join('');

  $('players').onclick = async (e) => {
    const id = e.target?.dataset?.ban;
    if (!id) return;
    const on = e.target.dataset.on === '1';
    const r2 = await api('/admin/player', { method: 'POST', body: JSON.stringify({ id, banned: on }) });
    if (r2.ok) { toast(on ? 'تم الحظر' : 'تم فك الحظر'); loadPlayers(); loadSummary(); }
    else toast(r2.error || 'فشل');
  };
}

async function loadReports() {
  const r = await api('/admin/reports');
  if (!r.ok) return;
  $('reports').innerHTML = '<tr><th>المُبلِّغ</th><th>الهدف</th><th>السبب</th><th>الوقت</th><th>الحالة</th><th></th></tr>' +
    ((r.reports || []).length ? r.reports.map((x) => '<tr><td>' + esc(x.reporter?.username || '—') + '</td><td>' +
      esc(x.target?.username || '—') + '</td><td>' + esc(x.reason) + '</td><td class="tiny">' + esc(x.at) +
      '</td><td>' + (x.resolved ? 'تم' : 'مفتوح') + '</td><td><button data-res="' + x.id + '" data-on="' +
      (x.resolved ? '0' : '1') + '">' + (x.resolved ? 'إعادة فتح' : 'تم') + '</button></td></tr>').join('')
      : '<tr><td colspan="6" class="tiny">مفيش تقارير</td></tr>');

  $('reports').onclick = async (e) => {
    const id = e.target?.dataset?.res;
    if (!id) return;
    const on = e.target.dataset.on === '1';
    const r2 = await api('/admin/report', { method: 'POST', body: JSON.stringify({ id: Number(id), resolved: on }) });
    if (r2.ok) { toast('تم التحديث'); loadReports(); loadSummary(); }
    else toast(r2.error || 'فشل');
  };
}

function showTab(name) {
  document.querySelectorAll('.tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === name));
  ['lessons', 'questions', 'players', 'reports'].forEach((t) => $('tab-' + t).classList.toggle('hidden', t !== name));
  if (name === 'players') loadPlayers();
  if (name === 'reports') loadReports();
  if (name === 'questions') { loadQuestions(); }
}

async function enter() {
  $('gate').classList.add('hidden');
  $('app').classList.remove('hidden');
  $('logout').classList.remove('hidden');
  resetForm();
  await Promise.all([loadSummary(), loadLessons()]);
  await loadQuestions();
}

async function boot() {
  if (!token) return;
  try {
    const r = await api('/admin/summary');
    if (r.ok) enter();
  } catch { /* stay on the gate */ }
}

$('gate-go').onclick = async () => {
  token = $('token').value.trim();
  if (!token) return;
  try {
    const r = await api('/admin/summary');
    if (!r.ok) throw new Error('bad');
    localStorage.setItem('drgame_admin_token', token);
    $('gate-err').textContent = '';
    enter();
  } catch {
    $('gate-err').textContent = 'التوكن غلط';
  }
};
$('token').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('gate-go').click(); });
$('logout').onclick = logout;
document.querySelector('.tabs').onclick = (e) => { const t = e.target?.dataset?.tab; if (t) showTab(t); };
$('q-refresh').onclick = () => { currentLesson = $('q-lesson').value; loadQuestions(); };
$('q-lesson').onchange = () => { currentLesson = $('q-lesson').value; loadQuestions(); };
$('f-save').onclick = saveQuestion;
$('f-clear').onclick = resetForm;
$('p-refresh').onclick = loadPlayers;
$('p-search').addEventListener('keydown', (e) => { if (e.key === 'Enter') loadPlayers(); });
$('r-refresh').onclick = loadReports;
$('imp-go').onclick = async () => {
  let list;
  try { list = JSON.parse($('imp-json').value); } catch { return toast('JSON غير صالح'); }
  if (!Array.isArray(list)) return toast('لازم يكون JSON array');
  const body = { lesson_id: currentLesson, grade: Number($('f-grade').value), questions: list };
  const r = await api('/admin/import', { method: 'POST', body: JSON.stringify(body) });
  if (r.ok) { $('imp-result').textContent = 'تمت إضافة ' + r.inserted + ' سؤال'; loadQuestions(); loadSummary(); }
  else $('imp-result').textContent = 'خطأ: ' + (r.error || '');
};

resetForm();
boot();
</script>
</body>
</html>`;
