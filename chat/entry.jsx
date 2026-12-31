import { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { buildChatRequest, chatProtocol, listChatAccess, listChatModels, streamChat } from '../src/chat-api.js';
import { clearSession, getAuthToken } from '../src/api.js';
import { getInitialLanguage, setStoredLanguage, translate } from '../src/i18n.js';
import { mainCustomer } from '../src/main-customer.js';
import { Icon, LanguageToggle, Logo, visitGenerator } from '../src/SiteLayout.jsx';
import { chatListing, chatPath, chatProject } from '../src/chat-entry.js';
import './entry.css';

const query = new URLSearchParams(location.search);
const project = chatProject(query);
const listing = project ? '' : chatListing(query);
const initialLanguage = ['zh', 'en'].includes(query.get('lang')) ? query.get('lang') : getInitialLanguage();
const text = (language, zh, english) => language === 'en' ? english : zh;

function authLink(language, mode) {
  const next = new URLSearchParams({ lang: language, mode });
  if (project) next.set('project', project);
  else if (listing) next.set('listingId', listing);
  return '/#chat-login?' + next;
}

function errorText(language, error) {
  if (error?.status === 401 || error?.status === 403) return text(language, '当前 API Key 无权访问该模型，请切换分组或密钥。', 'This API key cannot access that model. Choose another group or key.');
  if (error?.status === 429) return text(language, '请求过于频繁，请稍后重试。', 'Too many requests. Try again shortly.');
  return text(language, 'CheapBuddy API 暂时不可用，请稍后重试。', 'The CheapBuddy API is temporarily unavailable. Try again shortly.');
}

function useDirectChat(language) {
  const [state, setState] = useState({ step: 'loading', groups: [], group: null, key: null, models: [], model: '', messages: [], busy: false, error: '' });
  const request = useRef(null);

  const loadModels = async (group, key, signal) => {
    const models = await listChatModels(key.secret, undefined, { signal });
    if (signal.aborted) return;
    setState(current => ({ ...current, step: 'ready', group, key, models, model: models.some(item => item.id === current.model) ? current.model : models[0]?.id || '', messages: [], error: '' }));
  };

  const load = async () => {
    const currentToken = getAuthToken();
    if (!currentToken) {
      setState(current => ({ ...current, step: 'guest' }));
      return;
    }
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setState(current => ({ ...current, step: 'loading', error: '' }));
    try {
      const groups = await listChatAccess(currentToken);
      if (controller.signal.aborted || currentToken !== getAuthToken()) return;
      const group = groups[0];
      const key = group?.keys[0];
      if (!group || !key) {
        setState(current => ({ ...current, step: 'empty', groups }));
        return;
      }
      setState(current => ({ ...current, groups, group, key, step: 'loading' }));
      await loadModels(group, key, controller.signal);
    } catch (error) {
      if (!controller.signal.aborted && currentToken === getAuthToken()) setState(current => ({ ...current, step: error.status === 401 ? 'guest' : 'error', error: errorText(language, error) }));
    }
  };

  useEffect(() => {
    void load();
    const change = () => void load();
    window.addEventListener('cheapbuddy:session-change', change);
    window.addEventListener('storage', change);
    return () => {
      request.current?.abort();
      window.removeEventListener('cheapbuddy:session-change', change);
      window.removeEventListener('storage', change);
    };
  }, []);

  const selectAccess = async (groupId, keyId) => {
    const group = state.groups.find(item => item.id === Number(groupId));
    const key = group?.keys.find(item => item.id === Number(keyId));
    if (!group || !key) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setState(current => ({ ...current, step: 'loading', group, key, messages: [], error: '' }));
    try {
      await loadModels(group, key, controller.signal);
    } catch (error) {
      if (!controller.signal.aborted) setState(current => ({ ...current, step: 'ready', error: errorText(language, error), models: [], model: '' }));
    }
  };

  const send = async (content, model) => {
    const prompt = String(content || '').trim();
    if (!prompt || state.busy || !state.key || !model) return;
    const messages = [...state.messages, { role: 'user', content: prompt }];
    setState(current => ({ ...current, messages: [...messages, { role: 'assistant', content: '' }], busy: true, error: '' }));
    const controller = new AbortController();
    request.current = controller;
    try {
      const requestData = buildChatRequest({ secret: state.key.secret, model, messages });
      await streamChat(requestData, chunk => {
        setState(current => {
          const last = current.messages.at(-1);
          if (!last || last.role !== 'assistant') return current;
          return { ...current, messages: [...current.messages.slice(0, -1), { ...last, content: last.content + chunk }] };
        });
      }, { signal: controller.signal });
      setState(current => ({ ...current, busy: false }));
    } catch (error) {
      if (!controller.signal.aborted) setState(current => ({ ...current, busy: false, messages: current.messages.at(-1)?.content ? current.messages : current.messages.slice(0, -1), error: errorText(language, error) }));
    }
  };

  return { state, load, selectAccess, send, logout: () => { request.current?.abort(); clearSession(); } };
}

function Access({ language, state, onRetry }) {
  if (state.step === 'loading') return <p className="chat-status" role="status">{text(language, '正在读取当前账户的 API Key…', 'Reading the current account API keys…')}</p>;
  if (state.step === 'guest') return <main className="entry-card">
    <div className="chat-emblem" aria-hidden="true"><Icon name="sparkles" size={64} /></div>
    <h1>{text(language, '开始 AI 对话', 'Start an AI chat')}</h1>
    <p>{text(language, '登录后使用当前账户的 CheapBuddy API 和 Key。消息只保留在当前页面。', 'Sign in to use the current account’s CheapBuddy API and key. Messages stay on this page only.')}</p>
    <a href={authLink(language, 'login')} className="button button-primary">{text(language, '登录后继续', 'Sign in to continue')} <Icon name="arrow" /></a>
    <a href={authLink(language, 'register')} className="text-button">{text(language, '没有账号？立即注册', 'New to CheapBuddy? Create an account')}</a>
  </main>;
  if (state.step === 'empty') return <main className="entry-card">
    <h1>{text(language, '没有可用的 API Key', 'No available API key')}</h1>
    <p>{text(language, '请先在账户中心开通可用分组和 Key。', 'Create or activate an API key in the account center first.')}</p>
    <button className="button button-primary" onClick={visitGenerator}>{text(language, '前往配置', 'Set up access')} <Icon name="arrow" /></button>
    <button className="text-button" onClick={onRetry}>{text(language, '重新读取', 'Refresh')}</button>
  </main>;
  return <main className="entry-card">
    <h1>{text(language, '无法连接 CheapBuddy API', 'Unable to connect to the CheapBuddy API')}</h1>
    <p role="alert">{state.error}</p>
    <button className="button button-primary" onClick={onRetry}>{text(language, '重新尝试', 'Try again')}</button>
  </main>;
}

function DirectChat({ language }) {
  const { state, load, selectAccess, send, logout } = useDirectChat(language);
  const [draft, setDraft] = useState('');
  const [selectedModel, setSelectedModel] = useState('');
  const end = useRef(null);
  const active = state.step === 'ready';
  const model = selectedModel || state.model;
  const protocol = model ? chatProtocol(model) : 'openai';
  const modelLabel = useMemo(() => state.models.find(item => item.id === model)?.label || model, [state.models, model]);

  useEffect(() => { setSelectedModel(state.model || ''); }, [state.group?.id, state.key?.id, state.model]);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [state.messages]);

  if (!active) return <Access language={language} state={state} onRetry={load} />;
  return <main className="direct-chat">
    <div className="chat-toolbar">
      <label>{text(language, '分组', 'Group')}
        <select value={state.group?.id || ''} onChange={event => { const next = state.groups.find(item => item.id === Number(event.target.value)); selectAccess(event.target.value, next?.keys[0]?.id); }}>
          {state.groups.map(group => <option value={group.id} key={group.id}>{group.name} · {group.type === 'subscription' ? text(language, '会员', 'Subscription') : text(language, '钱包', 'Wallet')}</option>)}
        </select>
      </label>
      <label>{text(language, 'Key', 'Key')}
        <select value={state.key?.id || ''} onChange={event => selectAccess(state.group.id, event.target.value)}>
          {state.group?.keys.map(key => <option value={key.id} key={key.id}>{key.name}</option>)}
        </select>
      </label>
      <label className="model-field">{text(language, '模型', 'Model')}
        <select value={model} onChange={event => setSelectedModel(event.target.value)} disabled={state.busy}>
          {state.models.map(item => <option value={item.id} key={item.id}>{item.label}</option>)}
        </select>
      </label>
      <span className="protocol-chip">{protocol === 'anthropic' ? 'Anthropic Messages' : 'OpenAI Compatible'}</span>
      <button className="text-button" onClick={logout}>{text(language, '退出', 'Sign out')}</button>
    </div>
    <div className="chat-notice">{text(language, '当前使用 ' + (modelLabel || 'CheapBuddy') + '。刷新页面后，对话内容会清空。', 'Using ' + (modelLabel || 'CheapBuddy') + '. Refreshing this page clears the conversation.')}</div>
    <section className="message-list" aria-live="polite">
      {!state.messages.length && <div className="empty-chat"><Icon name="sparkles" size={32} /><p>{text(language, '输入内容开始对话', 'Type a message to start')}</p></div>}
      {state.messages.map((message, index) => <article className={'message ' + message.role} key={index}>
        <div className="message-role">{message.role === 'user' ? text(language, '你', 'You') : text(language, 'CheapBuddy', 'CheapBuddy')}</div>
        <div className="message-content">{message.content || (state.busy && index === state.messages.length - 1 ? '…' : '')}</div>
      </article>)}
      <div ref={end} />
    </section>
    {state.error && <p className="chat-error" role="alert">{state.error}</p>}
    <form className="composer" onSubmit={event => { event.preventDefault(); const value = draft; setDraft(''); void send(value, model); }}>
      <textarea value={draft} onChange={event => setDraft(event.target.value)} disabled={state.busy} placeholder={text(language, '输入消息…', 'Write a message…')} rows={3}
        onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); event.currentTarget.form.requestSubmit(); } }} />
      <button className="button button-primary" disabled={state.busy || !draft.trim() || !model}>{state.busy ? text(language, '生成中…', 'Generating…') : text(language, '发送', 'Send')} <Icon name="arrow" size={16} /></button>
    </form>
  </main>;
}

function App() {
  const [language, setLanguage] = useState(initialLanguage);
  document.title = text(language, 'AI 对话 · CheapBuddy', 'AI Chat · CheapBuddy');
  document.documentElement.lang = language === 'en' ? 'en' : 'zh-CN';
  return <div className="entry direct-shell">
    <header className="entry-header">
      <Logo homeHref="/" t={key => translate(language, key)} />
      <LanguageToggle language={language} onChange={next => { setStoredLanguage(next); setLanguage(next); history.replaceState(null, '', chatPath(next, project, listing)); }} />
    </header>
    <DirectChat language={language} />
  </div>;
}

Promise.resolve(mainCustomer?.start()).then(() => createRoot(document.getElementById('root')).render(<App />));
