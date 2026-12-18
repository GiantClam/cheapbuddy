import { createContext, useContext, useEffect, useState } from 'react';
import { getAuthToken, subscriptionPayments } from '../../src/api.js';

const Inbox = createContext(null);

// One poll supplies both the navigation badge and a page of order updates.
// Neither email addresses nor message history need to be cached in the browser.
export function InboxProvider({ children }) {
  const [{ selection, detail }, setSelection] = useState({ selection: '', detail: false });
  const [result, setResult] = useState(null);
  const [offline, setOffline] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const identity = getAuthToken();
    if (!identity) return;
    let current = true;
    let fetching = false;
    let timer;
    async function refresh() {
      if (fetching || document.hidden || !current) return;
      clearTimeout(timer);
      fetching = true;
      try {
        const next = await subscriptionPayments.updates(selection ? selection.split(',') : [], detail);
        if (!current || identity !== getAuthToken()) return;
        if (!Number.isInteger(next?.unread) || !next?.items) throw new Error('Invalid progress');
        setResult(next);
        setOffline(false);
      } catch (error) {
        if (!current) return;
        if ([401, 403].includes(error.status)) setResult(null);
        setOffline(true);
      } finally {
        fetching = false;
        if (current) timer = setTimeout(refresh, selection ? 8000 : 30000);
      }
    }
    const reset = () => { if (identity !== getAuthToken()) location.reload(); };
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('storage', reset);
    window.addEventListener('online', refresh);
    refresh();
    return () => {
      current = false;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('storage', reset);
      window.removeEventListener('online', refresh);
    };
  }, [selection, detail, revision]);

  return <Inbox.Provider value={{ result, offline, setSelection, setRevision }}>{children}</Inbox.Provider>;
}

export function useUnread() {
  return useContext(Inbox).result?.unread || 0;
}

export function useUpdates(ids, openId) {
  const { result, offline, setSelection, setRevision } = useContext(Inbox);
  const selection = ids.join(',');
  const open = openId && result?.items[openId];
  useEffect(() => { setSelection({ selection, detail: !!openId }); }, [selection, openId, setSelection]);
  useEffect(() => {
    if (!open?.unread || offline) return;
    let active = true;
    let marking = false;
    function readVisibleRevision() {
      if (document.hidden || marking) return;
      marking = true;
      subscriptionPayments.read(openId, open.revision)
        .then(() => { if (active) setRevision(n => n + 1); })
        .catch(() => { marking = false; }); // leave unread and retry at the next poll
    }
    readVisibleRevision();
    document.addEventListener('visibilitychange', readVisibleRevision);
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', readVisibleRevision);
    };
  }, [open, openId, offline, setRevision]);

  return { items: result?.items || {}, offline, retry: () => setRevision(n => n + 1) };
}
