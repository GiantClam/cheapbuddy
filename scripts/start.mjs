import { createReadStream } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { readdir, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { basename, extname, join, resolve, sep } from 'node:path';
import { studioRoute } from '../create/server/route.mjs';
import { handleChat } from '../chat/middleware.mjs';
import { newYearCampaign } from '../new-year/server.mjs';
import { handleDirectApi } from '../chat/direct.mjs';
import { stripStripeReturnParameters } from '../src/payment.js';

const root = resolve('dist');
// Fail before traffic switches if upstreams or media tooling are missing.
// Studio is a relay and does not require a persistent volume.
if (process.env.RAILWAY_ENVIRONMENT_ID) {
  const { SUB2API_URL, CHEAPBUDDY_RELAY_URL, CHEAPBUDDY_FFPROBE_PATH: probe, VITE_STUDIO_MOCK } = process.env;
  if (VITE_STUDIO_MOCK === 'true' ||
      ![SUB2API_URL, CHEAPBUDDY_RELAY_URL].every(value => /^https:\/\/[\w.-]+(:\d+)?\/?$/.test(value))) {
    throw new Error('Missing or unsafe AI Studio configuration');
  }
  execFileSync(probe, ['-version'], { stdio: 'ignore', timeout: 8000 });
  await stat(join(root, 'create/index.html'));
  await stat(join(root, 'studio-source.tar.gz'));
}
const port = Number(process.env.PORT || 4173);
const mimeTypes = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.jpg': 'image/jpeg',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.gz': 'application/gzip',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.xml': 'application/xml; charset=utf-8',
};

const appPaths = new Set(['/', '/api-docs', '/api-docs/', '/comfyui', '/comfyui/', '/hypit', '/hypit/', '/payment/result']);
const LONG_CACHE = 'public, max-age=31536000, immutable';
const fallback = (await stat(join(root, 'app-shell.html')).catch(() => null))?.isFile()
  ? join(root, 'app-shell.html') : join(root, 'index.html');

function publicHtmlTtl(path) {
  if (path === '/' || /^[/](?:blog|(?:en[/])?pricing)[/]?$/.test(path)) return 300;
  if (/^[/]api-docs[/]?$/.test(path)) return 1800;
  if (/^[/](?:comfyui|hypit|blog[/][a-z0-9-]+)[/]?$/.test(path)) return 3600;
  return 0;
}
const hero = (await readdir(join(root, 'assets'))).find((name) => /^network-[\w-]{8,}\.webp$/.test(name));

function isContentHashedAsset(filePath) {
  // Vite fingerprints build output as dist/assets/<name>-<hash>.<ext>.
  // Public files such as llms.txt stay outside assets/ and must not match.
  if (!filePath.split(sep).includes('assets')) return false;
  return /-[A-Za-z0-9_-]{8,}\.[A-Za-z0-9]+$/.test(basename(filePath));
}

function cacheControlFor(filePath) {
  if (basename(filePath) === 'studio-source.tar.gz') return 'no-store';
  const extension = extname(filePath);
  // HTML picks the current bundle. llms.txt, robots.txt, and sitemap.xml are
  // unhashed and change on deploy, so they revalidate. Year-long immutable
  // caching is only for content-hashed files under assets/.
  if (extension === '.html' || extension === '.txt' || extension === '.xml') return 'no-cache';
  if (isContentHashedAsset(filePath)) return LONG_CACHE;
  return 'public, max-age=3600';
}

function isSpaDocumentRoute(pathname) {
  if (appPaths.has(pathname) || pathname === '/en' || pathname.startsWith('/en/')) return true;
  // /blog and /blog/{slug} are React routes. Extensioned misses such as /blog.js stay 404s.
  if (pathname === '/blog' || pathname === '/blog/') return true;
  return pathname.startsWith('/blog/') && extname(pathname) === '';
}

const studio = studioRoute();
const campaign = newYearCampaign();
const server = createServer(async (request, response) => {
  if (await campaign(request, response)) return;
  if (await handleChat(request, response)) return;
  if (await handleDirectApi(request, response)) return;
  const requestUrl = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
  if (requestUrl.pathname === '/payment/result') {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Referrer-Policy', 'no-referrer');
    const cleanPath = stripStripeReturnParameters(requestUrl);
    if (cleanPath) {
      response.writeHead(303, { Location: cleanPath });
      response.end();
      return;
    }
  }
  if (requestUrl.pathname.startsWith('/create/api/')) return studio(request, response);

  if (requestUrl.pathname.startsWith('/api/')) {
    response.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
    response.end(JSON.stringify({ message: 'API is not available on this frontend service' }));
    return;
  }

  const requestedPath = decodeURIComponent(requestUrl.pathname);
  const candidate = resolve(root, `.${requestedPath}`);
  const isInsideRoot = candidate === root || candidate.startsWith(`${root}${sep}`);
  const filePath = isInsideRoot
    ? candidate
    : null;
  let servedPath = null;

  if (filePath) {
    try {
      const fileInfo = await stat(filePath);
      servedPath = fileInfo.isFile() ? filePath : join(filePath, 'index.html');
      const servedInfo = await stat(servedPath);
      if (!servedInfo.isFile()) servedPath = null;
    } catch {
      servedPath = null;
    }
  }

  const edgeTtl = servedPath && extname(servedPath) === '.html' ? publicHtmlTtl(requestUrl.pathname) : 0;
  const isModelLandingPath = requestedPath.startsWith('/model/') || requestedPath.startsWith('/en/model/');
  const isAppRoute = isSpaDocumentRoute(requestedPath);
  if (!servedPath && isModelLandingPath) {
    response.writeHead(404, {
      'Cache-Control': 'no-store',
      'Content-Type': mimeTypes['.html'],
    });
    createReadStream(resolve(root, '404.html')).on('error', () => response.destroy()).pipe(response);
    return;
  }
  if (!servedPath && isAppRoute) {
    servedPath = fallback;
  }

  if (!servedPath) {
    const notFoundPath = resolve(root, '404.html');
    try {
      await stat(notFoundPath);
      servedPath = notFoundPath;
    } catch {
      response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      response.end('Not found');
      return;
    }
    response.writeHead(404, {
      'Cache-Control': 'no-store',
      'Content-Type': mimeTypes[extname(servedPath)] || 'text/html; charset=utf-8',
    });
    createReadStream(servedPath).on('error', () => response.destroy()).pipe(response);
    return;
  }

  // Only anonymous public documents may be shared. Browsers still revalidate on navigation.
  const hasCredentials = ['authorization', 'cookie', 'x-api-key'].some((name) => Object.hasOwn(request.headers, name));
  if (['GET', 'HEAD'].includes(request.method) && !hasCredentials
      && !requestUrl.search && edgeTtl) {
    response.setHeader('Cloudflare-CDN-Cache-Control', 'public, max-age=' + edgeTtl);
  }
  if (hero && requestUrl.pathname === '/') {
    response.setHeader('Link', `</assets/${hero}>; rel=preload; as=image; fetchpriority=high`);
  }
  if (basename(servedPath) === 'studio-source.tar.gz') {
    response.setHeader('Cloudflare-CDN-Cache-Control', 'no-store');
  }
  // The public icon fonts are shared with the isolated Studio origin.
  if (/^\/fari\/design\/[\w-]+\.woff2$/.test(requestedPath)) {
    response.setHeader('Access-Control-Allow-Origin', '*');
  }
  response.writeHead(200, {
    'Cache-Control': response.getHeader('Cache-Control') ?? cacheControlFor(servedPath),
    'Content-Type': mimeTypes[extname(servedPath)] || 'application/octet-stream',
  });
  createReadStream(servedPath).on('error', () => response.destroy()).pipe(response);
});

server.listen(port, process.env.HOST || '0.0.0.0', () => {
  console.log(`CheapBuddy static server listening on ${port}`);
});

process.once('SIGTERM', () => {
  server.close(async () => {
    await Promise.all([studio.close(), campaign.close()]);
    process.exit(0);
  });
});
