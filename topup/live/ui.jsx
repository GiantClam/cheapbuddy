import { createContext, Fragment, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { SiteHeader, SiteFooter } from '../../src/SiteLayout.jsx';
import { getAuthToken, getProfile, subscriptionPayments } from '../../src/api.js';
import { customerDashboard, topupEnabled } from '../../src/main-customer.js';
import { Dialog, Icon, ContactImage } from '../ui.jsx';
import { canBuy, oneParam, orderQuery, pageURL, quotesFor, validId } from './catalog.js';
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
  orders: t('订阅订单', 'My subscription orders'),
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
    <Icon name="bill" size={15} />{t('订阅订单', 'My orders')}
    {unread > 0 && <span className="inbox-badge" aria-label={t(unread + ' 条未读消息', unread + ' unread updates')}>{unread > 99 ? '99+' : unread}</span>}
  </a>;
}

function changeLanguage(language, selectedPlan) {
  if (language === lang) return;
  const otherLang = new URLSearchParams({ lang: language });
  for (const k of ['plan', 'id', 'attempt', 'page']) {
    const v = oneParam(params, k);
    if (v && /^[a-z0-9]{1,32}$/.test(v)) otherLang.set(k, v);
  }
  if (selectedPlan) otherLang.set('plan', selectedPlan);
  const hash = location.hash;
  const anchor = selectedPlan && canBuy(hash.slice(1)) ? '#' + selectedPlan : hash;
  location.assign('?' + otherLang + anchor);
}

export function SubscriptionLinks() {
  const store = view === 'intro';
  return <nav className="subscription-links" aria-label={t('订阅代充', 'Subscriptions')}>
    {store ? <>
      <a href="#steps">{t('办理流程', 'How it works')}</a>
      <a href="#faq">{t('常见问题', 'FAQ')}</a>
    </> : <>
      <a href={url() + '#plans'}>{t('全部套餐', 'Plans')}</a>
      <a href={url() + '#compare'}>{t('权益对比', 'Compare')}</a>
    </>}
    {topupEnabled && <MyOrders />}
    {customerDashboard && <a className="back-console" href={customerDashboard} referrerPolicy="no-referrer" aria-label={t('返回控制台', 'Back to console')}>
      <Icon name="back" size={16} />{t('返回控制台', 'Back to console')}
    </a>}
  </nav>;
}

const Identity = createContext(null);
export const useIdentity = () => useContext(Identity);

function useProfile() {
  const [state, set] = useState({ status: 'loading' });
  useEffect(() => {
    let alive = true;
    let token;
    try { token = getAuthToken(); }
    catch { set({ status: 'guest' }); return; }
    function refreshIdentity(event) {
      if (event.persisted || token !== getAuthToken()) location.reload();
    }
    window.addEventListener('storage', refreshIdentity);
    window.addEventListener('pageshow', refreshIdentity);
    if (!token) set({ status: 'guest' });
    else getProfile().then(user => {
      if (!validId(user?.id)) throw new Error();
      if (alive && token === getAuthToken()) set({ status: 'signed', id: user.id, isCurrent: () => alive && token === getAuthToken() });
    }).catch(error => {
      if (alive) set({ status: error.status === 401 ? 'guest' : 'offline' });
    });
    return () => {
      alive = false;
      window.removeEventListener('storage', refreshIdentity);
      window.removeEventListener('pageshow', refreshIdentity);
    };
  }, []);
  return state;
}

export function Page({ children, selectedPlan }) {
  const user = useProfile();
  const Container = topupEnabled ? InboxProvider : Fragment;
  function openAccount() {
    const login = document.querySelector('main .login-btn');
    location.assign(login?.href || '/#account');
  }
  return <Identity.Provider value={user}>
    <SiteHeader language={lang} onLanguageChange={language => changeLanguage(language, selectedPlan)}
      signedIn={user.status === 'signed'} openAccount={openAccount} />
    <Container>{children}</Container>
    <p className="subscription-note section-wrap">{t('CheapBuddy 是独立第三方平台，与 OpenAI 无隶属关系。订阅代充与 API 余额分开管理。', 'CheapBuddy is an independent provider unaffiliated with OpenAI. Subscription orders are separate from your API balance.')}</p>
    <SiteFooter language={lang} />
  </Identity.Provider>;
}
