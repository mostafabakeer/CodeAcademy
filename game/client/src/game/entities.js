// كيانات اللعبة: اللاعب، الرصاص، الجزيئات، النصوص الطائرة
import { BALANCE, DEFAULT_AVATAR, WEAPONS, SKIN_TONES, HAIRS, OUTFITS, HATS } from './config.js';
import { clamp, angleLerp, rand, uid } from './utils.js';

let seq = 0;

export function levelFromXp(xp) {
  return clamp(1 + Math.floor(Math.sqrt(Math.max(0, xp) / 45)), 1, 99);
}
export function xpForLevel(level) {
  return Math.pow(Math.max(0, level - 1), 2) * 45;
}

export class Player {
  constructor(opts = {}) {
    this.id = opts.id || `p${++seq}`;
    this.name = opts.name || 'طالب';
    this.bot = !!opts.bot;
    this.avatar = { ...DEFAULT_AVATAR, ...(opts.avatar || {}) };
    this.x = opts.x ?? 1800;
    this.y = opts.y ?? 1245;
    this.vx = 0;
    this.vy = 0;
    this.angle = -Math.PI / 2;
    this.aimAngle = this.angle;
    this.radius = BALANCE.playerRadius;
    this.maxHp = BALANCE.maxHp;
    this.hp = this.maxHp;
    this.alive = true;
    this.respawnAt = 0;
    this.immunityUntil = opts.immunityUntil ?? 0;
    this.protectionUntil = opts.protectionUntil ?? 0;
    this.noProtection = !!opts.noProtection;
    this.level = opts.level || 1;
    this.xp = opts.xp || 0;
    this.lp = opts.lp || 0;
    this.kp = opts.kp || 0;
    this.bank = opts.bank || 0;
    this.coins = opts.coins || 0;
    this.kills = opts.kills || 0;
    this.deaths = opts.deaths || 0;
    this.streak = 0;
    this.correct = opts.correct || 0;
    this.wrong = opts.wrong || 0;
    // بوابة PvP (أونلاين فقط): السيرفر يبعت الحالة في welcome/quiz_result.
    // الوضع المحلي/الأوفلاين مش مقفول افتراضيًا — القفل بيتفعّل لما السيرفر يقوله.
    this.pvpCorrect = 0;
    this.pvpNeeded = 10;
    this.pvpUnlocked = true;
    this.weapon = opts.weapon || 0;
    this.cooldownAt = 0;
    this.lastHitAt = -999;
    this.lastPvpAt = -999;
    this.chatText = '';
    this.chatUntil = 0;
    this.chatColor = '#22d3ee';
    this.trail = [];
    this.trailColor = opts.trailColor || null;
    this.spawnedAt = 0;
    this.walkPhase = rand(0, 6.28);
    this.bankFlash = 0;
    this.lpToday = opts.lpToday || 0;
    this.lpDay = opts.lpDay || '';
    this.lastVictims = opts.lastVictims || {};
    this.kit = opts.kit || 'nova';
    this.abilityId = opts.abilityId || 'overcharge';
    this.unlockedKits = opts.unlockedKits || ['nova'];
    this.unlockedAbilities = opts.unlockedAbilities || ['overcharge'];
    this.unlockedOutfits = opts.unlockedOutfits || [0, 1];
    this.energy = opts.energy ?? 100;
    this.energyMax = opts.energyMax ?? 100;
    this.abilityCd = { q: 0, f: 0 };
    this.shieldUntil = 0;
    this.overchargeUntil = 0;
    this.slowUntil = 0;
    this.dashUntil = 0;
  }

  get levelNow() {
    return levelFromXp(this.xp);
  }

  get palette() {
    const outfit = OUTFITS[this.avatar.outfit % OUTFITS.length];
    const skin = SKIN_TONES[this.avatar.skin % SKIN_TONES.length];
    const hair = HAIRS[this.avatar.hair % HAIRS.length];
    const hat = HATS[this.avatar.hat % HATS.length];
    return { outfit, skin, hair, hat };
  }

  addXp(n) {
    const before = this.level;
    this.xp += n;
    this.level = this.levelNow;
    return this.level > before;
  }

  addKp(n) {
    this.kp += n;
  }

  addLp(n, cap, today) {
    if (today !== this.lpDay) {
      this.lpDay = today;
      this.lpToday = 0;
    }
    const allowed = Math.max(0, Math.min(n, cap - this.lpToday));
    this.lp += allowed;
    this.lpToday += allowed;
    return allowed;
  }

  updateCommon(dt, now) {
    if (!this.alive) {
      if (now >= this.respawnAt && this.respawnAt > 0) this.respawn(now);
      return;
    }
    // شفاء تلقائي بعد فترة من آخر ضرر
    if (now - this.lastHitAt > BALANCE.regenDelay && this.hp < this.maxHp) {
      this.hp = Math.min(this.maxHp, this.hp + BALANCE.hpRegen * dt);
    }
    // أثر الحركة
    if (Math.abs(this.vx) + Math.abs(this.vy) > 30) {
      this.trail.push({ x: this.x, y: this.y, t: now });
      if (this.trail.length > 18) this.trail.shift();
    }
    if (this.trail.length) {
      this.trail = this.trail.filter((p) => now - p.t < 0.55);
    }
    if (this.chatUntil < now) this.chatText = '';
    if (this.bankFlash > 0) this.bankFlash = Math.max(0, this.bankFlash - dt);
    this.protectionUntil = this.protectionUntil || 0;
    // الطاقة تتجدد بهدوء — الإجابات الصحيحة تعطي دفعة أكبر.
    this.energy = Math.min(this.energyMax, this.energy + 2.4 * dt);
  }

  respawn(now) {
    this.alive = true;
    this.hp = this.maxHp;
    this.x = 1800;
    this.y = 1330 + rand(-8, 30);
    this.vx = 0;
    this.vy = 0;
    this.trail = [];
    this.immunityUntil = now + BALANCE.spawnImmunity;
    this.respawnAt = 0;
    this.shieldUntil = 0;
    this.overchargeUntil = 0;
    this.slowUntil = 0;
    this.dashUntil = 0;
    this.abilityAuraUntil = 0;
  }

  isProtected(now, levelCap = BALANCE.newbieLevel) {
    if (!this.pvpUnlocked) return true;
    if (this.noProtection) return false;
    return this.protectionUntil > now || this.level < levelCap;
  }

  dropProtection() {
    this.noProtection = true;
    this.protectionUntil = 0;
  }

  canBeHit(now) {
    return this.alive && now >= this.immunityUntil;
  }

  say(text, now, color) {
    this.chatText = text;
    this.chatUntil = now + 3.4;
    this.chatColor = color || '#e2e8f0';
  }
}

export class Bullet {
  constructor() {
    this.active = false;
    this.reset();
  }
  reset() {
    this.id = 0;
    this.owner = '';
    this.team = '';
    this.x = 0;
    this.y = 0;
    this.px = 0;
    this.py = 0;
    this.vx = 0;
    this.vy = 0;
    this.life = 0;
    this.damage = 0;
    this.radius = 4;
    this.color = '#22d3ee';
    this.knock = 0;
    this.hitIds = null;
    this.pierce = 0;
    this.chain = 0;
    this.chainRange = 0;
    this.aoe = 0;
    this.slow = 0;
    this.kind = 'bolt';
    this.ownerIsBot = false;
    this.maxLife = 0;
    this.active = false;
    return this;
  }
  init(opts) {
    Object.assign(this, opts);
    this.px = this.x;
    this.py = this.y;
    this.active = true;
    this.hitIds = new Set();
    return this;
  }
}

export class ParticleSystem {
  constructor(max = 320) {
    this.max = max;
    this.items = [];
  }
  spawn(x, y, opts = {}) {
    if (this.items.length >= this.max) this.items.shift();
    this.items.push({
      x,
      y,
      vx: opts.vx ?? rand(-80, 80),
      vy: opts.vy ?? rand(-80, 80),
      life: opts.life ?? rand(0.25, 0.7),
      maxLife: 0,
      size: opts.size ?? rand(2, 5),
      color: opts.color || '#22d3ee',
      gravity: opts.gravity ?? 0,
      drag: opts.drag ?? 2.2,
      glow: opts.glow ?? true,
    });
    const p = this.items[this.items.length - 1];
    p.maxLife = p.life;
    return p;
  }
  burst(x, y, n, opts = {}) {
    for (let i = 0; i < n; i++) {
      const a = opts.angle != null ? opts.angle + rand(-(opts.spread ?? 0.5), opts.spread ?? 0.5) : rand(0, Math.PI * 2);
      const sp = opts.speed != null ? rand(opts.speed * 0.4, opts.speed) : rand(30, 120);
      this.spawn(x, y, {
        ...opts,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
      });
    }
  }
  update(dt) {
    const arr = this.items;
    for (let i = arr.length - 1; i >= 0; i--) {
      const p = arr[i];
      p.life -= dt;
      if (p.life <= 0) {
        arr.splice(i, 1);
        continue;
      }
      const dr = Math.max(0, 1 - p.drag * dt);
      p.vx *= dr;
      p.vy *= dr;
      p.vy += p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    }
  }
}

export class FloatingTexts {
  constructor(max = 40) {
    this.items = [];
    this.max = max;
  }
  add(x, y, text, color = '#fff', size = 18) {
    if (this.items.length >= this.max) this.items.shift();
    this.items.push({ x, y, text, color, size, life: 1.3, maxLife: 1.3, vy: -46 });
  }
  update(dt) {
    for (let i = this.items.length - 1; i >= 0; i--) {
      const t = this.items[i];
      t.life -= dt;
      t.y += t.vy * dt;
      t.vy *= 0.96;
      if (t.life <= 0) this.items.splice(i, 1);
    }
  }
}

export function makeBulletFromWeapon(owner, weapon, angle, now) {
  return {
    owner: owner.id,
    x: owner.x + Math.cos(angle) * (owner.radius + 12),
    y: owner.y + Math.sin(angle) * (owner.radius + 12),
    vx: Math.cos(angle) * weapon.speed,
    vy: Math.sin(angle) * weapon.speed,
    life: weapon.range / weapon.speed,
    damage: weapon.damage,
    radius: weapon.radius,
    color: weapon.color,
    knock: weapon.knock,
    pierce: 0,
  };
}

export { WEAPONS };
