// ============================================================
// اختبارات وضع اللعب الموثّق (Phase 4b) — Node --test بدون متصفح
//   node --test game/tests/authority.test.mjs
// ============================================================
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { GameAuthority } from '../client/src/net/authority.js';
import { WebRTCConnectionManager } from '../client/src/net/connectionManager.js';
import { InterpolationBuffer } from '../client/src/net/sync.js';

class FakeSignaling {
  constructor(opts) { this.opts = opts; this.sent = []; this.open = false; }
  connect() { this.open = true; this.opts.onOpen({ reconnected: false }); }
  send(obj) { this.sent.push(obj); return true; }
  sendSignal() { return true; }
  sendRelay() { return true; }
  close() { this.open = false; }
  emit(msg) { this.opts.onMessage(msg); }
}

function makeGame() {
  const calls = { toast: [], hint: [], quiz: [], quizResult: [], death: [], killfeed: [], banner: [], audio: [], save: 0 };
  const player = {
    id: 'me', name: 'أحمد', x: 1800, y: 1330, hp: 100, maxHp: 100, level: 1,
    lp: 0, kp: 0, bank: 0, coins: 25, xp: 0, weapon: 0, alive: true,
    avatar: { skin: 2 }, protectionUntil: 0, immunityUntil: 0, boxCooldownUntil: 0,
    kpTotal: 0, deaths: 0, kills: 0, correct: 0, wrong: 0, streak: 0,
    energy: 50, energyMax: 100, bankFlash: 0, lastHitAt: 0, lastPvpAt: -999,
    trail: [], vx: 0, vy: 0, respawnAt: 0, deathShown: false,
    respawn(now) { this.alive = true; this.hp = this.maxHp; this.x = 1800; this.y = 1330; this.immunityUntil = now + 3; this.respawnAt = 0; },
  };
  const ui = {
    toast: (...a) => calls.toast.push(a),
    hint: (...a) => calls.hint.push(a),
    showQuiz: (...a) => calls.quiz.push(a),
    quizResult: (...a) => calls.quizResult.push(a),
    showDeath: (...a) => calls.death.push(a),
    hideDeath: () => { calls.death.push(['hide']); }, // لا يلمس game.deathShown (مثل UI الحقيقي)
    hideQuiz: () => {},
    killfeed: (...a) => calls.killfeed.push(a),
    arenaBanner: (...a) => calls.banner.push(a),
    flash: () => {},
  };
  const game = {
    player, selfId: 'me', time: 10,
    boxes: [{ id: 'box_0', x: 330, y: 580, zone: 'library', difficulty: 'easy', active: true, respawnAt: 0 }],
    arena: { active: false, remaining: 0, radius: 380, nextAt: 90 },
    remotePlayers: new Map(),
    remoteBuffers: new Map(),
    particles: { burst: () => {} },
    floating: { add: () => {} },
    camera: { addShake: () => {} },
    audio: { bank: () => calls.audio.push('bank'), open: () => calls.audio.push('open'), correct: () => calls.audio.push('correct'), wrong: () => calls.audio.push('wrong'), hit: () => calls.audio.push('hit'), death: () => calls.audio.push('death'), hurt: () => calls.audio.push('hurt'), arena: () => calls.audio.push('arena'), levelUp: () => calls.audio.push('levelUp') },
    ui,
    hint: (...a) => calls.hint.push(a),
    saveProfile: () => { calls.save++; },
    ensureRemotePlayer(id, profile = {}) {
      let p = this.remotePlayers.get(id);
      if (!p) {
        p = { id, name: profile.name || 'لاعب', x: 0, y: 0, hp: 100, maxHp: 100, level: 1, weapon: 0, alive: true, remote: true, respawnAt: 0, lastHitAt: 0, trail: [], vx: 0, vy: 0, aimAngle: 0 };
        this.remotePlayers.set(id, p);
        this.remoteBuffers.set(id, new InterpolationBuffer({ delayMs: 100 }));
      }
      return p;
    },
    removeRemotePlayer(id) { this.remotePlayers.delete(id); this.remoteBuffers.delete(id); },
    // نفس نقاط الربط الموجودة في Game (تُختبر هنا مع GameAuthority)
    interact() {
      const t = this.interactTarget;
      if (t && t.kind === 'box' && this.authority.isActive) { this.authority.send('interact'); return; }
      if (t && t.kind === 'act' && t.act.kind === 'bank') this.tryBank(true);
    },
    tryBank(fromButton) {
      if (this.authority.isActive) {
        if (fromButton && !this.interactTarget) { this.hint('اقترب من البنك'); return; }
        this.authority.send('interact');
      }
    },
    answerQuestion(choice) {
      if (this.authority.isActive) { this.authority.send('answer', { choice }); return; }
    },
    hitPlayer(victim, bullet, attackerId) {
      if (this.authority.isActive) {
        if (attackerId === this.selfId && victim !== this.player) {
          this.authority.send('atk', { target: victim.id });
          return true;
        }
        return false;
      }
      return false;
    },
  };
  game.authority = new GameAuthority(game, null);
  return { game, calls };
}

function makeNet(onGameMessage) {
  const sig = new FakeSignaling({ onOpen: () => {}, onMessage: onGameMessage, onClose: () => {} });
  return {
    wsOpen: true, selfId: 'pid_a', closed: false, signaling: sig, sent: [],
    sendGame(obj) { this.sent.push(obj); return true; },
    forcePos() { this.sendGame({ t: 'pos', force: true }); },
  };
}

test('GameAuthority: welcome يطبّق حالة السيرفر واللاعبين والصناديق', () => {
  const { game } = makeGame();
  const net = makeNet(() => {});
  const auth = new GameAuthority(game, net);
  auth.onMessage({
    t: 'welcome', id: 'pid_a',
    you: { name: 'أحمد علي', x: 1800, y: 1330, hp: 80, maxHp: 100, level: 6, lp: 30, kp: 12, bank: 40, coins: 29, xp: 1300, weapon: 1, avatar: { skin: 3 }, protectionUntil: Date.now() + 60_000 },
    players: [{ id: 'pid_b', name: 'سارة', x: 1900, y: 1400, angle: 1, hp: 70, level: 7, weapon: 2, avatar: null }],
    boxes: [{ id: 'box_0', x: 330, y: 580, active: false }],
    p2p: { auth: true },
  });
  assert.equal(auth.active, true);
  assert.equal(game.player.id, 'pid_a');
  assert.equal(game.selfId, 'pid_a');
  assert.equal(game.player.name, 'أحمد علي');
  assert.equal(game.player.hp, 80);
  assert.equal(game.player.kp, 12);
  assert.equal(game.player.level, 6);
  assert.ok(game.player.protectionUntil > 50 && game.player.protectionUntil <= 61);
  assert.equal(game.boxes[0].active, false);
  assert.equal(game.boxes[0].respawnAt, Infinity);
  const b = game.remotePlayers.get('pid_b');
  assert.ok(b);
  assert.equal(b.x, 1900);
  assert.equal(b.hp, 70);
  assert.equal(b.weapon, 2);
});

test('GameAuthority: أسئلة السيرفر بلا إجابة صحيحة + مكافآت من السيرفر فقط', () => {
  const { game, calls } = makeGame();
  const auth = new GameAuthority(game, makeNet(() => {}));
  auth.active = true;
  auth.onMessage({ t: 'quiz', boxId: 'box_0', question: { id: 'q1', type: 'mcq', difficulty: 'easy', text: '7 % 3؟', options: ['1', '2', '3', '0'] }, seconds: 15 });
  assert.equal(calls.quiz.length, 1);
  assert.equal(game.currentQuestion.correct, undefined);
  assert.equal(game.activeBox.id, 'box_0');
  // العميل يبعت رقم الاختيار فقط
  game.answerQuestion(0);
  assert.equal(auth.send('answer', { choice: 0 }), true);

  auth.onMessage({ t: 'quiz_result', correct: true, reward: { lp: 10, kp: 10, coins: 4, xp: 12, bonus: 0 }, lp: 10, kp: 22, coins: 33, xp: 12, level: 2, leveled: true });
  assert.equal(game.player.lp, 10);
  assert.equal(game.player.kp, 22);
  assert.equal(game.player.coins, 33);
  assert.equal(game.player.level, 2);
  assert.equal(game.player.correct, 1);
  assert.equal(game.player.streak, 1);
  assert.equal(calls.quizResult[0][0], true);
  assert.ok(calls.audio.includes('levelUp'));

  auth.onMessage({ t: 'quiz', boxId: 'box_0', question: { id: 'q2', type: 'tf', difficulty: 'hard', text: 'صح؟', options: ['صح', 'خطأ'] }, seconds: 12 });
  auth.onMessage({ t: 'quiz_result', correct: false, correctText: 'خطأ', cooldown: 6 });
  assert.equal(game.player.wrong, 1);
  assert.equal(game.player.streak, 0);
  assert.equal(calls.quizResult[1][0], false);
  assert.equal(calls.quizResult[1][1].correctText, 'خطأ');
});

test('GameAuthority: interact/tryBank/attack يرسل نوايا فقط ولا يطبّق مكافآت محلية', () => {
  const { game, calls } = makeGame();
  const net = makeNet(() => {});
  const auth = new GameAuthority(game, net);
  auth.active = true;
  game.authority = auth;
  game.selfId = 'pid_a';
  game.interactTarget = { kind: 'box', box: game.boxes[0] };
  game.interact();
  assert.equal(net.sent[0].t, 'interact');

  net.sent.length = 0;
  game.player.kp = 50;
  game.tryBank(true);
  assert.equal(net.sent[0].t, 'interact');
  assert.equal(game.player.kp, 50, 'لا إيداع محلي قبل تأكيد السيرفر');
  auth.onMessage({ t: 'banked', ok: true, amount: 50, kp: 0, bank: 90 });
  assert.equal(game.player.kp, 0);
  assert.equal(game.player.bank, 90);
  assert.ok(calls.audio.includes('bank'));

  net.sent.length = 0;
  const victim = game.ensureRemotePlayer('pid_b', { name: 'سارة' });
  game.hitPlayer(victim, { x: 10, y: 10, damage: 999, color: '#fff' }, 'pid_a', false);
  assert.equal(net.sent[0].t, 'atk');
  assert.equal(net.sent[0].target, 'pid_b');
  assert.equal(victim.hp, 100, 'الضرر مش محلي في وضع السيرفر');
});

test('GameAuthority: hit/dead/kill_reward/respawn من السيرفر', () => {
  const { game, calls } = makeGame();
  const auth = new GameAuthority(game, makeNet(() => {}));
  auth.active = true;
  game.authority = auth;
  game.selfId = 'pid_a';
  const victim = game.ensureRemotePlayer('pid_b', { name: 'سارة' });
  auth.onMessage({ t: 'hit', id: 'pid_b', by: 'pid_a', hp: 66, dmg: 34 });
  assert.equal(victim.hp, 66);
  auth.onMessage({ t: 'dead', id: 'pid_a', by: 'pid_b', killer: 'سارة', victim: 'أحمد', stolen: 20 });
  assert.equal(game.player.alive, false);
  assert.equal(game.player.hp, 0);
  assert.equal(game.player.kp, 0);
  assert.equal(calls.death.length, 1);
  auth.onMessage({ t: 'kill_reward', kp: 20, victim: 'أحمد', kpTotal: 42 });
  assert.equal(game.player.kp, 42);
  assert.equal(game.player.kills, 1);
  auth.onMessage({ t: 'respawn', x: 1800, y: 1330, hp: 100, maxHp: 100, immunityUntil: Date.now() + 3000 });
  assert.equal(game.player.alive, true);
  assert.equal(game.player.hp, 100);
  assert.equal(game.deathShown, false);
});

test('GameAuthority: p الخشن ما يطمسش حركة P2P الحديثة ويشتغل كـ fallback', () => {
  const { game } = makeGame();
  const auth = new GameAuthority(game, makeNet(() => {}));
  auth.active = true;
  const buf = game.remoteBuffers.get(game.ensureRemotePlayer('pid_b').id);
  buf.push({ seq: 1, x: 500, y: 500, angle: 0, move: 1, anim: 1, time: 1 });
  auth.onMessage({ t: 'p', id: 'pid_b', x: 900, y: 900, angle: 0 });
  assert.equal(game.remotePlayers.get('pid_b').x, 0, 'P2P حي → نتجاهل p');
  buf.lastAt = 0; // P2P توقّف
  auth.onMessage({ t: 'p', id: 'pid_b', x: 900, y: 900, angle: 0.5 });
  assert.equal(game.remotePlayers.get('pid_b').x, 900);
  auth.onMessage({ t: 'leave', id: 'pid_b' });
  assert.equal(game.remotePlayers.has('pid_b'), false, 'الحذف النهائي فقط عند leave');
});

test('ConnectionManager: onGameMessage + sendGame + mv عند تفعيل authority', async (t) => {
  const received = [];
  let sig;
  const mgr = new WebRTCConnectionManager({
    room: 'main', token: 'tok',
    authority: true,
    onGameMessage: (m) => received.push(m.t),
    createSignaling: (opts) => { sig = new FakeSignaling(opts); return sig; },
  });
  mgr.start();
  t.after(() => mgr.stop());
  sig.emit({ t: 'welcome', id: 'pid_a', p2p: { auth: true, maxPeers: 5 } });
  assert.equal(mgr.authorityMode, true);
  assert.equal(received[0], 'welcome');
  assert.equal(mgr.sendGame({ t: 'interact' }), true);
  assert.equal(sig.sent[0].t, 'interact');

  mgr.setLocalState({ x: 1800, y: 1330, angle: 0, alive: true, hp: 100 });
  assert.ok(sig.sent.some((m) => m.t === 'pos' || m.t === 'mv'));
  sig.sent.length = 0;
  mgr.noteDash();
  await new Promise((r) => setTimeout(r, 260));
  mgr.setLocalState({ x: 1820, y: 1330, angle: 0.5, alive: true, hp: 100 });
  assert.ok(sig.sent.some((m) => m.t === 'mv' && m.d === 1), 'اندفاع يُعلَّم في mv');
  mgr.stop();
});
