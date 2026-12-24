import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'vite';
import { brotliCompressSync, constants } from 'node:zlib';
import { readdir } from 'node:fs/promises';

test('public pages have a static first paint and a lean home script graph', { timeout: 30000 }, async () => {
  const result = await build({ logLevel: 'error', build: { write: false, reportCompressedSize: false } });
  const files = new Map([result].flat()[0].output.map(file => [file.fileName, file]));
  const home = files.get('index.html').source;
  const seen = new Set();
  function visit(name) {
    if (seen.has(name)) return;
    const chunk = files.get(name);
    assert.ok(chunk, name);
    seen.add(name);
    for (const dep of chunk.imports) visit(dep);
  }
  for (const [name, file] of files) if (file.type === 'chunk' && home.includes(name)) visit(name);
  assert.ok(seen.size > 0);
  let bytes = 0;
  for (const name of seen) {
    const chunk = files.get(name);
    for (const id of Object.keys(chunk.modules)) {
      assert.doesNotMatch(id.replaceAll(String.fromCharCode(92), '/'), /react-markdown|remark-gfm|content[/]blog|BlogPage[.]jsx|DocsPages[.]jsx/);
    }
    bytes += brotliCompressSync(chunk.code, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } }).length;
  }
  assert.ok(bytes <= 143096, 'Brotli JS exceeds 70% of the 204423 byte baseline: ' + bytes);
  const blogEntry = [...files.values()].find(file => file.type === 'chunk' &&
    Object.keys(file.modules).some(id => id.endsWith('BlogPage.jsx')));
  assert.ok(blogEntry);
  seen.clear();
  visit(blogEntry.fileName);
  for (const name of seen) {
    for (const id of Object.keys(files.get(name).modules)) {
      assert.doesNotMatch(id, /react-markdown|remark-gfm|[.]md[?]raw/);
    }
  }
  assert.doesNotMatch(files.get('app-shell.html').source, /class="hero-copy/);
  assert.match(home, /id="root">.*class="hero-copy/s);
  function checkStaticButtons(html) {
    const buttons = html.match(/<button\b[^>]*>/g) || [];
    assert.ok(buttons.length);
    for (const button of buttons) assert.match(button, /\sdisabled(?:=|\s|>)/);
  }
  checkStaticButtons(home);
  assert.doesNotMatch(home, /modulepreload[^>]*(?:BlogPage|DocsPages|react-markdown)/);
  for (const route of ['api-docs', 'comfyui', 'hypit', 'blog']) {
    const html = files.get(route + '/index.html').source;
    assert.match(html, /id="root"><div.*<h1/s);
    checkStaticButtons(html);
    assert.match(html, route === 'blog' ? /modulepreload[^>]*BlogPage-/ : /modulepreload[^>]*DocsPages-/);
    assert.doesNotMatch(html, /modulepreload[^>]*(?:react-markdown|remark-gfm|claude-5-6)/);
  }
  for (const filename of await readdir(new URL('../content/blog/', import.meta.url))) {
    if (!filename.endsWith('.md')) continue;
    const slug = filename.slice(0, -3);
    const html = files.get('blog/' + slug + '/index.html').source;
    checkStaticButtons(html);
    for (const name of ['BlogPage', 'react-markdown', 'remark-gfm', slug]) {
      assert.ok(html.match(/<link rel="modulepreload"[^>]*>/g)?.some(tag => tag.includes('/' + name + '-')), name);
    }
    if (slug !== 'claude-5-6') assert.doesNotMatch(html, /modulepreload[^>]*claude-5-6/);
    assert.ok(html.includes('rel="canonical" href="https://cheapbuddy.cc/blog/' + slug + '"'));
    assert.match(html, /<article class="blog-article/);
    assert.doesNotMatch(html, /class="hero-copy|cheapbuddy_auth_token/);
  }
  assert.doesNotMatch(files.get('topup/index.html').source, /class="hero-copy/);
});
