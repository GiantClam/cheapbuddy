import { useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { exampleSession } from './account.js';
import { Icon } from './shared.jsx';
import styles from './sessionSource.css?inline';

// Render the same local view in a fresh tab or, if popups are blocked, in checkout.
// No page navigation, storage, third-party origin or cross-window messaging is needed.
export function openSessionSource() {
  const tab = window.open('', '_blank');
  if (!tab || tab.closed) return document;
  tab.opener = null;
  const doc = tab.document;
  doc.title = '示例 Session · CheapBuddy';
  doc.documentElement.lang = 'zh-CN';
  const meta = doc.createElement('meta');
  meta.name = 'viewport';
  meta.content = 'width=device-width, initial-scale=1';
  doc.head.append(meta);
  return doc;
}

export function SessionSource({ target, copied, onCopy, onReturn }) {
  const dialog = useRef(null);
  const data = useRef(null);

  function selectAll() {
    target.getSelection()?.selectAllChildren(data.current);
  }

  function copy() {
    selectAll();
    onCopy();
  }

  function shortcut(event) {
    if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
    const key = event.key.toLowerCase();
    if (key !== 'a' && key !== 'c') return;
    event.preventDefault();
    if (key === 'a') selectAll();
    else copy();
  }

  useLayoutEffect(() => {
    const sheet = dialog.current;
    const tab = target.defaultView;
    sheet.showModal();
    // A native copy menu must never replace the user's system clipboard.
    const block = event => event.preventDefault();
    sheet.addEventListener('copy', block);
    sheet.addEventListener('cut', block);
    if (tab !== window) {
      tab.addEventListener('pagehide', onReturn);
      window.addEventListener('pagehide', closeTab);
    }

    function closeTab() {
      // Leave a tab alone if the visitor navigated it away from our document.
      if (tab !== window && target.defaultView === tab && !tab.closed) tab.close();
    }
    return () => {
      sheet.removeEventListener('copy', block);
      sheet.removeEventListener('cut', block);
      window.removeEventListener('pagehide', closeTab);
      if (target.defaultView === tab) tab.removeEventListener('pagehide', onReturn);
      sheet.close();
      closeTab();
    };
  }, [target, onReturn]);

  return createPortal(<>
    <style>{styles}</style>
    <dialog ref={dialog} className="session-sheet" aria-labelledby="session-title"
      onKeyDown={shortcut} onCancel={event => { event.preventDefault(); onReturn(); }}>
      <div className="session-brand"><span><Icon name="code" size={20} />cheap<b>buddy</b></span><small>本地演示</small></div>
      <h2 id="session-title">获取账号信息</h2>
      <p>复制这段示例 Session，返回结账页粘贴并验证。</p>
      <div className="session-file">
        <div><span>示例 Session</span><button type="button" onClick={selectAll}><Icon name="select" size={16} />全选</button></div>
        <pre ref={data}>{exampleSession}</pre>
      </div>
      <p role="status" className={copied ? 'is-copied' : ''}>
        {copied ? '示例已复制，请返回结账页点击「粘贴」。' : '可用 Ctrl / ⌘ + A 全选，Ctrl / ⌘ + C 复制。'}
      </p>
      <div className="session-controls">
        <button type="button" onClick={copy} className={copied ? '' : 'current'}>
          <Icon name={copied ? 'check' : 'copy'} size={17} />{copied ? '已复制示例' : '复制示例'}
        </button>
        <button type="button" onClick={onReturn} className={copied ? 'current' : ''}>
          返回结账页 <Icon name="arrow" size={17} />
        </button>
      </div>
      <p className="session-private"><Icon name="shield" size={16} />仅模拟复制，不读写系统剪贴板。请勿提供真实 Session。</p>
    </dialog>
  </>, target.body);
}
