import './style.css';
import * as THREE from 'three';
import {
  buildIsland,
  buildProps,
  buildZones,
  createCharacter,
  createChest,
  animateCharacter,
  makeSky,
  zoneAt,
  ZONES,
} from './world.js';

// ---------------------------------------------------------------------------
// tiny helpers
// ---------------------------------------------------------------------------
const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const dist2 = (ax, az, bx, bz) => Math.hypot(ax - bx, az - bz);

const state = {
  token: localStorage.getItem('drgame_token') || '',
  profile: null,
  zone: ZONES.safe,
  nearChest: null,
  quiz: null,
  quizTimer: 0,
  others: new Map(),
  hp: 100,
  maxHp: 100,
  speedMul: 1,
  dead: false,
  queued: false,
  sessionEndsAt: 0,
  sessionWarned: false,
  lastSent: 0,
  lastMove: 0,
};

// ---------------------------------------------------------------------------
// avatar palettes (the profile stores small indices)
// ---------------------------------------------------------------------------
const AVATAR = {
  skin: ['#f1c27d', '#e0ac69', '#c68642', '#8d5524', '#ffdbac'],
  hair: ['#241a14', '#4b2e1e', '#7a4a25', '#1f2937', '#c084fc'],
  outfit: ['#e11d31', '#1f2937', '#22d3ee', '#7c3aed', '#16a34a', '#f59e0b'],
};

function avatarColors(profile) {
  const a = profile?.avatar || {};
  const pick = (arr, v) => arr[Number(v) % arr.length] || arr[0];
  return {
    skin: pick(AVATAR.skin, a.skin ?? 0),
    hair: pick(AVATAR.hair, a.hair ?? 0),
    outfit: pick(AVATAR.outfit, a.outfit ?? 0),
  };
}

// ---------------------------------------------------------------------------
// sound — tiny WebAudio blips, no asset files
// ---------------------------------------------------------------------------
let audioCtx = null;
let muted = localStorage.getItem('drgame_mute') === '1';

function beep(freq, dur = 0.09, type = 'sine', gain = 0.035) {
  if (muted) return;
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    audioCtx = audioCtx || new Ctx();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const osc = audioCtx.createOscillator();
    const vol = audioCtx.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    vol.gain.setValueAtTime(gain, audioCtx.currentTime);
    vol.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + dur);
    osc.connect(vol);
    vol.connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + dur);
  } catch {
    /* audio unavailable */
  }
}

const sfx = {
  correct: () => {
    beep(880, 0.08, 'triangle');
    setTimeout(() => beep(1174, 0.12, 'triangle'), 90);
  },
  wrong: () => beep(170, 0.16, 'square', 0.025),
  hit: () => beep(220, 0.08, 'sawtooth', 0.03),
  kill: () => {
    beep(659, 0.09, 'square', 0.03);
    setTimeout(() => beep(988, 0.14, 'square', 0.03), 100);
  },
  bank: () => {
    beep(523, 0.07, 'sine');
    setTimeout(() => beep(784, 0.12, 'sine'), 80);
  },
  respawn: () => beep(660, 0.12, 'sine'),
};

function updateMuteBtn() {
  const b = $('btn-mute');
  if (b) b.textContent = muted ? '🔇' : '🔊';
}

const move = { x: 0, z: 0 };
const keys = new Set();

let renderer, scene, camera, player, chests = [];
let yaw = Math.PI, camYaw = Math.PI, camPitch = 0.42;
let dragging = false, lastPointer = { x: 0, y: 0 };
let running = true;

// ---------------------------------------------------------------------------
// API
// ---------------------------------------------------------------------------
async function api(path, options = {}) {
  const headers = { 'content-type': 'application/json', ...(options.headers || {}) };
  if (state.token) headers.authorization = `Bearer ${state.token}`;
  const res = await fetch(`/api${path}`, { ...options, headers });
  const body = await res.json().catch(() => ({ ok: false, error: 'bad_json' }));
  return body;
}

// ---------------------------------------------------------------------------
// boot / scene
// ---------------------------------------------------------------------------
function viewSize() {
  const c = $('scene');
  return {
    w: c.clientWidth || window.innerWidth,
    h: c.clientHeight || window.innerHeight,
  };
}

let pixelRatio = Math.min(window.devicePixelRatio || 1, 1.5);

function initScene() {
  const canvas = $('scene');
  renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: false,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(pixelRatio);
  const { w, h } = viewSize();
  renderer.setSize(w, h, false);
  renderer.setClearColor(0x0a0a14, 1);

  scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0x0a0a14, 55, 105);

  camera = new THREE.PerspectiveCamera(62, w / h, 0.1, 400);

  scene.add(makeSky());

  const hemi = new THREE.HemisphereLight(0xcfe8ff, 0x223344, 1.4);
  scene.add(hemi);
  const dir = new THREE.DirectionalLight(0xffe7c2, 1.0);
  dir.position.set(12, 26, 8);
  scene.add(dir);

  scene.add(buildIsland());
  scene.add(buildZones());
  scene.add(buildProps());

  // chests: 2 per outer zone + 2 in the plaza
  const spots = [
    [ZONES.python.x - 3, ZONES.python.z + 2, ZONES.python.color],
    [ZONES.python.x + 4, ZONES.python.z - 3, ZONES.python.color],
    [ZONES.js.x - 3, ZONES.js.z + 3, ZONES.js.color],
    [ZONES.js.x + 3, ZONES.js.z - 4, ZONES.js.color],
    [ZONES.hardcore.x - 2, ZONES.hardcore.z - 3, ZONES.hardcore.color],
    [ZONES.hardcore.x + 4, ZONES.hardcore.z + 2, ZONES.hardcore.color],
    [3, 5, ZONES.safe.color],
    [-4, -3, ZONES.safe.color],
  ];
  for (const [x, z, color] of spots) {
    const chest = createChest(color);
    chest.position.set(x, 0, z);
    chest.userData.zone = zoneAt(x, z)?.id || 'safe';
    scene.add(chest);
    chests.push(chest);
  }

  player = createCharacter({});
  player.position.set(0, 0, 4);
  scene.add(player);

  // camera starts behind the spawn point instead of easing in from the origin
  camera.position.set(0, 8.5, 14);
  camera.lookAt(0, 1.2, 4);

  window.__drgame = {
    state,
    pos: () => player.position.toArray(),
    zone: () => state.zone.id,
    tp: (x, z) => player.position.set(x, 0, z),
  };

  window.addEventListener('resize', onResize);
  bindControls();
}

function onResize() {
  if (!renderer) return;
  const { w, h } = viewSize();
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h, false);
}

// ---------------------------------------------------------------------------
// controls
// ---------------------------------------------------------------------------
function bindControls() {
  window.addEventListener('keydown', (e) => {
    keys.add(e.key.toLowerCase());
    if (e.key === ' ') e.preventDefault();
  });
  window.addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
  window.addEventListener('blur', () => keys.clear());
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) keys.clear();
  });

  const canvas = $('scene');
  canvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    dragging = true;
    lastPointer = { x: e.clientX, y: e.clientY };
  });
  window.addEventListener('pointerup', () => (dragging = false));
  window.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const dx = e.clientX - lastPointer.x;
    const dy = e.clientY - lastPointer.y;
    lastPointer = { x: e.clientX, y: e.clientY };
    camYaw -= dx * 0.006;
    camPitch = clamp(camPitch + dy * 0.004, 0.12, 0.85);
  });

  // joystick
  const stick = $('joystick');
  const knob = stick.querySelector('i');
  let stickId = null;

  const resetStick = () => {
    knob.style.transform = 'translate(0,0)';
    move.x = 0;
    move.z = 0;
    stickId = null;
  };

  const onStick = (e) => {
    const rect = stick.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    let dx = e.clientX - cx;
    let dy = e.clientY - cy;
    const max = rect.width / 2 - 12;
    const len = Math.hypot(dx, dy);
    if (len > max) {
      dx = (dx / len) * max;
      dy = (dy / len) * max;
    }
    knob.style.transform = `translate(${dx}px, ${dy}px)`;
    move.x = dx / max;
    move.z = dy / max;
  };

  stick.addEventListener('pointerdown', (e) => {
    stickId = e.pointerId;
    stick.setPointerCapture(e.pointerId);
    onStick(e);
  });
  stick.addEventListener('pointermove', (e) => {
    if (stickId !== e.pointerId) return;
    onStick(e);
  });
  const endStick = (e) => {
    if (stickId !== e.pointerId) return;
    resetStick();
  };
  stick.addEventListener('pointerup', endStick);
  stick.addEventListener('pointercancel', endStick);
}

function inputVector() {
  let x = move.x;
  let z = move.z;
  if (keys.has('a') || keys.has('arrowleft')) x -= 1;
  if (keys.has('d') || keys.has('arrowright')) x += 1;
  if (keys.has('w') || keys.has('arrowup')) z -= 1;
  if (keys.has('s') || keys.has('arrowdown')) z += 1;
  const len = Math.hypot(x, z);
  if (len > 1) {
    x /= len;
    z /= len;
  }
  return { x, z, len: Math.min(1, len) };
}

// ---------------------------------------------------------------------------
// login
// ---------------------------------------------------------------------------
function showLogin() {
  $('boot').classList.add('hidden');
  $('login').classList.remove('hidden');
  $('username').focus();
}

async function doLogin() {
  const username = $('username').value.trim();
  const pin = $('pin').value.trim();
  const grade = Number($('grade').value) || 11;
  const err = $('login-error');
  err.textContent = '';

  if (!/^[A-Za-z0-9_]{3,16}$/.test(username)) {
    err.textContent = 'الاسم 3–16 حرف إنجليزي أو رقم أو _';
    return;
  }
  if (!/^\d{4,6}$/.test(pin)) {
    err.textContent = 'الرقم السري لازم يكون من 4 لـ 6 أرقام';
    return;
  }

  $('enter').disabled = true;
  const res = await api('/register', {
    method: 'POST',
    body: JSON.stringify({ username, grade, pin }),
  });
  $('enter').disabled = false;

  if (!res.ok) {
    const messages = {
      banned: 'الحساب محظور',
      bad_pin: 'الرقم السري غلط — جرب تاني',
      pin_locked: 'محاولات كتير غلط — استنى 15 دقيقة',
      pin_invalid: 'الرقم السري لازم يكون من 4 لـ 6 أرقام',
      username_invalid: 'الاسم 3–16 حرف إنجليزي أو رقم أو _',
      grade_invalid: 'اختار صفك من القائمة',
    };
    err.textContent = messages[res.error] || 'مشكلة في الدخول، جرب تاني';
    return;
  }

  state.token = res.token;
  state.profile = res.profile;
  localStorage.setItem('drgame_token', res.token);
  localStorage.setItem('drgame_name', username);
  enterGame();
  if (res.created) toast('اتعمل حساب جديد — احفظ رقمك السري 🔐', 4200);
}

async function tryAutoLogin() {
  if (!state.token) return false;
  const res = await api('/me');
  if (!res.ok) {
    localStorage.removeItem('drgame_token');
    state.token = '';
    return false;
  }
  state.profile = res.profile;
  enterGame();
  return true;
}

function enterGame() {
  $('login').classList.add('hidden');
  $('boot').classList.add('hidden');
  $('hud').classList.remove('hidden');

  const p = state.profile;
  state.hp = p.maxHp ?? 100;
  state.maxHp = p.maxHp ?? 100;
  state.speedMul = p.speedMul ?? 1;
  state.sessionEndsAt = 0;
  state.sessionWarned = false;
  state.dead = false;

  scene.remove(player);
  const colors = avatarColors(p);
  player = createCharacter(colors);
  player.position.set(0, 0, 4);
  scene.add(player);

  updateHud();
  connectWs();
}

function updateHud() {
  if (!state.profile) return;
  $('hud-coins').textContent = state.profile.coins ?? 0;
  $('hud-ap').textContent = state.profile.ap ?? 0;
  $('hud-level').textContent = state.profile.level ?? 1;
  updateHp();
}

function updateHp() {
  const bar = $('hud-hp');
  const wrap = bar?.parentElement;
  if (!bar || !wrap) return;
  const pct = clamp((state.hp / (state.maxHp || 100)) * 100, 0, 100);
  bar.style.width = `${pct}%`;
  wrap.classList.toggle('low', pct <= 35);
  $('hud-hp-text').textContent = `${Math.max(0, Math.round(state.hp))} / ${Math.round(state.maxHp)}`;
}

// ---------------------------------------------------------------------------
// net
// ---------------------------------------------------------------------------
let ws = null;
let pingAt = 0;

function connectWs() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  // One shared island for every grade; questions stay personal via /chest.
  const url = `${proto}://${location.host}/ws?t=${encodeURIComponent(state.token)}&room=main`;
  ws = new WebSocket(url);

  ws.onopen = () => {
    setNet('متصل');
    pingAt = performance.now();
    ws.send(JSON.stringify({ t: 'ping' }));
  };

  ws.onmessage = (ev) => {
    let msg;
    try {
      msg = JSON.parse(ev.data);
    } catch {
      return;
    }
    handleNet(msg);
  };

  ws.onclose = () => {
    setNet('انقطع');
    setTimeout(() => {
      if (!running) return;
      if (state.token) connectWs();
    }, 2500);
  };

  ws.onerror = () => setNet('خطأ');
}

function setNet(text) {
  const el = $('hud-net');
  if (el) el.textContent = text;
}

function handleNet(msg) {
  if (!state.profile) return;
  switch (msg.t) {
    case 'welcome': {
      state.queued = false;
      const you = msg.you || {};
      state.hp = you.hp ?? 100;
      state.maxHp = you.maxHp ?? 100;
      state.speedMul = you.speed ?? 1;
      if (state.profile) {
        if (Number.isFinite(you.coins)) state.profile.coins = you.coins;
        if (Number.isFinite(you.ap)) state.profile.ap = you.ap;
      }
      state.sessionEndsAt = Number(msg.session?.endsAt) || 0;
      state.sessionWarned = false;
      updateHp();
      updateSession();
      updateHud();
      for (const p of msg.players || []) {
        if (p.id !== state.profile.id) upsertRemote(p, true);
      }
      toast(`في الجزيرة: ${msg.count}/${msg.capacity}`, 1800);
      break;
    }
    case 'count': {
      setNet(msg.count >= msg.capacity ? 'ممتلئة' : `${msg.count}/${msg.capacity}`);
      break;
    }
    case 'queue': {
      state.queued = true;
      toast(`الجزيرة ممتلئة — أنت في الانتظار (${msg.position}/${msg.capacity})`, 4000);
      setNet('انتظار');
      break;
    }
    case 'closed': {
      const reason = msg.reason === 'budget' ? 'الجزيرة في صيانة مؤقتة — جرب بعد شوية' : 'الحساب موقوف';
      toast(reason, 6000);
      setNet('مغلق');
      running = false;
      break;
    }
    case 'lock': {
      toast('الجزيرة وصلت حدها اليومي — الدخول الجديد متوقف مؤقتًا', 6000);
      break;
    }
    case 'banked': {
      if (!msg.ok) {
        if (msg.error === 'safe_zone_only') toast('البنك في الساحة الآمنة بس 🏦', 2600);
        else if (msg.error === 'empty_pocket') toast('جيبك فاضي', 2200);
        else toast('مش قادر أحوّل', 2400);
        break;
      }
      if (state.profile) {
        state.profile.coins = Number(msg.coins) || 0;
        state.profile.ap = Number(msg.ap) || 0;
      }
      updateHud();
      $('panel').classList.add('hidden');
      if (msg.banked > 0) sfx.bank();
      toast(
        msg.banked > 0
          ? `اتحوّل ${msg.banked} كوينز → +${msg.gain} نقطة 💎`
          : 'مفيش كوينز تتحوّل',
        3200,
      );
      break;
    }
    case 'session_end': {
      state.sessionEndsAt = 0;
      state.sessionWarned = false;
      const text =
        msg.ok && msg.banked > 0
          ? `خلصت الجلسة — اتحوّل ${msg.banked} كوينز → +${msg.gain} نقطة. جلسة جديدة بعد لحظات…`
          : 'خلصت الجلسة (30 دقيقة) — بنجهّز جلسة جديدة…';
      toast(text, 6000);
      setNet('جلسة جديدة');
      refreshMe();
      // The server closed the socket; onclose reconnects and starts a new session.
      break;
    }
    case 'snap': {
      if (player && Number.isFinite(msg.x) && Number.isFinite(msg.z)) {
        player.position.set(msg.x, 0, msg.z);
      }
      break;
    }
    case 'join':
      if (msg.p.id !== state.profile.id) upsertRemote({ ...msg.p, x: 0, z: 4 }, true);
      break;
    case 'p': {
      const r = state.others.get(msg.id);
      if (r) {
        r.target.x = msg.x;
        r.target.z = msg.z;
        r.target.ry = msg.ry;
      } else {
        upsertRemote({ id: msg.id, x: msg.x, z: msg.z, ry: msg.ry, name: msg.name }, false);
      }
      break;
    }
    case 'leave': {
      const r = state.others.get(msg.id);
      if (r) {
        scene.remove(r.group);
        r.label.remove();
        state.others.delete(msg.id);
      }
      break;
    }
    case 'hit': {
      if (msg.id === state.profile.id) {
        state.hp = msg.hp;
        state.maxHp = msg.maxHp ?? state.maxHp;
        updateHp();
        flashDamage();
        sfx.hit();
        toast(`اتضربت ${msg.dmg} ضرر!`, 1600);
      }
      break;
    }
    case 'down': {
      if (msg.id === state.profile.id) {
        state.dead = true;
        state.hp = 0;
        updateHp();
        toast('غرقت! بنرجعك للساحة الآمنة…', 2400);
      }
      break;
    }
    case 'respawn': {
      if (msg.id === state.profile.id) {
        state.dead = false;
        state.hp = msg.hp;
        state.maxHp = msg.maxHp ?? state.maxHp;
        player.position.set(msg.x, 0, msg.z);
        updateHp();
        sfx.respawn();
        toast('رجعت بمناعة 15 ثانية 🛡', 2600);
      } else {
        const r = state.others.get(msg.id);
        if (r) r.group.position.set(msg.x, 0, msg.z);
      }
      break;
    }
    case 'dead': {
      if (msg.id === state.profile.id) {
        state.dead = true;
        sfx.wrong();
        refreshMe();
      } else if (msg.by === state.profile.id) {
        sfx.kill();
        toast(`قتلت ${msg.victim}! +${msg.coins} GC`, 3200);
        refreshMe();
      }
      break;
    }
    case 'blocked': {
      if (player && Number.isFinite(msg.x) && Number.isFinite(msg.z)) {
        player.position.set(msg.x, 0, msg.z);
      }
      if (msg.reason === 'combat') toast('ما ينفعش تهرب من الساحة أثناء القتال ⚔️', 2200);
      break;
    }
    case 'error': {
      const map = {
        not_in_arena: 'الهجوم في ساحة النخبة بس',
        target_immune: 'الخصم عنده مناعة 🛡',
        same_target: 'نفس الخصم — استنى 3 دقايق',
        safe_zone_only: 'البنك في الساحة الآمنة بس',
        rate: 'بتبعت بسرعة زيادة — استنى لحظة',
      };
      if (map[msg.reason]) toast(map[msg.reason], 2000);
      break;
    }
    case 'say': {
      const from = msg.id === state.profile.id ? 'أنت' : msg.name || state.others.get(msg.id)?.name || 'لاعب';
      toast(`${from}: ${PHRASES[msg.i] || '…'}`);
      break;
    }
    case 'pong': {
      if (msg.sessionEndsAt) state.sessionEndsAt = Number(msg.sessionEndsAt) || state.sessionEndsAt;
      const rtt = Math.round(performance.now() - pingAt);
      if (!state.queued) setNet(`${rtt}ms`);
      setTimeout(() => {
        if (ws && ws.readyState === 1) {
          pingAt = performance.now();
          ws.send(JSON.stringify({ t: 'ping' }));
        }
      }, 8000);
      break;
    }
  }
}

const PHRASES = ['مرحبا 👋', 'يلا نتحدى', 'شكراً', 'برافو', 'استعد', 'أنا جاهز', 'حظ أوفر', 'إلى الأمام'];

function openChat() {
  const rows = PHRASES.map(
    (p, i) => `<button class="phrase" data-phrase="${i}">${p}</button>`,
  ).join('');
  openPanel('الشات السريع', `<p class="muted">عبارات جاهزة بس — مفيش كتابة حرة.</p><div class="phrases">${rows}</div>`);
  $('panel-body').onclick = (e) => {
    const i = e.target?.dataset?.phrase;
    if (i === undefined) return;
    if (ws && ws.readyState === 1) ws.send(JSON.stringify({ t: 'say', i: Number(i) }));
    $('panel').classList.add('hidden');
  };
}

// ---------------------------------------------------------------------------
// character customization
// ---------------------------------------------------------------------------
let draftAvatar = null;

function swatchRow(key, label, arr) {
  const current = Number(draftAvatar?.[key] ?? 0);
  const chips = arr
    .map(
      (c, i) =>
        `<button class="swatch ${current === i ? 'on' : ''}" data-av="${key}" data-i="${i}" style="background:${c}" aria-label="${label} ${i + 1}"></button>`,
    )
    .join('');
  return `<div class="row"><div class="grow"><b>${label}</b></div><div class="swatches">${chips}</div></div>`;
}

function openStyle() {
  if (!state.profile) return;
  const a = state.profile.avatar || {};
  draftAvatar = { skin: Number(a.skin) || 0, hair: Number(a.hair) || 0, outfit: Number(a.outfit) || 0 };
  const html = [
    swatchRow('skin', 'لون البشرة', AVATAR.skin),
    swatchRow('hair', 'لون الشعر', AVATAR.hair),
    swatchRow('outfit', 'لون اللبس', AVATAR.outfit),
  ].join('');
  openPanel(
    'تخصيص الشخصية',
    `${html}<button id="av-save" class="primary" style="width:100%;margin-top:14px">حفظ المظهر</button>`,
  );

  $('panel-body').onclick = async (e) => {
    const chip = e.target.closest?.('[data-av]');
    if (chip) {
      const key = chip.dataset.av;
      draftAvatar[key] = Number(chip.dataset.i) || 0;
      const parent = chip.parentElement;
      [...parent.children].forEach((b) => b.classList.toggle('on', b === chip));
      return;
    }
    if (e.target.id === 'av-save') {
      const r = await api('/avatar', {
        method: 'POST',
        body: JSON.stringify(draftAvatar),
      });
      if (r.ok) {
        state.profile = r.profile;
        applySelfAvatar();
        toast('تم حفظ المظهر ✨');
        $('panel').classList.add('hidden');
      } else {
        toast('مش قادر أحفظ المظهر');
      }
    }
  };
}

function applySelfAvatar() {
  if (!player || !scene || !state.profile) return;
  const pos = player.position.clone();
  const ry = player.rotation.y;
  scene.remove(player);
  player = createCharacter(avatarColors(state.profile));
  player.position.copy(pos);
  player.rotation.y = ry;
  scene.add(player);
}


function colorFor(id) {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) & 0x7fffffff;
  return AVATAR.outfit[h % AVATAR.outfit.length];
}

function upsertRemote(p, snap) {
  if (p.id === state.profile?.id) return;
  let r = state.others.get(p.id);
  if (!r) {
    const colors = p.avatar ? avatarColors({ avatar: p.avatar }) : { outfit: colorFor(p.id) };
    const group = createCharacter(colors);
    group.position.set(p.x ?? 0, 0, p.z ?? 0);
    scene.add(group);
    const label = document.createElement('div');
    label.className = 'pname';
    label.textContent = p.name || 'لاعب';
    $('players').appendChild(label);
    r = { group, label, target: { x: p.x ?? 0, z: p.z ?? 0, ry: p.ry ?? 0 }, name: p.name };
    state.others.set(p.id, r);
  } else if (p.name) {
    r.name = p.name;
    r.label.textContent = p.name;
  }
  if (snap) {
    r.group.position.set(p.x ?? 0, 0, p.z ?? 0);
    r.target.x = p.x ?? 0;
    r.target.z = p.z ?? 0;
  }
}

async function refreshMe() {
  const res = await api('/me');
  if (res.ok) {
    state.profile = res.profile;
    updateHud();
  }
}

// ---------------------------------------------------------------------------
// session: 30 minutes, enforced by the Durable Object (authoritative). The
// client only renders the countdown and warns; banking happens on the server.
// ---------------------------------------------------------------------------
function updateSession() {
  const el = $('hud-session');
  if (!state.sessionEndsAt) {
    if (el) el.textContent = '—';
    return;
  }
  const left = Math.max(0, state.sessionEndsAt - Date.now());
  const mm = Math.floor(left / 60000);
  const ss = Math.floor((left % 60000) / 1000);
  if (el) el.textContent = `${mm}:${String(ss).padStart(2, '0')}`;

  if (!state.sessionWarned && left > 0 && left < 90_000) {
    state.sessionWarned = true;
    toast('فاضل دقيقة ونص وتخلص الجلسة — هيتحوّل جيبك تلقائي', 5000);
  }
  if (left <= 0) {
    state.sessionEndsAt = 0;
    if (el) el.textContent = '0:00';
  }
}

// ---------------------------------------------------------------------------
// loop
// ---------------------------------------------------------------------------
const clock = new THREE.Clock();
const perf = { frames: 0, last: performance.now(), ratio: pixelRatio };

function tick() {
  requestAnimationFrame(tick);

  const dt = Math.min(clock.getDelta(), 0.05);
  const t = clock.elapsedTime;

  const input = inputVector();
  const speed = 6.2 * (state.speedMul || 1);
  let moving = 0;

  if (player && !state.dead) {
    const camDir = new THREE.Vector3();
    camera.getWorldDirection(camDir);
    const forward = new THREE.Vector3(camDir.x, 0, camDir.z).normalize();
    const right = new THREE.Vector3().crossVectors(forward, new THREE.Vector3(0, 1, 0)).multiplyScalar(-1);

    const dir = new THREE.Vector3()
      .addScaledVector(forward, -input.z)
      .addScaledVector(right, input.x);

    if (dir.lengthSq() > 0.0004) {
      dir.normalize();
      player.position.addScaledVector(dir, speed * dt);
      const targetYaw = Math.atan2(dir.x, dir.z);
      let diff = targetYaw - yaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      yaw += diff * Math.min(1, dt * 12);
      moving = input.len;
    }

    player.rotation.y = yaw;

    const r = Math.hypot(player.position.x, player.position.z);
    if (r > 31) {
      player.position.x = (player.position.x / r) * 31;
      player.position.z = (player.position.z / r) * 31;
    }

    animateCharacter(player, t, moving);

    // camera follow
    const camDist = 9.5;
    const cx = player.position.x + Math.sin(camYaw) * Math.cos(camPitch) * camDist;
    const cz = player.position.z + Math.cos(camYaw) * Math.cos(camPitch) * camDist;
    const cy = player.position.y + 3.2 + Math.sin(camPitch) * camDist;
    camera.position.lerp(new THREE.Vector3(cx, cy, cz), Math.min(1, dt * 8));
    camera.lookAt(player.position.x, player.position.y + 1.15, player.position.z);

    // zone
    const zone = zoneAt(player.position.x, player.position.z) || ZONES.safe;
    if (zone.id !== state.zone.id) {
      state.zone = zone;
      $('hud-zone').textContent = zone.name;
      $('hud-zone').style.color = `#${zone.color.toString(16).padStart(6, '0')}`;
      onZoneChange(zone);
    }

    $('btn-attack').classList.toggle('hidden', zone.id !== 'hardcore');

    // chest proximity
    let best = null;
    let bestD = 3.2;
    for (const chest of chests) {
      chest.userData.glow.material.opacity = 0.35 + Math.sin(t * 2.4) * 0.18;
      const d = dist2(player.position.x, player.position.z, chest.position.x, chest.position.z);
      if (d < bestD) {
        bestD = d;
        best = chest;
      }
    }
    state.nearChest = best;
    $('btn-action').style.opacity = best ? '1' : '0.4';

    // network send
    const now = performance.now();
    if (moving > 0.05 && now - state.lastSent > 200) {
      state.lastSent = now;
      if (ws && ws.readyState === 1) {
        ws.send(
          JSON.stringify({
            t: 'mv',
            x: +player.position.x.toFixed(2),
            z: +player.position.z.toFixed(2),
            ry: +yaw.toFixed(2),
          }),
        );
      }
    }

    // remote interpolation
    for (const r of state.others.values()) {
      r.group.position.x += (r.target.x - r.group.position.x) * Math.min(1, dt * 9);
      r.group.position.z += (r.target.z - r.group.position.z) * Math.min(1, dt * 9);
      r.group.rotation.y = r.target.ry ?? 0;
      animateCharacter(r.group, t, 0.6);
    }
  }

  updateLabels();
  updateQuizTimer(dt);
  updateSession();

  // Dynamic resolution: keep ~30fps on weak hardware without hurting capable
  // devices. Between 0.7x and 1.5x of the CSS pixels.
  perf.frames += 1;
  const nowMs = performance.now();
  if (nowMs - perf.last >= 2000) {
    const fps = (perf.frames * 1000) / (nowMs - perf.last);
    perf.frames = 0;
    perf.last = nowMs;
    let ratio = perf.ratio;
    if (fps < 40) ratio = Math.max(0.7, ratio - 0.15);
    else if (fps > 55) ratio = Math.min(1.5, ratio + 0.1);
    if (Math.abs(ratio - perf.ratio) >= 0.05) {
      perf.ratio = ratio;
      renderer.setPixelRatio(ratio);
      const { w, h } = viewSize();
      renderer.setSize(w, h, false);
    }
  }

  renderer.render(scene, camera);
}

function updateLabels() {
  if (!player) return;
  const { w, h } = viewSize();
  const v = new THREE.Vector3();

  for (const [id, r] of state.others) {
    v.set(r.group.position.x, 2.35, r.group.position.z).project(camera);
    const x = (v.x * 0.5 + 0.5) * w;
    const y = (-v.y * 0.5 + 0.5) * h;
    const visible = v.z < 1 && x > -80 && x < w + 80 && y > -40 && y < h + 40;
    r.label.style.display = visible ? 'block' : 'none';
    r.label.style.left = `${x}px`;
    r.label.style.top = `${y}px`;
  }
}

// ---------------------------------------------------------------------------
// interaction
// ---------------------------------------------------------------------------
function onZoneChange(zone) {
  if (zone.id === 'safe' && (state.profile?.coins || 0) > 0) {
    toast('ارجع للساحة الآمنة — حوّل كوينزك للبنك؟', 2600);
  }
  if (zone.id === 'hardcore') {
    toast('⚠️ ساحة النخبة — كل كوينزك في الخطر', 3000);
  }
}

async function openChest() {
  const chest = state.nearChest;
  if (!chest || !state.profile) return;

  $('quiz').classList.remove('hidden');
  $('quiz-text').textContent = 'بنجهّز سؤال…';
  $('quiz-options').innerHTML = '';
  $('quiz-result').classList.add('hidden');
  $('quiz-close').classList.add('hidden');
  $('quiz-lesson').textContent = '';

  const res = await api(`/chest?zone=${chest.userData.zone}`);
  if (!res.ok) {
    closeQuiz();
    toast('مشكلة في جلب السؤال');
    return;
  }
  if (res.empty) {
    closeQuiz();
    toast(
      res.reason === 'no_lessons'
        ? 'مفيش دروس مفعّلة لصفك لسه — قريباً'
        : res.reason === 'cooldown'
          ? 'جاوبت كل الأسئلة المتاحة — استنى شوية'
          : 'مفيش أسئلة متاحة',
      3200,
    );
    return;
  }

  const q = res.question;
  state.quiz = q;
  state.quizTimer = 15;

  $('quiz-lesson').textContent = q.lesson;
  $('quiz-text').textContent = q.text;
  $('quiz-timer').textContent = '15';
  $('quiz-timer').classList.remove('hidden');

  const wrap = $('quiz-options');
  wrap.innerHTML = '';
  q.options.forEach((opt, i) => {
    const b = document.createElement('button');
    b.className = 'option';
    b.textContent = `${'أبجد'[i] || i + 1}. ${opt}`;
    b.onclick = () => submitAnswer(i);
    wrap.appendChild(b);
  });
}

function updateQuizTimer(dt) {
  if (state.quizTimer <= 0 || !state.quiz || $('quiz').classList.contains('hidden')) return;
  state.quizTimer -= dt;
  const el = $('quiz-timer');
  if (el) el.textContent = Math.max(0, Math.ceil(state.quizTimer));
  if (state.quizTimer <= 0) {
    closeQuiz();
    toast('انتهى الوقت ⌛');
  }
}

async function submitAnswer(choice) {
  const q = state.quiz;
  if (!q) return;
  state.quiz = null;

  const buttons = [...$('quiz-options').children];
  buttons.forEach((b) => (b.disabled = true));
  buttons[choice]?.classList.add('wrong');

  const res = await api('/answer', {
    method: 'POST',
    body: JSON.stringify({ questionId: q.id, choice }),
  });

  if (!res.ok) {
    const box = $('quiz-result');
    box.classList.remove('hidden');
    box.innerHTML = `<b style="color:#ffd76a">${
      res.error === 'cooldown' ? 'جاوبت السؤال ده قبل كده' : 'مش قادر أسجل الإجابة'
    }</b>${res.explanation ? `<br/><span class="muted">${res.explanation}</span>` : ''}`;
    afterAnswer();
    return;
  }

  const box = $('quiz-result');
  box.classList.remove('hidden');
  box.innerHTML = res.correct
    ? `<b style="color:#4ade80">إجابة صحيحة ✓</b> +${res.coins} GC${res.bonus ? ` (بونص ${res.bonus})` : ''}<br/><span class="muted">${res.explanation || ''}</span>`
    : `<b style="color:#ff8a95">إجابة غلط</b><br/><span class="muted">${res.explanation || ''}</span>`;
  res.correct ? sfx.correct() : sfx.wrong();

  if (state.profile) {
    state.profile.coins = res.totalCoins;
    state.profile.level = res.level;
    state.profile.streak = res.streak;
    updateHud();
  }
  afterAnswer();
}

function afterAnswer() {
  $('quiz-timer').classList.add('hidden');
  $('quiz-close').classList.remove('hidden');
}

function closeQuiz() {
  state.quiz = null;
  state.quizTimer = 0;
  $('quiz').classList.add('hidden');
  $('quiz-timer').classList.add('hidden');
}

// ---------------------------------------------------------------------------
// panels
// ---------------------------------------------------------------------------
function openPanel(title, html) {
  $('panel-title').textContent = title;
  $('panel-body').innerHTML = html;
  $('panel').classList.remove('hidden');
}

async function openShop() {
  const res = await api('/shop');
  if (!res.ok) return toast('المتجر مش متاح');
  const owned = new Set(res.owned);
  const rows = (res.items || [])
    .map((it) => {
      const isOwned = owned.has(it.id);
      const isWeapon = it.kind === 'weapon';
      const starter = it.id === 'w_saber';
      const action = starter || isOwned ? (isWeapon ? 'equip' : 'owned') : 'buy';
      return `<div class="row">
        <div class="grow"><b>${it.name_ar}</b><span>${kindLabel(it.kind)} · ${it.price} 💎</span></div>
        <button data-buy="${it.id}" data-action="${action}" class="${isOwned ? 'owned' : ''}" ${
          action === 'owned' ? 'disabled' : ''
        }>${
          starter ? 'تركيب' : isOwned ? (isWeapon ? 'تركيب' : 'مملوك') : 'شراء'
        }</button>
      </div>`;
    })
    .join('');
  openPanel(`المتجر · ${res.ap} 💎 · ${res.coins} GC`, rows || '<p class="muted">لا يوجد</p>');

  $('panel-body').onclick = async (e) => {
    const btn = e.target?.closest?.('[data-buy]');
    if (!btn) return;
    const id = btn.dataset.buy;
    const action = btn.dataset.action;

    if (action === 'owned') return;

    if (action === 'equip') {
      const r = await api('/equip', { method: 'POST', body: JSON.stringify({ itemId: id }) });
      if (r.ok) {
        toast('تم التركيب — بنحدّث قوتك');
        if (state.profile) state.profile.weapon = id;
        updateHud();
        openShop();
        reloadStats();
      } else {
        toast(r.error === 'weapon_only' ? 'الأسلحة بس هي اللي بتتركب' : 'مش قادر أركب');
      }
      return;
    }

    const r = await api('/buy', { method: 'POST', body: JSON.stringify({ itemId: id }) });
    if (r.ok) {
      toast('تم الشراء 🎉');
      if (state.profile && Number.isFinite(r.ap)) state.profile.ap = r.ap;
      updateHud();
      openShop();
      // Powers/weapons change live combat stats inside the Durable Object, so
      // reconnect once to load the new numbers.
      reloadStats();
    } else {
      toast(
        r.error === 'not_enough_ap'
          ? 'نقاطك مش كفاية — حوّل كوينز في البنك'
          : r.error === 'already_owned'
            ? 'مملوك بالفعل'
            : 'مش قادر أشتري',
      );
    }
  };
}

function reloadStats() {
  try {
    ws?.close();
  } catch {}
}

function kindLabel(kind) {
  return kind === 'weapon' ? 'سلاح' : kind === 'skin' ? 'مظهر' : 'قوة';
}

async function openBank() {
  if (state.zone.id !== 'safe') {
    toast('البنك في الساحة الآمنة بس');
    return;
  }
  const coins = state.profile?.coins || 0;
  const ap = state.profile?.ap || 0;
  const gain = Math.floor(coins / 4);
  openPanel(
    'البنك',
    `<p class="muted">كل الكوينز اللي في جيبك تتحول لنقاط آمنة. بعد التحويل مش ممكن تتسرق.</p>
     <div class="row"><div class="grow"><b>${coins} كوينز في الجيب</b><span>4 كوينز = 1 نقطة · هتكسب ${gain} نقطة</span></div>
     <button id="do-bank">حوّل الكل</button></div>
     <div class="row"><div class="grow"><b>${ap} نقطة (AP)</b><span>بتشتري بيها من المتجر</span></div></div>`,
  );
  $('do-bank').onclick = () => {
    if (state.zone.id !== 'safe') {
      toast('البنك في الساحة الآمنة بس 🏦', 2400);
      return;
    }
    if (!ws || ws.readyState !== 1) {
      toast('الاتصال مش جاهز — استنى لحظة');
      return;
    }
    ws.send(JSON.stringify({ t: 'bank' }));
  };
}

async function openBoard() {
  const res = await api('/leaderboard');
  if (!res.ok) return toast('لوحة الصدارة مش متاحة');
  const rows = (res.rows || [])
    .map(
      (r, i) => `<div class="row"><div class="rank">${i + 1}</div>
        <div class="grow"><b>${escapeHtml(r.username)}</b><span>مستوى ${r.level} · ${r.kills} قتلة</span></div>
        <b style="color:#ffd76e">${r.total_earned ?? 0} GC</b></div>`,
    )
    .join('');
  openPanel('لوحة الصدارة', rows || '<p class="muted">مفيش لاعبين لسه</p>');
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
}

// ---------------------------------------------------------------------------
// combat
// ---------------------------------------------------------------------------
function attack() {
  if (state.dead) return;
  if (state.zone.id !== 'hardcore') return;
  let best = null;
  let bestD = 4.5;
  for (const [id, r] of state.others) {
    const d = dist2(player.position.x, player.position.z, r.group.position.x, r.group.position.z);
    if (d < bestD) {
      bestD = d;
      best = id;
    }
  }
  if (!best) return toast('مفيش حد قريب');
  if (ws && ws.readyState === 1) {
    ws.send(JSON.stringify({ t: 'atk', target: best }));
  }
}

function flashDamage() {
  const el = document.createElement('div');
  el.style.cssText =
    'position:fixed;inset:0;background:radial-gradient(circle,transparent 40%,rgba(225,29,49,.45));pointer-events:none;z-index:25;transition:opacity .4s';
  document.body.appendChild(el);
  setTimeout(() => (el.style.opacity = '0'), 80);
  setTimeout(() => el.remove(), 600);
}

// ---------------------------------------------------------------------------
// ui helpers
// ---------------------------------------------------------------------------
let toastTimer = null;
function toast(text, ms = 2000) {
  const el = $('toast');
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), ms);
}

// ---------------------------------------------------------------------------
// wiring
// ---------------------------------------------------------------------------
function wireUi() {
  $('enter').addEventListener('click', doLogin);
  $('username').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') doLogin();
  });
  $('pin').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') doLogin();
  });
  $('btn-action').addEventListener('click', openChest);
  $('btn-attack').addEventListener('click', attack);
  $('btn-style').addEventListener('click', openStyle);
  $('btn-shop').addEventListener('click', openShop);
  $('btn-bank').addEventListener('click', openBank);
  $('btn-board').addEventListener('click', openBoard);
  $('btn-chat').addEventListener('click', openChat);
  $('btn-mute').addEventListener('click', () => {
    muted = !muted;
    localStorage.setItem('drgame_mute', muted ? '1' : '0');
    updateMuteBtn();
    if (!muted) beep(660, 0.08);
    toast(muted ? 'الصوت اتقفل 🔇' : 'الصوت اتفتح 🔊', 1600);
  });
  updateMuteBtn();
  $('quiz-close').addEventListener('click', closeQuiz);
  $('panel-close').addEventListener('click', () => $('panel').classList.add('hidden'));
  $('panel').addEventListener('click', (e) => {
    if (e.target.id === 'panel') $('panel').classList.add('hidden');
  });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'e' || e.key === 'E') openChest();
    if (e.key === 'f' || e.key === 'F') attack();
  });
}

// ---------------------------------------------------------------------------
// start
// ---------------------------------------------------------------------------
async function start() {
  initScene();
  wireUi();
  tick();

  // synthetic boot progress (no external assets yet)
  const bar = $('boot-bar');
  const text = $('boot-text');
  const steps = ['بنبني الجزيرة…', 'بنزرع الغابة…', 'بنجهّز الصناديق…', 'جاهز!'];
  for (let i = 0; i < steps.length; i++) {
    text.textContent = steps[i];
    bar.style.width = `${20 + i * 25}%`;
    await new Promise((r) => setTimeout(r, 220));
  }
  bar.style.width = '100%';

  const restored = await tryAutoLogin();
  if (!restored) showLogin();
}

start();
