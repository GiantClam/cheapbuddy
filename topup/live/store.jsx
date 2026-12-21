import { Fragment, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { mainCustomer, topupEnabled } from '../../src/main-customer.js';
import { ContactImage, Dialog, Faq, Icon, Steps, officialPro, useInitialAnchor } from '../ui.jsx';
import heroArtwork from '../assets/four-passes.webp';
import { Page, Support, demo, en, root, t, url, useQuotes } from './ui.jsx';
import { oneParam, quotePrice } from './catalog.js';
import { proLabels } from '../tiers.js';
import { PlanPass } from './plan-pass.jsx';
import { PlanEmblem } from './plan-emblem.jsx';
import { alternatives, audiences, monthly, planQuestions, plans, steps, support } from './content.js';
import '../intro.css';
import '../pro.css';
import './store.css';

function label(quote, status) {
  if (quote) return quotePrice(quote);
  return status === 'loading' ? '···' : t('暂未报价', 'No quote');
}

function QuoteNotice({ catalog }) {
  if (catalog.status === 'ready') return null;
  return <div className="quote-notice" role="status">
    <Icon name="shield" />
    <span>{catalog.status === 'loading' ? t('正在获取报价…', 'Checking prices…')
      : catalog.status === 'empty' ? t('当前未开放收款。可以咨询客服，或先模拟体验。', 'Checkout is currently closed. Contact support or try the demo.')
        : t('暂时无法获取报价，收款已暂停。', 'Prices are temporarily unavailable. Checkout is paused.')}</span>
    {topupEnabled && catalog.status !== 'loading' && <button onClick={catalog.reload}><Icon name="retry" size={15} />{t('刷新报价', 'Refresh prices')}</button>}
  </div>;
}

function Purchase({ plan, quote, status }) {
  return <div className="purchase" data-plan={plan.id}>
    <div aria-live="polite" aria-atomic="true">
      <small>{quote ? t('合计 · 1 个月 · 手续费 ¥0', '1 month · $0 fees') : t('暂不可下单', 'Checkout unavailable')}</small>
      <strong>{label(quote, status)}</strong>
    </div>
    {quote ? <a href={url('checkout', { plan: plan.id })} className="btn primary">{t('立即购买', 'Buy now')} <Icon name="arrow" /></a> :
      <Support title={plan.name + t(' 价格咨询', ' pricing')} />}
  </div>;
}

function Hero({ catalog }) {
  const lowest = Object.values(catalog.quotes).sort((a, b) => a.amount_minor - b.amount_minor)[0];
  return <section className="hero wrap">
    <div className="hero-copy">
      <div className="release-line"><span>{t('新模型上线', 'New release')}</span>{t('ChatGPT 订阅代充', 'ChatGPT subscriptions')}</div>
      <h1 className="hero-title">GPT-6.3 <em>Astra</em></h1>
      <div className="astra-deal">
        <strong>{t('Plus 与 Pro 均可体验', 'On Plus and Pro')}</strong>
        {lowest && <span className="starting-price">{en && <small>from </small>}{quotePrice(lowest)}<small>{t('/月起', '/mo')}</small></span>}
      </div>
      <div className="hero-art" aria-hidden="true">
        <img src={heroArtwork} alt="" width="1536" height="1024" fetchPriority="high" />
      </div>
      <div className="hero-actions">
        <a href="#plans" className="btn primary">{lowest ? t('立即下单', 'Order now') : t('选择套餐', 'View plans')} <Icon name="arrow" /></a>
        <a href="#compare" className="btn">{t('对比权益', 'Compare plans')} <Icon name="down" size={16} /></a>
      </div>
    </div>
  </section>;
}

function PlanGrid({ catalog, current, setSelected }) {
  const summary = useRef(null);
  const grid = useRef(null);
  useEffect(() => {
    // Start each pass when it scrolls into view and resume without replaying its entrance.
    const passes = grid.current.querySelectorAll('.plan-pass');
    if (!window.IntersectionObserver) {
      passes.forEach(pass => pass.setAttribute('data-visible', ''));
      return;
    }
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) entry.target.toggleAttribute('data-visible', entry.isIntersecting);
    });
    passes.forEach(pass => observer.observe(pass));
    return () => observer.disconnect();
  }, []);
  function choose(p) {
    setSelected(p);
    requestAnimationFrame(() => summary.current?.scrollIntoView({ block: 'nearest' }));
  }
  return <div className="plan-grid" ref={grid}>
    {plans.map(plan => {
      const quote = catalog.quotes[plan.id];
      const active = current.id === plan.id;
      return <Fragment key={plan.id}>
        <article className="plan" id={plan.id} data-plan={plan.id} aria-label={plan.name} onClick={event => {
          if (event.target.closest('button')) return;
          const button = event.currentTarget.querySelector('button');
          button.focus({ preventScroll: true });
          button.click();
        }}>
          <PlanPass name={plan.name} />
          <div className="plan-head">
            <h3>{plan.name}</h3>
            {proLabels[plan.id] && <small className="tier-tag">{proLabels[plan.id]}</small>}
          </div>
          <p>{plan.intro}</p>
          <div className={'price' + (quote ? '' : ' unquoted')}>
            <b>{label(quote, catalog.status)}</b>{quote && t(' / 月', ' / mo')}
          </div>
          <ul>
            {plan.features.map(feature => <li key={feature}><Icon name="check" size={16} />{feature}</li>)}
            <li className="skydive-feature">
              {plan.id === 'plus'
                ? <><span aria-hidden="true">−</span>{t('暂不支持 Skydive', 'No Skydive access')}</>
                : <><Icon name="check" size={16} />Skydive {plan.id === 'pro500' ? 'Fastest' : t('默认速度', 'Default')}</>}
            </li>
          </ul>
          <button className="btn" type="button" aria-pressed={active} onClick={() => choose(plan)}>
            {t('选择 ', 'Select ')}{plan.name} <Icon name={active ? 'check' : 'arrow'} size={16} />
          </button>
        </article>
        {active && <section className="selected-plan" data-plan={plan.id} ref={summary} aria-label={t('所选套餐', 'Selected plan')}>
          <h3><Icon name="bill" />{t('订单合计', 'Order total')}</h3>
          <div className="chosen">
            <PlanEmblem plan={plan.id} animated />
            <div><strong>ChatGPT {plan.name}</strong><p>{quote ? t('支付宝 · 人民币', 'Stripe · USD') : monthly}</p></div>
          </div>
          <Purchase plan={plan} quote={quote} status={catalog.status} />
        </section>}
      </Fragment>;
    })}
  </div>;
}

function Alternative({ item: [icon, name, summary, text, href] }) {
  const dialog = useRef(null);
  const [contact, setContact] = useState(false);
  return <div>
    <button className="alternative" aria-haspopup="dialog" onClick={() => { setContact(false); dialog.current.showModal(); }}>
      <Icon name={icon} size={23} />
      <span><strong>{name}</strong><small>{summary}</small></span>
      <span>{t('了解详情', 'Learn more')} <Icon name="arrow" size={16} /></span>
    </button>
    <Dialog title={name} dialogRef={dialog} closeLabel={t('关闭', 'Close')} className="option-guide">
      {contact ? <ContactImage en={en} /> : <>
        <p className="guide-list">{text}</p>
        <a href={href} rel="noopener noreferrer" target="_blank" className="official-link">
          {icon === 'person' ? t('前往 ChatGPT 注册', 'Sign up at ChatGPT') : t('查看官方说明', 'View official details')}<Icon name="external" size={16} />
        </a>
      </>}
      {icon !== 'person' && <button className="btn" aria-expanded={contact} onClick={() => setContact(!contact)}>
        {contact ? t('返回说明', 'Back to details') : support}<Icon name={contact ? 'back' : 'chat'} />
      </button>}
    </Dialog>
  </div>;
}

const guideLinks = [
  ['GPT-6.3 Astra', 'https://openai.com/index/introducing-gpt-6-3-astra/'],
  ['Skydive', 'https://help.openai.com/en/articles/20001745-using-skydive-on-your-mac'],
  [t('Pro 档位', 'Pro tiers'), officialPro],
];

function Comparison({ catalog, current }) {
  const rows = [
    [t('月度价格', 'Price / month'), p => label(catalog.quotes[p.id], catalog.status)],
    [t('适用场景', 'Best for'), p => p.workload],
    ['GPT-6.3 Astra', () => t('支持', 'Included')],
    ['Skydive', p => p.skydive],
    [t('用量', 'Usage'), p => p.usage],
    [t('模型超高速模式', 'Ultrafast models'), p => p.speed],
    [t('支付方式', 'Payment'), p => catalog.quotes[p.id] ? t('支付宝', 'Stripe') : support],
  ];
  return <section className="comparison wrap" id="compare">
    <div className="section-heading">
      <h2>{t('四档权益对比', 'Compare all plans')}</h2>
      <a href="#plans" className="source">{t('返回选购', 'Back to plans')} <Icon name="arrow" size={16} /></a>
    </div>
    <div className="comparison-table">
      <table aria-label={t('四档套餐权益', 'Plan benefits')}>
        <thead><tr><th scope="col">{t('对比项', 'Feature')}</th>{plans.map(p =>
          <th key={p.id} data-plan={p.id} data-selected={current === p} scope="col">
            {p.name} {proLabels[p.id] && <small>{proLabels[p.id]}</small>}
          </th>)}</tr></thead>
        <tbody>{rows.map(([name, value]) => <tr key={name}>
          <th scope="row">{name}</th>
          {plans.map(p => <td key={p.id} data-plan={p.id} data-selected={current === p}>{value(p)}</td>)}
        </tr>)}</tbody>
      </table>
      <div className="benefit-notes">
        <p><b>GPT-6.3 Astra</b>{t('正在向 Plus 和 Pro 用户分批开放。付款后由管理员手动办理，具体模型以你的账号显示为准。', 'Rollout is gradual for Plus and Pro. An administrator processes paid orders manually. Check your account for model availability.')}</p>
        <p><b>Skydive</b>{t('需要 macOS 26 或更高版本。Plus 暂不支持。三档 Pro 在欧洲经济区、英国和瑞士以外的支持地区可用。仅 Pro 500 可选 Fastest，消耗共享用量更快。', 'Requires macOS 26 or later. Available on Pro in supported regions outside the EEA, UK and Switzerland. Plus is excluded. Only Pro 500 offers Fastest, which uses your shared allowance faster.')}</p>
        <p>{t('5x、20x、50x 是套餐标识。Pro 的每周用量由 ChatGPT、Codex 和 Skydive 共享，具体额度与重置时间请在账号内查看。', '5x, 20x and 50x are tier labels. On Pro, ChatGPT, Codex and Skydive share a weekly allowance. Check your account for limits and reset times.')}</p>
        <div>{t('OpenAI 官方说明', 'OpenAI guides')}{guideLinks.map(([name, link]) =>
          <a key={name} className="source" href={link} target="_blank" rel="noopener noreferrer">{name}<Icon name="external" size={14} /></a>)}
        </div>
      </div>
    </div>
    <div className="plan-example" data-plan={current.id}>
      <h3><Icon name="bolt" size={17} />{current.name} · {t('选购示例', 'Example')}</h3>
      <p>{current.example}</p>
    </div>
  </section>;
}

function Store() {
  useInitialAnchor();
  const catalog = useQuotes();
  const [selected, setSelected] = useState(() => {
    const hash = location.hash.slice(1);
    const query = oneParam(new URLSearchParams(location.search), 'plan');
    return plans.find(p => p.id === hash) ?? plans.find(p => p.id === query);
  });
  const current = selected ?? plans.find(p => catalog.quotes[p.id]) ?? plans[0];
  return <Page selectedPlan={selected?.id}>
    <main className="storefront">
      <Hero catalog={catalog} />
      <section className="plans wrap" id="plans">
        <div className="section-heading"><h2>{t('选择套餐', 'Choose a plan')}</h2><span>{t('人民币', 'USD')} · {monthly}</span></div>
        <QuoteNotice catalog={catalog} />
        <PlanGrid catalog={catalog} current={current} setSelected={setSelected} />
        <div className="plan-assist">
          <p className="note"><Icon name="shield" size={16} />{t('付款后由管理员手动办理。订阅代充不增加 API 余额。', 'Paid orders are processed manually. API credit is separate.')}</p>
          <a href="#compare">{t('查看权益与使用条件', 'Benefits and eligibility')} <Icon name="down" size={16} /></a>
        </div>
      </section>
      <Comparison catalog={catalog} current={current} />
      <section className="audiences wrap">
        <div className="section-heading"><h2>{t('按用途选套餐', 'Which plan fits?')}</h2></div>
        <div className="use-grid">{audiences.map(([icon, name, body]) => <article key={name}>
          <Icon name={icon} size={25} /><div><h3>{name}</h3><p>{body}</p></div>
        </article>)}</div>
      </section>
      <section className="more-options wrap" id="options">
        <div className="section-heading"><h2>{t('其他选择', 'Other options')}</h2><span>{t('使用指南与咨询', 'Guides and support')}</span></div>
        <div className="alternative-grid">{alternatives.map(item => <Alternative key={item[0]} item={item} />)}</div>
      </section>
      <Steps items={steps} title={t('办理流程', 'How it works')} />
      {topupEnabled && <div className="order-guide wrap">
        <Icon name="bill" size={24} />
        <div><h3>{t('已下单？查看办理状态', 'Already ordered?')}</h3>
          <p>{t('登录原 CheapBuddy 账号查看本单。网络异常请先查原单，避免重复付款。', 'Sign in with the account you used to order. Check the original order before retrying.')}</p></div>
        <a href={url('orders')} className="btn">{t('查看代充订单', 'My orders')} <Icon name="arrow" /></a>
      </div>}
      <Faq title={t('常见问题', 'FAQ')} back="#plans" backLabel={t('返回选购', 'Back to plans')} questions={planQuestions} />
      <p className="wrap demo-link"><a href={demo}>{t('仅想了解流程？进入模拟体验，不会扣款', 'Try the demo in Chinese. No payment will be taken.')} <Icon name="arrow" size={16} /></a></p>
    </main>
  </Page>;
}

Promise.resolve(mainCustomer?.start()).then(() => createRoot(root).render(<Store />));
