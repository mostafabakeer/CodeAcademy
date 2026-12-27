// واجهة المستخدم: HUD، النوافذ، السؤال، الشات، الإشعارات
import {
  CHAT_PHRASES,
  DIFFICULTY,
  WEAPONS,
  ABILITIES,
  KITS,
  SKIN_TONES,
  HAIRS,
  OUTFITS,
  HATS,
  TRAILS,
  TIERS,
} from './config.js';
import { fmt, clamp } from './utils.js';
import { drawPortrait } from './render.js';

const $ = (id) => document.getElementById(id);

export class UI {
  constructor(game) {
    this.game = game;
    this.quizTimer = null;
    this.quizDeadline = 0;
    this.quizOnAnswer = null;
    this.quizOnTimeout = null;
    this.quizAnswered = false;

    this.el = {
      hud: $('hud'),
      lp: $('hud-lp'),
      kp: $('hud-kp'),
      bank: $('hud-bank'),
      coins: $('hud-coins'),
      level: $('hud-level'),
      xpBar: $('hud-xp-bar'),
      xpText: $('hud-xp-text'),
      energyBar: $('hud-energy-bar'),
      energyText: $('hud-energy-text'),
      abilityBtn: $('btn-ability'),
      dashBtn: $('btn-dash'),
      dashCd: $('dash-cd'),
      abilityCd: $('ability-cd'),
      abilityIcon: $('ability-icon'),
      zone: $('hud-zone'),
      online: $('hud-online'),
      timer: $('hud-timer'),
      portrait: $('hud-portrait'),
      minimap: $('minimap'),
      killfeed: $('killfeed'),
      toast: $('toast'),
      interact: $('interact-hint'),
      weapons: $('weapons'),
      quiz: $('quiz'),
      quizTopic: $('quiz-topic'),
      quizDiff: $('quiz-diff'),
      quizTimer: $('quiz-timer'),
      quizBar: $('quiz-timer-bar'),
      quizText: $('quiz-text'),
      quizOptions: $('quiz-options'),
      quizFeedback: $('quiz-feedback'),
      quizClose: $('quiz-close'),
      panel: $('panel'),
      panelTitle: $('panel-title'),
      panelBody: $('panel-body'),
      panelClose: $('panel-close'),
      chat: $('chat-wheel'),
      chatList: $('chat-list'),
      chatClose: $('chat-close'),
      death: $('death-screen'),
      deathInfo: $('death-info'),
      deathTimer: $('death-timer'),
      arenaBanner: $('arena-banner'),
      flash: $('game-flash'),
      vignette: $('vignette'),
      net: $('hud-net'),
      pvpChip: $('pvp-chip'),
      pvpChipCount: $('pvp-chip-count'),
      fire: $('btn-fire'),
    };

    this.bind();
    this.buildWeapons();
    this.buildChat();
  }

  bind() {
    const g = this.game;
    const on = (id, fn) => {
      const el = $(id);
      if (el) el.addEventListener('click', (e) => {
        e.preventDefault();
        g.audio.ui();
        fn();
      });
    };
    on('btn-chat', () => this.toggleChat());
    on('btn-shop', () => g.openShop());
    on('btn-bank', () => g.tryBank(true));
    on('btn-board', () => g.openLeaderboard());
    on('btn-customize', () => g.openCustomize());
    on('btn-rename', () => this.openRename());
    on('btn-wallet', () => g.openWallet());
    on('btn-mute', () => {
      const m = g.audio.toggle();
      const b = $('btn-mute');
      if (b) b.textContent = m ? '🔇' : '🔊';
      this.toast(m ? 'الصوت مكتوم' : 'الصوت يعمل', 'info');
    });
    on('btn-exit', () => g.requestExit());
    on('btn-help', () => g.openHelp());

    // قائمة الإعدادات الجانبية (إظهار/إخفاء)
    const menuToggle = $('btn-menu-toggle');
    const sideActions = $('side-actions');
    if (menuToggle && sideActions) {
      menuToggle.addEventListener('click', (e) => {
        e.preventDefault();
        const open = sideActions.classList.toggle('open');
        menuToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      });
      sideActions.querySelectorAll('.side-actions-menu .fab').forEach((btn) => {
        btn.addEventListener('click', () => {
          sideActions.classList.remove('open');
          menuToggle.setAttribute('aria-expanded', 'false');
        });
      });
    }
    on('quiz-close', () => this.hideQuiz());
    on('panel-close', () => this.closePanel());
    on('chat-close', () => this.toggleChat(false));
    on('death-respawn', () => g.respawnNow());
    const muteBtn = $('btn-mute');
    if (muteBtn) muteBtn.textContent = g.audio.muted ? '🔇' : '🔊';
  }

  buildWeapons() {
    if (!this.el.weapons) return;
    this.el.weapons.innerHTML = '';
    WEAPONS.forEach((w, i) => {
      const b = document.createElement('button');
      b.className = 'weapon-btn';
      b.dataset.weapon = String(i + 1);
      b.title = `${w.name} — ${w.desc}`;
      b.innerHTML = `<span class="w-ico" style="color:${w.color}">${w.icon}</span><span class="w-key">${i + 1}</span><span class="w-lock">🔒</span>`;
      b.addEventListener('click', () => this.game.setWeapon(i));
      this.el.weapons.appendChild(b);
    });
    this.weaponButtons = [...this.el.weapons.querySelectorAll('.weapon-btn')];
    this.updateWeapons();
  }

  updateWeapons() {
    if (!this.weaponButtons) return;
    const p = this.game.player;
    const unlocked = p?.unlockedWeapons || [];
    this.weaponButtons.forEach((b, i) => {
      b.classList.toggle('active', i === p?.weapon);
      b.classList.toggle('locked', !unlocked.includes(i));
    });
  }

  buildChat() {
    if (!this.el.chatList) return;
    this.el.chatList.innerHTML = '';
    CHAT_PHRASES.forEach((p) => {
      const b = document.createElement('button');
      b.className = 'chat-phrase';
      b.textContent = p;
      b.addEventListener('click', () => {
        this.game.say(p);
        this.toggleChat(false);
      });
      this.el.chatList.appendChild(b);
    });
  }

  show() {
    this.el.hud.classList.remove('hidden');
  }
  hide() {
    this.el.hud.classList.add('hidden');
  }

  setHUD(state) {
    const p = state.player;
    if (!p) return;
    const el = this.el;
    el.lp.textContent = fmt(p.lp);
    el.kp.textContent = fmt(p.kp);
    el.bank.textContent = fmt(p.bank);
    el.coins.textContent = fmt(p.coins);
    el.level.textContent = p.level;
    const need = state.xpNeed || 1;
    const cur = p.xp - (state.xpBase || 0);
    el.xpBar.style.width = clamp((cur / Math.max(1, need)) * 100, 0, 100) + '%';
    el.xpText.textContent = `${Math.max(0, Math.floor(cur))} / ${need}`;
    if (el.energyBar) {
      const emax = state.energyMax || 100;
      el.energyBar.style.width = clamp(((state.energy || 0) / emax) * 100, 0, 100) + '%';
    }
    if (el.energyText) el.energyText.textContent = Math.floor(state.energy || 0);
    if (el.abilityIcon && state.ability) el.abilityIcon.textContent = state.ability.icon;
    if (el.abilityBtn && state.ability) {
      el.abilityBtn.title = `${state.ability.name} (F) — ${state.ability.desc}`;
      el.abilityBtn.classList.toggle('ready', (state.cdF || 0) <= 0 && (state.energy || 0) >= state.ability.cost);
    }
    if (el.dashBtn) {
      el.dashBtn.classList.toggle('ready', (state.cdQ || 0) <= 0 && (state.energy || 0) >= ABILITIES.dash.cost);
    }
    if (el.dashCd) el.dashCd.textContent = state.cdQ > 0.05 ? Math.ceil(state.cdQ) : '';
    if (el.abilityCd) el.abilityCd.textContent = state.cdF > 0.05 ? Math.ceil(state.cdF) : '';
    el.zone.textContent = state.zone ? state.zone.name : 'الطرق الرقمية';
    el.online.textContent = `${state.online} متصل`;
    if (state.arena) {
      el.timer.textContent = state.arena.active
        ? `الحلبة ${Math.ceil(state.arena.remaining)}ث`
        : `الحلبة بعد ${fmt(Math.ceil(state.arena.nextIn / 60))}د`;
      el.timer.classList.toggle('danger', state.arena.active);
    }
    if (el.portrait) drawPortrait(el.portrait, p.avatar, state.time, { ring: false });
    this.updateWeapons();
    el.net.textContent = state.online > 1 ? '🌐' : '✓';
    el.net.title = state.netLabel || '';
    el.interact.classList.toggle('hidden', !state.interact);
    if (state.interact) {
      el.interact.querySelector('b').textContent = state.interact.label;
    }
    // بوابة PvP: شارة فوق الجويستيك + زر إطلاق باهت طول ما اللاعب مقفول (أونلاين فقط).
    const pvpLocked = !!(this.game.authority && this.game.authority.isActive) && p.pvpUnlocked === false;
    if (el.pvpChip) {
      el.pvpChip.classList.toggle('hidden', !pvpLocked);
      if (pvpLocked && el.pvpChipCount) {
        el.pvpChipCount.textContent = `${Math.max(0, p.pvpCorrect | 0)}/${Math.max(1, p.pvpNeeded || 10)}`;
      }
    }
    if (el.fire) el.fire.classList.toggle('pvp-locked', pvpLocked);
  }

  toast(msg, type = 'info', ms = 2400) {
    const t = this.el.toast;
    if (!t) return;
    t.textContent = msg;
    t.className = `toast show ${type}`;
    clearTimeout(this._toastT);
    this._toastT = setTimeout(() => {
      t.className = 'toast';
    }, ms);
  }

  killfeed(killer, victim, kp, color = '#ef4444') {
    const t = this.el.killfeed;
    if (!t) return;
    const row = document.createElement('div');
    row.className = 'feed-row';
    row.style.setProperty('--c', color);
    row.innerHTML = `<b>${escapeHtml(killer)}</b><span>⚔</span><b>${escapeHtml(victim)}</b>${
      kp ? `<em>+${fmt(kp)} KP</em>` : ''
    }`;
    t.appendChild(row);
    setTimeout(() => row.classList.add('out'), 4200);
    setTimeout(() => row.remove(), 5000);
    while (t.children.length > 4) t.firstChild.remove();
  }

  // ---------------- السؤال ----------------
  showQuiz(question, seconds, onAnswer, onTimeout) {
    this.quizAnswered = false;
    this.quizOnAnswer = onAnswer;
    this.quizOnTimeout = onTimeout;
    const el = this.el;
    const diff = DIFFICULTY[question.difficulty] || DIFFICULTY.easy;
    el.quizTopic.textContent = `${question.topic || 'درس'} · ${question.type === 'tf' ? 'صح / خطأ' : 'اختيار متعدد'}`;
    el.quizDiff.textContent = diff.name;
    el.quizDiff.style.color = diff.color;
    el.quizDiff.style.borderColor = diff.color;
    el.quizText.textContent = question.text;
    el.quizFeedback.className = 'quiz-feedback hidden';
    el.quizFeedback.innerHTML = '';
    el.quizOptions.innerHTML = '';
    el.quizOptions.classList.remove('hidden');
    el.quizClose.classList.add('hidden');
    question.options.forEach((opt, i) => {
      const b = document.createElement('button');
      b.className = 'quiz-option';
      b.innerHTML = `<span class="opt-key">${question.type === 'tf' ? (i === 0 ? '✓' : '✕') : ['أ', 'ب', 'ج', 'د'][i] || i + 1}</span><span class="opt-text">${escapeHtml(opt)}</span>`;
      b.addEventListener('click', () => this.answer(i));
      el.quizOptions.appendChild(b);
    });
    el.quiz.classList.remove('hidden');
    el.quizTimer.textContent = seconds;
    this.quizDeadline = performance.now() + seconds * 1000;
    this.quizDuration = seconds;
    el.quizBar.style.width = '100%';
    clearInterval(this.quizTimer);
    this.quizTick();
    this.quizTimer = setInterval(() => this.quizTick(), 100);
    this.game.pauseForQuiz(true);
  }

  quizTick() {
    const left = (this.quizDeadline - performance.now()) / 1000;
    if (left <= 0) {
      clearInterval(this.quizTimer);
      this.quizTimer = null;
      this.el.quizTimer.textContent = '0';
      this.el.quizBar.style.width = '0%';
      if (!this.quizAnswered) {
        this.quizAnswered = true;
        this.lockOptions(-1);
        if (this.quizOnTimeout) this.quizOnTimeout();
      }
      return;
    }
    const ratio = clamp(left / this.quizDuration, 0, 1);
    this.el.quizTimer.textContent = Math.ceil(left);
    this.el.quizBar.style.width = ratio * 100 + '%';
    this.el.quizBar.style.background =
      ratio > 0.5 ? '#22d3ee' : ratio > 0.25 ? '#f59e0b' : '#ef4444';
  }

  answer(index) {
    if (this.quizAnswered) return;
    this.quizAnswered = true;
    clearInterval(this.quizTimer);
    this.quizTimer = null;
    this.lockOptions(index);
    if (this.quizOnAnswer) this.quizOnAnswer(index);
  }

  lockOptions(choice) {
    const btns = [...this.el.quizOptions.querySelectorAll('.quiz-option')];
    btns.forEach((b, i) => {
      b.classList.add('locked');
      if (i === choice) b.classList.add('chosen');
    });
  }

  quizResult(correct, details = {}) {
    const el = this.el;
    el.quizOptions.classList.add('hidden');
    el.quizFeedback.className = `quiz-feedback ${correct ? 'ok' : 'bad'}`;
    const reward = details.rewardText || '';
    el.quizFeedback.innerHTML = correct
      ? `<div class="fb-icon">✓</div><div class="fb-title">إجابة صحيحة!</div><div class="fb-reward">${reward}</div><div class="fb-note">${
          details.note || 'أضفت نقاطك — البنك يحميها.'
        }</div>`
      : `<div class="fb-icon">✕</div><div class="fb-title">إجابة غير صحيحة</div><div class="fb-note">${
          details.correctText ? `الصحيح: <b>${escapeHtml(details.correctText)}</b>` : ''
        }</div><div class="fb-note">${
          details.note || 'الصندوق مقفول مؤقتًا — جرّب غيره.'
        }</div>`;
    el.quizClose.classList.remove('hidden');
  }

  hideQuiz() {
    clearInterval(this.quizTimer);
    this.quizTimer = null;
    this.el.quiz.classList.add('hidden');
    this.game.pauseForQuiz(false);
    this.game.activeBox = null;
    this.game.currentQuestion = null;
  }

  // ---------------- النوافذ ----------------
  openPanel(title, html, opts = {}) {
    this.el.panelTitle.textContent = title;
    this.el.panelBody.innerHTML = html;
    this.el.panel.classList.remove('hidden');
    this.panelMode = opts.mode || '';
    this.game.pauseForPanel(true);
    if (opts.onMount) opts.onMount(this.el.panelBody);
  }

  closePanel() {
    this.el.panel.classList.add('hidden');
    this.panelMode = '';
    this.game.pauseForPanel(false);
  }

  toggleChat(force) {
    const show = force == null ? this.el.chat.classList.contains('hidden') : force;
    this.el.chat.classList.toggle('hidden', !show);
    if (show) this.game.pauseForPanel(true);
    else if (this.el.panel.classList.contains('hidden')) this.game.pauseForPanel(false);
  }

  showDeath(info) {
    this.el.death.classList.remove('hidden');
    this.el.deathInfo.innerHTML = info;
  }
  updateDeathTimer(sec) {
    const el = $('death-timer');
    if (el) el.textContent = Math.max(0, Math.ceil(sec));
  }
  hideDeath() {
    this.el.death.classList.add('hidden');
  }

  arenaBanner(title, sub, ms = 3200) {
    const el = this.el.arenaBanner;
    if (!el) return;
    el.innerHTML = `<h2>${title}</h2><p>${sub}</p>`;
    el.classList.add('show');
    clearTimeout(this._arenaT);
    this._arenaT = setTimeout(() => el.classList.remove('show'), ms);
  }

  flash(color = 'rgba(225,29,49,0.35)') {
    const f = this.el.flash;
    if (!f) return;
    f.style.background = color;
    f.classList.remove('go');
    void f.offsetWidth;
    f.classList.add('go');
  }

  setLowHp(on) {
    if (this.el.vignette) this.el.vignette.classList.toggle('low', on);
  }

  // ---------------- محتوى النوافذ ----------------
  renderCustomize() {
    clearInterval(this._customT);
    const p = this.game.player;
    const av = p.avatar;
    const coins = Math.round(p.coins || 0);
    const rows = [
      { key: 'skin', title: 'لون البشرة', items: SKIN_TONES, type: 'color' },
      { key: 'hair', title: 'الشعر', items: HAIRS, type: 'hair' },
      { key: 'outfit', title: 'اللبس', items: OUTFITS, type: 'outfit' },
      { key: 'hat', title: 'القبعة', items: HATS, type: 'hat' },
      { key: 'trail', title: 'أثر الحركة', items: TRAILS, type: 'trail' },
    ];
    const kitHtml = `
      <div class="custom-row kit-row">
        <div class="custom-label">الشخصية والقوة الخارقة — الأسعار بالكوينز</div>
        <div class="custom-opts kit-opts">
          ${KITS.map((k) => {
            const owned = (p.unlockedKits || []).includes(k.id);
            const active = p.kit === k.id;
            const tier = TIERS[k.tier] || TIERS[1];
            return `<button class="kit-card ${active ? 'on' : ''} ${owned ? '' : 'locked'}" data-kit="${k.id}" title="${escapeHtml(k.desc)}">
              <b>${k.name}</b><span>${k.role} · <i style="color:${tier.color}">${tier.name}</i></span>
              <em>${ABILITIES[k.ability].icon} ${ABILITIES[k.ability].name}</em>
              <strong class="kit-price">${owned ? (active ? 'مجهّزة ✓' : 'مملوكة') : k.price + ' كوينز'}</strong>
            </button>`;
          }).join('')}
        </div>
      </div>`;
    const powerHtml = `
      <div class="custom-row kit-row">
        <div class="custom-label">القدرة F — اشترِ القوة وجهّزها</div>
        <div class="custom-opts kit-opts">
          ${Object.values(ABILITIES)
            .filter((a) => a.id !== 'dash')
            .map((a) => {
              const owned = (p.unlockedAbilities || []).includes(a.id);
              const active = p.abilityId === a.id;
              const tier = TIERS[a.tier] || TIERS[1];
              return `<button class="kit-card ability-card ${active ? 'on' : ''} ${owned ? '' : 'locked'}" data-ability="${a.id}" title="${escapeHtml(a.desc)}">
                <b>${a.icon} ${a.name}</b>
                <span>${a.cost} ⚡ · ${a.cooldown}ث · <i style="color:${tier.color}">${tier.name}</i></span>
                <strong class="kit-price">${owned ? (active ? 'مجهّزة ✓' : 'مملوكة') : a.price + ' كوينز'}</strong>
              </button>`;
            })
            .join('')}
        </div>
      </div>`;
    const html = `
      <div class="shop-head">رصيدك: <b>${fmt(coins)}</b> كوينز &nbsp;·&nbsp; كل شخصية تشمل قوتها وزيّها المميز.</div>
      <div class="custom-wrap">
        <div class="custom-preview">
          <canvas id="custom-portrait"></canvas>
          <div class="custom-name">${escapeHtml(p.name)}</div>
          <div class="custom-sub">مستوى ${p.level} · ${fmt(p.lp)} LP</div>
        </div>
        <div class="custom-controls">
          ${kitHtml}
          ${powerHtml}
          ${rows
            .map(
              (r) => `
            <div class="custom-row">
              <div class="custom-label">${r.title}</div>
              <div class="custom-opts">
                ${r.items
                  .map((it, i) => {
                    const active = av[r.key] === i;
                    const owned = r.key !== 'outfit' || (p.unlockedOutfits || []).includes(i);
                    const swatch =
                      r.type === 'color' || r.type === 'trail'
                        ? `<i style="background:${it.color}"></i>`
                        : r.type === 'outfit'
                          ? `<i style="background:${it.color}"></i>`
                          : r.type === 'hair'
                            ? `<i style="background:${it.color};border-radius:50% 50% 20% 20%"></i>`
                            : `<i class="hat-i hat-${it.type}"></i>`;
                    const lock = owned ? '' : `<em class="lock-badge">🔒${it.price}</em>`;
                    const title = owned ? it.name : `${it.name} — ${it.price} كوينز`;
                    return `<button class="swatch ${active ? 'on' : ''} ${owned ? '' : 'locked'}" data-av="${r.key}" data-v="${i}" title="${title}">${swatch}${lock}<span>${it.name}</span></button>`;
                  })
                  .join('')}
              </div>
            </div>`,
            )
            .join('')}
          <button class="primary wide" id="custom-done">تم — ارجع للعالم</button>
        </div>
      </div>`;
    this.openPanel('تخصيص الشخصية', html, {
      mode: 'custom',
      onMount: (body) => {
        body.querySelectorAll('[data-kit]').forEach((b) => {
          b.addEventListener('click', () => {
            this.game.setKit(b.dataset.kit);
          });
        });
        body.querySelectorAll('[data-ability]').forEach((b) => {
          b.addEventListener('click', () => {
            this.game.setAbility(b.dataset.ability);
          });
        });
        const cv = body.querySelector('#custom-portrait');
        const redraw = () => {
          if (cv) drawPortrait(cv, p.avatar, performance.now() / 1000);
        };
        redraw();
        clearInterval(this._customT);
        this._customT = setInterval(redraw, 80);
        body.querySelectorAll('[data-av]').forEach((b) => {
          b.addEventListener('click', () => {
            const key = b.dataset.av;
            const v = Number(b.dataset.v);
            if (key === 'outfit') {
              this.game.equipOutfit(v);
              return;
            }
            p.avatar[key] = v;
            this.game.saveProfile();
            body.querySelectorAll(`[data-av="${key}"]`).forEach((x) => x.classList.toggle('on', x === b));
            this.game.audio.ui();
            redraw();
          });
        });
        const done = body.querySelector('#custom-done');
        if (done) done.addEventListener('click', () => this.closePanel());
      },
    });
  }

  refreshCustomize() {
    if (this.panelMode === 'custom' && !this.el.panel.classList.contains('hidden')) this.renderCustomize();
  }

  refreshShop() {
    if (this.panelMode === 'shop' && !this.el.panel.classList.contains('hidden')) this.renderShop();
  }

  renderShop() {
    const p = this.game.player;
    const coins = Math.round(p.coins || 0);
    const tierBadge = (t) => {
      const tier = TIERS[t] || TIERS[1];
      return `<span class="tier-badge" style="color:${tier.color};border-color:${tier.color}">${tier.name}</span>`;
    };
    const unlockedW = p.unlockedWeapons || [];
    const weaponCards = WEAPONS.map((w, i) => {
      const owned = unlockedW.includes(i);
      const active = p.weapon === i;
      return `
        <button class="shop-item weapon-shop ${owned ? 'owned' : 'locked'} ${active ? 'active' : ''}" data-buy-weapon="${i}">
          <i style="background:${w.color};color:#04121a">${w.icon}</i>
          <b>${w.name}</b>
          ${tierBadge(w.tier)}
          <span class="w-stat">${w.damage} ضرر · ${w.cooldown}ث${w.pierce ? ' · اختراق' : ''}${w.chain ? ' · سلسلة' : ''}</span>
          <span class="price">${owned ? (active ? 'مجهّز ✓' : 'مملوك') : w.price + ' كوينز'}</span>
        </button>`;
    }).join('');
    const unlockedK = p.unlockedKits || [];
    const kitCards = KITS.map((k) => {
      const owned = unlockedK.includes(k.id);
      const active = p.kit === k.id;
      return `
        <button class="shop-item kit-shop ${owned ? 'owned' : 'locked'} ${active ? 'active' : ''}" data-buy-kit="${k.id}">
          <i class="kit-avatar" style="background:${k.color}">${k.name.slice(0, 1)}</i>
          <b>${k.name}</b>
          ${tierBadge(k.tier)}
          <span class="w-stat">${k.role} · ${ABILITIES[k.ability].icon} ${ABILITIES[k.ability].name}</span>
          <span class="price">${owned ? (active ? 'مجهّزة ✓' : 'مملوكة') : k.price + ' كوينز'}</span>
        </button>`;
    }).join('');
    const abilityCards = Object.values(ABILITIES)
      .filter((a) => a.id !== 'dash')
      .map((a) => {
        const owned = (p.unlockedAbilities || []).includes(a.id);
        const active = p.abilityId === a.id;
        return `
          <button class="shop-item ability-shop ${owned ? 'owned' : 'locked'} ${active ? 'active' : ''}" data-buy-ability="${a.id}" title="${escapeHtml(a.desc)}">
            <i style="background:rgba(168,85,247,0.16);color:#c4b5fd">${a.icon}</i>
            <b>${a.name}</b>
            ${tierBadge(a.tier)}
            <span class="w-stat">${a.cost} ⚡ · ${a.cooldown}ث</span>
            <span class="price">${owned ? (active ? 'مجهّزة ✓' : 'مملوكة') : a.price + ' كوينز'}</span>
          </button>`;
      })
      .join('');
    const outfitCards = OUTFITS.map((o, i) => {
      const owned = (p.unlockedOutfits || []).includes(i);
      const active = p.avatar.outfit === i;
      return `
        <button class="shop-item outfit-shop ${owned ? 'owned' : 'locked'} ${active ? 'active' : ''}" data-buy-outfit="${i}">
          <i style="background:${o.color}"></i>
          <b>لبس ${o.name}</b>
          ${tierBadge(o.tier)}
          <span class="price">${owned ? (active ? 'مجهّز ✓' : 'مملوك') : o.price + ' كوينز'}</span>
        </button>`;
    }).join('');
    const html = `
      <div class="shop-head">رصيدك: <b>${fmt(coins)}</b> كوينز &nbsp;·&nbsp; نقاط البنك: <b>${fmt(p.bank)}</b> KP</div>
      <p class="shop-tip">كوينز تُجمع من الإجابات الصحيحة في الصناديق (4–10 حسب الصعوبة) ومن الفوز بالحلبة. العناصر النادرة تحتاج صبرًا — اجمع ولا تستعجل.</p>
      <div class="shop-section-title">الأسلحة — القوة تحدد السعر</div>
      <div class="shop-grid weapons-grid">${weaponCards}</div>
      <div class="shop-section-title">الشخصيات والقوى الخارقة — كل شخصية تشمل قوتها وزيّها</div>
      <div class="shop-grid kits-grid">${kitCards}</div>
      <div class="shop-section-title">القدرات F — اشترِ القوة وبدّلها متى شئت</div>
      <div class="shop-grid ability-grid">${abilityCards}</div>
      <div class="shop-section-title">الأزياء — كلما زادت الندرة زاد السعر</div>
      <div class="shop-grid">${outfitCards}</div>
      <button class="primary wide" id="shop-custom">افتح التخصيص</button>
      <p class="tiny muted">القبعات وآثار الحركة مجانية من التخصيص. البنك آمن ولا يمكن سرقته، والكوينز لا تُسرق بالموت.</p>`;
    this.openPanel('متجر الأسلحة والقوى والأزياء', html, {
      mode: 'shop',
      onMount: (body) => {
        body.querySelectorAll('[data-buy-weapon]').forEach((b) => {
          b.addEventListener('click', () => {
            this.game.audio.ui();
            this.game.buyWeapon(Number(b.dataset.buyWeapon));
          });
        });
        body.querySelectorAll('[data-buy-kit]').forEach((b) => {
          b.addEventListener('click', () => {
            this.game.audio.ui();
            this.game.buyKit(b.dataset.buyKit);
          });
        });
        body.querySelectorAll('[data-buy-ability]').forEach((b) => {
          b.addEventListener('click', () => {
            this.game.audio.ui();
            this.game.buyAbility(b.dataset.buyAbility);
          });
        });
        body.querySelectorAll('[data-buy-outfit]').forEach((b) => {
          b.addEventListener('click', () => {
            this.game.audio.ui();
            this.game.buyOutfit(Number(b.dataset.buyOutfit));
          });
        });
        const b = body.querySelector('#shop-custom');
        if (b) b.addEventListener('click', () => this.renderCustomize());
      },
    });
  }

  renderLeaderboard(rows) {
    const medals = ['🥇', '🥈', '🥉'];
    const html = `
      <div class="lb-head"><span>#</span><span>الطالب</span><span>LP</span><span>KP</span><span>مستوى</span></div>
      <div class="lb-list">
        ${rows
          .map(
            (r, i) => `
          <div class="lb-row ${r.self ? 'self' : ''}">
            <span class="lb-rank">${medals[i] || i + 1}</span>
            <span class="lb-name">${escapeHtml(r.name)}${r.self ? ' <em>أنت</em>' : ''}</span>
            <span class="lb-lp">${fmt(r.lp)}</span>
            <span class="lb-kp">${fmt(r.kp)}</span>
            <span class="lb-lv">Lv${r.level}</span>
          </div>`,
          )
          .join('')}
      </div>
      <p class="tiny muted">ترتيب الترم — نقاط LP للدرجات، وKP للمنافسة. كل لاعب يظهر هنا باسمه الحقيقي.</p>`;
    this.openPanel('ليدربورد الترم', html, { mode: 'board' });
  }

  renderHelp() {
    const html = `
      <div class="help-grid">
        <div class="help-card"><b>الحركة</b><p>WASD / الأسهم، أو الجويستيك على اللمس.</p></div>
        <div class="help-card"><b>التصويب والقتال</b><p>الماوس + كليك، أو زر الإطلاق. المسافة أيضًا تطلق.</p></div>
        <div class="help-card"><b>فتح صندوق</b><p>اقترب من الصندوق واضغط E أو زر التفاعل.</p></div>
        <div class="help-card"><b>البنك</b><p>قف عند البنك في الساحة الآمنة واضغط E لإيداع KP.</p></div>
        <div class="help-card"><b>الأسلحة</b><p>1–6 للتبديل. بلازما مجانية، والباقي يُفتح بالكوينز من المتجر — القوة تحدد السعر.</p></div>
        <div class="help-card"><b>القدرات</b><p>Q = اندفاع سريع (تفادي). F = قوتك الخارقة (درع / شفاء / شحن زائد / تباطؤ). اشترِ القوة وجهّزها من التخصيص أو المتجر.</p></div>
        <div class="help-card"><b>الطاقة والكوينز</b><p>الطاقة تتجدد، وكل إجابة صحيحة +20 طاقة و4–10 كوينز حسب صعوبة السؤال.</p></div>
        <div class="help-card"><b>الحماية</b><p>أول 5 دقايق ولحد مستوى 5 مش هتتأذى. بعد القتل 3 ثواني مناعة.</p></div>
        <div class="help-card"><b>فتح PvP</b><p>في اللعب الجماعي: جاوب 10 أسئلة صح من صناديق مختلفة (كل صندوق مرة واحدة في الجلسة) عشان تقدر تهاجم لاعبين. قبل كده ممنوع تهجم ومحدش يقدر يقتلك — والعدّاد بيبدأ من الأول لو خرجت ودخلت تاني.</p></div>
        <div class="help-card"><b>الخسارة</b><p>الموت يخسر KP المحمولة فقط. البنك واللبس آمنين.</p></div>
        <div class="help-card"><b>الحلبة</b><p>كل 30 دقيقة — دايرة بتقفل، آخر واحد يصمد ياخد مكافأة كبيرة.</p></div>
      </div>
      <div class="debug-row">
        <button id="dbg-arena">🏟️ ابدأ الحلبة الآن</button>
        <button id="dbg-kp">⚔️ أضف 100 KP</button>
        <button id="dbg-bank">🏦 اذهب للبنك</button>
      </div>`;
    this.openPanel('طريقة اللعب', html, {
      onMount: (body) => {
        const arena = body.querySelector('#dbg-arena');
        const kp = body.querySelector('#dbg-kp');
        const bank = body.querySelector('#dbg-bank');
        if (arena) arena.addEventListener('click', () => this.game.debugStartArena());
        if (kp) kp.addEventListener('click', () => this.game.debugAddKp());
        if (bank) {
          bank.addEventListener('click', () => {
            this.game.player.x = 1800;
            this.game.player.y = 1150;
            this.game.camera.x = 1800;
            this.game.camera.y = 1150;
            this.closePanel();
            this.toast('وصلت للبنك — اضغط E أو زر التفاعل', 'info');
          });
        }
      },
    });
  }

  renameErrorText(res = {}) {
    const until = res.until ? new Date(res.until) : null;
    const when = until && !isNaN(until)
      ? until.toLocaleString('ar-EG', { dateStyle: 'short', timeStyle: 'short' })
      : '';
    switch (res.error) {
      case 'name_invalid':
        return 'الاسم لازم يكون 2–16 حرفًا (عربي/إنجليزي/أرقام/_ ومسافة) وفيه حرف أو رقم.';
      case 'name_reserved':
        return 'الاسم ده محجوز للإدارة — اختار اسم تاني.';
      case 'name_cooldown':
        return `تقدر تغيّر اسمك مرة كل 24 ساعة.${when ? ` جرّب بعد ${when}.` : ''}`;
      case 'unauthorized':
        return 'انتهت الجلسة — ارجع للمنصة واضغط «العب» تاني.';
      case 'offline':
        return 'تعذّر الاتصال بالسيرفر — اتأكد من الإنترنت وجرّب تاني.';
      default:
        return 'تعذّر حفظ الاسم — جرّب تاني.';
    }
  }

  openRename() {
    const g = this.game;
    const current = g.player.name || '';
    const html = `
      <div class="rename-wrap">
        <p class="muted">الاسم الظاهر للاعبين الآخرين. من 2 إلى 16 حرفًا (عربي/إنجليزي/أرقام/_ ومسافة). تغيير الاسم متاح مرة كل 24 ساعة.</p>
        <label class="field">
          <span>الاسم الجديد</span>
          <input id="rename-input" maxlength="16" autocomplete="off" spellcheck="false" value="${escapeHtml(current)}" placeholder="مثال: أحمد_كود" />
        </label>
        <p id="rename-msg" class="menu-error rename-msg"></p>
        <div class="rename-actions">
          <button id="rename-save" class="primary wide" type="button">حفظ الاسم</button>
          <button id="rename-cancel" class="ghost wide" type="button">إلغاء</button>
        </div>
      </div>`;
    this.openPanel('تغيير الاسم', html, {
      mode: 'rename',
      onMount: (body) => {
        const input = body.querySelector('#rename-input');
        const msg = body.querySelector('#rename-msg');
        const save = body.querySelector('#rename-save');
        const cancel = body.querySelector('#rename-cancel');
        const setMsg = (text) => {
          if (!msg) return;
          msg.textContent = text || '';
        };
        const submit = async () => {
          if (!input || !save || save.disabled) return;
          if (input.value.trim() === current) {
            setMsg('اكتب اسمًا جديدًا الأول.');
            input.focus();
            return;
          }
          save.disabled = true;
          save.textContent = '⏳ جاري الحفظ...';
          const res = await g.renamePlayer(input.value);
          if (save.isConnected) {
            save.disabled = false;
            save.textContent = 'حفظ الاسم';
          }
          if (!res || !res.ok) {
            setMsg(this.renameErrorText(res || {}));
            return;
          }
          g.audio.levelUp();
          this.closePanel();
          this.toast(`✅ بقى اسمك: ${g.player.name}`, 'ok', 3000);
        };
        save?.addEventListener('click', submit);
        cancel?.addEventListener('click', () => this.closePanel());
        input?.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') submit();
        });
        input?.focus();
        input?.select?.();
      },
    });
  }

  // ---------------- تحويل الكوينز إلى نقاط (جسر المنصة) ----------------
  walletErrorText(res = {}) {
    switch (res.error) {
      case 'insufficient_gc':
        return `معاك ${fmt(res.coins || 0)} كوينز بس — محتاج ${fmt(res.gc || 0)} كوينز للتحويل ده.`;
      case 'invalid_points':
        return 'اكتب عدد نقاط صحيح (رقم صحيح من 1 لـ 1,000,000).';
      case 'invalid_transfer':
        return 'مفتاح العملية غير صحيح — جرّب مرة تانية.';
      case 'platform_required':
        return 'حساب اللعبة ده مش مربوط بحساب المنصة، فمش متاح تحويل الكوينز لنقاط. ادخل من المنصة واضغط «العب».';
      case 'platform_blocked':
        return res.refunded
          ? 'حساب المنصة محظور، فتم إرجاع كوينزك.'
          : 'حساب المنصة محظور، وحصلت مشكلة في إرجاع الكوينز — اضغط «تحويل إلى نقاط» تاني للمحاولة.';
      case 'platform_account_missing':
        return res.refunded
          ? 'حساب المنصة مش موجود، فتم إرجاع كوينزك.'
          : 'حساب المنصة مش موجود، وحصلت مشكلة في إرجاع الكوينز — اضغط «تحويل إلى نقاط» تاني للمحاولة.';
      case 'platform_unreachable':
        if (res.pending && !res.refunded) {
          return 'تعذّر الاتصال بالمنصة، والنقاط لسه محجوزة في عملية التحويل — اضغط «تحويل إلى نقاط» تاني وهنكمّل نفس العملية.';
        }
        return res.refunded
          ? 'تعذّر الاتصال بالمنصة، فتم إرجاع كوينزك. جرّب تاني.'
          : 'تعذّر الاتصال بالمنصة. جرّب تاني.';
      case 'transfer_closed':
      case 'transfer_conflict':
        return 'العملية دي انتهت صلاحيتها — اضغط «تحويل إلى نقاط» تاني.';
      case 'banned':
        return 'حسابك في اللعبة محظور.';
      case 'unauthorized':
        return 'انتهت الجلسة — ارجع للمنصة واضغط «العب» تاني.';
      case 'offline':
        return 'تعذّر الاتصال بالسيرفر — اتأكد من الإنترنت وجرّب تاني.';
      default:
        return 'تعذّر إتمام التحويل — جرّب تاني.';
    }
  }

  openWallet() {
    const g = this.game;
    const html = `
      <div class="wallet-wrap">
        <div class="wallet-head">
          <div class="wallet-stat"><span>كوينز اللعبة</span><b id="wallet-coins">${fmt(g.player.coins || 0)}</b></div>
          <div class="wallet-stat"><span>سعر التحويل</span><b>1 نقطة = 10 كوينز</b></div>
        </div>
        <p class="muted" id="wallet-link-note">حوّل كوينزك من اللعبة لنقاط في حساب المنصة. التحويل مفتوح بدون حد يومي.</p>
        <label class="field">
          <span>عدد النقاط</span>
          <input id="wallet-points" type="number" inputmode="numeric" min="1" step="1" placeholder="مثال: 5" />
        </label>
        <p class="muted" id="wallet-cost">التكلفة: 0 كوينز</p>
        <p id="wallet-msg" class="menu-error wallet-msg"></p>
        <button id="wallet-convert" class="primary wide" type="button">تحويل إلى نقاط</button>
        <div class="wallet-history">
          <div class="wallet-history-title">آخر عمليات التحويل</div>
          <div id="wallet-list"><p class="muted">جاري تحميل آخر العمليات...</p></div>
        </div>
      </div>`;

    this.openPanel('تحويل الكوينز إلى نقاط', html, {
      mode: 'wallet',
      onMount: (body) => {
        const input = body.querySelector('#wallet-points');
        const cost = body.querySelector('#wallet-cost');
        const msg = body.querySelector('#wallet-msg');
        const btn = body.querySelector('#wallet-convert');
        const coinsEl = body.querySelector('#wallet-coins');
        const list = body.querySelector('#wallet-list');
        const note = body.querySelector('#wallet-link-note');
        let linked = true;
        let busy = false;
        let pendingKey = null;
        let pendingPoints = 0;

        const setMsg = (text, ok = false) => {
          if (!msg) return;
          msg.textContent = text || '';
          msg.classList.toggle('ok', !!ok);
        };
        const coinsNow = () => Math.round(g.player.coins || 0);
        const pointsValue = () => {
          const raw = input ? String(input.value || '').trim() : '';
          if (!/^\d+$/.test(raw)) return null;
          const n = Number(raw);
          return Number.isSafeInteger(n) && n >= 1 && n <= 1000000 ? n : null;
        };
        const isPendingRetry = (p) => pendingKey !== null && pendingPoints === p;
        const refresh = () => {
          const p = pointsValue();
          const retry = !!p && isPendingRetry(p);
          const coins = coinsNow();
          if (cost) {
            if (!p) cost.textContent = 'التكلفة: 0 كوينز';
            else if (retry) cost.textContent = `إكمال العملية المعلّقة: ${fmt(p * 10)} كوينز محجوزة بالفعل`;
            else if (p * 10 > coins) cost.textContent = `التكلفة: ${fmt(p * 10)} كوينز — معاك ${fmt(coins)} كوينز بس`;
            else cost.textContent = `التكلفة: ${fmt(p * 10)} كوينز`;
          }
          if (btn) btn.disabled = busy || !linked || !p || (!retry && p * 10 > coins);
          if (coinsEl) coinsEl.textContent = fmt(coins);
        };
        const timeText = (iso) => {
          if (!iso) return '';
          const d = new Date(iso);
          return isNaN(d) ? '' : d.toLocaleString('ar-EG', { dateStyle: 'short', timeStyle: 'short' });
        };
        const statusText = { pending: 'قيد التنفيذ', completed: 'تم', refunded: 'تم الإرجاع', failed: 'فشل' };
        const renderList = (transfers) => {
          if (!list) return;
          const rows = Array.isArray(transfers) ? transfers.slice(0, 10) : [];
          if (!rows.length) {
            list.innerHTML = '<p class="muted">مفيش عمليات تحويل لسه.</p>';
            return;
          }
          list.innerHTML = rows.map((t) => {
            const outgoing = t.from === 'game';
            const title = outgoing ? 'تحويل من اللعبة للمنصة' : 'تحويل من المنصة للعبة';
            const amount = outgoing ? `+${fmt(t.points)} نقطة` : `+${fmt(t.gc)} كوينز`;
            const st = statusText[t.status] || t.status || '';
            return `<div class="wallet-row ${outgoing ? 'out' : 'in'}">
              <div><b>${escapeHtml(title)}</b><span>${escapeHtml(timeText(t.at))}</span></div>
              <div class="wallet-row-amt"><b>${escapeHtml(amount)}</b><span>${escapeHtml(st)}</span></div>
            </div>`;
          }).join('');
        };
        const load = async () => {
          const data = await g.loadWalletInfo();
          linked = !!(data && data.linked);
          if (data && data.transfers) {
            renderList(data.transfers);
            // استرجاع عملية معلّقة (اتخصم كوينز ومستنية تأكيد المنصة) بعد إعادة
            // فتح النافذة أو تحديث الصفحة، عشان نفس مفتاح الـ idempotency يكمّلها.
            const pending = (data.transfers || []).find(
              (t) => t && t.from === 'game' && t.status === 'pending' && typeof t.id === 'string' && t.id.startsWith('g:') && Number(t.points) >= 1,
            );
            if (pending && pendingKey === null) {
              pendingKey = pending.id.slice(2);
              pendingPoints = Number(pending.points) || 0;
              if (input && !input.value && pendingPoints > 0) input.value = String(pendingPoints);
              if (msg && !msg.textContent) {
                setMsg(`عندك عملية تحويل معلّقة (${fmt(pendingPoints)} نقطة) — اضغط «تحويل إلى نقاط» لإكمالها.`);
              }
            }
          }
          if (note) {
            note.textContent = linked
              ? 'حوّل كوينزك من اللعبة لنقاط في حساب المنصة. التحويل مفتوح بدون حد يومي.'
              : 'حساب اللعبة ده مش مربوط بحساب المنصة، فمش متاح تحويل الكوينز لنقاط. ادخل من المنصة واضغط «العب».';
          }
          refresh();
        };
        const submit = async () => {
          if (busy || !linked) return;
          const p = pointsValue();
          if (!p) {
            setMsg('اكتب عدد نقاط صحيح (رقم صحيح من 1 لـ 1,000,000).');
            return;
          }
          if (p * 10 > coinsNow() && !isPendingRetry(p)) {
            setMsg(`معاك ${fmt(coinsNow())} كوينز بس — محتاج ${fmt(p * 10)} كوينز للتحويل ده.`);
            return;
          }
          if (pendingKey === null || pendingPoints !== p) {
            pendingKey = (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function')
              ? globalThis.crypto.randomUUID()
              : `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
            pendingPoints = p;
          }
          busy = true;
          setMsg('');
          if (btn) btn.textContent = '⏳ جاري التحويل...';
          refresh();
          const res = await g.convertCoinsToPoints(p, pendingKey);
          busy = false;
          if (!btn.isConnected) return;
          btn.textContent = 'تحويل إلى نقاط';
          if (res && res.ok) {
            pendingKey = null;
            pendingPoints = 0;
            g.audio.levelUp();
            if (input) input.value = '';
            setMsg(`✅ تم تحويل ${fmt(res.gc)} كوينز إلى ${fmt(res.points)} نقطة في حساب المنصة.`, true);
            this.toast(`✅ +${fmt(res.points)} نقطة في حساب المنصة`, 'ok', 3000);
            refresh();
            load();
          } else {
            const err = (res && res.error) || 'server';
            if (!(res && res.retryable)) {
              pendingKey = null;
              pendingPoints = 0;
            }
            setMsg(this.walletErrorText(res || {}));
            refresh();
            if (err !== 'invalid_points' && err !== 'platform_required') load();
          }
        };
        input?.addEventListener('input', () => {
          setMsg('');
          refresh();
        });
        btn?.addEventListener('click', submit);
        input?.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') submit();
        });
        this._walletRefresh = refresh;
        refresh();
        load();
      },
    });
  }

  onWalletCoins() {
    // مزامنة رصيد الكوينز مع نافذة التحويل لو مفتوحة وقت رسالة WebSocket.
    if (this.panelMode === 'wallet' && typeof this._walletRefresh === 'function') this._walletRefresh();
  }

  renderExit(info) {
    const html = `
      <div class="exit-wrap">
        <div class="exit-big">${info.banked > 0 ? '+' + fmt(info.banked) : '0'}</div>
        <div class="muted">نقاط KP تم تحويلها للبنك تلقائيًا</div>
        <div class="exit-stats">
          <div><b>${fmt(info.lp)}</b><span>LP هذا الترم</span></div>
          <div><b>${fmt(info.bank)}</b><span>رصيد البنك</span></div>
          <div><b>${info.kills}</b><span>انتصارات</span></div>
          <div><b>${info.level}</b><span>المستوى</span></div>
        </div>
        <button class="primary wide" id="exit-confirm">العودة للقائمة الرئيسية</button>
        <button class="ghost wide" id="exit-cancel">كمّل لعب</button>
      </div>`;
    this.openPanel('ملخص الجلسة', html, {
      mode: 'exit',
      onMount: (body) => {
        body.querySelector('#exit-confirm').addEventListener('click', () => this.game.leaveWorld());
        body.querySelector('#exit-cancel').addEventListener('click', () => this.closePanel());
      },
    });
  }
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
