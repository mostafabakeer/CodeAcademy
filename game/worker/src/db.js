// Thin Supabase REST client for the `game` schema (service role only).

export function rest(env, path, init = {}) {
  const headers = new Headers(init.headers || {});
  headers.set('apikey', env.SUPABASE_SERVICE_KEY);
  headers.set('Authorization', 'Bearer ' + env.SUPABASE_SERVICE_KEY);
  headers.set('Content-Type', 'application/json');
  headers.set('Accept-Profile', 'game');
  headers.set('Content-Profile', 'game');
  if (!headers.has('Prefer')) headers.set('Prefer', 'return=representation');

  const base = String(env.SUPABASE_URL).replace(/\/+$/, '');
  return fetch(`${base}/rest/v1/${path}`, { ...init, headers });
}

export async function restJson(env, path, init = {}) {
  const res = await rest(env, path, init);
  const text = await res.text();
  let body = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
  }
  if (!res.ok) {
    const msg = typeof body === 'string' ? body : JSON.stringify(body);
    throw new Error(`db_${res.status}: ${msg.slice(0, 300)}`);
  }
  return body;
}

export async function rpc(env, fn, args) {
  return restJson(env, `rpc/${fn}`, { method: 'POST', body: JSON.stringify(args) });
}
