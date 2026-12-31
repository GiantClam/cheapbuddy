import { memo } from 'react';

const paths = {
  film: 'M4 5h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Zm12 5 6-4v12l-6-4',
  image: 'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm-2 14 5-5 4 4 4-5 5 5M9 8a1 1 0 1 1-2 0 1 1 0 1 1 2 0',
  audio: 'M3 10v4m4-8v12m5-15v18m5-14v10m4-7v4',
  plus: 'M12 5v14M5 12h14',
  close: 'M6 6l12 12M6 18 18 6',
  history: 'M3 11a9 9 0 1 1 2 7M3 5v6h6m3-4v5l3 2',
  refresh: 'M20 9a8.5 8.5 0 0 0-15-2L3 10m0-6v6h6m-5 5a8.5 8.5 0 0 0 15 2l2-3m0 6v-6h-6',
  arrow: 'M4 12h16m-7-7 7 7-7 7',
  download: 'M12 3v12m-5-5 5 5 5-5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4',
  upload: 'M12 15V3m-5 5 5-5 5 5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4',
  wallet: 'M20 7H5a2 2 0 1 1 0-4h12v4M3 5v13a2 2 0 0 0 2 2h15V7m1 4h-5a2.5 2.5 0 1 0 0 5h5Z',
  down: 'M6 9l6 6 6-6',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2',
  frame: 'M3 6h18v12H3z',
  layers: 'm12 3 10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5',
  info: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 11v5m0-9v.2',
  sparkle: 'M10 4c1.2 6.2 2.6 7.8 9 9-6.4 1.2-7.8 2.8-9 9-1.2-6.2-2.6-7.8-9-9 6.4-1.2 7.8-2.8 9-9ZM19 2v6m-3-3h6',
  bookmark: 'M6 3h12v18l-6-4-6 4V3Z',
  trash: 'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7',
};
export function Icon({ name, size = 17, className }) {
  return <svg aria-hidden="true" className={className} width={size} height={size} viewBox="0 0 24 24"
    fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    <path d={paths[name]} />
  </svg>;
}

export function Header({ t, balance, changeLanguage }) {
  return <header className="studio-bar"><div>
    <a className="logo" href="/" aria-label={t('返回首页', 'Home')}>
      <span className="logo-mark"><span /><span /><span /></span>
      <span>cheap<span className="logo-accent">buddy</span><small>.cc</small></span>
    </a>
    <h1>{t('AI 创作', 'AI Studio')}</h1>
    <div className="studio-actions">
      {balance && <a href="/#account" className="studio-balance" title={t('账户概览', 'Account')}>
        <Icon name="wallet" /><span>{t('余额', 'Balance')}</span><strong>{balance}</strong>
      </a>}
      <button className="studio-language" onClick={changeLanguage}>{t('EN', '中文')}</button>
      <a className="home-link" href="/"><Icon name="arrow" />{t('返回首页', 'Home')}</a>
    </div>
  </div></header>;
}

// Lightweight vector landscape for an empty preview. No example is presented as a user's work.
export const Landscape = memo(function Landscape() {
  return <svg aria-hidden="true" className="landscape" viewBox="0 0 1000 390" preserveAspectRatio="none">
    <defs>
      <linearGradient id="ribbon" x2="1" y2="0">
        <stop stopColor="#65fbd2"/><stop offset=".44" stopColor="#2edbb4" stopOpacity=".28"/>
        <stop offset=".7" stopColor="#62c4fe" stopOpacity=".64"/><stop offset="1" stopColor="#86a3ff"/>
      </linearGradient>
      <pattern id="stars" width="24" height="24" patternUnits="userSpaceOnUse">
        <circle cx="12" cy="12" r=".75" fill="#9af2ff" opacity=".21"/>
      </pattern>
    </defs>
    <rect width="100%" height="100%" fill="url(#stars)"/>
    {Array.from({ length: 36 }, (_, i) => <path key={i}
      d={`M-20 ${154 + i*5} C165 ${85 + i*12} 190 ${375 - i*4} 450 ${322 + i*1.5} S790 ${70 + i*11} 1030 ${206 - i*2}`}
      stroke="url(#ribbon)" fill="none" opacity={0.45 - i*0.009} strokeWidth=".85" />)}
    {Array.from({ length: 24 }, (_, i) => <path key={i}
      d={`M-20 ${208 + i*4} Q145 ${345 - i*5} 305 ${309 + i*3} T660 ${303 + i*4} T1020 ${265 - i*4}`}
      stroke="url(#ribbon)" fill="none" opacity=".17" strokeWidth=".8"/>)}
  </svg>;
});
