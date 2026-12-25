// ============================================================
// ProximityGroupManager — إدارة عضوية المجموعة القريبة على العميل.
// ----------------------------------------------------------------------------
// الخادم (DO) هو من يحسب القائمة (مع hysteresis على نصف القطر)، وهذا المدير:
//  - يمنع التكرار (نفس اللاعب لا يُضاف مرتين).
//  - يفرض ميزانية الاتصالات: <= maxPeers (5) اتصالات صادرة + <= inboundMax واردة.
//  - يمنع حلقات إعادة الاتصال (cooldown/dwell بعد الإزالة).
//  - يفرّق بين "أنا اللي أبدأ الاتصال" (dial) و"الطرف الآخر بدأ" (inbound).
// ============================================================

const nowMs = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

export class ProximityGroupManager {
  constructor({ selfId, maxPeers = 5, inboundMax = 8, dwellMs = 1500, onPeerAdd, onPeerRemove } = {}) {
    this.selfId = selfId || '';
    this.maxPeers = maxPeers;
    this.inboundMax = inboundMax;
    this.dwellMs = dwellMs;
    this.onPeerAdd = onPeerAdd || (() => {});
    this.onPeerRemove = onPeerRemove || (() => {});
    /** @type {Map<string, {dial:boolean, inbound:boolean, connected:boolean, since:number}>} */
    this.members = new Map();
    /** @type {Map<string, number>} id -> وقت الإزالة (لمنع إعادة الاتصال الفورية) */
    this.cooldown = new Map();
    this.group = new Set();
  }

  setSelfId(id) { this.selfId = id || ''; }

  /** القائمة المعتمدة من الخادم (ids فقط). */
  applyGroup(ids) {
    const now = nowMs();
    const next = new Set();
    for (const id of Array.isArray(ids) ? ids : []) {
      if (typeof id !== 'string' || !id || id === this.selfId) continue;
      if (next.size >= this.maxPeers) break;
      next.add(id);
    }
    this.group = next;

    // 1) إزالة الأعضاء اللي كانوا في قائمتي ومش في القائمة الجديدة.
    for (const [id, m] of [...this.members]) {
      if (!m.dial) continue; // الواردون يُدارون عبر bye/الفشل أو خروجهم
      if (next.has(id)) continue;
      this._remove(id, now);
    }

    // 2) إضافة الجدد (مع احترام الـ cooldown وميزانية الاتصالات).
    for (const id of next) {
      if (this.members.has(id)) continue;
      const removedAt = this.cooldown.get(id);
      if (removedAt != null && now - removedAt < this.dwellMs) continue;
      if (this.dialCount() >= this.maxPeers) break;
      this.members.set(id, { dial: true, inbound: false, connected: false, since: now });
      this.onPeerAdd(id, { dial: true });
    }
  }

  /**
   * قبول اتصال وارد (offer من لاعب مش لازم يكون في قائمتي).
   * @returns {boolean} true لو مسموح (أو موجود أصلًا)
   */
  acceptInbound(id) {
    if (!id || id === this.selfId) return false;
    if (this.members.has(id)) return true;
    if (this.members.size >= this.maxPeers + this.inboundMax) return false;
    const now = nowMs();
    this.members.set(id, { dial: false, inbound: true, connected: false, since: now });
    this.onPeerAdd(id, { dial: false });
    return true;
  }

  markConnected(id) {
    const m = this.members.get(id);
    if (m) m.connected = true;
  }

  markDisconnected(id) {
    const m = this.members.get(id);
    if (m) m.connected = false;
  }

  /** إزالة نهائية (bye أو فشل نهائي) مع تسجيل cooldown. */
  release(id) {
    this._remove(id, nowMs());
  }

  _remove(id, now) {
    if (!this.members.has(id)) return;
    this.members.delete(id);
    this.cooldown.set(id, now);
    // تنظيف الـ cooldown القديم
    if (this.cooldown.size > 64) {
      for (const [k, t] of this.cooldown) if (now - t > this.dwellMs * 4) this.cooldown.delete(k);
    }
    this.onPeerRemove(id);
  }

  dialCount() {
    let n = 0;
    for (const m of this.members.values()) if (m.dial) n++;
    return n;
  }

  dialIds() {
    const out = [];
    for (const [id, m] of this.members) if (m.dial) out.push(id);
    return out;
  }

  ids() { return [...this.members.keys()]; }
  size() { return this.members.size; }
  has(id) { return this.members.has(id); }
  isDial(id) { const m = this.members.get(id); return !!(m && m.dial); }

  clear() {
    for (const id of [...this.members.keys()]) this._remove(id, nowMs());
    this.group.clear();
  }
}
