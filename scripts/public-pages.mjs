import { createServer } from 'vite';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

// Use the same metadata for the blog list during development and prerendering.
export function blogSummaries() {
  const directory = fileURLToPath(new URL('../content/blog', import.meta.url));
  return {
    name: 'blog-summaries',
    async load(id) {
      const [file, query] = id.split('?');
      if (query !== 'blog-summary' || !file.endsWith('.md') || dirname(resolve(file)) !== directory) return;
      const source = await readFile(file, 'utf8');
      const end = source.indexOf('\n---');
      if (!source.startsWith('---') || end < 0) throw new Error('Missing blog metadata in ' + file);
      return 'export default ' + JSON.stringify(source.slice(0, end + 4) + '\n');
    },
  };
}

function render(template, component, props) {
  // React replaces this static tree at mount. Until then links work, but
  // buttons cannot handle clicks, especially while an article is downloading.
  const html = renderToStaticMarkup(createElement(component, props))
    .replace(/<button\b(?![^>]*\sdisabled=)/g, '<button disabled=""');
  const root = '<div id="root"></div>';
  if (!template.includes(root)) throw new Error('Missing public page mount point');
  return template.replace(root, () => '<div id="root">' + html + '</div>')
    .replace(/<noscript>.*?<[/]noscript>/s, '');
}

// Start the current route's imports while the main module is still in flight.
function preloadRoute(template, bundle, route, slug) {
  const hints = new Set();
  function visit(chunk) {
    if (!chunk || hints.has(chunk.fileName) || template.includes('/' + chunk.fileName + '"')) return;
    hints.add(chunk.fileName);
    for (const name of chunk.imports) visit(bundle[name]);
  }
  for (const chunk of Object.values(bundle)) {
    if (chunk.type !== 'chunk' || !chunk.facadeModuleId) continue;
    const id = chunk.facadeModuleId.replaceAll('\\', '/');
    if (id.endsWith('/src/' + route + '.jsx') || (slug && (
      id.endsWith('/content/blog/' + slug + '.md?raw') ||
      /\/node_modules\/(?:react-markdown|remark-gfm)\//.test(id)
    ))) visit(chunk);
  }
  const tags = [...hints].map(name => '<link rel="modulepreload" crossorigin href="/' + name + '">');
  return template.replace('</head>', () => tags.join('\n') + '</head>');
}

function pageTemplate(shell, metadata) {
  const url = 'https://cheapbuddy.cc' + metadata.path;
  const escape = value => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
  const title = escape(metadata.title);
  const description = escape(metadata.description);
  return shell.replace(/<title>.*?<[/]title>/s, () => '<title>' + title + '</title>')
    .replace(/(<link rel="canonical" href="|<meta property="og:url" content=")[^"]*/g, (_, prefix) => prefix + url)
    .replace(/(<meta (?:name|property)="(?:og:|twitter:)?(title|description)" content=")[^"]*/g, (_, prefix, key) => prefix + (key === 'title' ? title : description));
}

function blogTemplate(shell, post) {
  return pageTemplate(shell, {
    path: '/blog' + (post ? '/' + post.slug : ''),
    title: post ? post.title.zh + ' | CheapBuddy Blog' : 'CheapBuddy Blog｜模型、API 与工作流',
    description: post ? post.excerpt.zh : '产品笔记、工程实践和可以直接复制的工作流。',
  })
    .replace('property="og:type" content="website"', 'property="og:type" content="article"');
}

export function publicPages() {
  return {
    name: 'public-first-paint',
    apply: 'build',
    enforce: 'post',
    async generateBundle(_, bundle) {
      const home = bundle['index.html'];
      if (!home) return;
      const shell = home.source;
      const server = await createServer({
        configFile: false, mode: 'production', appType: 'custom', plugins: [blogSummaries()],
        server: { middlewareMode: true, hmr: false, ws: false, watch: null },
        optimizeDeps: { noDiscovery: true, include: [] },
      });
      try {
        const { HomePage } = await server.ssrLoadModule('/src/main.jsx');
        const { pricingMetadata } = await server.ssrLoadModule('/src/PricingPage.jsx');
        const { ApiDocsPage, ComfyUIDocsPage, HypitDocsPage } = await server.ssrLoadModule('/src/DocsPages.jsx');
        const { BlogPage, blogPosts, loadBlogPost } = await server.ssrLoadModule('/src/BlogPage.jsx');
        this.emitFile({ type: 'asset', fileName: 'app-shell.html', source: shell });
        home.source = render(shell, HomePage);
        for (const pricingLanguage of ['zh', 'en']) {
          const metadata = pricingMetadata(pricingLanguage);
          const localized = pricingLanguage === 'en' ? shell
            .replace('<html lang="zh-CN">', '<html lang="en">')
            .replace('property="og:locale" content="zh_CN"', 'property="og:locale" content="en_US"') : shell;
          this.emitFile({
            type: 'asset', fileName: metadata.path.slice(1) + '/index.html',
            source: render(pageTemplate(localized, metadata), HomePage, { pricingLanguage }),
          });
        }
        for (const [route, Page] of Object.entries({ 'api-docs': ApiDocsPage, comfyui: ComfyUIDocsPage, hypit: HypitDocsPage })) {
          const entry = bundle[route + '/index.html'];
          entry.source = render(preloadRoute(entry.source, bundle, 'DocsPages'), Page);
        }
        const seen = new Set();
        for (const post of [null, ...blogPosts]) {
          const slug = post?.slug ?? '';
          if (post && (!/^[a-z0-9-]+$/.test(slug) || seen.has(slug))) throw new Error('Invalid blog slug ' + slug);
          seen.add(slug);
          const fileName = slug ? 'blog/' + slug + '/index.html' : 'blog/index.html';
          const props = await loadBlogPost(slug);
          const template = preloadRoute(blogTemplate(shell, post), bundle, 'BlogPage', slug);
          this.emitFile({ type: 'asset', fileName, source: render(template, BlogPage, props) });
        }
      } finally {
        await server.close();
      }
    },
  };
}
