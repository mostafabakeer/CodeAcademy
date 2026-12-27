import './style.css';
import { Game } from './game/game.js';
import { AudioFX } from './game/audio.js';
import {
  STORAGE_KEY,
  GAME_VERSION,
  DEFAULT_AVATAR,
  SKIN_TONES,
  HAIRS,
  OUTFITS,
  HATS,
  TRAILS,
  KITS,
  getKit,
  ABILITIES,
  FREE_WEAPONS,
  FREE_OUTFITS,
  FREE_ABILITY,
  TIERS,
  LOCAL_QUESTIONS,
  PLATFORM_URL,
} from './game/config.js';
import { drawPortrait } from './game/render.js';
import { preloadPortraits } from './game/assets.js';
import { randInt, uid } from './game/utils.js';

// تحميل بورتريهات الشخصيات مسبقًا (تظهر داخل التوكن الدائري؛ البديل برمجي عند غيابها).
preloadPortraits(KITS.map((k) => k.id));

const $ = (id) => document.getElementById(id);

const DEFAULT_PROFILE = {
  name: '',
  grade: 11,
  avatar: { ...DEFAULT_AVATAR },
  lp: 0,
  bank: 0,
  coins: 25,
  xp: 0,
  kills: 0,
  deaths: 0,
  correct: 0,
  wrong: 0,
  lpToday: 0,
  lpDay: '',
  lastVictims: {},
  weapon: 0,
  kit: 'nova',
  abilityId: FREE_ABILITY,
  unlockedWeapons: [...FREE_WEAPONS],
  unlockedKits: ['nova'],
  unlockedOutfits: [...FREE_OUTFITS],
  unlockedAbilities: [FREE_ABILITY],
};

const audio = new AudioFX();
let profile = loadProfile();
let game = null;
let menuVisible = false;
let menuRaf = 0;
let bgRaf = 0;
let onlineBusy = false;
let session = null;

const ONLINE_PREF_KEY = 'drc_online_pref';

/* ============ الوضع أونلاين (تجريبي — P2P/WebRTC) ============ */
function onlineErrorText(res) {
  const code = res && res.error;
  switch (code) {
    case 'network':
      return 'تعذّر الاتصال بالسيرفر — اتأكد من الإنترنت أو جرّب تاني.';
    case 'username_invalid':
      return 'للأونلاين: اسم المستخدم لازم إنجليزي 3–16 حرف/رقم/_ فقط.';
    case 'pin_invalid':
      return 'الـ PIN لازم 4–6 أرقام.';
    case 'grade_invalid':
      return 'اختر الصف الدراسي.';
    case 'bad_pin':
      return 'الـ PIN غلط لحساب موجود بنفس الاسم.';
    case 'pin_locked': {
      const until = res.until ? new Date(res.until) : null;
      return until && !isNaN(until)
        ? `الحساب مقفول مؤقتًا بعد محاولات خاطئة — جرّب بعد ${until.toLocaleTimeString('ar-EG')}.`
        : 'الحساب مقفول مؤقتًا بعد محاولات خاطئة.';
    }
    case 'banned':
      return 'الحساب موقوف — راجع المعلّم.';
    default:
      return 'تعذّر تسجيل الدخول للسيرفر — جرّب تاني.';
  }
}

async function onlineRegister(username, pin, grade) {
  let res;
  try {
    res = await fetch('/api/register', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username, pin, grade }),
    });
  } catch {
    return { ok: false, error: 'network' };
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) return { ok: false, error: data.error || 'server', until: data.until };
  return data;
}

/* ============ الحساب: بوابة المنصة + جلسة الكوكي ============ */
const GRADE_LABELS = {
  10: 'الصف الأول الثانوي',
  11: 'الصف الثاني الثانوي',
  12: 'الصف الثالث الثانوي',
};

function setMenuError(text) {
  const err = $('menu-error');
  if (err) err.textContent = text || '';
}

/** الاتصال بالحساب عبر كوكي الجلسة (HttpOnly) — يرجع التوكن والبروفايل. */
async function fetchMe() {
  let controller = null;
  let timer = 0;
  try {
    if (typeof AbortController !== 'undefined') {
      controller = new AbortController();
      timer = setTimeout(() => {
        try { controller.abort(); } catch { /* ignore */ }
      }, 8000);
    }
    const res = await fetch('/api/me', {
      method: 'GET',
      credentials: 'same-origin',
      headers: { accept: 'application/json' },
      signal: controller ? controller.signal : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      return {
        ok: false,
        error: data.error || (res.status === 401 ? 'unauthorized' : 'server'),
      };
    }
    return data;
  } catch {
    return { ok: false, error: 'network' };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** الاسم المعروض في اللعبة: من المنصة إن كان صالحًا (عربي/إنجليزي 2–16)، وإلا اسم افتراضي. */
function platformDisplayName(raw) {
  const s = String(raw || '').trim().replace(/\s+/g, ' ').slice(0, 16);
  if (s.length >= 2 && /^[A-Za-z0-9_\u0600-\u06FF ]{2,16}$/.test(s)) return s;
  return 'طالب_كود';
}

function displayNameFromProfile(p) {
  return platformDisplayName(p && (p.displayName ?? p.display_name ?? p.username));
}

/**
 * يطبّق بيانات الحساب القادمة من السيرفر على الملف المحلي.
 * نحدّث الاسم والصف فقط عن قصد: الكوينز/الخبرة المحلية لا تُمسح من بيانات السيرفر.
 */
function applyServerProfile(p, fallbackName) {
  if (!p) {
    if (fallbackName) profile.name = platformDisplayName(fallbackName);
    persistLocal();
    return;
  }
  profile.name = platformDisplayName(p.displayName ?? fallbackName ?? p.username);
  if ([10, 11, 12].includes(Number(p.grade))) profile.grade = Number(p.grade);
  persistLocal();
}

function renderGate() {
  const gate = $('platform-gate');
  const legacy = $('legacy-login');
  if (!gate) return;
  const p = session && session.profile ? session.profile : null;
  const signedIn = !!(session && session.token && p);

  const box = $('gate-session');
  if (box) box.classList.toggle('hidden', !signedIn);
  if (signedIn) {
    const nameEl = $('gate-name');
    if (nameEl) nameEl.textContent = displayNameFromProfile(p);
    const metaEl = $('gate-meta');
    if (metaEl) {
      const grade = GRADE_LABELS[Number(p.grade)] || 'طالب';
      metaEl.textContent = `${grade} · ${p.platform ? 'حساب المنصة' : 'حساب محلي'}`;
    }
  }

  const hint = $('gate-hint');
  if (hint) hint.classList.toggle('hidden', signedIn);
  const resume = $('menu-resume');
  if (resume) resume.classList.toggle('hidden', !signedIn);
  const logout = $('menu-logout');
  if (logout) logout.classList.toggle('hidden', !signedIn);

  const login = $('menu-platform-login');
  if (login) {
    login.textContent = signedIn ? '🔐 الدخول من المنصة بحساب آخر' : '🔐 تسجيل الدخول من المنصة';
    login.className = signedIn ? 'ghost wide gate-link' : 'primary wide big gate-link';
  }
  const toggle = $('menu-legacy-toggle');
  if (toggle) {
    toggle.textContent = signedIn
      ? 'حساب قديم؟ الدخول بالاسم والـ PIN'
      : 'لديك حساب قديم؟ الدخول بالاسم والـ PIN';
  }
  if (legacy) legacy.classList.add('hidden');
  gate.classList.remove('hidden');
}

function showLegacyLogin(show) {
  const gate = $('platform-gate');
  const legacy = $('legacy-login');
  if (!gate || !legacy) return;
  gate.classList.toggle('hidden', show);
  legacy.classList.toggle('hidden', !show);
  setMenuError('');
  if (show) $('menu-name')?.focus();
}

function setSessionFromMe(data) {
  session = { token: data.token, profile: data.profile || null };
  if (data.profile) applyServerProfile(data.profile);
  renderGate();
}

/** استرجاع الجلسة المحفوظة في كوكي HttpOnly (بعد تحديث الصفحة أو إعادة فتحها). */
async function restoreSession() {
  const data = await fetchMe();
  if (!data.ok) {
    session = null;
    if (data.error === 'banned') setMenuError('الحساب موقوف — راجع المعلّم.');
    else if (data.error === 'network') setMenuError('تعذّر الاتصال بالسيرفر — اتأكد من الإنترنت.');
    renderGate();
    return false;
  }
  setSessionFromMe(data);
  return true;
}

async function resumeSession() {
  const btn = $('menu-resume');
  if (btn) {
    btn.disabled = true;
    btn.textContent = '⏳ جاري التحقق من الجلسة...';
  }
  const data = await fetchMe();
  if (btn) {
    btn.disabled = false;
    btn.textContent = '▶️ متابعة اللعب';
  }
  if (!data.ok) {
    if (data.error === 'banned') {
      setMenuError('الحساب موقوف — راجع المعلّم.');
    } else if (data.error === 'unauthorized') {
      session = null;
      renderGate();
      setMenuError('الجلسة انتهت — سجّل الدخول من المنصة واضغط «العب» تاني.');
    } else {
      setMenuError('تعذّر الاتصال بالسيرفر — اتأكد من الإنترنت وجرّب تاني.');
    }
    return;
  }
  setSessionFromMe(data);
  setMenuError('');
  audio.ui();
  startGame({
    token: data.token,
    room: 'main',
    platform: !!(data.profile && data.profile.platform),
  });
}

async function logoutSession() {
  try {
    await fetch('/api/logout', { method: 'POST', credentials: 'same-origin' });
  } catch { /* ignore */ }
  session = null;
  setMenuError('');
  renderGate();
  setMenuError('تم تسجيل الخروج من الجهاز.');
  audio.ui();
}

/* ============ دخول تلقائي من المنصة (تذكرة ?pt=) ============ */
/** يقرأ تذكرة اللعب من الرابط ثم يمسحها من شريط العنوان (عشان ما تفضلش في التاريخ). */
function takePlatformTicket() {
  try {
    const url = new URL(location.href);
    const ticket = url.searchParams.get('pt');
    if (!ticket) return '';
    url.searchParams.delete('pt');
    const search = url.searchParams.toString();
    history.replaceState(history.state || null, '', url.pathname + (search ? '?' + search : '') + url.hash);
    return ticket;
  } catch {
    return '';
  }
}

async function platformLogin(ticket) {
  let res;
  try {
    res = await fetch('/api/auth/platform', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ticket }),
    });
  } catch {
    return { ok: false, error: 'network' };
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) return { ok: false, error: data.error || 'server' };
  return data;
}

/** دخول مباشر بتذكرة المنصة — يرجع true لو بدأت اللعبة أونلاين. */
async function enterWithPlatformTicket(ticket) {
  const res = await platformLogin(ticket);
  if (!res.ok) {
    setMenuError(
      res.error === 'ticket_invalid'
        ? 'انتهت صلاحية الدخول من المنصة — ارجع للموقع واضغط «العب» تاني، أو سجّل الدخول هنا بالاسم والـ PIN.'
        : res.error === 'network'
          ? 'تعذّر الاتصال بالسيرفر — اتأكد من الإنترنت وجرّب تاني.'
          : res.error === 'banned'
            ? 'الحساب موقوف — راجع المعلّم.'
            : 'تعذّر الدخول من حساب المنصة — جرّب تاني أو سجّل بالاسم والـ PIN.',
    );
    return false;
  }
  session = {
    token: res.token,
    profile: res.profile || {
      displayName: res.displayName,
      grade: res.grade,
      platform: true,
    },
  };
  applyServerProfile(res.profile, res.displayName);
  if (!res.profile && [10, 11, 12].includes(Number(res.grade))) {
    profile.grade = Number(res.grade);
    persistLocal();
  }
  audio.ui();
  startGame({ token: res.token, room: 'main', username: profile.name, platform: true });
  return true;
}

function setEnterBusy(busy) {
  onlineBusy = busy;
  const btn = $('menu-enter');
  if (!btn) return;
  btn.disabled = busy;
  btn.textContent = busy ? '⏳ جاري الدخول للسيرفر...' : '🚀 ادخل عالم دكتور كود';
}

function syncOnlineNote() {
  const cb = $('menu-online');
  const note = $('menu-online-note');
  if (!cb || !note) return;
  note.textContent = cb.checked
    ? 'اتصال مباشر P2P (WebRTC) — استخدم اسم مستخدم إنجليزي 3–16 حرف/رقم/_ ونفس الـ PIN. أول مرة = إنشاء حساب تلقائي.'
    : 'فعّل الخيار للعب مع اللاعبين القريبين منك (تجريبي).';
}

/* ============ التحميل ============ */
function loadProfile() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PROFILE, avatar: { ...DEFAULT_AVATAR } };
    const data = JSON.parse(raw);
    const merged = {
      ...DEFAULT_PROFILE,
      ...data,
      avatar: { ...DEFAULT_AVATAR, ...(data.avatar || {}) },
    };
    const validWeapon = (i) => Number.isInteger(i) && i >= 0 && i < 6;
    merged.unlockedWeapons = Array.isArray(data.unlockedWeapons)
      ? data.unlockedWeapons.filter(validWeapon)
      : [...FREE_WEAPONS];
    for (const free of FREE_WEAPONS) {
      if (!merged.unlockedWeapons.includes(free)) merged.unlockedWeapons.push(free);
    }
    const oldKits = !Array.isArray(data.unlockedKits);
    merged.unlockedKits = Array.isArray(data.unlockedKits)
      ? data.unlockedKits.filter((id) => KITS.some((k) => k.id === id))
      : ['nova'];
    if (!merged.unlockedKits.includes('nova')) merged.unlockedKits.push('nova');
    if (oldKits && KITS.some((k) => k.id === data.kit) && !merged.unlockedKits.includes(data.kit)) {
      merged.unlockedKits.push(data.kit);
    }
    if (!merged.unlockedKits.includes(merged.kit)) merged.kit = 'nova';
    const oldOutfits = !Array.isArray(data.unlockedOutfits);
    merged.unlockedOutfits = Array.isArray(data.unlockedOutfits)
      ? data.unlockedOutfits.filter((i) => Number.isInteger(i) && i >= 0 && i < OUTFITS.length)
      : [...FREE_OUTFITS];
    for (const free of FREE_OUTFITS) {
      if (!merged.unlockedOutfits.includes(free)) merged.unlockedOutfits.push(free);
    }
    if (oldOutfits && Number.isInteger(merged.avatar.outfit) && !merged.unlockedOutfits.includes(merged.avatar.outfit)) {
      merged.unlockedOutfits.push(merged.avatar.outfit);
    }
    if (!merged.unlockedOutfits.includes(merged.avatar.outfit)) merged.avatar.outfit = FREE_OUTFITS[0];
    const oldAbilities = !Array.isArray(data.unlockedAbilities);
    merged.unlockedAbilities = Array.isArray(data.unlockedAbilities)
      ? data.unlockedAbilities.filter((id) => ABILITIES[id] && id !== 'dash')
      : [];
    if (!merged.unlockedAbilities.length) merged.unlockedAbilities.push(FREE_ABILITY);
    if (!merged.unlockedAbilities.includes(FREE_ABILITY)) merged.unlockedAbilities.push(FREE_ABILITY);
    if (oldAbilities) {
      const kitAbility = getKit(merged.kit).ability;
      if (ABILITIES[kitAbility] && kitAbility !== 'dash' && !merged.unlockedAbilities.includes(kitAbility)) {
        merged.unlockedAbilities.push(kitAbility);
      }
      merged.abilityId = kitAbility;
    }
    if (!merged.unlockedAbilities.includes(merged.abilityId)) {
      merged.abilityId = merged.unlockedAbilities.includes(getKit(merged.kit).ability)
        ? getKit(merged.kit).ability
        : FREE_ABILITY;
    }
    return merged;
  } catch {
    return { ...DEFAULT_PROFILE, avatar: { ...DEFAULT_AVATAR } };
  }
}

function persistLocal() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(profile));
  } catch {
    /* ignore */
  }
}

/* ============ خلفية المنيو ============ */
const GLYPHS = ['</>', '{ }', '01', '10', '&&', '=>', '[]', 'λ', ';', '#', 'fn', '//', '++', 'if'];

function startMenuBackground() {
  const cv = $('menu-bg');
  if (!cv) return;
  const ctx = cv.getContext('2d');
  let cols = [];
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const resize = () => {
    cv.width = Math.round(window.innerWidth * dpr);
    cv.height = Math.round(window.innerHeight * dpr);
    const count = Math.ceil(window.innerWidth / 46);
    const PALETTE = ['#22d3ee', '#38bdf8', '#e11d31', '#a855f7', '#5eead4'];
    cols = Array.from({ length: count }, (_, i) => ({
      x: i * 46 + 10,
      y: Math.random() * window.innerHeight,
      speed: 16 + Math.random() * 42,
      glyph: GLYPHS[randInt(0, GLYPHS.length - 1)],
      op: 0.1 + Math.random() * 0.35,
      size: 11 + Math.random() * 14,
      color: PALETTE[randInt(0, PALETTE.length - 1)],
    }));
  };
  resize();
  window.addEventListener('resize', resize);
  let last = performance.now();
  const loop = (t) => {
    const dt = Math.min(0.05, (t - last) / 1000);
    last = t;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    // ضوء محيطي متحرك
    const sweep = ctx.createRadialGradient(
      window.innerWidth * (0.5 + 0.28 * Math.sin(t / 7000)),
      window.innerHeight * (0.35 + 0.18 * Math.cos(t / 9000)),
      40,
      window.innerWidth / 2,
      window.innerHeight / 2,
      Math.max(window.innerWidth, window.innerHeight) * 0.8,
    );
    sweep.addColorStop(0, 'rgba(34,211,238,0.06)');
    sweep.addColorStop(0.5, 'rgba(225,29,49,0.03)');
    sweep.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = sweep;
    ctx.fillRect(0, 0, window.innerWidth, window.innerHeight);

    ctx.textAlign = 'center';
    for (const c of cols) {
      c.y += c.speed * dt;
      if (c.y > window.innerHeight + 40) {
        c.y = -40;
        c.x = Math.random() * window.innerWidth;
        c.glyph = GLYPHS[randInt(0, GLYPHS.length - 1)];
        c.speed = 16 + Math.random() * 42;
        c.size = 11 + Math.random() * 14;
        c.op = 0.08 + Math.random() * 0.3;
      }
      ctx.globalAlpha = c.op;
      ctx.fillStyle = c.color;
      ctx.shadowColor = c.color;
      ctx.shadowBlur = 8;
      ctx.font = `${c.size}px "Cairo", monospace`;
      ctx.fillText(c.glyph, c.x, c.y);
    }
    ctx.shadowBlur = 0;
    ctx.globalAlpha = 1;
    if (menuVisible) bgRaf = requestAnimationFrame(loop);
  };
  bgRaf = requestAnimationFrame(loop);
}

/* ============ معاينة الشخصية ============ */
function startPortraitLoop() {
  const cv = $('menu-portrait');
  if (!cv) return;
  cancelAnimationFrame(menuRaf);
  const loop = (t) => {
    if (!menuVisible) return;
    drawPortrait(cv, profile.avatar, t / 1000);
    menuRaf = requestAnimationFrame(loop);
  };
  menuRaf = requestAnimationFrame(loop);
}

/* ============ بناء التخصيص ============ */
const CUSTOM_GROUPS = [
  { key: 'skin', title: 'لون البشرة', items: SKIN_TONES, kind: 'color' },
  { key: 'hair', title: 'الشعر', items: HAIRS, kind: 'hair' },
  { key: 'outfit', title: 'اللبس', items: OUTFITS, kind: 'outfit' },
  { key: 'hat', title: 'القبعة', items: HATS, kind: 'hat' },
  { key: 'trail', title: 'أثر الحركة', items: TRAILS, kind: 'trail' },
];

function buildMenuCustom() {
  const host = $('menu-custom');
  if (!host) return;
  const note = $('menu-custom-note');
  host.innerHTML = '';
  if (note) note.textContent = '';
  for (const g of CUSTOM_GROUPS) {
    const wrap = document.createElement('div');
    wrap.className = 'custom-group';
    const title = document.createElement('div');
    title.className = 'custom-group-title';
    title.textContent = g.title;
    const row = document.createElement('div');
    row.className = 'swatch-row';
    g.items.forEach((it, i) => {
      const b = document.createElement('button');
      const owned = g.key !== 'outfit' || profile.unlockedOutfits.includes(i);
      b.className = 'swatch' + (profile.avatar[g.key] === i ? ' on' : '') + (owned ? '' : ' locked');
      b.title = owned ? it.name : `${it.name} — مقفول بـ ${it.price} كوينز`;
      b.dataset.key = g.key;
      b.dataset.value = String(i);
      if (g.kind === 'hat') {
        const ic = document.createElement('i');
        ic.className = `hat-i hat-${it.type}`;
        ic.style.background = it.type === 'none' ? 'transparent' : it.color;
        b.appendChild(ic);
      } else {
        const ic = document.createElement('i');
        ic.style.background = it.color;
        if (g.kind === 'hair') ic.style.borderRadius = '50% 50% 20% 20%';
        b.appendChild(ic);
      }
      if (!owned) {
        const lock = document.createElement('em');
        lock.className = 'lock-badge';
        lock.textContent = `🔒${it.price}`;
        b.appendChild(lock);
      }
      b.addEventListener('click', () => {
        if (!owned) {
          const buy = confirm(`شراء «${it.name}» بـ ${it.price} كوينز؟\nرصيدك الحالي: ${Math.round(profile.coins)} كوينز`);
          if (!buy) return;
          if (profile.coins < it.price) {
            if (note) note.textContent = `محتاج ${it.price - Math.round(profile.coins)} كوينز إضافية. اجمع من الإجابات الصحيحة في العالم.`;
            audio.wrong();
            return;
          }
          profile.coins -= it.price;
          profile.unlockedOutfits.push(i);
          audio.levelUp();
        } else {
          audio.ui();
        }
        profile.avatar[g.key] = i;
        persistLocal();
        buildMenuCustom();
        updateMenuText();
      });
      row.appendChild(b);
    });
    wrap.appendChild(title);
    wrap.appendChild(row);
    host.appendChild(wrap);
  }
}

/* ============ تحديث المنيو ============ */
function updateMenuText() {
  const nameEl = $('menu-char-name');
  if (nameEl) nameEl.textContent = ($('menu-name')?.value || '').trim() || profile.name || 'طالب جديد';
  const stats = $('menu-stats');
  if (stats) {
    const lvl = levelFromXp(profile.xp || 0);
    const kit = getKit(profile.kit);
    const power = ABILITIES[profile.abilityId] || ABILITIES[FREE_ABILITY];
    stats.innerHTML = `
      <span>🧠 <b>${Math.round(profile.lp || 0)}</b> LP</span>
      <span>🏦 <b>${Math.round(profile.bank || 0)}</b> KP</span>
      <span>كوينز <b>${Math.round(profile.coins || 0)}</b></span>
      <span>⚔️ <b>${profile.kills || 0}</b></span>
      <span>🎓 مستوى <b>${lvl}</b></span>
      <span class="kit-line">🎭 <b>${kit.name}</b> · ${kit.role}</span>
      <span class="kit-line">${power.icon} <b>${power.name}</b></span>`;
  }
  const pin = $('menu-pin');
  if (pin && profile.name && !pin.value) {
    // لا نملأ الـPIN لأسباب أمنية
  }
}

function levelFromXp(xp) {
  return Math.max(1, Math.min(99, 1 + Math.floor(Math.sqrt(Math.max(0, xp) / 45))));
}

function showMenu() {
  menuVisible = true;
  $('menu').classList.remove('hidden');
  $('game').classList.add('hidden');
  updateMenuText();
  renderGate();
  buildMenuCustom();
  startPortraitLoop();
  startMenuBackground();
}

function hideMenu() {
  menuVisible = false;
  $('menu').classList.add('hidden');
  cancelAnimationFrame(menuRaf);
  cancelAnimationFrame(bgRaf);
}

/* ============ بدء اللعبة ============ */
async function enterWorld() {
  if (onlineBusy) return;
  const nameInput = $('menu-name');
  const pinInput = $('menu-pin');
  const err = $('menu-error');
  const name = (nameInput.value || '').trim();
  const pin = (pinInput.value || '').trim();
  const grade = Number($('menu-grade').value) || 11;
  const wantOnline = !!$('menu-online')?.checked;

  if (wantOnline) {
    // الوضع أونلاين: اسم المستخدم الإنجليزي + PIN (نفس قواعد /api/register)
    if (!/^[A-Za-z0-9_]{3,16}$/.test(name)) {
      err.textContent = 'للأونلاين: اسم المستخدم لازم إنجليزي 3–16 حرف/رقم/_ (بدون مسافات أو حروف عربية).';
      nameInput.focus();
      return;
    }
    if (!/^\d{4,6}$/.test(pin)) {
      err.textContent = 'الرقم السري لازم يكون 4–6 أرقام.';
      pinInput.focus();
      return;
    }
    err.textContent = 'جاري الاتصال بالسيرفر...';
    setEnterBusy(true);
    const res = await onlineRegister(name, pin, grade);
    setEnterBusy(false);
    if (!res.ok) {
      err.textContent = onlineErrorText(res);
      return;
    }
    err.textContent = '';
    session = {
      token: res.token,
      profile: res.profile || { displayName: name, grade, platform: false },
    };
    applyServerProfile(res.profile, name);
    if (!res.profile) {
      profile.grade = grade;
      persistLocal();
    }
    audio.ui();
    startGame({ token: res.token, room: 'main', username: profile.name, created: !!res.created });
    return;
  }

  if (name.length < 2) {
    err.textContent = 'اكتب اسمك (حرفين على الأقل).';
    nameInput.focus();
    return;
  }
  if (!/^[A-Za-z0-9_\u0600-\u06FF ]{2,16}$/.test(name)) {
    err.textContent = 'الاسم: حروف عربية/إنجليزية وأرقام و_ فقط (2–16).';
    return;
  }
  if (!/^\d{4,6}$/.test(pin)) {
    err.textContent = 'الرقم السري لازم يكون 4–6 أرقام.';
    pinInput.focus();
    return;
  }
  err.textContent = '';
  session = null;
  profile.name = name;
  profile.grade = grade;
  persistLocal();
  startGame();
}

function quickPlay() {
  const names = ['طالب_كود', 'مستكشف', 'مبرمج_صغير', 'نور', 'آدم', 'سلمى', 'يوسف', 'مريم'];
  session = null;
  profile.name = names[randInt(0, names.length - 1)] + randInt(1, 99);
  const outfits = profile.unlockedOutfits.length ? profile.unlockedOutfits : [...FREE_OUTFITS];
  profile.avatar = {
    skin: randInt(0, SKIN_TONES.length - 1),
    hair: randInt(0, HAIRS.length - 1),
    outfit: outfits[randInt(0, outfits.length - 1)],
    hat: randInt(0, HATS.length - 1),
    trail: randInt(0, TRAILS.length - 1),
  };
  profile.grade = 11;
  const kits = profile.unlockedKits.length ? profile.unlockedKits : ['nova'];
  const kit = getKit(kits[randInt(0, kits.length - 1)]);
  profile.kit = kit.id;
  profile.weapon = profile.unlockedWeapons.includes(kit.weapon)
    ? kit.weapon
    : profile.unlockedWeapons[randInt(0, profile.unlockedWeapons.length - 1)] || FREE_WEAPONS[0];
  persistLocal();
  startGame();
}

function startGame(netCfg = null) {
  hideMenu();
  $('game').classList.remove('hidden');
  audio.ensure();
  const canvas = $('scene');
  game = new Game({
    canvas,
    profile,
    audio,
    net: netCfg && netCfg.token ? netCfg : null,
    onLeave: (snap) => {
      profile = { ...profile, ...snap };
      persistLocal();
      // الجلسة تفضل محفوظة: الرجوع للقائمة يعرض «متابعة اللعب» بدل تسجيل الدخول من جديد.
      if (session) {
        session.profile = { ...(session.profile || {}), displayName: profile.name, grade: profile.grade };
      }
      game = null;
      $('game').classList.add('hidden');
      showMenu();
    },
    onProfile: (snap) => {
      profile = { ...profile, ...snap };
      if (session) {
        session.profile = { ...(session.profile || {}), displayName: profile.name, grade: profile.grade };
      }
    },
  });
  game.start();
  window.__game = game;
  // إخفاء شاشة التحميل
  $('boot')?.classList.add('out');
}

/* ============ التهيئة ============ */
function init() {
  const platformTicket = takePlatformTicket();
  $('menu-version').textContent = 'v' + GAME_VERSION.split('-')[0];
  $('menu-name').value = profile.name || '';
  $('menu-grade').value = String(profile.grade || 11);
  updateMenuText();
  buildMenuCustom();

  const platformLink = $('menu-platform-login');
  if (platformLink) platformLink.href = `${PLATFORM_URL}/login`;

  // استرجاع الجلسة المحفوظة يبدأ بالتوازي مع شاشة التحميل (إلا لو داخل بتذكرة جديدة).
  const restorePromise = platformTicket ? Promise.resolve(false) : restoreSession();

  $('menu-resume')?.addEventListener('click', () => { resumeSession(); });
  $('menu-logout')?.addEventListener('click', () => { logoutSession(); });
  $('menu-legacy-toggle')?.addEventListener('click', () => { showLegacyLogin(true); audio.ui(); });
  $('menu-legacy-back')?.addEventListener('click', () => { showLegacyLogin(false); audio.ui(); });

  const muteBtn = $('menu-audio');
  const syncMute = () => {
    muteBtn.textContent = audio.muted ? '🔇 الصوت مكتوم' : '🔊 الصوت';
  };
  syncMute();
  muteBtn.addEventListener('click', () => {
    audio.setMuted(!audio.muted);
    syncMute();
    audio.ui();
  });

  $('menu-enter').addEventListener('click', () => { enterWorld(); });
  $('menu-quick').addEventListener('click', quickPlay);
  const onlineCb = $('menu-online');
  if (onlineCb) {
    try {
      onlineCb.checked = localStorage.getItem(ONLINE_PREF_KEY) === '1';
    } catch { /* ignore */ }
    onlineCb.addEventListener('change', () => {
      try { localStorage.setItem(ONLINE_PREF_KEY, onlineCb.checked ? '1' : '0'); } catch { /* ignore */ }
      syncOnlineNote();
      audio.ui();
    });
    syncOnlineNote();
  }
  $('menu-random').addEventListener('click', () => {
    const outfits = profile.unlockedOutfits.length ? profile.unlockedOutfits : [...FREE_OUTFITS];
    profile.avatar = {
      skin: randInt(0, SKIN_TONES.length - 1),
      hair: randInt(0, HAIRS.length - 1),
      outfit: outfits[randInt(0, outfits.length - 1)],
      hat: randInt(0, HATS.length - 1),
      trail: randInt(0, TRAILS.length - 1),
    };
    persistLocal();
    buildMenuCustom();
    updateMenuText();
    audio.ui();
  });
  $('menu-name').addEventListener('input', updateMenuText);
  $('menu-pin').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') enterWorld();
  });

  // شاشة التحميل
  let progress = 0;
  const fill = $('boot-fill');
  const bootText = $('boot-text');
  const timer = setInterval(() => {
    progress = Math.min(100, progress + randInt(9, 22));
    if (fill) fill.style.width = progress + '%';
    if (progress >= 100) {
      clearInterval(timer);
      if (bootText) bootText.textContent = 'جاهز!';
      setTimeout(async () => {
        $('boot')?.classList.add('out');
        // دخول من المنصة (زر «العب»): التذكرة أولًا؛ لو فشلت نستعيد الجلسة المحفوظة ثم نعرض البوابة.
        if (platformTicket) {
          if (await enterWithPlatformTicket(platformTicket)) return;
          await restoreSession();
        } else {
          await restorePromise;
        }
        showMenu();
      }, 280);
    }
  }, 120);

  window.addEventListener('contextmenu', (e) => e.preventDefault());
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
