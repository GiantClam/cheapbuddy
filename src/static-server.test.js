import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cp, readFile } from 'node:fs/promises';
import { once } from 'node:events';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { modelCatalog } from './models.js';

test('public entry pages avoid blocking third-party font requests', async () => {
  for (const path of ['index.html', 'api-docs/index.html', 'comfyui/index.html', 'hypit/index.html']) {
    const html = await readFile(new URL('../' + path, import.meta.url), 'utf8');
    assert.doesNotMatch(html, /fonts\.(?:googleapis|gstatic)\.com/);
  }
});

test('production static server serves model pages and preserves missing-resource 404s', { timeout: 15000 }, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'cheapbuddy-static-'));
  let child;
  t.after(async () => {
    if (child && child.exitCode === null && child.signalCode === null) {
      const exited = once(child, 'exit');
      child.kill();
      await exited;
    }
    await rm(directory, { recursive: true, force: true });
  });
  await mkdir(join(directory, 'dist'));
  await cp(fileURLToPath(new URL('../public/model', import.meta.url)), join(directory, 'dist', 'model'), { recursive: true });
  await cp(fileURLToPath(new URL('../public/en/model', import.meta.url)), join(directory, 'dist', 'en', 'model'), { recursive: true });
  await cp(fileURLToPath(new URL('../public/gpt-image-2-6-sample.webp', import.meta.url)), join(directory, 'dist', 'gpt-image-2-6-sample.webp'));
  await writeFile(join(directory, 'dist', 'model-pages.css'), 'model styles', 'utf8');
  const appHtml = '<!doctype html><div id="root">App shell</div>';
  await writeFile(join(directory, 'dist', 'index.html'), appHtml, 'utf8');
  for (const route of ['blog', 'blog/one-balance-model-routing', 'api-docs', 'comfyui', 'hypit', 'pricing', 'en/pricing']) {
    await mkdir(join(directory, 'dist', route), { recursive: true });
    await writeFile(join(directory, 'dist', route, 'index.html'), appHtml, 'utf8');
  }
  await writeFile(join(directory, 'dist', '404.html'), '<h1>Not found</h1>', 'utf8');
  await writeFile(join(directory, 'dist', 'studio-source.tar.gz'), 'current-studio-source');
  await cp(fileURLToPath(new URL('../public/llms.txt', import.meta.url)), join(directory, 'dist', 'llms.txt'));
  await cp(fileURLToPath(new URL('../public/robots.txt', import.meta.url)), join(directory, 'dist', 'robots.txt'));
  await cp(fileURLToPath(new URL('../public/sitemap.xml', import.meta.url)), join(directory, 'dist', 'sitemap.xml'));
  await mkdir(join(directory, 'dist', 'assets'));
  await writeFile(join(directory, 'dist', 'assets', 'index-AbCdEf12.js'), 'console.log("hashed")\n', 'utf8');
  await writeFile(join(directory, 'dist', 'assets', 'network-AbCdEf12.webp'), 'image');
  await writeFile(join(directory, 'dist', 'assets', 'manrope-AbCdEf12.woff2'), 'font');

  const portProbe = createServer();
  portProbe.listen(0, '127.0.0.1');
  await once(portProbe, 'listening');
  const port = portProbe.address().port;
  await new Promise((resolve, reject) => portProbe.close((error) => error ? reject(error) : resolve()));

  child = spawn(process.execPath, [fileURLToPath(new URL('../scripts/start.mjs', import.meta.url))], {
    cwd: directory,
    env: {
      ...process.env, PORT: String(port), RAILWAY_ENVIRONMENT_ID: '',
      SUB2API_URL: 'http://127.0.0.1:1', CHEAPBUDDY_RELAY_URL: 'http://127.0.0.1:1',
      CHEAPBUDDY_STUDIO_DIR: join(directory, 'test-results', 'creation', 'private'),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await new Promise((resolve, reject) => {
    let output = '';
    child.once('error', reject);
    child.once('exit', (code) => reject(new Error(`Static server exited before startup: ${code}`)));
    child.stderr.on('data', (chunk) => { output += chunk; });
    child.stdout.on('data', (chunk) => {
      output += chunk;
      if (output.includes(`listening on ${port}`)) resolve();
    });
  });

  await t.test('anonymous Studio requests reach the authenticated API instead of the static 404 page', async () => {
    for (const endpoint of ['session', 'tasks']) {
      const response = await fetch('http://127.0.0.1:' + port + '/create/api/' + endpoint);
      assert.equal(response.status, 401, endpoint);
      assert.match(response.headers.get('cache-control'), /no-store/);
      assert.deepEqual(await response.json(), { code: 'LOGIN_REQUIRED' });
    }
  });

  await t.test('the current Studio source download is never cached across deployments', async () => {
    const response = await fetch('http://127.0.0.1:' + port + '/studio-source.tar.gz?v=2');
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.get('cloudflare-cdn-cache-control'), 'no-store');
    assert.equal(await response.text(), 'current-studio-source');
  });

  await t.test('only public HTML can be cached briefly at the edge and only home preloads the hero', async () => {
    const url = 'http://127.0.0.1:' + port;
    for (const [path, ttl] of [['/', 300], ['/pricing', 300], ['/pricing/', 300], ['/en/pricing', 300], ['/en/pricing/', 300],
      ['/blog', 300], ['/blog/', 300], ['/api-docs', 1800],
      ['/api-docs/', 1800], ['/comfyui', 3600], ['/hypit/', 3600], ['/blog/one-balance-model-routing', 3600]]) {
      const response = await fetch(url + path, { method: 'HEAD' });
      assert.equal(response.status, 200, path);
      assert.equal(response.headers.get('cache-control'), 'no-cache');
      assert.equal(response.headers.get('cloudflare-cdn-cache-control'), 'public, max-age=' + ttl, path);
      for (const options of [{ headers: { Cookie: 'session=test' } }, { headers: { Authorization: 'Bearer test' } }]) {
        const privateResponse = await fetch(url + path, options);
        assert.equal(privateResponse.headers.has('cloudflare-cdn-cache-control'), false, path);
      }
      assert.equal(response.headers.get('link'), path === '/'
        ? '</assets/network-AbCdEf12.webp>; rel=preload; as=image; fetchpriority=high' : null);
    }
    for (const path of ['/payment/result', '/api/v1/settings/public', '/v1/models', '/blog/post', '/?code=x',
      '/pricing?ref=abc', '/blog/one-balance-model-routing?ref=abc', '/blog/missing/other', '/comfyui?token=test', '/blog/index.html']) {
      const response = await fetch(url + path);
      assert.equal(response.headers.has('cloudflare-cdn-cache-control'), false, path);
    }
    for (const options of [
      { headers: { Authorization: 'Bearer test' } },
      { headers: { 'X-API-Key': 'test' } },
      { headers: { cookie: 'session=test' } },
      { method: 'POST' },
    ]) {
      const response = await fetch(url + '/', options);
      assert.equal(response.headers.has('cloudflare-cdn-cache-control'), false);
    }
    const font = await fetch(url + '/assets/manrope-AbCdEf12.woff2');
    assert.equal(font.headers.get('content-type'), 'font/woff2');
    assert.match(font.headers.get('cache-control'), /immutable/);
  });

  await t.test('payment result strips provider query credentials before serving the order page', async () => {
    const result = `http://127.0.0.1:${port}/payment/result`;
    const callback = await fetch(`${result}?order_id=42&payment_intent_client_secret=placeholder&redirect_status=succeeded`, { redirect: 'manual' });
    assert.equal(callback.status, 303);
    assert.equal(callback.headers.get('location'), '/payment/result?order_id=42');
    assert.equal(callback.headers.get('cache-control'), 'no-store');
    assert.equal(callback.headers.get('referrer-policy'), 'no-referrer');
  });

  for (const path of ['/', '/api-docs', '/comfyui', '/hypit', '/payment/result', '/blog', '/blog/', '/blog/one-balance-model-routing', '/blog/gpt-image-2-6-guide', '/model/deepseek-v4-1-flash-1017/', '/model/claude-opus-5-5/', '/model/gpt-image-2-6/', '/en/model/deepseek-v4-1-flash-1017/', '/en/model/claude-opus-5-5/', '/en/model/gpt-image-2-6/']) {
    await t.test(`${path} serves the React app shell`, async () => {
      const response = await fetch(`http://127.0.0.1:${port}${path}`);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('content-type'), 'text/html; charset=utf-8');
      assert.equal(response.headers.get('cache-control'), path === '/payment/result' ? 'no-store' : 'no-cache');
      if (path.startsWith('/model/') || path.startsWith('/en/model/')) {
        const html = await response.text();
        assert.match(html, /<meta name="robots" content="index,follow/);
        assert.match(html, /application\/ld\+json/);
        assert.match(html, /<link rel="canonical"/);
        assert.doesNotMatch(html, /<div id="root">App shell/);
        for (const [, json] of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
          assert.doesNotThrow(() => JSON.parse(json));
        }
        if (path.includes('claude-opus-5-5')) {
          assert.match(html, /data-multiplier="0\.3"/);
          assert.match(html, /30%/);
          assert.match(html, /70%/);
          assert.match(html, /\$1\.20/);
          assert.match(html, /\$6\.00/);
          assert.doesNotMatch(html, /3%|97%/);
        }
        if (path.includes('deepseek-v4-1-flash-1017')) {
          assert.match(html, /deepseek-flash/);
          assert.match(html, /deepseek-v4\.1-flash-1017/);
          assert.doesNotMatch(html, /pptoken|EcoPhase|aiberm|0\.8/);
        }
        if (path.includes('gpt-image-2-6')) {
          assert.match(html, /<h1[^>]*>GPT Image 2\.6<\/h1>/);
          assert.match(html, new RegExp(`<link rel="canonical" href="https://cheapbuddy.cc${path}"`));
          assert.match(html, /hreflang="zh-CN"/);
          assert.match(html, /hreflang="en"/);
          assert.match(html, /id="request"/);
          assert.match(html, /gpt-image-2-6-sample\.webp/);
          assert.match(html, /\/v1\/images\/generations/);
          assert.match(html, /response_format/);
          assert.doesNotMatch(html, /¥|\$0\.|0\.10|售价|成本|"offers"|"price"|per image price/i);
        }
      } else {
        assert.equal(await response.text(), appHtml);
      }
    });
  }

  for (const path of ['/blogger', '/blog.js', '/pricing/missing', '/pricing.js', '/assets/missing.js']) {
    await t.test(`${path} remains a 404`, async () => {
      const response = await fetch(`http://127.0.0.1:${port}${path}`);
      assert.equal(response.status, 404);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.equal(await response.text(), '<h1>Not found</h1>');
    });
  }

  await t.test('/llms.txt is plain text and is not cached as immutable', async () => {
    const response = await fetch(`http://127.0.0.1:${port}/llms.txt`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'text/plain; charset=utf-8');
    assert.equal(response.headers.get('cache-control'), 'no-cache');
    assert.doesNotMatch(response.headers.get('cache-control'), /immutable|31536000/);
    const body = await response.text();
    assert.match(body, /^# CheapBuddy\b/m);
    assert.match(body, /deepseek-flash/);
    assert.match(body, /claude-opus-5-5/);
    for (const id of ['deepseek-flash', 'claude-opus-5-5', 'gpt-image-2.5']) {
      assert.ok(modelCatalog.some((model) => model.id === id));
      assert.match(body, new RegExp(`id \`${id.replaceAll('.', '\\.')}\``));
    }
  });

  await t.test('the image sample is a real downloadable WebP image', async () => {
    const response = await fetch(`http://127.0.0.1:${port}/gpt-image-2-6-sample.webp`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'image/webp');
    const bytes = Buffer.from(await response.arrayBuffer());
    assert.equal(bytes.subarray(0, 4).toString(), 'RIFF');
    assert.equal(bytes.subarray(8, 12).toString(), 'WEBP');
    assert.ok(bytes.length > 10000);
  });

  for (const path of ['/robots.txt', '/sitemap.xml']) {
    await t.test(`${path} revalidates instead of using a year-long immutable cache`, async () => {
      const response = await fetch(`http://127.0.0.1:${port}${path}`);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('cache-control'), 'no-cache');
      assert.doesNotMatch(response.headers.get('cache-control'), /immutable|31536000/);
    });
  }

  await t.test('content-hashed assets keep the long immutable cache', async () => {
    const response = await fetch(`http://127.0.0.1:${port}/assets/index-AbCdEf12.js`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'text/javascript; charset=utf-8');
    assert.equal(response.headers.get('cache-control'), 'public, max-age=31536000, immutable');
  });

  await t.test('unhashed static files do not use the year-long immutable cache', async () => {
    const response = await fetch(`http://127.0.0.1:${port}/model-pages.css`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'public, max-age=3600');
    assert.doesNotMatch(response.headers.get('cache-control'), /immutable|31536000/);
  });

  await t.test('API requests preserve their JSON error', async () => {
    const response = await fetch(`http://127.0.0.1:${port}/api/v1/settings`);
    assert.equal(response.status, 404);
    assert.equal(response.headers.get('content-type'), 'application/json; charset=utf-8');
    assert.deepEqual(await response.json(), { message: 'API is not available on this frontend service' });
  });
});
