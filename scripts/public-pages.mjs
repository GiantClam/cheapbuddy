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
  const html = renderToStaticMarkup(createElement(component, props));
  const root = '<div id="root"></div>';
  if (!template.includes(root)) throw new Error('Missing public page mount point');
  return template.replace(root, () => '<div id="root">' + html + '</div>')
    .replace(/<noscript>.*?<[/]noscript>/s, '');
}

function blogTemplate(shell, post) {
  const url = 'https://cheapbuddy.cc/blog' + (post ? '/' + post.slug : '');
  const escape = value => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
  const title = escape(post ? post.title.zh + ' | CheapBuddy Blog' : 'CheapBuddy Blog｜模型、API 与工作流');
  const description = escape(post ? post.excerpt.zh : '产品笔记、工程实践和可以直接复制的工作流。');
  return shell.replace(/<title>.*?<[/]title>/s, () => '<title>' + title + '</title>')
    .replace(/(<link rel="canonical" href="|<meta property="og:url" content=")[^"]*/g, (_, prefix) => prefix + url)
    .replace(/(<meta (?:name|property)="(?:og:|twitter:)?(title|description)" content=")[^"]*/g, (_, prefix, key) => prefix + (key === 'title' ? title : description))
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
        const { ApiDocsPage, ComfyUIDocsPage, HypitDocsPage } = await server.ssrLoadModule('/src/DocsPages.jsx');
        const { BlogPage, blogPosts, loadBlogPost } = await server.ssrLoadModule('/src/BlogPage.jsx');
        this.emitFile({ type: 'asset', fileName: 'app-shell.html', source: shell });
        home.source = render(shell, HomePage);
        for (const [route, Page] of Object.entries({ 'api-docs': ApiDocsPage, comfyui: ComfyUIDocsPage, hypit: HypitDocsPage })) {
          const entry = bundle[route + '/index.html'];
          entry.source = render(entry.source, Page);
        }
        const seen = new Set();
        for (const post of [null, ...blogPosts]) {
          const slug = post?.slug ?? '';
          if (post && (!/^[a-z0-9-]+$/.test(slug) || seen.has(slug))) throw new Error('Invalid blog slug ' + slug);
          seen.add(slug);
          const fileName = slug ? 'blog/' + slug + '/index.html' : 'blog/index.html';
          const props = await loadBlogPost(slug);
          this.emitFile({ type: 'asset', fileName, source: render(blogTemplate(shell, post), BlogPage, props) });
        }
      } finally {
        await server.close();
      }
    },
  };
}
