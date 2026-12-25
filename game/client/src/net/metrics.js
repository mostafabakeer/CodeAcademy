// ============================================================
// قياسات الشبكة (بدون معلومات حساسة) — تُستخدم في بانل التشخيص.
// ============================================================

const nowMs = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

export class NetworkMetrics {
  constructor() {
    this.reset();
  }

  reset() {
    this.t0 = nowMs();
    this.rx = 0;
    this.tx = 0;
    this.rxBytes = 0;
    this.txBytes = 0;
    this.rxRate = 0;
    this.txRate = 0;
    this.signalTx = 0;
    this.signalRx = 0;
    this.relayTx = 0;
    this.relayRx = 0;
    this.failures = 0;
    this.reconnects = 0;
    this.rttMs = null;
    this._lastSample = this.t0;
    this._rxWin = 0;
    this._txWin = 0;
  }

  onRx(bytes = 0) { this.rx += 1; this.rxBytes += bytes; this._rxWin += 1; }
  onTx(bytes = 0) { this.tx += 1; this.txBytes += bytes; this._txWin += 1; }
  onSignal(dir) { if (dir === 'tx') this.signalTx += 1; else this.signalRx += 1; }
  onRelay(dir) { if (dir === 'tx') this.relayTx += 1; else this.relayRx += 1; }
  onFailure() { this.failures += 1; }
  onReconnect() { this.reconnects += 1; }
  setRtt(ms) { this.rttMs = Math.max(0, Math.round(ms)); }

  /** يُستدعى دوريًا (مرة كل ~0.5 ثانية) لحساب المعدلات. */
  sample() {
    const t = nowMs();
    const dt = Math.max(0.05, (t - this._lastSample) / 1000);
    const rx = this._rxWin / dt;
    const tx = this._txWin / dt;
    // تنعيم أسي بسيط
    this.rxRate = this.rxRate ? this.rxRate * 0.5 + rx * 0.5 : rx;
    this.txRate = this.txRate ? this.txRate * 0.5 + tx * 0.5 : tx;
    this._rxWin = 0;
    this._txWin = 0;
    this._lastSample = t;
  }

  snapshot() {
    return {
      rx: this.rx,
      tx: this.tx,
      rxBytes: this.rxBytes,
      txBytes: this.txBytes,
      rxRate: Math.round(this.rxRate * 10) / 10,
      txRate: Math.round(this.txRate * 10) / 10,
      signalTx: this.signalTx,
      signalRx: this.signalRx,
      relayTx: this.relayTx,
      relayRx: this.relayRx,
      failures: this.failures,
      reconnects: this.reconnects,
      rttMs: this.rttMs,
      uptimeSec: Math.round((nowMs() - this.t0) / 1000),
    };
  }
}
