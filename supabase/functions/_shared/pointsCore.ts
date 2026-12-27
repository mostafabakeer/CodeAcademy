/**
 * Pure helpers for the platform <-> game points bridge.
 *
 * No npm / Deno / Node imports: this file is shared by the Supabase Edge
 * Function (Deno) and the Node unit tests. It only uses WebCrypto + atob/btoa.
 *
 * Request signature (worker-to-worker):
 *   headers  x-points-ts:  <unix ms>
 *            x-points-sig: <base64url(HMAC-SHA256(secret, `${ts}.${rawBody}`))>
 * The raw JSON body string that is signed must be sent byte-for-byte.
 */

export const GC_PER_POINT = 10;
export const BRIDGE_MAX_SKEW_MS = 5 * 60 * 1000;
export const MAX_POINTS_PER_TRANSFER = 1_000_000;

const TRANSFER_ID_RE = /^[A-Za-z0-9:_-]{8,80}$/;
const CLIENT_KEY_RE = /^[A-Za-z0-9_-]{6,60}$/;
const UID_RE = /^[A-Za-z0-9_-]{1,40}$/;
const enc = new TextEncoder();

export function isValidTransferId(value: unknown): value is string {
  return typeof value === 'string' && TRANSFER_ID_RE.test(value);
}

export function isValidPlatformUid(value: unknown): value is string {
  return typeof value === 'string' && UID_RE.test(value);
}

/** Strict positive integer within the sanity limit (there is no daily cap). */
export function parsePoints(raw: unknown): number | null {
  if (typeof raw === 'string' && /^\d+$/.test(raw.trim())) raw = Number(raw.trim());
  if (typeof raw !== 'number' || !Number.isInteger(raw)) return null;
  if (raw < 1 || raw > MAX_POINTS_PER_TRANSFER) return null;
  return raw;
}

/**
 * Build a transfer id from an optional client idempotency key.
 * `prefix` is `p` for platform-originated transfers and `g` for game-originated.
 * Returns null when the key has an invalid shape.
 */
export function buildTransferId(
  prefix: 'p' | 'g',
  rawKey: unknown,
  makeUuid: () => string = () => crypto.randomUUID(),
): string | null {
  if (rawKey === undefined || rawKey === null || rawKey === '') return `${prefix}:${makeUuid()}`;
  if (typeof rawKey !== 'string') return null;
  const key = rawKey.trim();
  if (!CLIENT_KEY_RE.test(key)) return null;
  return `${prefix}:${key}`;
}

/** Same rule as the SQL award function: every 10% of the score = 1 point. */
export function examAwardForScore(scorePercent: number): number {
  const s = Number.isFinite(scorePercent) ? scorePercent : 0;
  return Math.max(0, Math.min(10, Math.floor(Math.max(0, Math.min(100, s)) / 10)));
}

export function bridgeMessage(ts: string, rawBody: string): string {
  return `${ts}.${rawBody}`;
}

function toB64url(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function hmacB64url(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(String(secret)),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(String(data)));
  return toB64url(new Uint8Array(sig));
}

export function safeEqualB64(a: string, b: string): boolean {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Signature headers for an exact raw JSON body string. */
export async function signPointsRequest(
  secret: string,
  rawBody: string,
  ts: number = Date.now(),
): Promise<{ ts: string; sig: string }> {
  const tsStr = String(Math.floor(ts));
  const sig = await hmacB64url(secret, bridgeMessage(tsStr, rawBody));
  return { ts: tsStr, sig };
}

/** Verify timestamp freshness + HMAC signature (constant-time compare). */
export async function verifyPointsRequest(
  secret: string,
  rawBody: string,
  tsHeader: string | null | undefined,
  sigHeader: string | null | undefined,
  now: number = Date.now(),
): Promise<boolean> {
  if (!secret || typeof tsHeader !== 'string' || typeof sigHeader !== 'string') return false;
  if (!/^\d{10,16}$/.test(tsHeader)) return false;
  const ts = Number(tsHeader);
  if (!Number.isFinite(ts) || Math.abs(now - ts) > BRIDGE_MAX_SKEW_MS) return false;
  const expected = await hmacB64url(secret, bridgeMessage(tsHeader, rawBody));
  return safeEqualB64(sigHeader, expected);
}
