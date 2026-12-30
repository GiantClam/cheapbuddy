import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { studioRoute } from './create/server/route.mjs';
import { blogSummaries, publicPages } from './scripts/public-pages.mjs';

const projectRoot = dirname(fileURLToPath(import.meta.url));

// Vite's SPA fallback would otherwise serve the home page for a slashless inner page.
function serveTopupDirectories(server) {
  const studio = studioRoute();
  server.httpServer?.once('close', studio.close);
  server.middlewares.use((req, _res, next) => {
    if (req.url.startsWith('/create/api/')) return studio(req, _res).catch(next);
    req.url = req.url.replace(/^\/create(?=\?|$)/, '/create/');
    req.url = req.url.replace(/^\/topup(?:\/(?:orders|pro|checkout|demo(?:\/(?:pro|checkout))?))?(?=\?|$)/, '$&/');
    next();
  });
}

export default defineConfig({
  plugins: [
    react(),
    blogSummaries(),
    publicPages(),
    {
      name: 'topup-directory-urls',
      configureServer: serveTopupDirectories,
      configurePreviewServer: serveTopupDirectories,
    },
  ],
  build: {
    rollupOptions: {
      input: {
        home: resolve(projectRoot, 'index.html'),
        create: resolve(projectRoot, 'create/index.html'),
        apiDocs: resolve(projectRoot, 'api-docs/index.html'),
        comfyUI: resolve(projectRoot, 'comfyui/index.html'),
        hypit: resolve(projectRoot, 'hypit/index.html'),
        topup: resolve(projectRoot, 'topup/index.html'),
        topupPro: resolve(projectRoot, 'topup/pro/index.html'),
        topupCheckout: resolve(projectRoot, 'topup/checkout/index.html'),
        topupOrders: resolve(projectRoot, 'topup/orders/index.html'),
        topupDemo: resolve(projectRoot, 'topup/demo/index.html'),
        topupDemoPro: resolve(projectRoot, 'topup/demo/pro/index.html'),
        topupDemoCheckout: resolve(projectRoot, 'topup/demo/checkout/index.html'),
      },
    },
  },
  server: {
    fs: { deny: ['.env', '.env.*', '*.{crt,pem,key,p12,pfx,cer,der}', '.npmrc', '.yarnrc.yml', '**/.git/**', '**/test-results/creation/private/**'] },
    watch: { ignored: ['**/test-results/creation/**'] },
    proxy: {
      // Keep the trailing slash so the /api-docs multi-page route is never proxied.
      '/api/': {
        target: process.env.SUB2API_URL || 'http://127.0.0.1:8080',
        changeOrigin: true,
      },
    },
  },
});
