// HMAC signed tokens (WebCrypto). Used for the trial build; the production
// build will also accept JWTs issued by the DR Code site.

const enc = new TextEncoder();
const dec = new TextDecoder();

function b64url(bytes) {
  let s = '';
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function unb64url(str) {
  let s = str.replace(/-/g, '+').replace(/_/g, '/');
  const pad = s.length % 4 ? '='.repeat(4 - (s.length % 4)) : '';
  const bin = atob(s + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function importKey(secret) {
  return crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );
}

export async function signToken(payload, secret, ttlSeconds = 60 * 60 * 24 * 7) {
  const body = { ...payload, exp: Math.floor(Date.now() / 1000) + ttlSeconds };
  const part = b64url(enc.encode(JSON.stringify(body)));
  const key = await importKey(secret);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(part));
  return `${part}.${b64url(sig)}`;
}

export async function verifyToken(token, secret) {
  if (!token || typeof token !== 'string') return null;
  const dot = token.lastIndexOf('.');
  if (dot < 1) return null;
  const part = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  try {
    const key = await importKey(secret);
    const ok = await crypto.subtle.verify('HMAC', key, unb64url(sig), enc.encode(part));
    if (!ok) return null;
    const body = JSON.parse(dec.decode(unb64url(part)));
    if (body.exp && body.exp < Math.floor(Date.now() / 1000)) return null;
    return body;
  } catch {
    return null;
  }
}

export function bearer(request) {
  const h = request.headers.get('authorization') || '';
  return h.startsWith('Bearer ') ? h.slice(7).trim() : '';
}

/** يقرأ كوكي واحدة من ترويسة الطلب (بدون مكتبات). */
export function readCookie(request, name) {
  const raw = request.headers.get('cookie') || '';
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    if (part.slice(0, idx).trim() !== name) continue;
    const value = part.slice(idx + 1).trim();
    try { return decodeURIComponent(value); } catch { return value; }
  }
  return '';
}

// ---------------------------------------------------------------------------
// Login PIN (trial build). The PIN never reaches the database in clear text:
// we keep HMAC-SHA256(pepper, salt || pin). The pepper is a Worker secret, so
// a leaked database alone is not enough to brute-force the PINs. Online
// attempts are rate-limited / locked out in api.js.
// ---------------------------------------------------------------------------
const PIN_ALG = 'hmac';

async function hmacPin(pepper, salt, pin) {
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(pepper),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const pinBytes = enc.encode(pin);
  const data = new Uint8Array(salt.length + pinBytes.length);
  data.set(salt, 0);
  data.set(pinBytes, salt.length);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, data));
}

export async function hashPin(pin, pepper) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const mac = await hmacPin(pepper, salt, pin);
  return `${PIN_ALG}$${b64url(salt)}$${b64url(mac)}`;
}

export async function verifyPin(pin, stored, pepper) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 3 || parts[0] !== PIN_ALG) return false;
  const [, saltB64, macB64] = parts;
  if (!saltB64 || !macB64) return false;
  const mac = await hmacPin(pepper, unb64url(saltB64), String(pin));
  const expected = unb64url(macB64);
  if (mac.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < mac.length; i += 1) diff |= mac[i] ^ expected[i];
  return diff === 0;
}
