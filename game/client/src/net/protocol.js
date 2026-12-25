// ============================================================
// بروتوكول P2P (v1) — ترميز مضغوط لحركة اللاعبين + أحداث JSON.
// - قناة الحركة (drc.m): ثنائي 19 بايت، unordered بدون إعادة إرسال.
// - قناة الأحداث (drc.e): JSON موثوق مرتب (hello/state/event/ping/bye).
// ============================================================

export const PROTOCOL_VERSION = 1;

export const CH_MOVE = 'drc.m';
export const CH_EVENT = 'drc.e';

export const MOVE_TYPE = 1;
export const MOVE_BYTES = 19;

// حالات الحركة (u8)
export const MOVE_STATE = { IDLE: 0, WALK: 1, SPRINT: 2, DASH: 3, ATTACK: 4 };
// حالات الأنيميشن (u8) — تُرسَل كمعرّف صغير ويشتغل الأنيميشن محليًا عند كل عميل.
export const ANIM = { IDLE: 0, WALK: 1, RUN: 2, ATTACK: 3, DASH: 4, DEAD: 5, HURT: 6 };

// أنواع رسائل قناة الأحداث
export const EV = {
  HELLO: 'hello',
  STATE: 'state',
  EVENT: 'event',
  PING: 'ping',
  PONG: 'pong',
  BYE: 'bye',
};

export const MAX_EVENT_BYTES = 2048;

const TAU = Math.PI * 2;

export function clamp(v, a, b) {
  return v < a ? a : v > b ? b : v;
}

/** يوحّد الزاوية في المدى [-PI, PI). */
export function normalizeAngle(a) {
  let x = a % TAU;
  if (x >= Math.PI) x -= TAU;
  if (x < -Math.PI) x += TAU;
  return x;
}

/** فرق الزاوية الأقصر من a إلى b. */
export function angleDelta(a, b) {
  let d = (b - a) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return d;
}

/**
 * يرمّز تحديث حركة في 19 بايت.
 * @param {{seq:number,x:number,y:number,angle:number,move?:number,anim?:number,time?:number}} m
 * @returns {ArrayBuffer}
 */
export function encodeMove(m) {
  const buf = new ArrayBuffer(MOVE_BYTES);
  const dv = new DataView(buf);
  dv.setUint8(0, (PROTOCOL_VERSION << 4) | MOVE_TYPE);
  dv.setUint16(1, (m.seq >>> 0) & 0xffff, true);
  dv.setFloat32(3, m.x, true);
  dv.setFloat32(7, m.y, true);
  const ang = clamp(Math.round(normalizeAngle(Number(m.angle) || 0) * 1000), -32768, 32767);
  dv.setInt16(11, ang, true);
  dv.setUint8(13, clamp((m.move ?? 0) | 0, 0, 255));
  dv.setUint8(14, clamp((m.anim ?? 0) | 0, 0, 255));
  dv.setUint32(15, (m.time ?? Date.now()) >>> 0, true);
  return buf;
}

/**
 * يفكّ ترميز تحديث حركة ويتحقق من صحته.
 * @param {ArrayBuffer|ArrayBufferView} raw
 * @returns {null | {seq:number,x:number,y:number,angle:number,move:number,anim:number,time:number}}
 */
export function decodeMove(raw) {
  const buf = raw instanceof ArrayBuffer ? raw : raw && raw.buffer ? raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) : null;
  if (!buf || buf.byteLength !== MOVE_BYTES) return null;
  const dv = new DataView(buf);
  const head = dv.getUint8(0);
  if ((head >> 4) !== PROTOCOL_VERSION || (head & 0x0f) !== MOVE_TYPE) return null;
  const seq = dv.getUint16(1, true);
  const x = dv.getFloat32(3, true);
  const y = dv.getFloat32(7, true);
  const angle = dv.getInt16(11, true) / 1000;
  const move = dv.getUint8(13);
  const anim = dv.getUint8(14);
  const time = dv.getUint32(15, true);
  // رفض القيم الشاذة (NaN/Infinity/خارج العالم بكتير)
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(angle)) return null;
  if (x < -5000 || x > 20000 || y < -5000 || y > 20000) return null;
  return { seq, x, y, angle, move, anim, time };
}

/** يرمّز رسالة أحداث (JSON) مع إصدار البروتوكول. */
export function encodeEvent(type, data) {
  return JSON.stringify({ v: PROTOCOL_VERSION, t: type, ...data });
}

/**
 * يفكّ ترميز رسالة أحداث مع التحقق من الإصدار والحجم.
 * @returns {null | object}
 */
export function decodeEvent(raw) {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > MAX_EVENT_BYTES) return null;
  let msg;
  try { msg = JSON.parse(raw); } catch { return null; }
  if (!msg || typeof msg !== 'object' || msg.v !== PROTOCOL_VERSION || typeof msg.t !== 'string') return null;
  return msg;
}

/**
 * مقارنة أرقام تسلسلية 16-بت (mod 2^16) — ترجع true لو a أحدث من b.
 */
export function seqNewer(a, b) {
  const d = ((a - b) & 0xffff);
  return d !== 0 && d < 0x8000;
}
