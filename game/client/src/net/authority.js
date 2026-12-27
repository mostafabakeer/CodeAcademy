// ============================================================================
// GameAuthority — توصيل اللعب ببروتوكول السيرفر الموثّق (Durable Object)
// ----------------------------------------------------------------------------
// الحركة السريعة تظل peer-to-peer على DataChannel؛ لكن الأسئلة ومكافآتها،
// إيداع البنك، الضرر/القتال، الصحة، الإحياء، الصناديق والحلبة تتحكم فيها
// الغرفة (GameRoom) على نفس الـ WS الحالي — بدون اتصال ثانٍ وبدون سيرفر جديد.
// العميل هنا يطبّق حالة السيرفر ويبعت نوايا فقط (interact/answer/atk).
// ============================================================================
import { BALANCE } from '../game/config.js';

const HINTS = {
  no_kp: 'مفيش نقاط محمولة للإيداع',
  cooldown: 'الصندوق مقفول مؤقتًا — جرّب غيره',
  nothing_near: 'اقترب من صندوق أو البنك',
};
const ERRORS = {
  rate: 'السيرفر مشغول شوية — حاول بعد لحظة',
  no_question: 'ما فيش سؤال نشط حاليًا',
  pvp_disabled: 'القتال معطّل من المعلّم',
  pvp_zone_only: 'القتال مسموح خارج الساحة الآمنة فقط 🛡',
  pvp_locked: '🔒 PvP مقفول — جاوب 10 أسئلة صح من الصناديق الأول',
  protected: 'اللاعب ده محمي حاليًا',
  server: 'حصل خطأ في السيرفر — حاول تاني',
};

const num = (v, fallback = 0) => (Number.isFinite(Number(v)) ? Number(v) : fallback);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
function escapeHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c]);
}

export class GameAuthority {
  /**
   * @param {object} game نسخة Game
   * @param {object} [net] WebRTCConnectionManager
   */
  constructor(game, net = null) {
    this.game = game;
    this.net = net;
    /** @type {boolean} تصبح true فقط بعد welcome.p2p.auth */
    this.active = false;
    this._lastHintAt = 0;
    this._lastSnapHintAt = 0;
  }

  /** هل وضع الموثّق شغّال الآن؟ */
  get isActive() {
    return this.active && !!this.net && this.net.wsOpen && !!this.net.selfId;
  }

  /** إرسال نية لعب للـ DO (تُرفض لو الاتصال مش جاهز). */
  send(t, extra = null) {
    if (!this.isActive) return false;
    return this.net.sendGame(extra ? { t, ...extra } : { t });
  }

  onMessage(msg) {
    if (!msg || typeof msg !== 'object') return;
    switch (msg.t) {
      case 'welcome':
        if (msg.p2p && msg.p2p.auth) {
          this.active = true;
          this.applyWelcome(msg);
        }
        break;
      case 'join':
        if (msg.p) this.applyServerPlayer(msg.p);
        break;
      case 'leave':
        if (typeof msg.id === 'string' && msg.id !== this.game.selfId) {
          this.game.removeRemotePlayer(msg.id);
        }
        break;
      case 'p':
        this.applyServerPlayer(msg, true);
        break;
      case 'snap':
        this.applySnap(msg);
        break;
      case 'hint':
        this.hint(HINTS[msg.text] || null);
        break;
      case 'error':
        if (msg.reason === 'pvp_locked') {
          const g = this.game;
          const have = Math.max(0, Math.floor(num(msg.correct, g.player.pvpCorrect)));
          const need = Math.max(1, Math.floor(num(msg.needed, g.player.pvpNeeded || 10)));
          this.hint(`🔒 PvP مقفول: جاوب ${Math.max(0, need - have)} سؤال صح كمان من الصناديق (${have}/${need})`);
        } else {
          this.hint(ERRORS[msg.reason] || (msg.reason ? `السيرفر رفض الطلب (${msg.reason})` : null));
        }
        break;
      case 'pvp_unlock': {
        const rp = typeof msg.id === 'string' ? this.game.remotePlayers.get(msg.id) : null;
        if (rp) rp.pvpUnlocked = true;
        break;
      }
      case 'banked':
        this.onBanked(msg);
        break;
      case 'box_open':
        this.onBoxOpen(msg);
        break;
      case 'quiz':
        this.onQuiz(msg);
        break;
      case 'quiz_result':
        this.onQuizResult(msg);
        break;
      case 'box_respawn':
        this.onBoxRespawn(msg);
        break;
      case 'hit':
        this.onHit(msg);
        break;
      case 'dead':
        this.onDead(msg);
        break;
      case 'kill_reward':
        this.onKillReward(msg);
        break;
      case 'hp':
        this.onHp(msg);
        break;
      case 'respawn':
        this.onRespawn(msg);
        break;
      case 'respawned':
        this.onRespawned(msg);
        break;
      case 'arena_start':
        this.onArenaStart(msg);
        break;
      case 'arena_win':
        this.onArenaWin(msg);
        break;
      case 'arena_end':
        this.onArenaEnd(msg);
        break;
      case 'lock':
        this.game.ui.toast('وصل السيرفر للحد اليومي المجاني — اللعب متوقف مؤقتًا', 'warn', 5000);
        break;
      case 'rename': {
        if (typeof msg.id !== 'string' || typeof msg.name !== 'string' || !msg.name) break;
        const name = msg.name.slice(0, 24);
        if (msg.id === this.game.selfId) {
          this.game.applyName?.(name);
        } else {
          const rp = this.game.remotePlayers.get(msg.id);
          if (rp) rp.name = name;
        }
        break;
      }
      case 'wallet': {
        const coins = Number(msg.coins);
        if (!Number.isFinite(coins) || coins < 0) break;
        if (msg.id === this.game.selfId || msg.id === this.game.player.id) {
          this.game.player.coins = coins;
          this.game.saveProfile();
          this.game.ui.onWalletCoins?.(coins);
        }
        break;
      }
      default:
        break;
    }
  }

  hint(text) {
    if (!text) return;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (now - this._lastHintAt < 900) return;
    this._lastHintAt = now;
    this.game.hint(text, 2200);
  }

  // ------------------------------------------------------------ state apply
  applyWelcome(msg) {
    const g = this.game;
    const p = g.player;
    if (typeof msg.id === 'string' && msg.id) {
      p.id = msg.id;
      g.selfId = msg.id;
    }
    const you = msg.you || {};
    if (typeof you.name === 'string' && you.name) p.name = you.name.slice(0, 24);
    if (Number.isFinite(Number(you.x)) && Number.isFinite(Number(you.y))) {
      p.x = Number(you.x);
      p.y = Number(you.y);
    }
    if (Number.isFinite(Number(you.maxHp))) p.maxHp = clamp(Number(you.maxHp), 1, 1000);
    if (Number.isFinite(Number(you.hp))) p.hp = clamp(Number(you.hp), 0, p.maxHp);
    if (Number.isFinite(Number(you.level))) p.level = clamp(Number(you.level) | 0, 1, 99);
    if (Number.isFinite(Number(you.lp))) p.lp = Math.max(0, Number(you.lp));
    if (Number.isFinite(Number(you.kp))) p.kp = Math.max(0, Number(you.kp));
    if (Number.isFinite(Number(you.bank))) p.bank = Math.max(0, Number(you.bank));
    if (Number.isFinite(Number(you.coins))) p.coins = Math.max(0, Number(you.coins));
    if (Number.isFinite(Number(you.xp))) p.xp = Math.max(0, Number(you.xp));
    if (Number.isFinite(Number(you.weapon))) p.weapon = Number(you.weapon) | 0;
    if (you.avatar && typeof you.avatar === 'object') p.avatar = { ...p.avatar, ...you.avatar };
    if (Number.isFinite(Number(you.protectionUntil))) {
      p.protectionUntil = Math.max(0, (Number(you.protectionUntil) - Date.now()) / 1000);
    }
    this.applyPvp(you.pvp, { welcome: true });
    p.alive = p.hp > 0;
    p.boxCooldownUntil = 0;
    p.deathShown = false;
    p.trail = [];

    if (Array.isArray(msg.players)) {
      for (const s of msg.players) this.applyServerPlayer(s);
    }
    if (Array.isArray(msg.boxes)) {
      for (const b of msg.boxes) this.applyServerBox(b);
    }
    if (msg.arena) {
      g.arena.active = !!msg.arena.active;
      g.arena.remaining = Math.max(0, num(msg.arena.remaining, 0));
      g.arena.radius = num(msg.arena.radius, BALANCE.arenaRadiusMax);
    }
    this.game.saveProfile();
    if (this.net) this.net.forcePos();
  }

  /**
   * تطبيق حالة بوابة PvP القادمة من السيرفر (welcome / quiz_result).
   * أقل من 10 إجابات صحيحة = اللاعب مقفول: لا يهجم ومحدش يقدر يقتله.
   * @param {{correct?:number, needed?:number, unlocked?:boolean}} pvp
   * @param {{welcome?:boolean}} [opts]
   */
  applyPvp(pvp, opts = {}) {
    if (!pvp || typeof pvp !== 'object') return null;
    const g = this.game;
    const p = g.player;
    const needed = Math.max(1, Math.floor(num(pvp.needed, p.pvpNeeded || 10)));
    const correct = clamp(Math.floor(num(pvp.correct, p.pvpCorrect)), 0, needed);
    const wasUnlocked = p.pvpUnlocked !== false;
    p.pvpNeeded = needed;
    p.pvpCorrect = correct;
    p.pvpUnlocked = pvp.unlocked === true || correct >= needed;
    if (opts.welcome) {
      if (!p.pvpUnlocked) {
        g.ui.toast('🔒 PvP مقفول لحد ما تجاوب 10 أسئلة صح من الصناديق — ومحدش يقدر يهاجمك.', 'info', 5200);
      }
      return { correct, needed, unlocked: p.pvpUnlocked, justUnlocked: false };
    }
    const justUnlocked = !wasUnlocked && p.pvpUnlocked;
    if (justUnlocked) {
      g.ui.toast('🔓 اتفتح PvP! بقيت تقدر تهاجم لاعبين — وخد بالك بقيت معرّض للهجوم كمان.', 'ok', 4600);
      g.floating?.add?.(p.x, p.y - 54, '🔓 PvP مفتوح!', '#fbbf24', 18);
      g.particles.burst(p.x, p.y, 26, { color: '#fbbf24', speed: 190, life: 0.8, size: 4 });
    }
    return { correct, needed, unlocked: p.pvpUnlocked, justUnlocked };
  }

  applyServerBox(b) {
    if (!b || typeof b.id !== 'string') return;
    const box = this.game.boxes.find((x) => x.id === b.id);
    if (!box) return;
    box.active = !!b.active;
    box.respawnAt = box.active ? 0 : Infinity; // إعادة الظهور بقرار السيرفر فقط
  }

  /**
   * تطبيق بيانات لاعب بعيد من السيرفر.
   * @param {object} s {id,name,x,y,angle,hp,level,weapon,avatar}
   * @param {boolean} [coarse] true لرسالة 'p' الخشنة → لا تطمس عينات P2P الحديثة
   */
  applyServerPlayer(s, coarse = false) {
    if (!s || typeof s.id !== 'string' || !s.id || s.id === this.game.selfId) return;
    const g = this.game;
    if (coarse) {
      const buf = g.remoteBuffers.get(s.id);
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      // لو P2P شغّال، نعتمد عليه للحركة ونستعمل 'p' كـ fallback بس.
      if (buf && buf.lastAt && now - buf.lastAt < 1500) return;
    }
    const p = g.ensureRemotePlayer(s.id, s);
    if (coarse) {
      if (Number.isFinite(Number(s.x)) && Number.isFinite(Number(s.y))) {
        p.x = Number(s.x);
        p.y = Number(s.y);
      }
      if (Number.isFinite(Number(s.angle))) p.aimAngle = Number(s.angle);
      return;
    }
    if (Number.isFinite(Number(s.x)) && Number.isFinite(Number(s.y))) {
      p.x = Number(s.x);
      p.y = Number(s.y);
    }
    if (Number.isFinite(Number(s.angle))) p.aimAngle = Number(s.angle);
    if (Number.isFinite(Number(s.hp))) p.hp = Math.max(0, Number(s.hp));
    if (Number.isFinite(Number(s.maxHp))) p.maxHp = Math.max(1, Number(s.maxHp));
    if (Number.isFinite(Number(s.level))) p.level = clamp(Number(s.level) | 0, 1, 99);
    if (Number.isFinite(Number(s.weapon))) p.weapon = Number(s.weapon) | 0;
    if (typeof s.pvpUnlocked === 'boolean') p.pvpUnlocked = s.pvpUnlocked;
    if (s.alive === false) {
      p.alive = false;
      p.respawnAt = 0;
      p.hp = 0;
    } else if (s.alive === true) {
      p.alive = true;
    }
  }

  applySnap(msg) {
    if (!Number.isFinite(Number(msg.x)) || !Number.isFinite(Number(msg.y))) return;
    const p = this.game.player;
    p.x = Number(msg.x);
    p.y = Number(msg.y);
    if (this.net) this.net.forcePos();
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (now - this._lastSnapHintAt > 4000) {
      this._lastSnapHintAt = now;
      this.game.hint('تم تصحيح موضعك من السيرفر', 1600);
    }
  }

  // ------------------------------------------------------------ economy
  onBanked(msg) {
    if (!msg || msg.ok === false) return;
    const g = this.game;
    const p = g.player;
    if (Number.isFinite(Number(msg.kp))) p.kp = Math.max(0, Number(msg.kp));
    if (Number.isFinite(Number(msg.bank))) p.bank = Math.max(0, Number(msg.bank));
    const amount = Math.max(0, num(msg.amount, 0));
    if (!amount) return;
    p.bankFlash = 1;
    g.audio.bank();
    g.particles.burst(p.x, p.y, 20, { color: '#22d3ee', speed: 150, life: 0.8, size: 4 });
    g.floating.add(p.x, p.y - 50, `أودعت ${amount} KP`, '#22d3ee', 17);
    g.ui.toast(`✅ أودعت ${amount} KP — رصيد البنك: ${p.bank}`, 'ok', 3200);
    g.saveProfile();
  }

  onBoxOpen(msg) {
    if (!msg || typeof msg.id !== 'string') return;
    this.applyServerBox({ id: msg.id, active: false });
    if (msg.by && msg.by !== this.game.selfId) {
      const box = this.game.boxes.find((x) => x.id === msg.id);
      if (box) this.game.particles.burst(box.x, box.y, 10, { color: '#38bdf8', speed: 100, life: 0.4 });
    }
  }

  onBoxRespawn(msg) {
    if (!msg || typeof msg.id !== 'string') return;
    const box = this.game.boxes.find((x) => x.id === msg.id);
    if (!box) return;
    box.active = true;
    box.respawnAt = 0;
    this.game.particles.burst(box.x, box.y, 8, { color: '#38bdf8', speed: 70, life: 0.4 });
  }

  // ------------------------------------------------------------ quiz
  onQuiz(msg) {
    const g = this.game;
    const box = typeof msg.boxId === 'string' ? g.boxes.find((x) => x.id === msg.boxId) : null;
    const q = msg.question;
    if (!box || !q || !Array.isArray(q.options)) return;
    // الإجابة الصحيحة لا تُرسل أبدًا من السيرفر — العميل يبعت رقم الاختيار بس.
    g.activeBox = box;
    g.currentQuestion = {
      id: q.id,
      type: q.type,
      difficulty: q.difficulty,
      text: q.text,
      options: q.options,
    };
    g.audio.open();
    g.particles.burst(box.x, box.y, 12, { color: '#38bdf8', speed: 100, life: 0.4 });
    g.ui.showQuiz(
      g.currentQuestion,
      Math.max(5, Math.min(30, num(msg.seconds, 15))),
      (choice) => g.answerQuestion(choice),
      () => g.answerQuestion(-1),
    );
  }

  onQuizResult(msg) {
    const g = this.game;
    const p = g.player;
    const gate = this.applyPvp(msg.pvp);
    if (g.activeBox) {
      g.activeBox.active = false;
      g.activeBox.respawnAt = Infinity;
    }
    if (msg.correct) {
      const r = msg.reward || {};
      const baseLp = num(r.lp, 0);
      const baseKp = num(r.kp, 0);
      const coins = num(r.coins, 0);
      const xp = num(r.xp, 0);
      const bonus = num(r.bonus, 0);
      if (Number.isFinite(Number(msg.lp))) p.lp = Math.max(0, Number(msg.lp));
      if (Number.isFinite(Number(msg.kp))) p.kp = Math.max(0, Number(msg.kp));
      if (Number.isFinite(Number(msg.coins))) p.coins = Math.max(0, Number(msg.coins));
      if (Number.isFinite(Number(msg.xp))) p.xp = Math.max(0, Number(msg.xp));
      if (Number.isFinite(Number(msg.level))) p.level = clamp(Number(msg.level) | 0, 1, 99);
      p.correct++;
      p.streak++;
      p.energy = Math.min(p.energyMax, p.energy + 20);
      p.boxCooldownUntil = g.time + 1;
      g.audio.correct();
      g.particles.burst(p.x, p.y, 24, { color: '#10b981', speed: 190, life: 0.7, size: 4 });
      g.floating.add(p.x, p.y - 40, `+${baseKp} KP`, '#10b981', 17);
      if (coins) g.floating.add(p.x, p.y - 64, `+${coins} كوينز`, '#fbbf24', 14);
      if (msg.leveled) {
        g.audio.levelUp();
        p.hp = p.maxHp;
        g.ui.toast(`🎉 وصلت للمستوى ${p.level}!`, 'ok', 3000);
        g.particles.burst(p.x, p.y, 30, { color: '#fbbf24', speed: 200, life: 0.9, size: 4 });
      }
      const rewardText = `+${baseLp} LP · +${baseKp} KP · +${coins} كوينز · +${xp} XP${bonus ? ` · مكافأة سلسلة +${bonus} KP` : ''}${baseLp === 0 ? ' · وصلت سقف LP اليومي' : ''}`;
      let note = baseLp === 0 ? 'وصلت سقف LP اليومي — كمّل KP للتنافس.' : 'LP محفوظة للدرجات، وKP محمّلة وقابلة للسرقة.';
      if (msg.pvpUnlockedNow || (gate && gate.justUnlocked)) {
        note = '🔓 اتفتح PvP! جاوبت 10 أسئلة صح — بقيت تقدر تهاجم، وخد بالك بقيت معرّض للهجوم برضه.';
      } else if (gate && !gate.unlocked) {
        note = `🔒 PvP مقفول: ${gate.correct}/${gate.needed} — فاضل ${gate.needed - gate.correct} سؤال صح من الصناديق (كل صندوق مرة واحدة في الجلسة).`;
      }
      g.ui.quizResult(true, { rewardText, note });
    } else {
      p.wrong++;
      p.streak = 0;
      p.boxCooldownUntil = g.time + num(msg.cooldown, BALANCE.wrongCooldown);
      g.audio.wrong();
      g.floating.add(p.x, p.y - 40, msg.error === 'expired' ? 'انتهى الوقت!' : 'خطأ!', '#ef4444', 16);
      let note = msg.error === 'expired'
        ? 'انتهت مهلة السؤال.'
        : `الصندوق مقفول ${num(msg.cooldown, BALANCE.wrongCooldown)} ثواني.${msg.correctText ? ` الإجابة الصح كانت: ${msg.correctText}` : ''}`;
      if (gate && !gate.unlocked) note += ` · 🔒 PvP ${gate.correct}/${gate.needed}`;
      g.ui.quizResult(false, { correctText: msg.correctText, note });
    }
    g.activeBox = null;
    g.currentQuestion = null;
    g.saveProfile();
  }

  // ------------------------------------------------------------ combat
  onHit(msg) {
    const g = this.game;
    const own = msg.id === g.selfId;
    const target = own ? g.player : g.remotePlayers.get(msg.id);
    if (!target) return;
    const dmg = Math.max(0, num(msg.dmg, 0));
    if (Number.isFinite(Number(msg.hp))) target.hp = Math.max(0, Number(msg.hp));
    else target.hp = Math.max(0, target.hp - dmg);
    target.lastHitAt = g.time;
    target.lastPvpAt = g.time;
    g.floating.add(target.x, target.y - 38, '-' + Math.round(dmg), '#fca5a5', 15);
    g.particles.burst(target.x, target.y, 8, { color: '#f87171', speed: 150, life: 0.3, size: 3 });
    g.audio.hit();
    if (own) {
      g.ui.flash('rgba(225,29,49,0.4)');
      g.camera.addShake(0.32);
      g.audio.hurt();
      setTimeout(() => g.ui.flash('rgba(0,0,0,0)'), 90);
    }
  }

  onDead(msg) {
    const g = this.game;
    const own = msg.id === g.selfId;
    const target = own ? g.player : g.remotePlayers.get(msg.id);
    if (!target) return;
    const stolen = Math.max(0, num(msg.stolen, 0));
    target.hp = 0;
    target.kp = 0;
    target.alive = false;
    target.deaths++;
    target.respawnAt = target.remote ? 0 : g.time + BALANCE.respawnSeconds;
    target.vx = target.vy = 0;
    g.particles.burst(target.x, target.y, 26, {
      color: '#ef4444', speed: 240, life: 0.7, size: 4,
    });
    g.audio.death();
    if (own) {
      g.ui.hideQuiz();
      g.ui.flash('rgba(225,29,49,0.55)');
      g.ui.showDeath(
        `<div class="death-title">تم القضاء عليك</div>
         <div class="death-by">بواسطة <b>${escapeHtml(msg.killer || 'البيئة الرقمية')}</b></div>
         <div class="death-loss">-${stolen} KP</div>
         <div class="death-safe">بنكك آمن: <b>${g.player.bank}</b> KP · اللبس محفوظ</div>`,
      );
      g.deathShown = true;
      g.audio.hurt();
    }
    g.ui.killfeed(msg.killer || 'الحلبة', msg.victim || target.name, stolen);
    g.player.lastPvpAt = g.time;
    g.saveProfile();
  }

  onKillReward(msg) {
    const g = this.game;
    const p = g.player;
    const kp = Math.max(0, num(msg.kp, 0));
    if (Number.isFinite(Number(msg.kpTotal))) p.kp = Math.max(0, Number(msg.kpTotal));
    else p.kp += kp;
    p.kills++;
    if (kp > 0) g.floating.add(p.x, p.y - 48, `+${kp} KP`, '#fbbf24', 18);
    const same = msg.note === 'same_victim_cooldown';
    g.ui.toast(
      same
        ? `قتلت ${msg.victim || 'لاعب'} — نفس الضحية خلال 3 دقائق`
        : `قتلت ${msg.victim || 'لاعب'} — سرقت ${kp} KP!`,
      same ? 'info' : 'ok',
    );
    g.camera.addShake(0.2);
    g.saveProfile();
  }

  onHp(msg) {
    const g = this.game;
    const p = g.player;
    if (Number.isFinite(Number(msg.maxHp))) p.maxHp = Math.max(1, Number(msg.maxHp));
    const hp = Math.max(0, num(msg.hp, p.hp));
    if (hp < p.hp - 0.5) {
      p.lastHitAt = g.time;
      g.particles.burst(p.x, p.y, 5, { color: '#ef4444', speed: 70, life: 0.3 });
    }
    p.hp = hp;
  }

  onRespawn(msg) {
    const g = this.game;
    const p = g.player;
    p.respawn(g.time);
    if (Number.isFinite(Number(msg.x)) && Number.isFinite(Number(msg.y))) {
      p.x = Number(msg.x);
      p.y = Number(msg.y);
    }
    if (Number.isFinite(Number(msg.hp))) p.hp = Number(msg.hp);
    if (Number.isFinite(Number(msg.maxHp))) p.maxHp = Number(msg.maxHp);
    if (Number.isFinite(Number(msg.immunityUntil))) {
      p.immunityUntil = Math.max(g.time, (Number(msg.immunityUntil) - Date.now()) / 1000);
    }
    p.noProtection = false;
    g.ui.hideDeath();
    g.deathShown = false;
    if (this.net) this.net.forcePos();
  }

  onRespawned(msg) {
    if (typeof msg.id !== 'string' || msg.id === this.game.selfId) return;
    const p = this.game.remotePlayers.get(msg.id);
    if (!p) return;
    p.alive = true;
    p.hp = p.maxHp;
    p.immunityUntil = this.game.time + BALANCE.spawnImmunity;
    if (Number.isFinite(Number(msg.x)) && Number.isFinite(Number(msg.y))) {
      p.x = Number(msg.x);
      p.y = Number(msg.y);
    }
    p.vx = p.vy = 0;
    p.trail = [];
    this.game.particles.burst(p.x, p.y, 14, { color: '#38bdf8', speed: 120, life: 0.5 });
  }

  // ------------------------------------------------------------ arena
  onArenaStart(msg) {
    const g = this.game;
    const ev = g.arena;
    ev.active = true;
    ev.duration = Math.max(10, num(msg.duration, BALANCE.arenaDuration));
    ev.remaining = ev.duration;
    ev.radius = num(msg.radius, BALANCE.arenaRadiusMax);
    ev.nextAt = g.time + num(msg.nextIn, BALANCE.arenaInterval);
    ev.participants.clear();
    ev.lastTick = g.time;
    ev.lastDamage = g.time;
    ev.winner = null;
    g.audio.arena();
    g.ui.arenaBanner('🔥 حلبة المعرفة بدأت!', 'الدايرة هتقفل تدريجيًا — آخر واحد يصمد');
    g.ui.toast('اتجه للحلبة شمال الخريطة قبل ما الدايرة تقفل!', 'warn', 4200);
  }

  onArenaWin(msg) {
    const g = this.game;
    const p = g.player;
    p.kp += Math.max(0, num(msg.kp, 0));
    p.coins += Math.max(0, num(msg.coins, 0));
    p.xp += Math.max(0, num(msg.xp, 0));
    if (Number.isFinite(Number(msg.level))) p.level = clamp(Number(msg.level) | 0, 1, 99);
    g.audio.levelUp();
    g.ui.arenaBanner('🏆 فزت بحلبة المعرفة!', `+${num(msg.kp, 0)} KP · +${num(msg.coins, 0)} كوينز`);
    g.ui.killfeed('🏆 الحلبة', p.name, 0, '#fbbf24');
    g.saveProfile();
  }

  onArenaEnd(msg) {
    const g = this.game;
    g.arena.active = false;
    g.arena.radius = BALANCE.arenaRadiusMax;
    g.arena.remaining = 0;
    if (typeof msg.winner === 'string' && msg.winner && msg.winner !== g.selfId) {
      const w = g.remotePlayers.get(msg.winner) || { name: 'لاعب' };
      g.ui.arenaBanner(`🏆 الفائز: ${w.name}`, 'حصل على مكافأة الحلبة');
      g.ui.killfeed('🏆 الحلبة', w.name, 0, '#fbbf24');
    }
  }
}
