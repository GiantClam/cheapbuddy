import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { getAuthToken, clearSession } from '../src/api.js';
import { getInitialLanguage, setStoredLanguage, translate } from '../src/i18n.js';
import { mainCustomer } from '../src/main-customer.js';
import { Icon, Logo, LanguageToggle, visitGenerator } from '../src/SiteLayout.jsx';
import { chatListing, chatPath, chatProject, chatRecoveryPath, studioPath } from '../src/chat-entry.js';
import './entry.css';

const query = new URLSearchParams(location.search);
const project = chatProject(query);
const listing = project ? '' : chatListing(query);
const language = ['zh', 'en'].includes(query.get('lang')) ? query.get('lang') : getInitialLanguage();
const en = language === 'en';
const text = (zh, english) => en ? english : zh;
const title = text('AI 对话', 'AI Chat');
const retry = text('重新尝试', 'Try again');
const close = text('关闭', 'Close');
const home = text('返回主站', 'Back to home');
const groupTitle = text('选择计费分组', 'Choose a billing group');
const wait = text('正在确认…', 'Checking…');
const login = text('登录后继续', 'Sign in to continue');
document.title = title + ' · CheapBuddy';
document.documentElement.lang = en ? 'en' : 'zh-CN';

function switchLanguage(lang) {
  if (lang === language) return;
  setStoredLanguage(lang);
  location.replace(chatPath(lang, project, listing));
}

function authLink(mode) {
  const next = new URLSearchParams({ lang: language, mode });
  if (project) next.set('project', project);
  else if (listing) next.set('listingId', listing);
  return '/#chat-login?' + next;
}

async function request(path, options, signal) {
  // First activation can include starting the isolated worker and preparing a workspace.
  const timeout = path === 'group' ? 90_000 : 20_000;
  const res = await fetch('/chat/api/' + path, {
    cache: 'no-store', credentials: 'same-origin', redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)]), ...options,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw Object.assign(new Error('Chat unavailable'), { status: res.status, code: data?.code });
  return data;
}

function useWorkspace() {
  const [view, setView] = useState({ step: 'loading' });
  const pending = useRef();
  const frame = useRef(null);

  function reset(next) {
    pending.current?.abort();
    pending.current = new AbortController();
    setView(next);
    return pending.current.signal;
  }

  function failure(error) {
    if (error.status === 401) reset({ step: 'expired' });
    else if (error.status === 403) reset({ step: 'denied' });
    else reset({ step: 'error' });
  }

  async function connect() {
    const token = getAuthToken();
    if (!token) return reset({ step: 'guest' });
    const signal = reset({ step: 'loading' });
    try {
      const session = await request('session', {
        method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify(project ? { projectId: project } : {}),
      }, signal);
      if (signal.aborted || token !== getAuthToken()) return;
      if (!session.userId) return reset({ step: 'error' });
      const { groups } = await request('bridge/groups', {}, signal);
      if (signal.aborted || token !== getAuthToken()) return;
      const group = groups.find(g => g.id === session.groupId && g.keys.some(k => k.id === session.keyId));
      setView({ step: group ? 'workspace' : 'choose', session, groups, token, group });
    } catch (error) {
      if (!signal.aborted && token === getAuthToken()) failure(error);
    }
  }

  async function select(group, keyId) {
    const signal = pending.current.signal;
    setView({ ...view, saving: true, warning: null });
    try {
      const updated = await request('group', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ groupId: group.id, keyId }),
      }, signal);
      if (signal.aborted || view.token !== getAuthToken()) return;
      if (updated.userId != null && updated.userId !== view.session.userId) return reset({ step: 'expired' });
      const session = { ...view.session, ...updated, groupId: group.id, keyId };
      setView({ step: 'workspace', groups: view.groups, token: view.token, group, session });
      return true;
    } catch (error) {
      if (signal.aborted || view.token !== getAuthToken()) return;
      if (error.status === 401) failure(error);
      else setView({ ...view, saving: false, warning: text('未能启用该分组，请检查权限后重试。', 'Could not activate this group. Check access and try again.') });
    }
  }

  useEffect(() => {
    const storage = event => {
      if (event.key === null || event.key === 'cheapbuddy_auth_token') void connect();
    };
    const restore = event => { if (event.persisted) void connect(); };
    const hide = event => { if (event.persisted) reset({ step: 'loading' }); };
    window.addEventListener('storage', storage);
    window.addEventListener('pageshow', restore);
    window.addEventListener('pagehide', hide);
    void connect();
    return () => {
      pending.current?.abort();
      window.removeEventListener('storage', storage);
      window.removeEventListener('pageshow', restore);
      window.removeEventListener('pagehide', hide);
    };
  }, []);

  useEffect(() => {
    if (!view.session) return;
    const { session, token } = view;
    const signal = pending.current.signal;
    let awaitingDraft = false;
    let fallback;
    const stage = error => {
      if (!frame.current?.contentWindow || !session.studioOrigin) return failure(error);
      if (awaitingDraft) return;
      awaitingDraft = true;
      frame.current.contentWindow.postMessage({ type: 'cheapbuddy:stage-expired' }, session.studioOrigin);
      fallback = setTimeout(() => { if (!signal.aborted) failure(error); }, 2500);
    };
    const check = async () => {
      if (token !== getAuthToken()) return connect();
      if (document.hidden || signal.aborted) return;
      try {
        const current = await request('session', {}, signal);
        if (signal.aborted || token !== getAuthToken()) return;
        if (current.userId !== session.userId) return reset({ step: 'expired' });
        if (current.groupId !== session.groupId || current.keyId !== session.keyId) void connect();
      } catch (error) {
        if (!signal.aborted && token === getAuthToken() && (error.status === 401 || error.status === 403)) stage(error);
      }
    };
    const message = event => {
      if (!frame.current || event.source !== frame.current.contentWindow
          || event.origin !== (session.studioOrigin || location.origin)) return;
      if (signal.aborted || token !== getAuthToken()) return;
      if (event.data?.type === 'cheapbuddy:session-expired') return reset({ step: 'expired' });
      if (event.data?.type === 'cheapbuddy:staged' && awaitingDraft) clearTimeout(fallback);
      const target = chatRecoveryPath(language, event.data);
      if (target) location.replace(target);
    };
    const timer = setInterval(check, 60_000);
    window.addEventListener('message', message);
    document.addEventListener('visibilitychange', check);
    return () => {
      clearTimeout(fallback);
      clearInterval(timer);
      window.removeEventListener('message', message);
      document.removeEventListener('visibilitychange', check);
    };
  }, [view.session]);

  function logout() {
    reset({ step: 'guest' });
    void mainCustomer?.logout();
    clearSession();
  }

  return { view, frame, connect, select, logout };
}

function GroupPicker({ view, select, connect, cancel }) {
  const available = view.groups.filter(group => group.keys?.length);
  const [choice, choose] = useState(view.group?.id || '');
  const [key, pick] = useState(view.session.keyId);
  const group = available.find(group => group.id === choice);
  if (!available.length) return <>
    <h1>{text('还没有可用的密钥', 'No available API key')}</h1>
    <p>{text('请先在主站开通可用分组和密钥，再回到这里刷新。', 'Set up a group and API key on the main site, then return here and refresh.')}</p>
    <button className="button button-primary" onClick={visitGenerator}>{text('前往配置', 'Set up access')} <Icon name="arrow" /></button>
    <button className="text-button" onClick={connect}>{text('刷新分组', 'Refresh groups')}</button>
  </>;
  return <form className="group-picker" aria-busy={!!view.saving} onSubmit={event => {
    event.preventDefault();
    if (group && key && !view.saving) void select(group, key);
  }}>
    <h1 id="group-title">{groupTitle}</h1>
    <p>{text('自动选模只在所选组内进行，额度不足时不会改扣其他分组。', 'Auto selection stays in this group. Other groups won’t be charged if you run out of quota.')}</p>
    <label>{text('分组', 'Group')}
      <select value={choice} required disabled={view.saving} onChange={event => {
        const selected = available.find(g => g.id === Number(event.target.value));
        choose(selected?.id || '');
        pick(selected?.keys[0].id);
      }}>
        <option value="" disabled>{text('请选择', 'Select a group')}</option>
        {available.map(g => <option value={g.id} key={g.id}>{g.name} · {g.type === 'subscription' ? text('文本会员', 'Text subscription') : text('钱包', 'Wallet')}</option>)}
      </select>
    </label>
    {group && <label>{text('密钥', 'API key')}
      <select value={key} disabled={view.saving} onChange={event => pick(Number(event.target.value))}>
        {group.keys.map(k => <option value={k.id} key={k.id}>Key #{k.id}</option>)}
      </select>
    </label>}
    {view.warning && <p role="alert">{view.warning}</p>}
    <button type="submit" className="button button-primary" disabled={view.saving || !group || !key}>
      {view.saving ? text('正在准备工作台…', 'Preparing workspace…') : cancel ? text('切换分组', 'Switch group') : text('进入对话', 'Open chat')} <Icon name="arrow" size={16} />
    </button>
    {cancel && <button type="button" className="text-button" onClick={cancel} disabled={view.saving}>{text('取消', 'Cancel')}</button>}
  </form>;
}

function Access({ view, connect }) {
  if (view.step === 'loading') return <p role="status">{wait}</p>;
  if (view.step === 'error' || view.step === 'denied') return <>
    <h1>{view.step === 'denied' ? text('当前账号暂无权限', 'Access unavailable') : text('暂时无法打开对话', 'Unable to open chat')}</h1>
    <p role="alert">{view.step === 'denied'
      ? text('请确认账号状态和可用分组，或退出后更换账号。', 'Check your account and group access, or sign out and switch accounts.')
      : text('请检查网络连接或稍后再试。', 'Check your connection or try again later.')}</p>
    <button className="button button-primary" onClick={connect}>{retry}</button>
  </>;
  return <>
    <div className="chat-emblem" aria-hidden="true">
      <svg viewBox="0 0 158 116" fill="none">
        <defs>
          <linearGradient id="a" x1="0" y1="0" x2="1" y2="1"><stop stopColor="#91ffe1" /><stop offset="1" stopColor="#35cd95" /></linearGradient>
          <linearGradient id="b" x1="0" y1="0" x2="1" y2="1"><stop stopColor="#539cea" /><stop offset="1" stopColor="#2940a2" /></linearGradient>
        </defs>
        <path d="M136 76V45a19 19 0 0 0-19-19H65a19 19 0 0 0-19 19v23a19 19 0 0 0 19 19h51l21 11Z" fill="url(#b)" stroke="#98d2ff" />
        <path d="M24 76V34a20 20 0 0 1 20-20h45a20 20 0 0 1 20 20v20a20 20 0 0 1-20 20H45L22 87Z" fill="url(#a)" stroke="#baffe4" />
        <path stroke="#115346" strokeWidth="5" strokeLinecap="round" d="M44 37h45M44 51h26" />
        <path d="M122 5q1 12 12 13-11 1-12 13-1-12-12-13 11-1 12-13" fill="#edfffd" />
      </svg>
    </div>
    <h1>{view.step === 'expired' ? text('请重新登录', 'Please sign in again') : text('开始 AI 对话', 'Start an AI chat')}</h1>
    <p>{text('登录后即可切换模型、上传文件和制作作品。对话和附件随账号保存，换台设备也能继续。', 'Sign in to choose a model, upload files and create media. Pick up where you left off on any device.')}</p>
    <a href={authLink('login')} className="button button-primary">{login}<Icon name="arrow" /></a>
    <a href={authLink('register')} className="text-button">{text('没有账号？立即注册', 'New to CheapBuddy? Create an account')}</a>
  </>;
}

function Chat() {
  const { view, frame, connect, select, logout } = useWorkspace();
  const dialog = useRef(null);
  const live = view.step === 'workspace';
  const trustedOrigin = view.session?.studioOrigin;
  const framePermissions = ['microphone', 'clipboard-write', 'fullscreen']
    .map(feature => trustedOrigin ? feature + ' ' + trustedOrigin : feature).join('; ');
  return <div className={live ? 'workspace' : 'entry'}>
    <header className="entry-header">
      <Logo homeHref="/" t={key => translate(language, key)} />
      {live && <button className="current-group" aria-label={groupTitle + ' · ' + view.group.name}
        onClick={() => dialog.current.showModal()}><span>{view.group.name}</span><Icon name="chevron" size={15} /></button>}
      <LanguageToggle language={language} onChange={switchLanguage} />
      {getAuthToken() && <button className="text-button" onClick={logout}>{text('退出', 'Sign out')}</button>}
    </header>
    {live ? <>
      <iframe title={title} key={view.group.id + '/' + view.session.keyId} ref={frame}
        src={studioPath(language, project, view.session, listing)} allow={framePermissions} referrerPolicy="no-referrer" />
      <dialog ref={dialog} aria-labelledby="group-title" onCancel={event => { if (view.saving) event.preventDefault(); }}>
        <button className="dismiss" aria-label={close} disabled={view.saving} onClick={() => dialog.current.close()}>×</button>
        <GroupPicker key={view.group.id + '/' + view.session.keyId} view={view} connect={connect}
          select={async (...args) => { if (await select(...args)) dialog.current?.close(); }} cancel={() => dialog.current.close()} />
      </dialog>
    </> : <main className="entry-card">
      {view.step === 'choose' ? <GroupPicker view={view} select={select} connect={connect} /> : <Access view={view} connect={connect} />}
      <a className="return" href="/"><Icon name="arrow" size={14} /> {home}</a>
    </main>}
  </div>;
}

Promise.resolve(mainCustomer?.start()).then(() => createRoot(document.getElementById('root')).render(<Chat />));
