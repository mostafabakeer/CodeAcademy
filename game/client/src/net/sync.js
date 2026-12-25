// ============================================================
// Sync — تمهيد الحركة بين أطراف P2P.
//  - InterpolationBuffer: يخزّن آخر عينات حركة الطرف الآخر ويلعّنها
//    بتأخير ثابت (~100ms) عشان الحركة تبان ناعمة حتى مع فقد حزم.
//  - SendRateAdapter: يضبط معدل إرسال الحركة حسب ضغط القناة وعدد الأطراف.
// ============================================================
import { angleDelta, normalizeAngle, seqNewer } from './protocol.js';

const MAX_SAMPLES = 24;
const TELEPORT_DIST = 420;
const STALE_GAP_MS = 1200;

const nowMs = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

export class InterpolationBuffer {
  constructor({ delayMs = 100 } = {}) {
    this.delayMs = delayMs;
    /** @type {Array<{at:number,seq:number,x:number,y:number,angle:number,move:number,anim:number}>} */
    this.samples = [];
    this.lastSeq = -1;
    this.lastAt = 0;
    this.dropped = 0;
  }

  reset() {
    this.samples.length = 0;
    this.lastSeq = -1;
    this.lastAt = 0;
  }

  get empty() {
    return this.samples.length === 0;
  }

  /**
   * يضيف عينة وصلت الآن. يرفض الأقدم/المكرر (ترقيم 16-بت).
   * @returns {boolean} true لو اتقبلت
   */
  push(sample, at = nowMs()) {
    const seq = sample.seq & 0xffff;
    if (this.lastSeq >= 0 && !seqNewer(seq, this.lastSeq)) {
      this.dropped += 1;
      return false;
    }
    const last = this.samples[this.samples.length - 1];
    // قفزة كبيرة أو فجوة طويلة = teleport/respawn
    const jump = last ? Math.hypot(sample.x - last.x, sample.y - last.y) : 0;
    if (last && (jump > TELEPORT_DIST || at - last.at > STALE_GAP_MS)) {
      this.samples.length = 0;
    }
    this.samples.push({
      at,
      seq,
      x: sample.x,
      y: sample.y,
      angle: normalizeAngle(sample.angle || 0),
      move: sample.move || 0,
      anim: sample.anim || 0,
      teleport: !last || jump > TELEPORT_DIST,
    });
    if (this.samples.length > MAX_SAMPLES) this.samples.shift();
    this.lastSeq = seq;
    this.lastAt = at;
    return true;
  }

  /**
   * يرجّع الحالة المُستوفاة (interpolated) عند زمن العرض.
   * @param {number} [renderAt]
   */
  sample(renderAt = nowMs()) {
    const n = this.samples.length;
    if (n === 0) return null;
    const target = renderAt - this.delayMs;
    const newest = this.samples[n - 1];
    if (n === 1 || target >= newest.at) {
      return {
        x: newest.x, y: newest.y, angle: newest.angle,
        move: newest.move, anim: newest.anim, teleport: newest.teleport,
      };
    }
    const oldest = this.samples[0];
    if (target <= oldest.at) {
      return {
        x: oldest.x, y: oldest.y, angle: oldest.angle,
        move: oldest.move, anim: oldest.anim, teleport: false,
      };
    }
    // إيجاد العينتين المحيطتين بالزمن الهدف
    let a = oldest;
    let b = newest;
    for (let i = 0; i < n - 1; i++) {
      const s0 = this.samples[i];
      const s1 = this.samples[i + 1];
      if (s0.at <= target && target <= s1.at) {
        a = s0;
        b = s1;
        break;
      }
    }
    const span = Math.max(1, b.at - a.at);
    const t = Math.max(0, Math.min(1, (target - a.at) / span));
    return {
      x: a.x + (b.x - a.x) * t,
      y: a.y + (b.y - a.y) * t,
      angle: normalizeAngle(a.angle + angleDelta(a.angle, b.angle) * t),
      move: t < 0.5 ? a.move : b.move,
      anim: t < 0.5 ? a.anim : b.anim,
      teleport: false,
    };
  }

  /** أحدث موضع منطقي (للاشتباكات التقريبية مش للرسم). */
  latest() {
    const n = this.samples.length;
    return n ? this.samples[n - 1] : null;
  }
}

/**
 * معدل إرسال الحركة المحلي:
 *  - يبدأ ~14 هرتز وهو بيتحرك، وينزل ~5 هرتز وهو واقف.
 *  - يقلّل تلقائيًا لو القناة عليها ضغط (bufferedAmount عالي / أطراف كتير).
 *  - يقدر يرفع لحد maxHz لو RTT منخفض.
 */
export class SendRateAdapter {
  constructor({ minHz = 5, baseHz = 14, maxHz = 18, maxPeers = 5 } = {}) {
    this.minHz = minHz;
    this.baseHz = baseHz;
    this.maxHz = maxHz;
    this.maxPeers = maxPeers;
    this.pressure = 0; // 0..1 (0 = سلس)
    this.sent = 0;
    this.skips = 0;
    this.lastInterval = 0;
  }

  /** يُستدعى من طبقة الشبكة لو حصل backpressure/drop. */
  notePressure(amount = 0.25) {
    this.pressure = Math.min(1, this.pressure + amount);
  }

  /** تلاشي تدريجي للضغط مع الوقت. */
  decay(dtSec) {
    if (this.pressure > 0) this.pressure = Math.max(0, this.pressure - dtSec * 0.15);
  }

  /** إعادة ضبط دورية عند كل ثانية بدون ضغط. */
  setRtt(rttMs) {
    this.rttMs = rttMs;
  }

  /**
   * @param {{moving:boolean, peers:number, dt:number}} ctx
   * @returns {number} الفاصل الزمني المطلوب بالملي ثانية
   */
  intervalMs({ moving, peers, dt = 0 }) {
    this.decay(dt);
    let hz = moving ? this.baseHz : this.minHz;
    if (peers > 3) hz = Math.min(hz, 10);
    if (this.rttMs != null && this.rttMs < 45 && peers <= 3 && moving) hz = this.maxHz;
    // تنعيم أسّي عند التغيير
    if (this.lastInterval > 0) {
      const target = 1000 / Math.max(1, hz);
      this.lastInterval = this.lastInterval * 0.7 + target * 0.3;
    } else {
      this.lastInterval = 1000 / Math.max(1, hz);
    }
    // الضغط يقلل المعدل حتى 45% من القيمة الحالية
    return this.lastInterval * (1 + this.pressure * 1.2);
  }
}
