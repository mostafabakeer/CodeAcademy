import { defineConfig } from 'vite';

export default defineConfig({
  base: '/',
  build: {
    outDir: 'dist',
    target: 'es2020',
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 1200,
  },
  server: {
    // في التطوير المحلي: الـ API والـ WebSocket يروحوا لـ wrangler dev (8787)
    proxy: {
      '/api': { target: 'http://localhost:8787', changeOrigin: true },
      '/ws': { target: 'http://localhost:8787', ws: true, changeOrigin: true },
    },
  },
});
