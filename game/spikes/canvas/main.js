/* Spike — Canvas 2.5D
 * نفس مشهد الـSpike الموحّد (scene.json) مع عرض 3/4، Y-Sorting، ظلال، بوابة بجسيمات.
 * قياسات FPS/الإطارات متاحة في window.__spikeMetrics
 */

const canvas = document.getElementById('scene');
const ctx = canvas.getContext('2d');

const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const TAU = Math.PI * 2;

const state = {
  scene: null,
  atlas: null,
  atlasMeta: null,
  hero: { x: 0, y: 0, vx: 0, vy: 0, dir: 0, moving: false },
  camera: { x: 0, y: 0 },
  coins: 0,
  time: 0,
  quizOpen: false,
  nearBox: false,
  nearPortal: false,
  showDebug: false,
  view: { w: 0, h: 0, dpr: 1 },
  touch: null,
  lastOpenAt: -10,
  particles: [],
  frames: [],
  startedAt: performance.now(),
};

const QUESTIONS = [
  { q: 'ما ناتج 7 % 3 في JavaScript؟', options: ['1', '2', '3'], correct: 0 },
  { q: 'أي كلمة تُستخدم لتعريف ثابت في JavaScript؟', options: ['let', 'const', 'var'], correct: 1 },
  { q: 'ما ناتج 2 ** 3؟', options: ['6', '8', '9'], correct: 1 },
  { q: 'ما طول المصفوفة [1, 2, 3]؟', options: ['2', '3', '4'], correct: 1 },
];

/* ---------- تحميل المشهد والأطلس ---------- */

async function loadJson(url) {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return res.json();
}

async function boot() {
  try {
    state.scene = await loadJson('../scene.json');
  } catch (err) {
    console.warn('scene.json غير متاح، استخدام افتراضي', err);
    state.scene = {
      world: { w: 1920, h: 1280, tile: 64 },
      palette: { grassA: '#173c2c', grassB: '#1b4633', stone: '#2c3a44', portal: '#34d399', accent: '#a7f3d0' },
      start: { x: 960, y: 900 },
      props: [],
      portal: { x: 960, y: 380, r: 92 },
      quizBox: { x: 760, y: 760, size: 56 },
      camera: { deadzoneX: 140, deadzoneY: 100, lerp: 0.12 },
      hero: { frameW: 256, frameH: 256, dirs: 8, poses: ['idle', 'walk'], scale: 0.62 },
    };
  }

  try {
    state.atlas = await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('atlas 404'));
      img.src = '../assets/hero-atlas.png';
    });
    state.atlasMeta = await loadJson('../assets/hero-atlas.json');
  } catch (err) {
    console.warn('أطلس البطل غير متاح بعد — رسم مؤقت', err);
    state.atlas = null;
  }

  const s = state.scene;
  state.hero.x = s.start.x;
  state.hero.y = s.start.y;
  state.camera.x = state.hero.x;
  state.camera.y = state.hero.y;

  resize();
  window.addEventListener('resize', resize);
  bindInput();
  requestAnimationFrame(frame);
}

/* ---------- إدخال ---------- */

const keys = new Set();
const DIR_KEYS = {
  ArrowUp: 'up', KeyW: 'up',
  ArrowDown: 'down', KeyS: 'down',
  ArrowLeft: 'left', KeyA: 'left',
  ArrowRight: 'right', KeyD: 'right',
};

function bindInput() {
  window.addEventListener('keydown', (e) => {
    if (e.code === 'F3') {
      e.preventDefault();
      state.showDebug = !state.showDebug;
      return;
    }
    if (DIR_KEYS[e.code]) {
      keys.add(DIR_KEYS[e.code]);
      e.preventDefault();
    }
    if (e.code === 'KeyE') interact();
    if (e.code === 'Escape') closeQuiz();
  });
  window.addEventListener('keyup', (e) => {
    if (DIR_KEYS[e.code]) keys.delete(DIR_KEYS[e.code]);
  });

  canvas.addEventListener('pointerdown', (e) => {
    if (state.quizOpen) return;
    state.touch = { id: e.pointerId, ox: e.clientX, oy: e.clientY, x: e.clientX, y: e.clientY };
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!state.touch || state.touch.id !== e.pointerId) return;
    state.touch.x = e.clientX;
    state.touch.y = e.clientY;
  });
  const endTouch = (e) => {
    if (state.touch && state.touch.id === e.pointerId) state.touch = null;
  };
  canvas.addEventListener('pointerup', endTouch);
  canvas.addEventListener('pointercancel', endTouch);

  $('btn-help').addEventListener('click', () => $('help').classList.remove('hidden'));
  $('help-close').addEventListener('click', () => $('help').classList.add('hidden'));
  $('quiz').addEventListener('click', (e) => {
    if (e.target === $('quiz')) closeQuiz();
  });
}

function inputVector() {
  let dx = 0;
  let dy = 0;
  if (keys.has('left')) dx -= 1;
  if (keys.has('right')) dx += 1;
  if (keys.has('up')) dy -= 1;
  if (keys.has('down')) dy += 1;

  if (state.touch) {
    const tx = state.touch.x - state.touch.ox;
    const ty = state.touch.y - state.touch.oy;
    const len = Math.hypot(tx, ty);
    if (len > 12) {
      const k = Math.min(1, len / 64);
      dx = (tx / len) * k;
      dy = (ty / len) * k;
    }
  }

  const len = Math.hypot(dx, dy);
  if (len > 1) {
    dx /= len;
    dy /= len;
  }
  return { dx, dy, len: Math.min(1, len) };
}

/* ---------- المؤقت والإطار ---------- */

function resize() {
  const forced = Number(new URLSearchParams(location.search).get('dpr')) || 0;
  const dpr = forced || Math.min(2, window.devicePixelRatio || 1);
  state.view.w = window.innerWidth;
  state.view.h = window.innerHeight;
  state.view.dpr = dpr;
  canvas.width = Math.round(state.view.w * dpr);
  canvas.height = Math.round(state.view.h * dpr);
}

let last = performance.now();

function frame(now) {
  const dt = Math.min(80, now - last);
  last = now;
  state.time += dt / 1000;

  update(dt / 1000);
  render();
  record(dt);

  requestAnimationFrame(frame);
}

function update(dt) {
  const { dx, dy, len } = inputVector();
  const speed = 260;
  const h = state.hero;
  h.vx = dx * speed;
  h.vy = dy * speed;
  h.x = clamp(h.x + h.vx * dt, 30, state.scene.world.w - 30);
  h.y = clamp(h.y + h.vy * dt, 30, state.scene.world.h - 30);
  h.moving = len > 0.08;

  if (h.moving) {
    // dir 0 = أسفل الشاشة، +1 كل 45° باتجاه عقارب الساعة
    const a = Math.atan2(h.vx, h.vy);
    h.dir = ((Math.round(a / (Math.PI / 4)) % 8) + 8) % 8;
  }

  // كاميرا بـdeadzone
  const cam = state.camera;
  const c = state.scene.camera;
  const halfW = state.view.w / 2;
  const halfH = state.view.h / 2;
  const targetX = clamp(h.x, halfW, state.scene.world.w - halfW);
  const targetY = clamp(h.y, halfH, state.scene.world.h - halfH);
  if (Math.abs(targetX - cam.x) > c.deadzoneX) cam.x = lerp(cam.x, targetX, c.lerp);
  if (Math.abs(targetY - cam.y) > c.deadzoneY) cam.y = lerp(cam.y, targetY, c.lerp);
  cam.x = clamp(cam.x, Math.min(halfW, state.scene.world.w / 2), Math.max(state.scene.world.w - halfW, state.scene.world.w / 2));
  cam.y = clamp(cam.y, Math.min(halfH, state.scene.world.h / 2), Math.max(state.scene.world.h - halfH, state.scene.world.h / 2));

  // القرب من الصندوق والبوابة
  const box = state.scene.quizBox;
  state.nearBox = Math.hypot(h.x - box.x, h.y - box.y) < 90;
  const portal = state.scene.portal;
  state.nearPortal = Math.hypot(h.x - portal.x, h.y - portal.y) < portal.r + 60;

  // فتح السؤال تلقائيًا عند القرب (مع تهدئة)
  if (state.nearBox && !state.quizOpen && state.time - state.lastOpenAt > 2.5) openQuiz();

  // جسيمات البوابة
  const pcount = 26;
  while (state.particles.length < pcount) {
    const a = Math.random() * TAU;
    state.particles.push({ a, r: portal.r * (0.4 + Math.random() * 0.7), s: 0.3 + Math.random() * 0.7, life: Math.random() });
  }
  for (const p of state.particles) {
    p.a += (0.5 + p.s * 0.5) * dt;
    p.life += dt * 0.5;
    if (p.life > 1) p.life -= 1;
  }

  // تحديث HUD
  $('coins').textContent = String(state.coins);
}

/* ---------- رسم ---------- */

function render() {
  const { w, h, dpr } = state.view;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  const cam = state.camera;
  const ox = Math.round(w / 2 - cam.x);
  const oy = Math.round(h / 2 - cam.y);

  ctx.save();
  ctx.translate(ox, oy);

  drawGround(cam.x - w / 2, cam.y - h / 2, w, h);
  drawPortalBase();

  const drawables = [];
  for (const prop of state.scene.props) {
    drawables.push({ y: prop.y, draw: () => drawProp(prop) });
  }
  drawables.push({ y: state.scene.quizBox.y, draw: drawQuizBox });
  drawables.push({ y: state.hero.y, draw: drawHero });
  drawables.sort((a, b) => a.y - b.y);
  for (const d of drawables) d.draw();

  drawPortalParticles();
  drawVignette(cam.x - w / 2, cam.y - h / 2, w, h);

  ctx.restore();

  drawTouchStick();
  drawDebug();
  drawHint();
}

function hash2(x, y) {
  let n = x * 374761393 + y * 668265263;
  n = (n ^ (n >> 13)) * 1274126177;
  return ((n ^ (n >> 16)) >>> 0) / 4294967295;
}

function drawGround(viewX, viewY, vw, vh) {
  const g = groundLayer();
  const x = Math.max(0, viewX);
  const y = Math.max(0, viewY);
  const w = Math.min(vw, state.scene.world.w - x);
  const h = Math.min(vh, state.scene.world.h - y);
  if (w > 0 && h > 0 && g) ctx.drawImage(g, x, y, w, h, x, y, w, h);
}

let groundCache = null;

function groundLayer() {
  if (groundCache) return groundCache;
  const { w: W, h: H, tile } = state.scene.world;
  const off = document.createElement('canvas');
  off.width = W;
  off.height = H;
  const c = off.getContext('2d');
  const pal = state.scene.palette;

  for (let gy = 0; gy < Math.ceil(H / tile); gy++) {
    for (let gx = 0; gx < Math.ceil(W / tile); gx++) {
      const n = hash2(gx, gy);
      const px = gx * tile;
      const py = gy * tile;
      const pathDx = Math.abs(px + tile / 2 - state.scene.portal.x);
      const path = pathDx < 120;
      let color;
      if (path) color = n > 0.5 ? '#245c42' : '#225639';
      else color = n > 0.55 ? pal.grassA : pal.grassB;
      c.fillStyle = color;
      c.fillRect(px, py, tile + 1, tile + 1);
      c.strokeStyle = 'rgba(0,0,0,0.10)';
      c.lineWidth = 1;
      c.strokeRect(px + 0.5, py + 0.5, tile - 1, tile - 1);
      if (n > 0.93) {
        const rg = c.createRadialGradient(px + tile / 2, py + tile / 2, 2, px + tile / 2, py + tile / 2, tile * 0.6);
        rg.addColorStop(0, 'rgba(120,255,200,0.10)');
        rg.addColorStop(1, 'rgba(120,255,200,0)');
        c.fillStyle = rg;
        c.fillRect(px, py, tile, tile);
      }
    }
  }

  c.strokeStyle = 'rgba(52,211,153,0.35)';
  c.lineWidth = 6;
  c.strokeRect(3, 3, W - 6, H - 6);
  groundCache = off;
  return off;
}

let shadowSprite = null;

function shadow(x, y, rx, ry, alpha = 0.32) {
  if (!shadowSprite) {
    const s = document.createElement('canvas');
    s.width = 128;
    s.height = 64;
    const c = s.getContext('2d');
    c.translate(64, 32);
    c.scale(1, 0.5);
    const g = c.createRadialGradient(0, 0, 0, 0, 0, 64);
    g.addColorStop(0, 'rgba(0,0,0,0.9)');
    g.addColorStop(0.6, 'rgba(0,0,0,0.45)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = g;
    c.beginPath();
    c.arc(0, 0, 64, 0, TAU);
    c.fill();
    shadowSprite = s;
  }
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.drawImage(shadowSprite, x - rx, y - ry, rx * 2, ry * 2);
  ctx.restore();
}

function drawProp(p) {
  const t = state.time;
  shadow(p.x, p.y - 2, p.h * 0.34, p.h * 0.13, 0.36);
  if (p.kind === 'tree') {
    ctx.fillStyle = '#5b3d24';
    ctx.fillRect(p.x - 7, p.y - p.h * 0.55, 14, p.h * 0.55);
    ctx.strokeStyle = 'rgba(0,0,0,0.18)';
    ctx.lineWidth = 2;
    ctx.strokeRect(p.x - 7, p.y - p.h * 0.55, 14, p.h * 0.55);
    const blobs = [
      [p.x - 18, p.y - p.h * 0.72, p.h * 0.30],
      [p.x + 20, p.y - p.h * 0.70, p.h * 0.27],
      [p.x, p.y - p.h * 0.92, p.h * 0.32],
    ];
    for (const [bx, by, br] of blobs) {
      const g = ctx.createRadialGradient(bx - br * 0.3, by - br * 0.4, br * 0.15, bx, by, br);
      g.addColorStop(0, '#2e7a52');
      g.addColorStop(0.7, '#1f5a3b');
      g.addColorStop(1, '#17452d');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(bx, by + Math.sin(t * 1.1 + bx) * 1.6, br, 0, TAU);
      ctx.fill();
    }
  } else if (p.kind === 'rock') {
    ctx.fillStyle = '#3c4a54';
    ctx.beginPath();
    ctx.moveTo(p.x - p.h * 0.55, p.y);
    ctx.lineTo(p.x - p.h * 0.38, p.y - p.h * 0.62);
    ctx.lineTo(p.x - p.h * 0.05, p.y - p.h * 0.82);
    ctx.lineTo(p.x + p.h * 0.34, p.y - p.h * 0.55);
    ctx.lineTo(p.x + p.h * 0.52, p.y);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(15,23,42,0.5)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = 'rgba(180,220,210,0.12)';
    ctx.beginPath();
    ctx.moveTo(p.x - p.h * 0.3, p.y - p.h * 0.55);
    ctx.lineTo(p.x - p.h * 0.05, p.y - p.h * 0.78);
    ctx.lineTo(p.x + p.h * 0.12, p.y - p.h * 0.5);
    ctx.closePath();
    ctx.fill();
  } else if (p.kind === 'pillar') {
    ctx.fillStyle = '#33424c';
    ctx.fillRect(p.x - 20, p.y - p.h, 40, p.h);
    ctx.fillStyle = '#41525e';
    ctx.fillRect(p.x - 26, p.y - p.h - 14, 52, 16);
    ctx.fillRect(p.x - 26, p.y - 12, 52, 14);
    ctx.strokeStyle = 'rgba(0,0,0,0.25)';
    ctx.lineWidth = 2;
    ctx.strokeRect(p.x - 20, p.y - p.h, 40, p.h);
    ctx.fillStyle = 'rgba(52,211,153,0.5)';
    ctx.fillRect(p.x - 4, p.y - p.h * 0.6, 8, 8);
  }
}

let portalGlowSprite = null;

function portalGlow() {
  if (portalGlowSprite) return portalGlowSprite;
  const s = document.createElement('canvas');
  s.width = 256;
  s.height = 128;
  const c = s.getContext('2d');
  c.translate(128, 64);
  c.scale(1, 0.5);
  const g = c.createRadialGradient(0, 0, 4, 0, 0, 128);
  g.addColorStop(0, 'rgba(52,211,153,0.30)');
  g.addColorStop(0.55, 'rgba(52,211,153,0.12)');
  g.addColorStop(1, 'rgba(52,211,153,0)');
  c.fillStyle = g;
  c.beginPath();
  c.arc(0, 0, 128, 0, TAU);
  c.fill();
  portalGlowSprite = s;
  return s;
}

function drawPortalBase() {
  const { x, y, r } = state.scene.portal;
  const t = state.time;
  const pulse = 1 + Math.sin(t * 2.2) * 0.04;
  ctx.save();
  ctx.translate(x, y);
  // أرضية متوهجة (sprite مخبأ)
  ctx.drawImage(portalGlow(), -r * 1.3, -r * 0.35 - r * 0.55, r * 2.6, r * 1.1);

  // حلقة
  ctx.lineWidth = 7;
  ctx.strokeStyle = 'rgba(52,211,153,0.85)';
  ctx.beginPath();
  ctx.ellipse(0, -r * 0.55, r * 0.62 * pulse, r * 0.95 * pulse, 0, 0, TAU);
  ctx.stroke();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = 'rgba(167,243,208,0.8)';
  ctx.beginPath();
  ctx.ellipse(0, -r * 0.55, r * 0.48 * pulse, r * 0.8 * pulse, 0, 0, TAU);
  ctx.stroke();
  ctx.restore();
}

function drawPortalParticles() {
  const { x, y, r } = state.scene.portal;
  for (const p of state.particles) {
    const px = x + Math.cos(p.a) * r * 0.62 * p.r / (r * 0.7);
    const py = y - r * 0.55 + Math.sin(p.a) * r * 0.9 * p.r / (r * 0.7);
    const a = Math.sin(p.life * Math.PI) * 0.85;
    ctx.fillStyle = `rgba(167,243,208,${a.toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(px, py, 1.6 + p.s * 1.8, 0, TAU);
    ctx.fill();
  }
}

function drawQuizBox() {
  const b = state.scene.quizBox;
  const t = state.time;
  const bob = Math.sin(t * 2.4) * 3;
  shadow(b.x, b.y - 2, b.size * 0.7, b.size * 0.26, 0.4);
  ctx.save();
  ctx.translate(b.x, b.y - b.size * 0.62 + bob);
  ctx.rotate(Math.sin(t * 1.1) * 0.04);
  const g = ctx.createLinearGradient(-b.size / 2, -b.size / 2, b.size / 2, b.size / 2);
  g.addColorStop(0, '#fbbf24');
  g.addColorStop(0.55, '#b45309');
  g.addColorStop(1, '#78350f');
  ctx.fillStyle = g;
  ctx.strokeStyle = 'rgba(255,240,200,0.8)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(-b.size / 2, -b.size / 2, b.size, b.size, 10);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,0.35)';
  ctx.fillRect(-b.size / 2 + 7, -b.size / 2 + 7, b.size - 14, 5);
  // قفل صغير
  ctx.fillStyle = '#3b2a10';
  ctx.beginPath();
  ctx.arc(0, 3, 6, 0, TAU);
  ctx.fill();
  ctx.restore();

  if (state.nearBox) {
    ctx.save();
    ctx.translate(b.x, b.y - b.size * 1.6 + bob);
    ctx.font = '700 13px Cairo, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(5,15,18,0.75)';
    ctx.beginPath();
    ctx.roundRect(-44, -18, 88, 26, 9);
    ctx.fill();
    ctx.fillStyle = '#fde68a';
    ctx.fillText('اسأل سؤالًا', 0, 0);
    ctx.restore();
  }
}

function drawHero() {
  const h = state.hero;
  const s = state.scene.hero;
  const pose = h.moving ? 'walk' : 'idle';
  const bob = h.moving ? Math.sin(state.time * 12) * 2 : Math.sin(state.time * 2.2) * 1.2;

  shadow(h.x, h.y - 1, 24, 9, 0.42);

  if (state.atlas && state.atlasMeta) {
    const f = state.atlasMeta.frames[`${pose}_${h.dir}`];
    if (f) {
      const sw = f.w * s.scale;
      const sh = f.h * s.scale;
      ctx.drawImage(state.atlas, f.x, f.y, f.w, f.h, h.x - sw / 2, h.y - sh - bob, sw, sh);
      return;
    }
  }

  // بديل متجهي حتى يُبنى الأطلس
  ctx.save();
  ctx.translate(h.x, h.y - bob);
  ctx.fillStyle = 'rgba(0,0,0,0.18)';
  ctx.beginPath();
  ctx.ellipse(0, 0, 22, 8, 0, 0, TAU);
  ctx.fill();
  ctx.fillStyle = '#1f2937';
  ctx.fillRect(-14, -38, 10, 38);
  ctx.fillRect(4, -38, 10, 38);
  const g = ctx.createLinearGradient(0, -110, 0, -30);
  g.addColorStop(0, '#34d399');
  g.addColorStop(1, '#0f766e');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.roundRect(-22, -104, 44, 68, 12);
  ctx.fill();
  ctx.fillStyle = '#f2cba6';
  ctx.beginPath();
  ctx.arc(0, -120, 18, 0, TAU);
  ctx.fill();
  ctx.fillStyle = '#22d3ee';
  ctx.fillRect(-15, -126, 30, 9);
  ctx.restore();
}

let vignetteCache = null;

function drawVignette(viewX, viewY, vw, vh) {
  if (!vignetteCache || vignetteCache.w !== vw || vignetteCache.h !== vh) {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.ceil(vw));
    c.height = Math.max(1, Math.ceil(vh));
    const cc = c.getContext('2d');
    const g = cc.createRadialGradient(vw / 2, vh / 2, Math.min(vw, vh) * 0.35, vw / 2, vh / 2, Math.max(vw, vh) * 0.72);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, 'rgba(0,0,0,0.34)');
    cc.fillStyle = g;
    cc.fillRect(0, 0, vw, vh);
    vignetteCache = { w: vw, h: vh, canvas: c };
  }
  ctx.drawImage(vignetteCache.canvas, viewX, viewY);
}

function drawTouchStick() {
  if (!state.touch) return;
  const { ox, oy, x, y } = state.touch;
  const dx = x - ox;
  const dy = y - oy;
  const len = Math.hypot(dx, dy);
  const k = Math.min(1, len / 64);
  const nx = len ? (dx / len) * 64 * k : 0;
  const ny = len ? (dy / len) * 64 * k : 0;
  ctx.save();
  ctx.strokeStyle = 'rgba(52,211,153,0.4)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(ox, oy, 46, 0, TAU);
  ctx.stroke();
  ctx.fillStyle = 'rgba(52,211,153,0.35)';
  ctx.beginPath();
  ctx.arc(ox + nx, oy + ny, 20, 0, TAU);
  ctx.fill();
  ctx.restore();
}

function drawHint() {
  const hint = $('hint');
  const near = state.nearBox ? 'اقتربت من الصندوق — أجب لتكسب كوينز' : state.nearPortal ? 'البوابة تهتز: اجمع الرونيات الثلاث لفتحها' : 'WASD / الأسهم للحركة · اقترب من الصندوق الذهبي لفتح سؤال';
  if (hint.textContent !== near) hint.textContent = near;
}

function drawDebug() {
  if (!state.showDebug) return;
  const m = metricsNow();
  const h = state.hero;
  ctx.save();
  ctx.font = '12px Consolas, monospace';
  const lines = [
    `fps ${m.fps.toFixed(1)}  p99 ${m.p99.toFixed(1)}ms`,
    `frames ${m.frames}  avg ${m.avg.toFixed(2)}ms`,
    `hero ${h.x.toFixed(0)},${h.y.toFixed(0)} dir ${h.dir}`,
    `cam ${state.camera.x.toFixed(0)},${state.camera.y.toFixed(0)}`,
    `props ${state.scene.props.length}  entities ${state.scene.props.length + 2}`,
  ];
  const w = 210;
  const hh = lines.length * 16 + 14;
  ctx.fillStyle = 'rgba(3,10,12,0.78)';
  ctx.strokeStyle = 'rgba(52,211,153,0.3)';
  ctx.beginPath();
  ctx.roundRect(12, 12, w, hh, 10);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#8ff0cd';
  lines.forEach((l, i) => ctx.fillText(l, 22, 32 + i * 16));
  ctx.restore();
}

/* ---------- الأسئلة ---------- */

function openQuiz() {
  if (state.quizOpen) return;
  const q = QUESTIONS[Math.floor(Math.random() * QUESTIONS.length)];
  state.quizOpen = true;
  state.lastOpenAt = state.time;
  $('quiz-text').textContent = q.q;
  $('quiz-feedback').textContent = '';
  const box = $('quiz-options');
  box.innerHTML = '';
  q.options.forEach((opt, i) => {
    const b = document.createElement('button');
    b.textContent = opt;
    b.addEventListener('click', () => answerQuiz(b, i === q.correct, q));
    box.appendChild(b);
  });
  $('quiz').classList.remove('hidden');
}

function answerQuiz(btn, correct, q) {
  const buttons = [...$('quiz-options').querySelectorAll('button')];
  buttons.forEach((b) => { b.disabled = true; });
  if (correct) {
    btn.classList.add('right');
    state.coins += 10;
    $('quiz-feedback').textContent = 'إجابة صحيحة! +10 كوينز';
    $('coins').textContent = String(state.coins);
    toast('+10 كوينز');
  } else {
    btn.classList.add('wrong');
    const right = buttons[q.correct];
    if (right) right.classList.add('right');
    $('quiz-feedback').textContent = 'ليست صحيحة — الإجابة الصحيحة مظللة.';
  }
  setTimeout(() => closeQuiz(), 900);
}

function closeQuiz() {
  if (!state.quizOpen) return;
  state.quizOpen = false;
  $('quiz').classList.add('hidden');
  // ادفع اللاعب بعيدًا قليلًا كي لا يُعاد الفتح فورًا
  state.hero.y -= 10;
  state.lastOpenAt = state.time;
}

function toast(text) {
  const el = $('toast');
  el.textContent = text;
  el.classList.remove('hidden');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => el.classList.add('hidden'), 1200);
}

function interact() {
  if (state.nearPortal) toast('البوابة تحتاج 3 رونيات — قريبًا');
}

/* ---------- القياسات ---------- */

function record(dt) {
  const arr = state.frames;
  arr.push(dt);
  if (arr.length > 2400) arr.shift();
}

function metricsNow() {
  const arr = state.frames;
  if (!arr.length) return { fps: 0, p99: 0, frames: 0, avg: 0 };
  const sorted = [...arr].sort((a, b) => a - b);
  const sum = arr.reduce((a, b) => a + b, 0);
  const avg = sum / arr.length;
  const p99 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.99))];
  return { fps: 1000 / avg, p99, frames: arr.length, avg };
}

window.__spikeMetrics = () => metricsNow();
window.__spikeReset = () => { state.frames.length = 0; state.startedAt = performance.now(); };
window.__spikeState = () => ({
  hero: { x: state.hero.x, y: state.hero.y, dir: state.hero.dir, moving: state.hero.moving, pose: state.hero.moving ? 'walk' : 'idle' },
  camera: { x: state.camera.x, y: state.camera.y },
  view: { ...state.view },
  atlas: !!state.atlas,
  atlasFrames: state.atlasMeta ? Object.keys(state.atlasMeta.frames).length : 0,
  coins: state.coins,
  particles: state.particles.length,
  quizOpen: state.quizOpen,
});

boot();
