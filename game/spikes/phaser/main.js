/* Spike — Phaser 3.90
 * نفس مشهد الـSpike الموحّد (scene.json) مع عرض 3/4، Y-Sorting، ظلال، بوابة بجسيمات.
 * القياسات في window.__spikeMetrics (نفس شكل نسخة Canvas) وwindow.__spikeState.
 */

const $ = (id) => document.getElementById(id);
const TAU = Math.PI * 2;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

const QUESTIONS = [
  { q: 'ما ناتج 7 % 3 في JavaScript؟', options: ['1', '2', '3'], correct: 0 },
  { q: 'أي كلمة تُستخدم لتعريف ثابت في JavaScript؟', options: ['let', 'const', 'var'], correct: 1 },
  { q: 'ما ناتج 2 ** 3؟', options: ['6', '8', '9'], correct: 1 },
  { q: 'ما طول المصفوفة [1, 2, 3]؟', options: ['2', '3', '4'], correct: 1 },
];

const sceneSpec = { props: [], portal: { x: 960, y: 380, r: 92 }, quizBox: { x: 760, y: 760, size: 56 } };

class SpikeScene extends Phaser.Scene {
  constructor() {
    super('spike');
    this.dtList = [];
    this.coins = 0;
    this.time_ = 0;
    this.quizOpen = false;
    this.lastOpenAt = -10;
    this.nearBox = false;
    this.nearPortal = false;
  }

  preload() {
    this.load.json('scene', '../scene.json');
    this.load.image('hero', '../assets/hero-atlas.png');
    this.load.json('heroMeta', '../assets/hero-atlas.json');
  }

  create() {
    const spec = this.cache.json.get('scene') || sceneSpec;
    this.spec = spec;
    const meta = this.cache.json.get('heroMeta');

    if (meta) {
      const tex = this.textures.get('hero');
      for (const [name, f] of Object.entries(meta.frames)) {
        tex.add(name, 0, f.x, f.y, f.w, f.h);
      }
    }

    this.worldW = spec.world.w;
    this.worldH = spec.world.h;

    // أرضية مولّدة مرة واحدة (نفس خوارزمية Canvas)
    this.buildGround(spec);

    // ظلال: texture واحد مخبأ
    this.buildShadow();
    this.buildDot();

    // أغراض مرتبة حسب Y
    this.propsLayer = [];
    for (const p of spec.props) {
      const g = this.add.image(p.x, p.y, this.propTexture(p)).setOrigin(0.5, 1).setDepth(p.y);
      const sh = this.add.image(p.x, p.y - 2, 'shadow').setDepth(p.y - 1);
      sh.setDisplaySize(p.h * 0.68, p.h * 0.26).setAlpha(0.62);
      this.propsLayer.push(g, sh);
    }

    this.buildPortal(spec);
    this.buildQuizBox(spec);

    // البطل
    this.px = spec.start.x;
    this.py = spec.start.y;
    this.dir = 0;
    this.hero = this.add.image(spec.start.x, spec.start.y, 'hero', 'idle_0').setOrigin(0.5, 1);
    this.heroBaseW = this.hero.width;
    this.heroBaseH = this.hero.height;
    this.hero.setScale(spec.hero.scale);
    this.heroShadow = this.add.image(spec.start.x, spec.start.y - 2, 'shadow').setDisplaySize(48, 18).setAlpha(0.7);

    // كاميرا: deadzone + lerp
    const cam = this.cameras.main;
    cam.setBounds(0, 0, this.worldW, this.worldH);
    cam.startFollow(this.hero, true, spec.camera.lerp, spec.camera.lerp);
    cam.setDeadzone(spec.camera.deadzoneX, spec.camera.deadzoneY);
    cam.setZoom(1);

    // إدخال
    this.keys = this.input.keyboard.addKeys({
      up: 'W', down: 'S', left: 'A', right: 'D',
      up2: 'UP', down2: 'DOWN', left2: 'LEFT', right2: 'RIGHT',
      e: 'E', esc: 'ESC',
    });

    // HUD
    $('btn-help').addEventListener('click', () => $('help').classList.remove('hidden'));
    $('help-close').addEventListener('click', () => $('help').classList.add('hidden'));
    $('quiz').addEventListener('click', (e) => { if (e.target === $('quiz')) this.closeQuiz(); });

    // قياس الإطارات
    this.lastT = performance.now();
    this.game.events.on('postrender', () => {
      const now = performance.now();
      const dt = now - this.lastT;
      this.lastT = now;
      this.dtList.push(dt);
      if (this.dtList.length > 2400) this.dtList.shift();
    });

    window.__spikeMetrics = () => this.metrics();
    window.__spikeReset = () => { this.dtList.length = 0; };
    window.__spikeState = () => ({
      hero: { x: this.px, y: this.py, dir: this.dir || 0, moving: this.moving || false, pose: this.moving ? 'walk' : 'idle' },
      camera: { x: this.cameras.main.scrollX, y: this.cameras.main.scrollY },
      view: { w: this.scale.width, h: this.scale.height, dpr: window.devicePixelRatio || 1 },
      atlas: !!this.textures.exists('hero'),
      atlasFrames: 16,
      coins: this.coins,
      quizOpen: this.quizOpen,
    });
  }

  buildGround(spec) {
    const tile = spec.world.tile;
    const cols = Math.ceil(spec.world.w / tile);
    const rows = Math.ceil(spec.world.h / tile);
    const rt = this.add.renderTexture(0, 0, spec.world.w, spec.world.h).setOrigin(0, 0).setDepth(-10);
    rt.beginDraw();
    const g = this.make.graphics({ x: 0, y: 0, add: false });
    for (let gy = 0; gy < rows; gy++) {
      for (let gx = 0; gx < cols; gx++) {
        const n = hash2(gx, gy);
        const px = gx * tile;
        const py = gy * tile;
        const path = Math.abs(px + tile / 2 - spec.portal.x) < 120;
        const color = path ? (n > 0.5 ? 0x245c42 : 0x225639) : (n > 0.55 ? 0x173c2c : 0x1b4633);
        g.fillStyle(color, 1);
        g.fillRect(px, py, tile + 1, tile + 1);
        g.lineStyle(1, 0x000000, 0.1);
        g.strokeRect(px + 0.5, py + 0.5, tile - 1, tile - 1);
      }
    }
    g.lineStyle(6, 0x34d399, 0.35);
    g.strokeRect(3, 3, spec.world.w - 6, spec.world.h - 6);
    rt.batchDraw(g);
    rt.endDraw();
    g.destroy();
  }

  buildShadow() {
    const c = this.textures.createCanvas('shadow', 128, 64);
    const ctx = c.getContext();
    ctx.translate(64, 32);
    ctx.scale(1, 0.5);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 64);
    g.addColorStop(0, 'rgba(0,0,0,0.9)');
    g.addColorStop(0.6, 'rgba(0,0,0,0.45)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, 64, 0, TAU);
    ctx.fill();
    c.refresh();
  }

  buildDot() {
    const c = this.textures.createCanvas('dot', 8, 8);
    const ctx = c.getContext();
    const g = ctx.createRadialGradient(4, 4, 0, 4, 4, 4);
    g.addColorStop(0, 'rgba(167,243,208,1)');
    g.addColorStop(1, 'rgba(167,243,208,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(4, 4, 4, 0, TAU);
    ctx.fill();
    c.refresh();
  }

  propTexture(p) {
    const key = `prop-${p.kind}-${p.h}`;
    if (this.textures.exists(key)) return key;
    const w = Math.round(p.h * 1.3);
    const h = Math.round(p.h * 1.2);
    const c = this.textures.createCanvas(key, w, h);
    const ctx = c.getContext();
    const cx = w / 2;
    const base = h - 4;
    if (p.kind === 'tree') {
      ctx.fillStyle = '#5b3d24';
      ctx.fillRect(cx - 7, base - p.h * 0.55, 14, p.h * 0.55);
      ctx.strokeStyle = 'rgba(0,0,0,0.18)';
      ctx.strokeRect(cx - 7, base - p.h * 0.55, 14, p.h * 0.55);
      for (const [bx, by, br] of [[cx - 18, base - p.h * 0.72, p.h * 0.3], [cx + 20, base - p.h * 0.7, p.h * 0.27], [cx, base - p.h * 0.92, p.h * 0.32]]) {
        const g = ctx.createRadialGradient(bx - br * 0.3, by - br * 0.4, br * 0.15, bx, by, br);
        g.addColorStop(0, '#2e7a52');
        g.addColorStop(0.7, '#1f5a3b');
        g.addColorStop(1, '#17452d');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(bx, by, br, 0, TAU);
        ctx.fill();
      }
    } else if (p.kind === 'rock') {
      ctx.fillStyle = '#3c4a54';
      ctx.beginPath();
      ctx.moveTo(cx - p.h * 0.55, base);
      ctx.lineTo(cx - p.h * 0.38, base - p.h * 0.62);
      ctx.lineTo(cx - p.h * 0.05, base - p.h * 0.82);
      ctx.lineTo(cx + p.h * 0.34, base - p.h * 0.55);
      ctx.lineTo(cx + p.h * 0.52, base);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgba(15,23,42,0.5)';
      ctx.stroke();
    } else {
      ctx.fillStyle = '#33424c';
      ctx.fillRect(cx - 20, base - p.h, 40, p.h);
      ctx.fillStyle = '#41525e';
      ctx.fillRect(cx - 26, base - p.h - 14, 52, 16);
      ctx.fillRect(cx - 26, base - 12, 52, 14);
      ctx.fillStyle = 'rgba(52,211,153,0.5)';
      ctx.fillRect(cx - 4, base - p.h * 0.6, 8, 8);
    }
    c.refresh();
    return key;
  }

  buildPortal(spec) {
    const { x, y, r } = spec.portal;
    const glow = this.add.graphics().setDepth(y - 2);
    glow.fillStyle(0x34d399, 0.18);
    glow.fillEllipse(x, y - r * 0.35, r * 2.6, r * 1.1);
    this.portalRing = this.add.graphics().setDepth(y - 1);
    this.portalX = x;
    this.portalY = y;
    this.portalR = r;

    // جسيمات Phaser
    this.emitter = this.add.particles(x, y - r * 0.55, 'dot', {
      lifespan: 2200,
      speed: 6,
      scale: { start: 0.9, end: 0 },
      alpha: { start: 0.85, end: 0 },
      frequency: 90,
      blendMode: 'ADD',
      emitZone: {
        type: 'random',
        source: new Phaser.Geom.Ellipse(0, 0, r * 1.2, r * 1.8),
        quantity: 1,
      },
    }).setDepth(y + 1);
  }

  buildQuizBox(spec) {
    const b = spec.quizBox;
    const key = 'quizbox';
    if (!this.textures.exists(key)) {
      const c = this.textures.createCanvas(key, b.size + 8, b.size + 8);
      const ctx = c.getContext();
      const g = ctx.createLinearGradient(4, 4, b.size, b.size);
      g.addColorStop(0, '#fbbf24');
      g.addColorStop(0.55, '#b45309');
      g.addColorStop(1, '#78350f');
      ctx.fillStyle = g;
      ctx.strokeStyle = 'rgba(255,240,200,0.8)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(4, 4, b.size, b.size, 10);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      ctx.fillRect(11, 11, b.size - 14, 5);
      c.refresh();
    }
    this.boxImg = this.add.image(b.x, b.y, key).setOrigin(0.5, 1).setDepth(b.y);
    this.boxShadow = this.add.image(b.x, b.y - 2, 'shadow').setDisplaySize(b.size * 1.4, b.size * 0.5).setAlpha(0.6).setDepth(b.y - 1);
    this.boxBaseY = b.y;
  }

  update(time, delta) {
    this.time_ += delta / 1000;
    const k = this.keys;
    let dx = 0;
    let dy = 0;
    if (k.left.isDown || k.left2.isDown) dx -= 1;
    if (k.right.isDown || k.right2.isDown) dx += 1;
    if (k.up.isDown || k.up2.isDown) dy -= 1;
    if (k.down.isDown || k.down2.isDown) dy += 1;
    if (dx && dy) { dx *= 0.7071; dy *= 0.7071; }

    const speed = 260;
    const dt = delta / 1000;
    this.px = clamp(this.px + dx * speed * dt, 30, this.worldW - 30);
    this.py = clamp(this.py + dy * speed * dt, 30, this.worldH - 30);
    this.moving = !!(dx || dy);

    if (this.moving) {
      const a = Math.atan2(dx, dy);
      this.dir = ((Math.round(a / (Math.PI / 4)) % 8) + 8) % 8;
    }

    const pose = this.moving ? 'walk' : 'idle';
    const frame = `${pose}_${this.dir || 0}`;
    if (this.hero.frame.name !== frame && this.textures.get('hero').has(frame)) this.hero.setFrame(frame);

    const bob = this.moving ? Math.sin(this.time_ * 12) * 2 : Math.sin(this.time_ * 2.2) * 1.2;
    this.hero.setPosition(this.px, this.py - bob);
    this.hero.setDepth(this.py);
    this.heroShadow.setPosition(this.px, this.py - 1).setDepth(this.py - 1);

    // البوابة
    const t = this.time_;
    const pulse = 1 + Math.sin(t * 2.2) * 0.04;
    const r = this.portalR;
    this.portalRing.clear();
    this.portalRing.lineStyle(7, 0x34d399, 0.85);
    this.portalRing.strokeEllipse(this.portalX, this.portalY - r * 0.55, r * 1.24 * pulse, r * 1.9 * pulse);
    this.portalRing.lineStyle(2.5, 0xa7f3d0, 0.8);
    this.portalRing.strokeEllipse(this.portalX, this.portalY - r * 0.55, r * 0.96 * pulse, r * 1.6 * pulse);
    this.emitter.setDepth(this.portalY + 1);

    // صندوق السؤال
    const b = this.spec.quizBox;
    this.boxImg.y = this.boxBaseY + Math.sin(t * 2.4) * 3;

    // القرب
    this.nearBox = Math.hypot(this.hero.x - b.x, this.hero.y - b.y) < 90;
    this.nearPortal = Math.hypot(this.hero.x - this.portalX, this.hero.y - this.portalY) < r + 60;
    if (this.nearBox && !this.quizOpen && this.time_ - this.lastOpenAt > 2.5) this.openQuiz();

    // HUD
    $('coins').textContent = String(this.coins);
    const m = this.metrics();
    $('fps').textContent = m.fps.toFixed(0);
    const hint = this.nearBox
      ? 'اقتربت من الصندوق — أجب لتكسب كوينز'
      : this.nearPortal
        ? 'البوابة تهتز: اجمع الرونيات الثلاث لفتحها'
        : 'WASD / الأسهم للحركة · اقترب من الصندوق الذهبي لفتح سؤال';
    if ($('hint').textContent !== hint) $('hint').textContent = hint;

    if (Phaser.Input.Keyboard.JustDown(k.e) && this.nearPortal) this.toast('البوابة تحتاج 3 رونيات — قريبًا');
    if (Phaser.Input.Keyboard.JustDown(k.esc)) this.closeQuiz();
  }

  metrics() {
    const arr = this.dtList;
    if (!arr.length) return { fps: 0, p99: 0, frames: 0, avg: 0 };
    const sorted = [...arr].sort((a, b) => a - b);
    const sum = arr.reduce((a, b) => a + b, 0);
    const avg = sum / arr.length;
    return { fps: 1000 / avg, p99: sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.99))], frames: arr.length, avg };
  }

  openQuiz() {
    if (this.quizOpen) return;
    const q = QUESTIONS[Math.floor(Math.random() * QUESTIONS.length)];
    this.quizOpen = true;
    this.lastOpenAt = this.time_;
    $('quiz-text').textContent = q.q;
    $('quiz-feedback').textContent = '';
    const box = $('quiz-options');
    box.innerHTML = '';
    q.options.forEach((opt, i) => {
      const b = document.createElement('button');
      b.textContent = opt;
      b.addEventListener('click', () => this.answerQuiz(b, i === q.correct, q));
      box.appendChild(b);
    });
    $('quiz').classList.remove('hidden');
  }

  answerQuiz(btn, correct, q) {
    const buttons = [...$('quiz-options').querySelectorAll('button')];
    buttons.forEach((b) => { b.disabled = true; });
    if (correct) {
      btn.classList.add('right');
      this.coins += 10;
      $('quiz-feedback').textContent = 'إجابة صحيحة! +10 كوينز';
      $('coins').textContent = String(this.coins);
      this.toast('+10 كوينز');
    } else {
      btn.classList.add('wrong');
      buttons[q.correct]?.classList.add('right');
      $('quiz-feedback').textContent = 'ليست صحيحة — الإجابة الصحيحة مظللة.';
    }
    setTimeout(() => this.closeQuiz(), 900);
  }

  closeQuiz() {
    if (!this.quizOpen) return;
    this.quizOpen = false;
    $('quiz').classList.add('hidden');
    this.hero.y -= 10;
    this.lastOpenAt = this.time_;
  }

  toast(text) {
    const el = $('toast');
    el.textContent = text;
    el.classList.remove('hidden');
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => el.classList.add('hidden'), 1200);
  }
}

function hash2(x, y) {
  let n = x * 374761393 + y * 668265263;
  n = (n ^ (n >> 13)) * 1274126177;
  return ((n ^ (n >> 16)) >>> 0) / 4294967295;
}

const forcedDpr = Number(new URLSearchParams(location.search).get('dpr')) || 0;
const game = new Phaser.Game({
  type: Phaser.AUTO,
  parent: 'game',
  backgroundColor: '#07131a',
  resolution: forcedDpr || window.devicePixelRatio || 1,
  scale: {
    mode: Phaser.Scale.RESIZE,
    width: window.innerWidth,
    height: window.innerHeight,
  },
  render: { antialias: true, roundPixels: true, powerPreference: 'high-performance' },
  scene: SpikeScene,
});
window.__spikeGame = game;
