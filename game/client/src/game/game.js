// قلب اللعبة: الحلقة، الحركة، القتال، الصناديق، الحلبة، الحفظ
import {
  BALANCE,
  REWARDS,
  WEAPONS,
  ABILITIES,
  KITS,
  getKit,
  LOCAL_QUESTIONS,
  SPAWN_POINT,
  STORAGE_KEY,
  OUTFITS,
  TRAILS,
  FREE_WEAPONS,
  FREE_OUTFITS,
  FREE_ABILITY,
} from './config.js';
import { World, createBoxes, ARENA_CENTER } from './world.js';
import {
  Camera,
  drawGround,
  drawFlatProps,
  drawZoneLabels,
  drawPropBlock,
  propSortY,
  isFlatProp,
  drawBox,
  drawPlayer,
  drawBullets,
  drawParticles,
  drawFloating,
  drawMinimap,
} from './render.js';
import { Player, Bullet, ParticleSystem, FloatingTexts, levelFromXp, xpForLevel } from './entities.js';
import { Input } from './input.js';
import { UI } from './ui.js';
import { clamp, angleLerp, rand, pick, fmt, now as realNow } from './utils.js';
import { WebRTCConnectionManager } from '../net/connectionManager.js';
import { GameAuthority } from '../net/authority.js';
import { InterpolationBuffer } from '../net/sync.js';
import { EV, ANIM, MOVE_STATE } from '../net/protocol.js';
import { formatNetLabel, mountNetDiagnostics, netStatusDetails } from '../net/diagnostics.js';

const REWARD_TABLE = {
  easy: { lp: 10, kp: 10, coins: 4, xp: 12 },
  medium: { lp: 12, kp: 16, coins: 6, xp: 18 },
  hard: { lp: 15, kp: 25, coins: 10, xp: 28 },
};

export class Game {
  constructor({ canvas, profile, audio, onLeave, onProfile, net = null }) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.audio = audio;
    this.onLeave = onLeave;
    this.onProfile = onProfile;
    this.profile = profile;
    // إعدادات الوضع أونلاين (null = لعب فردي محلي)
    this.netCfg = net;
    this.net = null;
    this.authority = new GameAuthority(this, null);
    this.netStatus = null;
    /** @type {Map<string, Player>} لاعبون بعيدون (P2P) */
    this.remotePlayers = new Map();
    this.remoteBuffers = new Map();
    this.remoteAnim = new Map();
    this._netDisp = null;
    // مرجع تشخيصي للاختبار/الكونسول (window.__game.remotePlayers ...)
    if (typeof window !== 'undefined') window.__game = this;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.vw = 1280;
    this.vh = 720;
    this.time = 0;
    this.pauses = new Set();
    this.running = false;
    this.lastFrame = 0;
    this.raf = 0;
    this.hudAcc = 0;
    this.mapAcc = 0;
    this.saveAcc = 0;
    this.toastCooldowns = {};

    this.world = new World();
    this.camera = new Camera();
    this.particles = new ParticleSystem(360);
    this.floating = new FloatingTexts(48);
    this.bullets = Array.from({ length: 80 }, () => new Bullet());
    this.bulletSeq = 0;

    const today = new Date().toISOString().slice(0, 10);
    const savedKit = profile.kit && KITS.some((k) => k.id === profile.kit) ? profile.kit : 'nova';
    const starterKit = getKit(savedKit);
    const unlockedKits = Array.isArray(profile.unlockedKits)
      ? profile.unlockedKits.filter((id) => KITS.some((k) => k.id === id))
      : ['nova'];
    if (!unlockedKits.includes('nova')) unlockedKits.push('nova');
    if (!unlockedKits.includes(savedKit)) unlockedKits.push(savedKit);
    const unlocked = Array.isArray(profile.unlockedWeapons)
      ? profile.unlockedWeapons.filter((i) => Number.isInteger(i) && i >= 0 && i < WEAPONS.length)
      : [...FREE_WEAPONS];
    for (const free of FREE_WEAPONS) if (!unlocked.includes(free)) unlocked.push(free);
    const startWeapon =
      Number.isInteger(profile.weapon) && unlocked.includes(profile.weapon)
        ? profile.weapon
        : unlocked.includes(starterKit.weapon)
          ? starterKit.weapon
          : FREE_WEAPONS[0];
    const unlockedOutfits = Array.isArray(profile.unlockedOutfits)
      ? profile.unlockedOutfits.filter((i) => Number.isInteger(i) && i >= 0 && i < OUTFITS.length)
      : [...FREE_OUTFITS];
    for (const free of FREE_OUTFITS) if (!unlockedOutfits.includes(free)) unlockedOutfits.push(free);
    const avatar = { ...(profile.avatar || {}) };
    if (!unlockedOutfits.includes(avatar.outfit)) avatar.outfit = FREE_OUTFITS[0];
    const unlockedAbilities = Array.isArray(profile.unlockedAbilities)
      ? profile.unlockedAbilities.filter((id) => ABILITIES[id] && id !== 'dash')
      : [starterKit.ability, FREE_ABILITY].filter((id) => ABILITIES[id] && id !== 'dash');
    if (!unlockedAbilities.length) unlockedAbilities.push(FREE_ABILITY);
    if (!unlockedAbilities.includes(FREE_ABILITY)) unlockedAbilities.push(FREE_ABILITY);
    if (!Array.isArray(profile.unlockedKits)) {
      if (!unlockedOutfits.includes(starterKit.avatar.outfit)) unlockedOutfits.push(starterKit.avatar.outfit);
      if (!unlockedAbilities.includes(starterKit.ability)) unlockedAbilities.push(starterKit.ability);
    }
    let abilityId = profile.abilityId;
    if (!abilityId || abilityId === 'dash' || !unlockedAbilities.includes(abilityId)) {
      abilityId = unlockedAbilities.includes(starterKit.ability) ? starterKit.ability : FREE_ABILITY;
    }
    this.player = new Player({
      id: 'me',
      name: profile.name || 'طالب',
      avatar,
      lp: profile.lp || 0,
      kp: 0,
      bank: profile.bank || 0,
      coins: profile.coins || 0,
      xp: profile.xp || 0,
      kills: profile.kills || 0,
      deaths: profile.deaths || 0,
      correct: profile.correct || 0,
      wrong: profile.wrong || 0,
      level: levelFromXp(profile.xp || 0),
      lpToday: profile.lpDay === today ? profile.lpToday || 0 : 0,
      lpDay: today,
      protectionUntil: BALANCE.newbieSeconds,
      lastVictims: profile.lastVictims || {},
      kit: starterKit.id,
      weapon: startWeapon,
      abilityId,
      x: SPAWN_POINT.x,
      y: SPAWN_POINT.y,
    });
    this.player.unlockedWeapons = unlocked;
    this.player.unlockedKits = [...new Set(unlockedKits)];
    this.player.unlockedOutfits = [...new Set(unlockedOutfits)];
    this.player.unlockedAbilities = [...new Set(unlockedAbilities)];
    this.player.level = levelFromXp(this.player.xp);
    this.player.trailColor = (TRAILS[this.player.avatar.trail] || TRAILS[0]).color;
    this.player.boxCooldownUntil = 0;

    // اللعبة للطلاب فقط — بدون بوتات؛ اللاعب المحلي هو اللاعب الوحيد.
    this.players = [this.player];
    this.selfId = this.player.id;
    this.boxes = createBoxes();
    this.recentQuestions = [];
    this.activeBox = null;
    this.quizOpen = false;

    this.arena = {
      active: false,
      nextAt: 90, // أول حدث بعد 90 ثانية للتجربة، ثم كل 30 دقيقة
      remaining: 0,
      duration: BALANCE.arenaDuration,
      radius: BALANCE.arenaRadiusMax,
      participants: new Set(),
      lastTick: 0,
      lastDamage: 0,
      winner: null,
    };

    this.interactTarget = null;
    this.deathShown = false;
    this.lastPvpAt = -999;

    this.input = new Input(canvas, {
      onKey: (k) => {
        if (k === 'escape') {
          if (this.ui.el.chat.classList.contains('hidden') === false) this.ui.toggleChat(false);
          else if (!this.ui.el.panel.classList.contains('hidden')) this.ui.closePanel();
          else if (!this.ui.el.quiz.classList.contains('hidden')) {
            /* السؤال إجباري */
          }
        }
        if (k === 'm') {
          const m = this.audio.toggle();
          const b = document.getElementById('btn-mute');
          if (b) b.textContent = m ? '🔇' : '🔊';
        }
      },
    });
    this.ui = new UI(this);

    this._resize = () => this.resize();
    window.addEventListener('resize', this._resize);
    this.resize();
    this.audio.ensure();
  }

  resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.vw = w;
    this.vh = h;
    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(h * this.dpr);
    this.canvas.style.width = w + 'px';
    this.canvas.style.height = h + 'px';
    this.camera.resize(w, h);
    this._vig = null;
  }

  // ------------------------------------------------------------
  start() {
    if (this.running) return;
    this.running = true;
    this.lastFrame = performance.now();
    this.ui.show();
    this.ui.toast(`أهلًا ${this.player.name} — ابدأ بفتح صناديق الأسئلة`, 'info', 3600);
    this.initNet();
    this.camera.x = this.player.x;
    this.camera.y = this.player.y;
    this.loop = (t) => {
      if (!this.running) return;
      const dt = clamp((t - this.lastFrame) / 1000, 0, 0.05);
      this.lastFrame = t;
      if (!this.paused) this.update(dt);
      this.render();
      this.updateHud(dt);
      this.raf = requestAnimationFrame(this.loop);
    };
    this.raf = requestAnimationFrame(this.loop);
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this.raf);
    this.input.dispose();
    window.removeEventListener('resize', this._resize);
    if (this.net) {
      try { this.net.stop(); } catch { /* ignore */ }
      this.net = null;
    }
    this.authority.active = false;
    this.authority.net = null;
    if (typeof this._netDisp === 'function') {
      try { this._netDisp(); } catch { /* ignore */ }
      this._netDisp = null;
    }
    if (typeof window !== 'undefined' && window.__net) window.__net = null;
    if (typeof window !== 'undefined' && window.__game === this) window.__game = null;
    this.remotePlayers.clear();
    this.remoteBuffers.clear();
    this.remoteAnim.clear();
    this.ui.hide();
    this.ui.hideQuiz();
    this.ui.closePanel();
    this.ui.hideDeath();
  }

  // ------------------------------------------------------------
  // شبكة P2P (اختيارية): اللاعبون القريبون يتصلون مباشرة والحركة تمشي بينهم.
  // ------------------------------------------------------------
  initNet() {
    const cfg = this.netCfg;
    if (!cfg || !cfg.token || this.net || typeof RTCPeerConnection === 'undefined') return;
    this.authority = new GameAuthority(this, null);
    this.net = new WebRTCConnectionManager({
      room: cfg.room || 'main',
      token: cfg.token,
      iceServers: cfg.iceServers || [],
      authority: true,
      localProfile: {
        name: this.player.name,
        avatar: this.player.avatar,
        level: this.player.level,
        weapon: this.player.weapon,
        kit: this.player.kit,
      },
      onRemoteMove: (peerId, sample) => this.applyRemoteSample(peerId, sample),
      onRemoteEvent: (peerId, msg) => this.onRemoteEvent(peerId, msg),
      // خروج peer من المجموعة القريبة لا يعني خروجه من الغرفة:
      // الحذف النهائي بيجي فقط من رسالة 'leave' بتاعة السيرفر.
      onRemoteGone: (peerId) => {
        if (!this.authority.isActive) this.removeRemotePlayer(peerId);
      },
      onGameMessage: (msg) => this.authority.onMessage(msg),
      onStatus: (s) => {
        this.netStatus = s;
      },
    });
    this.authority.net = this.net;
    this.net.start();
    if (typeof window !== 'undefined') {
      window.__net = this.net;
      this._netDisp = mountNetDiagnostics(this.net);
    }
  }

  syncNetProfile() {
    if (!this.net) return;
    const p = this.player;
    this.net.setLocalProfile({
      name: p.name,
      avatar: p.avatar,
      level: p.level,
      weapon: p.weapon,
      kit: p.kit,
    });
  }

  ensureRemotePlayer(peerId, profile = {}) {
    let p = this.remotePlayers.get(peerId);
    if (!p) {
      p = new Player({
        id: peerId,
        name: profile.name || 'لاعب',
        avatar: profile.avatar || {},
        level: profile.level || 1,
        weapon: profile.weapon || 0,
        x: this.player.x,
        y: this.player.y,
      });
      p.remote = true;
      p.respawnAt = 0;
      p.protectionUntil = 0;
      p.immunityUntil = 0;
      p.trailColor = (TRAILS[p.avatar.trail] || TRAILS[0]).color;
      this.remotePlayers.set(peerId, p);
      this.remoteBuffers.set(peerId, new InterpolationBuffer({ delayMs: 100 }));
      this.remoteAnim.set(peerId, { anim: 0, move: 0 });
      this.players.push(p);
    } else {
      if (profile.name) p.name = String(profile.name).slice(0, 24);
      if (profile.avatar) p.avatar = { ...p.avatar, ...profile.avatar };
      if (profile.level) p.level = profile.level | 0;
      if (profile.weapon != null) p.weapon = profile.weapon | 0;
      if (profile.kit) p.kit = profile.kit;
      p.trailColor = (TRAILS[p.avatar.trail] || TRAILS[0]).color;
    }
    return p;
  }

  removeRemotePlayer(peerId) {
    const p = this.remotePlayers.get(peerId);
    if (!p) return;
    this.remotePlayers.delete(peerId);
    this.remoteBuffers.delete(peerId);
    this.remoteAnim.delete(peerId);
    this.players = this.players.filter((o) => o !== p);
  }

  applyRemoteSample(peerId, sample) {
    if (!this.remoteBuffers.has(peerId)) this.ensureRemotePlayer(peerId, {});
    const buf = this.remoteBuffers.get(peerId);
    if (!buf) return;
    buf.push(sample);
    const anim = this.remoteAnim.get(peerId);
    if (anim) {
      anim.anim = sample.anim;
      anim.move = sample.move;
    }
  }

  applyRemoteState(p, s) {
    if (!p || !s) return;
    const wasAlive = p.alive;
    const wasHp = p.hp;
    p.alive = !!s.a;
    p.hp = Math.max(0, Number(s.h) || 0);
    p.maxHp = Math.max(1, p.maxHp || 100);
    if (s.w != null) p.weapon = s.w | 0;
    if (p.alive && !wasAlive) {
      // رجع للحياة (أو تعافى من قتل محلي تقديري)
      p.immunityUntil = this.time + 0.8;
      p.vx = p.vy = 0;
      p.trail = [];
    }
    if (!p.alive) {
      p.respawnAt = 0;
      p.vx = p.vy = 0;
      if (wasAlive) {
        this.particles.burst(p.x, p.y, 18, { color: '#ef4444', speed: 190, life: 0.6, size: 4 });
        this.audio.death();
      }
    } else if (wasAlive && p.hp < wasHp - 0.5 && p !== this.player) {
      p.lastHitAt = this.time;
    }
  }

  onRemoteEvent(peerId, msg) {
    if (!msg) return;
    if (msg.t === EV.HELLO) {
      const p = this.ensureRemotePlayer(peerId, msg.p || {});
      if (msg.s) this.applyRemoteState(p, msg.s);
      return;
    }
    if (msg.t === EV.STATE) {
      const p = this.remotePlayers.get(peerId);
      if (p && msg.s) this.applyRemoteState(p, msg.s);
      return;
    }
    if (msg.t === EV.EVENT) {
      const p = this.remotePlayers.get(peerId);
      if (!p) return;
      if (msg.e === 'shoot') {
        const w = WEAPONS[msg.w] || WEAPONS[p.weapon] || WEAPONS[0];
        const a = Number.isFinite(msg.a) ? msg.a : p.aimAngle;
        p.aimAngle = a;
        this.audio.shoot(w.id);
        this.particles.burst(p.x + Math.cos(a) * 30, p.y + Math.sin(a) * 30, 3, {
          color: w.color, speed: 90, life: 0.18, size: 2.5, angle: a,
        });
      } else if (msg.e === 'say' && typeof msg.x === 'string') {
        p.say(msg.x.slice(0, 48), this.time, '#22d3ee');
      } else if (msg.e === 'dash') {
        this.particles.burst(p.x, p.y, 10, { color: '#22d3ee', speed: 90, life: 0.3, size: 4 });
      }
    }
  }

  updateRemotePlayers(dt) {
    if (!this.remotePlayers.size) return;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    for (const [peerId, p] of this.remotePlayers) {
      const buf = this.remoteBuffers.get(peerId);
      // لو P2P توقّف، ما نرجّعش نعرض عينات قديمة فوق موضع السيرفر الخشن.
      const fresh = buf && buf.lastAt && now - buf.lastAt < 1500;
      const s = fresh ? buf.sample(now) : null;
      if (s) {
        const dx = s.x - p.x;
        const dy = s.y - p.y;
        const dist = Math.hypot(dx, dy);
        if (p.alive && dist < 500) {
          const inst = Math.min(900, dist / Math.max(dt, 0.001));
          p.vx = p.vx * 0.7 + (dx / Math.max(dist, 0.001)) * inst * 0.3;
          p.vy = p.vy * 0.7 + (dy / Math.max(dist, 0.001)) * inst * 0.3;
        } else {
          p.vx = 0;
          p.vy = 0;
        }
        p.x = s.x;
        p.y = s.y;
        p.aimAngle = s.angle;
      }
      const spd = Math.hypot(p.vx, p.vy);
      if (p.alive && spd > 25) p.walkPhase += dt * 8;
      if (p.alive && spd > 30) {
        p.trail.push({ x: p.x, y: p.y, t: this.time });
        if (p.trail.length > 18) p.trail.shift();
      }
      if (p.trail.length) {
        const cutoff = this.time - 0.55;
        while (p.trail.length && p.trail[0].t < cutoff) p.trail.shift();
      }
      if (p.chatUntil < this.time) p.chatText = '';
      const anim = this.remoteAnim.get(peerId);
      if (anim) {
        if (anim.anim === ANIM.DASH) p.dashUntil = this.time + 0.2;
        if (anim.anim === ANIM.HURT && p.lastHitAt < this.time - 0.05) p.lastHitAt = this.time;
      }
    }
  }

  updateNet(dt) {
    if (!this.net) return;
    const p = this.player;
    const spd = Math.hypot(p.vx, p.vy);
    const sprinting = !!(this.input && this.input.sprint);
    let anim = ANIM.IDLE;
    let move = MOVE_STATE.IDLE;
    if (!p.alive) {
      anim = ANIM.DEAD;
    } else if (p.dashUntil > this.time) {
      anim = ANIM.DASH;
      move = MOVE_STATE.DASH;
    } else if (p.lastAttackAt && this.time - p.lastAttackAt < 0.25) {
      anim = ANIM.ATTACK;
      move = spd > 25 ? MOVE_STATE.WALK : MOVE_STATE.IDLE;
    } else if (this.time - (p.lastHitAt || -999) < 0.22) {
      anim = ANIM.HURT;
      move = spd > 25 ? MOVE_STATE.WALK : MOVE_STATE.IDLE;
    } else if (spd > 25) {
      anim = sprinting ? ANIM.RUN : ANIM.WALK;
      move = sprinting ? MOVE_STATE.SPRINT : MOVE_STATE.WALK;
    }
    this.net.setLocalState({
      x: p.x, y: p.y, angle: p.aimAngle, move, anim,
      alive: p.alive, hp: p.hp, maxHp: p.maxHp, weapon: p.weapon,
    });
    this.updateRemotePlayers(dt);
  }

  netLabel() {
    if (!this.net) return 'نسخة محلية — لعب فردي للطلاب (بدون بوتات)';
    return formatNetLabel(this.netStatus || this.net.status());
  }

  get paused() {
    return this.pauses.size > 0;
  }
  pauseForQuiz(on) {
    if (on) this.pauses.add('quiz');
    else this.pauses.delete('quiz');
  }
  pauseForPanel(on) {
    if (on) this.pauses.add('panel');
    else this.pauses.delete('panel');
  }

  // ------------------------------------------------------------
  update(dt) {
    this.time += dt;
    const p = this.player;
    p.updateCommon(dt, this.time);

    if (p.alive) this.updatePlayerInput(dt);
    this.updateBullets(dt);
    this.particles.update(dt);
    this.floating.update(dt);
    this.updateBoxes(dt);
    this.updateArena(dt);
    this.updateDeath(dt);
    this.recomputeInteract();
    this.updateNet(dt);

    // كاميرا
    const look = 58;
    this.camera.follow(
      p.x,
      p.y,
      dt,
      Math.cos(p.aimAngle) * look,
      Math.sin(p.aimAngle) * look,
    );

    // حفظ دوري
    this.saveAcc += dt;
    if (this.saveAcc > 4) {
      this.saveAcc = 0;
      this.saveProfile();
    }
  }

  updatePlayerInput(dt) {
    const p = this.player;
    const inp = this.input;
    const mv = inp.moveVector();
    const slowMul = p.slowUntil > this.time ? 0.5 : 1;
    const spd = BALANCE.walkSpeed * (inp.sprint ? BALANCE.sprintMul : 1) * slowMul;
    p.vx = mv.x * spd;
    p.vy = mv.y * spd;
    if (mv.mag > 0.01) {
      const res = this.world.move(p.x, p.y, p.radius, p.vx * dt, p.vy * dt);
      p.x = res.x;
      p.y = res.y;
      p.walkPhase += dt * 8;
      if (p.vx || p.vy) p.angle = Math.atan2(p.vy, p.vx);
    }

    // غبار المشي/الجري خلف الأقدام
    const dustSpd = Math.hypot(p.vx, p.vy);
    if (dustSpd > 40) {
      const topSpeed = BALANCE.walkSpeed * (BALANCE.sprintMul || 1);
      const runF = Math.min(1, dustSpd / (topSpeed || 1));
      p.dustAcc = (p.dustAcc || 0) + dt * (9 + runF * 30);
      const back = Math.atan2(-p.vy, -p.vx);
      while (p.dustAcc >= 1) {
        p.dustAcc -= 1;
        this.particles.spawn(
          p.x + Math.cos(back) * 7 + (Math.random() - 0.5) * 12,
          p.y + 30 + (Math.random() - 0.5) * 5,
          {
            vx: Math.cos(back) * (18 + runF * 46) + (Math.random() - 0.5) * 34,
            vy: Math.sin(back) * (18 + runF * 46) + (Math.random() - 0.5) * 26 - 10,
            life: 0.32 + runF * 0.4,
            size: 1.8 + runF * 3.4,
            color: runF > 0.55 ? 'rgba(206,192,164,0.7)' : 'rgba(168,180,196,0.55)',
            gravity: -6,
            drag: 3.4,
            glow: false,
          },
        );
      }
    } else {
      p.dustAcc = 0;
    }

    // التصويب
    let aim = null;
    const pointerWorld = this.pointerWorld();
    if (pointerWorld) {
      aim = Math.atan2(pointerWorld.y - p.y, pointerWorld.x - p.x);
    } else {
      const target = this.nearestEnemy(p, 720);
      if (target && (inp.isTouch || inp.firing)) {
        aim = Math.atan2(target.y - p.y, target.x - p.x);
      } else if (mv.mag > 0.05) {
        aim = Math.atan2(mv.y, mv.x);
      }
    }
    if (aim != null) {
      p.aimAngle = angleLerp(p.aimAngle, aim, 1 - Math.pow(0.00001, dt));
    }

    const w = inp.consumeWeapon();
    if (w >= 0) this.setWeapon(w);
    if (inp.consumeInteract()) this.interact();
    if (inp.consumeAbility('q')) this.tryDash();
    if (inp.consumeAbility('f')) this.useAbility();
    if (inp.firing) this.playerShoot();
  }

  tryDash() {
    const p = this.player;
    if (!p.alive) return;
    const ab = ABILITIES.dash;
    if (this.time < p.abilityCd.q) return;
    if (p.energy < ab.cost) {
      this.hint('طاقة غير كافية للاندفاع ⚡', 1600);
      return;
    }
    p.energy -= ab.cost;
    p.abilityCd.q = this.time + ab.cooldown;
    p.dashUntil = this.time + 0.28;
    const dist = 250;
    const steps = 10;
    const dx = (Math.cos(p.aimAngle) * dist) / steps;
    const dy = (Math.sin(p.aimAngle) * dist) / steps;
    for (let i = 0; i < steps; i++) {
      const res = this.world.move(p.x, p.y, p.radius, dx, dy);
      p.x = res.x;
      p.y = res.y;
      if (i % 2 === 0) {
        this.particles.burst(p.x, p.y, 1, {
          color: '#22d3ee',
          speed: 40,
          life: 0.3,
          size: 4,
        });
      }
    }
    p.angle = p.aimAngle;
    this.audio.dash ? this.audio.dash() : this.audio.ui();
    this.camera.addShake(0.12);
    if (this.net) {
      this.net.sendEvent('event', { e: 'dash' });
      this.net.noteDash();
    }
  }

  useAbility() {
    const p = this.player;
    if (!p.alive) return;
    const ab = ABILITIES[p.abilityId] || ABILITIES[FREE_ABILITY] || ABILITIES.dash;
    if (this.time < p.abilityCd.f) return;
    if (ab.id === 'heal' && p.hp >= p.maxHp - 0.5) {
      this.hint('صحتك كاملة بالفعل ✚', 1500);
      return;
    }
    if (p.energy < ab.cost) {
      this.hint('طاقة غير كافية للقدرة ⚡', 1600);
      return;
    }
    p.energy -= ab.cost;
    p.abilityCd.f = this.time + ab.cooldown;
    let msg = '';
    if (ab.id === 'shield') {
      p.shieldUntil = this.time + ab.duration;
      msg = `🛡 ${ab.name} — ${Math.round(ab.reduction * 100)}% ضرر لمدة ${ab.duration}ث`;
    } else if (ab.id === 'heal') {
      const before = p.hp;
      p.hp = Math.min(p.maxHp, p.hp + ab.amount);
      msg = `✚ ${ab.name} — استعدت ${Math.round(p.hp - before)} صحة`;
      this.particles.burst(p.x, p.y, 16, { color: '#10b981', speed: 120, life: 0.6, size: 4 });
    } else if (ab.id === 'overcharge') {
      p.overchargeUntil = this.time + ab.duration;
      msg = `⚡ ${ab.name} — +${Math.round((ab.damageMul - 1) * 100)}% ضرر لمدة ${ab.duration}ث`;
    } else if (ab.id === 'slow') {
      p.abilityAuraUntil = this.time + ab.duration;
      let count = 0;
      for (const o of this.players) {
        if (o === p || !o.alive) continue;
        const d = Math.hypot(o.x - p.x, o.y - p.y);
        if (d <= ab.radius) {
          o.slowUntil = Math.max(o.slowUntil, this.time + ab.duration);
          count++;
        }
      }
      msg = `❄ ${ab.name} — أبطأت ${count} خصم لمدة ${ab.duration}ث`;
      this.particles.burst(p.x, p.y, 22, { color: '#38bdf8', speed: 160, life: 0.7, size: 4 });
    }
    p.energy = Math.max(0, p.energy);
    this.audio.levelUp();
    this.ui.toast(msg, 'ok', 2600);
  }

  pointerWorld() {
    const inp = this.input;
    if (inp.isTouch) return null;
    if (!inp.pointer.has) return null;
    if (performance.now() - inp.pointer.lastMove > 2600) return null;
    return this.camera.screenToWorld(inp.pointer.x, inp.pointer.y);
  }

  nearestEnemy(p, range) {
    const zone = this.world.zoneAt(p.x, p.y);
    if (zone && zone.kind === 'safe') return null;
    let best = null;
    let bd = range * range;
    for (const o of this.players) {
      if (o === p || !o.alive) continue;
      if (!o.pvpUnlocked) continue; // لسه مقفول ببوابة PvP → مش هدف
      if (this.time < o.immunityUntil) continue;
      if (o.isProtected(this.time)) continue;
      const oz = this.world.zoneAt(o.x, o.y);
      if (oz && oz.kind === 'safe') continue;
      const d = (o.x - p.x) ** 2 + (o.y - p.y) ** 2;
      if (d < bd) {
        bd = d;
        best = o;
      }
    }
    return best;
  }

  playerShoot() {
    const p = this.player;
    if (!p.alive || this.time < p.cooldownAt) return;
    const zone = this.world.zoneAt(p.x, p.y);
    if (zone && zone.kind === 'safe') {
      this.hint('لا يمكن القتال داخل الساحة الآمنة 🛡', 3000);
      return;
    }
    // بوابة PvP (أونلاين فقط): قبل 10 إجابات صح من الصناديق ممنوع الهجوم على اللاعبين.
    if (this.authority && this.authority.isActive && !p.pvpUnlocked) {
      if (this.time - (this._pvpHintAt || -99) > 1.4) {
        this._pvpHintAt = this.time;
        const have = Math.max(0, p.pvpCorrect | 0);
        const need = Math.max(1, p.pvpNeeded || 10);
        this.hint(`🔒 PvP مقفول: جاوب ${Math.max(0, need - have)} سؤال صح كمان من الصناديق (${have}/${need})`, 2800);
      }
      return;
    }
    if (p.isProtected(this.time)) {
      p.dropProtection();
      this.ui.toast('انتهت حمايتك لأنك بدأت القتال', 'warn');
    }
    this.fireWeapon(p, p.aimAngle, false);
  }

  fireWeapon(owner, angle, isBot) {
    const weapon = WEAPONS[owner.weapon] || WEAPONS[0];
    owner.cooldownAt = this.time + weapon.cooldown;
    owner.lastPvpAt = this.time;
    owner.lastAttackAt = this.time;
    this.audio.shoot(weapon.id);
    if (this.net && owner === this.player) {
      this.net.sendEvent('event', { e: 'shoot', a: Math.round(angle * 100) / 100, w: owner.weapon });
    }
    const overcharge = owner.overchargeUntil > this.time ? ABILITIES.overcharge.damageMul : 1;
    const dmgMul = overcharge * (isBot ? 0.9 : 1);

    if (weapon.kind === 'melee') {
      this.meleeAttack(owner, angle, weapon, dmgMul);
    } else {
      const pellets = weapon.pellets || 1;
      for (let i = 0; i < pellets; i++) {
        const a = angle + rand(-weapon.spread, weapon.spread);
        const b = this.spawnBullet(owner, weapon, a);
        if (b) {
          b.damage = weapon.damage * dmgMul;
          b.slow = weapon.slow || 0;
          owner.vx -= Math.cos(a) * 6;
          owner.vy -= Math.sin(a) * 6;
        }
      }
    }
    if (!isBot) {
      const shake = weapon.kind === 'melee' ? 0.18 : weapon.id === 'rail' ? 0.28 : weapon.id === 'grenade' ? 0.22 : 0.1;
      this.camera.addShake(shake);
    }
    this.particles.burst(
      owner.x + Math.cos(angle) * 30,
      owner.y + Math.sin(angle) * 30,
      weapon.kind === 'melee' ? 8 : 3,
      { color: weapon.color, speed: 90, life: 0.18, size: 2.5, angle },
    );
  }

  meleeAttack(owner, angle, weapon, dmgMul) {
    const reach = weapon.range;
    const halfArc = (weapon.arc || 1) / 2;
    let hits = 0;
    for (const o of this.players) {
      if (o === owner || !o.alive) continue;
      const d = Math.hypot(o.x - owner.x, o.y - owner.y);
      if (d > reach + o.radius) continue;
      const a = Math.atan2(o.y - owner.y, o.x - owner.x);
      let diff = Math.abs(((a - angle + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
      if (diff > halfArc) continue;
      const fake = {
        x: o.x,
        y: o.y,
        damage: weapon.damage * dmgMul,
        color: weapon.color,
        radius: weapon.radius,
        slow: weapon.slow || 0,
      };
      if (this.hitPlayer(o, fake, owner.id, owner.bot)) hits++;
    }
    // قوس بصري
    for (let i = 0; i < 7; i++) {
      const a = angle - halfArc + (weapon.arc / 6) * i;
      this.particles.burst(owner.x + Math.cos(a) * reach * 0.7, owner.y + Math.sin(a) * reach * 0.7, 1, {
        color: weapon.color,
        speed: 30,
        life: 0.22,
        size: 4,
      });
    }
    if (hits > 0 && owner === this.player) this.camera.addShake(0.2);
  }

  explode(x, y, radius, damage, color, slow, ownerId, ownerIsBot) {
    this.particles.burst(x, y, 26, { color, speed: 240, life: 0.6, size: 5 });
    this.camera.addShake(0.26);
    for (const o of this.players) {
      if (!o.alive || o.id === ownerId) continue;
      const d = Math.hypot(o.x - x, o.y - y);
      if (d > radius + o.radius) continue;
      const falloff = 1 - clamp(d / (radius + o.radius), 0, 0.55);
      const fake = {
        x: o.x,
        y: o.y,
        damage: damage * falloff,
        color,
        radius: 6,
        slow: slow || 0,
      };
      this.hitPlayer(o, fake, ownerId, ownerIsBot);
    }
  }

  spawnBullet(owner, weapon, angle) {
    const b = this.bullets.find((x) => !x.active);
    if (!b) return null;
    b.reset();
    b.id = ++this.bulletSeq;
    b.owner = owner.id;
    b.ownerIsBot = !!owner.bot;
    b.x = owner.x + Math.cos(angle) * (owner.radius + 14);
    b.y = owner.y + Math.sin(angle) * (owner.radius + 14);
    b.px = b.x;
    b.py = b.y;
    b.vx = Math.cos(angle) * weapon.speed;
    b.vy = Math.sin(angle) * weapon.speed;
    b.life = weapon.range / weapon.speed;
    b.maxLife = b.life;
    b.damage = weapon.damage;
    b.radius = weapon.radius;
    b.color = weapon.color;
    b.knock = weapon.knock;
    b.kind = weapon.kind || 'bolt';
    b.pierce = weapon.pierce || 0;
    b.chain = weapon.chain || 0;
    b.chainRange = weapon.chainRange || 0;
    b.aoe = weapon.aoe || 0;
    b.slow = weapon.slow || 0;
    b.active = true;
    b.hitIds = new Set();
    return b;
  }

  updateBullets(dt) {
    for (const b of this.bullets) {
      if (!b.active) continue;
      b.px = b.x;
      b.py = b.y;
      const steps = Math.max(1, Math.ceil((Math.hypot(b.vx, b.vy) * dt) / 18));
      const sx = (b.vx * dt) / steps;
      const sy = (b.vy * dt) / steps;
      let dead = false;
      let exploded = false;
      for (let s = 0; s < steps && !dead; s++) {
        b.x += sx;
        b.y += sy;
        // جدران
        for (const w of this.world.walls) {
          if (
            b.x > w.x - b.radius &&
            b.x < w.x + w.w + b.radius &&
            b.y > w.y - b.radius &&
            b.y < w.y + w.h + b.radius
          ) {
            if (b.kind === 'grenade') {
              this.explode(b.x, b.y, b.aoe, b.damage, b.color, b.slow, b.owner, b.ownerIsBot);
              exploded = true;
            } else {
              this.particles.burst(b.x, b.y, 4, { color: b.color, speed: 90, life: 0.2, size: 2.2 });
            }
            dead = true;
            break;
          }
        }
        if (dead) break;
        for (const o of this.players) {
          if (!o.alive || o.id === b.owner || b.hitIds.has(o.id)) continue;
          const rr = o.radius + b.radius;
          if ((o.x - b.x) ** 2 + (o.y - b.y) ** 2 < rr * rr) {
            b.hitIds.add(o.id);
            if (b.kind === 'grenade') {
              b.x = o.x;
              b.y = o.y;
              this.explode(b.x, b.y, b.aoe, b.damage, b.color, b.slow, b.owner, b.ownerIsBot);
              exploded = true;
              dead = true;
              break;
            }
            const hit = this.hitPlayer(o, b, b.owner, b.ownerIsBot);
            if (hit && b.chain > 0) this.chainBullet(b, o);
            if (hit && b.pierce > 0) {
              b.pierce--;
              b.damage *= 0.75;
              continue;
            }
            if (hit) {
              dead = true;
              break;
            }
          }
        }
      }
      b.life -= dt;
      if (b.life <= 0) {
        if (b.kind === 'grenade' && !exploded) {
          this.explode(b.x, b.y, b.aoe, b.damage, b.color, b.slow, b.owner, b.ownerIsBot);
        }
        dead = true;
      }
      if (dead) b.active = false;
    }
  }

  chainBullet(b, from) {
    let remaining = b.chain;
    let current = from;
    const visited = new Set(b.hitIds);
    while (remaining > 0) {
      let best = null;
      let bd = b.chainRange * b.chainRange;
      for (const o of this.players) {
        if (!o.alive || o.id === b.owner || visited.has(o.id)) continue;
        const d = (o.x - current.x) ** 2 + (o.y - current.y) ** 2;
        if (d < bd) {
          bd = d;
          best = o;
        }
      }
      if (!best) break;
      visited.add(best.id);
      // برق مرئي بين الهدفين
      const n = 6;
      for (let i = 0; i <= n; i++) {
        const t = i / n;
        const jx = current.x + (best.x - current.x) * t + rand(-7, 7);
        const jy = current.y + (best.y - current.y) * t + rand(-7, 7);
        this.particles.burst(jx, jy, 1, { color: b.color, speed: 10, life: 0.18, size: 2.6 });
      }
      const fake = {
        x: best.x,
        y: best.y,
        damage: b.damage * 0.62,
        color: b.color,
        radius: 4,
        slow: b.slow || 0,
      };
      this.hitPlayer(best, fake, b.owner, b.ownerIsBot);
      current = best;
      remaining--;
    }
  }

  hitPlayer(victim, bullet, attackerId, attackerIsBot) {
    if (this.authority.isActive) {
      // الضرر/القتال موثّق من السيرفر: نبعت نية الهجوم فقط ونعرض أثر الرصاصة.
      if (attackerId === this.selfId && victim !== this.player) {
        // بوابة PvP: لا نرسل نية هجوم لو المهاجم أو الهدف لسه مقفول.
        if (!this.player.pvpUnlocked || !victim.pvpUnlocked) return false;
        this.authority.send('atk', { target: victim.id });
        this.particles.burst(bullet.x, bullet.y, 6, {
          color: bullet.color, speed: 120, life: 0.22, size: 2.5,
        });
        return true;
      }
      return false;
    }
    const zone = this.world.zoneAt(victim.x, victim.y);
    if (zone && zone.kind === 'safe') return false;
    if (!victim.canBeHit(this.time)) {
      this.particles.burst(bullet.x, bullet.y, 4, { color: '#e2e8f0', speed: 60, life: 0.2 });
      return false;
    }
    // اندفاع = تفادي قصير
    if (victim.dashUntil > this.time) {
      this.floating.add(victim.x, victim.y - 40, 'تفادي', '#22d3ee', 13);
      return false;
    }
    if (victim.isProtected(this.time)) {
      this.particles.burst(bullet.x, bullet.y, 6, { color: '#22d3ee', speed: 90, life: 0.25 });
      this.floating.add(victim.x, victim.y - 40, 'محمي', '#22d3ee', 13);
      return false;
    }
    const attacker = this.players.find((p) => p.id === attackerId);
    let dmg = bullet.damage;
    if (victim.shieldUntil > this.time) {
      dmg *= 1 - ABILITIES.shield.reduction;
      this.particles.burst(bullet.x, bullet.y, 6, { color: '#22d3ee', speed: 110, life: 0.25 });
      this.floating.add(victim.x, victim.y - 52, '🛡', '#22d3ee', 14);
    }
    if (bullet.slow && bullet.slow > 0) {
      victim.slowUntil = Math.max(victim.slowUntil, this.time + bullet.slow);
    }
    victim.hp -= dmg;
    victim.lastHitAt = this.time;
    victim.lastPvpAt = this.time;
    if (attacker) attacker.lastPvpAt = this.time;
    this.floating.add(victim.x, victim.y - 38, '-' + Math.round(dmg), '#fca5a5', 15);
    this.particles.burst(bullet.x, bullet.y, 8, {
      color: bullet.color,
      speed: 150,
      life: 0.3,
      size: 3,
    });
    this.audio.hit();
    if (victim === this.player) {
      this.ui.flash('rgba(225,29,49,0.4)');
      this.camera.addShake(0.32);
      this.audio.hurt();
      setTimeout(() => this.ui.flash('rgba(0,0,0,0)'), 90);
    }
    if (victim.hp <= 0) {
      this.killPlayer(victim, attacker);
    }
    return true;
  }

  killPlayer(victim, killer) {
    const stolen = victim.kp;
    victim.kp = 0;
    victim.hp = 0;
    victim.alive = false;
    victim.deaths++;
    // اللاعب البعيد (P2P) مش بنعمل له respawn محلي — حالته الحقيقية بتيجي من الطرف الآخر.
    victim.respawnAt = victim.remote ? 0 : this.time + (victim.bot ? 4 : BALANCE.respawnSeconds);
    victim.vx = victim.vy = 0;
    this.particles.burst(victim.x, victim.y, 26, {
      color: '#ef4444',
      speed: 240,
      life: 0.7,
      size: 4,
    });
    this.audio.death();

    let reward = 0;
    let note = '';
    if (killer && killer !== victim) {
      killer.kills++;
      const last = victim.lastVictims[killer.id];
      if (last != null && this.time - last < BALANCE.victimCooldown) {
        reward = 0;
        note = 'نفس الضحية خلال 3 دقائق';
      } else {
        reward = stolen;
        victim.lastVictims[killer.id] = this.time;
      }
      killer.kp += reward;
      if (reward > 0) {
        this.floating.add(killer.x, killer.y - 48, `+${reward} KP`, '#fbbf24', 18);
      }
      if (killer === this.player) {
        this.ui.toast(
          reward > 0
            ? `قتلت ${victim.name} — سرقت ${reward} KP!`
            : `قتلت ${victim.name} — ${note || 'لا نقاط محمولة'}`,
          reward > 0 ? 'ok' : 'info',
        );
        this.camera.addShake(0.2);
      }
      if (victim === this.player) {
        this.ui.flash('rgba(225,29,49,0.55)');
        this.ui.showDeath(
          `<div class="death-title">تم القضاء عليك</div>
           <div class="death-by">بواسطة <b>${escapeHtml(killer.name)}</b></div>
           <div class="death-loss">-${stolen} KP</div>
           <div class="death-safe">بنكك آمن: <b>${this.player.bank}</b> KP · اللبس محفوظ</div>`,
        );
        this.deathShown = true;
        this.audio.hurt();
      }
    } else {
      if (victim === this.player) {
        this.ui.showDeath(
          `<div class="death-title">تم القضاء عليك</div>
           <div class="death-by">البيئة الرقمية</div>
           <div class="death-loss">-${stolen} KP</div>`,
        );
        this.deathShown = true;
      }
    }
    this.ui.killfeed(killer ? killer.name : 'الحلبة', victim.name, reward);
    this.player.lastPvpAt = this.time;
    this.saveProfile();
  }

  respawnNow() {
    const p = this.player;
    p.respawn(this.time);
    p.noProtection = false;
    p.protectionUntil = 0;
    this.ui.hideDeath();
    this.deathShown = false;
    this.ui.toast('عدت للحياة — 3 ثواني مناعة', 'ok');
    this.camera.x = p.x;
    this.camera.y = p.y;
    if (this.net) this.net.forcePos();
  }

  updateDeath(dt) {
    const p = this.player;
    if (!p.alive && this.deathShown) {
      this.ui.updateDeathTimer(p.respawnAt - this.time);
    }
    if (p.alive && this.deathShown) {
      this.ui.hideDeath();
      this.deathShown = false;
    }
  }

  // ------------------------------------------------------------
  updateBoxes(dt) {
    for (const b of this.boxes) {
      if (!b.active && this.time >= b.respawnAt) {
        b.active = true;
        this.particles.burst(b.x, b.y, 8, { color: '#38bdf8', speed: 70, life: 0.4 });
      }
    }
  }

  recomputeInteract() {
    const p = this.player;
    if (!p.alive) {
      this.interactTarget = null;
      return;
    }
    let best = null;
    let bd = Infinity;
    const act = this.world.nearestInteractive(p.x, p.y);
    if (act) {
      const d = Math.hypot(act.x - p.x, act.y - p.y);
      best = { kind: 'act', act, label: act.label, d };
      bd = d;
    }
    for (const b of this.boxes) {
      if (this.time < p.boxCooldownUntil) break;
      if (!b.active) continue;
      const d = Math.hypot(b.x - p.x, b.y - p.y);
      if (d < BALANCE.interactRange && d < bd) {
        bd = d;
        best = { kind: 'box', box: b, label: 'افتح صندوق السؤال', d };
      }
    }
    this.interactTarget = best;
  }

  interact() {
    const t = this.interactTarget;
    if (!t) {
      this.hint('اقترب من صندوق أو البنك', 1800);
      return;
    }
    if (t.kind === 'act') {
      if (t.act.kind === 'bank') this.tryBank(true);
      else if (t.act.kind === 'shop') this.openShop();
      else if (t.act.kind === 'board') this.openLeaderboard();
      return;
    }
    if (t.kind === 'box') {
      if (this.authority.isActive) {
        // السيرفر يختار السؤال ويحتفظ بالإجابة الصحيحة؛ لا يوجد سؤال محلي.
        this.authority.send('interact');
        return;
      }
      this.openBox(t.box);
    }
  }

  openBox(box) {
    if (!box.active) return;
    const q = this.pickQuestion(box.difficulty);
    if (!q) {
      this.hint('لا توجد أسئلة متاحة الآن', 2000);
      return;
    }
    this.activeBox = box;
    this.currentQuestion = q;
    this.audio.open();
    this.particles.burst(box.x, box.y, 12, { color: '#38bdf8', speed: 100, life: 0.4 });
    const seconds = q.difficulty === 'hard' ? 12 : 15;
    this.ui.showQuiz(
      q,
      seconds,
      (choice) => this.answerQuestion(choice),
      () => this.answerQuestion(-1),
    );
  }

  pickQuestion(difficulty) {
    let pool = LOCAL_QUESTIONS.filter((q) => {
      if (difficulty === 'hard') return q.difficulty === 'hard';
      if (difficulty === 'medium') return q.difficulty !== 'easy';
      return q.difficulty !== 'hard';
    });
    pool = pool.filter((q) => !this.recentQuestions.includes(q.id));
    if (!pool.length) pool = LOCAL_QUESTIONS.filter((q) => !this.recentQuestions.includes(q.id));
    if (!pool.length) pool = LOCAL_QUESTIONS;
    const q = pick(pool);
    this.recentQuestions.push(q.id);
    if (this.recentQuestions.length > 12) this.recentQuestions.shift();
    return q;
  }

  answerQuestion(choice) {
    if (this.authority.isActive) {
      // نبعت رقم الاختيار فقط؛ المكافآت/الصحة بتتحسب على السيرفر.
      this.authority.send('answer', { choice });
      return;
    }
    const box = this.activeBox;
    if (!box) return;
    const question = this.currentQuestion;
    if (!question) return;
    const correct = choice === question.correct;
    const p = this.player;
    if (correct) {
      const base = REWARD_TABLE[box.difficulty] || REWARD_TABLE.easy;
      const lp = p.addLp(base.lp, BALANCE.dailyLpCap, new Date().toISOString().slice(0, 10));
      p.kp += base.kp;
      p.coins += base.coins;
      p.correct++;
      p.streak++;
      p.energy = Math.min(p.energyMax, p.energy + 20);
      let bonus = 0;
      if (p.streak % REWARDS.streakEvery === 0) {
        bonus = REWARDS.streakBonusKp;
        p.kp += bonus;
      }
      const leveled = p.addXp(base.xp + (box.difficulty === 'hard' ? REWARDS.hardBonus.xp : 0));
      p.level = p.levelNow;
      if (leveled) {
        this.audio.levelUp();
        p.hp = p.maxHp;
        this.ui.toast(`🎉 وصلت للمستوى ${p.level}!`, 'ok', 3000);
        this.particles.burst(p.x, p.y, 30, { color: '#fbbf24', speed: 200, life: 0.9, size: 4 });
      }
      box.active = false;
      box.respawnAt = this.time + BALANCE.boxRespawn;
      this.audio.correct();
      this.particles.burst(box.x, box.y, 24, { color: '#10b981', speed: 190, life: 0.7, size: 4 });
      this.floating.add(box.x, box.y - 40, `+${base.kp} KP`, '#10b981', 17);
      this.floating.add(box.x, box.y - 64, `+${base.coins} كوينز`, '#fbbf24', 14);
      p.boxCooldownUntil = this.time + 1;
      const rewardText = `+${lp} LP · +${base.kp + bonus} KP · +${base.coins} كوينز · +${base.xp} XP${
        bonus ? ` · مكافأة سلسلة +${bonus} KP` : ''
      }${lp < base.lp ? ' · وصلت سقف LP اليومي' : ''}`;
      this.ui.quizResult(true, {
        rewardText,
        note:
          lp < base.lp
            ? 'وصلت سقف LP اليومي — كمّل KP للتنافس.'
            : 'LP محفوظة للدرجات، وKP محمّلة وقابلة للسرقة.',
      });
    } else {
      p.wrong++;
      p.streak = 0;
      p.boxCooldownUntil = this.time + BALANCE.wrongCooldown;
      this.audio.wrong();
      this.floating.add(p.x, p.y - 40, 'خطأ!', '#ef4444', 16);
      this.ui.quizResult(false, {
        correctText: question.options[question.correct],
        note: `الصندوق مقفول ${BALANCE.wrongCooldown} ثواني. الإجابة الصح كانت: ${
          question.options[question.correct]
        }`,
      });
    }
    this.activeBox = null;
    this.currentQuestion = null;
    this.saveProfile();
  }

  // ------------------------------------------------------------
  updateArena(dt) {
    const ev = this.arena;
    if (this.authority && this.authority.isActive) {
      // السيرفر يدير بداية/نهاية الحلبة، تقلّص الدايرة، الضرر والمكافأة.
      if (ev.active) ev.remaining = Math.max(0, ev.remaining - dt);
      return;
    }
    if (!ev.active) {
      if (this.time >= ev.nextAt) this.startArena();
      return;
    }
    ev.remaining -= dt;
    const elapsed = ev.duration - ev.remaining;
    const prog = clamp((elapsed - 12) / (ev.duration - 12), 0, 1);
    ev.radius = BALANCE.arenaRadiusMax - (BALANCE.arenaRadiusMax - BALANCE.arenaRadiusMin) * prog;

    for (const p of this.players) {
      if (!p.alive || p.remote) continue;
      const z = this.world.zoneAt(p.x, p.y);
      if (z?.id === 'arena') {
        ev.participants.add(p.id);
        const d = Math.hypot(p.x - ARENA_CENTER.x, p.y - ARENA_CENTER.y);
        if (d > ev.radius && this.time - ev.lastTick > 0.55) {
          if (p === this.player && !p.isProtected(this.time)) {
            this.ui.flash('rgba(239,68,68,0.22)');
          }
          p.hp -= 7;
          p.lastHitAt = this.time;
          p.lastPvpAt = this.time;
          this.particles.burst(p.x, p.y, 5, { color: '#ef4444', speed: 70, life: 0.3 });
          if (p.hp <= 0) {
            this.killPlayer(p, null);
          }
        }
      }
    }
    if (this.time - ev.lastTick > 0.55) ev.lastTick = this.time;

    const aliveIn = this.players.filter(
      (p) => p.alive && !p.remote && this.world.zoneAt(p.x, p.y)?.id === 'arena',
    );
    if (
      ev.remaining <= 0 ||
      (elapsed > 20 && ev.participants.size >= 2 && aliveIn.length <= 1)
    ) {
      this.endArena(aliveIn);
    }
  }

  startArena() {
    const ev = this.arena;
    if (ev.active) return;
    ev.active = true;
    ev.remaining = ev.duration;
    ev.radius = BALANCE.arenaRadiusMax;
    ev.participants.clear();
    ev.lastTick = this.time;
    this.audio.arena();
    this.ui.arenaBanner('🔥 حلبة المعرفة بدأت!', 'الدايرة هتقفل تدريجيًا — آخر واحد يصمد');
    this.ui.toast('اتجه للحلبة شمال الخريطة قبل ما الدايرة تقفل!', 'warn', 4200);
  }

  endArena(aliveIn) {
    const ev = this.arena;
    ev.active = false;
    ev.nextAt = this.time + BALANCE.arenaInterval;
    ev.radius = BALANCE.arenaRadiusMax;
    const winner = aliveIn[0];
    if (winner) {
      this.audio.levelUp();
      this.ui.arenaBanner(`🏆 الفائز: ${winner.name}`, 'حصل على مكافأة الحلبة');
      this.ui.killfeed('🏆 الحلبة', winner.name, 0, '#fbbf24');
      if (winner === this.player) {
        const kp = REWARDS.arenaWinKp;
        winner.kp += kp;
        winner.coins += REWARDS.arenaWinCoins;
        winner.addXp(REWARDS.arenaWinXp);
        winner.level = winner.levelNow;
        winner.kills++;
        this.ui.toast(
          `🏆 فزت بالحلبة! +${kp} KP و ${REWARDS.arenaWinCoins} كوينز`,
          'ok',
          5000,
        );
        this.particles.burst(winner.x, winner.y, 40, {
          color: '#fbbf24',
          speed: 260,
          life: 1,
          size: 5,
        });
      }
    } else {
      this.ui.arenaBanner('انتهت الحلبة', 'مفيش فائز هذه المرة');
    }
    ev.participants.clear();
    this.saveProfile();
  }

  // ------------------------------------------------------------
  setWeapon(i) {
    const w = clamp(i, 0, WEAPONS.length - 1);
    if (!this.isWeaponUnlocked(w)) {
      this.hint('هذا السلاح مقفول — افتحه من المتجر 🛍️', 2200);
      return;
    }
    if (this.player.weapon === w) return;
    this.player.weapon = w;
    this.audio.ui();
    this.ui.updateWeapons();
    this.floating.add(this.player.x, this.player.y - 46, WEAPONS[w].name, WEAPONS[w].color, 13);
    this.syncNetProfile();
  }

  isWeaponUnlocked(i) {
    const list = this.player.unlockedWeapons || [];
    return list.includes(i);
  }

  buyWeapon(i) {
    const w = WEAPONS[i];
    if (!w) return;
    if (this.isWeaponUnlocked(i)) {
      this.setWeapon(i);
      this.ui.refreshShop();
      return;
    }
    if (this.player.coins < w.price) {
      this.ui.toast(`محتاج ${w.price - this.player.coins} كوينز إضافية لفتح ${w.name}`, 'warn');
      return;
    }
    this.player.coins -= w.price;
    this.player.unlockedWeapons.push(i);
    this.setWeapon(i);
    this.audio.levelUp();
    this.particles.burst(this.player.x, this.player.y, 24, {
      color: w.color,
      speed: 180,
      life: 0.7,
      size: 4,
    });
    this.ui.toast(`🎉 فتحت ${w.name}!`, 'ok', 2600);
    this.saveProfile();
    this.ui.refreshShop();
  }

  isOutfitUnlocked(i) {
    return (this.player.unlockedOutfits || []).includes(i);
  }

  equipOutfit(i) {
    const outfit = OUTFITS[i];
    if (!outfit) return;
    if (!this.isOutfitUnlocked(i)) {
      this.buyOutfit(i);
      return;
    }
    this.player.avatar.outfit = i;
    this.player.trailColor = (TRAILS[this.player.avatar.trail] || TRAILS[0]).color;
    this.audio.ui();
    this.syncNetProfile();
    this.saveProfile();
    this.ui.refreshCustomize();
    this.ui.refreshShop();
  }

  buyOutfit(i) {
    const outfit = OUTFITS[i];
    if (!outfit) return;
    if (this.isOutfitUnlocked(i)) {
      this.equipOutfit(i);
      return;
    }
    if (this.player.coins < outfit.price) {
      this.ui.toast(`محتاج ${outfit.price - this.player.coins} كوينز إضافية لفتح «${outfit.name}»`, 'warn');
      return;
    }
    this.player.coins -= outfit.price;
    this.player.unlockedOutfits.push(i);
    this.player.avatar.outfit = i;
    this.audio.levelUp();
    this.particles.burst(this.player.x, this.player.y, 20, {
      color: outfit.color,
      speed: 160,
      life: 0.6,
      size: 4,
    });
    this.ui.toast(`🎉 اشتريت زيّ «${outfit.name}»!`, 'ok', 2600);
    this.saveProfile();
    this.ui.refreshCustomize();
    this.ui.refreshShop();
  }

  isKitUnlocked(id) {
    return (this.player.unlockedKits || []).includes(id);
  }

  setKit(id) {
    const kit = getKit(id);
    const p = this.player;
    if (!kit) return;
    if (!this.isKitUnlocked(kit.id)) {
      this.buyKit(kit.id);
      return;
    }
    p.kit = kit.id;
    p.avatar = { ...p.avatar, ...kit.avatar };
    if (!this.isOutfitUnlocked(p.avatar.outfit)) p.avatar.outfit = FREE_OUTFITS[0];
    p.trailColor = (TRAILS[p.avatar.trail] || TRAILS[0]).color;
    p.abilityCd.f = 0;
    if (this.isAbilityUnlocked(kit.ability)) p.abilityId = kit.ability;
    if (this.isWeaponUnlocked(kit.weapon)) {
      p.weapon = kit.weapon;
    }
    this.ui.updateWeapons();
    this.audio.ui();
    this.syncNetProfile();
    this.saveProfile();
    const abilityName = ABILITIES[kit.ability] ? ABILITIES[kit.ability].name : '';
    const weaponNote = this.isWeaponUnlocked(kit.weapon) ? '' : ' — سلاحها المفضل يُفتح من المتجر';
    this.ui.toast(`تم اختيار ${kit.name}${abilityName ? ' — ' + abilityName : ''}${weaponNote}`, 'info', 2600);
    this.ui.refreshCustomize();
    this.ui.refreshShop();
  }

  buyKit(id) {
    const kit = getKit(id);
    if (!kit) return;
    if (this.isKitUnlocked(kit.id)) {
      this.setKit(kit.id);
      return;
    }
    if (this.player.coins < kit.price) {
      this.ui.toast(`محتاج ${kit.price - this.player.coins} كوينز إضافية لفتح ${kit.name}`, 'warn');
      return;
    }
    this.player.coins -= kit.price;
    this.player.unlockedKits.push(kit.id);
    if (!this.player.unlockedAbilities.includes(kit.ability)) {
      this.player.unlockedAbilities.push(kit.ability);
    }
    if (!this.player.unlockedOutfits.includes(kit.avatar.outfit)) {
      this.player.unlockedOutfits.push(kit.avatar.outfit);
    }
    this.audio.levelUp();
    this.particles.burst(this.player.x, this.player.y, 26, {
      color: kit.color,
      speed: 190,
      life: 0.7,
      size: 4,
    });
    this.setKit(kit.id);
    this.ui.toast(`🎉 فتحت الشخصية ${kit.name} وقوتها!`, 'ok', 2600);
    this.saveProfile();
  }

  isAbilityUnlocked(id) {
    return (this.player.unlockedAbilities || []).includes(id);
  }

  setAbility(id) {
    const ab = ABILITIES[id];
    const p = this.player;
    if (!ab || id === 'dash') return;
    if (!this.isAbilityUnlocked(id)) {
      this.buyAbility(id);
      return;
    }
    p.abilityId = id;
    p.abilityCd.f = 0;
    this.audio.ui();
    this.saveProfile();
    this.ui.toast(`تم تجهيز قدرة ${ab.name}`, 'info', 2200);
    this.ui.refreshCustomize();
    this.ui.refreshShop();
  }

  buyAbility(id) {
    const ab = ABILITIES[id];
    if (!ab || id === 'dash') return;
    if (this.isAbilityUnlocked(id)) {
      this.setAbility(id);
      return;
    }
    if (this.player.coins < ab.price) {
      this.ui.toast(`محتاج ${ab.price - this.player.coins} كوينز إضافية لفتح ${ab.name}`, 'warn');
      return;
    }
    this.player.coins -= ab.price;
    this.player.unlockedAbilities.push(id);
    this.audio.levelUp();
    this.particles.burst(this.player.x, this.player.y, 24, {
      color: '#a855f7',
      speed: 170,
      life: 0.7,
      size: 4,
    });
    this.setAbility(id);
    this.ui.toast(`🎉 فتحت القدرة ${ab.name}!`, 'ok', 2600);
    this.saveProfile();
  }

  say(text) {
    this.player.say(text, this.time, '#22d3ee');
    if (this.net) this.net.sendEvent('event', { e: 'say', x: String(text).slice(0, 48) });
  }

  tryBank(fromButton) {
    if (this.authority.isActive) {
      // البنك إيداع موثّق من السيرفر (المسافة تُفحص هناك).
      if (fromButton && !this.interactTarget) {
        this.hint('اقترب من البنك في الساحة الآمنة 🏦', 2600);
        return;
      }
      this.authority.send('interact');
      return;
    }
    const p = this.player;
    const near = Math.hypot(p.x - 1800, p.y - 1110) < 120;
    if (!near && fromButton) {
      this.hint('اقترب من البنك في الساحة الآمنة 🏦', 2600);
      return;
    }
    if (!near) return;
    if (p.kp <= 0) {
      this.hint('مفيش نقاط محمولة للإيداع', 2200);
      return;
    }
    const amount = p.kp;
    p.kp = 0;
    p.bank += amount;
    p.bankFlash = 1;
    this.audio.bank();
    this.particles.burst(p.x, p.y, 20, { color: '#22d3ee', speed: 150, life: 0.8, size: 4 });
    this.floating.add(p.x, p.y - 50, `أودعت ${amount} KP`, '#22d3ee', 17);
    this.ui.toast(`✅ أودعت ${amount} KP — رصيد البنك: ${p.bank}`, 'ok', 3200);
    this.saveProfile();
  }

  requestExit() {
    const since = this.time - this.player.lastPvpAt;
    if (this.player.alive && since < BALANCE.combatLock) {
      this.hint(`لا يمكن الخروج أثناء القتال — ${Math.ceil(BALANCE.combatLock - since)}ث`, 2400);
      return;
    }
    const banked = this.player.kp;
    this.player.kp = 0;
    this.player.bank += banked;
    if (banked > 0) this.audio.bank();
    this.saveProfile();
    this.ui.renderExit({
      banked,
      lp: this.player.lp,
      bank: this.player.bank,
      kills: this.player.kills,
      level: this.player.level,
    });
  }

  leaveWorld() {
    this.saveProfile();
    this.ui.closePanel();
    const snap = this.snapshot();
    this.stop();
    if (this.onLeave) this.onLeave(snap);
  }

  saveProfile() {
    const snap = this.snapshot();
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(snap));
    } catch {
      /* ignore */
    }
    if (this.onProfile) this.onProfile(snap);
  }

  snapshot() {
    const p = this.player;
    return {
      name: p.name,
      avatar: { ...p.avatar },
      lp: Math.round(p.lp),
      bank: Math.round(p.bank),
      coins: Math.round(p.coins),
      xp: Math.round(p.xp),
      kills: p.kills,
      deaths: p.deaths,
      correct: p.correct,
      wrong: p.wrong,
      lpToday: Math.round(p.lpToday),
      lpDay: p.lpDay,
      lastVictims: p.lastVictims,
      weapon: p.weapon,
      kit: p.kit,
      abilityId: p.abilityId,
      unlockedWeapons: [...(p.unlockedWeapons || FREE_WEAPONS)],
      unlockedKits: [...(p.unlockedKits || ['nova'])],
      unlockedOutfits: [...(p.unlockedOutfits || FREE_OUTFITS)],
      unlockedAbilities: [...(p.unlockedAbilities || [FREE_ABILITY])],
    };
  }

  openShop() {
    this.ui.renderShop();
  }

  // ------------------------------------------------------------
  // تحويل الكوينز (GC) إلى نقاط المنصة: 1 نقطة = 10 كوينز.
  // الخصم والإضافة بيحصلوا على السيرفر (RPC آمن + idempotency)،
  // والعميل بياخد الرصيد الجديد من رد السيرفر فقط.
  // ------------------------------------------------------------
  openWallet() {
    this.ui.openWallet();
  }

  async convertCoinsToPoints(rawPoints, idempotencyKey) {
    const points = Math.trunc(Number(rawPoints));
    if (!Number.isFinite(points) || points < 1 || points > 1000000) {
      return { ok: false, error: 'invalid_points' };
    }
    const token = this.netCfg && this.netCfg.token;
    if (!token) return { ok: false, error: 'platform_required' };
    let res;
    let data;
    try {
      res = await fetch('/api/wallet/convert', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ points, ...(idempotencyKey ? { idempotencyKey } : {}) }),
      });
      data = await res.json().catch(() => ({}));
    } catch {
      return { ok: false, error: 'offline', refunded: false, pending: true, retryable: true };
    }
    if (data && Number.isFinite(Number(data.coins)) && data.coins !== null) {
      this.player.coins = Math.max(0, Math.round(Number(data.coins)));
      if (this.ui && this.ui.el && this.ui.el.coins) this.ui.el.coins.textContent = fmt(this.player.coins);
      this.saveProfile();
    }
    if (!res.ok || !data || data.ok !== true) {
      const code = String((data && (data.error || data.code)) || 'server');
      const refunded = !!(data && data.refunded);
      const pending = !!(data && data.pending) || res.status == null;
      // Keep the same idempotency key whenever the outcome is not settled:
      // pending transfer, missing/unknown status (network-like ambiguity), or 5xx
      // when no definitive refund happened.
      const retryable = !refunded && (pending || res.status >= 500);
      return {
        ok: false,
        error: code,
        status: res.status,
        coins: data && data.coins != null ? Number(data.coins) : null,
        refunded,
        pending,
        retryable,
      };
    }
    if (this.net) this.net.sendGame({ t: 'wallet_sync' });
    return {
      ok: true,
      points: Number(data.points) || points,
      gc: Number(data.gc) || points * 10,
      coins: Number.isFinite(Number(data.coins)) ? Number(data.coins) : this.player.coins,
      platformBalance: data.platformBalance,
    };
  }

  async fetchWallet() {
    const token = this.netCfg && this.netCfg.token;
    if (!token) return null;
    try {
      const res = await fetch('/api/wallet', {
        credentials: 'same-origin',
        headers: { authorization: `Bearer ${token}` },
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data || data.ok !== true) return null;
      if (data.coins !== null && Number.isFinite(Number(data.coins))) {
        this.player.coins = Math.max(0, Math.round(Number(data.coins)));
        if (this.ui && this.ui.el && this.ui.el.coins) this.ui.el.coins.textContent = fmt(this.player.coins);
        this.saveProfile();
      }
      return data;
    } catch {
      return null;
    }
  }

  async loadWalletInfo() {
    const data = await this.fetchWallet();
    if (data) return data;
    const token = this.netCfg && this.netCfg.token;
    return { ok: true, coins: Math.round(this.player.coins || 0), linked: !!token, transfers: [] };
  }

  openLeaderboard() {
    const rows = this.players
      .map((p) => ({
        name: p.name,
        lp: Math.round(p.lp),
        kp: Math.round(p.kp + p.bank),
        level: p.level,
        self: p === this.player,
      }))
      .sort((a, b) => b.lp - a.lp);
    this.ui.renderLeaderboard(rows);
  }

  openCustomize() {
    this.ui.renderCustomize();
  }

  openHelp() {
    this.ui.renderHelp();
  }

  // ------------------------------------------------------------
  // اسم العرض: الحساب القديم/المحلي يتغيّر محليًا، والحساب المتصل
  // يتغيّر من السيرفر فقط (POST /api/profile/name) ثم يُزامَن للحضور.
  // ------------------------------------------------------------
  async renamePlayer(raw) {
    const value = String(raw == null ? '' : raw)
      .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 16)
      .trim();
    if (
      value.length < 2 ||
      !/^[A-Za-z0-9_\u0600-\u06FF ]{2,16}$/.test(value) ||
      !/[A-Za-z0-9\u0621-\u064A\u0660-\u0669\u066E-\u06D3]/.test(value)
    ) {
      return { ok: false, error: 'name_invalid' };
    }
    if (value === this.player.name) return { ok: true, unchanged: true };

    const token = this.netCfg && this.netCfg.token;
    if (!token) {
      this.applyName(value);
      return { ok: true, offline: true };
    }

    let res;
    let data;
    try {
      res = await fetch('/api/profile/name', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ displayName: value }),
      });
      data = await res.json().catch(() => ({}));
    } catch {
      return { ok: false, error: 'offline' };
    }
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error || 'server', until: data.until };
    }
    const accepted = data.profile && data.profile.displayName ? data.profile.displayName : value;
    this.applyName(accepted);
    if (this.net) this.net.sendGame({ t: 'name' });
    return {
      ok: true,
      unchanged: !!data.unchanged,
      until: data.cooldownUntil || null,
      profile: data.profile,
    };
  }

  applyName(raw) {
    const name = String(raw == null ? '' : raw).trim().slice(0, 16);
    if (!name || name === this.player.name) return;
    this.player.name = name;
    this.syncNetProfile();
    this.saveProfile();
  }

  hint(msg, ms = 2000) {
    const key = msg;
    const last = this.toastCooldowns[key] || 0;
    if (realNow() - last < 1.4) return;
    this.toastCooldowns[key] = realNow();
    this.ui.toast(msg, 'warn', ms);
  }

  // ------------------------------------------------------------
  updateHud(dt) {
    this.hudAcc += dt;
    if (this.hudAcc < 0.1) return;
    this.hudAcc = 0;
    const p = this.player;
    const base = xpForLevel(p.level);
    const next = xpForLevel(p.level + 1);
    const zone = this.world.zoneAt(p.x, p.y);
    this.ui.setHUD({
      player: p,
      xpBase: base,
      xpNeed: Math.max(1, next - base),
      zone,
      online: this.players.length,
      time: performance.now() / 1000,
      energy: p.energy,
      energyMax: p.energyMax,
      cdQ: Math.max(0, p.abilityCd.q - this.time),
      cdF: Math.max(0, p.abilityCd.f - this.time),
      ability: ABILITIES[p.abilityId] || ABILITIES[FREE_ABILITY] || ABILITIES.dash,
      arena: {
        active: this.arena.active,
        remaining: Math.max(0, this.arena.remaining),
        nextIn: Math.max(0, this.arena.nextAt - this.time),
      },
      interact: this.interactTarget
        ? { label: this.interactTarget.label, kind: this.interactTarget.kind }
        : null,
      netLabel: this.netLabel(),
    });
    this.ui.setLowHp(p.alive && p.hp / p.maxHp < 0.3);
    this.mapAcc += 0.1;
    if (this.mapAcc >= 0.25) {
      this.mapAcc = 0;
      drawMinimap(this.ui.el.minimap, this.world, {
        boxes: this.boxes,
        players: this.players,
        selfId: this.selfId,
        arena: this.arena,
      });
    }
  }

  // ------------------------------------------------------------
  render() {
    const ctx = this.ctx;
    const dpr = this.dpr;
    const cam = this.camera;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#04060d';
    ctx.fillRect(0, 0, this.vw, this.vh);
    ctx.save();
    ctx.translate(this.vw / 2 + cam.shakeX, this.vh / 2 + cam.shakeY);
    ctx.scale(cam.scale, cam.scale);
    ctx.translate(-cam.x, -cam.y);

    drawGround(ctx, cam, this.world, this.time, { arena: this.arena });
    drawFlatProps(ctx, cam, this.world, this.time);

    // ترتيب العمق 2.5D: عناصر + صناديق + لاعبون حسب قاعدة كل جسم (y)
    const drawables = [];
    for (const p of this.world.props) {
      if (isFlatProp(p)) continue;
      if (!cam.inView(p.x, p.y, 220)) continue;
      drawables.push({ y: propSortY(p), draw: () => drawPropBlock(ctx, p, this.time) });
    }
    for (const b of this.boxes) {
      drawables.push({ y: b.y, draw: () => drawBox(ctx, cam, b, this.time) });
    }
    for (const p of this.players) {
      drawables.push({ y: p.y, draw: () => drawPlayer(ctx, cam, p, this.time, { self: p === this.player, now: this.time }) });
    }
    drawables.sort((a, b) => a.y - b.y);
    for (const d of drawables) d.draw();

    drawZoneLabels(ctx, cam, this.world, this.time);

    drawBullets(ctx, this.bullets);
    drawParticles(ctx, this.particles);
    drawFloating(ctx, this.floating);

    // مؤشر التفاعل فوق الصندوق
    if (this.interactTarget && this.interactTarget.kind === 'box') {
      const b = this.interactTarget.box;
      const pulse = 0.6 + 0.4 * Math.sin(this.time * 4);
      ctx.save();
      ctx.strokeStyle = `rgba(34,211,238,${pulse})`;
      ctx.lineWidth = 2.5;
      ctx.setLineDash([7, 7]);
      ctx.lineDashOffset = -this.time * 30;
      ctx.beginPath();
      ctx.arc(b.x, b.y, 38, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    ctx.restore();

    // تدرّج لوني خفيف لدفء المشهد (color grade)
    ctx.fillStyle = 'rgba(34,211,238,0.015)';
    ctx.fillRect(0, 0, this.vw, this.vh);

    // توهج أطراف الشاشة
    if (!this._vig || this._vigW !== this.vw || this._vigH !== this.vh) {
      this._vigW = this.vw;
      this._vigH = this.vh;
      this._vig = ctx.createRadialGradient(
        this.vw / 2,
        this.vh / 2,
        Math.min(this.vw, this.vh) * 0.34,
        this.vw / 2,
        this.vh / 2,
        Math.max(this.vw, this.vh) * 0.74,
      );
      this._vig.addColorStop(0, 'rgba(0,0,0,0)');
      this._vig.addColorStop(0.7, 'rgba(0,0,0,0.14)');
      this._vig.addColorStop(1, 'rgba(0,0,0,0.58)');
    }
    ctx.fillStyle = this._vig;
    ctx.fillRect(0, 0, this.vw, this.vh);

    // خطوط مسح خفيفة (scanlines) لطابع Cyber
    if (!this._scan) {
      const sc = document.createElement('canvas');
      sc.width = 4;
      sc.height = 4;
      const sg = sc.getContext('2d');
      sg.fillStyle = 'rgba(255,255,255,0.02)';
      sg.fillRect(0, 0, 4, 1);
      this._scan = ctx.createPattern(sc, 'repeat');
    }
    if (this._scan) {
      ctx.save();
      ctx.globalAlpha = 0.5;
      ctx.fillStyle = this._scan;
      ctx.fillRect(0, 0, this.vw, this.vh);
      ctx.restore();
    }
  }
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
