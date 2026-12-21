import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { subscriptionPayments } from '../../src/api.js';
import { customerDashboard, topupEnabled } from '../../src/main-customer.js';
import { Dialog, Icon, ContactImage } from '../ui.jsx';
import { canBuy, oneParam, orderQuery, pageURL, quotesFor } from './catalog.js';
import { InboxProvider, useUnread } from './inbox.jsx';
import '../selection.css';
import './live.css';

export const root = document.getElementById('root');
// Old Pro bookmarks open the same storefront, without another page load or login check.
const legacyPro = root.dataset.view === 'pro';
export const view = legacyPro ? 'intro' : root.dataset.view;
const input = new URLSearchParams(location.search);
const requested = oneParam(input, 'lang');
function initialLanguage() {
  if (requested === 'en' || requested === 'zh') return requested;
  try { return localStorage.getItem('cheapbuddy_language') === 'en' ? 'en' : 'zh'; }
  catch { return 'zh'; }
}
export const lang = initialLanguage();
export const params = view === 'orders' ? orderQuery(input, lang) : input;
if (view === 'orders') history.replaceState(null, '', location.pathname + '?' + params);
export const en = lang === 'en';
export const t = (zh, english) => en ? english : zh;
export const url = (page, query) => pageURL(lang, page, query);
export const demo = '/topup/demo/';
if (legacyPro) {
  const anchor = location.hash.slice(1);
  const tier = oneParam(input, 'plan');
  const plan = canBuy(anchor) ? anchor : canBuy(tier) ? tier : 'pro100';
  const section = ['compare', 'steps', 'faq', 'options', 'plans'].includes(anchor) ? anchor : plan;
  history.replaceState(null, '', url('', section === plan ? {} : { plan }) + '#' + section);
}
document.documentElement.lang = t('zh-CN', 'en');
document.title = ({
  intro: t('ChatGPT 订阅代充', 'ChatGPT subscriptions'),
  checkout: t('订阅结账', 'Subscription checkout'),
  orders: t('代充订单', 'My subscription orders'),
})[view] + ' | CheapBuddy';

export function useQuotes(enabled = true) {
  const [result, setResult] = useState({ quotes: {}, status: 'loading' });
  const [version, setVersion] = useState(0);
  const reload = useCallback(() => setVersion(v => v + 1), []);
  useEffect(() => {
    if (!topupEnabled || !enabled) return;
    let disposed = false;
    setResult({ quotes: {}, status: 'loading' });
    subscriptionPayments.quotes().then(response => {
      if (disposed) return;
      const quotes = quotesFor(response, lang);
      setResult({ quotes, status: Object.keys(quotes).length ? 'ready' : 'empty' });
    }).catch(() => {
      if (!disposed) setResult({ quotes: {}, status: 'offline' });
    });
    return () => { disposed = true; };
  }, [enabled, version]);
  return topupEnabled ? { ...result, reload } : { quotes: {}, status: 'empty' };
}

export function Support({ label = t('咨询客服', 'Contact us'), title = t('联系 CheapBuddy 客服', 'CheapBuddy support'), onOpen, orderNo }) {
  const ref = useRef(null);
  return <>
    <button className="btn contact-button" type="button" aria-haspopup="dialog" onClick={() => {
      onOpen?.();
      ref.current.showModal();
    }}>{label} <Icon name="chat" size={17} /></button>
    <Dialog dialogRef={ref} title={title} closeLabel={t('关闭', 'Close')} className="contact-dialog">
      <ContactImage en={en} />
      {orderNo && <p className="ref">{t('请提供订单号', 'Share this order number')} <b>{orderNo}</b></p>}
      <p className="note">{orderNo
        ? t('请勿向客服发送登录会话（Session）、密码、令牌或验证码。', 'Never send support your login session, password, tokens or verification codes.')
        : t('请勿发送密码、验证码或登录信息。', 'Never send passwords, verification codes or sign-in details.')}</p>
    </Dialog>
  </>;
}

function MyOrders() {
  const unread = useUnread();
  return <a className="orders-nav" href={url('orders')} aria-current={view === 'orders' ? 'page' : undefined}>
    <Icon name="bill" size={15} />{t('代充订单', 'My orders')}
    {unread > 0 && <span className="inbox-badge" aria-label={t(unread + ' 条未读消息', unread + ' unread updates')}>{unread > 99 ? '99+' : unread}</span>}
  </a>;
}

export function Page({ children, selectedPlan }) {
  const isStore = view === 'intro';
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    if (!isStore) return;
    const sync = () => setHash(location.hash);
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, [isStore]);
  const section = ['#compare', '#steps', '#faq'].includes(hash) ? hash : '#plans';
  const otherLang = new URLSearchParams({ lang: en ? 'zh' : 'en' });
  for (const k of ['plan', 'id', 'attempt', 'page']) {
    const v = oneParam(params, k);
    if (v && /^[a-z0-9]{1,32}$/.test(v)) otherLang.set(k, v);
  }
  if (selectedPlan) otherLang.set('plan', selectedPlan);
  const anchor = selectedPlan && canBuy(hash.slice(1)) ? '#' + selectedPlan : hash;
  const Container = topupEnabled ? InboxProvider : Fragment;
  return <Container>
    <header className="topbar live-head">
      <div className="wrap head-inner">
        <a href="/" className="brand" aria-label={t('CheapBuddy 首页', 'CheapBuddy home')}>
          <span className="brand-mark"><i /><i /><i /></span>
          <span>cheap<b>buddy</b><small>.cc</small></span>
        </a>
        <nav aria-label={t('订阅代充', 'Subscriptions')}>
          <a href={isStore ? '#plans' : url() + '#plans'} aria-current={isStore && section === '#plans' ? 'page' : undefined}>{t('全部套餐', 'Plans')}</a>
          <a href={isStore ? '#compare' : url() + '#compare'} aria-current={isStore && section === '#compare' ? 'page' : undefined}>{t('权益对比', 'Compare')}</a>
          {isStore && <a href="#steps" aria-current={section === '#steps' ? 'page' : undefined}>{t('办理流程', 'How it works')}</a>}
          {isStore && <a href="#faq" aria-current={section === '#faq' ? 'page' : undefined}>{t('常见问题', 'FAQ')}</a>}
          {topupEnabled && <MyOrders />}
        </nav>
        <div className="head-actions">
          {customerDashboard && <a className="back-console" href={customerDashboard} referrerPolicy="no-referrer" aria-label={t('返回控制台', 'Back to console')}>
            <Icon name="back" size={16} /><span className="wide-label">{t('返回控制台', 'Back to console')}</span><span className="compact-label">{t('控制台', 'Console')}</span>
          </a>}
          <a className="locale" href={'?' + otherLang + anchor} lang={en ? 'zh-CN' : 'en'}>{t('EN', '中文')}</a>
          <a className="home-link" href={demo} aria-label={t('模拟体验', 'Demo · 中文')}>
            <span className="wide-label">{t('模拟体验', 'Demo · 中文')}</span><span className="compact-label">{t('演示', 'Demo')}</span><Icon name="external" size={15} />
          </a>
        </div>
      </div>
    </header>
    {children}
    <footer className="wrap">
      <p>{t('CheapBuddy 是独立第三方平台，与 OpenAI 无隶属关系。订阅代充与 API 余额分开管理。', 'CheapBuddy is an independent provider unaffiliated with OpenAI. Subscription orders are separate from your API balance.')}</p>
      <a href="/">{t('返回 CheapBuddy 首页', 'Back to CheapBuddy')}</a>
    </footer>
  </Container>;
}
