import { useLayoutEffect, useRef, useState } from 'react';
import { subscriptionPayments } from '../../src/api.js';
import { t, useIdentity } from './ui.jsx';

export function RedeemCode({ id }) {
  const { isCurrent } = useIdentity();
  const output = useRef(null);
  const pending = useRef(null);
  const [status, setStatus] = useState('hidden');

  // Keep the secret only in the visible text node. Clear synchronously before page caching.
  function clear() {
    pending.current?.abort();
    pending.current = null;
    if (output.current) output.current.textContent = '';
  }
  function hide() {
    clear();
    setStatus('hidden');
  }
  useLayoutEffect(() => {
    const events = ['pagehide', 'popstate', 'hashchange', 'storage', 'cheapbuddy:session-change'];
    for (const event of events) window.addEventListener(event, hide);
    document.addEventListener('visibilitychange', hide);
    return () => {
      clear();
      for (const event of events) window.removeEventListener(event, hide);
      document.removeEventListener('visibilitychange', hide);
    };
  }, []);

  async function reveal() {
    if (pending.current || document.hidden || !isCurrent()) return;
    const controller = new AbortController();
    pending.current = controller;
    setStatus('loading');
    try {
      const result = await subscriptionPayments.reveal(id, controller.signal);
      if (controller.signal.aborted || document.hidden || !isCurrent()) return;
      output.current.textContent = result.code;
      setStatus('visible');
    } catch {
      if (!controller.signal.aborted) setStatus('error');
    } finally {
      if (pending.current === controller) pending.current = null;
    }
  }

  return <div>
    <code ref={output} dir="ltr" style={{ display: 'block', overflowWrap: 'anywhere', userSelect: 'all' }} />
    {status === 'error' && <p className="warning" role="alert">{t('无法查看授权码，请刷新订单后重试。', 'Unable to show the code. Refresh the order and retry.')}</p>}
    {status === 'visible'
      ? <button className="btn" onClick={hide}>{t('隐藏授权码', 'Hide code')}</button>
      : <button className="btn primary" disabled={status === 'loading'} onClick={reveal}>
        {status === 'loading' ? t('正在获取…', 'Loading…') : t('查看授权码', 'View code')}
      </button>}
  </div>;
}
