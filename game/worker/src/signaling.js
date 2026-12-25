// ============================================================================
// عالم دكتور كود — تنسيق P2P (WebRTC)
// ----------------------------------------------------------------------------
// الـ Durable Object بتاع الغرفة بيعمل هنا 3 حاجات خفيفة فقط:
//   1) حساب "المجموعة القريبة" لكل لاعب من إحداثيات الحضور الخشنة (1 هرتز).
//   2) تمرير رسائل الإشارة (offer/answer/ice/bye) بين اللاعبين — بدون أي حركة.
//   3) relay محدود جدًا للاعبين اللي فشل اتصالهم المباشر (fallback).
// الحركة نفسها بتمشي peer-to-peer على DataChannel ومش بتعدّي على الـ DO.
// ============================================================================

export const P2P = {
  PROTOCOL: 1,
  GROUP_SIZE: 6,          // حجم المجموعة القريبة (شامل اللاعب نفسه)
  MAX_PEERS: 5,           // أقصى عدد اتصالات مباشرة لكل لاعب (GROUP_SIZE - 1)
  INBOUND_MAX: 8,         // أقصى عدد اتصالات واردة يقبلها العميل
  RADIUS_IN: 900,         // نصف قطر الدخول للمجموعة (وحدات عالم)
  RADIUS_OUT: 1125,       // نصف قطر الخروج (hysteresis = 1.25x)
  RECOMPUTE_MS: 600,      // أقل فترة بين إعادة حساب المجموعات
  SIG_RATE_MAX: 60,       // أقصى رسائل إشارة لكل لاعب في النافذة
  SIG_WINDOW_MS: 10_000,
  SIG_MAX_BYTES: 16 * 1024,
  RLY_RATE_MAX: 25,       // أقصى رسائل relay لكل لاعب في الثانية
  RLY_WINDOW_MS: 1_000,
  RLY_MAX_BYTES: 512,
  // حد أقصى للمسافة بين المرسل والمستقبل للإشارة/relay (سماح لتأخر الحضور الخشن 1 هرتز).
  // يمنع إزعاج لاعبين بعيدين خارج نطاق المجموعة القريبة.
  RANGE_MAX: 1800,
  KINDS: ['offer', 'answer', 'ice', 'bye'],
};

const SIG_KINDS = new Set(P2P.KINDS);

function withinRange(a, b, max = P2P.RANGE_MAX) {
  if (!a || !b) return false;
  const dx = (Number(a.x) || 0) - (Number(b.x) || 0);
  const dy = (Number(a.y) || 0) - (Number(b.y) || 0);
  return dx * dx + dy * dy <= max * max;
}

/**
 * يحسب قائمة الجيران (peer ids) للاعب واحد حسب الموقع.
 * - الجيران الحاليون لهم أولوية ويُبقَون حتى نصف قطر الخروج (hysteresis).
 * - يُملأ الباقي بأقرب اللاعبين الجدد داخل نصف قطر الدخول.
 * - الحد الأقصى MAX_PEERS (5) اتصالات لكل لاعب — مش full mesh.
 *
 * @param {string} selfId
 * @param {Array<{pid:string,x:number,y:number}>} players
 * @param {string[]} prevPeers
 * @param {object} [cfg] لتجاوز الثوابت في الاختبارات/الإعدادات
 * @returns {string[]} ids مرتبة: الحاليون أولًا ثم الجدد حسب القرب
 */
export function computePeers(selfId, players, prevPeers = [], cfg = {}) {
  const maxPeers = cfg.maxPeers ?? P2P.MAX_PEERS;
  const rIn = cfg.radiusIn ?? P2P.RADIUS_IN;
  const rOut = cfg.radiusOut ?? P2P.RADIUS_OUT;
  const rIn2 = rIn * rIn;
  const rOut2 = rOut * rOut;

  const self = players.find((p) => p.pid === selfId);
  if (!self) return [];
  const prev = new Set(Array.isArray(prevPeers) ? prevPeers : []);

  const keep = [];
  const fresh = [];
  for (const p of players) {
    if (p.pid === selfId) continue;
    const dx = p.x - self.x;
    const dy = p.y - self.y;
    const d2 = dx * dx + dy * dy;
    if (prev.has(p.pid)) {
      if (d2 <= rOut2) keep.push({ id: p.pid, d2 });
    } else if (d2 <= rIn2) {
      fresh.push({ id: p.pid, d2 });
    }
  }
  keep.sort((a, b) => a.d2 - b.d2 || (a.id < b.id ? -1 : 1));
  fresh.sort((a, b) => a.d2 - b.d2 || (a.id < b.id ? -1 : 1));

  const out = [];
  for (const k of keep) {
    if (out.length >= maxPeers) break;
    out.push(k.id);
  }
  for (const f of fresh) {
    if (out.length >= maxPeers) break;
    out.push(f.id);
  }
  return out;
}

function sameList(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * إعادة حساب مجموعات كل اللاعبين المتصلين وإرسال التغييرات فقط.
 * @param {object} room مثيل GameRoom
 */
export function recomputeGroups(room, now = Date.now(), force = false) {
  if (!force && now - room.p2p.recomputeAt < P2P.RECOMPUTE_MS) return 0;
  room.p2p.recomputeAt = now;
  const online = room.online();
  if (!online.length) return 0;
  const players = online.map((e) => ({ pid: e.st.pid, x: e.st.x, y: e.st.y }));
  let changed = 0;
  for (const e of online) {
    const st = e.st;
    const prev = Array.isArray(st.p2pPeers) ? st.p2pPeers : [];
    // بنحسب بمجموعة من الـ ids فقط (بدون إضافة نفس اللاعب).
    const next = computePeers(st.pid, players, prev);
    if (sameList(prev, next)) continue;
    st.p2pPeers = next;
    try { room.save(e.ws, { ...room.meta(e.ws), st }); } catch {}
    room.send(e.ws, { t: 'p2p', peers: next });
    changed++;
  }
  if (changed) room.p2p.groupChanges += changed;
  return changed;
}

/** config الـ ICE: STUN مجاني افتراضيًا + إمكانية إضافة TURN اختياري من env.ICE_SERVERS. */
export function iceServers(env) {
  const raw = env && env.ICE_SERVERS;
  if (raw) {
    try {
      const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
      if (Array.isArray(parsed) && parsed.length) return parsed;
    } catch { /* fall back to STUN defaults */ }
  }
  return [
    { urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] },
  ];
}

function windowOk(map, pid, now, max, winMs) {
  let entry = map.get(pid);
  if (!entry || now - entry.t > winMs) entry = { t: now, n: 0 };
  entry.n += 1;
  map.set(pid, entry);
  return entry.n <= max;
}

/** تمرير رسالة إشارة (offer/answer/ice/bye) من لاعب لآخر. بدون أي حركة. */
export function handleSignal(room, ws, meta, msg, now = Date.now()) {
  const from = meta.pid;
  const to = typeof msg.to === 'string' ? msg.to : '';
  const kind = String(msg.kind || '');
  if (!to || to === from || !SIG_KINDS.has(kind)) {
    room.send(ws, { t: 'sig_err', to, reason: 'bad_request' });
    return false;
  }
  if (!windowOk(room.sigRate, from, now, P2P.SIG_RATE_MAX, P2P.SIG_WINDOW_MS)) {
    room.send(ws, { t: 'sig_err', to, reason: 'rate' });
    return false;
  }
  let size = 0;
  try { size = JSON.stringify(msg.d ?? null).length; } catch { size = Infinity; }
  if (size > P2P.SIG_MAX_BYTES) {
    room.send(ws, { t: 'sig_err', to, reason: 'too_large' });
    return false;
  }
  const target = room.byPid(to);
  if (!target) {
    if (kind !== 'bye') room.send(ws, { t: 'sig_err', to, reason: 'offline' });
    return false;
  }
  const self = room.byPid(from);
  if (!withinRange(self && self.st, target.st)) {
    room.send(ws, { t: 'sig_err', to, reason: 'far' });
    return false;
  }
  room.send(target.ws, { t: 'sig', from, kind, d: msg.d ?? null });
  room.p2p.signal += 1;
  return true;
}

/** relay احتياطي محدود جدًا (فقط للاعبين اللي فشل اتصالهم المباشر). */
export function handleRelay(room, ws, meta, msg, now = Date.now()) {
  const from = meta.pid;
  const to = typeof msg.to === 'string' ? msg.to : '';
  if (!to || to === from) return false;
  if (!windowOk(room.rlyRate, from, now, P2P.RLY_RATE_MAX, P2P.RLY_WINDOW_MS)) return false;
  let size = 0;
  try { size = JSON.stringify(msg.d ?? null).length; } catch { size = Infinity; }
  if (size > P2P.RLY_MAX_BYTES) return false;
  const target = room.byPid(to);
  if (!target) return false;
  const self = room.byPid(from);
  if (!withinRange(self && self.st, target.st)) return false;
  room.send(target.ws, { t: 'rly', from, d: msg.d });
  room.p2p.relay += 1;
  return true;
}
