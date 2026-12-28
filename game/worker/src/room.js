import { verifyToken } from './auth.js';
import { restJson, rpc } from './db.js';
import { roomSettingsFromRows } from './game-settings.js';
import { P2P, recomputeGroups, handleSignal, handleRelay, iceServers } from './signaling.js';

// ============================================================================
// عالم دكتور كود — غرفة العالم ثنائي الأبعاد (Durable Object)
// كل حالة اللاعب في WebSocket attachment بحيث يمكن لـ DO أن تختزن (hibernate)
// بين الرسائل دون فقدان الحالة.
// ============================================================================

const WORLD_W = 3600;
const WORLD_H = 2400;
const MAX_PLAYERS = 50;
const MAX_HP = 100;
const PLAYER_RADIUS = 22;
const INTERACT_RANGE = 74;
const RESPAWN_SEC = 3;
const SPAWN_IMMUNITY_SEC = 3;
const NEWBIE_MIN = 5;        // أول 5 دقائق حماية
const NEWBIE_LEVEL = 5;      // والمستوى أقل من 5 حماية
const PVP_GATE_CORRECT = 10; // عدد الإجابات الصحيحة المطلوبة قبل فتح PvP (لكل جلسة لعب)
const VICTIM_COOLDOWN_SEC = 180; // 3 دقائق لنفس الضحية
const COMBAT_LOCK_SEC = 10;  // قفل الخروج بعد القتال
const DAILY_LP_CAP_DEFAULT = 200;
const SEASON_TARGET_LP_DEFAULT = 1000;
const ARENA_INTERVAL_SEC = 30 * 60;
const ARENA_DURATION_SEC = 180;
// نصف قطر الحلبة: يبدأ كبيرًا (380) ويتقلّص إلى 70 مع تقدّم الحدث.
const ARENA_RADIUS_MAX = 380;
const ARENA_RADIUS_MIN = 70;
const BOX_RESPAWN_SEC = 11;
const WRONG_COOLDOWN_SEC = 6;
const QUESTION_TTL_SEC = 45;
const DEPOSIT_RANGE = 130;
const BANK_SAFE_X = 1800;
const BANK_SAFE_Y = 1058;
const REGEN_AFTER_MS = 5_000;
const REGEN_PER_TICK = 4;
const ARENA_DAMAGE_MS = 550;
const ARENA_DAMAGE = 7;
const TICK_MS = 250;

// محفظة الجيب (KP المحمول) — يُسرق عند الموت، ويُودع في البنك.
const SPEED_BASE = 250;

// مناطق العالم (متزامنة مع العميل src/game/config.js و world.js)
const ZONES = [
  { id: 'safe', kind: 'safe', shape: 'circle', x: 1800, y: 1200, r: 340 },
  { id: 'library', kind: 'pve', shape: 'rect', x: 160, y: 420, w: 980, h: 760 },
  { id: 'factory', kind: 'pve', shape: 'rect', x: 2460, y: 420, w: 980, h: 760 },
  { id: 'wilds', kind: 'pvp', shape: 'rect', x: 1180, y: 1560, w: 1800, h: 840 },
  { id: 'arena', kind: 'arena', shape: 'circle', x: 1800, y: 480, r: 380 },
];
// PvP: القتال مفتوح في كل مكان ما عدا الساحة الآمنة (safe zone) — انظر isPvP().

// مكافآت الصندوق حسب الصعوبة (LP/KP/coins/XP)
const REWARD_TABLE = {
  easy: { lp: 10, kp: 10, coins: 4, xp: 12 },
  medium: { lp: 12, kp: 16, coins: 6, xp: 18 },
  hard: { lp: 15, kp: 25, coins: 10, xp: 28 },
};
const STREAK_EVERY = 3;
const STREAK_BONUS_KP = 6;
const ARENA_WIN_KP = 150;
const ARENA_WIN_COINS = 60;
const ARENA_WIN_XP = 120;

// أسئلة احتياطية فقط لو قاعدة الأسئلة فاضية/غير متاحة (نفس أسئلة العميل).
const LOCAL_QUESTIONS = [
  { id: 'l1', difficulty: 'easy', text: 'ما ناتج 7 % 3؟', options: ['1', '2', '3', '0'], correct: 0 },
  { id: 'l2', difficulty: 'easy', text: 'أي كلمة تُعرّف ثابتًا في JavaScript؟', options: ['var', 'let', 'const', 'static'], correct: 2 },
  { id: 'l3', difficulty: 'easy', text: 'فهرسة القوائم في بايثون تبدأ من الرقم 1.', options: ['صح', 'خطأ'], correct: 1 },
  { id: 'l4', difficulty: 'medium', text: 'ما ناتج 2 ** 3 في بايثون؟', options: ['6', '8', '9', '5'], correct: 1 },
  { id: 'l5', difficulty: 'medium', text: 'أي دالة تُرجع طول القائمة في بايثون؟', options: ['size()', 'count()', 'len()', 'length()'], correct: 2 },
  { id: 'l6', difficulty: 'hard', text: 'ما تعقيد البحث الثنائي؟', options: ['O(n)', 'O(log n)', 'O(n log n)', 'O(1)'], correct: 1 },
  { id: 'l7', difficulty: 'hard', text: 'أي بنية بيانات تعمل بمبدأ FIFO؟', options: ['Stack', 'Queue', 'Tree', 'Graph'], correct: 1 },
];

const q = (v) => encodeURIComponent(String(v));
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const nowMs = () => Date.now();
const utcDay = () => new Date().toISOString().slice(0, 10);

function zoneAt(zones, x, y) {
  for (const z of zones) {
    if (z.shape === 'circle') {
      const dx = x - z.x, dy = y - z.y;
      if (dx * dx + dy * dy <= z.r * z.r) return z;
    } else {
      if (x >= z.x && x <= z.x + z.w && y >= z.y && y <= z.y + z.h) return z;
    }
  }
  return null;
}
// CLOSEST to original intent but inverted: PvP everywhere except safe zone.
function isPvP(x, y) { return !isSafeZone(x, y); }
function isSafeZone(x, y) { const z = zoneAt(ZONES, x, y); return !!z && z.kind === 'safe'; }

// ----------------------------- budget / rate -------------------------------
const BUDGET_PER_DAY = 100_000;
const BUDGET_LOCK_RATIO = 0.8;
const BUDGET_FLUSH_EVERY = 50;
const RATE_MAX = 25;
const RATE_WINDOW_MS = 1_000;

// ----------------------------- boxes (fixed spawns) ------------------------
// متطابقة مع العميل BOX_SPAWNS
const BOX_TEMPLATES = [
  { x: 330, y: 580, zone: 'library', difficulty: 'easy' },
  { x: 610, y: 545, zone: 'library', difficulty: 'easy' },
  { x: 930, y: 600, zone: 'library', difficulty: 'medium' },
  { x: 330, y: 910, zone: 'library', difficulty: 'medium' },
  { x: 640, y: 930, zone: 'library', difficulty: 'easy' },
  { x: 960, y: 900, zone: 'library', difficulty: 'medium' },
  { x: 2640, y: 580, zone: 'factory', difficulty: 'hard' },
  { x: 2900, y: 520, zone: 'factory', difficulty: 'medium' },
  { x: 3200, y: 620, zone: 'factory', difficulty: 'hard' },
  { x: 2640, y: 930, zone: 'factory', difficulty: 'hard' },
  { x: 2960, y: 960, zone: 'factory', difficulty: 'medium' },
  { x: 3260, y: 880, zone: 'factory', difficulty: 'hard' },
  { x: 1330, y: 1720, zone: 'wilds', difficulty: 'medium' },
  { x: 1580, y: 1660, zone: 'wilds', difficulty: 'hard' },
  { x: 1860, y: 1700, zone: 'wilds', difficulty: 'medium' },
  { x: 2150, y: 1660, zone: 'wilds', difficulty: 'hard' },
  { x: 2270, y: 1950, zone: 'wilds', difficulty: 'hard' },
  { x: 1930, y: 2070, zone: 'wilds', difficulty: 'medium' },
  { x: 1540, y: 2120, zone: 'wilds', difficulty: 'medium' },
  { x: 1310, y: 2180, zone: 'wilds', difficulty: 'hard' },
  { x: 1660, y: 400, zone: 'arena', difficulty: 'hard' },
  { x: 1940, y: 400, zone: 'arena', difficulty: 'hard' },
  { x: 1800, y: 640, zone: 'arena', difficulty: 'medium' },
  // 10 صناديق الممرات (متطابقة مع BOX_SPAWNS في العميل)
  { x: 1280, y: 600, zone: 'roads', difficulty: 'easy' },
  { x: 1370, y: 880, zone: 'roads', difficulty: 'medium' },
  { x: 1280, y: 1060, zone: 'roads', difficulty: 'hard' },
  { x: 2310, y: 600, zone: 'roads', difficulty: 'easy' },
  { x: 2250, y: 880, zone: 'roads', difficulty: 'medium' },
  { x: 2320, y: 1040, zone: 'roads', difficulty: 'hard' },
  { x: 1300, y: 1330, zone: 'roads', difficulty: 'easy' },
  { x: 1390, y: 1480, zone: 'roads', difficulty: 'medium' },
  { x: 2300, y: 1330, zone: 'roads', difficulty: 'medium' },
  { x: 2210, y: 1480, zone: 'roads', difficulty: 'hard' },
];

// ----------------------------- collision walls (简化) ----------------------
// جدران العالم الأساسية (المباني والرفوف والصخور) — مصالحة للعميل
const WALLS = [
  // حدود العالم
  { x: 0, y: 0, w: WORLD_W, h: 60 },
  { x: 0, y: WORLD_H - 60, w: WORLD_W, h: 60 },
  { x: 0, y: 0, w: 60, h: WORLD_H },
  { x: WORLD_W - 60, y: 0, w: 60, h: WORLD_H },
  // الساحة الآمنة — بنوك ومقاعد
  { x: 1725, y: 985, w: 150, h: 62 },   // البنك
  { x: 1489, y: 1243, w: 118, h: 58 },  // المتجر
  { x: 1993, y: 1243, w: 118, h: 58 },  // الليدربورد
  { x: 1744, y: 1179, w: 112, h: 112 }, // نافورة
  // المكتبة
  { x: 250, y: 705, w: 340, h: 44 },
  { x: 700, y: 705, w: 360, h: 44 },
  { x: 250, y: 1015, w: 340, h: 44 },
  { x: 700, y: 1015, w: 360, h: 44 },
  { x: 1080, y: 480, w: 44, h: 300 },
  // المصنع
  { x: 2665, y: 675, w: 150, h: 90 },
  { x: 3045, y: 675, w: 150, h: 90 },
  { x: 2845, y: 970, w: 190, h: 80 },
  // البراري
  { x: 1385, y: 1813, w: 110, h: 74 },
  { x: 1675, y: 1908, w: 90, h: 64 },
  { x: 2005, y: 1799, w: 130, h: 82 },
  { x: 2205, y: 2077, w: 100, h: 66 },
  { x: 1465, y: 2221, w: 90, h: 58 },
  // الحلبة
  { x: 1534, y: 304, w: 52, h: 52 },
  { x: 2014, y: 304, w: 52, h: 52 },
  { x: 1514, y: 614, w: 52, h: 52 },
  { x: 2034, y: 614, w: 52, h: 52 },
];

function resolveCircleRect(cx, cy, r, rect) {
  const nx = clamp(cx, rect.x, rect.x + rect.w);
  const ny = clamp(cy, rect.y, rect.y + rect.h);
  const dx = cx - nx, dy = cy - ny;
  const d2 = dx * dx + dy * dy;
  if (d2 >= r * r) return null;
  if (d2 > 0.0001) {
    const d = Math.sqrt(d2);
    return { x: nx + (dx / d) * r, y: ny + (dy / d) * r };
  }
  const left = cx - rect.x, right = rect.x + rect.w - cx;
  const top = cy - rect.y, bottom = rect.y + rect.h - cy;
  const m = Math.min(left, right, top, bottom);
  if (m === left) return { x: rect.x - r, y: cy };
  if (m === right) return { x: rect.x + rect.w + r, y: cy };
  if (m === top) return { x: cx, y: rect.y - r };
  return { x: cx, y: rect.y + rect.h + r };
}

function moveWithCollision(x, y, r, dx, dy) {
  let nx = x + dx, ny = y + dy;
  for (let pass = 0; pass < 2; pass++) {
    for (const w of WALLS) {
      const hit = resolveCircleRect(nx, ny, r, w);
      if (hit) { nx = hit.x; ny = hit.y; }
    }
  }
  nx = clamp(nx, r, WORLD_W - r);
  ny = clamp(ny, r, WORLD_H - r);
  return { x: nx, y: ny };
}

// ============================================================================
// Player state helpers
// ============================================================================
function levelFromXp(xp) { return clamp(1 + Math.floor(Math.sqrt(Math.max(0, xp) / 45)), 1, 99); }

function newPlayerState(pid, name, stats) {
  const today = utcDay();
  const lpDay = stats.lp_day === today ? Number(stats.lp_today || 0) : 0;
  const now = nowMs();
  const protectionUntil = now + NEWBIE_MIN * 60 * 1000;
  return {
    pid, id: pid, name,
    grade: Number(stats.grade || 11),
    x: 1800, y: 1330,
    angle: -Math.PI / 2,
    hp: Number(stats.max_hp || MAX_HP), maxHp: Number(stats.max_hp || MAX_HP),
    lp: Number(stats.lp || 0), kp: 0, bank: Number(stats.bank || 0),
    coins: Number(stats.coins || 0), xp: Number(stats.xp || 0),
    level: levelFromXp(Number(stats.xp || 0)),
    kills: Number(stats.kills || 0), deaths: Number(stats.deaths || 0),
    correct: Number(stats.correct || 0), wrong: Number(stats.wrong || 0),
    streak: 0,
    weapon: Number(stats.weapon || 0),
    avatar: stats.avatar || { skin: 2, hair: 0, outfit: 0, hat: 0, trail: 0 },
    lpToday: lpDay, lpDay: today,
    protectionUntil,
    immunityUntil: 0,
    lastCombatAt: 0,
    lastMoveAt: now,
    authAt: 0,           // آخر 'mv' موثّق من عميل وضع الأونلاين
    lastBroadcastAt: 0,  // تقييد بث 'p' لـ ~1 هرتز كـ fallback خشن
    lastVictims: {},
    // بوابة PvP: إجابات صحيحة من صناديق الأسئلة (سؤال لكل صندوق مرة واحدة في الجلسة)
    pvpCorrect: 0,
    pvpBoxes: {},
    recentQuestions: [],
    activeBox: null,
    activeQuestion: null,
    boxCooldownUntil: 0,
    alive: true, respawnAt: 0,
    sessionId: null, sessionEndsAt: 0,
    joined: now,
    // P2P: آخر قائمة جيران مُرسلة للعميل + وقت آخر حضور خشن
    p2pPeers: [],
    lastPosAt: 0,
  };
}

// بوابة PvP: اللاعب لسه جاوب أقل من 10 إجابات صح → مش بيقدر يهجم على لاعبين
// ومحدش يقدر يقتله (حماية كاملة). العدّاد لكل جلسة لعب، والصناديق بتتحسب مرة واحدة.
function pvpGateCount(st) {
  return clamp(Math.floor(Number(st && st.pvpCorrect) || 0), 0, PVP_GATE_CORRECT);
}
function pvpUnlocked(st) {
  return pvpGateCount(st) >= PVP_GATE_CORRECT;
}
function pvpState(st) {
  const correct = pvpGateCount(st);
  return { correct, needed: PVP_GATE_CORRECT, unlocked: correct >= PVP_GATE_CORRECT };
}

// كل الأوقات بالمللي ثانية — لا تخلط ثواني ومللي ثانية.
function isProtected(st, now) {
  if (!pvpUnlocked(st)) return true;
  return st.protectionUntil > now || st.level < NEWBIE_LEVEL;
}

function canBeHit(st, now) { return st.alive && now >= (st.immunityUntil || 0); }

// ============================================================================
// GameRoom
// ============================================================================
export class GameRoom {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.queue = [];
    this.reqCount = 0;
    this.reqDay = utcDay();
    this.locked = false;
    this.sinceFlush = 0;
    this.rate = new Map();
    // P2P signaling / relay state (in-memory — يُصفَّر مع hibernation بأمان)
    this.sigRate = new Map();
    this.rlyRate = new Map();
    this.p2p = { recomputeAt: 0, signal: 0, relay: 0, groupChanges: 0 };

    // состояние العالم
    this.arena = { active: false, nextAt: nowMs() + 90_000, remaining: 0, duration: ARENA_DURATION_SEC, radius: ARENA_RADIUS_MAX, participants: new Set(), lastTick: 0, winner: null };
    this.boxes = BOX_TEMPLATES.map((b, i) => ({ id: `box_${i}`, ...b, active: true, respawnAt: 0 }));
    // إعدادات المعلّم (تُحمَّل من game.settings؛ القيم هنا افتراضية).
    this.settings = roomSettingsFromRows([]);
    this.settingsAt = 0;

    this.state.blockConcurrencyWhile(async () => {
      const stored = await this.state.storage.get(`budget:${this.reqDay}`);
      this.reqCount = Number(stored) || 0;
      this.locked = this.reqCount >= BUDGET_PER_DAY * BUDGET_LOCK_RATIO;
    });
  }

  // ---------------------------------------------------------------- budget
  countRequest() {
    const day = utcDay();
    if (day !== this.reqDay) { this.reqDay = day; this.reqCount = 0; this.locked = false; }
    this.reqCount += 1;
    if (this.reqCount >= BUDGET_PER_DAY * BUDGET_LOCK_RATIO && !this.locked) {
      this.locked = true;
      this.broadcast({ t: 'lock', reason: 'budget' });
    }
    this.sinceFlush += 1;
    if (this.sinceFlush >= BUDGET_FLUSH_EVERY) {
      this.sinceFlush = 0;
      this.state.storage.put(`budget:${this.reqDay}`, this.reqCount).catch(() => {});
    }
  }

  // ---------------------------------------------------------------- helpers
  meta(ws) { return ws.deserializeAttachment?.() || {}; }
  save(ws, meta) { try { ws.serializeAttachment(meta); } catch {} }
  sockets() { return this.state.getWebSockets(); }
  online() {
    const out = [];
    for (const ws of this.sockets()) {
      const m = this.meta(ws);
      if (m && m.st && !m.queued) out.push({ ws, st: m.st });
    }
    return out;
  }
  onlineCount() { return this.online().length; }
  capacity() { return Math.max(1, Math.min(200, Math.round(Number(this.settings.maxPlayers) || MAX_PLAYERS))); }
  byPid(pid) { for (const e of this.online()) if (e.st.pid === pid) return e; return null; }
  queuedSocket(pid) {
    for (const ws of this.sockets()) {
      const m = this.meta(ws);
      if (m && m.pid === pid && m.queued) return ws;
    }
    return null;
  }

  broadcast(message, exceptPid = null) {
    const raw = JSON.stringify(message);
    for (const ws of this.sockets()) {
      const m = this.meta(ws);
      if (!m.pid || m.queued) continue;
      if (exceptPid && m.pid === exceptPid) continue;
      try { ws.send(raw); } catch {}
    }
  }
  send(ws, message) { try { ws.send(JSON.stringify(message)); } catch {} }

  snapshot(exceptPid = null) {
    return this.online()
      .filter((e) => e.st.pid !== exceptPid && e.st.alive)
      .map((e) => ({
        id: e.st.pid, name: e.st.name, x: e.st.x, y: e.st.y, angle: e.st.angle,
        hp: e.st.hp, maxHp: e.st.maxHp, level: e.st.level, weapon: e.st.weapon,
        avatar: e.st.avatar || null, bot: e.st.bot || false,
        pvpUnlocked: pvpUnlocked(e.st),
      }));
  }

  broadcastCount() {
    this.broadcast({ t: 'count', count: this.onlineCount(), capacity: this.capacity(), queued: this.queue.length });
  }

  // ---------------------------------------------------------------- persistence (Supabase B)
  async loadStats(pid) {
    try {
      const fields = 'id,username,grade,avatar,level,xp,lp,kp,bank,coins,max_hp,kills,deaths,correct,wrong,lp_today,lp_day,equipped_weapon,banned';
      let rows;
      try {
        // display_name arrives with migration 012; fall back on databases that
        // have not applied it yet so the room keeps working.
        rows = await restJson(this.env, `profiles?id=eq.${q(pid)}&select=${fields},display_name`);
      } catch {
        rows = await restJson(this.env, `profiles?id=eq.${q(pid)}&select=${fields}`);
      }
      const p = rows && rows[0];
      if (!p) return null;
      const weaponIndex = { w_saber: 0, w_staff: 1, w_blade: 2 }[p.equipped_weapon];
      const displayName = String(p.display_name || '').trim();
      return {
        id: p.id, name: displayName || p.username, grade: p.grade, avatar: p.avatar || {},
        level: Number(p.level || 1), xp: Number(p.xp || 0),
        lp: Number(p.lp || 0), kp: Number(p.kp || 0), bank: Number(p.bank || 0),
        coins: Number(p.coins || 0), max_hp: Number(p.max_hp || MAX_HP),
        kills: Number(p.kills || 0), deaths: Number(p.deaths || 0),
        correct: Number(p.correct || 0), wrong: Number(p.wrong || 0),
        lp_today: Number(p.lp_today || 0), lp_day: p.lp_day || '',
        weapon: Number.isInteger(weaponIndex) ? weaponIndex : 0,
        banned: !!p.banned,
      };
    } catch { return null; }
  }

  async saveProfile(pid, fields) {
    try {
      await restJson(this.env, `profiles?id=eq.${q(pid)}`, { method: 'PATCH', body: JSON.stringify(fields) });
    } catch {}
  }

  // إعدادات المعلّم من game.settings (سقف LP اليومي، الحلبة، PvP). تُحدَّث كل دقيقة.
  async loadSettings(force = false) {
    const now = nowMs();
    if (!force && now - this.settingsAt < 60_000) return this.settings;
    try {
      const rows = await restJson(this.env, 'settings?select=key,value');
      this.settings = roomSettingsFromRows(rows || []);
      this.settingsAt = now;
    } catch {}
    return this.settings;
  }

  async openSession(pid) {
    const now = nowMs();
    try {
      const rows = await restJson(this.env, `sessions?profile_id=eq.${q(pid)}&ended_at=is.null&select=id,started_at&order=started_at.desc&limit=1`);
      const row = rows && rows[0];
      if (row) {
        const startedAt = Date.parse(row.started_at);
        if (Number.isFinite(startedAt) && now - startedAt < 30 * 60 * 1000) {
          // Auto-bank carried KP before resuming
          await this.bankPocket(pid, `auto-${row.id}-${now}`);
          await this.closeSession(row.id, 0);
        }
      }
      const created = await restJson(this.env, 'sessions', { method: 'POST', body: JSON.stringify({ profile_id: pid }) });
      const fresh = created && created[0];
      const startedAt = fresh ? Date.parse(fresh.started_at) : now;
      return { id: fresh ? fresh.id : null, endsAt: (Number.isFinite(startedAt) ? startedAt : now) + 30 * 60 * 1000, resumed: !!fresh };
    } catch { return { id: null, endsAt: now + 30 * 60 * 1000, resumed: false }; }
  }

  async closeSession(id, coinsEarned = 0) {
    if (!id) return;
    try { await restJson(this.env, `sessions?id=eq.${q(id)}`, { method: 'PATCH', body: JSON.stringify({ ended_at: new Date().toISOString(), coins_earned: Number(coinsEarned) || 0 }) }); } catch {}
  }

  async bankPocket(pid, ref) {
    try {
      // Move carried KP to safe bank balance
      return await rpc(this.env, 'bank_kp', { p_profile: pid, p_ref: ref });
    } catch { return { ok: false, error: 'bank_failed' }; }
  }

  async claimKill(killer, victim) {
    try {
      const body = await rpc(this.env, 'claim_kp', { p_killer: killer, p_victim: victim });
      return Number(body) || 0;
    } catch { return 0; }
  }

  // ---------------------------------------------------------------- session lifecycle
  async fetch(request) {
    const url = new URL(request.url);
    // Internal: correct answer earned points (called by /api/answer bridge)
    if (url.pathname === '/internal/answer') {
      if (request.headers.get('x-room-token') !== this.env.GAME_JWT_SECRET) return new Response('forbidden', { status: 403 });
      const body = await request.json().catch(() => ({}));
      const entry = this.byPid(String(body.pid || ''));
      if (!entry) return new Response('ok');
      const st = entry.st;
      if (body.lp) st.lp += Number(body.lp) || 0;
      if (body.kp) st.kp += Number(body.kp) || 0;
      if (body.coins) st.coins += Number(body.coins) || 0;
      if (body.xp) {
        st.xp += Number(body.xp) || 0;
        const newLvl = levelFromXp(st.xp);
        if (newLvl > st.level) { st.level = newLvl; st.hp = st.maxHp; }
      }
      if (body.lpToday !== undefined) st.lpToday = Number(body.lpToday);
      this.save(entry.ws, { ...this.meta(entry.ws), st });
      this.send(entry.ws, { t: 'points', lp: st.lp, kp: st.kp, coins: st.coins, xp: st.xp, level: st.level });
      return new Response('ok');
    }
    // Internal: live room snapshot for the teacher dashboard.
    if (url.pathname === '/internal/live') {
      if (request.headers.get('x-room-token') !== this.env.GAME_JWT_SECRET) return new Response('forbidden', { status: 403 });
      // نحدّث الإعدادات أولًا حتى تعكس اللوحة آخر قيم المعلّم.
      await this.loadSettings(true).catch(() => {});
      const players = this.online().map((e) => {
        const st = e.st;
        const z = zoneAt(ZONES, st.x, st.y);
        return {
          id: st.pid,
          name: st.name,
          grade: st.grade,
          level: st.level,
          lp: st.lp,
          kp: st.kp,
          bank: st.bank,
          coins: st.coins,
          xp: st.xp,
          kills: st.kills,
          deaths: st.deaths,
          hp: st.hp,
          maxHp: st.maxHp,
          zone: z ? z.id : null,
          pvp: isPvP(st.x, st.y),
          pvpCorrect: pvpGateCount(st),
          pvpLocked: !pvpUnlocked(st),
          alive: !!st.alive,
          joined: st.joined || null,
          lastMoveAt: st.lastMoveAt || null,
          sessionEndsAt: st.sessionEndsAt || null,
        };
      });
      return new Response(JSON.stringify({
        ok: true,
        online: players.length,
        capacity: this.capacity(),
        queued: this.queue.length,
        queue: this.queue.map((entry, i) => ({ position: i + 1, pid: entry.pid, name: entry.name || '', at: entry.at || null })),
        locked: !!this.locked,
        arena: {
          active: !!this.arena.active,
          remaining: Math.max(0, Math.round(this.arena.remaining || 0)),
          radius: Math.round(this.arena.radius || 0),
          participants: this.arena.participants ? this.arena.participants.size : 0,
          winner: this.arena.winner || null,
          nextAt: this.arena.nextAt || null,
          endsAt: this.arena.endsAt || null,
          duration: this.arena.duration || this.settings.arenaDurationSec,
        },
        settings: this.settings,
        players,
        p2p: {
          ...this.p2p,
          activePeers: this.online().reduce((n, e) => n + ((e.st.p2pPeers && e.st.p2pPeers.length) || 0), 0),
        },
        now: nowMs(),
      }), { status: 200, headers: { 'content-type': 'application/json; charset=utf-8' } });
    }

    // Internal: force-reload teacher settings (called by the dashboard).
    if (url.pathname === '/internal/reload-settings') {
      if (request.headers.get('x-room-token') !== this.env.GAME_JWT_SECRET) return new Response('forbidden', { status: 403 });
      await this.loadSettings(true).catch(() => {});
      this.broadcast({ t: 'settings', settings: this.settings });
      // لو زادت السعة أو تغيّرت الإعدادات نفكّ طابور الانتظار فورًا.
      if (this.queue.length) { try { await this.drainQueue(); } catch {} }
      return new Response(JSON.stringify({ ok: true, settings: this.settings, capacity: this.capacity() }), {
        status: 200,
        headers: { 'content-type': 'application/json; charset=utf-8' },
      });
    }

    // Internal: إجراء إداري على لاعب متصل (طرد). يُستدعى من لوحة الأدمن فقط.
    if (url.pathname === '/internal/action' && request.method === 'POST') {
      if (request.headers.get('x-room-token') !== this.env.GAME_JWT_SECRET) return new Response('forbidden', { status: 403 });
      const body = await request.json().catch(() => ({}));
      const action = String(body.action || '');
      const pid = String(body.pid || '');
      if (action !== 'kick' || !pid) {
        return new Response(JSON.stringify({ ok: false, error: 'bad_action' }), {
          status: 400,
          headers: { 'content-type': 'application/json; charset=utf-8' },
        });
      }
      const reason = String(body.reason || 'kicked').slice(0, 40);
      const entry = this.byPid(pid);
      if (entry) {
        this.send(entry.ws, { t: 'closed', reason });
        try { entry.ws.close(4004, reason); } catch {}
        return new Response(JSON.stringify({ ok: true, action, pid, was: 'online' }), {
          status: 200,
          headers: { 'content-type': 'application/json; charset=utf-8' },
        });
      }
      const qws = this.queuedSocket(pid);
      if (qws) {
        this.queue = this.queue.filter((e) => e.pid !== pid);
        this.send(qws, { t: 'closed', reason });
        try { qws.close(4004, reason); } catch {}
        this.broadcastQueue();
        return new Response(JSON.stringify({ ok: true, action, pid, was: 'queued' }), {
          status: 200,
          headers: { 'content-type': 'application/json; charset=utf-8' },
        });
      }
      return new Response(JSON.stringify({ ok: true, action, pid, was: 'offline' }), {
        status: 200,
        headers: { 'content-type': 'application/json; charset=utf-8' },
      });
    }

    if (request.headers.get('Upgrade') !== 'websocket') return new Response('expected websocket', { status: 426 });
    this.countRequest();

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    if (this.locked) {
      this.state.acceptWebSocket(server);
      server.send(JSON.stringify({ t: 'closed', reason: 'budget' }));
      return new Response(null, { status: 101, webSocket: client });
    }

    const sess = await verifyToken(url.searchParams.get('t') || '', this.env.GAME_JWT_SECRET);
    if (!sess || !sess.pid) return new Response('unauthorized', { status: 401 });

    const session = await this.openSession(sess.pid);
    const stats = await this.loadStats(sess.pid);
    if (!stats) return new Response('profile missing', { status: 404 });
    if (stats.banned) {
      this.state.acceptWebSocket(server);
      server.send(JSON.stringify({ t: 'closed', reason: 'banned' }));
      return new Response(null, { status: 101, webSocket: client });
    }

    this.state.acceptWebSocket(server);
    for (const ws of this.sockets()) {
      const m = this.meta(ws);
      if (m.pid === sess.pid && ws !== server) {
        try { ws.serializeAttachment({ pid: sess.pid, queued: true, replaced: true }); } catch {}
        try { ws.close(4001, 'replaced'); } catch {}
      }
    }
    this.queue = this.queue.filter((e) => e.pid !== sess.pid);
    const cap = this.capacity();
    if (this.onlineCount() >= cap) {
      this.save(server, { pid: sess.pid, queued: true });
      this.queue.push({ pid: sess.pid, name: stats.name || '', at: nowMs() });
      server.send(JSON.stringify({ t: 'queue', position: this.queue.length, capacity: cap }));
      return new Response(null, { status: 101, webSocket: client });
    }
    await this.admit(server, sess.pid, stats, session);
    return new Response(null, { status: 101, webSocket: client });
  }

  async admit(ws, pid, stats, session) {
    const now = nowMs();
    if (!session) session = await this.openSession(pid);
    await this.loadSettings();
    const st = newPlayerState(pid, stats.name, stats);
    st.sessionId = session.id;
    st.sessionEndsAt = session.endsAt;
    this.save(ws, { pid, queued: false, st });

    this.send(ws, {
      t: 'welcome', id: pid,
      you: { name: st.name, x: st.x, y: st.y, hp: st.hp, maxHp: st.maxHp, level: st.level,
             lp: st.lp, kp: st.kp, bank: st.bank, coins: st.coins, xp: st.xp,
             weapon: st.weapon, avatar: st.avatar, protectionUntil: st.protectionUntil,
             pvp: pvpState(st) },
      session: { endsAt: st.sessionEndsAt, resumed: session.resumed },
      players: this.snapshot(pid), count: this.onlineCount(), capacity: this.capacity(),
      boxes: this.boxes.map(b => ({ id: b.id, x: b.x, y: b.y, zone: b.zone, difficulty: b.difficulty, active: b.active })),
      arena: { active: this.arena.active, remaining: Math.max(0, this.arena.remaining), radius: this.arena.radius },
      // إعدادات P2P: الإشارة والـ ICE فقط — الحركة تمشي peer-to-peer؛
      // auth يعني إن السيرفر موثّق للأسئلة/البنك/القتال على نفس الـ WS.
      p2p: {
        on: true,
        auth: true,
        proto: P2P.PROTOCOL,
        maxPeers: P2P.MAX_PEERS,
        radius: P2P.RADIUS_IN,
        exitRadius: P2P.RADIUS_OUT,
        ice: iceServers(this.env),
        peers: st.p2pPeers || [],
      },
    });
    this.broadcast({ t: 'join', p: { id: st.pid, name: st.name, x: st.x, y: st.y, avatar: st.avatar, level: st.level, pvpUnlocked: pvpUnlocked(st) } }, pid);
    this.broadcastCount();
    recomputeGroups(this, now, true);
    await this.ensureTick();
  }

  // ---------------------------------------------------------------- tick loop
  // Durable Objects only run when woken; a 250ms alarm drives the whole world
  // while at least one player is online (arena, boxes, respawn, regen).
  async ensureTick(now = nowMs()) {
    const at = now + TICK_MS;
    try {
      const cur = await this.state.storage.getAlarm();
      if (cur === null || cur > at) await this.state.storage.setAlarm(at);
    } catch {}
  }

  async tick() {
    const now = nowMs();

    // 1) صناديق الأسئلة ترجع بعد انتهاء مؤقت إعادة الظهور
    for (const b of this.boxes) {
      if (!b.active && b.respawnAt && now >= b.respawnAt) {
        b.active = true;
        b.respawnAt = 0;
        this.broadcast({ t: 'box_respawn', id: b.id, x: b.x, y: b.y, zone: b.zone, difficulty: b.difficulty });
      }
    }

    // 2) اللاعبون: انتهاء الجلسة، الإحياء التلقائي، وHP regen
    for (const e of this.online()) {
      const st = e.st;
      if (st.sessionEndsAt && now >= st.sessionEndsAt) {
        await this.endSession(e.ws, this.meta(e.ws));
        continue;
      }
      if (!st.alive) {
        if (st.respawnAt && now >= st.respawnAt) {
          st.alive = true;
          st.hp = st.maxHp;
          st.respawnAt = 0;
          st.activeBox = null;
          st.activeQuestion = null;
          st.x = 1800;
          st.y = 1330;
          st.angle = -Math.PI / 2;
          st.immunityUntil = now + SPAWN_IMMUNITY_SEC * 1000;
          st.lastCombatAt = 0;
          this.save(e.ws, { ...this.meta(e.ws), st });
          this.send(e.ws, { t: 'respawn', x: st.x, y: st.y, hp: st.hp, maxHp: st.maxHp, immunityUntil: st.immunityUntil });
          this.broadcast({ t: 'respawned', id: st.pid, x: st.x, y: st.y }, st.pid);
        }
        continue;
      }
      if (st.hp < st.maxHp && now - (st.lastCombatAt || 0) >= REGEN_AFTER_MS) {
        st.hp = Math.min(st.maxHp, st.hp + REGEN_PER_TICK);
        this.save(e.ws, { ...this.meta(e.ws), st });
        this.send(e.ws, { t: 'hp', hp: st.hp, maxHp: st.maxHp });
      }
    }

    // 3) الحلبة: بدء/تقلّص/نهاية
    if (this.arena.active) await this.updateArena(now);
    else if (this.settings.pvpEnabled && this.onlineCount() > 0 && now >= this.arena.nextAt) this.startArenaLocked(now);

    // 4) مجموعات P2P القريبة (مُقيّدة بـ RECOMPUTE_MS داخل recomputeGroups)
    if (this.onlineCount() > 0) recomputeGroups(this, now);
  }

  async alarm() {
    const now = nowMs();
    if (now - this.settingsAt > 60_000) await this.loadSettings();
    await this.tick();
    if (this.onlineCount() > 0 || this.arena.active) await this.ensureTick();
    else if (this.queue.length > 0) await this.ensureTick(now + 2000);
  }

  async endSession(ws, meta) {
    if (!meta || meta.ending) return;
    meta.ending = true;
    this.save(ws, meta);
    const st = meta.st || {};
    const pid = meta.pid;
    const carried = Math.max(0, Number(st.kp) || 0);

    // 1) ثبّت الـ KP المحمول في القاعدة أولًا حتى تراه دالة الإيداع الذرية
    if (carried > 0) await this.saveProfile(pid, { kp: carried, bank: Number(st.bank) || 0 });
    // 2) إيداع ذري (الخادم هو المصدر الموثوق)
    const result = await this.bankPocket(pid, `session-${pid}-${nowMs()}`);
    if (result && result.ok) {
      st.kp = Number(result.kp || 0);
      st.bank = Number(result.bank != null ? result.bank : st.bank);
    } else if (carried > 0) {
      st.kp = 0;
      st.bank = (Number(st.bank) || 0) + carried;
    }
    if (carried > 0) await this.saveProfile(pid, { kp: st.kp, bank: st.bank });

    await this.closeSession(st.sessionId, 0);
    this.send(ws, { t: 'session_end', ok: true });
    try { ws.serializeAttachment({ pid, queued: true, gone: true }); } catch {}
    try { ws.close(4002, 'session_end'); } catch {}
    st.alive = false;
    this.sigRate.delete(pid);
    this.rlyRate.delete(pid);
    this.broadcast({ t: 'leave', id: pid });
    this.broadcastCount();
    recomputeGroups(this, nowMs(), true);
  }

  // ---------------------------------------------------------------- arena
  startArenaLocked(now = nowMs()) {
    const ev = this.arena;
    const duration = this.settings.arenaDurationSec;
    const interval = this.settings.arenaIntervalSec;
    ev.active = true;
    ev.duration = duration;
    ev.remaining = duration;
    ev.radius = ARENA_RADIUS_MAX;
    ev.participants = new Set();
    ev.startedAt = now;
    ev.endsAt = now + duration * 1000;
    ev.lastTick = now;
    ev.lastDamageAt = 0;
    ev.winner = null;
    ev.nextAt = now + interval * 1000;
    this.broadcast({
      t: 'arena_start',
      duration,
      radius: ev.radius,
      nextIn: interval,
      center: { x: 1800, y: 480 },
    });
  }

  endArenaLocked(aliveIds, now = nowMs()) {
    const ev = this.arena;
    ev.active = false;
    ev.radius = ARENA_RADIUS_MAX;
    ev.nextAt = now + this.settings.arenaIntervalSec * 1000;
    ev.participants.clear();

    const winnerId = aliveIds.length === 1 ? aliveIds[0] : null;
    if (winnerId) {
      const entry = this.byPid(winnerId);
      if (entry) {
        const st = entry.st;
        const winKp = clamp(Math.round(Number(this.settings.arenaWinKp != null ? this.settings.arenaWinKp : ARENA_WIN_KP)), 0, 5000);
        st.kp += winKp;
        st.coins += ARENA_WIN_COINS;
        st.xp += ARENA_WIN_XP;
        const newLvl = levelFromXp(st.xp);
        if (newLvl > st.level) { st.level = newLvl; st.hp = st.maxHp; }
        st.kills += 1;
        this.save(entry.ws, { ...this.meta(entry.ws), st });
        this.send(entry.ws, {
          t: 'arena_win', kp: winKp, coins: ARENA_WIN_COINS, xp: ARENA_WIN_XP, level: st.level,
        });
        this.saveProfile(st.pid, { kp: st.kp, coins: st.coins, xp: st.xp, level: st.level, kills: st.kills }).catch(() => {});
      }
    }
    this.broadcast({ t: 'arena_end', winner: winnerId });
  }

  async updateArena(now = nowMs()) {
    const ev = this.arena;
    if (!ev.active) return;

    // الوقت مبني على ساعة الحائط: حتى لو تأخر الـ alarm، الحلبة تتقدّم صح.
    const duration = ev.duration || ARENA_DURATION_SEC;
    const elapsed = Math.max(0, (now - (ev.startedAt || now)) / 1000);
    ev.remaining = Math.max(0, duration - elapsed);
    const prog = clamp((elapsed - 12) / (duration - 12), 0, 1);
    ev.radius = ARENA_RADIUS_MAX - (ARENA_RADIUS_MAX - ARENA_RADIUS_MIN) * prog;
    ev.lastTick = now;

    const canDamage = now - (ev.lastDamageAt || 0) >= ARENA_DAMAGE_MS;
    if (canDamage) ev.lastDamageAt = now;

    for (const e of this.online()) {
      const st = e.st;
      if (!st.alive) continue;
      // اللاعب المقفول ببوابة PvP مش مشارك في الحلبة: لا يتعرض لضرر الانكماش ولا يقدر يفوز.
      if (!pvpUnlocked(st)) continue;
      const d = Math.hypot(st.x - 1800, st.y - 480);
      if (d > ARENA_RADIUS_MAX) continue;
      ev.participants.add(st.pid);
      if (canDamage && d > ev.radius && !isProtected(st, now) && now >= (st.immunityUntil || 0)) {
        st.hp = Math.max(0, st.hp - ARENA_DAMAGE);
        st.lastCombatAt = now;
        this.save(e.ws, { ...this.meta(e.ws), st });
        this.send(e.ws, { t: 'hp', hp: st.hp, maxHp: st.maxHp });
        if (st.hp <= 0) await this.killPlayerLocked(e, null, now);
      }
    }

    const aliveIn = [];
    for (const pid of ev.participants) {
      const e = this.byPid(pid);
      if (e && e.st.alive && Math.hypot(e.st.x - 1800, e.st.y - 480) <= ARENA_RADIUS_MAX) aliveIn.push(pid);
    }
    if (now >= (ev.endsAt || 0) || (elapsed > 20 && ev.participants.size >= 2 && aliveIn.length <= 1)) {
      this.endArenaLocked(aliveIn, now);
    }
  }

  // ---------------------------------------------------------------- combat
  async killPlayerLocked(victimEntry, killerPid, now = nowMs()) {
    const victim = victimEntry.st;
    // حماية كاملة: اللاعب اللي لسه مفتحش PvP لا يموت بأي سبب (هجوم/حلبة).
    if (!pvpUnlocked(victim)) return;
    const stolen = Math.max(0, Number(victim.kp) || 0);
    victim.kp = 0;
    victim.hp = 0;
    victim.alive = false;
    victim.deaths += 1;
    victim.respawnAt = now + RESPAWN_SEC * 1000;
    victim.activeBox = null;
    victim.activeQuestion = null;
    victim.streak = 0;

    const killerEntry = killerPid ? this.byPid(killerPid) : null;
    const killer = killerEntry ? killerEntry.st : null;

    let reward = 0;
    let note = '';
    if (killer && killer.pid !== victim.pid) {
      killer.kills += 1;
      const last = victim.lastVictims[killer.pid];
      if (last != null && now - last < VICTIM_COOLDOWN_SEC * 1000) {
        reward = 0;
        note = 'same_victim_cooldown';
      } else {
        reward = stolen;
        victim.lastVictims[killer.pid] = now;
        killer.kp += reward;
        // ذري في القاعدة: يسرق KP الضحية ويسجل القتل
        await this.claimKill(killer.pid, victim.pid);
      }
      this.send(killerEntry.ws, {
        t: 'kill_reward', kp: reward, victim: victim.name, note, kpTotal: killer.kp,
      });
      this.save(killerEntry.ws, { ...this.meta(killerEntry.ws), st: killer });
    }

    this.broadcast({
      t: 'dead',
      id: victim.pid,
      by: killer ? killer.pid : null,
      killer: killer ? killer.name : null,
      victim: victim.name,
      stolen,
    });
    this.save(victimEntry.ws, { ...this.meta(victimEntry.ws), st: victim });

    await this.saveProfile(victim.pid, { kp: 0, deaths: victim.deaths }).catch(() => {});
    if (killer && reward > 0) {
      await this.saveProfile(killer.pid, { kp: killer.kp, kills: killer.kills }).catch(() => {});
    }
  }

  // اختيار سؤال من لوحة تحكم اللعبة (Supabase B) مع تجنّب تكرار آخر 12 سؤال.
  async pickQuestion(p, difficulty) {
    try {
      const rows = await restJson(
        this.env,
        `questions?grade=eq.${q(p.grade)}&is_active=eq.true&difficulty=eq.${q(difficulty)}&select=id,text_ar,options,correct_index&limit=40`,
      );
      const list = Array.isArray(rows) ? rows.filter((r) => Array.isArray(r.options) && r.options.length >= 2) : [];
      if (list.length) {
        const recent = new Set(Array.isArray(p.recentQuestions) ? p.recentQuestions : []);
        const fresh = list.filter((r) => !recent.has(r.id));
        const pool = fresh.length ? fresh : list;
        const r = pool[Math.floor(Math.random() * pool.length)];
        return { id: r.id, text: r.text_ar, options: r.options, correct: Number(r.correct_index) };
      }
    } catch {}
    const pool = LOCAL_QUESTIONS.filter((x) => x.difficulty === difficulty);
    const fallback = pool.length ? pool : LOCAL_QUESTIONS;
    const f = fallback[Math.floor(Math.random() * fallback.length)];
    return { id: f.id, text: f.text, options: f.options, correct: f.correct };
  }

  // ---------------------------------------------------------------- messages
  async webSocketMessage(ws, raw) {
    const meta = this.meta(ws);
    if (!meta.pid) return;
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    const now = nowMs();
    if (meta.queued) { if (msg.t === 'ping') this.send(ws, { t: 'pong', at: now }); return; }
    const st = meta.st; if (!st) return;

    let rl = this.rate.get(meta.pid);
    if (!rl || now - rl.t > RATE_WINDOW_MS) rl = { t: now, n: 0 };
    rl.n += 1; this.rate.set(meta.pid, rl);
    if (rl.n > RATE_MAX) { this.send(ws, { t: 'error', reason: 'rate' }); return; }

    if (st.sessionEndsAt && now >= st.sessionEndsAt) { await this.endSession(ws, meta); return; }

    try {
      switch (msg.t) {
        case 'mv': {
          if (!st.alive) return;
          const x = Number(msg.x), y = Number(msg.y);
          if (!Number.isFinite(x) || !Number.isFinite(y)) return;
          if (x < 0 || x > WORLD_W || y < 0 || y > WORLD_H) { this.send(ws, { t: 'snap', x: st.x, y: st.y, reason: 'bounds' }); return; }
          const dt = clamp((now - (st.lastMoveAt || now)) / 1000, 0, 2);
          // sprint (1.45x) + اندفاع لحظي (250 وحدة) + تأخير الشبكة.
          const dash = msg.d === 1;
          const maxStep = SPEED_BASE * (dash ? 2.2 : 1.8) * dt + (dash ? 300 : 40);
          if (Math.hypot(x - st.x, y - st.y) > maxStep) { this.send(ws, { t: 'snap', x: st.x, y: st.y, reason: 'speed' }); return; }
          // العميل يطبّق تصادم الجدران/البوابات محليًا (الخريطة عنده أحدث)؛
          // السيرفر يتحقق من السرعة وحدود العالم فقط عشان ما يحصلش انحراف بين الموضعين.
          st.x = x; st.y = y;
          st.angle = Number(msg.angle) || st.angle;
          st.lastMoveAt = now;
          st.authAt = now;
          st.lastPosAt = now;
          this.save(ws, meta);
          // بث خشن ~1 هرتز كـ fallback للاعبين اللي ما وصلهم P2P؛ الحركة السريعة على DataChannel.
          if (now - (st.lastBroadcastAt || 0) >= 900) {
            st.lastBroadcastAt = now;
            this.broadcast({ t: 'p', id: st.pid, x: st.x, y: st.y, angle: st.angle }, st.pid);
          }
          recomputeGroups(this, now);
          break;
        }
        case 'interact': {
          if (!st.alive) return;
          const p = st;

          // 1) البنك: إيداع كل الـ KP المحمول (الساحة الآمنة فقط)
          if (Math.hypot(p.x - BANK_SAFE_X, p.y - BANK_SAFE_Y) < DEPOSIT_RANGE && isSafeZone(p.x, p.y)) {
            if (p.kp <= 0) { this.send(ws, { t: 'hint', text: 'no_kp' }); break; }
            const amount = p.kp;
            p.kp = 0;
            p.bank += amount;
            const result = await this.bankPocket(p.id, `ws-${p.id}-${now}`);
            // RPC هو المصدر الموثوق إن نجح
            if (result && result.ok) {
              p.bank = Number(result.bank != null ? result.bank : p.bank);
              p.kp = Number(result.kp != null ? result.kp : 0);
            }
            this.save(ws, meta);
            this.saveProfile(p.id, { kp: p.kp, bank: p.bank }).catch(() => {});
            this.send(ws, { t: 'banked', ok: true, amount, kp: p.kp, bank: p.bank, result });
            break;
          }

          // 2) فتح صندوق سؤال
          const box = this.boxes.find(b => b.active && Math.hypot(b.x - p.x, b.y - p.y) < INTERACT_RANGE);
          if (box) {
            if (now < (p.boxCooldownUntil || 0)) { this.send(ws, { t: 'hint', text: 'cooldown' }); break; }
            box.active = false;
            box.respawnAt = now + BOX_RESPAWN_SEC * 1000;
            this.broadcast({ t: 'box_open', id: box.id, by: p.id });

            const served = await this.pickQuestion(p, box.difficulty);
            p.activeBox = box.id;
            // الإجابة الصحيحة تبقى على السيرفر فقط — لا تُرسل للعميل أبدًا.
            p.activeQuestion = {
              id: served.id,
              correct: served.correct,
              options: served.options,
              difficulty: box.difficulty,
              at: now,
            };
            if (!Array.isArray(p.recentQuestions)) p.recentQuestions = [];
            p.recentQuestions.push(served.id);
            if (p.recentQuestions.length > 12) p.recentQuestions.shift();

            this.save(ws, meta);
            this.send(ws, {
              t: 'quiz',
              boxId: box.id,
              question: {
                id: served.id,
                type: served.options.length === 2 ? 'tf' : 'mcq',
                difficulty: box.difficulty,
                text: served.text,
                options: served.options,
              },
              seconds: box.difficulty === 'hard' ? 12 : 15,
            });
            break;
          }

          this.send(ws, { t: 'hint', text: 'nothing_near' });
          break;
        }
        case 'answer': {
          if (!st.alive) return;
          const aq = st.activeQuestion;
          if (!aq || !st.activeBox) { this.send(ws, { t: 'error', reason: 'no_question' }); return; }

          if (now - (aq.at || 0) > QUESTION_TTL_SEC * 1000) {
            st.activeQuestion = null;
            st.activeBox = null;
            this.save(ws, meta);
            this.send(ws, { t: 'quiz_result', correct: false, error: 'expired', pvp: pvpState(st) });
            return;
          }

          // -1 = انتهى مؤقت العميل: نغلق السؤال على السيرفر كذلك (بدون مكافأة).
          if (Number(msg.choice) === -1) {
            st.activeQuestion = null;
            st.activeBox = null;
            st.wrong += 1;
            st.streak = 0;
            st.boxCooldownUntil = now + WRONG_COOLDOWN_SEC * 1000;
            this.save(ws, meta);
            this.send(ws, { t: 'quiz_result', correct: false, error: 'timeout', cooldown: WRONG_COOLDOWN_SEC, pvp: pvpState(st) });
            return;
          }
          const choice = Number(msg.choice);
          if (!Number.isInteger(choice) || choice < 0 || choice >= (aq.options ? aq.options.length : 4)) return;

          const p = st;
          const answeredBox = st.activeBox; // نلتقطه قبل التصفير عشان نحسبه في بوابة PvP
          st.activeQuestion = null;
          st.activeBox = null;

          // لا نثق بأي شيء من العميل غير رقم الاختيار
          const correct = choice === aq.correct;

          if (correct) {
            const baseDefault = REWARD_TABLE[aq.difficulty] || REWARD_TABLE.easy;
            const reward = (this.settings.rewards && this.settings.rewards[aq.difficulty]) || { lp: baseDefault.lp, kp: baseDefault.kp };
            const base = {
              lp: clamp(Math.round(Number(reward.lp) || 0), 0, 1000),
              kp: clamp(Math.round(Number(reward.kp) || 0), 0, 1000),
              coins: baseDefault.coins,
              xp: baseDefault.xp,
            };
            // سقف LP اليومي (يتصفّر عند منتصف ليل UTC)
            const today = utcDay();
            if (p.lpDay !== today) { p.lpDay = today; p.lpToday = 0; }
            const allowed = Math.max(0, Math.min(base.lp, this.settings.dailyLpCap - p.lpToday));
            p.lp += allowed;
            p.lpToday += allowed;
            p.kp += base.kp;
            p.coins += base.coins;
            p.correct += 1;
            p.streak += 1;
            let bonus = 0;
            const streakBonus = clamp(Math.round(Number(this.settings.streakBonusKp != null ? this.settings.streakBonusKp : STREAK_BONUS_KP)), 0, 1000);
            if (p.streak % STREAK_EVERY === 0 && streakBonus > 0) { bonus = streakBonus; p.kp += bonus; }
            const xpGain = base.xp + (aq.difficulty === 'hard' ? 10 : 0);
            p.xp += xpGain;
            const newLvl = levelFromXp(p.xp);
            const leveled = newLvl > p.level;
            if (leveled) { p.level = newLvl; p.hp = p.maxHp; }
            p.boxCooldownUntil = now + 1000;
            // بوابة PvP: كل صندوق يتحسب مرة واحدة في الجلسة، والعدّاد يقف عند 10.
            const wasUnlocked = pvpUnlocked(p);
            if (answeredBox) {
              if (!p.pvpBoxes || typeof p.pvpBoxes !== 'object') p.pvpBoxes = {};
              if (!p.pvpBoxes[answeredBox] && pvpGateCount(p) < PVP_GATE_CORRECT) {
                p.pvpBoxes[answeredBox] = true;
                p.pvpCorrect = pvpGateCount(p) + 1;
              }
            }
            const gate = pvpState(p);
            const justUnlocked = !wasUnlocked && gate.unlocked;
            this.save(ws, meta);
            this.send(ws, {
              t: 'quiz_result', correct: true,
              reward: { lp: allowed, kp: base.kp + bonus, coins: base.coins, xp: xpGain, bonus },
              lp: p.lp, kp: p.kp, coins: p.coins, xp: p.xp, level: p.level, leveled,
              pvp: gate, pvpUnlockedNow: justUnlocked,
            });
            if (justUnlocked) {
              this.broadcast({ t: 'pvp_unlock', id: p.pid, name: p.name });
            }
            this.saveProfile(p.id, {
              lp: p.lp, kp: p.kp, bank: p.bank, coins: p.coins, xp: p.xp, level: p.level,
              kills: p.kills, deaths: p.deaths, correct: p.correct, wrong: p.wrong,
              lp_today: p.lpToday, lp_day: p.lpDay,
            }).catch(() => {});
          } else {
            p.wrong += 1;
            p.streak = 0;
            p.boxCooldownUntil = now + WRONG_COOLDOWN_SEC * 1000;
            this.save(ws, meta);
            this.send(ws, {
              t: 'quiz_result', correct: false,
              correctText: aq.options ? aq.options[aq.correct] : null,
              cooldown: WRONG_COOLDOWN_SEC,
              pvp: pvpState(p),
            });
            this.saveProfile(p.id, { wrong: p.wrong }).catch(() => {});
          }
          break;
        }
        case 'atk': {
          if (!st.alive) return;
          if (!this.settings.pvpEnabled) { this.send(ws, { t: 'error', reason: 'pvp_disabled' }); return; }
          if (!isPvP(st.x, st.y)) { this.send(ws, { t: 'error', reason: 'pvp_zone_only' }); return; }
          // بوابة PvP: أقل من 10 إجابات صح = ممنوع الهجوم على اللاعبين (والسيرفر هو الحكم).
          if (!pvpUnlocked(st)) {
            const gate = pvpState(st);
            this.send(ws, { t: 'error', reason: 'pvp_locked', correct: gate.correct, needed: gate.needed });
            return;
          }
          if (now - (st.lastCombatAt || 0) < 300) return; // basic cooldown
          const targetId = msg.target;
          const entry = this.byPid(targetId);
          if (!entry || !entry.st.alive || entry.st.pid === st.pid) return;
          const t = entry.st;
          if (!isPvP(t.x, t.y)) return;
          if (!canBeHit(t, now)) return;
          if (isProtected(t, now)) { this.send(ws, { t: 'error', reason: 'protected' }); return; }
          const d = Math.hypot(t.x - st.x, t.y - st.y);
          if (d > 520) return;
          st.lastCombatAt = now;
          t.lastCombatAt = now;
          const dmg = 34;
          t.hp = Math.max(0, t.hp - dmg);
          this.broadcast({ t: 'hit', id: t.pid, by: st.pid, hp: t.hp, dmg });
          this.save(ws, meta);
          this.save(entry.ws, { ...this.meta(entry.ws), st: t });
          if (t.hp <= 0) await this.killPlayerLocked(entry, st.pid, now);
          break;
        }
        // اسم العرض اتغيّر من /api/profile/name — نعيد قراءته من القاعدة ولا نثق بالعميل.
        case 'name': {
          const stats = await this.loadStats(st.pid);
          if (stats && stats.name && stats.name !== st.name) {
            st.name = String(stats.name).slice(0, 24);
            this.save(ws, meta);
            this.broadcast({ t: 'rename', id: st.pid, name: st.name });
          }
          break;
        }
        // بعد تحويل الكوينز من /api/wallet/convert نعيد قراءة الرصيد من القاعدة
        // (المصدر الموثوق) ونبثّه للاعب بدل الثقة بأي رقم من العميل.
        case 'wallet_sync': {
          let fresh = NaN;
          try {
            const rows = await restJson(this.env, `profiles?id=eq.${q(st.pid)}&select=coins`);
            if (rows && rows[0]) fresh = Number(rows[0].coins);
          } catch { /* ignore */ }
          if (Number.isFinite(fresh) && fresh !== Number(st.coins || 0)) {
            st.coins = Math.max(0, fresh);
            this.save(ws, meta);
            this.broadcast({ t: 'wallet', id: st.pid, coins: st.coins });
          } else {
            this.send(ws, { t: 'wallet', id: st.pid, coins: Number(st.coins) || 0 });
          }
          break;
        }
        case 'say': {
          const index = clamp(Number(msg.i) || 0, 0, 7);
          this.broadcast({ t: 'say', id: st.pid, i: index, name: st.name });
          break;
        }
        // ---- P2P: حضور خشن (1 هرتز) — بدون بث لكل الغرفة، فقط لتحديث المجموعة القريبة.
        case 'pos': {
          if (!st.alive) return;
          const x = Number(msg.x), y = Number(msg.y);
          if (!Number.isFinite(x) || !Number.isFinite(y)) return;
          if (x < 0 || x > WORLD_W || y < 0 || y > WORLD_H) return;
          if (now - (st.authAt || 0) < 4000) {
            // العميل يبعت 'mv' موثّقًا: 'pos' يبقى حضورًا خشنًا للمجموعات فقط
            // ولا يلمس lastMoveAt (عشان ما يفسدش حساب dt بتاع 'mv').
            st.lastPosAt = now;
            this.save(ws, meta);
            recomputeGroups(this, now);
            break;
          }
          // حد أمان فضفاض: يسمح بتأخير الشبكة والتلعثم لكن يرفض القفزات المستحيلة.
          const dt = clamp((now - (st.lastPosAt || now)) / 1000, 0, 5);
          const maxStep = SPEED_BASE * 2.4 * dt + 220;
          const jump = Math.hypot(x - st.x, y - st.y);
          if (jump > maxStep) return; // نتجاهل القراءة الشاذة بهدوء (الحضور الخشن مش لعبة)
          st.x = x; st.y = y;
          st.angle = Number(msg.angle) || st.angle;
          st.lastMoveAt = now;
          st.lastPosAt = now;
          this.save(ws, meta);
          recomputeGroups(this, now);
          break;
        }
        // ---- P2P: تمرير إشارة WebRTC (offer/answer/ice/bye) بين اللاعبين.
        case 'sig': {
          handleSignal(this, ws, meta, msg, now);
          break;
        }
        // ---- P2P: relay احتياطي محدود (فقط عند فشل الاتصال المباشر).
        case 'rly': {
          handleRelay(this, ws, meta, msg, now);
          break;
        }
        case 'ping':
          this.send(ws, { t: 'pong', at: now, sessionEndsAt: st.sessionEndsAt || 0 });
          break;
        case 'dbg':
          this.send(ws, { t: 'dbg', pid: meta.pid, online: this.onlineCount(), arena: this.arena.active, x: st.x, y: st.y });
          break;
        default: break;
      }
    } catch { this.send(ws, { t: 'error', reason: 'server' }); }
  }

  // ---------------------------------------------------------------- leaves
  async dropSocket(ws) {
    const meta = this.meta(ws);
    if (!meta.pid) return;
    if (meta.queued) { this.queue = this.queue.filter(e => e.pid !== meta.pid); this.broadcastQueue(); return; }
    const pid = meta.pid;

    // الخروج يودع الـ KP المحمول تلقائيًا في البنك (لا يضيع)
    const st = meta.st || null;
    if (st && st.kp > 0) {
      st.bank += st.kp;
      st.kp = 0;
      const result = await this.bankPocket(pid, `drop-${pid}-${nowMs()}`);
      if (result && result.ok) {
        st.bank = Number(result.bank != null ? result.bank : st.bank);
        st.kp = Number(result.kp != null ? result.kp : 0);
      }
      st.activeBox = null;
      st.activeQuestion = null;
      this.saveProfile(pid, { kp: st.kp, bank: st.bank }).catch(() => {});
    }

    if (st) await this.saveBody(pid, st);
    this.rate.delete(pid);
    this.sigRate.delete(pid);
    this.rlyRate.delete(pid);
    try { ws.serializeAttachment({ pid, queued: true, gone: true }); } catch {}
    this.broadcast({ t: 'leave', id: pid });
    this.broadcastCount();
    recomputeGroups(this, nowMs(), true);
    await this.drainQueue();
  }

  async saveBody(pid, st) {
    try { await this.state.storage.put(`body:${pid}`, { ...st, at: nowMs() }); } catch {}
  }

  async loadBody(pid) {
    try { const s = await this.state.storage.get(`body:${pid}`); if (!s || nowMs() - s.at > 10 * 60 * 1000) return null; return s; } catch { return null; }
  }

  async drainQueue() {
    while (this.onlineCount() < this.capacity() && this.queue.length) {
      const next = this.queue.shift();
      if (!next) break;
      const wsNext = this.sockets().find(s => { const m = this.meta(s); return m.pid === next.pid && m.queued; });
      if (!wsNext) continue;
      const session = await this.openSession(next.pid);
      const stats = await this.loadStats(next.pid);
      if (!stats || stats.banned) { this.send(wsNext, { t: 'closed', reason: stats ? 'banned' : 'profile' }); try { wsNext.close(4003, 'unavailable'); } catch {}; continue; }
      if (this.onlineCount() >= this.capacity()) { this.queue.unshift(next); break; }
      try { await this.admit(wsNext, next.pid, stats, session); } catch { this.queue.unshift(next); break; }
    }
    this.broadcastQueue(); this.broadcastCount();
  }

  broadcastQueue() {
    const cap = this.capacity();
    this.queue.forEach((entry, i) => { const ws = this.sockets().find(s => { const m = this.meta(s); return m.pid === entry.pid && m.queued; }); if (ws) this.send(ws, { t: 'queue', position: i + 1, capacity: cap }); });
  }

  async webSocketClose(ws) { await this.dropSocket(ws); }
  async webSocketError(ws) { await this.dropSocket(ws); }
}
