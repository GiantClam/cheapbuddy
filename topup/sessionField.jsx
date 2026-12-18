import { useCallback, useEffect, useRef, useState } from 'react';
import { Icon } from './shared.jsx';
import { exampleAccount, exampleSession } from './account.js';
import { SessionSource, openSessionSource } from './sessionSource.jsx';

const hints = {
  empty: '仅使用内置示例，请勿提供真实 Session。',
  copied: '示例已复制，请点击「粘贴」或按 Ctrl / ⌘ + V。',
  filled: '示例已粘贴，请验证账号信息。',
  checking: '正在核对内置示例资料…',
  passed: '模拟验证成功 · ' + exampleAccount,
  ready: '模拟验证成功 · ' + exampleAccount + '，请确认此账号。',
  confirmed: '示例账号已确认，请核对订单并确认购买须知。',
};

export function SessionField({ exampleUrl, stage, change, nextAction, onVerify, error }) {
  const [source, setSource] = useState(null);
  const field = useRef(null);
  const empty = stage === 'empty';
  const copied = stage === 'copied';
  const confirmed = stage === 'confirmed';
  const busy = stage === 'checking' || stage === 'passed';
  const canVerify = stage === 'filled' || stage === 'ready';
  const showData = !empty && !copied;
  const focusNext = useCallback(() => {
    requestAnimationFrame(() => nextAction.current?.focus({ preventScroll: true }));
  }, [nextAction]);

  const returnToCheckout = useCallback(() => {
    setSource(null);
    focusNext();
  }, [focusNext]);

  // The URL works on its own, even if the user opens it in the same tab.
  // Consume the fragment once. Reloading cannot replay a copy or confirmation.
  useEffect(() => {
    function openLinkedExample() {
      if (window.location.hash !== '#example') return;
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
      if (!showData) setSource(document);
    }
    openLinkedExample();
    window.addEventListener('hashchange', openLinkedExample);
    return () => window.removeEventListener('hashchange', openLinkedExample);
  }, [showData]);

  function getExample() {
    const tab = source?.defaultView;
    if (tab && !tab.closed) tab.focus();
    else setSource(openSessionSource());
  }

  function paste() {
    if (!copied) return;
    change('paste');
    returnToCheckout();
  }

  function clear() {
    change('clear');
    returnToCheckout();
  }

  // Switching tabs by hand should put the shortcut in the right place, too.
  useEffect(() => {
    if (!copied || !source || source === document) return;
    window.addEventListener('focus', focusNext);
    return () => window.removeEventListener('focus', focusNext);
  }, [copied, source, focusNext]);

  useEffect(() => {
    const area = field.current;
    const block = event => event.preventDefault();
    area.addEventListener('paste', block);
    area.addEventListener('drop', block);
    area.addEventListener('dragover', block);
    return () => {
      area.removeEventListener('paste', block);
      area.removeEventListener('drop', block);
      area.removeEventListener('dragover', block);
    };
  }, []);

  function shortcut(event) {
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'v') {
      event.preventDefault();
      paste();
    }
  }

  return <>
    <div className="account-field" ref={field} onKeyDown={shortcut}>
      <h3>充值账号 <small>模拟 Session</small></h3>
      {confirmed ? <div className="example-account confirmed">
        <span><Icon name="check" />{exampleAccount}</span>
        <button type="button" onClick={clear}>重新填写</button>
      </div> : <div className={'example-account ' + stage}>
        <div className="session-bar">
          <span><Icon name="person" size={16} />获取账号信息</span>
          <button type="button" className="session-get" ref={empty ? nextAction : null}
            disabled={showData} aria-describedby="account-hint" onClick={getExample}>
            去复制 <Icon name="external" size={15} />
          </button>
          <button type="button" className="session-paste" ref={copied ? nextAction : null}
            disabled={!copied} aria-describedby="account-hint" onClick={paste}>粘贴</button>
        </div>
        {!showData && <div className="example-source">
          <a href={exampleUrl} target="_blank" rel="noopener noreferrer" title="查看本地示例" onClick={event => { event.preventDefault(); getExample(); }}>
            <Icon name="external" size={16} /><span>{exampleUrl}</span>
          </a>
        </div>}
        <div className="session-value" role="group" aria-label="示例 Session 粘贴区" tabIndex={0}>
          {showData ? <pre>{exampleSession}</pre> : <span>{copied
            ? '点击「粘贴」将示例 Session 放入此处'
            : '请先点击「去复制」，获取示例 Session'}</span>}
        </div>
      </div>}
      <p id="account-hint" role="status" className={error ? 'error' : empty || busy ? 'hint' : 'verified hint'}>
        {error || hints[stage]}
      </p>
      {!confirmed && <div className="account-actions">
        <button type="button" className="clear-example" disabled={empty} onClick={clear}>清空</button>
        <button type="button" className="verify-account" ref={showData ? nextAction : null}
          aria-haspopup="dialog" aria-describedby="account-hint" disabled={!canVerify} onClick={onVerify}>
          {stage === 'checking' ? <><span className="spinner" />验证中</>
            : stage === 'passed' ? <><Icon name="check" size={16} />模拟验证成功</>
            : <>验证账号信息 <Icon name="arrow" size={16} /></>}
        </button>
      </div>}
    </div>
    {source && <SessionSource target={source} copied={copied}
      onCopy={() => change('copy')} onReturn={returnToCheckout} />}
  </>;
}
