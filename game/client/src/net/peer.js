// ============================================================
// PeerConnection — غلاف حول RTCPeerConnection + قناتين DataChannel.
//  - drc.m : حركة (ثنائي 19 بايت، unordered، بدون إعادة إرسال).
//  - drc.e : أحداث (JSON موثوق مرتب): hello/state/event/ping/pong/bye.
// ============================================================
import {
  CH_EVENT,
  CH_MOVE,
  EV,
  decodeEvent,
  decodeMove,
  encodeEvent,
} from './protocol.js';

const MOVE_BUFFER_LIMIT = 16 * 1024;
const PING_EVERY_MS = 3000;

export class PeerConnection {
  /**
   * @param {object} o
   * @param {string} o.selfId
   * @param {string} o.peerId
   * @param {boolean} o.initiator
   * @param {RTCIceServer[]} o.iceServers
   * @param {(kind:string, data:object)=>void} o.signal إرسال رسالة إشارة للطرف الآخر
   * @param {(m:object)=>void} [o.onMove]
   * @param {(msg:object)=>void} [o.onEvent]
   * @param {(state:string)=>void} [o.onState]
   * @param {(rttMs:number)=>void} [o.onRtt]
   * @param {import('./metrics.js').NetworkMetrics} [o.metrics]
   */
  constructor(o) {
    this.selfId = o.selfId;
    this.peerId = o.peerId;
    this.initiator = !!o.initiator;
    this.iceServers = o.iceServers || [];
    this.signal = o.signal || (() => {});
    this.onMove = o.onMove || (() => {});
    this.onEvent = o.onEvent || (() => {});
    this.onState = o.onState || (() => {});
    this.onRtt = o.onRtt || (() => {});
    this.onEventOpen = o.onEventOpen || (() => {});
    this.metrics = o.metrics || null;

    this.pc = null;
    this.moveDc = null;
    this.eventDc = null;
    this.pendingIce = [];
    this.closed = false;
    this.createdAt = Date.now();
    this._pingTimer = 0;
    this._lastPingTs = 0;
    this._offered = false;
  }

  get state() {
    if (!this.pc) return 'new';
    return this.pc.connectionState || this.pc.iceConnectionState || 'new';
  }

  get connected() {
    return this.state === 'connected';
  }

  get moveOpen() {
    return !!this.moveDc && this.moveDc.readyState === 'open';
  }

  get eventOpen() {
    return !!this.eventDc && this.eventDc.readyState === 'open';
  }

  _createPc() {
    const pc = new RTCPeerConnection({
      iceServers: this.iceServers,
      bundlePolicy: 'max-bundle',
      rtcpMuxPolicy: 'require',
    });
    this.pc = pc;

    pc.onicecandidate = (e) => {
      if (e.candidate && e.candidate.candidate) {
        // trickle ICE — يُرسل فورًا عبر الإشارة
        this.signal('ice', { candidate: e.candidate.toJSON ? e.candidate.toJSON() : e.candidate });
      }
    };

    pc.onconnectionstatechange = () => {
      if (this.closed) return;
      const st = pc.connectionState;
      if (st === 'connected') this._startPing();
      else if (st === 'failed' || st === 'closed' || st === 'disconnected') this._stopPing();
      this.onState(st);
    };

    pc.ondatachannel = (e) => this._attachChannel(e.channel);

    if (this.initiator) {
      // قناة الحركة: غير موثوقة وغير مرتبة — التحديث الأحدث يلغي الأقدم.
      this._attachChannel(pc.createDataChannel(CH_MOVE, { ordered: false, maxRetransmits: 0 }));
      // قناة الأحداث: موثوقة ومرتبة.
      this._attachChannel(pc.createDataChannel(CH_EVENT, { ordered: true }));
    }
  }

  _attachChannel(ch) {
    if (ch.label === CH_MOVE) {
      this.moveDc = ch;
      try { ch.binaryType = 'arraybuffer'; } catch {}
      ch.onmessage = (ev) => {
        const m = decodeMove(ev.data);
        if (!m) return;
        if (this.metrics) this.metrics.onRx(19);
        this.onMove(m);
      };
      ch.onclose = () => { if (!this.closed) this.onState('channel_closed'); };
    } else if (ch.label === CH_EVENT) {
      this.eventDc = ch;
      ch.onmessage = (ev) => {
        const msg = decodeEvent(typeof ev.data === 'string' ? ev.data : '');
        if (!msg) return;
        if (this.metrics) this.metrics.onRx(typeof ev.data === 'string' ? ev.data.length : 0);
        if (msg.t === EV.PING) {
          this._rawEvent(EV.PONG, { ts: msg.ts });
          return;
        }
        if (msg.t === EV.PONG) {
          if (typeof msg.ts === 'number') {
            const rtt = Math.max(0, Math.min(10_000, Date.now() - msg.ts));
            this.onRtt(rtt);
          }
          return;
        }
        this.onEvent(msg);
      };
      const fireOpen = () => {
        if (this.closed) return;
        if (this.initiator) this._pingNow();
        this.onEventOpen();
      };
      ch.onopen = fireOpen;
      if (ch.readyState === 'open') fireOpen();
      ch.onclose = () => { if (!this.closed) this.onState('channel_closed'); };
    }
  }

  _startPing() {
    if (!this.initiator || this._pingTimer) return;
    this._pingNow();
    this._pingTimer = setInterval(() => this._pingNow(), PING_EVERY_MS);
  }

  _stopPing() {
    if (this._pingTimer) clearInterval(this._pingTimer);
    this._pingTimer = 0;
  }

  _pingNow() {
    if (!this.initiator || !this.eventOpen) return;
    this._lastPingTs = Date.now();
    this._rawEvent(EV.PING, { ts: this._lastPingTs });
  }

  _rawEvent(type, data) {
    if (!this.eventOpen) return false;
    const raw = encodeEvent(type, data);
    try {
      this.eventDc.send(raw);
      if (this.metrics) this.metrics.onTx(raw.length);
      return true;
    } catch {
      return false;
    }
  }

  /** ينشئ الاتصال (مرة واحدة) ويرسل أول offer عبر الإشارة لو إحنا المُبادر. */
  async start() {
    if (this.closed) return;
    if (!this.pc) this._createPc();
    if (this.initiator && !this._offered) {
      this._offered = true;
      await this._sendOffer(false);
    }
  }

  async _sendOffer(iceRestart) {
    const pc = this.pc;
    if (!pc) return;
    const offer = await pc.createOffer(iceRestart ? { iceRestart: true } : undefined);
    await pc.setLocalDescription(offer);
    this.signal('offer', { sdp: offer.sdp });
  }

  async restartIce() {
    if (!this.initiator || this.closed) return false;
    try {
      await this._sendOffer(true);
      return true;
    } catch {
      return false;
    }
  }

  async handleOffer(sdp) {
    if (this.closed || typeof sdp !== 'string') return;
    if (!this.pc) this._createPc();
    const pc = this.pc;
    try {
      if (pc.signalingState !== 'stable') {
        // مبادرة متعارضة: صاحب الـ id الأصغر يفوز (المُبادر المحلي يتراجع لو خصمه أصغر).
        if (this.initiator && this.selfId < this.peerId) return;
        await pc.setLocalDescription({ type: 'rollback' }).catch(() => {});
      }
      await pc.setRemoteDescription({ type: 'offer', sdp });
      await this._flushIce();
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      this.signal('answer', { sdp: answer.sdp });
    } catch {
      this.onState('negotiation_failed');
    }
  }

  async handleAnswer(sdp) {
    if (this.closed || typeof sdp !== 'string' || !this.pc) return;
    try {
      if (this.pc.signalingState !== 'have-local-offer') return;
      await this.pc.setRemoteDescription({ type: 'answer', sdp });
      await this._flushIce();
    } catch {
      this.onState('negotiation_failed');
    }
  }

  async addIce(candidate) {
    if (this.closed || !candidate) return;
    if (!this.pc || !this.pc.remoteDescription) {
      if (this.pendingIce.length < 64) this.pendingIce.push(candidate);
      return;
    }
    try { await this.pc.addIceCandidate(candidate); } catch {}
  }

  async _flushIce() {
    if (!this.pc || !this.pc.remoteDescription) return;
    const list = this.pendingIce.splice(0);
    for (const c of list) {
      try { await this.pc.addIceCandidate(c); } catch {}
    }
  }

  /** إرسال تحديث حركة (ثنائي). يرجع false لو القناة مش جاهزة أو مضغوطة. */
  sendMove(buffer) {
    if (!this.moveOpen) return false;
    if (this.moveDc.bufferedAmount > MOVE_BUFFER_LIMIT) return false;
    try {
      this.moveDc.send(buffer);
      if (this.metrics) this.metrics.onTx(19);
      return true;
    } catch {
      return false;
    }
  }

  sendEvent(type, data) {
    return this._rawEvent(type, data);
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this._stopPing();
    try { this.moveDc && this.moveDc.close(); } catch {}
    try { this.eventDc && this.eventDc.close(); } catch {}
    try { this.pc && this.pc.close(); } catch {}
    this.moveDc = null;
    this.eventDc = null;
    this.pc = null;
  }
}
