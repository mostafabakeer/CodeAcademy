// ============================================================
// WebRTCConnectionManager — المنسّق الرئيسي لشبكة P2P في العميل.
// ----------------------------------------------------------------------------
// مسؤولياته:
//  1) اتصال signaling خفيف (WS) + حضور خشن (pos) مرة كل ~ثانية.
//  2) استقبال مجموعات الجيران من الـ DO (رسالة p2p) وتطبيقها على
//     ProximityGroupManager (ميزانية اتصالات + منع تكرار).
//  3) إنشاء/قبول اتصالات WebRTC مع الجيران (مُبادر = صاحب الـ id الأصغر).
//  4) إرسال الحركة على قناة drc.m (19 بايت) والأحداث على drc.e.
//  5) relay احتياطي محدود (<= 4 هرتز للحركة) للاعبين اللي فشل اتصالهم المباشر.
//  6) إحصائيات/حالة للـ HUD ولوحة التشخيص.
// ============================================================
import { SignalingClient } from './signaling.js';
import { PeerConnection } from './peer.js';
import { ProximityGroupManager } from './proximity.js';
import { NetworkMetrics } from './metrics.js';
import { SendRateAdapter } from './sync.js';
import {
  EV,
  PROTOCOL_VERSION,
  decodeMove,
  encodeEvent,
  encodeMove,
} from './protocol.js';

const POS_INTERVAL_MS = 1000;
const POS_HEARTBEAT_MS = 3000;
const POS_MOVE_EPS = 26;
const RELAY_MOVE_MS = 250; // أقصى 4 هرتز لكل طرف عبر relay أثناء الحركة
const RELAY_IDLE_MS = 1500; // واقف من غير حركة → نبضة خاملة فقط (توفير على السيرفر)
const RELAY_EVENT_MAX = 380; // هامش تحت حد 512 بايت للـ JSON كله
const STATE_MIN_MS = 150;
const DIAL_FALLBACK_MS = 3500;
const GRACE_MS = 4500;
// لو الاتصال المباشر ماوصلش لـ connected خلال المهلة دي (ICE بدون مرشحين/شبكة بتحجب UDP)
// ننتقل تلقائيًا لمسار relay المحدود بدل ما نفضل معلّقين للأبد.
const CONNECT_TIMEOUT_MS = 8000;

const nowMs = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

function bytesToB64(u8) {
  if (typeof Buffer !== 'undefined') return Buffer.from(u8).toString('base64');
  let s = '';
  for (let i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]);
  return btoa(s);
}

function b64ToBytes(b64) {
  if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(b64, 'base64'));
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export class WebRTCConnectionManager {
  /**
   * @param {object} opts
   * @param {string} [opts.room]
   * @param {string} opts.token توكن WS من /api/register
   * @param {object} [opts.localProfile] { name, avatar, level, weapon, kit }
   * @param {RTCIceServer[]} [opts.iceServers]
   * @param {(s:object)=>void} [opts.onStatus]
   * @param {(peerId:string, sample:object)=>void} [opts.onRemoteMove]
   * @param {(peerId:string, msg:object)=>void} [opts.onRemoteEvent]
   * @param {(peerId:string)=>void} [opts.onRemoteGone]
   * @param {(msg:object)=>void} [opts.onGameMessage] رسائل اللعب الموثّقة من الـ DO
   * @param {boolean} [opts.authority] تفعيل إرسال 'mv' للسيرفر (بجانب P2P)
   * @param {NetworkMetrics} [opts.metrics]
   * @param {Function} [opts.createSignaling] حقن للاختبارات
   * @param {Function} [opts.createPeer] حقن للاختبارات
   */
  constructor(o = {}) {
    this.room = o.room || 'main';
    this.token = o.token || '';
    this.localProfile = o.localProfile || {};
    this.iceServers = o.iceServers || [];
    this.onStatus = o.onStatus || (() => {});
    this.onRemoteMove = o.onRemoteMove || (() => {});
    this.onRemoteEvent = o.onRemoteEvent || (() => {});
    this.onRemoteGone = o.onRemoteGone || (() => {});
    this.onGameMessage = o.onGameMessage || (() => {});
    this.authorityMode = !!o.authority;
    this.metrics = o.metrics || new NetworkMetrics();
    this.createSignaling = o.createSignaling || ((opts) => new SignalingClient(opts));
    this.createPeer = o.createPeer || ((opts) => new PeerConnection(opts));
    this.connectTimeoutMs = Number.isFinite(o.connectTimeoutMs) ? o.connectTimeoutMs : CONNECT_TIMEOUT_MS;

    this.selfId = '';
    this.closed = true;
    this.wsOpen = false;
    this.queue = 0;
    this.closedReason = '';
    this.joinInfo = null;

    /** @type {Map<string, any>} peerId -> PeerConnection */
    this.peers = new Map();
    /** @type {Map<string, number>} مؤقتات بدء الاتصال المتأخر */
    this._dialTimers = new Map();
    /** @type {Map<string, any>} مؤقتات السماح بعد انقطاع مؤقت */
    this._graceTimers = new Map();
    /** @type {Map<string, any>} مؤقتات انتظار اكتمال الاتصال المباشر (watchdog) */
    this._connectTimers = new Map();
    /** @type {Map<string, any[]>} ICE وصل قبل الـ offer */
    this.earlyIce = new Map();
    /** @type {Set<string>} أطراف شغّالة عبر relay فقط */
    this.relayPeers = new Set();

    this.proximity = new ProximityGroupManager({
      selfId: '',
      maxPeers: 5,
      inboundMax: 8,
      onPeerAdd: (id, info) => this._onPeerAdd(id, info),
      onPeerRemove: (id) => this._onPeerRemoved(id),
    });

    this.rate = new SendRateAdapter({ maxPeers: 5 });
    this.seq = 0;
    this.local = {
      x: 0, y: 0, angle: 0, move: 0, anim: 0,
      alive: true, hp: 100, maxHp: 100, weapon: 0,
    };
    this.localStateSig = '';
    this._lastPosSentAt = -Infinity;
    this._lastPosX = null;
    this._lastPosY = null;
    this._lastMoveSentAt = 0;
    this._lastMoveAt = 0;
    this._lastRelayMoveAt = 0;
    this._lastRelayX = null;
    this._lastRelayY = null;
    this._lastRelayMove = -1;
    this._lastRelayAnim = -1;
    this._lastStateSentAt = -Infinity;
    this._statusTimer = 0;
    this._lastStatusKey = '';
    this._lastAuthMoveAt = 0;
    this._lastAuthMoveX = null;
    this._lastAuthMoveY = null;
    this._dashPending = 0;
  }

  // ------------------------------------------------------------ lifecycle
  start() {
    this.closed = false;
    this.signaling = this.createSignaling({
      room: this.room,
      token: this.token,
      onOpen: (info) => this._onWsOpen(info),
      onMessage: (msg) => this._onWsMessage(msg),
      onClose: (info) => this._onWsClose(info),
      onError: () => {},
      metrics: this.metrics,
    });
    this.signaling.connect();
    this._statusTimer = setInterval(() => {
      this.metrics.sample();
      // إعادة إرسال حالة اللاعب كل ثانيتين (تعافي من أي قتل محلي غير حقيقي)
      if (this.selfId && (this.peers.size || this.relayPeers.size) && nowMs() - this._lastStateSentAt >= 2000) {
        this._lastStateSentAt = nowMs();
        this.localStateSig = `${this.local.alive ? 1 : 0}|${Math.round(this.local.hp)}|${this.local.weapon | 0}|${this.local.anim | 0}`;
        this.sendEvent(EV.STATE, { s: this._statePayload() });
      }
      this._emitStatus();
    }, 500);
    this._emitStatus();
  }

  stop() {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this._statusTimer);
    this._statusTimer = 0;
    // وداع للجيران
    for (const [id, pc] of this.peers) {
      try {
        if (pc.eventOpen) pc.sendEvent(EV.BYE, {});
        if (this.signaling) this.signaling.sendSignal(id, 'bye', {});
      } catch { /* ignore */ }
    }
    this.proximity.clear();
    for (const id of [...this.peers.keys()]) this._destroyPeer(id);
    for (const t of this._dialTimers.values()) clearTimeout(t);
    for (const t of this._graceTimers.values()) clearTimeout(t);
    for (const t of this._connectTimers.values()) clearTimeout(t);
    this._dialTimers.clear();
    this._graceTimers.clear();
    this._connectTimers.clear();
    this.relayPeers.clear();
    this.earlyIce.clear();
    if (this.signaling) {
      try { this.signaling.close(); } catch { /* ignore */ }
    }
    this.wsOpen = false;
    this.selfId = '';
    this._emitStatus();
  }

  setLocalProfile(p = {}) {
    this.localProfile = { ...this.localProfile, ...p };
    // إبلاغ الجيران المتصلين بأي تغيير (اسم/شكل/سلاح)
    for (const [id, pc] of this.peers) {
      if (pc.eventOpen) pc.sendEvent(EV.HELLO, { p: this._publicProfile() });
    }
  }

  // ------------------------------------------------------------ signaling
  _onWsOpen() {
    this.wsOpen = true;
    this.queue = 0;
    this._emitStatus();
  }

  _onWsClose() {
    this.wsOpen = false;
    this._emitStatus();
  }

  _onWsMessage(msg) {
    if (!msg || typeof msg !== 'object') return;
    // كل رسائل السيرفر (بما فيها welcome) تُمرَّر لطبقة اللعب الموثّقة.
    this.onGameMessage(msg);
    switch (msg.t) {
      case 'welcome': {
        if (typeof msg.id === 'string' && msg.id) {
          this.selfId = msg.id;
          this.proximity.setSelfId(msg.id);
        }
        const p2p = msg.p2p || {};
        if (p2p.auth) this.authorityMode = true;
        if (Array.isArray(p2p.ice) && p2p.ice.length) this.iceServers = p2p.ice;
        if (Number.isFinite(p2p.maxPeers) && p2p.maxPeers > 0) {
          this.proximity.maxPeers = Math.min(8, Math.max(1, p2p.maxPeers));
          this.rate.maxPeers = this.proximity.maxPeers;
        }
        this.joinInfo = { proto: p2p.proto || 0, radius: p2p.radius || 0, maxPeers: this.proximity.maxPeers };
        if (this.selfId && Array.isArray(p2p.peers) && p2p.peers.length) {
          this.proximity.applyGroup(p2p.peers);
        }
        this._emitStatus();
        break;
      }
      case 'p2p': {
        const list = Array.isArray(msg.peers) ? msg.peers : [];
        this.proximity.applyGroup(list);
        // أي طرف خرج من المجموعة يتشال من relay كذلك
        for (const id of [...this.relayPeers]) {
          if (!this.proximity.has(id)) {
            this.relayPeers.delete(id);
            this.onRemoteGone(id);
          }
        }
        this._emitStatus();
        break;
      }
      case 'sig':
        this._onSignal(msg);
        break;
      case 'rly':
        this._onRelay(msg);
        break;
      case 'sig_err':
        this.lastSigErr = msg.reason || '';
        break;
      case 'queue':
        this.queue = Number(msg.position) || 0;
        this._emitStatus();
        break;
      case 'closed':
        this.closedReason = msg.reason || 'closed';
        this._emitStatus();
        break;
      case 'count':
        this.onlineCount = Number(msg.count) || 0;
        break;
      case 'session_end':
        this.closedReason = 'session_end';
        this._emitStatus();
        break;
      default:
        break;
    }
  }

  _sendSignal(to, kind, d) {
    if (!this.signaling) return false;
    return this.signaling.sendSignal(to, kind, d);
  }

  /** إرسال رسالة لعب موثّقة (mv/interact/answer/atk) على نفس الـ WS. */
  sendGame(obj) {
    if (!obj || typeof obj !== 'object' || this.closed || !this.signaling || !this.wsOpen || !this.selfId) return false;
    return this.signaling.send(obj) !== false;
  }

  /** يعلّم الـ 'mv' الجاي إنه حصل اندفاع لحظي (يسمح السيرفر بخطوة أكبر). */
  noteDash() {
    this._dashPending = 1;
  }

  _onSignal(msg) {
    const from = typeof msg.from === 'string' ? msg.from : '';
    const kind = String(msg.kind || '');
    if (!from || from === this.selfId || !this.selfId) return;
    this.metrics.onSignal('rx');
    const d = msg.d && typeof msg.d === 'object' ? msg.d : {};
    switch (kind) {
      case 'offer':
        this._handleOffer(from, d).catch(() => this._fallbackToRelay(from));
        break;
      case 'answer': {
        const pc = this.peers.get(from);
        if (pc) pc.handleAnswer(d.sdp);
        break;
      }
      case 'ice': {
        const pc = this.peers.get(from);
        if (pc) {
          pc.addIce(d.candidate);
        } else if (d.candidate) {
          const list = this.earlyIce.get(from) || [];
          if (list.length < 32) list.push(d.candidate);
          this.earlyIce.set(from, list);
        }
        break;
      }
      case 'bye': {
        this.earlyIce.delete(from);
        if (this.proximity.has(from)) this.proximity.release(from);
        else this._onPeerRemoved(from);
        break;
      }
      default:
        break;
    }
  }

  async _handleOffer(from, d) {
    if (this.closed || typeof d.sdp !== 'string') return;
    // نحترم ميزانية الوارد (حتى لو الطرف مش في مجموعتي)
    if (!this.proximity.acceptInbound(from)) return;
    const dialTimer = this._dialTimers.get(from);
    if (dialTimer) { clearTimeout(dialTimer); this._dialTimers.delete(from); }
    const grace = this._graceTimers.get(from);
    if (grace) { clearTimeout(grace); this._graceTimers.delete(from); }

    let pc = this.peers.get(from);
    if (!pc) {
      pc = this._spawnPeer(from, false);
    } else if (pc.initiator && this.selfId < from) {
      // أنا صاحب الـ id الأصغر → عرضي هو الفائز، أتجاهل عرضه.
      return;
    }
    const early = this.earlyIce.get(from) || [];
    this.earlyIce.delete(from);
    for (const c of early) await pc.addIce(c);
    await pc.start();
    await pc.handleOffer(d.sdp);
  }

  // ------------------------------------------------------------ proximity
  _onPeerAdd(id, info) {
    if (this.closed || !this.selfId || !id || id === this.selfId) return;
    if (!info || !info.dial) return; // الوارد بيتعامل معاه _handleOffer
    if (this.peers.has(id)) return;
    if (this.selfId < id) {
      // أنا الأصغر → أبدأ أنا فورًا.
      this._startDial(id);
    } else {
      // الطرف الأصغر هو اللي يبدأ. لو ماوصلش عرضه خلال مهلة نبدأ إحنا.
      const timer = setTimeout(() => {
        this._dialTimers.delete(id);
        if (this.closed || this.peers.has(id) || !this.proximity.has(id)) return;
        this._startDial(id);
      }, DIAL_FALLBACK_MS);
      this._dialTimers.set(id, timer);
    }
  }

  _startDial(id) {
    if (this.closed || !this.proximity.has(id)) return;
    const existing = this.peers.get(id);
    if (existing) {
      if (!existing.pc) existing.start().catch(() => this._fallbackToRelay(id));
      return;
    }
    const pc = this._spawnPeer(id, true);
    pc.start().catch(() => this._fallbackToRelay(id));
    this._emitStatus();
  }

  _onPeerRemoved(id) {
    this._destroyPeer(id);
    this.relayPeers.delete(id);
    this.onRemoteGone(id);
    this._emitStatus();
  }

  _spawnPeer(peerId, initiator) {
    const pc = this.createPeer({
      selfId: this.selfId,
      peerId,
      initiator,
      iceServers: this.iceServers,
      signal: (kind, payload) => this._sendSignal(peerId, kind, payload),
      onMove: (m) => this._onPeerMove(peerId, m),
      onEvent: (msg) => this._onPeerEvent(peerId, msg),
      onEventOpen: () => this._sendHello(peerId),
      onState: (st) => this._onPeerState(peerId, st),
      onRtt: (ms) => {
        this.metrics.setRtt(ms);
        this.rate.setRtt(ms);
      },
      metrics: this.metrics,
    });
    this.peers.set(peerId, pc);
    this._armConnectWatchdog(peerId);
    return pc;
  }

  /** لو الاتصال المباشر ماكتملش خلال connectTimeoutMs → relay احتياطي. */
  _armConnectWatchdog(id) {
    const old = this._connectTimers.get(id);
    if (old) clearTimeout(old);
    const t = setTimeout(() => {
      this._connectTimers.delete(id);
      if (this.closed || !this.proximity.has(id)) return;
      const pc = this.peers.get(id);
      if (!pc) return;
      if (pc.connected || pc.moveOpen || pc.eventOpen) return;
      this._fallbackToRelay(id);
    }, this.connectTimeoutMs);
    this._connectTimers.set(id, t);
  }

  _clearConnectWatchdog(id) {
    const t = this._connectTimers.get(id);
    if (t) clearTimeout(t);
    this._connectTimers.delete(id);
  }

  _destroyPeer(id) {
    const dt = this._dialTimers.get(id);
    if (dt) clearTimeout(dt);
    this._dialTimers.delete(id);
    const gt = this._graceTimers.get(id);
    if (gt) clearTimeout(gt);
    this._graceTimers.delete(id);
    this._clearConnectWatchdog(id);
    const pc = this.peers.get(id);
    if (pc) {
      try { pc.close(); } catch { /* ignore */ }
      this.peers.delete(id);
    }
    this.earlyIce.delete(id);
  }

  _onPeerState(id, st) {
    if (this.closed) return;
    const pc = this.peers.get(id);
    if (!pc) return;
    if (st === 'connected') {
      const gt = this._graceTimers.get(id);
      if (gt) clearTimeout(gt);
      this._graceTimers.delete(id);
      this._clearConnectWatchdog(id);
      this.relayPeers.delete(id);
      this.proximity.markConnected(id);
      this._sendHello(id);
      this._emitStatus();
      return;
    }
    if (st === 'disconnected') {
      this.proximity.markDisconnected(id);
      this._scheduleGrace(id, GRACE_MS, () => {
        const p = this.peers.get(id);
        if (p && p.state !== 'connected') this._fallbackToRelay(id);
      });
      return;
    }
    if (st === 'channel_closed') {
      this._scheduleGrace(id, 2500, () => {
        const p = this.peers.get(id);
        if (p && !p.moveOpen && !p.eventOpen) this._fallbackToRelay(id);
      });
      return;
    }
    if (st === 'failed' || st === 'closed' || st === 'negotiation_failed') {
      this._fallbackToRelay(id);
    }
  }

  _scheduleGrace(id, ms, fn) {
    if (this._graceTimers.has(id)) return;
    const t = setTimeout(() => {
      this._graceTimers.delete(id);
      if (!this.closed) fn();
    }, ms);
    this._graceTimers.set(id, t);
  }

  /** الاتصال المباشر فشل → نحوّل الطرف لمسار relay المحدود ونبقي اللاعب ظاهر. */
  _fallbackToRelay(id) {
    if (this.closed) return;
    const had = this.peers.has(id);
    this._destroyPeer(id);
    if (!this.proximity.has(id)) return;
    if (!had && this.relayPeers.has(id)) return;
    this.relayPeers.add(id);
    this.proximity.markDisconnected(id);
    this.metrics.onFailure();
    this._sendHello(id); // عبر relay (hello + state)
    this._emitStatus();
  }

  // ------------------------------------------------------------ peer data
  _onPeerMove(peerId, m) {
    if (this.closed) return;
    this.onRemoteMove(peerId, m);
  }

  _onPeerEvent(peerId, msg) {
    if (this.closed || !msg || typeof msg.t !== 'string') return;
    if (msg.t === EV.BYE) {
      if (this.proximity.has(peerId)) this.proximity.release(peerId);
      else this._onPeerRemoved(peerId);
      return;
    }
    if (msg.t === EV.HELLO || msg.t === EV.STATE || msg.t === EV.EVENT) {
      this.onRemoteEvent(peerId, msg);
    }
  }

  _onRelay(msg) {
    if (this.closed) return;
    const from = typeof msg.from === 'string' ? msg.from : '';
    const d = msg.d;
    if (!from || from === this.selfId || !d || typeof d !== 'object') return;
    if (!this.proximity.has(from)) return;
    // الطرف التاني بعت عبر relay → معناه إنه مش قادر يوصلنا مباشر (حتى لو اتصالنا المحلي
    // لسه بيقول connected). نحوّله لطرف relay ونقفل أي محاولة مباشرة قديمة عشان نرد عليه.
    if (!this.relayPeers.has(from)) {
      this.relayPeers.add(from);
      if (this.peers.has(from)) this._destroyPeer(from);
      this.proximity.markDisconnected(from);
      // نعرّفهم بنفسنا كذلك (اسم/شكل/حالة) — هم بعتوا relay أول، فمحتاجين hello مننا.
      this._sendHello(from);
      this._emitStatus();
    }
    if (d.k === 'm' && typeof d.b === 'string') {
      let bytes;
      try { bytes = b64ToBytes(d.b); } catch { return; }
      const m = decodeMove(bytes);
      if (!m) return;
      this.metrics.onRelay('rx');
      this.metrics.onRx(19);
      this._onPeerMove(from, m);
    } else if (d.k === 'e' && d.d && typeof d.d === 'object') {
      const em = d.d;
      if (em.v !== PROTOCOL_VERSION || typeof em.t !== 'string') return;
      let size = 0;
      try { size = JSON.stringify(em).length; } catch { return; }
      this.metrics.onRelay('rx');
      this.metrics.onRx(size);
      this._onPeerEvent(from, em);
    }
  }

  _publicProfile() {
    const p = this.localProfile || {};
    const a = p.avatar || {};
    return {
      name: String(p.name || 'لاعب').slice(0, 24),
      avatar: {
        skin: (a.skin | 0) % 1000,
        hair: (a.hair | 0) % 1000,
        outfit: (a.outfit | 0) % 1000,
        hat: (a.hat | 0) % 1000,
        trail: (a.trail | 0) % 1000,
      },
      level: Math.max(1, Math.min(99, p.level | 0 || 1)),
      weapon: Math.max(0, p.weapon | 0),
      kit: String(p.kit || 'nova').slice(0, 16),
    };
  }

  _statePayload() {
    const l = this.local;
    return {
      a: l.alive ? 1 : 0,
      h: Math.max(0, Math.round(l.hp || 0)),
      w: Math.max(0, l.weapon | 0),
      an: Math.max(0, l.anim | 0),
    };
  }

  _sendHello(peerId) {
    const payload = { p: this._publicProfile(), s: this._statePayload() };
    if (this.peers.has(peerId)) {
      const pc = this.peers.get(peerId);
      if (pc.eventOpen) pc.sendEvent(EV.HELLO, payload);
    }
    if (this.relayPeers.has(peerId) && this.signaling) {
      const raw = encodeEvent(EV.HELLO, payload);
      if (raw.length <= RELAY_EVENT_MAX) this.signaling.sendRelay(peerId, { k: 'e', d: JSON.parse(raw) });
    }
  }

  /**
   * إرسال حدث موثوق لكل الجيران (مباشر، أو عبر relay لأطراف الـ fallback).
   * @param {string} type
   * @param {object} data
   */
  sendEvent(type, data = {}) {
    if (this.closed || !this.selfId) return false;
    const payload = { v: PROTOCOL_VERSION, t: type, ...data };
    let raw = '';
    try { raw = encodeEvent(type, data); } catch { return false; }
    if (raw.length > 2048) return false;
    let sent = false;
    for (const pc of this.peers.values()) {
      if (pc.eventOpen && pc.sendEvent(type, data)) sent = true;
    }
    if (this.relayPeers.size && this.signaling && raw.length <= RELAY_EVENT_MAX) {
      const relayMsg = { k: 'e', d: payload };
      for (const id of this.relayPeers) {
        if (this.signaling.sendRelay(id, relayMsg)) sent = true;
      }
    }
    return sent;
  }

  // ------------------------------------------------------------ local state
  /**
   * ينادى كل فريم من حلقة اللعبة.
   * @param {{x:number,y:number,angle:number,move?:number,anim?:number,alive?:boolean,hp?:number,maxHp?:number,weapon?:number}} s
   */
  setLocalState(s) {
    if (this.closed || !s) return;
    const l = this.local;
    if (Number.isFinite(s.x)) l.x = s.x;
    if (Number.isFinite(s.y)) l.y = s.y;
    if (Number.isFinite(s.angle)) l.angle = s.angle;
    if (s.move != null) l.move = s.move;
    if (s.anim != null) l.anim = s.anim;
    if (s.alive != null) l.alive = !!s.alive;
    if (Number.isFinite(s.hp)) l.hp = s.hp;
    if (Number.isFinite(s.maxHp)) l.maxHp = s.maxHp;
    if (s.weapon != null) l.weapon = s.weapon;

    if (!this.selfId) return;
    const now = nowMs();

    // 1) الحضور الخشن للـ DO (لتحديث المجموعة القريبة فقط) + موضع موثّق للعب
    this._maybeSendPos(now);
    this._maybeSendAuthMove(now);

    // 2) حالة اللاعب (حي/صحة/سلاح/أنيميشن) — عند التغيير فقط
    const sig = `${l.alive ? 1 : 0}|${Math.round(l.hp)}|${l.weapon | 0}|${l.anim | 0}`;
    if (sig !== this.localStateSig && now - this._lastStateSentAt >= STATE_MIN_MS) {
      this.localStateSig = sig;
      this._lastStateSentAt = now;
      this.sendEvent(EV.STATE, { s: this._statePayload() });
    }

    // 3) الحركة peer-to-peer
    const anyTarget = this.peers.size > 0 || this.relayPeers.size > 0;
    if (!anyTarget) return;
    const moving = Math.abs(l.x - (this._lastMoveX ?? l.x)) + Math.abs(l.y - (this._lastMoveY ?? l.y)) > 0.8 ||
      (l.move | 0) !== 0;
    const dtSec = this._lastMoveAt ? Math.min(0.25, (now - this._lastMoveAt) / 1000) : 0.016;
    this._lastMoveAt = now;
    const interval = this.rate.intervalMs({ moving, peers: this.peers.size + this.relayPeers.size, dt: dtSec });
    if (now - this._lastMoveSentAt < interval) return;
    this._lastMoveSentAt = now;
    this._lastMoveX = l.x;
    this._lastMoveY = l.y;
    this.seq = (this.seq + 1) & 0xffff;
    const buf = encodeMove({
      seq: this.seq,
      x: l.x,
      y: l.y,
      angle: l.angle,
      move: l.move,
      anim: l.anim,
      time: Date.now() & 0xffffffff,
    });
    for (const pc of this.peers.values()) {
      if (!pc.moveOpen) continue;
      if (!pc.sendMove(buf)) this.rate.notePressure(0.08);
    }
    if (this.relayPeers.size && this.signaling && now - this._lastRelayMoveAt >= RELAY_MOVE_MS) {
      // فوق relay: نبعت عند الحركة أو تغيّر الأنيميشن فقط، أو نبضة خاملة كل RELAY_IDLE_MS.
      const changed = this._lastRelayX == null ||
        Math.abs(l.x - this._lastRelayX) + Math.abs(l.y - this._lastRelayY) > 1.5 ||
        (l.move | 0) !== this._lastRelayMove || (l.anim | 0) !== this._lastRelayAnim;
      if (changed || now - this._lastRelayMoveAt >= RELAY_IDLE_MS) {
        this._lastRelayMoveAt = now;
        this._lastRelayX = l.x;
        this._lastRelayY = l.y;
        this._lastRelayMove = l.move | 0;
        this._lastRelayAnim = l.anim | 0;
        const b64 = bytesToB64(new Uint8Array(buf));
        const msg = { k: 'm', b: b64 };
        for (const id of this.relayPeers) this.signaling.sendRelay(id, msg);
      }
    }
  }

  /** يبعت الحضور الخشن فورًا (بعد respawn أو نقلة كبيرة). */
  forcePos() {
    if (this.closed || !this.selfId) return;
    this._lastPosX = null;
    this._lastPosY = null;
    this._lastPosSentAt = -Infinity;
    this._lastAuthMoveAt = 0;
    this._lastAuthMoveX = null;
    this._lastAuthMoveY = null;
    this._maybeSendPos(nowMs());
    this._maybeSendAuthMove(nowMs());
  }

  _maybeSendPos(now) {
    if (!this.wsOpen) return;
    const l = this.local;
    if (!l.alive) return;
    const elapsed = now - this._lastPosSentAt;
    const moved = this._lastPosX == null
      ? Infinity
      : Math.hypot(l.x - this._lastPosX, l.y - this._lastPosY);
    // قفزة كبيرة (respawn/داش) → نبعت فورًا من غير انتظار الثانية
    const bigJump = moved > 420 && elapsed >= 120;
    if (!bigJump) {
      if (elapsed < POS_INTERVAL_MS) return;
      if (moved < POS_MOVE_EPS && elapsed < POS_HEARTBEAT_MS) return;
    }
    this._lastPosSentAt = now;
    this._lastPosX = l.x;
    this._lastPosY = l.y;
    this._sendPos();
  }

  _sendPos() {
    if (!this.signaling) return;
    const l = this.local;
    this.signaling.send({
      t: 'pos',
      x: Math.round(l.x * 10) / 10,
      y: Math.round(l.y * 10) / 10,
      angle: Math.round((l.angle || 0) * 100) / 100,
    });
  }

  // إحداثيات موثّقة للسيرفر (~4 هرتز + نبضة ثانية) عشان فحص البنك/الصناديق/القتال
  // يشتغل على موضع حقيقي مش على الحضور الخشن (1 هرتز). الحركة المرسومة تفضل P2P.
  _maybeSendAuthMove(now) {
    if (!this.authorityMode || !this.wsOpen || !this.signaling) return;
    const l = this.local;
    if (!l.alive) return;
    const elapsed = now - this._lastAuthMoveAt;
    const moved = this._lastAuthMoveX == null
      ? Infinity
      : Math.hypot(l.x - this._lastAuthMoveX, l.y - this._lastAuthMoveY);
    if (elapsed < 220) return;
    if (!this._dashPending && moved < 8 && elapsed < 950) return;
    this._lastAuthMoveAt = now;
    this._lastAuthMoveX = l.x;
    this._lastAuthMoveY = l.y;
    const msg = {
      t: 'mv',
      x: Math.round(l.x * 10) / 10,
      y: Math.round(l.y * 10) / 10,
      angle: Math.round((l.angle || 0) * 100) / 100,
    };
    if (this._dashPending) { msg.d = 1; this._dashPending = 0; }
    this.signaling.send(msg);
  }

  // ------------------------------------------------------------ status
  status() {
    const direct = this._directCount();
    return {
      mode: !this.selfId
        ? (this.wsOpen ? 'joining' : 'connecting')
        : (this.wsOpen ? 'online' : 'reconnecting'),
      selfId: this.selfId,
      wsOpen: this.wsOpen,
      queue: this.queue,
      closedReason: this.closedReason,
      direct,
      relay: this.relayPeers.size,
      group: this.proximity.group.size,
      members: this.proximity.size(),
      onlineCount: this.onlineCount || 0,
      metrics: this.metrics.snapshot(),
    };
  }

  _directCount() {
    let n = 0;
    for (const pc of this.peers.values()) {
      if (pc.connected || pc.moveOpen || pc.eventOpen) n++;
    }
    return n;
  }

  _emitStatus() {
    const s = this.status();
    const key = `${s.mode}|${s.direct}|${s.relay}|${s.group}|${s.queue}|${s.metrics.rttMs}`;
    if (key === this._lastStatusKey) return;
    this._lastStatusKey = key;
    this.onStatus(s);
  }
}
