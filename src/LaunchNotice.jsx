import { useEffect, useRef, useState } from 'react';
import { shouldShowLaunchNotice } from './announcements.js';
import { isModelRecentlyLaunched } from './models.js';
import './launch-notice.css';

const dismissalKey = 'cheapbuddy_dismissed_launch';

export function LaunchNotice({ promotion, model, language, t }) {
  const dialog = useRef(null);
  const [visible, setVisible] = useState(() => {
    if (!isModelRecentlyLaunched(model)) return false;
    try {
      return shouldShowLaunchNotice(promotion, window.location, localStorage.getItem(dismissalKey));
    } catch {
      // Avoid interrupting every visit when browser storage is unavailable.
      return false;
    }
  });

  useEffect(() => {
    const element = dialog.current;
    if (!visible || !element?.showModal) return;
    element.showModal();
    return () => element.close();
  }, [visible]);

  function dismiss() {
    setVisible(false);
    try {
      localStorage.setItem(dismissalKey, promotion.id);
    } catch {
      // A storage policy change should never prevent dismissal.
    }
  }

  if (!visible) return null;
  const zh = language === 'zh';
  return <dialog className="launch-notice" ref={dialog} aria-labelledby="launch-heading"
    onCancel={dismiss} onClick={(event) => { if (event.target === event.currentTarget) dismiss(); }}>
    <div className="launch-content">
      <button className="launch-close" type="button" onClick={dismiss} aria-label={t('close')}>×</button>
      <span className="launch-kicker">CHEAPBUDDY / {zh ? '模型更新' : 'MODEL UPDATE'}</span>
      <h2 id="launch-heading">Gemini Helium<br /><em>{zh ? '现已上线' : 'is live'}</em></h2>
      <p>{t('homepagePromotionSalePrices')}</p>
      <div className="launch-rates">
        <code>{model.id}</code>
        <span>{zh ? '每百万 Token' : 'Per million tokens'}</span>
        <div>{t('input')} <b>{model.retailInput}</b></div>
        <div>{t('output')} <b>{model.retailOutput}</b></div>
      </div>
      <div className="launch-actions">
        <a className="button button-primary" href="/blog/gemini-helium" onClick={dismiss}>{t('heliumGuideLink')} ↗</a>
        <button type="button" className="button button-ghost" onClick={dismiss}>{zh ? '知道了' : 'Got it'}</button>
      </div>
    </div>
  </dialog>;
}
