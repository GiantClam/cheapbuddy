// Only the open page holds the draft and current result. Templates are saved explicitly.
import { useCallback, useEffect, useRef, useState } from 'react';
import { activeInputs, busyTask, clearLegacyDrafts, message, restoreDraft } from './studio.js';
import { Editor } from './editor.jsx';
import { Preview } from './gallery.jsx';
import { Templates } from './templates.jsx';

export function Workspace({ api, session, refresh, t, lang }) {
  const { user, models, hasKey } = session;
  const [draft, setDraft] = useState(() => restoreDraft(null, models));
  const [current, setCurrent] = useState(null);
  const [saving, setSaving] = useState(false);
  const [cooling, setCooling] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [quoteVersion, requote] = useState(0);
  const [quote, setQuote] = useState({});
  const [dialogOpen, setDialogOpen] = useState(false);
  const submitLock = useRef(false);
  const inputs = activeInputs(draft);
  const video = inputs.kind === 'video';
  const available = models.includes(inputs.model);
  const quoteQuery = available ? 'quote?model=' + encodeURIComponent(inputs.model) + (video ? '&seconds=' + inputs.seconds : '') : '';
  const estimate = quote.query === quoteQuery && quote.revision === quoteVersion ? quote : {};
  const active = busyTask(current) && current.blocking !== false;
  const locked = saving || uploading || active;
  const refreshTask = useCallback(() => setRevision(value => value + 1), []);

  useEffect(() => { try { clearLegacyDrafts(sessionStorage); } catch { /* Storage is optional. */ } }, []);
  useEffect(() => {
    if (!models.includes(draft.imageModel)) {
      const imageModel = models.find(id => id.startsWith('gpt-image-'));
      if (draft.imageModel !== imageModel) setDraft(previous => ({ ...previous, imageModel }));
    }
  }, [models, draft.imageModel]);
  useEffect(() => {
    if (!cooling) return;
    const timer = setTimeout(() => setCooling(false), 900);
    return () => clearTimeout(timer);
  }, [cooling]);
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
    if (!current || saving || !busyTask(current) || current.missing) return;
    const scope = new AbortController();
    let timer;
    let failures = 0;
    async function read() {
      try {
        const { task } = await api.request('tasks/' + current.id, { signal: scope.signal });
        if (scope.signal.aborted) return;
        if (task?.id !== current.id) throw Error();
        setCurrent(before => before?.id === task.id ? { ...before, ...task } : before);
        setError('');
        failures = 0;
        if (busyTask(task)) timer = setTimeout(read, document.hidden ? 30000 : 4000);
        else refresh();
      } catch (err) {
        if (scope.signal.aborted) return;
        if (['NOT_FOUND', 'EXPIRED'].includes(err.code)) {
          setCurrent(before => before?.id === current.id ? { ...before, status: 'unknown', blocking: false, missing: true } : before);
          setError('RECEIPT_UNAVAILABLE');
          return;
        }
        setError(err.code || 'NETWORK');
        timer = setTimeout(read, Math.min(60000, 4000 * 2 ** failures++));
      }
    }
    read();
    const resume = () => { if (!document.hidden) refreshTask(); };
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('online', resume);
    return () => {
      scope.abort();
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('online', resume);
    };
  }, [api, current?.id, current?.missing, saving, revision, refreshTask, refresh]);

  function update(patch) {
    setError('');
    setDraft(before => ({ ...before, ...patch }));
  }
  function retry() {
    requote(value => value + 1);
    refreshTask();
    refresh();
  }
  async function submit(event) {
    event.preventDefault();
    if (submitLock.current || cooling || locked || !available || !Number.isFinite(estimate.amount)) return;
    submitLock.current = true;
    const marker = { id: crypto.randomUUID(), ...inputs, status: 'pending', blocking: true, createdAt: new Date().toISOString() };
    setSaving(true);
    setError('');
    setCurrent(marker);
    try {
      const { task } = await api.request('tasks', { data: { ...inputs, amount: estimate.amount, id: marker.id } });
      if (task?.id !== marker.id) throw Error();
      setCurrent({ ...marker, ...task });
      setCooling(true);
      refresh();
    } catch (err) {
      const uncertain = !err.code || ['NETWORK', 'UNAVAILABLE'].includes(err.code);
      setCurrent(uncertain ? { ...marker, status: 'unknown' } : null);
      setError(err.code || 'NETWORK');
      retry();
    } finally {
      submitLock.current = false;
      setSaving(false);
    }
  }

  return <main className="studio-layout">
    <Editor {...{ api, t, draft, update, inputs, models, hasKey, estimate, available, locked, retry, submit, uploading, setUploading }}
      onSaveTemplate={() => setDialogOpen(true)} balance={user.balance} disabled={cooling || active}/>
    <div className="workbench">
      <Preview key={current?.id || 'draft'} task={current} {...{ api, t, lang, video, saving }}
        locked={saving || active} clear={() => { setCurrent(null); setError(''); }} refreshTask={refreshTask}/>
      {error && <p className="studio-alert" role="alert">{message(error, t)}</p>}
      <Templates key={user.id} owner={user.id} {...{ lang, t, draft, models, update, locked, dialogOpen, setDialogOpen }}/>
    </div>
  </main>;
}
