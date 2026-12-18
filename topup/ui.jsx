import { useId, useLayoutEffect } from 'react';
import './shared.css';

export function Dialog({ dialogRef, title, className = '', closeLabel = '关闭', children }) {
  const titleId = useId();
  return <dialog ref={dialogRef} className={'popup ' + className} aria-labelledby={titleId}>
    <button type="button" className="close-dialog" aria-label={closeLabel} onClick={() => dialogRef.current.close()}>
      <Icon name="cross" size={20} />
    </button>
    <h2 id={titleId}>{title}</h2>
    {children}
  </dialog>;
}

const paths = {
  copy: 'M8 8h12v13H8zM4 16H3V3h12v1',
  select: 'M3 7V4h4m10 0h4v3M3 17v3h4m10 0h4v-3M7 12h10m-8-2v4m6-4v4',
  hourglass: 'M5 3h14M5 21h14M7 3v3c0 3 2 4 5 6 3-2 5-3 5-6V3M7 21v-3c0-3 2-4 5-6 3 2 5 3 5 6v3M9 19l3-3 3 3M9 7h6',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 7v5l3 2',
  bill: 'M5 3h14v18l-3.5-2-3.5 2-3.5-2L5 21ZM9 8h6m-6 5h4',
  person: 'M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21v-2a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v2',
  code: 'm7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16',
  bolt: 'M14 2 4 14h7l-1 8 10-12h-7Z',
  team: 'M12 21V3H4v18m8-13h8v13M2 21h20M8 7v1m0 4v1m0 4v1m8-6v1m0 4v1',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 6 6',
  pen: 'm4 15 12-12 5 5-12 12-6 1Zm9-9 5 5',
  flow: 'M3 4h6v6H3zm12 10h6v6h-6zM6 10v7h9M9 7h9v7',
  external: 'M6 18 18 6M7 6h11v11',
  mail: 'M3 5h18v14H3zM3 6l9 7 9-7',
  back: 'M20 12H4m6-6-6 6 6 6',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  down: 'M6 9l6 6 6-6',
  check: 'M5 12l4.5 4.5L19 7',
  chat: 'M21 11a9 9 0 0 1-13 8l-5 1.5 1.5-5A9 9 0 1 1 21 11Z M8 11h.1m3.9 0h.1m3.9 0h.1',
  shield: 'M12 3 20 6v5c0 5-3.4 8.7-8 10-4.6-1.3-8-5-8-10V6z M8.5 12l2.2 2.2 4.8-4.8',
  cross: 'm6 6 12 12M18 6 6 18',
  alert: 'M12 5v9m0 4v.5',
  retry: 'M3 4v6h6 M4 10a8.5 8.5 0 1 1 1 7',
};

export function Icon({ name, size = 18 }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={paths[name]} />
  </svg>;
}

export function Crystal() {
  return <svg className="crystal" viewBox="0 0 52 52" aria-hidden="true">
    <path fill="var(--tone)" d="M26 1 33 19 51 26 33 33 26 51 19 33 1 26 19 19Z" />
    <path fill="var(--tint)" d="M26 1 26 26 1 26 19 19ZM26 51 26 26 51 26 33 33Z" />
    <path fill="white" d="M26 1 26 26 19 19ZM51 26 26 26 33 19ZM26 51 26 26 33 33ZM1 26 26 26 19 33Z" opacity=".8" />
  </svg>;
}

export const officialPlans = 'https://chatgpt.com/pricing/';
export const officialPro = 'https://help.openai.com/en/articles/9793128-about-chatgpt-pro-tiers';

export function useInitialAnchor() {
  // On direct visits the browser may look for the section before React mounts it.
  useLayoutEffect(() => {
    const anchor = window.location.hash.slice(1);
    if (anchor) document.getElementById(anchor)?.scrollIntoView({ behavior: 'instant' });
  }, []);
}

export function ContactImage({ en = false }) {
  return <div className="contact-image">
    <p>{en ? 'Scan with WeChat to contact CheapBuddy support.' : '用微信扫码联系 CheapBuddy 客服'}</p>
    <img src="/wechat-contact-qr.png" width="670" height="663" loading="lazy" alt={en ? 'CheapBuddy WeChat contact code' : 'CheapBuddy 微信联系二维码'} />
    <p>{en ? 'For support only. No payment is required.' : '此二维码仅供联系，无需付款。'}</p>
  </div>;
}

export function Steps({ title = '办理流程', items }) {
  return <section className="steps wrap" id="steps">
    <h2>{title}</h2>
    <ol>{items.map(([label, body], index) => <li key={label}>
      <span>0{index + 1}</span>
      <h3>{label}</h3>
      <p>{body}</p>
    </li>)}</ol>
  </section>;
}

export function Faq({ title = '常见问题', back = '#plans', backLabel = '返回选购', questions }) {
  return <section className="faq wrap" id="faq">
    <div><h2>{title}</h2><a href={back}>{backLabel} <Icon name="arrow" size={16} /></a></div>
    <div>{questions.map(([question, answer]) => <details key={question}>
      <summary>{question}<Icon name="down" /></summary>
      <p>{answer}</p>
    </details>)}</div>
  </section>;
}
