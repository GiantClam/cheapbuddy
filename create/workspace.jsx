// Port of Tokvi's account-scoped StudioWorkspace and GenerationPanel.
// Requests here are tied to the CheapBuddy session and the current draft.
import { useCallback, useEffect, useRef, useState } from 'react';
import { activeInputs, busyTask, message, restoreDraft } from './studio.js';
import { Editor } from './editor.jsx';
import { History, Preview } from './gallery.jsx';

function load(key) {
  try { return JSON.parse(sessionStorage.getItem(key)); } catch { return null; }
}
function store(key, value) {
  try {
    if (value) sessionStorage.setItem(key, JSON.stringify(value));
    else sessionStorage.removeItem(key);
  } catch { /* An unavailable session store must not prevent editing. */ }
}

export function Workspace({ api, session, refresh, t, lang }) {
  const { user, models, hasKey } = session;
  const storage = 'cb-creation-' + user.id;
  const pendingKey = storage + '-pending';
  const [draft, setDraft] = useState(() => restoreDraft(load(storage), models));
  const [tasks, setTasks] = useState([]);
  const [selected, select] = useState(null);
  const [pending, setPending] = useState(() => load(pendingKey));
  const [saving, setSaving] = useState(false);
  const [cooling, setCooling] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const [listError, setListError] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [revision, setRevision] = useState(0);
  const [quoteVersion, requote] = useState(0);
  const [quote, setQuote] = useState({});
  const [historyOpen, setHistoryOpen] = useState(false);
  const submitLock = useRef(false);
  const inputs = activeInputs(draft);
  const video = inputs.kind === 'video';
  const available = models.includes(inputs.model);
  const quoteQuery = available ? 'quote?model=' + encodeURIComponent(inputs.model) + (video ? '&seconds=' + inputs.seconds : '') : '';
  const estimate = quote.query === quoteQuery && quote.revision === quoteVersion ? quote : {};
  const active = tasks.find(item => item.blocking ?? busyTask(item));
  const current = tasks.find(task => task.id === selected);
  const locked = saving || uploading || Boolean(pending);
  const refreshTasks = useCallback(() => setRevision(value => value + 1), []);

  useEffect(() => {
    if (!models.includes(draft.imageModel)) {
      const next = models.find(id => id.startsWith('gpt-image-'));
      if (draft.imageModel !== next) setDraft(previous => ({ ...previous, imageModel: next }));
    }
  }, [models, draft.imageModel]);
  useEffect(() => {
    if (!cooling) return;
    // A fast synchronous image can complete between the two clicks of a double-click.
    const timer = setTimeout(() => setCooling(false), 900);
    return () => clearTimeout(timer);
  }, [cooling]);
  useEffect(() => { store(storage, draft); }, [draft, storage]);
  useEffect(() => {
    if (!quoteQuery) return;
    const scope = new AbortController();
    const assign = update => {
      if (!scope.signal.aborted) setQuote({ query: quoteQuery, revision: quoteVersion, ...update });
    };
    api.request(quoteQuery, { signal: scope.signal }).then(({ amount }) => {
      if (!Number.isFinite(amount) || amount < 0) throw Error();
      assign({ amount });
    }).catch(err => assign({ error: err.code || 'QUOTE_UNAVAILABLE' }));
    return () => scope.abort();
  }, [api, quoteQuery, quoteVersion]);

  useEffect(() => {
    const scope = new AbortController();
    let timer;
    let failures = 0;
    async function read() {
      try {
        const result = await api.request('tasks', { signal: scope.signal });
        if (scope.signal.aborted) return;
        if (!Array.isArray(result.tasks)) throw Error();
        setTasks(result.tasks);
        setListError(false);
        setLoaded(true);
        failures = 0;
        const found = pending && result.tasks.find(task => task.id === pending.id);
        if (found) {
          select(found.id);
          store(pendingKey, null);
          setPending(null);
          setError('');
        } else if (pending && Date.now() - pending.at > 180000) {
          // No matching server record after the request window. Never replay a POST.
          store(pendingKey, null);
          setPending(null);
          setError('NETWORK');
        }
        const running = result.tasks.some(item => item.blocking ?? busyTask(item));
        const longJob = result.tasks.some(item => ['pending', 'running'].includes(item.status));
        if (running || pending || longJob) timer = setTimeout(read, document.hidden || (!running && !pending) ? 30000 : 4000);
      } catch {
        if (scope.signal.aborted) return;
        setListError(true);
        timer = setTimeout(read, Math.min(60000, 4000 * 2 ** failures++));
      }
    }
    read();
    const resume = () => { if (!document.hidden) refreshTasks(); };
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('online', resume);
    return () => {
      scope.abort();
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('online', resume);
    };
  }, [api, revision, refreshTasks, pendingKey, pending]);

  const wasActive = useRef(false);
  useEffect(() => {
    if (wasActive.current && !active) refresh();
    wasActive.current = Boolean(active);
  }, [active, refresh]);

  function update(patch) {
    setError('');
    setDraft(before => ({ ...before, ...patch }));
  }
  function choose(id) {
    select(id);
    setHistoryOpen(false);
  }
  function startNew() {
    choose(null);
    const clean = restoreDraft(null, models);
    update(video ? { prompt: '', uploads: clean.uploads, mode: 'text', seconds: 6, ratio: '16:9' } : { imagePrompt: '' });
    document.getElementById('prompt')?.focus();
  }

  function retry() {
    requote(value => value + 1);
    refreshTasks();
    refresh();
  }
  async function submit(event) {
    event.preventDefault();
    if (submitLock.current || cooling || locked || active || !loaded || listError || !available || !Number.isFinite(estimate.amount)) return;
    submitLock.current = true;
    const id = crypto.randomUUID();
    const marker = { id, at: Date.now() };
    store(pendingKey, marker);
    setSaving(true);
    setError('');
    setHistoryOpen(false);
    select(id);
    try {
      const { task } = await api.request('tasks', { data: { ...inputs, amount: estimate.amount, id } });
      if (task?.id !== id) throw Error();
      setCooling(true);
      setTasks(rows => [task, ...rows.filter(item => item.id !== id)].slice(0, 50));
      store(pendingKey, null);
      refresh();
    } catch (err) {
      if (!err.code || ['NETWORK', 'UNAVAILABLE'].includes(err.code) || typeof err.code !== 'string') {
        setPending(marker);
      } else {
        store(pendingKey, null);
        setError(err.code);
        retry();
      }
    } finally {
      submitLock.current = false;
      setSaving(false);
      refreshTasks();
    }
  }

  return <main className="studio-layout">
    <History {...{ t, tasks, loaded, lang, listError, selected, choose, startNew, locked, historyOpen, setHistoryOpen }}
      refresh={retry} />
    <div className="workbench">
      <Preview key={current?.id || 'draft'} task={current} {...{ api, t, lang, video, saving, pending, refreshTasks }} />
      {active && active.id !== current?.id && <button className="studio-alert" onClick={() => choose(active.id)}>
        {t('有任务正在处理，点击查看进度', 'A task is in progress. View its status.')}
      </button>}
      {error && <p className="studio-alert" role="alert">{message(error, t)}</p>}
      <Editor {...{ api, t, draft, update, inputs, models, hasKey, estimate, available, locked, retry, submit, uploading, setUploading }}
        balance={user.balance} disabled={cooling || !!active || !loaded || listError} />
    </div>
  </main>;
}
