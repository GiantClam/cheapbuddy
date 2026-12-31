import { useEffect, useState } from 'react';
import { listAnnouncements } from './api.js';
import { languages, translate } from './i18n.js';
import { localizedAnnouncementContent, localizedAnnouncementTitle } from './announcements.js';
import './site-layout.css';

export function Icon({ name, size = 18 }) {
  const paths = {
    signal: <path d="M5 19v-4m7 4V9m7 10V4" strokeWidth="3.5" />,
    arrow: <><path d="M5 12h14" /><path d="m13 6 6 6-6 6" /></>,
    mail: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3 7 9 6 9-6" /></>,
    chevron: <path d="m6 9 6 6 6-6" />,
    check: <path d="m5 12 4 4L19 6" />,
    refresh: <><path d="M3 11a9 9 0 0 1 15.4-5.4L21 8m0-5v5h-5" /><path d="M21 13a9 9 0 0 1-15.4 5.4L3 16m0 5v-5h5" /></>,
    copy: <><rect x="9" y="9" width="10" height="10" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></>,
    eye: <><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" /></>,
    eyeOff: <><path d="m3 3 18 18" /><path d="M10.6 10.6a2 2 0 0 0 2.8 2.8" /><path d="M9.9 5.2A10.8 10.8 0 0 1 12 5c6.4 0 10 7 10 7a16 16 0 0 1-3.1 3.9" /><path d="M6.6 6.6C3.7 8.2 2 12 2 12s3.6 7 10 7c1 0 1.9-.2 2.7-.5" /></>,
    download: <><path d="M12 3v12" /><path d="m7 10 5 5 5-5" /><path d="M5 21h14" /></>,
    bolt: <path d="m13 2-9 12h7l-1 8 9-12h-7z" />,
    sparkle: <><path d="M10 4Q11 12 19 13Q11 14 10 22Q9 14 1 13Q9 12 10 4Z" /><path d="M19 1v6M16 4h6" /></>,
    tag: <><path d="M3 3h9l10 10-9 9L3 12Z" /><circle cx="8" cy="8" r="1.3" /></>,
    shield: <><path d="M12 3 20 6v5c0 5-3.4 8.7-8 10-4.6-1.3-8-5-8-10V6z" /><path d="m8.5 12 2.2 2.2 4.8-4.8" /></>,
    globe: <><circle cx="12" cy="12" r="9" /><path d="M3 12h18" /><path d="M12 3c2.2 2.4 3.3 5.4 3.3 9s-1.1 6.6-3.3 9c-2.2-2.4-3.3-5.4-3.3-9S9.8 5.4 12 3Z" /></>,
    menu: <><path d="M4 7h16" /><path d="M4 12h16" /><path d="M4 17h16" /></>,
    bell: <><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" /><path d="M10 21h4" /></>,
  };
  return <svg className="icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}

export function Logo({ t = (key) => translate('zh', key), homeHref = '#top' }) {
  return <a className="logo" href={homeHref} aria-label={t('homeAria')}><span className="logo-mark"><span /><span /><span /></span><span>cheap<span className="logo-accent">buddy</span><small>.cc</small></span></a>;
}

export function ModelMark({ model }) {
  return <span className={`model-mark mark-${model.accent}`}>{model.mark}</span>;
}

export function pricingPath(language) {
  return language === 'en' ? '/en/pricing' : '/pricing';
}

export function pricingLanguageFromPath(path) {
  const normalized = path.replace(/\/(?:index\.html)?$/, '');
  return ['zh', 'en'].find(language => pricingPath(language) === normalized);
}

export function LanguageToggle({ language, onChange }) {
  return <div className="language-switch" aria-label={translate(language, 'languageLabel')}>
    <Icon name="globe" size={14} />
    {Object.entries(languages).map(([code, label]) => <button key={code} className={language === code ? 'active' : ''} type="button" onClick={() => onChange(code)} aria-label={label} aria-pressed={language === code}>{code === 'zh' ? '中文' : 'EN'}</button>)}
  </div>;
}

function announcementId(item, index) {
  return String(item?.id ?? item?.announcement_id ?? item?.created_at ?? index);
}

function formatAnnouncementDate(value, language) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat(language === 'zh' ? 'zh-CN' : 'en-US', {
    timeZone: 'Asia/Shanghai',
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}

function AnnouncementsPanel({ announcements, loading, error, language, onClose, onRefresh, t }) {
  return <div className="modal-backdrop" role="presentation" onClick={onClose}>
    <div className="announcements-modal" role="dialog" aria-modal="true" aria-labelledby="announcements-title" onClick={(event) => event.stopPropagation()}>
      <div className="modal-header"><div><span className="modal-kicker">CHEAPBUDDY UPDATES</span><h2 id="announcements-title">{t('announcements')}</h2></div><button className="modal-close" onClick={onClose} aria-label={t('close')}>×</button></div>
      <div className="announcements-toolbar"><p>{t('announcementsIntro')}</p><button className="text-button" onClick={onRefresh} disabled={loading}>{loading ? t('syncing') : t('refreshData')}</button></div>
      {error && <p className="account-error">{error}</p>}
      {loading ? <div className="account-loading"><span /><span /><span /></div> : announcements.length ? <div className="announcement-list">{announcements.map((item, index) => <article className="announcement-item" key={announcementId(item, index)}><div className="announcement-item-head"><h3>{localizedAnnouncementTitle(item, language) || t('announcementUntitled')}</h3><time>{formatAnnouncementDate(item.created_at || item.published_at || item.start_time, language)}</time></div><p>{localizedAnnouncementContent(item, language)}</p></article>)}</div> : <div className="account-empty">{t('noAnnouncements')}</div>}
    </div>
  </div>;
}

// Only an explicit click in this tab should open the generator on arrival.
// A normal link to #generator just scrolls to the section.
const generatorIntent = 'cheapbuddy_open_generator';
export function visitGenerator() {
  try { sessionStorage.setItem(generatorIntent, '1'); }
  catch { /* With storage disabled, the section link still works. */ }
  location.assign('/#generator');
}

export function SiteHeader({ language, onLanguageChange, home = false, pricing = false, referralCode, showCreation = false, signedIn, openAccount, openGenerator = visitGenerator }) {
  const t = key => translate(language, key);
  const prefix = home ? '' : '/';
  const pricingHref = pricingPath(language) + (referralCode ? '?aff=' + encodeURIComponent(referralCode) : '');
  const [mobileOpen, setMobileOpen] = useState(false);
  const [showAnnouncements, setShowAnnouncements] = useState(false);
  const [announcements, setAnnouncements] = useState([]);
  const [announcementLoading, setAnnouncementLoading] = useState(false);
  const [announcementError, setAnnouncementError] = useState('');
  const [readAnnouncementIds, setReadAnnouncementIds] = useState(() => {
    try {
      const read = JSON.parse(window.localStorage.getItem('cheapbuddy_read_announcements') || '[]');
      return Array.isArray(read) ? read : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    if (!home || location.hash !== '#generator') return;
    try {
      if (!sessionStorage.getItem(generatorIntent)) return;
      sessionStorage.removeItem(generatorIntent);
    } catch { return; }
    openGenerator();
  }, []);

  const loadAnnouncements = async () => {
    if (!signedIn) return [];
    setAnnouncementLoading(true);
    setAnnouncementError('');
    try {
      const result = await listAnnouncements();
      const next = Array.isArray(result) ? result : [];
      setAnnouncements(next);
      return next;
    } catch (error) {
      setAnnouncementError(error.message || t('announcementsLoadFailed'));
      return [];
    } finally {
      setAnnouncementLoading(false);
    }
  };

  const openAnnouncements = async () => {
    if (!signedIn) return openAccount();
    setShowAnnouncements(true);
    const items = await loadAnnouncements();
    if (items.length) {
      const read = Array.from(new Set([...readAnnouncementIds, ...items.map(announcementId)]));
      setReadAnnouncementIds(read);
      try { window.localStorage.setItem('cheapbuddy_read_announcements', JSON.stringify(read)); }
      catch { /* Keep the read state in memory if storage is unavailable. */ }
    }
  };

  useEffect(() => {
    if (signedIn) loadAnnouncements();
    else {
      setAnnouncements([]);
      setShowAnnouncements(false);
    }
  }, [signedIn]);

  const closeNav = () => setMobileOpen(false);

  const unreadAnnouncementCount = announcements.filter((item, index) => !readAnnouncementIds.includes(announcementId(item, index))).length;

  return <>
    <header className="topbar">
      <div className="nav-wrap">
        <Logo t={t} homeHref={home ? '#top' : '/'} />
        <nav className={mobileOpen ? 'nav-links is-open' : 'nav-links'}>
          {showCreation ? <details className="nav-menu ai-menu"
            onBlur={event => {
              if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
            }}
            onKeyDown={event => {
              if (event.key !== 'Escape') return;
              event.currentTarget.open = false;
              event.currentTarget.querySelector('summary').focus();
            }}>
            <summary className="nav-menu-trigger">{t('navAi')} <Icon name="chevron" size={14} /></summary>
            <div className="nav-menu-panel">
              <a href={'/chat/?lang=' + language} onClick={closeNav}>
                <span>{t('navChat')}</span><small>{t('navChatHint')}</small>
              </a>
              <a href={'/create/?lang=' + language} onClick={closeNav}>
                <span>{t('navStudio')}</span><small>{t('navStudioHint')}</small>
              </a>
            </div>
          </details> : <a href={'/chat/?lang=' + language} onClick={closeNav}>{t('navChat')}</a>}
          <a href={prefix + '#models'} onClick={closeNav}>{t('navModels')}</a>
          <a href={prefix + '#how'} onClick={closeNav}>{t('navHow')}</a>
          <a href={pricingHref} aria-current={pricing ? 'page' : undefined} onClick={closeNav}>{t('navPricing')}</a>
          {!home && <a href={'/topup/?lang=' + language} aria-current={pricing ? undefined : 'page'} onClick={closeNav}>{language === 'en' ? 'Subscriptions' : '订阅代充'}</a>}
          <a href={prefix + '#guide'} onClick={closeNav}>{t('navGuide')}</a>
          <a href="/blog" onClick={closeNav}>Blog</a>
          <div className="nav-menu">
            <button className="nav-menu-trigger" type="button" aria-haspopup="true">{t('navMediaDocs')} <Icon name="chevron" size={14} /></button>
            <div className="nav-menu-panel" role="menu">
              <a href="/api-docs" onClick={closeNav} role="menuitem"><span>{t('navMediaApi')}</span><small>{t('navMediaApiHint')}</small></a>
              <a href="/comfyui" onClick={closeNav} role="menuitem"><span>{t('navComfyUI')}</span><small>{t('navComfyUIHint')}</small></a>
              <a href="/hypit" onClick={closeNav} role="menuitem"><span>{t('navHypit')}</span><small>{t('navHypitHint')}</small></a>
            </div>
          </div>
          <button className="mobile-announcement-link" onClick={() => { closeNav(); openAnnouncements(); }}><Icon name="bell" size={16} />{t('announcements')}{unreadAnnouncementCount > 0 && <span className="announcement-count">{unreadAnnouncementCount > 9 ? '9+' : unreadAnnouncementCount}</span>}</button>
          <button className="mobile-account-link" onClick={() => { closeNav(); openAccount(); }}>{signedIn ? t('accountOverview') : t('authAction')}</button>
        </nav>
        <div className="nav-actions">
          <LanguageToggle language={language} onChange={onLanguageChange} />
          <button className="announcement-trigger" type="button" onClick={openAnnouncements} aria-label={t('announcements')} title={t('announcements')}><Icon name="bell" size={17} />{unreadAnnouncementCount > 0 && <span className="announcement-count">{unreadAnnouncementCount > 9 ? '9+' : unreadAnnouncementCount}</span>}</button>
          <button className="text-button" onClick={openAccount}>{signedIn ? t('account') : t('authAction')}</button>
          <button className="button button-small button-blue" onClick={openGenerator}>{t('generateConfig')} <Icon name="arrow" size={15} /></button>
        </div>
        <button className="menu-button" aria-expanded={mobileOpen} onClick={() => setMobileOpen((open) => !open)} aria-label={t('openMenu')}><Icon name="menu" /></button>
      </div>
    </header>
    {showAnnouncements && <AnnouncementsPanel announcements={announcements} loading={announcementLoading} error={announcementError} language={language} onClose={() => setShowAnnouncements(false)} onRefresh={loadAnnouncements} t={t} />}
  </>;
}

function FooterContact({ t }) {
  const groupQr = '/wechat-group-qr.png';
  return <div className="footer-contact">
    <div>
      <h2>{t('contact')}</h2>
      <a className="footer-x-link" href="https://x.com/dennis_huangbei" target="_blank" rel="noopener noreferrer">
        <span>{t('viewXProfile')} <Icon name="arrow" size={16} /></span>
        <span>@dennis_huangbei</span>
      </a>
    </div>
    <a className="footer-wechat" href={groupQr} target="_blank" rel="noopener noreferrer">
      <img className="footer-qr" src={groupQr} width="420" height="420" loading="lazy" decoding="async" alt={t('wechatQr')} />
      <span>{t('joinWechatGroup')}</span>
    </a>
  </div>;
}

export function SiteFooter({ language, home = false }) {
  const t = key => translate(language, key);
  const prefix = home ? '' : '/';
  const [showStatus, setShowStatus] = useState(false);
  useEffect(() => {
    if (!showStatus) return;
    const timer = window.setTimeout(() => setShowStatus(false), 2600);
    return () => window.clearTimeout(timer);
  }, [showStatus]);
  return <>
    <footer className="footer home-footer section-wrap">
      <div className="footer-brand">
        <Logo t={t} homeHref={home ? '#top' : '/'} />
        <p>{t('footerNote')}</p>
      </div>
      <div className="footer-links">
        <nav aria-labelledby="footer-start">
          <h2 id="footer-start">{t('footerStart')}</h2>
          <a href={prefix + '#models'}>{t('footerModels')}</a>
          <a href={prefix + '#guide'}>{t('footerGuide')}</a>
          <a href="/blog">Blog</a>
        </nav>
        <nav aria-labelledby="footer-developers">
          <h2 id="footer-developers">{t('footerDevelopers')}</h2>
          <a href="/api-docs">{t('footerMediaDocs')}</a>
          <a href="/comfyui">{t('navComfyUI')}</a>
          <a href="/hypit">{t('navHypit')}</a>
        </nav>
      </div>
      <FooterContact t={t} />
      <div className="footer-meta">
        <span className="footer-copy">© 2026 CheapBuddy</span>
        <span>{t('poweredBy')}</span>
        <button type="button" onClick={() => setShowStatus(true)}>
          <Icon name="signal" size={16} />{t('serviceStatus')}
        </button>
      </div>
    </footer>
    {showStatus && <div className="toast" role="status"><span className="toast-icon">✓</span>{t('serviceStatus')}</div>}
  </>;
}
