// واجهة المستخدم: HUD، النوافذ، السؤال، الشات، الإشعارات
import {
  CHAT_PHRASES,
  DIFFICULTY,
  WEAPONS,
  ABILITIES,
  KITS,
  getKit,
  SKIN_TONES,
  HAIRS,
  OUTFITS,
  HATS,
  TRAILS,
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
    on('btn-mute', () => {
      const m = g.audio.toggle();
      const b = $('btn-mute');
      if (b) b.textContent = m ? '🔇' : '🔊';
      this.toast(m ? 'الصوت مكتوم' : 'الصوت يعمل', 'info');
    });
    on('btn-exit', () => g.requestExit());
    on('btn-help', () => g.openHelp());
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
    const rows = [
      { key: 'skin', title: 'لون البشرة', items: SKIN_TONES, type: 'color' },
      { key: 'hair', title: 'الشعر', items: HAIRS, type: 'hair' },
      { key: 'outfit', title: 'اللبس', items: OUTFITS, type: 'outfit' },
      { key: 'hat', title: 'القبعة', items: HATS, type: 'hat' },
      { key: 'trail', title: 'أثر الحركة', items: TRAILS, type: 'trail' },
    ];
    const kitHtml = `
      <div class="custom-row kit-row">
        <div class="custom-label">الشخصية (Kit)</div>
        <div class="custom-opts kit-opts">
          ${KITS.map(
            (k) => `<button class="kit-card ${p.kit === k.id ? 'on' : ''}" data-kit="${k.id}" title="${escapeHtml(k.desc)}">
              <b>${k.name}</b><span>${k.role}</span><em>${ABILITIES[k.ability].icon} ${ABILITIES[k.ability].name}</em>
            </button>`,
          ).join('')}
        </div>
      </div>`;
    const html = `
      <div class="custom-wrap">
        <div class="custom-preview">
          <canvas id="custom-portrait"></canvas>
          <div class="custom-name">${escapeHtml(p.name)}</div>
          <div class="custom-sub">مستوى ${p.level} · ${fmt(p.lp)} LP</div>
        </div>
        <div class="custom-controls">
          ${kitHtml}
          ${rows
            .map(
              (r) => `
            <div class="custom-row">
              <div class="custom-label">${r.title}</div>
              <div class="custom-opts">
                ${r.items
                  .map((it, i) => {
                    const active = av[r.key] === i;
                    const swatch =
                      r.type === 'color' || r.type === 'trail'
                        ? `<i style="background:${it.color}"></i>`
                        : r.type === 'outfit'
                          ? `<i style="background:${it.color}"></i>`
                          : r.type === 'hair'
                            ? `<i style="background:${it.color};border-radius:50% 50% 20% 20%"></i>`
                            : `<i class="hat-i hat-${it.type}"></i>`;
                    return `<button class="swatch ${active ? 'on' : ''}" data-av="${r.key}" data-v="${i}" title="${it.name}">${swatch}<span>${it.name}</span></button>`;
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
            this.renderCustomize();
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
            p.avatar[key] = v;
            if (key === 'outfit') p.trailColor = OUTFITS[v].color;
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

  renderShop() {
    const p = this.game.player;
    const unlocked = p.unlockedWeapons || [];
    const weaponCards = WEAPONS.map((w, i) => {
      const owned = unlocked.includes(i);
      const active = p.weapon === i;
      return `
        <button class="shop-item weapon-shop ${owned ? 'owned' : ''} ${active ? 'active' : ''}" data-buy="${i}">
          <i style="background:${w.color};color:#04121a">${w.icon}</i>
          <b>${w.name}</b>
          <span class="w-stat">${w.damage} ضرر · ${w.cooldown}ث${w.pierce ? ' · اختراق' : ''}${w.chain ? ' · سلسلة' : ''}</span>
          <span class="price">${owned ? (active ? 'مجهّز ✓' : 'مملوك') : w.price + ' 🪙'}</span>
        </button>`;
    }).join('');
    const outfitCards = OUTFITS.slice(0, 8)
      .map(
        (o) => `
        <div class="shop-item">
          <i style="background:${o.color}"></i>
          <b>لبس ${o.name}</b>
          <span class="price">مملوك</span>
        </div>`,
      )
      .join('');
    const hatCards = HATS.slice(1, 6)
      .map(
        (h) => `
        <div class="shop-item">
          <i class="hat-demo" style="background:${h.color}"></i>
          <b>${h.name}</b>
          <span class="price">مملوك</span>
        </div>`,
      )
      .join('');
    const html = `
      <div class="shop-head">رصيدك: <b>${fmt(p.coins)}</b> 🪙 &nbsp;·&nbsp; نقاط البنك: <b>${fmt(p.bank)}</b> KP</div>
      <div class="shop-section-title">الأسلحة — كل سلاح له دور وقدرة مختلفة</div>
      <div class="shop-grid weapons-grid">${weaponCards}</div>
      <div class="shop-section-title">أزياء وقبعات</div>
      <div class="shop-grid">${outfitCards}${hatCards}</div>
      <button class="primary wide" id="shop-custom">افتح التخصيص</button>
      <p class="tiny muted">بلازما وشوتجن وقناص مجانية. القفاز والقاذف والقوس الكهربي تُفتح بالكوينز. البنك آمن ولا يمكن سرقته.</p>`;
    this.openPanel('متجر الأسلحة والأزياء', html, {
      onMount: (body) => {
        body.querySelectorAll('[data-buy]').forEach((b) => {
          b.addEventListener('click', () => {
            this.game.audio.ui();
            this.game.buyWeapon(Number(b.dataset.buy));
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
            <span class="lb-name">${escapeHtml(r.name)}${r.bot ? ' <em>بوت</em>' : ''}</span>
            <span class="lb-lp">${fmt(r.lp)}</span>
            <span class="lb-kp">${fmt(r.kp)}</span>
            <span class="lb-lv">Lv${r.level}</span>
          </div>`,
          )
          .join('')}
      </div>
      <p class="tiny muted">ترتيب الترم — نقاط LP للدرجات، وKP للمنافسة. البوتات للاختبار فقط.</p>`;
    this.openPanel('ليدربورد الترم', html, { mode: 'board' });
  }

  renderHelp() {
    const html = `
      <div class="help-grid">
        <div class="help-card"><b>الحركة</b><p>WASD / الأسهم، أو الجويستيك على اللمس.</p></div>
        <div class="help-card"><b>التصويب والقتال</b><p>الماوس + كليك، أو زر الإطلاق. المسافة أيضًا تطلق.</p></div>
        <div class="help-card"><b>فتح صندوق</b><p>اقترب من الصندوق واضغط E أو زر التفاعل.</p></div>
        <div class="help-card"><b>البنك</b><p>قف عند البنك في الساحة الآمنة واضغط E لإيداع KP.</p></div>
        <div class="help-card"><b>الأسلحة</b><p>1–6 للتبديل: بلازما، شوتجن، قناص، قفاز صاعق، قاذف لزوج، قوس كهربي. الأسلحة 4–6 تُفتح من المتجر.</p></div>
        <div class="help-card"><b>القدرات</b><p>Q = اندفاع سريع (تفادي). F = قدرة شخصيتك (درع / شفاء / شحن زائد / تباطؤ). تستهلك طاقة ⚡.</p></div>
        <div class="help-card"><b>الطاقة</b><p>تتجدد تلقائيًا، وكل إجابة صحيحة تمنحك +20 طاقة.</p></div>
        <div class="help-card"><b>الحماية</b><p>أول 5 دقايق ولحد مستوى 5 مش هتتأذى. بعد القتل 3 ثواني مناعة.</p></div>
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
