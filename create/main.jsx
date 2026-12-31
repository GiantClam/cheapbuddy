import { useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { getAuthToken, clearSession } from '../src/api.js';
import { mainCustomer } from '../src/main-customer.js';
import { getInitialLanguage, setStoredLanguage } from '../src/i18n.js';
import '../src/site-layout.css';
import '../src/styles.css';
import './studio.css';
import { studioClient, message, money } from './studio.js';
import { Header } from './ui.jsx';
import { Workspace } from './workspace.jsx';

const root = createRoot(document.getElementById('root'));
const selected = new URLSearchParams(location.search).get('lang');
let language = ['zh', 'en'].includes(selected) ? selected : getInitialLanguage();

function Studio({ api }) {
  const [lang, setLanguage] = useState(language);
  const [session, setSession] = useState(null);
  const [error, setError] = useState('');
  const t = (zh, en) => lang === 'zh' ? zh : en;
  const refresh = useCallback(async () => {
    try {
      const result = await api.request('session');
      setSession(result);
      setError('');
    } catch (err) {
      setError(err.code || 'NETWORK');
    }
  }, [api]);
  useEffect(() => {
    refresh();
    const resume = () => { if (!document.hidden) refresh(); };
    const timer = setInterval(resume, 60000);
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('online', resume);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('online', resume);
    };
  }, [refresh]);
  useEffect(() => {
    document.title = (lang === 'en' ? 'AI Studio' : 'AI 创作') + ' · CheapBuddy';
    document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN';
  }, [lang]);
  function switchLanguage() {
    language = lang === 'zh' ? 'en' : 'zh';
    setStoredLanguage(language);
    history.replaceState(null, '', '/create/?lang=' + language);
    setLanguage(language);
  }
  return <>
    <Header t={t} balance={session && money(session.user.balance)} changeLanguage={switchLanguage} />
    {error && <div className="studio-alert" role="alert">{message(error, t)}
      <button onClick={refresh}>{t('重试', 'Retry')}</button></div>}
    {session ? <Workspace key={session.user.id} {...{ api, session, refresh, t, lang }} />
      : !error && <p role="status" className="gate">{t('正在确认登录状态…', 'Checking your sign-in…')}</p>}
    <footer className="studio-footer">
      <span>CheapBuddy · {t('AI 创作', 'AI Studio')}</span>
      <a href="https://github.com/QuantumNous/new-api" target="_blank" rel="noreferrer">Frontend design and development by New API contributors.</a>
      <a href="/studio-source.tar.gz?v=2" download>{t('下载对应源码', 'Download source code')}</a>
    </footer>
  </>;
}

async function start() {
  await mainCustomer?.start();
  const token = getAuthToken();
  const login = () => location.replace('/#create-login?lang=' + language);
  if (!token) return login();
  let ended = false;
  function end(invalid) {
    if (ended) return;
    ended = true;
    api.close();
    root.unmount();
    if (invalid && token === getAuthToken()) clearSession();
    if (getAuthToken()) location.reload();
    else login();
  }
  const api = studioClient(token, getAuthToken, () => end(true));
  function check() { if (getAuthToken() !== token) end(false); }
  window.addEventListener('storage', check);
  window.addEventListener('focus', check);
  window.addEventListener('pagehide', () => { document.body.hidden = true; });
  window.addEventListener('pageshow', event => {
    if (event.persisted) location.reload();
    else check();
  });
  root.render(<Studio api={api} />);
}
start();
