import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { posix, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = name => fs.readFileSync(resolve(root, name));
const generator = () => import('../scripts/studio-source.mjs');

function tar(flags, input) {
  const result = spawnSync('tar', [flags, '-'], { input, maxBuffer: 16 * 1024 * 1024 });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr.toString());
  return result.stdout;
}

test('Studio footer keeps the upstream notice and offers this version in both languages', () => {
  const footer = read('create/main.jsx').toString().match(/<footer\b[^>]*>.*?<\/footer>/s)?.[0];
  assert.match(footer, /href="https:\/\/github.com\/QuantumNous\/new-api"[^>]*>Frontend design and development by New API contributors\.<\/a>/);
  assert.match(footer, /href="\/studio-source\.tar\.gz\?v=2" download[^>]*>.*源码.*[Ss]ource.*<\/a>/);
});

test('a standard tar reader gets only relative, reproducible source files with original bytes', async () => {
  const { studioSourceArchive } = await generator();
  const archive = studioSourceArchive();
  assert.ok(archive.equals(studioSourceArchive()));
  const names = tar('-tzf', archive).toString().trim().split(/\r?\n/);
  assert.equal(new Set(names).size, names.length);
  for (const name of names) {
    assert.match(name, /^(?:[\w-]+\/)*[\w-]+(?:\.[\w-]+)*$/);
    assert.doesNotMatch(name, /(^|\/)(?:node_modules|dist|test-results|private|testing|integration|backend|downloads|cloudflare-worker|newapi-plugin|ComfyUI-CheapBuddy)(\/|$)|\.test\.|\.(?:gz|zip|mcpb|pdf|key|pem|log|sqlite)$/i);
    if (name.endsWith('.json')) assert.ok(['package.json', 'package-lock.json'].includes(name), name);
  }
  assert.ok(tar('-xOzf', archive).equals(Buffer.concat(names.map(read))));
});

test('archive covers Vite entries, local imports, assets, blog glob and Studio runtime', async () => {
  const { studioSourceArchive } = await generator();
  const files = new Set(tar('-tzf', studioSourceArchive()).toString().trim().split(/\r?\n/));
  const inputs = read('vite.config.js').toString().matchAll(/resolve\(projectRoot, '([^']+\.html)'\)/g);
  for (const name of [
    'package.json', 'package-lock.json', 'vite.config.js', 'scripts/generate-llms-txt.mjs',
    'scripts/studio-source.mjs', 'scripts/start.mjs', 'scripts/public-pages.mjs',
    'create/main.jsx', 'create/LICENSE', 'create/NOTICE', 'create/README.md', 'create/server/route.mjs',
    'create/templates.js', 'create/templates.jsx', 'create/assets/README.md',
    'create/assets/landscape.webp', 'create/assets/product.webp', 'create/assets/portrait.webp', 'create/assets/city.webp',
    'src/main.jsx', 'src/BlogPage.jsx', 'src/DocsPages.jsx', 'public/cheapbuddy-mark.svg',
    'chat/index.html', 'chat/entry.jsx', 'chat/entry.css', 'chat/middleware.mjs', 'chat/direct.mjs', 'src/chat-api.js', 'src/chat-entry.js',
    ...Array.from(inputs, match => match[1]),
    ...fs.readdirSync(resolve(root, 'content/blog')).filter(n => /^[a-z0-9-]+\.md$/.test(n)).map(n => 'content/blog/' + n),
  ]) assert.ok(files.has(name), name);

  for (const name of files) {
    assert.doesNotMatch(name, /^(?:studio\/|public\/fari\/|\.local\/)/);
    if (!/\.(?:m?jsx?|css|html)$/.test(name)) continue;
    const refs = read(name).toString().matchAll(/(?:\bfrom\s+|\bimport\s*(?:\(\s*)?|url\(\s*|src=)['"]((?:\.\.?\/|\/)[^'"?#\s]+)['"]/g);
    for (const [, ref] of refs) {
      const path = ref.startsWith('/') ? ref.slice(1) : posix.join(posix.dirname(name), ref);
      assert.ok(['', '.js', '.jsx'].some(ext => files.has(path + ext)) || files.has('public/' + path), name + ' → ' + ref);
    }
  }
});

test('a link in a source path or an oversized file stops publication before reading it', async t => {
  const { studioSourceArchive } = await generator();
  const stat = fs.lstatSync;
  for (const name of ['create', 'create/main.jsx', 'package.json']) {
    const target = resolve(root, name);
    const mock = t.mock.method(fs, 'lstatSync', path => {
      if (path !== target) return stat(path);
      if (name === 'package.json') return { ...stat(path), isFile: () => true, size: 50 * 1024 * 1024 };
      return { isFile: () => false, isDirectory: () => false, isSymbolicLink: () => true };
    });
    assert.throws(() => studioSourceArchive(), /Unsafe source/);
    mock.mock.restore();
  }
});
