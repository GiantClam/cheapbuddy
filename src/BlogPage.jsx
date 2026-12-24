import { useEffect, useState } from 'react';
import { Icon, LanguageToggle, Logo } from './SiteLayout.jsx';
import { formatPublicationDate, getInitialLanguage, setStoredLanguage } from './i18n.js';
import { updateSeoMetadata } from './public-page.js';

const summaries = import.meta.glob('../content/blog/*.md', { query: '?blog-summary', import: 'default', eager: true });
const articles = import.meta.glob('../content/blog/*.md', { query: '?raw', import: 'default' });

function parseBlogPost(source) {
  const [, frontMatter = '', content = source] = source.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/) || [];
  const data = Object.fromEntries(frontMatter.split(/\r?\n/).filter(Boolean).map((line) => {
    const separator = line.indexOf(':');
    return separator < 0 ? [line, ''] : [line.slice(0, separator).trim(), line.slice(separator + 1).trim()];
  }));
  const [zh = '', en = ''] = content.split('<!-- en -->');
  const clean = (value) => value.replace('<!-- zh -->', '').trim();
  return {
    slug: data.slug,
    category: data.category || 'NOTES',
    date: data.date,
    readTime: Number(data.readTime || 1),
    accent: data.accent || 'green',
    title: { zh: data.title, en: data.title_en || data.title },
    excerpt: { zh: data.excerpt, en: data.excerpt_en || data.excerpt },
    markdown: { zh: clean(zh), en: clean(en) },
  };
}

function getBlogHeadings(markdown) {
  return [...markdown.matchAll(/^##\s+(.+)$/gm)].map((match) => match[1].trim());
}

function blogHeadingId(heading) {
  return heading.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');
}

export const blogPosts = Object.entries(summaries)
  .map(([path, source]) => ({ ...parseBlogPost(source), path }))
  .sort((a, b) => String(b.date).localeCompare(String(a.date)));

export async function loadBlogPost(slug) {
  const summary = blogPosts.find(item => item.slug === slug);
  if (!summary) return {};
  const [source, { default: ReactMarkdown }, { default: remarkGfm }] = await Promise.all([
    articles[summary.path](), import('react-markdown'), import('remark-gfm'),
  ]);
  return { post: parseBlogPost(source), ReactMarkdown, remarkGfm };
}

export function BlogPage({ post, ReactMarkdown, remarkGfm }) {
  const [language, setLanguage] = useState(getInitialLanguage);
  const t = (value) => value?.[language] || value?.zh || value?.en || '';
  const isDetail = Boolean(post);
  const markdown = post?.markdown[language] || post?.markdown.en || '';
  const headings = getBlogHeadings(markdown);
  const markdownSections = markdown.split(/^##\s+/gm).filter(Boolean).map((section) => {
    const [heading, ...body] = section.split('\n');
    return { heading: heading.trim(), body: body.join('\n').trim() };
  });

  useEffect(() => {
    setStoredLanguage(language);
    updateSeoMetadata({
      title: isDetail ? `${t(post.title)} | CheapBuddy Blog` : language === 'en' ? 'CheapBuddy Blog | Notes on models, APIs, and workflows' : 'CheapBuddy Blog｜模型、API 与工作流笔记',
      description: isDetail ? t(post.excerpt) : language === 'en' ? 'Product notes and practical guides for building with CheapBuddy models, media APIs, ComfyUI, and Hypit.' : 'CheapBuddy 的产品笔记与实战指南，覆盖模型、媒体 API、ComfyUI 和 Hypit 工作流。',
      path: isDetail ? `/blog/${post.slug}` : '/blog',
      type: 'article',
    });
  }, [language, isDetail, post]);

  const formatDate = (date) => formatPublicationDate(date, language);

  return <div className="blog-shell">
    <header className="site-header api-docs-header blog-header">
      <div className="site-header-inner section-wrap">
        <Logo t={(key) => key === 'homeAria' ? 'CheapBuddy home' : key} homeHref="/" />
        <div className="blog-top-actions"><a className="api-home-link" href="/">{language === 'zh' ? '返回首页' : 'Back home'} <Icon name="arrow" size={15} /></a><a className="api-home-link blog-current-link" href="/blog">Blog</a><LanguageToggle language={language} onChange={setLanguage} /></div>
      </div>
    </header>
    <main>
      {!isDetail ? <>
        <section className="blog-hero section-wrap"><div><span className="section-index">CHEAPBUDDY / JOURNAL</span><h1>{language === 'zh' ? <>把模型接入工作，<br /><em>把复杂留在幕后。</em></> : <>Make models useful.<br /><em>Keep complexity backstage.</em></>}</h1><p>{language === 'zh' ? '产品笔记、工程实践和可以直接复制的工作流。' : 'Product notes, engineering decisions, and workflows you can use immediately.'}</p></div><div className="blog-hero-signal"><span className="live-line" /><span>CURRENTLY WRITING</span><strong>{String(blogPosts.length).padStart(2, '0')}</strong><small>{language === 'zh' ? '篇公开文章' : 'published notes'}</small></div></section>
        <section className="blog-index section-wrap">{blogPosts.length ? <><div className="blog-featured-label"><span>{language === 'zh' ? '精选文章' : 'Featured note'}</span><span>01 / {String(blogPosts.length).padStart(2, '0')}</span></div><a className="blog-featured-card" href={`/blog/${blogPosts[0].slug}`}><div className={`blog-card-art art-${blogPosts[0].accent}`}><span>CB</span><i>01</i><b>ONE<br />BALANCE</b></div><div className="blog-featured-copy"><div className="blog-meta"><span>{blogPosts[0].category}</span><time>{formatDate(blogPosts[0].date)} · {blogPosts[0].readTime} min</time></div><h2>{t(blogPosts[0].title)}</h2><p>{t(blogPosts[0].excerpt)}</p><span className="blog-read-link">{language === 'zh' ? '阅读文章' : 'Read note'} <Icon name="arrow" size={15} /></span></div></a></> : <p className="blog-empty">{language === 'zh' ? '文章正在准备中。' : 'New notes are on the way.'}</p>}<div className="blog-list-heading"><h2>{language === 'zh' ? '全部文章' : 'All notes'}</h2><span>{language === 'zh' ? '从产品到生态' : 'Product to ecosystem'}</span></div><div className="blog-list">{blogPosts.slice(1).map((item, index) => <a className="blog-list-card" href={`/blog/${item.slug}`} key={item.slug}><div className={`blog-card-art art-${item.accent}`}><span>{String(index + 2).padStart(2, '0')}</span><i>↗</i></div><div><div className="blog-meta"><span>{item.category}</span><time>{formatDate(item.date)} · {item.readTime} min</time></div><h3>{t(item.title)}</h3><p>{t(item.excerpt)}</p><span className="blog-read-link">{language === 'zh' ? '查看内页' : 'Open note'} <Icon name="arrow" size={14} /></span></div></a>)}</div></section>
      </> : post ? <article className="blog-article section-wrap"><a className="blog-back-link" href="/blog"><Icon name="arrow" size={15} /> {language === 'zh' ? '返回 Blog' : 'Back to Blog'}</a><div className="blog-article-head"><div className="blog-meta"><span>{post.category}</span><time>{formatDate(post.date)} · {post.readTime} min read</time></div><h1>{t(post.title)}</h1><p>{t(post.excerpt)}</p></div><div className="blog-article-layout"><aside className="blog-article-aside"><span>{language === 'zh' ? '文章目录' : 'On this page'}</span>{headings.map((heading, index) => <a href={`#${blogHeadingId(heading)}`} key={heading}>{String(index + 1).padStart(2, '0')} {heading}</a>)}</aside><div className="blog-article-content">{markdownSections.map((section, index) => <section id={blogHeadingId(section.heading)} className="blog-content-section" key={section.heading}><div className="blog-content-number">{String(index + 1).padStart(2, '0')}</div><div><h2>{section.heading}</h2><ReactMarkdown remarkPlugins={[remarkGfm]}>{section.body}</ReactMarkdown></div></section>)}<div className="blog-article-footer"><span>{language === 'zh' ? '继续阅读' : 'Keep reading'}</span>{blogPosts.filter((item) => item.slug !== post.slug).slice(0, 2).map((item) => <a href={`/blog/${item.slug}`} key={item.slug}>{t(item.title)} <Icon name="arrow" size={14} /></a>)}</div></div></div></article> : <article className="blog-article section-wrap"><a className="blog-back-link" href="/blog"><Icon name="arrow" size={15} /> {language === 'zh' ? '返回 Blog' : 'Back to Blog'}</a><h1>{language === 'zh' ? '文章不存在' : 'Article not found'}</h1></article>}
    </main>
    <footer className="footer api-docs-footer section-wrap"><Logo t={(key) => key === 'homeAria' ? 'CheapBuddy home' : key} homeHref="/" /><div className="footer-note">{language === 'zh' ? '更多模型，就在你的工作流里。' : 'More models, right inside your workflow.'}<br /><span>cheapbuddy.cc · Powered by CheapBuddy</span></div><div className="footer-links"><a href="/">{language === 'zh' ? '首页' : 'Home'}</a><a href="/api-docs">{language === 'zh' ? '媒体 API' : 'Media API'}</a><a href="/comfyui">ComfyUI</a><a href="/hypit">Hypit</a></div><span className="footer-copy">© 2026 CheapBuddy</span></footer>
  </div>;
}
