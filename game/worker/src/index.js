import { apiFetch } from './api.js';
import { GameRoom } from './room.js';
import { ADMIN_HTML } from './admin.js';

export { GameRoom };

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname === '/admin' || url.pathname === '/admin/') {
      return new Response(ADMIN_HTML, {
        headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
      });
    }

    if (url.pathname === '/ws') {
      const room = url.searchParams.get('room') || 'main';
      // The version prefix creates a fresh Durable Object instance after a
      // deploy, so an old hibernating instance cannot keep serving stale code.
      const id = env.ROOMS.idFromName(`island-v5-${room}`);
      return env.ROOMS.get(id).fetch(request);
    }

    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      return apiFetch(request, env, url);
    }

    return env.ASSETS.fetch(request);
  },
};
