// الرسم: العالم، الشخصيات، البورتريه، الميني‑ماب
import { SKIN_TONES, HAIRS, OUTFITS, HATS, TRAILS, DIFFICULTY, BALANCE, getKit } from './config.js';
import { getPortrait } from './assets.js';
import { clamp, hexA, lerp, roundRect } from './utils.js';

const FONT = 'Cairo, "Segoe UI", Tahoma, sans-serif';

export class Camera {
  constructor() {
    this.x = 1800;
    this.y = 1200;
    this.scale = 1;
    this.shake = 0;
    this.shakeX = 0;
    this.shakeY = 0;
    this.vw = 1280;
    this.vh = 720;
  }
  resize(vw, vh) {
    this.vw = vw;
    this.vh = vh;
    // نعرض حوالي 780 وحدة طولية من العالم
    this.scale = clamp(vh / 780, 0.55, 1.6);
  }
  follow(tx, ty, dt, lookX = 0, lookY = 0) {
    const k = 1 - Math.pow(0.0015, dt);
    this.x = lerp(this.x, tx + lookX, k);
    this.y = lerp(this.y, ty + lookY, k);
    if (this.shake > 0) {
      this.shake = Math.max(0, this.shake - dt * 3);
      const s = this.shake * 10;
      this.shakeX = (Math.random() - 0.5) * s;
      this.shakeY = (Math.random() - 0.5) * s;
    } else {
      this.shakeX = this.shakeY = 0;
    }
  }
  addShake(v) {
    this.shake = Math.min(1, this.shake + v);
  }
  apply(ctx) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.translate(this.vw / 2 + this.shakeX, this.vh / 2 + this.shakeY);
    ctx.scale(this.scale, this.scale);
    ctx.translate(-this.x, -this.y);
  }
  screenToWorld(sx, sy) {
    return {
      x: (sx - this.vw / 2) / this.scale + this.x,
      y: (sy - this.vh / 2) / this.scale + this.y,
    };
  }
  inView(x, y, pad = 120) {
    const hw = this.vw / 2 / this.scale + pad;
    const hh = this.vh / 2 / this.scale + pad;
    return Math.abs(x - this.x) < hw && Math.abs(y - this.y) < hh;
  }
}

const ROADS = [
  { x1: 1120, y1: 800, x2: 1560, y2: 1120, w: 120 },
  { x1: 2480, y1: 800, x2: 2040, y2: 1120, w: 120 },
  { x1: 1800, y1: 1530, x2: 1800, y2: 1640, w: 150 },
  { x1: 1800, y1: 860, x2: 1800, y2: 760, w: 130 },
];

/** الأرضية الثابتة (بدون عناصر/أشخاص): تُرسم أولًا في كل إطار. */
export function drawGround(ctx, cam, world, time, state) {
  const W = world.w;
  const H = world.h;
  ctx.fillStyle = '#050912';
  ctx.fillRect(-4000, -4000, 12000, 12000);

  // أرضية العالم — كحلي هادئ يتوسطه توهج خفيف
  const grd = ctx.createRadialGradient(W / 2, H / 2, 200, W / 2, H / 2, 2400);
  grd.addColorStop(0, '#0d1a2e');
  grd.addColorStop(0.6, '#070d1a');
  grd.addColorStop(1, '#04070f');
  ctx.fillStyle = grd;
  ctx.fillRect(0, 0, W, H);

  drawAtmosphere(ctx, W, H, time);
  drawGrid(ctx, cam, time);

  // طرق
  for (const r of ROADS) {
    ctx.save();
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(14,26,46,0.95)';
    ctx.lineWidth = r.w;
    ctx.beginPath();
    ctx.moveTo(r.x1, r.y1);
    ctx.lineTo(r.x2, r.y2);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(79,209,224,0.11)';
    ctx.lineWidth = 2.5;
    ctx.setLineDash([26, 26]);
    ctx.lineDashOffset = -time * 40;
    ctx.beginPath();
    ctx.moveTo(r.x1, r.y1);
    ctx.lineTo(r.x2, r.y2);
    ctx.stroke();
    ctx.restore();
  }

  // معلم الساحة المركزية (visual landmark)
  ctx.save();
  const cx = 1800, cy = 1200;
  const pulse = 0.5 + 0.5 * Math.sin(time * 0.8);
  ctx.strokeStyle = `rgba(34,211,238,${0.10 + pulse * 0.05})`;
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(cx, cy, 150, 0, Math.PI * 2); ctx.stroke();
  ctx.strokeStyle = `rgba(229,72,77,${0.08 + pulse * 0.04})`;
  ctx.beginPath(); ctx.arc(cx, cy, 210, 0, Math.PI * 2); ctx.stroke();
  ctx.fillStyle = 'rgba(34,211,238,0.04)';
  ctx.beginPath(); ctx.arc(cx, cy, 150, 0, Math.PI * 2); ctx.fill();
  ctx.restore();

  // شظايا كود أرضية
  ctx.save();
  ctx.textAlign = 'center';
  for (const d of world.decor) {
    if (!cam.inView(d.x, d.y, 40)) continue;
    ctx.globalAlpha = d.a * (0.62 + 0.28 * Math.sin(time * d.v + d.x));
    ctx.fillStyle = '#4a7fa8';
    ctx.font = `${d.s}px "Cairo", monospace`;
    ctx.fillText(d.text, d.x, d.y);
  }
  ctx.restore();

  // المناطق
  for (const z of world.zones) {
    if (z.id === 'arena' && state.arena && state.arena.active) continue;
    drawZoneFloor(ctx, z, time);
  }

  // الحلبة
  drawArenaFloor(ctx, world, time, state);
  drawBorder(ctx, W, H, time);
}

// ---------------- عمق 2.5D ----------------

// ارتفاع بصري لكل عنصر (بكسل) — يرفع السطح العلوي ويُرسم جسم أمامي تحته.
const PROP_LIFT = {
  building: 26,
  shelf: 18,
  machine: 16,
  wall: 16,
  bench: 6,
  rock: 10,
  pillar: 28,
};

// العناصر المسطحة أرضيًا (لا تُرفع).
const FLAT_PROPS = new Set(['pad', 'holo', 'gear', 'fountain', 'skull', 'arenaCore', 'gate']);

function propFootprint(p) {
  switch (p.type) {
    case 'building':
    case 'machine':
    case 'bench':
    case 'rock':
      return { cx: p.x, cy: p.y, w: p.w, h: p.h };
    case 'shelf':
    case 'wall':
      return { cx: p.x + p.w / 2, cy: p.y + p.h / 2, w: p.w, h: p.h };
    case 'pillar':
      return { cx: p.x, cy: p.y, w: 44, h: 44 };
    default:
      return null;
  }
}

/** نقطة الترتيب العمقي للعنصر (أسفل قاعدته). */
export function propSortY(p) {
  if (FLAT_PROPS.has(p.type)) return p.y;
  const f = propFootprint(p);
  if (!f) return p.y;
  return f.cy + f.h / 2;
}

/** عناصر أرضية مسطحة (بوابات/هالات/أرضيات): تُرسم قبل الأجسام دائمًا. */
export function isFlatProp(p) {
  return FLAT_PROPS.has(p.type);
}

export function drawFlatProps(ctx, cam, world, time) {
  for (const p of world.props) {
    if (!FLAT_PROPS.has(p.type)) continue;
    if (!cam.inView(p.x, p.y, 140)) continue;
    drawProp(ctx, p, time);
  }
}

/** قطعة سور 2.5D (بلوك حجري/رقمي بارتفاع بسيط) — الإحداثيات أعلى-يسار المستطيل. */
function drawWallBlock(ctx, p) {
  const { x, y, w, h } = p;
  const color = p.color || '#38bdf8';
  const lift = PROP_LIFT.wall;
  ctx.save();
  // ظل أرضي خفيف تحت الحافة السفلية
  ctx.fillStyle = 'rgba(2,6,12,0.38)';
  roundRect(ctx, x + 1, y + h - 8, w + 2, 12, 5);
  ctx.fill();
  // الوجه الأمامي (بين القاعدة والسطح المرفوع)
  const fg = ctx.createLinearGradient(0, y + h - lift - 6, 0, y + h);
  fg.addColorStop(0, hexA(color, 0.3));
  fg.addColorStop(0.45, hexA(color, 0.12));
  fg.addColorStop(1, '#070b15');
  ctx.fillStyle = fg;
  roundRect(ctx, x, y + h - lift - 6, w, lift + 6, 4);
  ctx.fill();
  // السطح العلوي المرفوع
  const tg = ctx.createLinearGradient(0, y - lift, 0, y + h - lift);
  tg.addColorStop(0, '#1b2740');
  tg.addColorStop(1, '#0d1424');
  ctx.fillStyle = tg;
  roundRect(ctx, x, y - lift, w, h, 4);
  ctx.fill();
  ctx.strokeStyle = hexA(color, 0.5);
  ctx.lineWidth = 1.5;
  ctx.stroke();
  // خط إضاءة علوي بلون المنطقة
  ctx.strokeStyle = hexA(color, 0.42);
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(x + 4, y - lift + 3);
  ctx.lineTo(x + w - 4, y - lift + 3);
  ctx.stroke();
  // فواصل بلوكات خفيفة على السطح العلوي
  ctx.strokeStyle = 'rgba(148,163,184,0.11)';
  ctx.lineWidth = 1;
  if (w >= h) {
    const n = Math.max(1, Math.round(w / 28));
    for (let i = 1; i < n; i++) {
      const sx = x + (w * i) / n;
      ctx.beginPath();
      ctx.moveTo(sx, y - lift + 4);
      ctx.lineTo(sx, y + h - lift - 4);
      ctx.stroke();
    }
  } else {
    const n = Math.max(1, Math.round(h / 28));
    for (let i = 1; i < n; i++) {
      const sy = y + (h * i) / n - lift;
      ctx.beginPath();
      ctx.moveTo(x + 4, sy);
      ctx.lineTo(x + w - 4, sy);
      ctx.stroke();
    }
  }
  ctx.restore();
}

/** يرسم عنصرًا بارتفاع 2.5D: ظل + جسم أمامي + سطح علوي مرفوع. */
export function drawPropBlock(ctx, p, time) {
  if (FLAT_PROPS.has(p.type)) {
    drawProp(ctx, p, time);
    return;
  }
  if (p.type === 'wall') {
    drawWallBlock(ctx, p);
    return;
  }
  const f = propFootprint(p);
  const lift = PROP_LIFT[p.type] || 0;
  if (!f) {
    drawProp(ctx, p, time);
    return;
  }

  const baseBottom = f.cy + f.h / 2;
  const tint = p.color || '#38bdf8';

  // ظل أرضي
  ctx.save();
  ctx.fillStyle = 'rgba(2,6,12,0.5)';
  ctx.beginPath();
  ctx.ellipse(f.cx + 4, baseBottom - 2, f.w * 0.5, Math.max(5, f.h * 0.16), 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // جسم أمامي (بين القاعدة والسطح المرفوع) — للأشكال المستطيلة فقط
  if (lift > 0 && p.type !== 'rock') {
    const topBottom = baseBottom - lift;
    ctx.save();
    const g = ctx.createLinearGradient(0, topBottom, 0, baseBottom);
    g.addColorStop(0, hexA(tint, 0.2));
    g.addColorStop(1, '#070b14');
    ctx.fillStyle = g;
    roundRect(ctx, f.cx - f.w / 2, topBottom, f.w, lift, 9);
    ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.5)';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    // خط إضاءة أعلى الجسم
    ctx.strokeStyle = hexA(tint, 0.3);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(f.cx - f.w / 2 + 8, topBottom + 0.5);
    ctx.lineTo(f.cx + f.w / 2 - 8, topBottom + 0.5);
    ctx.stroke();
    ctx.restore();
  }

  // السطح العلوي مرفوعًا
  ctx.save();
  ctx.translate(0, -lift);
  drawProp(ctx, p, time);
  ctx.restore();
}


function drawAtmosphere(ctx, W, H, time) {
  ctx.save();
  // شعاع ضوء سماوي يمرّ ببطء عبر العالم
  const bx = ((time * 34) % (W + 900)) - 450;
  const beam = ctx.createLinearGradient(bx, 0, bx + 760, H);
  beam.addColorStop(0, 'rgba(79,209,224,0)');
  beam.addColorStop(0.5, 'rgba(79,209,224,0.028)');
  beam.addColorStop(1, 'rgba(79,209,224,0)');
  ctx.fillStyle = beam;
  ctx.fillRect(0, 0, W, H);

  // هالة حمراء خافتة في الوسط (هوية DR)
  const halo = ctx.createRadialGradient(W / 2, H / 2, 500, W / 2, H / 2, 2100);
  halo.addColorStop(0, 'rgba(229,72,77,0.032)');
  halo.addColorStop(1, 'rgba(229,72,77,0)');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, W, H);

  // ضباب أرضي متحرك خفيف
  const fogY = H * 0.5 + Math.sin(time * 0.15) * 300;
  const fog = ctx.createRadialGradient(W / 2, fogY, 200, W / 2, fogY, 1600);
  fog.addColorStop(0, 'rgba(79,209,224,0.018)');
  fog.addColorStop(1, 'rgba(79,209,224,0)');
  ctx.fillStyle = fog;
  ctx.fillRect(0, 0, W, H);

  // هالات لونية تميز المناطق (تساعد الإحساس بعالم متصل)
  const zones = [
    { x: 1800, y: 1200, r: 620, c: 'rgba(34,211,238,0.035)' }, // الساحة
    { x: 640, y: 790, r: 520, c: 'rgba(168,85,247,0.04)' },    // المعرفة
    { x: 2940, y: 790, r: 520, c: 'rgba(245,158,11,0.035)' },  // الصناعة
    { x: 1800, y: 480, r: 360, c: 'rgba(239,68,68,0.04)' },    // التحدي
    { x: 1800, y: 2060, r: 520, c: 'rgba(239,68,68,0.03)' },   // البراري
  ];
  for (const z of zones) {
    const g = ctx.createRadialGradient(z.x, z.y, 40, z.x, z.y, z.r);
    g.addColorStop(0, z.c);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(z.x - z.r, z.y - z.r, z.r * 2, z.r * 2);
  }
  ctx.restore();
}

function drawGrid(ctx, cam, time) {
  const step = 90;
  const x0 = Math.floor((cam.x - cam.vw / 2 / cam.scale) / step) * step - step;
  const x1 = cam.x + cam.vw / 2 / cam.scale + step;
  const y0 = Math.floor((cam.y - cam.vh / 2 / cam.scale) / step) * step - step;
  const y1 = cam.y + cam.vh / 2 / cam.scale + step;
  ctx.save();
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(79,209,224,0.04)';
  ctx.beginPath();
  for (let x = x0; x <= x1; x += step) {
    ctx.moveTo(x, y0);
    ctx.lineTo(x, y1);
  }
  for (let y = y0; y <= y1; y += step) {
    ctx.moveTo(x0, y);
    ctx.lineTo(x1, y);
  }
  ctx.stroke();
  // خطوط رئيسية متحركة
  ctx.strokeStyle = 'rgba(79,209,224,0.07)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  const big = 450;
  const bx0 = Math.floor(x0 / big) * big;
  const by0 = Math.floor(y0 / big) * big;
  for (let x = bx0; x <= x1; x += big) {
    ctx.moveTo(x, y0);
    ctx.lineTo(x, y1);
  }
  for (let y = by0; y <= y1; y += big) {
    ctx.moveTo(x0, y);
    ctx.lineTo(x1, y);
  }
  ctx.stroke();
  ctx.restore();
}

function drawZoneFloor(ctx, z, time) {
  ctx.save();
  const pulse = 0.5 + 0.5 * Math.sin(time * 1.1 + z.x * 0.01);
  const glow = 0.055 + pulse * 0.03;
  if (z.shape === 'circle') {
    const g = ctx.createRadialGradient(z.x, z.y, z.r * 0.15, z.x, z.y, z.r);
    g.addColorStop(0, hexA(z.color, 0.045));
    g.addColorStop(0.75, hexA(z.floor, 0.96));
    g.addColorStop(1, hexA(z.color, 0.13));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(z.x, z.y, z.r, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = hexA(z.color, 0.42);
    ctx.beginPath();
    ctx.arc(z.x, z.y, z.r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.lineWidth = 10;
    ctx.strokeStyle = hexA(z.color, glow * 0.9);
    ctx.beginPath();
    ctx.arc(z.x, z.y, z.r + 5, 0, Math.PI * 2);
    ctx.stroke();
    // حلقات داخلية
    ctx.setLineDash([8, 18]);
    ctx.lineDashOffset = time * 12;
    ctx.strokeStyle = hexA(z.color, 0.16);
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(z.x, z.y, z.r * 0.62, 0, Math.PI * 2);
    ctx.stroke();
  } else {
    roundRect(ctx, z.x, z.y, z.w, z.h, 26);
    const g = ctx.createLinearGradient(z.x, z.y, z.x, z.y + z.h);
    g.addColorStop(0, hexA(z.floor, 0.98));
    g.addColorStop(0.5, hexA(z.floor, 0.8));
    g.addColorStop(1, hexA(z.floor, 0.97));
    ctx.fillStyle = g;
    ctx.fill();
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = hexA(z.color, 0.4);
    ctx.stroke();
    ctx.lineWidth = 9;
    ctx.strokeStyle = hexA(z.color, glow * 0.7);
    ctx.stroke();
    // زوايا مضيئة
    ctx.strokeStyle = hexA(z.color, 0.8);
    ctx.lineWidth = 4;
    const s = 34;
    const corners = [
      [z.x, z.y, 1, 1],
      [z.x + z.w, z.y, -1, 1],
      [z.x, z.y + z.h, 1, -1],
      [z.x + z.w, z.y + z.h, -1, -1],
    ];
    for (const [cx, cy, sx, sy] of corners) {
      ctx.beginPath();
      ctx.moveTo(cx + sx * s, cy);
      ctx.lineTo(cx, cy);
      ctx.lineTo(cx, cy + sy * s);
      ctx.stroke();
    }
    // خطوط أرضية
    ctx.save();
    ctx.beginPath();
    roundRect(ctx, z.x, z.y, z.w, z.h, 26);
    ctx.clip();
    ctx.strokeStyle = hexA(z.color, 0.07);
    ctx.lineWidth = 1;
    for (let y = z.y + 40; y < z.y + z.h; y += 60) {
      ctx.beginPath();
      ctx.moveTo(z.x, y);
      ctx.lineTo(z.x + z.w, y);
      ctx.stroke();
    }
    ctx.restore();
  }

  // لمسة هوية بصرية لكل منطقة
  drawZoneMotif(ctx, z, time);
  ctx.restore();
}

function drawZoneMotif(ctx, z, time) {
  ctx.save();
  const c = z.color || '#22d3ee';
  if (z.id === 'safe') {
    // دوائر مركزية هادئة للساحة الآمنة
    ctx.strokeStyle = hexA(c, 0.10);
    ctx.lineWidth = 1.5;
    for (let r = 90; r < 280; r += 70) {
      ctx.beginPath();
      ctx.arc(z.x, z.y, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    // صليب محاور خفيف
    ctx.strokeStyle = hexA('#e2e8f0', 0.05);
    ctx.beginPath();
    ctx.moveTo(z.x - 260, z.y); ctx.lineTo(z.x + 260, z.y);
    ctx.moveTo(z.x, z.y - 260); ctx.lineTo(z.x, z.y + 260);
    ctx.stroke();
  } else if (z.id === 'library') {
    // خطوط معرفة أفقية + نقاط
    ctx.strokeStyle = hexA(c, 0.08);
    ctx.lineWidth = 1;
    for (let x = z.x + 40; x < z.x + z.w - 20; x += 90) {
      ctx.beginPath(); ctx.moveTo(x, z.y + 30); ctx.lineTo(x, z.y + z.h - 30); ctx.stroke();
    }
    ctx.fillStyle = hexA(c, 0.08);
    for (let y = z.y + 70; y < z.y + z.h - 40; y += 80) {
      for (let x = z.x + 70; x < z.x + z.w - 40; x += 90) {
        ctx.beginPath(); ctx.arc(x, y, 2, 0, Math.PI * 2); ctx.fill();
      }
    }
  } else if (z.id === 'factory') {
    // خطوط صناعية قطرية
    ctx.save();
    ctx.beginPath(); roundRect(ctx, z.x, z.y, z.w, z.h, 26); ctx.clip();
    ctx.strokeStyle = hexA(c, 0.06);
    ctx.lineWidth = 1;
    for (let x = z.x - z.h; x < z.x + z.w + 40; x += 70) {
      ctx.beginPath(); ctx.moveTo(x, z.y + z.h); ctx.lineTo(x + z.h, z.y); ctx.stroke();
    }
    ctx.restore();
    // نقاط تثبيت
    ctx.fillStyle = hexA(c, 0.10);
    for (const [px, py] of [[z.x+60,z.y+60],[z.x+z.w-60,z.y+60],[z.x+60,z.y+z.h-60],[z.x+z.w-60,z.y+z.h-60]]) {
      ctx.beginPath(); ctx.arc(px, py, 4, 0, Math.PI*2); ctx.fill();
    }
  } else if (z.id === 'arena') {
    // حلقات ساحة
    ctx.strokeStyle = hexA(c, 0.10);
    ctx.lineWidth = 1.5;
    for (let r = 70; r < z.r; r += 70) {
      ctx.beginPath(); ctx.arc(z.x, z.y, r, 0, Math.PI*2); ctx.stroke();
    }
    // خطوط محور
    ctx.strokeStyle = hexA('#f8fafc', 0.05);
    ctx.beginPath();
    ctx.moveTo(z.x - z.r + 30, z.y); ctx.lineTo(z.x + z.r - 30, z.y);
    ctx.moveTo(z.x, z.y - z.r + 30); ctx.lineTo(z.x, z.y + z.r - 30);
    ctx.stroke();
  } else if (z.id === 'wilds') {
    // بقع أرض طبيعية
    ctx.fillStyle = hexA(c, 0.05);
    for (let i = 0; i < 6; i++) {
      const px = z.x + 120 + i * 170;
      const py = z.y + 90 + (i % 2) * 120;
      ctx.beginPath(); ctx.ellipse(px, py, 70, 28, (i%3)*0.3, 0, Math.PI*2); ctx.fill();
    }
  }
  ctx.restore();
}

export function drawZoneLabels(ctx, cam, world, time) {
  ctx.save();
  ctx.textAlign = 'center';
  ctx.direction = 'rtl';
  for (const z of world.zones) {
    const lx = z.shape === 'circle' ? z.x : z.x + z.w / 2;
    // داخل قمة الدائرة (بعيدًا عن فتحة الباب الشمالية) وفوق السور للمستطيلات
    const ly = z.shape === 'circle' ? z.y - z.r + 64 : z.y - 64;
    if (!cam.inView(lx, ly, 260)) continue;
    // نخفّت شارة المنطقة لما تقرب من حواف الشاشة (الشريط العلوي / أزرار
    // التحكم تحت) عشان ما تتلخبطش مع أزرار الـ HUD على الشاشات الصغيرة.
    const sx = cam.vw / 2 + (lx - cam.x) * cam.scale;
    const sy = cam.vh / 2 + (ly - cam.y) * cam.scale;
    const edge = Math.min(sx, cam.vw - sx);
    const bottomLimit = cam.vh - Math.min(cam.vh * 0.36, 215);
    const alpha = Math.min(
      clamp((edge - 60) / 70, 0, 1),
      clamp((bottomLimit - sy + 24) / 60, 0, 1),
      clamp((sy - 64) / 46, 0, 1),
    );
    if (alpha <= 0.02) continue;
    // شارة عنوان أنيقة (pill) بدل نص عائم قد يتقاطع مع الـ HUD
    ctx.save();
    ctx.direction = 'rtl';
    ctx.globalAlpha = alpha;
    ctx.font = `800 19px ${FONT}`;
    const tw = ctx.measureText(z.name).width;
    const pw = tw + 30;
    const ph = 27;
    roundRect(ctx, lx - pw / 2, ly - 19, pw, ph, 13);
    ctx.fillStyle = 'rgba(6, 11, 22, 0.66)';
    ctx.fill();
    ctx.strokeStyle = hexA(z.color, 0.34);
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.fillStyle = hexA(z.color, 0.92);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(z.name, lx, ly - 5.5);
    ctx.restore();
    ctx.save();
    ctx.globalAlpha = 0.85 * alpha;
    ctx.font = `600 11.5px ${FONT}`;
    ctx.fillStyle = 'rgba(190,206,232,0.6)';
    ctx.textAlign = 'center';
    ctx.fillText(z.desc, lx, ly + 22);
    ctx.restore();
  }
  ctx.restore();
}

function drawArenaFloor(ctx, world, time, state) {
  const z = world.zones.find((q) => q.id === 'arena');
  if (!z) return;
  const ev = state.arena;
  const active = ev && ev.active;
  const col = active ? '#e11d31' : z.color;
  ctx.save();
  const g = ctx.createRadialGradient(z.x, z.y, 20, z.x, z.y, z.r);
  g.addColorStop(0, hexA(active ? '#3a0710' : '#160a1c', 0.95));
  g.addColorStop(1, hexA(col, 0.14));
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(z.x, z.y, z.r, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = hexA(col, active ? 0.85 : 0.4);
  ctx.lineWidth = active ? 5 : 3;
  ctx.beginPath();
  ctx.arc(z.x, z.y, z.r, 0, Math.PI * 2);
  ctx.stroke();

  // حلقة الأمان المتقلصة
  if (active && ev.radius) {
    const r = ev.radius;
    const pulse = 0.6 + 0.4 * Math.sin(time * 6);
    ctx.lineWidth = 8;
    ctx.strokeStyle = hexA('#ef4444', 0.55 + pulse * 0.35);
    ctx.setLineDash([18, 12]);
    ctx.lineDashOffset = -time * 80;
    ctx.beginPath();
    ctx.arc(z.x, z.y, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.lineWidth = 2;
    ctx.strokeStyle = hexA('#fbbf24', 0.5);
    ctx.beginPath();
    ctx.arc(z.x, z.y, r - 8, 0, Math.PI * 2);
    ctx.stroke();
    const fg = ctx.createRadialGradient(z.x, z.y, r * 0.85, z.x, z.y, r * 1.08);
    fg.addColorStop(0, 'rgba(239,68,68,0)');
    fg.addColorStop(1, 'rgba(239,68,68,0.26)');
    ctx.fillStyle = fg;
    ctx.beginPath();
    ctx.arc(z.x, z.y, r * 1.08, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawBorder(ctx, W, H, time) {
  ctx.save();
  ctx.strokeStyle = 'rgba(225,29,49,0.28)';
  ctx.lineWidth = 10;
  ctx.strokeRect(0, 0, W, H);
  ctx.strokeStyle = 'rgba(225,29,49,0.08)';
  ctx.lineWidth = 30;
  ctx.strokeRect(0, 0, W, H);
  ctx.restore();
}

function drawProp(ctx, p, time) {
  switch (p.type) {
    case 'building': {
      const { x, y, w, h, color } = p;
      ctx.save();
      ctx.fillStyle = 'rgba(2,6,12,0.5)';
      roundRect(ctx, x - w / 2 + 6, y - h / 2 + 12, w, h, 12);
      ctx.fill();
      const g = ctx.createLinearGradient(0, y - h / 2, 0, y + h / 2);
      g.addColorStop(0, '#16233c');
      g.addColorStop(0.55, '#0f1a2f');
      g.addColorStop(1, '#0a1324');
      ctx.fillStyle = g;
      roundRect(ctx, x - w / 2, y - h / 2, w, h, 12);
      ctx.fill();
      ctx.strokeStyle = hexA(color, 0.62);
      ctx.lineWidth = 2;
      ctx.stroke();
      // شريط علوي زجاجي
      ctx.fillStyle = hexA(color, 0.14);
      roundRect(ctx, x - w / 2 + 14, y - h / 2 + 10, w - 28, 22, 6);
      ctx.fill();
      ctx.strokeStyle = hexA(color, 0.28);
      ctx.lineWidth = 1;
      ctx.stroke();
      // مؤشر حالة صغير أعلى الشريط
      ctx.fillStyle = hexA(color, 0.95);
      ctx.beginPath();
      ctx.arc(x - w / 2 + 25, y - h / 2 + 21, 2.6, 0, Math.PI * 2);
      ctx.fill();
      // شاشة العنوان بنص فاتح واضح
      ctx.fillStyle = '#eef4ff';
      ctx.font = `800 15px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.direction = 'rtl';
      ctx.shadowColor = 'rgba(2,6,12,0.8)';
      ctx.shadowBlur = 6;
      ctx.fillText(p.label, x, y - h / 2 + 22);
      ctx.shadowBlur = 0;
      ctx.textBaseline = 'alphabetic';
      // خط تأكيد سفلي بلون المبنى
      ctx.fillStyle = hexA(color, 0.5);
      roundRect(ctx, x - w / 2 + 16, y + h / 2 - 14, Math.max(24, Math.min(w - 32, w * 0.42)), 4, 2);
      ctx.fill();
      ctx.restore();
      break;
    }
    case 'shelf': {
      const { x, y, w, h, color } = p;
      ctx.save();
      ctx.fillStyle = '#0d1424';
      roundRect(ctx, x, y, w, h, 5);
      ctx.fill();
      ctx.strokeStyle = hexA(color, 0.5);
      ctx.lineWidth = 2;
      ctx.stroke();
      const n = Math.floor(w / 16);
      for (let i = 0; i < n; i++) {
        const bh = 10 + ((i * 37) % 20);
        ctx.fillStyle = hexA(['#22d3ee', '#a855f7', '#f59e0b', '#ef4444', '#10b981'][i % 5], 0.55);
        ctx.fillRect(x + 6 + i * 14, y + h - bh - 4, 9, bh);
      }
      ctx.restore();
      break;
    }
    case 'machine': {
      const { x, y, w, h, color } = p;
      ctx.save();
      ctx.fillStyle = '#150f08';
      roundRect(ctx, x - w / 2, y - h / 2, w, h, 10);
      ctx.fill();
      ctx.strokeStyle = hexA(color, 0.6);
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = hexA(color, 0.18 + 0.12 * Math.sin(time * 3 + x));
      roundRect(ctx, x - w / 2 + 14, y - h / 2 + 12, w - 28, h - 36, 6);
      ctx.fill();
      ctx.fillStyle = hexA(color, 0.85);
      for (let i = 0; i < 4; i++) {
        ctx.fillRect(x - w / 2 + 20 + i * 22, y + h / 2 - 14, 12, 5);
      }
      ctx.restore();
      break;
    }
    case 'rock': {
      const { x, y, w, h } = p;
      ctx.save();
      ctx.fillStyle = '#1a1420';
      ctx.strokeStyle = 'rgba(239,68,68,0.35)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x - w / 2, y + h / 2);
      ctx.lineTo(x - w / 2 + 12, y - h / 2 + 8);
      ctx.lineTo(x + w / 4, y - h / 2);
      ctx.lineTo(x + w / 2, y);
      ctx.lineTo(x + w / 2 - 8, y + h / 2);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = 'rgba(239,68,68,0.16)';
      ctx.beginPath();
      ctx.moveTo(x - w / 4, y - h / 4);
      ctx.lineTo(x + w / 4, y + h / 4);
      ctx.stroke();
      ctx.restore();
      break;
    }
    case 'fountain': {
      const { x, y, r } = p;
      ctx.save();
      ctx.fillStyle = '#0b1c2c';
      ctx.beginPath();
      ctx.arc(x, y, r + 14, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(34,211,238,0.5)';
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.fillStyle = 'rgba(34,211,238,0.2)';
      ctx.beginPath();
      ctx.arc(x, y, r - 6, 0, Math.PI * 2);
      ctx.fill();
      for (let i = 0; i < 7; i++) {
        const a = time * 0.7 + (i * Math.PI * 2) / 7;
        const rr = r - 18 + Math.sin(time * 2 + i) * 5;
        ctx.fillStyle = 'rgba(125,211,252,0.75)';
        ctx.beginPath();
        ctx.arc(x + Math.cos(a) * rr, y + Math.sin(a) * rr, 2.6, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
      break;
    }
    case 'bench': {
      const { x, y, w, h } = p;
      ctx.save();
      ctx.fillStyle = '#243044';
      roundRect(ctx, x - w / 2, y - h / 2, w, h, 6);
      ctx.fill();
      ctx.strokeStyle = 'rgba(148,163,184,0.35)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.restore();
      break;
    }
    case 'gate': {
      // أرضية البوابة المضيئة + قائمتان على طرفي الفتحة + أسهم اتجاه الدخول
      const { x, y, angle, span, thickness, color } = p;
      const s = p.lySign || 1;
      const half = span / 2;
      const halfT = thickness / 2 + 22;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle);
      // جسر أرضي متدرّج عبر فتحة السور
      const g = ctx.createLinearGradient(0, -halfT, 0, halfT);
      g.addColorStop(0, hexA(color, 0));
      g.addColorStop(0.5, hexA(color, 0.22));
      g.addColorStop(1, hexA(color, 0));
      ctx.fillStyle = g;
      roundRect(ctx, -half, -halfT, span, halfT * 2, 10);
      ctx.fill();
      // حدّا الفتحة (قائمتا الباب)
      ctx.lineCap = 'round';
      for (const sx of [-half, half]) {
        ctx.strokeStyle = hexA(color, 0.72);
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.moveTo(sx, -halfT + 5);
        ctx.lineTo(sx, halfT - 5);
        ctx.stroke();
        const pulse = 0.55 + 0.45 * Math.sin(time * 3 + sx * 0.05);
        ctx.fillStyle = hexA(color, 0.2 * pulse);
        ctx.beginPath();
        ctx.arc(sx, 0, 12, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = hexA(color, 0.95);
        ctx.beginPath();
        ctx.arc(sx, 0, 3.4, 0, Math.PI * 2);
        ctx.fill();
      }
      // أسهم متحركة تشير لاتجاه الدخول للمنطقة
      ctx.strokeStyle = hexA(color, 0.7);
      ctx.lineWidth = 2.4;
      for (let i = 0; i < 2; i++) {
        const cy = s * (13 + i * 15);
        const off = Math.sin(time * 2.4 + i * 1.4) * 1.6;
        ctx.beginPath();
        ctx.moveTo(-9, cy - 6 * s + off);
        ctx.lineTo(0, cy + 4 * s + off);
        ctx.lineTo(9, cy - 6 * s + off);
        ctx.stroke();
      }
      ctx.restore();
      break;
    }
    case 'pad': {
      const { x, y, r, color } = p;
      const pulse = 0.5 + 0.5 * Math.sin(time * 2.2 + x * 0.02);
      ctx.save();
      ctx.fillStyle = hexA(color, 0.06 + pulse * 0.05);
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = hexA(color, 0.28 + pulse * 0.25);
      ctx.lineWidth = 2;
      ctx.setLineDash([8, 10]);
      ctx.lineDashOffset = -time * 24;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.strokeStyle = hexA(color, 0.18);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(x, y, r * 0.62, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
      break;
    }
    case 'holo': {
      ctx.save();
      ctx.textAlign = 'center';
      ctx.font = `800 34px "Cairo", monospace`;
      ctx.globalAlpha = 0.22 + 0.12 * Math.sin(time * 2 + p.x);
      ctx.fillStyle = p.color;
      ctx.fillText(p.text, p.x, p.y + Math.sin(time * 1.4 + p.x) * 8);
      ctx.globalAlpha = 0.5;
      ctx.strokeStyle = hexA(p.color, 0.4);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.ellipse(p.x, p.y + 26, 26, 8, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
      break;
    }
    case 'gear': {
      const { x, y, r, color } = p;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(time * 0.35);
      ctx.strokeStyle = hexA(color, 0.35);
      ctx.lineWidth = 8;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.lineWidth = 3;
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * (r - 12), Math.sin(a) * (r - 12));
        ctx.lineTo(Math.cos(a) * (r + 8), Math.sin(a) * (r + 8));
        ctx.stroke();
      }
      ctx.restore();
      break;
    }
    case 'pillar': {
      const { x, y } = p;
      ctx.save();
      ctx.fillStyle = '#1a1024';
      roundRect(ctx, x - 22, y - 22, 44, 44, 7);
      ctx.fill();
      ctx.strokeStyle = 'rgba(225,29,49,0.55)';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = 'rgba(225,29,49,0.2)';
      roundRect(ctx, x - 14, y - 14, 28, 28, 4);
      ctx.fill();
      ctx.restore();
      break;
    }
    case 'skull': {
      ctx.save();
      ctx.textAlign = 'center';
      ctx.globalAlpha = 0.5;
      ctx.font = '32px serif';
      ctx.fillText('☠', p.x, p.y + Math.sin(time * 2) * 4);
      ctx.restore();
      break;
    }
    case 'arenaCore': {
      const { x, y, r, color } = p;
      ctx.save();
      const g = ctx.createRadialGradient(x, y, 2, x, y, r);
      g.addColorStop(0, 'rgba(255,220,200,0.9)');
      g.addColorStop(0.3, hexA(color, 0.6));
      g.addColorStop(1, hexA(color, 0));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = hexA(color, 0.4);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(x, y, r + 8 + Math.sin(time * 2) * 4, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
      break;
    }
    default:
      break;
  }
}

// ---------------- الصناديق ----------------
/** صندوق واحد — يُستخدم داخل ترتيب العمق مع اللاعبين والعناصر. */
export function drawBox(ctx, cam, b, time) {
  if (!cam.inView(b.x, b.y, 90)) return;
  const conf = DIFFICULTY[b.difficulty] || DIFFICULTY.easy;
  ctx.save();
  ctx.translate(b.x, b.y + Math.sin(time * 2 + b.bob) * 4);
  // هالة
  const pulse = 0.5 + 0.5 * Math.sin(time * 2.4 + b.bob);
  if (b.active) {
    const g = ctx.createRadialGradient(0, 0, 4, 0, 0, 52);
    g.addColorStop(0, hexA(conf.color, 0.2 + pulse * 0.07));
    g.addColorStop(1, hexA(conf.color, 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, 52, 0, Math.PI * 2);
    ctx.fill();
  }
  // قاعدة
  ctx.fillStyle = 'rgba(2,6,12,0.55)';
  ctx.beginPath();
  ctx.ellipse(0, 20, 25, 8.5, 0, 0, Math.PI * 2);
  ctx.fill();
  // صندوق بتدرج
  const bodyG = ctx.createLinearGradient(0, -18, 0, 18);
  if (b.active) {
    bodyG.addColorStop(0, '#1a2c48');
    bodyG.addColorStop(1, '#0d1829');
  } else {
    bodyG.addColorStop(0, '#121b2d');
    bodyG.addColorStop(1, '#080d18');
  }
  ctx.fillStyle = bodyG;
  roundRect(ctx, -22, -18, 44, 36, 8);
  ctx.fill();
  ctx.strokeStyle = b.active ? hexA(conf.color, 0.8) : 'rgba(100,116,139,0.32)';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = b.active ? hexA(conf.color, 0.18) : 'rgba(30,41,59,0.45)';
  roundRect(ctx, -22, -18, 44, 13, 7);
  ctx.fill();
  // قفل
  ctx.fillStyle = b.active ? hexA(conf.color, 0.9) : 'rgba(100,116,139,0.45)';
  roundRect(ctx, -5, -11, 10, 9, 2);
  ctx.fill();
  ctx.strokeStyle = ctx.fillStyle;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(0, -12, 5, Math.PI, 0);
  ctx.stroke();
  // علامة
  if (b.active) {
    ctx.fillStyle = '#eef4ff';
    ctx.font = `800 16px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.fillText('؟', 0, 9);
  } else {
    ctx.fillStyle = 'rgba(148,163,184,0.62)';
    ctx.font = `700 12px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.fillText(Math.ceil(b.respawnIn || 0) + 'ث', 0, 9);
  }
  // نقطة الصعوبة
  ctx.fillStyle = hexA(conf.color, b.active ? 1 : 0.6);
  ctx.beginPath();
  ctx.arc(0, -28, 3.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

// ---------------- الشخصيات ----------------

// ============================================================
// جسم الشخصية + مشية (walk cycle) — عينة تصميم
// ------------------------------------------------------------
// الرجلين والدراعات بتتأرجح بموجة جيبية مستمرة على walkPhase (مش فريمات
// منفصلة)، فالنقل سلس مهما كان الـframe rate. الجسم بيميل شوية في اتجاه
// الحركة الأفقية، والظل بيتمدد مع الحركة.
// ============================================================
function drawWalkBody(ctx, p, time, speed) {
  const pal = p.palette || {};
  const outfit = pal.outfit || {};
  const bodyColor = outfit.color || '#334155';
  const accent = outfit.accent || '#22d3ee';
  const moving = speed > 22;
  const topSpeed = (BALANCE.walkSpeed || 240) * (BALANCE.sprintMul || 1.45);
  const runF = clamp(speed / (topSpeed || 1), 0, 1);
  const stride = moving ? 6 + runF * 8 : 0;
  const lift = moving ? 2.6 + runF * 3.6 : 0;
  const ph = p.walkPhase || 0;
  const s1 = Math.sin(ph);
  const s2 = Math.sin(ph + Math.PI);
  const hipY = 21;
  const footY = 46;
  const lean = clamp((p.vx || 0) / 430, -1, 1) * 0.17;

  const limb = (x0, y0, x1, y1, w, color) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = w;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
  };

  ctx.save();
  ctx.translate(0, footY);
  ctx.rotate(lean);
  ctx.translate(0, -footY);

  const legColor = 'rgba(58,74,104,1)';
  const shoeColor = 'rgba(18,24,36,1)';
  const l1x = -7 + s1 * stride;
  const l1y = footY - Math.max(0, s1) * lift;
  const l2x = 7 + s2 * stride;
  const l2y = footY - Math.max(0, s2) * lift;
  limb(-7, hipY, l1x, l1y, 8, legColor);
  limb(7, hipY, l2x, l2y, 8, legColor);
  limb(-7, hipY, l1x, l1y, 3.2, 'rgba(150,170,205,0.55)');
  limb(7, hipY, l2x, l2y, 3.2, 'rgba(150,170,205,0.55)');
  ctx.fillStyle = shoeColor;
  ctx.beginPath();
  ctx.ellipse(l1x, l1y + 1.5, 5.4, 3.4, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(l2x, l2y + 1.5, 5.4, 3.4, 0, 0, Math.PI * 2);
  ctx.fill();

  limb(-13.5, 4, -13.5 - s2 * stride * 0.8, 24 - Math.max(0, s2) * lift * 0.6, 6, bodyColor);
  limb(13.5, 4, 13.5 - s1 * stride * 0.8, 24 - Math.max(0, s1) * lift * 0.6, 6, bodyColor);

  const grad = ctx.createLinearGradient(0, -6, 0, 30);
  grad.addColorStop(0, bodyColor);
  grad.addColorStop(1, 'rgba(8,12,20,0.95)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(-13, -6, 26, 34, 9);
  else ctx.rect(-13, -6, 26, 34);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.28)';
  ctx.lineWidth = 1.4;
  ctx.stroke();

  ctx.globalAlpha = 0.92;
  ctx.fillStyle = accent;
  ctx.fillRect(-13, 12, 26, 2.8);
  ctx.globalAlpha = 1;

  ctx.restore();
}

export function drawPlayer(ctx, cam, p, time, opts = {}) {
  if (!p.alive) {
    if (!cam.inView(p.x, p.y, 130)) return;
    ctx.save();
    ctx.globalAlpha = 0.55;
    // توكن رمادي متقطع مكان اللاعب الميت
    ctx.strokeStyle = 'rgba(148,163,184,0.65)';
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 5]);
    ctx.beginPath();
    ctx.arc(p.x, p.y, 20, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(148,163,184,0.18)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(226,232,240,0.75)';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(p.x - 9, p.y - 9);
    ctx.lineTo(p.x + 9, p.y + 9);
    ctx.moveTo(p.x + 9, p.y - 9);
    ctx.lineTo(p.x - 9, p.y + 9);
    ctx.stroke();
    ctx.font = `700 12px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.direction = 'rtl';
    ctx.fillStyle = 'rgba(226,232,240,0.7)';
    ctx.fillText(p.name, p.x, p.y + 44);
    ctx.restore();
    return;
  }
  if (!cam.inView(p.x, p.y, 120)) return;
  const pal = p.palette;
  const isSelf = !!opts.self;
  const speed = Math.hypot(p.vx, p.vy);
  const bob = Math.sin(time * 10 + p.walkPhase) * (speed > 30 ? 2.4 : 0.8);

  ctx.save();

  // الأثر
  const trailColor = TRAILS[p.avatar.trail % TRAILS.length];
  if (trailColor && trailColor.color !== 'transparent') {
    for (let i = 0; i < p.trail.length; i++) {
      const t = p.trail[i];
      const age = (time - t.t) / 0.55;
      if (age < 0 || age > 1) continue;
      ctx.globalAlpha = (1 - age) * 0.28;
      ctx.fillStyle = trailColor.color;
      ctx.beginPath();
      ctx.arc(t.x, t.y + 8, 9 * (1 - age * 0.5), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  // الظل — بيضاوي عند الأقدام، بيتمدد شوية مع الحركة
  const shadowPulse = speed > 22 ? Math.sin(time * 10 + p.walkPhase) * 1.6 : 0;
  ctx.fillStyle = 'rgba(0,0,0,0.20)';
  ctx.beginPath();
  ctx.ellipse(p.x, p.y + 49, 28 + shadowPulse, 11, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(0,0,0,0.42)';
  ctx.beginPath();
  ctx.ellipse(p.x, p.y + 48, 23 + shadowPulse, 8.6, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.translate(p.x, p.y + bob);

  // الجسم والمشية تحت الرأس
  drawWalkBody(ctx, p, time, speed);

  // هالة توهج حول اللاعب الحالي
  if (isSelf) {
    const gg = ctx.createRadialGradient(0, -2, 4, 0, -2, 46);
    gg.addColorStop(0, 'rgba(34,211,238,0.24)');
    gg.addColorStop(0.6, 'rgba(34,211,238,0.08)');
    gg.addColorStop(1, 'rgba(34,211,238,0)');
    ctx.fillStyle = gg;
    ctx.beginPath();
    ctx.arc(0, -2, 46, 0, Math.PI * 2);
    ctx.fill();
  }

  // خط التصويب
  if (isSelf) {
    ctx.save();
    ctx.rotate(p.aimAngle);
    const g = ctx.createLinearGradient(0, 0, 120, 0);
    g.addColorStop(0, 'rgba(34,211,238,0.28)');
    g.addColorStop(1, 'rgba(34,211,238,0)');
    ctx.fillStyle = g;
    ctx.fillRect(26, -1.2, 102, 2.4);
    ctx.restore();
  }

  // السلاح — يُرسم خلف التوكن عند التصويب لأعلى حتى لا يغطي الوجه
  const aimingUp = Math.sin(p.aimAngle) < 0;
  if (aimingUp) {
    ctx.save();
    ctx.rotate(p.aimAngle);
    drawWeapon(ctx, p.weapon || 0, time, p.overchargeUntil > (opts.now ?? 0));
    ctx.restore();
  }

  // ---------- توكن دائري احترافي: بورتريه + إطار + حلقة صحة ----------
  const R = BALANCE.playerRadius;
  const accent = (getKit(p.kit) || {}).color || pal.outfit.accent;

  // هالة خارجية بلون الشخصية
  // هالة خلفية + لمسة بطل (cape silhouette)
  const halo = ctx.createRadialGradient(0, 0, R * 0.5, 0, 0, R + 18);
  halo.addColorStop(0, hexA(accent, 0.34));
  halo.addColorStop(1, hexA(accent, 0));
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(0, 0, R + 18, 0, Math.PI * 2);
  ctx.fill();

  // وشاح/عباءة خفيفة خلف التوكن لإحساس "بطل"
  ctx.save();
  ctx.globalAlpha = isSelf ? 0.28 : 0.18;
  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.moveTo(-R * 0.75, -R * 0.2);
  ctx.quadraticCurveTo(-R * 1.15, R * 0.9, -R * 0.15, R * 1.35);
  ctx.lineTo(R * 0.15, R * 1.35);
  ctx.quadraticCurveTo(R * 1.15, R * 0.9, R * 0.75, -R * 0.2);
  ctx.closePath();
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.restore();

  // الرأس: مرفوع ومصغّر شوية عشان الجسم والرجلين يبانوا
  ctx.save();
  ctx.translate(0, -20);
  ctx.scale(0.76, 0.76);

  // قاعدة داكنة تحت الصورة
  ctx.fillStyle = 'rgba(6,11,22,0.96)';
  ctx.beginPath();
  ctx.arc(0, 0, R + 1.5, 0, Math.PI * 2);
  ctx.fill();

  // الصورة داخل دائرة
  const portrait = tokenPortrait(p);
  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 0, R, 0, Math.PI * 2);
  ctx.clip();
  if (portrait) {
    ctx.drawImage(portrait, -R, -R, R * 2, R * 2);
  } else {
    ctx.fillStyle = hexA(accent, 0.22);
    ctx.fillRect(-R, -R, R * 2, R * 2);
  }
  // لمعة زجاجية أعلى الصورة
  const gloss = ctx.createLinearGradient(0, -R, 0, R * 0.4);
  gloss.addColorStop(0, 'rgba(255,255,255,0.26)');
  gloss.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = gloss;
  ctx.beginPath();
  ctx.arc(0, 0, R, Math.PI, Math.PI * 2);
  ctx.fill();
  // تعتيم سفلي خفيف لقراءة الشارة
  const shade = ctx.createLinearGradient(0, R * 0.05, 0, R);
  shade.addColorStop(0, 'rgba(2,6,12,0)');
  shade.addColorStop(1, 'rgba(2,6,12,0.45)');
  ctx.fillStyle = shade;
  ctx.fillRect(-R, 0, R * 2, R);
  ctx.restore();

  // الإطار المتدرّج
  const ring = ctx.createLinearGradient(-R, -R, R, R);
  ring.addColorStop(0, 'rgba(255,255,255,0.95)');
  ring.addColorStop(0.4, accent);
  ring.addColorStop(1, 'rgba(2,6,12,0.95)');
  ctx.strokeStyle = ring;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(0, 0, R + 1.5, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.3)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(0, 0, R + 3.6, 0, Math.PI * 2);
  ctx.stroke();

  // قوس الصحة حول الإطار
  const hpR = R + 7.5;
  const hpRatio = clamp(p.hp / p.maxHp, 0, 1);
  ctx.strokeStyle = 'rgba(2,6,12,0.72)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(0, 0, hpR, 0, Math.PI * 2);
  ctx.stroke();
  if (hpRatio > 0.001) {
    ctx.strokeStyle = hpRatio > 0.5 ? '#34d399' : hpRatio > 0.25 ? '#fbbf24' : '#ef4444';
    ctx.lineWidth = 4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(0, 0, hpR, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * hpRatio);
    ctx.stroke();
    ctx.lineCap = 'butt';
  }

  // شارة المستوى على الإطار (أسفل يمين)
  const lvX = R * 0.68;
  ctx.beginPath();
  ctx.arc(lvX, lvX, 8.5, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(8,14,26,0.96)';
  ctx.fill();
  ctx.strokeStyle = hexA(accent, 0.9);
  ctx.lineWidth = 1.6;
  ctx.stroke();
  ctx.save();
  ctx.direction = 'ltr';
  ctx.textAlign = 'center';
  ctx.font = `800 9px ${FONT}`;
  ctx.fillStyle = '#fbbf24';
  ctx.fillText(String(p.level), lvX, lvX + 3.2);
  ctx.restore();

  ctx.restore(); // إغلاق تحويل الرأس

  // السلاح أمام التوكن (عند التصويب لأسفل/الجانب)
  if (!aimingUp) {
    ctx.save();
    ctx.rotate(p.aimAngle);
    drawWeapon(ctx, p.weapon || 0, time, p.overchargeUntil > (opts.now ?? 0));
    ctx.restore();
  }

  // حماية/مناعة
  if (opts.now != null) {
    const nowT = opts.now;
    // درع نبضي
    if (p.shieldUntil > nowT) {
      const pulse = 0.55 + 0.25 * Math.sin(time * 6);
      ctx.strokeStyle = `rgba(34,211,238,${pulse})`;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(0, 0, 34, 0, Math.PI * 2);
      ctx.stroke();
      const g = ctx.createRadialGradient(0, 0, 20, 0, 0, 40);
      g.addColorStop(0, 'rgba(34,211,238,0)');
      g.addColorStop(0.7, 'rgba(34,211,238,0.12)');
      g.addColorStop(1, 'rgba(34,211,238,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(0, 0, 36, 0, Math.PI * 2);
      ctx.fill();
    }
    // شحن زائد
    if (p.overchargeUntil > nowT) {
      ctx.strokeStyle = `rgba(245,158,11,${0.45 + 0.25 * Math.sin(time * 9)})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, 32, 0, Math.PI * 2);
      ctx.stroke();
      for (let i = 0; i < 4; i++) {
        const a = time * 5 + (i * Math.PI) / 2;
        ctx.fillStyle = '#fbbf24';
        ctx.beginPath();
        ctx.arc(Math.cos(a) * 34, Math.sin(a) * 34, 1.8, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    // تباطؤ
    if (p.slowUntil > nowT) {
      ctx.strokeStyle = 'rgba(56,189,248,0.7)';
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 5]);
      ctx.lineDashOffset = time * 20;
      ctx.beginPath();
      ctx.arc(0, 0, 30, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    // حقل التباطؤ
    if (p.abilityAuraUntil > nowT) {
      ctx.strokeStyle = 'rgba(56,189,248,0.35)';
      ctx.lineWidth = 2;
      ctx.setLineDash([10, 12]);
      ctx.lineDashOffset = -time * 24;
      ctx.beginPath();
      ctx.arc(0, 0, 190, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (p.dashUntil > nowT) {
      ctx.globalAlpha = 0.4;
      ctx.strokeStyle = '#22d3ee';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-Math.cos(p.aimAngle) * 30 - 10, -Math.sin(p.aimAngle) * 30 - 10);
      ctx.lineTo(-Math.cos(p.aimAngle) * 60, -Math.sin(p.aimAngle) * 60);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    if (nowT < p.protectionUntil) {
      ctx.globalAlpha = 0.55 + 0.25 * Math.sin(time * 5);
      ctx.strokeStyle = '#22d3ee';
      ctx.lineWidth = 2.5;
      ctx.setLineDash([6, 6]);
      ctx.lineDashOffset = -time * 30;
      ctx.beginPath();
      ctx.arc(0, 0, 38, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
    } else if (opts.now < p.immunityUntil) {
      ctx.globalAlpha = 0.4 + 0.3 * Math.sin(time * 12);
      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, 36, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
  }

  ctx.restore();

  // الاسم تحت التوكن — شارة pill صغيرة لقراءة أوضح
  const nameY = p.y + 66;
  ctx.save();
  ctx.font = `800 12px ${FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.direction = 'rtl';
  const nw = ctx.measureText(p.name).width;
  const pw = nw + 22;
  const ph = 20;
  // ظل خفيف للقراءة
  ctx.shadowColor = isSelf ? 'rgba(34,211,238,0.35)' : 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = isSelf ? 10 : 6;
  roundRect(ctx, p.x - pw / 2, nameY - ph / 2, pw, ph, 10);
  ctx.fillStyle = isSelf ? 'rgba(10, 28, 46, 0.92)' : 'rgba(7, 12, 24, 0.84)';
  ctx.fill();
  ctx.shadowBlur = 0;
  // حد
  ctx.strokeStyle = isSelf ? 'rgba(79, 209, 224, 0.6)' : 'rgba(148, 163, 184, 0.22)';
  ctx.lineWidth = isSelf ? 1.2 : 1;
  ctx.stroke();
  // نقطة حالة صغيرة
  ctx.fillStyle = isSelf ? '#22d3ee' : '#7dd3fc';
  ctx.beginPath();
  ctx.arc(p.x - pw / 2 + 8, nameY, 2.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = isSelf ? '#bff7ff' : '#e6eefc';
  ctx.fillText(p.name, p.x + 3, nameY + 0.5);
  ctx.restore();

  // فقاعة الكلام
  if (p.chatText) {
    ctx.save();
    ctx.font = `600 12px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.direction = 'rtl';
    const tw = Math.min(240, ctx.measureText(p.chatText).width + 22);
    const bx = p.x;
    const by = p.y - 72;
    ctx.fillStyle = 'rgba(8,14,26,0.92)';
    roundRect(ctx, bx - tw / 2, by - 16, tw, 24, 10);
    ctx.fill();
    ctx.strokeStyle = hexA(p.chatColor, 0.65);
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(bx - 5, by + 8);
    ctx.lineTo(bx, by + 15);
    ctx.lineTo(bx + 5, by + 8);
    ctx.fillStyle = 'rgba(8,14,26,0.92)';
    ctx.fill();
    ctx.fillStyle = '#e2e8f0';
    ctx.fillText(p.chatText, bx, by + 0.5);
    ctx.restore();
  }
}

// ---------------- بورتريه التوكن ----------------
// صورة من /portraits/<kit>.png إن وُجدت، وإلا بورتريه مرسوم من شكل الشخصية.
const tokenPortraitCache = new Map();
let _portraitScratch = null;

function tokenPortrait(p) {
  const img = getPortrait(p.kit);
  if (img) return img;
  const a = p.avatar || {};
  const key = `${p.kit}:${a.skin}:${a.hair}:${a.outfit}:${a.hat}`;
  let cached = tokenPortraitCache.get(key);
  if (!cached) {
    cached = buildTokenPortrait(a);
    tokenPortraitCache.set(key, cached);
  }
  return cached;
}

function buildTokenPortrait(avatar) {
  if (!_portraitScratch) {
    _portraitScratch = document.createElement('canvas');
    _portraitScratch.width = 240;
    _portraitScratch.height = 280;
  }
  // drawPortrait يضبط أبعاد اللوحة حسب dpr، فنقصّ بالنسبة لا بالبكسل الثابت.
  drawPortrait(_portraitScratch, avatar, 0, { ring: false });
  const src = _portraitScratch;
  const ratioW = 170 / 240;
  const ratioH = 170 / 280;
  const sx = 35 * (src.width / 240);
  const sy = 22 * (src.height / 280);
  const sw = src.width * ratioW;
  const sh = src.height * ratioH;

  const out = document.createElement('canvas');
  out.width = 192;
  out.height = 192;
  const g = out.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.drawImage(src, sx, sy, sw, sh, 0, 0, out.width, out.height);
  return out;
}

function drawWeapon(ctx, idx, time, charged) {
  const glow = charged ? '#fbbf24' : null;
  switch (idx) {
    case 1: {
      // شوتجن — ماسورة عريضة قصيرة
      ctx.fillStyle = '#1f2937';
      roundRect(ctx, 12, -5, 24, 10, 3);
      ctx.fill();
      ctx.fillStyle = '#374151';
      roundRect(ctx, 30, -6, 8, 12, 2);
      ctx.fill();
      ctx.fillStyle = glow || '#f59e0b';
      ctx.fillRect(36, -4, 5, 8);
      break;
    }
    case 2: {
      // قناص — ماسورة طويلة + منظار
      ctx.fillStyle = '#111827';
      roundRect(ctx, 12, -3, 44, 6, 2);
      ctx.fill();
      ctx.fillStyle = glow || '#e11d31';
      ctx.fillRect(52, -2, 8, 4);
      ctx.fillStyle = '#475569';
      roundRect(ctx, 24, -8, 14, 5, 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(225,29,49,0.5)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(54, 0);
      ctx.lineTo(78, 0);
      ctx.stroke();
      break;
    }
    case 3: {
      // قفاز صاعق — قبضة قريبة
      ctx.fillStyle = '#312e81';
      roundRect(ctx, 12, -9, 22, 18, 5);
      ctx.fill();
      ctx.fillStyle = glow || '#8b5cf6';
      roundRect(ctx, 26, -7, 12, 14, 4);
      ctx.fill();
      ctx.strokeStyle = 'rgba(139,92,246,0.7)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(32, 0, 10, -0.9, 0.9);
      ctx.stroke();
      break;
    }
    case 4: {
      // قاذف لزوج — أنبوب سميك + خزان
      ctx.fillStyle = '#064e3b';
      roundRect(ctx, 12, -7, 26, 14, 5);
      ctx.fill();
      ctx.fillStyle = glow || '#10b981';
      ctx.beginPath();
      ctx.arc(24, 0, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(38, -5, 8, 10);
      break;
    }
    case 5: {
      // قوس كهربي — ملف نحاسي
      ctx.strokeStyle = '#78350f';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(12, 0);
      ctx.lineTo(44, 0);
      ctx.stroke();
      for (let i = 0; i < 3; i++) {
        ctx.strokeStyle = glow || '#f59e0b';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(30 + i * 5, 0, 5, Math.PI * 0.2, Math.PI * 1.8);
        ctx.stroke();
      }
      break;
    }
    default: {
      // بلازما
      ctx.fillStyle = '#1f2937';
      roundRect(ctx, 14, -4, 24, 8, 3);
      ctx.fill();
      ctx.fillStyle = glow || '#22d3ee';
      ctx.fillRect(34, -2.5, 9, 5);
      ctx.shadowColor = glow || '#22d3ee';
      ctx.shadowBlur = 6;
      ctx.fillRect(40, -1.5, 5, 3);
      ctx.shadowBlur = 0;
      break;
    }
  }
}

function drawHair(ctx, hair, time, aim) {
  ctx.save();
  ctx.fillStyle = hair.color;
  if (hair.style === 0) {
    ctx.beginPath();
    ctx.arc(0, -20, 13.5, Math.PI * 1.02, Math.PI * 1.98);
    ctx.lineTo(12, -24);
    ctx.lineTo(-12, -24);
    ctx.closePath();
    ctx.fill();
  } else if (hair.style === 1) {
    ctx.beginPath();
    ctx.arc(0, -19, 14, Math.PI, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(-12, -22, 4, 9, -0.5, 0, Math.PI * 2);
    ctx.ellipse(12, -22, 4, 9, 0.5, 0, Math.PI * 2);
    ctx.fill();
  } else if (hair.style === 3) {
    // حلاقة تقنية
    ctx.beginPath();
    ctx.arc(0, -20, 13.2, Math.PI * 1.04, Math.PI * 1.96);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    ctx.fillRect(-13, -22, 26, 1.6);
  } else if (hair.style === 4) {
    // كيرلي
    for (let i = -2; i <= 2; i++) {
      ctx.beginPath();
      ctx.arc(i * 6, -25 - Math.abs(i) * 1.5, 5.4, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (hair.style === 5) {
    // ذيل حصان
    ctx.beginPath();
    ctx.arc(0, -20, 13.6, Math.PI * 1.02, Math.PI * 1.98);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(-15, -16 + Math.sin(time * 3) * 2, 4.5, 12, -0.5, 0, Math.PI * 2);
    ctx.fill();
  } else if (hair.style === 6) {
    // موهوك
    ctx.beginPath();
    ctx.moveTo(-3, -30);
    ctx.quadraticCurveTo(0, -42, 3, -30);
    ctx.lineTo(2, -22);
    ctx.lineTo(-2, -22);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.arc(0, -20, 12.5, Math.PI * 1.08, Math.PI * 1.92);
    ctx.fill();
  } else {
    ctx.beginPath();
    ctx.arc(0, -20, 14.5, Math.PI * 1.05, Math.PI * 1.95);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(-14, -20);
    ctx.quadraticCurveTo(-22, -8 + Math.sin(time * 3) * 2, -16, 2);
    ctx.quadraticCurveTo(-10, -6, -8, -16);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(14, -20);
    ctx.quadraticCurveTo(22, -8 + Math.sin(time * 3 + 1) * 2, 16, 2);
    ctx.quadraticCurveTo(10, -6, 8, -16);
    ctx.fill();
  }
  ctx.restore();
}

function drawHat(ctx, hat, time) {
  if (!hat || hat.type === 'none') return;
  const c = hat.color;
  ctx.save();
  switch (hat.type) {
    case 'cap':
      ctx.fillStyle = c;
      ctx.beginPath();
      ctx.arc(0, -26, 13, Math.PI, Math.PI * 2);
      ctx.fill();
      ctx.fillRect(-13, -27, 26, 4);
      ctx.fillStyle = 'rgba(255,255,255,0.25)';
      ctx.fillRect(2, -27, 10, 3);
      break;
    case 'crown':
      ctx.fillStyle = c;
      ctx.beginPath();
      ctx.moveTo(-12, -28);
      ctx.lineTo(-12, -38);
      ctx.lineTo(-6, -32);
      ctx.lineTo(0, -40);
      ctx.lineTo(6, -32);
      ctx.lineTo(12, -38);
      ctx.lineTo(12, -28);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#e11d31';
      ctx.beginPath();
      ctx.arc(0, -31, 2.2, 0, Math.PI * 2);
      ctx.fill();
      break;
    case 'phones':
      ctx.strokeStyle = c;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(0, -20, 14, Math.PI * 0.95, Math.PI * 2.05);
      ctx.stroke();
      ctx.fillStyle = c;
      roundRect(ctx, -18, -22, 6, 12, 3);
      ctx.fill();
      roundRect(ctx, 12, -22, 6, 12, 3);
      ctx.fill();
      break;
    case 'halo':
      ctx.strokeStyle = c;
      ctx.lineWidth = 3;
      ctx.globalAlpha = 0.7 + 0.3 * Math.sin(time * 3);
      ctx.beginPath();
      ctx.ellipse(0, -38, 12, 4, 0, 0, Math.PI * 2);
      ctx.stroke();
      break;
    case 'horns':
      ctx.fillStyle = c;
      ctx.beginPath();
      ctx.moveTo(-9, -28);
      ctx.quadraticCurveTo(-16, -40, -8, -36);
      ctx.quadraticCurveTo(-5, -32, -5, -28);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(9, -28);
      ctx.quadraticCurveTo(16, -40, 8, -36);
      ctx.quadraticCurveTo(5, -32, 5, -28);
      ctx.fill();
      break;
    case 'wizard':
      ctx.fillStyle = '#2a1b4d';
      ctx.beginPath();
      ctx.moveTo(-16, -26);
      ctx.lineTo(16, -26);
      ctx.lineTo(2, -48);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = c;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = '#fbbf24';
      ctx.beginPath();
      ctx.arc(-2, -33, 2, 0, Math.PI * 2);
      ctx.fill();
      break;
    case 'helmet':
      ctx.fillStyle = c;
      ctx.beginPath();
      ctx.arc(0, -21, 14.5, Math.PI, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#0b1020';
      roundRect(ctx, -13, -21, 26, 5, 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(56,189,248,0.8)';
      ctx.fillRect(-9, -25, 8, 3);
      break;
    case 'visor':
      ctx.fillStyle = 'rgba(8,14,26,0.9)';
      roundRect(ctx, -14, -24, 28, 9, 4);
      ctx.fill();
      ctx.strokeStyle = c;
      ctx.lineWidth = 1.5;
      roundRect(ctx, -14, -24, 28, 9, 4);
      ctx.stroke();
      ctx.fillStyle = hexA(c, 0.75 + 0.2 * Math.sin(time * 4));
      ctx.fillRect(-10, -21.5, 20, 3);
      break;
    case 'mecha':
      ctx.fillStyle = c;
      ctx.beginPath();
      ctx.moveTo(-15, -19);
      ctx.lineTo(-13, -32);
      ctx.lineTo(-4, -27);
      ctx.lineTo(0, -34);
      ctx.lineTo(4, -27);
      ctx.lineTo(13, -32);
      ctx.lineTo(15, -19);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#0b1020';
      roundRect(ctx, -12, -22, 24, 4, 2);
      ctx.fill();
      break;
    case 'grad':
      ctx.fillStyle = c;
      ctx.beginPath();
      ctx.moveTo(0, -40);
      ctx.lineTo(17, -31);
      ctx.lineTo(0, -22);
      ctx.lineTo(-17, -31);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(13, -29);
      ctx.lineTo(13, -19);
      ctx.stroke();
      ctx.fillStyle = '#fbbf24';
      ctx.beginPath();
      ctx.arc(13, -18, 2, 0, Math.PI * 2);
      ctx.fill();
      break;
    case 'mask':
      ctx.fillStyle = hexA(c, 0.85);
      roundRect(ctx, -11, -22, 22, 12, 6);
      ctx.fill();
      ctx.fillStyle = 'rgba(8,14,26,0.75)';
      ctx.fillRect(-9, -18, 18, 2);
      ctx.fillStyle = '#e2e8f0';
      ctx.fillRect(-6, -21, 2, 1.5);
      ctx.fillRect(4, -21, 2, 1.5);
      break;
    default:
      break;
  }
  ctx.restore();
}

// ---------------- الرصاص والجزيئات ----------------
export function drawBullets(ctx, bullets) {
  ctx.save();
  ctx.lineCap = 'round';
  for (const b of bullets) {
    if (!b.active) continue;
    ctx.strokeStyle = hexA(b.color, 0.28);
    ctx.lineWidth = b.radius * 3.4;
    ctx.beginPath();
    ctx.moveTo(b.px, b.py);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    ctx.strokeStyle = b.color;
    ctx.lineWidth = b.radius * 1.2;
    ctx.beginPath();
    ctx.moveTo(b.px, b.py);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(b.x, b.y, b.radius * 0.55, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

export function drawParticles(ctx, ps) {
  ctx.save();
  for (const p of ps.items) {
    const a = clamp(p.life / p.maxLife, 0, 1);
    ctx.globalAlpha = a;
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.size * (0.4 + a * 0.8), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

export function drawFloating(ctx, ft) {
  ctx.save();
  ctx.textAlign = 'center';
  ctx.direction = 'rtl';
  for (const t of ft.items) {
    const a = clamp(t.life / t.maxLife, 0, 1);
    ctx.globalAlpha = a;
    ctx.font = `800 ${t.size}px ${FONT}`;
    ctx.lineWidth = 4;
    ctx.strokeStyle = 'rgba(2,6,12,0.85)';
    ctx.strokeText(t.text, t.x, t.y);
    ctx.fillStyle = t.color;
    ctx.fillText(t.text, t.x, t.y);
  }
  ctx.restore();
}

// ---------------- البورتريه ----------------
export function drawPortrait(canvas, avatar, time = 0, opts = {}) {
  const ctx = canvas.getContext('2d');
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const cw = canvas.clientWidth || 240;
  const ch = canvas.clientHeight || 280;
  if (canvas.width !== Math.round(cw * dpr) || canvas.height !== Math.round(ch * dpr)) {
    canvas.width = Math.round(cw * dpr);
    canvas.height = Math.round(ch * dpr);
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cw, ch);
  const skin = SKIN_TONES[avatar.skin % SKIN_TONES.length];
  const hair = HAIRS[avatar.hair % HAIRS.length];
  const outfit = OUTFITS[avatar.outfit % OUTFITS.length];
  const hat = HATS[avatar.hat % HATS.length];
  const cx = cw / 2;
  const cy = ch * 0.5;
  const S = Math.min(cw, ch) / 300;
  const breathe = Math.sin(time * 1.4) * 1.5;
  const blink = Math.sin(time * 0.9) > 0.985 ? 0.15 : 1;

  ctx.save();
  ctx.translate(cx, cy + breathe);
  ctx.scale(S, S);

  // هالة خلفية
  const bg = ctx.createRadialGradient(0, -10, 20, 0, 20, 180);
  bg.addColorStop(0, hexA(outfit.color, 0.22));
  bg.addColorStop(1, 'rgba(4,8,16,0)');
  ctx.fillStyle = bg;
  ctx.fillRect(-170, -190, 340, 360);
  if (opts.ring !== false) {
    ctx.strokeStyle = hexA(outfit.color, 0.25);
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 10]);
    ctx.lineDashOffset = -time * 14;
    ctx.beginPath();
    ctx.arc(0, 0, 132, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // الجسم
  ctx.fillStyle = outfit.color;
  ctx.beginPath();
  ctx.moveTo(-86, 150);
  ctx.quadraticCurveTo(-78, 52, -40, 38);
  ctx.quadraticCurveTo(0, 26, 40, 38);
  ctx.quadraticCurveTo(78, 52, 86, 150);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = outfit.accent;
  ctx.lineWidth = 6;
  ctx.stroke();
  // ياقة
  ctx.fillStyle = outfit.accent;
  ctx.beginPath();
  ctx.moveTo(-30, 38);
  ctx.quadraticCurveTo(0, 66, 30, 38);
  ctx.quadraticCurveTo(0, 50, -30, 38);
  ctx.fill();
  // شعار DR
  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  ctx.font = '800 18px Cairo, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('DR', 0, 96);

  // الرقبة
  ctx.fillStyle = skin.color;
  roundRect(ctx, -16, 6, 32, 30, 10);
  ctx.fill();

  // الرأس
  const headY = -36;
  ctx.fillStyle = skin.color;
  ctx.beginPath();
  ctx.ellipse(0, headY, 58, 66, 0, 0, Math.PI * 2);
  ctx.fill();
  // أذن
  ctx.beginPath();
  ctx.ellipse(-58, headY + 8, 10, 16, 0, 0, Math.PI * 2);
  ctx.ellipse(58, headY + 8, 10, 16, 0, 0, Math.PI * 2);
  ctx.fill();

  // شعر خلفي
  ctx.fillStyle = hair.color;
  if (hair.style === 2) {
    ctx.beginPath();
    ctx.ellipse(0, headY - 6, 66, 70, 0, Math.PI * 1.02, Math.PI * 1.98);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(-62, headY);
    ctx.quadraticCurveTo(-78, headY + 70, -52, headY + 86);
    ctx.quadraticCurveTo(-46, headY + 40, -44, headY);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(62, headY);
    ctx.quadraticCurveTo(78, headY + 70, 52, headY + 86);
    ctx.quadraticCurveTo(46, headY + 40, 44, headY);
    ctx.fill();
  }

  // الحاجبان
  ctx.strokeStyle = hair.color;
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-34, headY - 20);
  ctx.quadraticCurveTo(-22, headY - 26, -10, headY - 20);
  ctx.moveTo(34, headY - 20);
  ctx.quadraticCurveTo(22, headY - 26, 10, headY - 20);
  ctx.stroke();

  // العيون
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.ellipse(-21, headY - 4, 10, 12 * blink, 0, 0, Math.PI * 2);
  ctx.ellipse(21, headY - 4, 10, 12 * blink, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#0b1020';
  ctx.beginPath();
  ctx.arc(-20, headY - 3, 5.4 * Math.min(1, blink + 0.08), 0, Math.PI * 2);
  ctx.arc(22, headY - 3, 5.4 * Math.min(1, blink + 0.08), 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.beginPath();
  ctx.arc(-22, headY - 6, 1.7, 0, Math.PI * 2);
  ctx.arc(20, headY - 6, 1.7, 0, Math.PI * 2);
  ctx.fill();

  // الأنف
  ctx.strokeStyle = 'rgba(90,50,30,0.45)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(0, headY + 6);
  ctx.quadraticCurveTo(-4, headY + 18, 2, headY + 20);
  ctx.stroke();
  // الفم
  ctx.strokeStyle = 'rgba(120,40,45,0.85)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(-15, headY + 38);
  ctx.quadraticCurveTo(0, headY + 48, 16, headY + 37);
  ctx.stroke();

  // شعر أمامي
  ctx.fillStyle = hair.color;
  if (hair.style === 0) {
    ctx.beginPath();
    ctx.ellipse(0, headY - 34, 60, 40, 0, Math.PI, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(-58, headY - 34);
    ctx.quadraticCurveTo(-30, headY - 52, 10, headY - 46);
    ctx.quadraticCurveTo(-10, headY - 24, -58, headY - 12);
    ctx.fill();
  } else if (hair.style === 1) {
    ctx.beginPath();
    ctx.ellipse(0, headY - 32, 62, 42, 0, Math.PI * 1.05, Math.PI * 1.95);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(0, headY - 74);
    ctx.quadraticCurveTo(54, headY - 56, 46, headY - 16);
    ctx.quadraticCurveTo(30, headY - 44, 4, headY - 50);
    ctx.fill();
  } else if (hair.style === 3) {
    ctx.beginPath();
    ctx.ellipse(0, headY - 34, 60, 34, 0, Math.PI, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.16)';
    ctx.fillRect(-58, headY - 40, 116, 4);
  } else if (hair.style === 4) {
    for (let i = -3; i <= 3; i++) {
      ctx.beginPath();
      ctx.arc(i * 18, headY - 56 - Math.abs(i) * 4, 17, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (hair.style === 5) {
    ctx.beginPath();
    ctx.ellipse(0, headY - 34, 61, 38, 0, Math.PI * 1.02, Math.PI * 1.98);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(-64, headY + 14, 17, 44, -0.4, 0, Math.PI * 2);
    ctx.fill();
  } else if (hair.style === 6) {
    ctx.beginPath();
    ctx.moveTo(-18, headY - 64);
    ctx.quadraticCurveTo(0, headY - 108, 18, headY - 64);
    ctx.lineTo(12, headY - 44);
    ctx.lineTo(-12, headY - 44);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(0, headY - 34, 58, 34, 0, Math.PI * 1.04, Math.PI * 1.96);
    ctx.fill();
  } else {
    ctx.beginPath();
    ctx.ellipse(0, headY - 30, 63, 44, 0, Math.PI, Math.PI * 2);
    ctx.fill();
  }

  // القبعة
  drawPortraitHat(ctx, hat, headY, time);

  ctx.restore();
}

function drawPortraitHat(ctx, hat, headY, time) {
  if (!hat || hat.type === 'none') return;
  const c = hat.color;
  ctx.save();
  switch (hat.type) {
    case 'cap':
      ctx.fillStyle = c;
      ctx.beginPath();
      ctx.ellipse(0, headY - 56, 64, 40, 0, Math.PI, Math.PI * 2);
      ctx.fill();
      ctx.fillRect(-64, headY - 60, 128, 12);
      ctx.fillStyle = 'rgba(255,255,255,0.3)';
      ctx.fillRect(10, headY - 60, 30, 8);
      break;
    case 'crown':
      ctx.fillStyle = c;
      ctx.beginPath();
      ctx.moveTo(-54, headY - 54);
      ctx.lineTo(-54, headY - 96);
      ctx.lineTo(-28, headY - 72);
      ctx.lineTo(0, headY - 102);
      ctx.lineTo(28, headY - 72);
      ctx.lineTo(54, headY - 96);
      ctx.lineTo(54, headY - 54);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#e11d31';
      ctx.beginPath();
      ctx.arc(0, headY - 72, 6, 0, Math.PI * 2);
      ctx.fill();
      break;
    case 'phones':
      ctx.strokeStyle = c;
      ctx.lineWidth = 12;
      ctx.beginPath();
      ctx.arc(0, headY, 66, Math.PI * 0.93, Math.PI * 2.07);
      ctx.stroke();
      ctx.fillStyle = c;
      roundRect(ctx, -82, headY - 18, 20, 46, 9);
      ctx.fill();
      roundRect(ctx, 62, headY - 18, 20, 46, 9);
      ctx.fill();
      break;
    case 'halo':
      ctx.strokeStyle = c;
      ctx.lineWidth = 8;
      ctx.globalAlpha = 0.75 + 0.25 * Math.sin(time * 3);
      ctx.beginPath();
      ctx.ellipse(0, headY - 108, 44, 13, 0, 0, Math.PI * 2);
      ctx.stroke();
      break;
    case 'horns':
      ctx.fillStyle = c;
      ctx.beginPath();
      ctx.moveTo(-44, headY - 56);
      ctx.quadraticCurveTo(-70, headY - 104, -40, headY - 84);
      ctx.quadraticCurveTo(-30, headY - 70, -30, headY - 56);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(44, headY - 56);
      ctx.quadraticCurveTo(70, headY - 104, 40, headY - 84);
      ctx.quadraticCurveTo(30, headY - 70, 30, headY - 56);
      ctx.fill();
      break;
    case 'wizard':
      ctx.fillStyle = '#2a1b4d';
      ctx.beginPath();
      ctx.moveTo(-62, headY - 52);
      ctx.lineTo(62, headY - 52);
      ctx.quadraticCurveTo(30, headY - 130, 4, headY - 170);
      ctx.quadraticCurveTo(6, headY - 110, -62, headY - 52);
      ctx.fill();
      ctx.strokeStyle = c;
      ctx.lineWidth = 4;
      ctx.stroke();
      ctx.fillStyle = '#fbbf24';
      ctx.beginPath();
      ctx.arc(-4, headY - 78, 7, 0, Math.PI * 2);
      ctx.fill();
      break;
    case 'helmet':
      ctx.fillStyle = c;
      ctx.beginPath();
      ctx.ellipse(0, headY - 18, 64, 62, 0, Math.PI, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#0b1020';
      roundRect(ctx, -62, headY - 34, 124, 18, 6);
      ctx.fill();
      ctx.fillStyle = 'rgba(56,189,248,0.85)';
      ctx.fillRect(-40, headY - 50, 34, 8);
      break;
    case 'visor':
      ctx.fillStyle = 'rgba(8,14,26,0.92)';
      roundRect(ctx, -62, headY - 30, 124, 34, 12);
      ctx.fill();
      ctx.strokeStyle = c;
      ctx.lineWidth = 3;
      roundRect(ctx, -62, headY - 30, 124, 34, 12);
      ctx.stroke();
      ctx.fillStyle = hexA(c, 0.75 + 0.2 * Math.sin(time * 4));
      ctx.fillRect(-48, headY - 20, 96, 12);
      break;
    case 'mecha':
      ctx.fillStyle = c;
      ctx.beginPath();
      ctx.moveTo(-62, headY - 6);
      ctx.lineTo(-56, headY - 72);
      ctx.lineTo(-18, headY - 50);
      ctx.lineTo(0, headY - 84);
      ctx.lineTo(18, headY - 50);
      ctx.lineTo(56, headY - 72);
      ctx.lineTo(62, headY - 6);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#0b1020';
      roundRect(ctx, -54, headY - 30, 108, 14, 6);
      ctx.fill();
      break;
    case 'grad':
      ctx.fillStyle = c;
      ctx.beginPath();
      ctx.moveTo(0, headY - 96);
      ctx.lineTo(72, headY - 58);
      ctx.lineTo(0, headY - 20);
      ctx.lineTo(-72, headY - 58);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(56, headY - 52);
      ctx.lineTo(56, headY - 12);
      ctx.stroke();
      ctx.fillStyle = '#fbbf24';
      ctx.beginPath();
      ctx.arc(56, headY - 8, 6, 0, Math.PI * 2);
      ctx.fill();
      break;
    case 'mask':
      ctx.fillStyle = hexA(c, 0.9);
      roundRect(ctx, -42, headY - 10, 84, 44, 18);
      ctx.fill();
      ctx.fillStyle = 'rgba(8,14,26,0.7)';
      ctx.fillRect(-32, headY + 2, 64, 6);
      ctx.fillStyle = '#e2e8f0';
      ctx.fillRect(-20, headY - 6, 6, 3);
      ctx.fillRect(14, headY - 6, 6, 3);
      break;
    default:
      break;
  }
  ctx.restore();
}

// ---------------- الميني ماب ----------------
export function drawMinimap(canvas, world, state, time) {
  const ctx = canvas.getContext('2d');
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const cw = canvas.clientWidth || 170;
  const ch = canvas.clientHeight || 120;
  if (canvas.width !== Math.round(cw * dpr) || canvas.height !== Math.round(ch * dpr)) {
    canvas.width = Math.round(cw * dpr);
    canvas.height = Math.round(ch * dpr);
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cw, ch);
  const sc = Math.min(cw / world.w, ch / world.h);
  const ox = (cw - world.w * sc) / 2;
  const oy = (ch - world.h * sc) / 2;

  ctx.fillStyle = 'rgba(7,13,26,0.94)';
  ctx.fillRect(0, 0, cw, ch);
  ctx.save();
  ctx.translate(ox, oy);
  ctx.scale(sc, sc);

  for (const z of world.zones) {
    ctx.fillStyle = hexA(z.color, 0.2);
    ctx.strokeStyle = hexA(z.color, 0.62);
    ctx.lineWidth = 2.6 / sc;
    if (z.shape === 'circle') {
      ctx.beginPath();
      ctx.arc(z.x, z.y, z.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else {
      roundRect(ctx, z.x, z.y, z.w, z.h, 30);
      ctx.fill();
      ctx.stroke();
    }
  }

  // بوابات المناطق المسوّرة (شرطات مضيئة مكان فتحات السور)
  if (world.gates) {
    ctx.save();
    ctx.lineCap = 'round';
    for (const g of world.gates) {
      const tx = Math.cos(g.angle);
      const ty = Math.sin(g.angle);
      const half = g.width / 2 + 6;
      ctx.strokeStyle = hexA(g.color, 0.7);
      ctx.lineWidth = 6 / sc;
      ctx.beginPath();
      ctx.moveTo(g.x - tx * half, g.y - ty * half);
      ctx.lineTo(g.x + tx * half, g.y + ty * half);
      ctx.stroke();
      ctx.strokeStyle = '#f8fafc';
      ctx.lineWidth = 2.4 / sc;
      ctx.beginPath();
      ctx.moveTo(g.x - tx * half, g.y - ty * half);
      ctx.lineTo(g.x + tx * half, g.y + ty * half);
      ctx.stroke();
    }
    ctx.restore();
  }

  for (const b of state.boxes) {
    if (!b.active) continue;
    ctx.fillStyle = (DIFFICULTY[b.difficulty] || DIFFICULTY.easy).color;
    ctx.beginPath();
    ctx.arc(b.x, b.y, 2.6 / sc, 0, Math.PI * 2);
    ctx.fill();
  }

  if (state.arena && state.arena.active) {
    const z = world.zones.find((q) => q.id === 'arena');
    if (z) {
      ctx.strokeStyle = 'rgba(239,68,68,0.9)';
      ctx.lineWidth = 5 / sc;
      ctx.beginPath();
      ctx.arc(z.x, z.y, state.arena.radius, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  for (const p of state.players) {
    if (!p.alive) continue;
    const self = p.id === state.selfId;
    ctx.fillStyle = self ? '#ffffff' : p.bot ? '#64748b' : '#38bdf8';
    ctx.beginPath();
    ctx.arc(p.x, p.y, (self ? 3.4 : 2.6) / sc, 0, Math.PI * 2);
    ctx.fill();
    if (self) {
      ctx.strokeStyle = '#4fd1e0';
      ctx.lineWidth = 1.1 / sc;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 5.4 / sc, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  ctx.restore();

  // إطار داخلي خفيف يوحّد الميني ماب
  ctx.strokeStyle = 'rgba(255,255,255,0.07)';
  ctx.lineWidth = 1;
  ctx.strokeRect(0.5, 0.5, cw - 1, ch - 1);
}
