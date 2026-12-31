import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { studioRoute } from './create/server/route.mjs';
import { blogSummaries, publicPages } from './scripts/public-pages.mjs';
import { handleChat } from './chat/middleware.mjs';
import { newYearCampaign } from './new-year/server.mjs';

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

function serveChat(server) {
  server.middlewares.use(async (req, res, next) => {
    if (await handleChat(req, res)) return;
    if (/^\/fari\/design\/[\w-]+\.woff2(?:\?|$)/.test(req.url)) {
      res.setHeader('Access-Control-Allow-Origin', '*');
    }
    req.url = req.url.replace(/^\/chat(?=\?|$)/, '/chat/');
    next();
  });
}

function serveNewYear(server) {
  const campaign = newYearCampaign();
  server.httpServer?.once('close', campaign.close);
  server.middlewares.use(async (req, res, next) => {
    if (await campaign(req, res)) return;
    req.url = req.url.replace(/^\/new-year(?=\?|$)/, '/new-year/');
    next();
  });
}

export default defineConfig({
  plugins: [
    react(),
    blogSummaries(),
    publicPages(),
    {
      name: 'new-year-campaign',
      configureServer: serveNewYear,
      configurePreviewServer: serveNewYear,
    },
    {
      name: 'chat-workspace',
      configureServer: serveChat,
      configurePreviewServer: serveChat,
    },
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
        chat: resolve(projectRoot, 'chat/index.html'),
        newYear: resolve(projectRoot, 'new-year/index.html'),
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
    // Studio and its per-account storage are served only through authenticated handlers.
    fs: { deny: ['.env', '.env.*', '*.{crt,pem,key,p12,pfx,cer,der}', '.npmrc', '.yarnrc.yml', '**/.git/**', '**/.local/**', '**/studio/**', '**/test-results/**'] },
    watch: { ignored: ['**/.local/**', '**/studio/**', '**/test-results/**'] },
    proxy: {
      // Keep the trailing slash so the /api-docs multi-page route is never proxied.
      '/api/': {
        target: process.env.SUB2API_URL || 'http://127.0.0.1:8080',
        changeOrigin: true,
      },
      '/v1/': {
        target: process.env.CHEAPBUDDY_RELAY_URL || 'https://api.cheapbuddy.cc',
        changeOrigin: true,
      },
    },
  },
});
