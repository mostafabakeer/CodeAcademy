// Points bridge helpers (game worker side).
// Mirrors supabase/functions/_shared/pointsCore.ts on the platform side:
//   headers x-points-ts: <unix ms>
//           x-points-sig: base64url(HMAC-SHA256(secret, `${ts}.${rawBody}`))
import { hmacSign, safeEqual } from './admin.js';

export const GC_PER_POINT = 10;
export const MAX_POINTS_PER_TRANSFER = 1_000_000;
const BRIDGE_MAX_SKEW_MS = 5 * 60 * 1000;

export const TRANSFER_ID_RE = /^[A-Za-z0-9:_-]{8,80}$/;
const CLIENT_KEY_RE = /^[A-Za-z0-9_-]{6,60}$/;
export const PLATFORM_UID_RE = /^[A-Za-z0-9_-]{1,40}$/;

/** Shared HMAC secret for bridge calls. Falls back to BRIDGE_TOKEN if unset. */
export function bridgeSecret(env) {
  return String(env.POINTS_BRIDGE_SECRET || env.BRIDGE_TOKEN || '');
}

/** Main platform origin (where /api/internal/points/credit lives). */
export function platformBase(env) {
  return String(env.MAIN_ORIGIN || 'https://codeacademy2.drcode.workers.dev').replace(/\/+$/, '');
}

/** Strict positive integer within the sanity limit (no daily cap). */
export function parsePoints(raw) {
  if (typeof raw === 'string' && /^\d+$/.test(raw.trim())) raw = Number(raw.trim());
  if (typeof raw !== 'number' || !Number.isInteger(raw)) return null;
  if (raw < 1 || raw > MAX_POINTS_PER_TRANSFER) return null;
  return raw;
}

/** Builds the `g:`-prefixed transfer id from an optional client idempotency key. */
export function buildGameTransferId(rawKey) {
  if (rawKey === undefined || rawKey === null || rawKey === '') return `g:${crypto.randomUUID()}`;
  if (typeof rawKey !== 'string') return null;
  const key = rawKey.trim();
  if (!CLIENT_KEY_RE.test(key)) return null;
  return `g:${key}`;
}

export async function signBridge(secret, rawBody, ts = Date.now()) {
  const tsStr = String(Math.floor(ts));
  const sig = await hmacSign(secret, `${tsStr}.${rawBody}`);
  return { ts: tsStr, sig };
}

export async function verifyBridge(secret, rawBody, tsHeader, sigHeader, now = Date.now()) {
  if (!secret || typeof tsHeader !== 'string' || typeof sigHeader !== 'string') return false;
  if (!/^\d{10,16}$/.test(tsHeader)) return false;
  const ts = Number(tsHeader);
  if (!Number.isFinite(ts) || Math.abs(now - ts) > BRIDGE_MAX_SKEW_MS) return false;
  const expected = await hmacSign(secret, `${tsHeader}.${rawBody}`);
  return safeEqual(sigHeader, expected);
}

/**
 * Asks the platform to credit points after GC was debited locally.
 * Never throws. `ok:false` carries the platform error code when available.
 */
export async function requestPlatformCredit(env, payload) {
  const secret = bridgeSecret(env);
  if (!secret) return { ok: false, error: 'bridge_not_configured' };
  const rawBody = JSON.stringify(payload);
  const { ts, sig } = await signBridge(secret, rawBody);

  let res;
  try {
    res = await fetch(`${platformBase(env)}/api/internal/points/credit`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-points-ts': ts,
        'x-points-sig': sig,
      },
      body: rawBody,
      signal: AbortSignal.timeout(10_000),
    });
  } catch (err) {
    return { ok: false, error: 'platform_unreachable', detail: String((err && err.message) || err).slice(0, 120) };
  }

  let data = null;
  try { data = await res.json(); } catch { /* ignore */ }
  if (!res.ok || !data || data.ok !== true) {
    return {
      ok: false,
      status: res.status,
      error: String((data && data.error) || 'platform_failed'),
    };
  }
  return { ok: true, balance: Number(data.balance) || 0, replay: !!data.replay };
}
