// ============================================================
// SignalingClient — اتصال WebSocket خفيف مع Worker اللعبة.
// مسؤول فقط عن: الحضور الخشن (pos) + رسائل الإشارة + relay محدود.
// لا تمر أي حركة عادية من هنا عندما يعمل WebRTC.
// ============================================================

const HEARTBEAT_MS = 15_000;
const BACKOFF_MS = [500, 1000, 2000, 4000, 8000, 15000, 30000];

export function resolveWsUrl(room, token) {
  const override = typeof window !== 'undefined' ? window.__NET_SERVER__ : null;
  let base;
  if (override) {
    base = String(override).replace(/\/+$/, '');
  } else if (typeof location !== 'undefined' && location.host) {
    base = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`;
  } else {
    base = 'ws://localhost:8787';
  }
  const qs = `room=${encodeURIComponent(room || 'main')}&t=${encodeURIComponent(token || '')}`;
  return `${base}/ws?${qs}`;
}

export class SignalingClient {
  /**
   * @param {object} opts
   * @param {string} opts.room
   * @param {string} opts.token
   * @param {(msg:object)=>void} opts.onMessage
   * @param {(info:{reconnected:boolean})=>void} [opts.onOpen]
   * @param {(info:{code?:number,reason?:string})=>void} [opts.onClose]
   * @param {(err:any)=>void} [opts.onError]
   * @param {import('./metrics.js').NetworkMetrics} [opts.metrics]
   */
  constructor({ room, token, onMessage, onOpen, onClose, onError, metrics }) {
    this.room = room || 'main';
    this.token = token || '';
    this.onMessage = onMessage || (() => {});
    this.onOpen = onOpen || (() => {});
    this.onClose = onClose || (() => {});
    this.onError = onError || (() => {});
    this.metrics = metrics || null;

    this.ws = null;
    this.closed = false;
    this.retries = 0;
    this._everOpened = false;
    this._hb = 0;
    this._reconnectTimer = 0;
    this._lastPingAt = 0;
  }

  get connected() {
    return !!this.ws && this.ws.readyState === 1;
  }

  connect() {
    this.closed = false;
    this._open();
  }

  _open() {
    if (this.closed) return;
    let ws;
    try {
      ws = new WebSocket(resolveWsUrl(this.room, this.token));
    } catch (err) {
      this.onError(err);
      this._scheduleReconnect();
      return;
    }
    this.ws = ws;

    ws.onopen = () => {
      if (this.ws !== ws) return;
      const reconnected = this._everOpened;
      this._everOpened = true;
      this.retries = 0;
      if (reconnected && this.metrics) this.metrics.onReconnect();
      this._startHeartbeat();
      this.onOpen({ reconnected });
    };

    ws.onmessage = (ev) => {
      if (this.ws !== ws) return;
      if (this.metrics) this.metrics.onRx(typeof ev.data === 'string' ? ev.data.length : 0);
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      if (!msg || typeof msg !== 'object') return;
      this.onMessage(msg);
    };

    ws.onclose = (ev) => {
      if (this.ws !== ws) return;
      this.ws = null;
      this._stopHeartbeat();
      this.onClose({ code: ev.code, reason: ev.reason });
      if (!this.closed) this._scheduleReconnect();
    };

    ws.onerror = (err) => {
      if (this.ws !== ws) return;
      this.onError(err);
    };
  }

  _scheduleReconnect() {
    if (this.closed) return;
    clearTimeout(this._reconnectTimer);
    const delay = BACKOFF_MS[Math.min(this.retries, BACKOFF_MS.length - 1)];
    this.retries += 1;
    this._reconnectTimer = setTimeout(() => this._open(), delay + Math.random() * 250);
  }

  _startHeartbeat() {
    this._stopHeartbeat();
    this._hb = setInterval(() => {
      if (!this.connected) return;
      this.send({ t: 'ping' });
    }, HEARTBEAT_MS);
  }

  _stopHeartbeat() {
    if (this._hb) clearInterval(this._hb);
    this._hb = 0;
  }

  /** @returns {boolean} نجاح الإرسال */
  send(obj) {
    if (!this.connected) return false;
    try {
      const raw = JSON.stringify(obj);
      this.ws.send(raw);
      if (this.metrics) this.metrics.onTx(raw.length);
      return true;
    } catch {
      return false;
    }
  }

  sendSignal(to, kind, d) {
    const ok = this.send({ t: 'sig', to, kind, d });
    if (ok && this.metrics) this.metrics.onSignal('tx');
    return ok;
  }

  sendRelay(to, d) {
    const ok = this.send({ t: 'rly', to, d });
    if (ok && this.metrics) this.metrics.onRelay('tx');
    return ok;
  }

  close() {
    this.closed = true;
    clearTimeout(this._reconnectTimer);
    this._stopHeartbeat();
    if (this.ws) {
      const ws = this.ws;
      this.ws = null;
      try { ws.close(1000, 'client_close'); } catch {}
    }
  }
}
