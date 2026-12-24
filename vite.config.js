import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { blogSummaries, publicPages } from './scripts/public-pages.mjs';

const projectRoot = dirname(fileURLToPath(import.meta.url));

// Vite's SPA fallback would otherwise serve the home page for a slashless inner page.
function serveTopupDirectories(server) {
  server.middlewares.use((req, _res, next) => {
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
    proxy: {
      // Keep the trailing slash so the /api-docs multi-page route is never proxied.
      '/api/': {
        target: process.env.SUB2API_URL || 'http://127.0.0.1:8080',
        changeOrigin: true,
      },
    },
  },
});
