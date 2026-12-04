import { verifyToken } from './auth.js';
import { restJson, rpc } from './db.js';

// ---------------------------------------------------------------------------
// World rules (kept in sync with client/src/world.js)
// All player state lives in the WebSocket attachment so the Durable Object can
// hibernate between messages without losing the island.
// ---------------------------------------------------------------------------
const ZONES = {
  safe: { x: 0, z: 0, r: 8 },
  python: { x: 0, z: -17, r: 11 },
  js: { x: 17, z: 6, r: 11 },
  hardcore: { x: -17, z: 7, r: 11 },
};

const MAX_PLAYERS = 25;
const MAX_HP = 100;
const IMMUNITY_MS = 15_000;
const SAME_VICTIM_MS = 3 * 60_000;
const COMBAT_LOCK_MS = 8_000;
const RESPAWN = { x: 0, z: 4 };
const ISLAND_RADIUS = 31;
const SPEED_BASE = 6.2;

// A session is 30 minutes of play. The server is the source of truth, so
// reloading or changing the device clock does not extend it.
const SESSION_MS = 30 * 60_000;

// Budget: only *new connections* count. WebSocket messages are limited per
// socket instead, otherwise a full room would exhaust the daily budget in
// minutes and lock the island.
const BUDGET_PER_DAY = 100_000;
const BUDGET_LOCK_RATIO = 0.8;
const BUDGET_FLUSH_EVERY = 50;

// Per-socket message rate limit (burst).
const RATE_MAX = 25;
const RATE_WINDOW_MS = 1_000;

const DEFAULT_WEAPON = { range: 2.8, damage: 18, cooldown: 700 };
const BODY_TTL_MS = 10 * 60_000;

const q = (v) => encodeURIComponent(String(v));

function zoneOf(x, z) {
  for (const [id, zone] of Object.entries(ZONES)) {
    if (Math.hypot(x - zone.x, z - zone.z) <= zone.r) return id;
  }
  return null;
}

function utcDay() {
  return new Date().toISOString().slice(0, 10);
}

export class GameRoom {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.queue = [];
    this.reqCount = 0;
    this.reqDay = utcDay();
    this.locked = false;
    this.sinceFlush = 0;
    // In-memory burst limiter: keyed by pid, reset whenever the object is
    // evicted (a fresh window after hibernation is acceptable).
    this.rate = new Map();

    this.state.blockConcurrencyWhile(async () => {
      const stored = await this.state.storage.get(`budget:${this.reqDay}`);
      this.reqCount = Number(stored) || 0;
      this.locked = this.reqCount >= BUDGET_PER_DAY * BUDGET_LOCK_RATIO;
    });
  }

  // ---------------------------------------------------------------- budget
  // Called once per WebSocket upgrade request, never per message.
  countRequest() {
    const day = utcDay();
    if (day !== this.reqDay) {
      this.reqDay = day;
      this.reqCount = 0;
      this.locked = false;
    }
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
  meta(ws) {
    return ws.deserializeAttachment?.() || {};
  }

  save(ws, meta) {
    try {
      ws.serializeAttachment(meta);
    } catch {
      /* socket closed */
    }
  }

  sockets() {
    return this.state.getWebSockets();
  }

  online() {
    const out = [];
    for (const ws of this.sockets()) {
      const m = this.meta(ws);
      if (m && m.st && !m.queued) out.push({ ws, st: m.st });
    }
    return out;
  }

  onlineCount() {
    return this.online().length;
  }

  byPid(pid) {
    for (const entry of this.online()) {
      if (entry.st.pid === pid) return entry;
    }
    return null;
  }

  broadcast(message, exceptPid = null) {
    const raw = JSON.stringify(message);
    for (const ws of this.sockets()) {
      const m = this.meta(ws);
      if (!m.pid || m.queued) continue;
      if (exceptPid && m.pid === exceptPid) continue;
      try {
        ws.send(raw);
      } catch {
        /* closing */
      }
    }
  }

  send(ws, message) {
    try {
      ws.send(JSON.stringify(message));
    } catch {
      /* closing */
    }
  }

  snapshot(exceptPid = null) {
    return this.online()
      .filter((e) => e.st.pid !== exceptPid && e.st.alive)
      .map((e) => ({
        id: e.st.pid,
        name: e.st.name,
        x: e.st.x ?? 0,
        z: e.st.z ?? 0,
        ry: e.st.ry ?? 0,
        hp: e.st.hp ?? MAX_HP,
        maxHp: e.st.maxHp ?? MAX_HP,
        avatar: e.st.avatar || null,
      }));
  }

  broadcastCount() {
    this.broadcast({
      t: 'count',
      count: this.onlineCount(),
      capacity: MAX_PLAYERS,
      queued: this.queue.length,
    });
  }

  broadcastQueue() {
    this.queue.forEach((entry, i) => {
      const ws = this.sockets().find((s) => {
        const m = this.meta(s);
        return m.pid === entry.pid && m.queued;
      });
      if (ws) this.send(ws, { t: 'queue', position: i + 1, capacity: MAX_PLAYERS });
    });
  }

  // ---------------------------------------------------------------- persistence
  async saveBody(pid, st) {
    if (!st) return;
    // Keep the map bounded: only recent victims matter for the 3-minute lock.
    const now = Date.now();
    const victims = {};
    let n = 0;
    for (const [id, at] of Object.entries(st.victims || {})) {
      if (now - at < SAME_VICTIM_MS && n < 24) {
        victims[id] = at;
        n += 1;
      }
    }
    try {
      await this.state.storage.put(`body:${pid}`, {
        hp: st.hp,
        x: st.x,
        z: st.z,
        ry: st.ry,
        alive: !!st.alive,
        immuneUntil: st.immuneUntil || 0,
        lastCombatAt: st.lastCombatAt || 0,
        victims,
        at: now,
      });
    } catch {
      /* storage hiccup — next write will retry */
    }
  }

  async loadBody(pid) {
    try {
      const saved = await this.state.storage.get(`body:${pid}`);
      if (!saved || !saved.at || Date.now() - saved.at > BODY_TTL_MS) return null;
      return saved;
    } catch {
      return null;
    }
  }

  async clearBody(pid) {
    try {
      await this.state.storage.delete(`body:${pid}`);
    } catch {}
  }

  // ---------------------------------------------------------------- sessions
  async openSession(pid) {
    const now = Date.now();
    try {
      const rows = await restJson(
        this.env,
        `sessions?profile_id=eq.${q(pid)}&ended_at=is.null&select=id,started_at&order=started_at.desc&limit=1`,
      );
      const row = rows && rows[0];
      if (row) {
        const startedAt = Date.parse(row.started_at);
        if (Number.isFinite(startedAt) && now - startedAt < SESSION_MS) {
          return { id: row.id, endsAt: startedAt + SESSION_MS, resumed: true };
        }
        // Expired while the player was away: bank automatically, then restart.
        const bank = await this.bankPocket(pid, `auto-${row.id}-${now}`);
        await this.closeSession(row.id, bank && bank.ok ? Number(bank.gc) || 0 : 0);
      }

      const created = await restJson(this.env, 'sessions', {
        method: 'POST',
        body: JSON.stringify({ profile_id: pid }),
      });
      const fresh = created && created[0];
      const startedAt = fresh && Date.parse(fresh.started_at);
      return {
        id: fresh ? fresh.id : null,
        endsAt: (Number.isFinite(startedAt) ? startedAt : now) + SESSION_MS,
        resumed: false,
      };
    } catch {
      // Database hiccup: keep play possible but still expire after 30 minutes.
      return { id: null, endsAt: now + SESSION_MS, resumed: false };
    }
  }

  async closeSession(id, coinsEarned = 0) {
    if (id == null) return;
    try {
      await restJson(this.env, `sessions?id=eq.${q(id)}`, {
        method: 'PATCH',
        body: JSON.stringify({
          ended_at: new Date().toISOString(),
          coins_earned: Number(coinsEarned) || 0,
        }),
      });
    } catch {}
  }

  async bankPocket(pid, ref) {
    try {
      return await rpc(this.env, 'bank_pocket', { p_profile: pid, p_ref: ref });
    } catch {
      return { ok: false, error: 'bank_failed' };
    }
  }

  async scheduleAlarm(at) {
    if (!at) return;
    try {
      const current = await this.state.storage.getAlarm();
      if (current === null || at < current) {
        await this.state.storage.setAlarm(at);
      }
    } catch {}
  }

  async alarm() {
    const now = Date.now();
    let next = null;
    for (const ws of this.sockets()) {
      const m = this.meta(ws);
      if (!m || !m.pid || m.queued || !m.st) continue;
      const endsAt = m.st.sessionEndsAt || 0;
      if (endsAt && endsAt <= now) {
        await this.endSession(ws, m);
      } else if (endsAt && (!next || endsAt < next)) {
        next = endsAt;
      }
    }
    if (next) await this.scheduleAlarm(next);
  }

  async endSession(ws, meta) {
    if (!meta || meta.ending) return;
    meta.ending = true;
    this.save(ws, meta);

    const st = meta.st || {};
    const ref = `session-${meta.pid}-${Date.now()}`;
    const result = await this.bankPocket(meta.pid, ref);
    const banked = result && result.ok ? Number(result.gc) || 0 : 0;
    const gain = result && result.ok ? Number(result.ap) || 0 : 0;

    await this.closeSession(st.sessionId, banked);
    await this.clearBody(meta.pid);

    this.send(ws, {
      t: 'session_end',
      banked,
      gain,
      ok: !!(result && result.ok),
      error: result && !result.ok ? result.error : null,
    });
    this.rate.delete(meta.pid);

    if (st) {
      st.alive = false;
      st.hp = 0;
    }
    // Mark as gone so the close handler does not re-save the body or send a
    // second "leave" broadcast.
    try {
      ws.serializeAttachment({ pid: meta.pid, queued: true, gone: true });
    } catch {}
    try {
      ws.close(4002, 'session_end');
    } catch {}
    this.broadcast({ t: 'leave', id: meta.pid });
    this.broadcastCount();
  }

  // ---------------------------------------------------------------- stats
  async loadStats(pid) {
    try {
      const [profiles, inv] = await Promise.all([
        restJson(this.env, `profiles?id=eq.${q(pid)}&select=*`),
        restJson(this.env, `inventory?profile_id=eq.${q(pid)}&select=item_id,items(kind,data)`),
      ]);
      const p = Array.isArray(profiles) ? profiles[0] : null;
      if (!p) return null;

      const weapon = p.equipped_weapon || 'w_saber';
      const stats = { ...DEFAULT_WEAPON };
      for (const row of Array.isArray(inv) ? inv : []) {
        const item = row.items;
        if (!item || row.item_id !== weapon || item.kind !== 'weapon' || !item.data) continue;
        stats.range = Number(item.data.range) || stats.range;
        stats.damage = Number(item.data.damage) || stats.damage;
        stats.cooldown = Number(item.data.cooldown) || stats.cooldown;
      }

      return {
        name: p.username,
        weapon,
        stats,
        avatar: p.avatar || null,
        maxHp: Number(p.max_hp) || MAX_HP,
        speed: Number(p.speed_mul) || 1,
        reduction: Number(p.damage_reduction) || 0,
        coins: Number(p.coins) || 0,
        ap: Number(p.ap) || 0,
        banned: !!p.banned,
      };
    } catch {
      return null;
    }
  }

  // ---------------------------------------------------------------- join
  async fetch(request) {
    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('expected websocket', { status: 426 });
    }

    this.countRequest();

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);

    if (this.locked) {
      this.state.acceptWebSocket(server);
      server.send(JSON.stringify({ t: 'closed', reason: 'budget' }));
      return new Response(null, { status: 101, webSocket: client });
    }

    const url = new URL(request.url);
    const sess = await verifyToken(url.searchParams.get('t') || '', this.env.GAME_JWT_SECRET);
    if (!sess || !sess.pid) return new Response('unauthorized', { status: 401 });

    // Open/extend the session first: an expired session banks the pocket, and
    // the stats we send in `welcome` must reflect that transfer.
    const session = await this.openSession(sess.pid);
    const stats = await this.loadStats(sess.pid);
    if (!stats) return new Response('profile missing', { status: 404 });

    this.state.acceptWebSocket(server);

    if (stats.banned) {
      server.send(JSON.stringify({ t: 'closed', reason: 'banned' }));
      return new Response(null, { status: 101, webSocket: client });
    }

    // One live body per player. Mark the old socket as "queued" so its close
    // handler does not broadcast a fake leave or overwrite fresher state.
    for (const ws of this.sockets()) {
      const m = this.meta(ws);
      if (m.pid === sess.pid && ws !== server) {
        try {
          ws.serializeAttachment({ pid: sess.pid, queued: true, replaced: true });
        } catch {}
        try {
          ws.close(4001, 'replaced');
        } catch {}
      }
    }

    // Drop any stale queue entry for this player before re-queueing.
    this.queue = this.queue.filter((entry) => entry.pid !== sess.pid);

    if (this.onlineCount() >= MAX_PLAYERS) {
      this.save(server, { pid: sess.pid, queued: true });
      this.queue.push({ pid: sess.pid, at: Date.now() });
      server.send(JSON.stringify({ t: 'queue', position: this.queue.length, capacity: MAX_PLAYERS }));
      return new Response(null, { status: 101, webSocket: client });
    }

    await this.admit(server, sess.pid, stats, session);
    return new Response(null, { status: 101, webSocket: client });
  }

  async admit(ws, pid, stats, session) {
    const now = Date.now();
    if (!session) session = await this.openSession(pid);
    const saved = await this.loadBody(pid);

    let hp = stats.maxHp;
    let x = RESPAWN.x;
    let z = RESPAWN.z;
    let ry = Math.PI;
    let immuneUntil = now + IMMUNITY_MS;
    let lastCombatAt = 0;
    let victims = {};

    if (saved && saved.alive !== false) {
      // A reconnect must not refresh health or immunity.
      hp = Math.max(1, Math.min(stats.maxHp, Number(saved.hp) || stats.maxHp));
      x = Number.isFinite(saved.x) ? saved.x : x;
      z = Number.isFinite(saved.z) ? saved.z : z;
      ry = Number.isFinite(saved.ry) ? saved.ry : ry;
      immuneUntil = Number(saved.immuneUntil) || 0;
      lastCombatAt = Number(saved.lastCombatAt) || 0;
      victims = saved.victims || {};
    }

    const st = {
      pid,
      name: stats.name,
      weapon: stats.weapon,
      stats: stats.stats,
      avatar: stats.avatar,
      maxHp: stats.maxHp,
      speed: stats.speed,
      reduction: stats.reduction,
      hp,
      x,
      z,
      ry,
      alive: true,
      immuneUntil,
      lastAttack: 0,
      lastCombatAt,
      lastMoveAt: now,
      joined: now,
      sessionId: session.id,
      sessionEndsAt: session.endsAt,
      victims,
    };
    this.save(ws, { pid, queued: false, st });

    this.send(ws, {
      t: 'welcome',
      id: pid,
      you: {
        name: stats.name,
        hp: st.hp,
        maxHp: st.maxHp,
        speed: st.speed,
        weapon: st.weapon,
        coins: stats.coins,
        ap: stats.ap,
      },
      session: { endsAt: st.sessionEndsAt, resumed: session.resumed },
      players: this.snapshot(pid),
      count: this.onlineCount(),
      capacity: MAX_PLAYERS,
      queued: this.queue.length,
    });

    this.broadcast(
      {
        t: 'join',
        p: { id: pid, name: st.name, x: st.x, z: st.z, ry: st.ry, hp: st.hp, avatar: st.avatar },
      },
      pid,
    );
    this.broadcastCount();
    await this.scheduleAlarm(st.sessionEndsAt);
  }

  // ---------------------------------------------------------------- messages
  async webSocketMessage(ws, raw) {
    const meta = this.meta(ws);
    if (!meta.pid) return;

    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }

    const now = Date.now();

    // Per-socket burst limit (does not touch the daily budget).
    if (meta.queued) {
      if (msg.t === 'ping') this.send(ws, { t: 'pong', at: now });
      return;
    }

    const st = meta.st;
    if (!st) return;

    let rl = this.rate.get(meta.pid);
    if (!rl || now - rl.t > RATE_WINDOW_MS) rl = { t: now, n: 0 };
    rl.n += 1;
    this.rate.set(meta.pid, rl);
    if (rl.n > RATE_MAX) {
      this.send(ws, { t: 'error', reason: 'rate' });
      return;
    }

    // Authoritative session expiry.
    if (st.sessionEndsAt && now >= st.sessionEndsAt) {
      await this.endSession(ws, meta);
      return;
    }

    try {
      switch (msg.t) {
        case 'mv': {
          if (!st.alive) return;
          const x = Number(msg.x);
          const z = Number(msg.z);
          if (!Number.isFinite(x) || !Number.isFinite(z)) return;
          if (Math.hypot(x, z) > ISLAND_RADIUS) {
            this.send(ws, { t: 'snap', x: st.x, z: st.z, reason: 'bounds' });
            return;
          }

          const dt = Math.max(0, Math.min(2, (now - (st.lastMoveAt || now)) / 1000));
          const maxStep = SPEED_BASE * (st.speed || 1) * dt * 1.6 + 0.8;
          if (Math.hypot(x - st.x, z - st.z) > maxStep) {
            this.send(ws, { t: 'snap', x: st.x, z: st.z, reason: 'speed' });
            return;
          }

          const inCombat = now - (st.lastCombatAt || 0) < COMBAT_LOCK_MS;
          if (inCombat && zoneOf(st.x, st.z) === 'hardcore' && zoneOf(x, z) !== 'hardcore') {
            this.send(ws, { t: 'blocked', reason: 'combat', x: st.x, z: st.z });
            return;
          }

          st.x = x;
          st.z = z;
          st.ry = Number(msg.ry) || 0;
          st.lastMoveAt = now;
          this.save(ws, meta);
          this.broadcast({ t: 'p', id: st.pid, x: st.x, z: st.z, ry: st.ry, name: st.name }, st.pid);
          break;
        }

        case 'atk': {
          if (!st.alive) return;
          if (zoneOf(st.x, st.z) !== 'hardcore') {
            this.send(ws, { t: 'error', reason: 'not_in_arena' });
            return;
          }
          if (now - (st.lastAttack || 0) < st.stats.cooldown) return;

          const hit = this.byPid(msg.target);
          if (!hit || !hit.st.alive || hit.st.pid === st.pid) return;
          const target = hit.st;
          if (zoneOf(target.x, target.z) !== 'hardcore') return;

          if ((target.immuneUntil || 0) > now) {
            this.send(ws, { t: 'error', reason: 'target_immune' });
            return;
          }
          if (now - (st.victims?.[target.pid] || 0) < SAME_VICTIM_MS) {
            this.send(ws, { t: 'error', reason: 'same_target' });
            return;
          }
          if (Math.hypot(target.x - st.x, target.z - st.z) > st.stats.range) return;

          st.lastAttack = now;
          st.lastCombatAt = now;
          target.lastCombatAt = now;

          const dmg = Math.max(1, Math.round(st.stats.damage * (1 - (target.reduction || 0))));
          target.hp = Math.max(0, (target.hp ?? target.maxHp) - dmg);
          this.save(ws, meta);
          this.save(hit.ws, { ...this.meta(hit.ws), st: target });

          this.broadcast({
            t: 'hit',
            id: target.pid,
            by: st.pid,
            hp: target.hp,
            maxHp: target.maxHp,
            dmg,
            x: st.x,
            z: st.z,
          });

          if (target.hp > 0) break;

          // ---- kill: steal the whole pocket, then respawn with immunity
          target.alive = false;
          st.victims = { ...(st.victims || {}), [target.pid]: now };

          const taken = (await this.claimKill(st.pid, target.pid)) || 0;

          this.broadcast({
            t: 'dead',
            id: target.pid,
            by: st.pid,
            killer: st.name,
            victim: target.name,
            coins: taken,
          });

          target.alive = true;
          target.hp = target.maxHp;
          target.x = RESPAWN.x;
          target.z = RESPAWN.z;
          target.ry = Math.PI;
          target.immuneUntil = Date.now() + IMMUNITY_MS;
          this.save(ws, meta);
          this.save(hit.ws, { ...this.meta(hit.ws), st: target });
          await Promise.all([this.saveBody(st.pid, st), this.saveBody(target.pid, target)]);

          this.broadcast({
            t: 'respawn',
            id: target.pid,
            x: target.x,
            z: target.z,
            hp: target.hp,
            maxHp: target.maxHp,
            immune: IMMUNITY_MS,
          });
          break;
        }

        case 'say': {
          const index = Math.max(0, Math.min(7, Number(msg.i) || 0));
          this.broadcast({ t: 'say', id: st.pid, i: index, name: st.name });
          break;
        }

        case 'bank': {
          if (zoneOf(st.x, st.z) !== 'safe') {
            this.send(ws, { t: 'banked', ok: false, error: 'safe_zone_only' });
            return;
          }
          const result = await this.bankPocket(st.pid, `bank-${st.pid}-${now}`);
          if (!result || !result.ok) {
            this.send(ws, { t: 'banked', ok: false, error: (result && result.error) || 'empty_pocket' });
            return;
          }
          let coins = 0;
          let ap = Number(result.ap) || 0;
          let bankedGc = 0;
          try {
            const rows = await restJson(
              this.env,
              `profiles?id=eq.${q(st.pid)}&select=coins,ap,banked_gc`,
            );
            if (rows && rows[0]) {
              coins = Number(rows[0].coins) || 0;
              ap = Number(rows[0].ap) || 0;
              bankedGc = Number(rows[0].banked_gc) || 0;
            }
          } catch {}
          this.send(ws, {
            t: 'banked',
            ok: true,
            banked: Number(result.gc) || 0,
            gain: Number(result.ap) || 0,
            coins,
            ap,
            bankedGc,
          });
          break;
        }

        case 'ping':
          this.send(ws, {
            t: 'pong',
            at: now,
            sessionEndsAt: st.sessionEndsAt || 0,
          });
          break;

        case 'dbg':
          this.send(ws, {
            t: 'dbg',
            pid: meta.pid,
            size: JSON.stringify(meta).length,
            queued: !!meta.queued,
            alive: !!st.alive,
            hp: st.hp,
            x: st.x,
            z: st.z,
            sessionEndsAt: st.sessionEndsAt,
          });
          break;

        default:
          break;
      }
    } catch {
      this.send(ws, { t: 'error', reason: 'server' });
    }
  }

  async claimKill(killer, victim) {
    try {
      const body = await rpc(this.env, 'claim_kill', { p_killer: killer, p_victim: victim });
      return Number(body) || 0;
    } catch {
      return 0;
    }
  }

  // ---------------------------------------------------------------- leaves
  async dropSocket(ws) {
    const meta = this.meta(ws);
    if (!meta.pid) return;

    if (meta.queued) {
      this.queue = this.queue.filter((entry) => entry.pid !== meta.pid);
      this.broadcastQueue();
      return;
    }

    const pid = meta.pid;
    if (meta.st) await this.saveBody(pid, meta.st);
    this.rate.delete(pid);

    // Stop counting this socket before looking at the free slots.
    try {
      ws.serializeAttachment({ pid, queued: true, gone: true });
    } catch {}
    this.broadcast({ t: 'leave', id: pid });
    this.broadcastCount();
    await this.drainQueue();
  }

  async drainQueue() {
    while (this.onlineCount() < MAX_PLAYERS && this.queue.length) {
      const next = this.queue.shift();
      if (!next) break;

      const wsNext = this.sockets().find((s) => {
        const m = this.meta(s);
        return m.pid === next.pid && m.queued;
      });
      if (!wsNext) continue;

      const session = await this.openSession(next.pid);
      const stats = await this.loadStats(next.pid);
      if (!stats || stats.banned) {
        this.send(wsNext, { t: 'closed', reason: stats ? 'banned' : 'profile' });
        try {
          wsNext.close(4003, 'unavailable');
        } catch {}
        continue;
      }

      if (this.onlineCount() >= MAX_PLAYERS) {
        this.queue.unshift(next);
        break;
      }

      try {
        await this.admit(wsNext, next.pid, stats, session);
      } catch {
        this.queue.unshift(next);
        break;
      }
    }
    this.broadcastQueue();
    this.broadcastCount();
  }

  async webSocketClose(ws) {
    await this.dropSocket(ws);
  }

  async webSocketError(ws) {
    await this.dropSocket(ws);
  }
}
