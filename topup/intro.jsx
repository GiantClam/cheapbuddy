import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ContactImage, Faq, Purchase, Steps, officialPlans, officialPro, useInitialAnchor } from './selection.jsx';
import { createRoot } from 'react-dom/client';
import { Crystal } from './ui.jsx';
import { Dialog, Header, Footer, Icon } from './shared.jsx';
import heroArtwork from './assets/four-passes.webp';
import { plans, pricedPlan, priceText } from './plans.js';
import { proLabels } from './tiers.js';
import './intro.css';

const steps = [
  ['选套餐，看合计', '选择四档套餐中的一档，核对月度合计后点「立即购买」。'],
  ['验证示例账号', '点「去复制」获取示例 Session，复制后返回结账页。点「粘贴」再验证，核对邮箱、套餐和金额后点「确认此账号」。'],
  ['模拟支付，查看本单', '回到结账页，同意购买须知后点「立即购买」。模拟支付成功后可点「查看订单」，5 秒后自动进入详情。'],
];

const questions = [
  ['我该选 Plus 还是 Pro？', '日常写作、整理资料和轻量编程可以从 Plus 开始。经常用 Codex 开发、分析长文档或做深度研究，可以再按用量比较三档 Pro。'],
  ['Pro 100、Pro 200 和 Pro 500 怎么选？', '日常开发可以从 Pro 100 开始。如果经常用到上限，可考虑 Pro 200。多项目并行、长期高强度使用的用户可以了解 Pro 500。具体模型、功能和额度以 ChatGPT 账户显示为准。'],
  ['Pro 500 可以下单吗？', '可以。选择 Pro 500 并点「立即购买」，即可用内置示例体验下单、付款和查看进度。全程不扣款、不开通会员。'],
  ['订阅代充会增加 CheapBuddy 的 API 余额吗？', '不会。ChatGPT 个人订阅和 CheapBuddy 的 API 钱包分开管理。需要给 API 钱包充值时，请返回首页，使用原有的余额充值入口。'],
  ['需要提供 ChatGPT 账号或密码吗？', '无需登录。结账页只使用内置示例账号，不需要输入任何个人信息。'],
  ['没有海外银行卡，能体验下单吗？', '可以。本页仅模拟支付宝付款，手续费为 ¥0。无需绑定银行卡、登录支付应用或扫描付款码。'],
  ['验证时显示的账号不是我的，怎么办？', '仅演示内置的虚构资料。点「去复制」获取示例 Session，复制后返回、粘贴并验证。操作不会读写系统剪贴板，请勿提供真实 Session。'],
  ['模拟支付失败了，怎么重试或退款？', '建单后 2 小时内，点「重试支付」可以继续使用同一笔订单。重试不会延长付款期限。超时后需要重新下单。演示不会实际扣款，无需退款。'],
  ['如何查看订单和办理结果？', '点「立即购买」提交订单后，收银台会显示本单状态。支付成功可点「查看订单」立即进入详情，也可等 5 秒自动进入。进入后显示充值进度，8 秒后显示模拟完成和通知预览。刷新或关闭页面后，本单会清空，不支持查询历史。'],
  ['Codex 额度用完怎么办？', '先在账号里查看剩余用量和重置时间。可等待用量重置，或根据个人账号支持的选项评估额外额度。频繁遇到限制时，可以到 Pro 专区比较三档。'],
  ['支付成功后会开通会员或自动续费吗？', '这里演示的是一次月度订阅流程。模拟支付不会扣款、开通会员或自动续费。你可以选择支付失败并重试，也可以取消订单。刷新支付页后，本次模拟订单会清空。'],
];

const lowest = plans.filter(plan => pricedPlan(plan.id)).sort((a, b) => a.price - b.price)[0];

function Hero() {
  return <section className="hero wrap">
    <div className="hero-copy">
      <h1>
        <span className="hero-title">ChatGPT Plus / Pro</span>
        <span className="hero-deal">
          <strong>订阅代充</strong>
          {lowest && <span className="starting-price">{priceText(lowest)}<small>/月起</small></span>}
        </span>
      </h1>
      <p>从日常写作到高频编程，四档月度套餐随你选。</p>
      <div className="hero-art" aria-hidden="true">
        <img src={heroArtwork} alt="" width="1536" height="1024" fetchPriority="high" />
      </div>
      <div className="hero-actions">
        <a href="#plans" className="btn primary">选择套餐 <Icon name="arrow" /></a>
        <a href="/topup/demo/pro/" className="btn">Pro 专区 <Icon name="arrow" size={16} /></a>
      </div>
      <div className="demo-note"><Icon name="shield" size={16} />价格仅作演示 · 不扣款，不开通会员</div>
    </div>
  </section>;
}

function PlanCard({ plan, selected, onSelect }) {
  function selectCard(event) {
    if (event.target.closest('button')) return;
    const button = event.currentTarget.querySelector('.btn');
    button.focus({ preventScroll: true });
    button.click();
  }
  return <article className="plan" id={plan.id} data-plan={plan.id} aria-label={plan.name + ' · ' + plan.audience} onClick={selectCard}>
    <div className="plan-head">
      <h3>{plan.name}</h3>
      {plan.pro ? <small className="tier-tag">{proLabels[plan.id]}</small> : <Crystal />}
    </div>
    <p>{plan.summary}</p>
    <div className="price"><b>{priceText(plan)}</b> / 月</div>
    <ul>{plan.features.map(feature => <li key={feature}><Icon name="check" size={16} />{feature}</li>)}</ul>
    <button type="button" className="btn" aria-pressed={selected} onClick={() => onSelect(plan)}>
      选择 {plan.name} <Icon name={selected ? 'check' : 'arrow'} size={17} />
    </button>
  </article>;
}

function PlanGrid() {
  const [selected, setSelected] = useState(() => pricedPlan(window.location.hash.slice(1)) ?? pricedPlan('plus'));
  const summary = useRef(null);

  // Initial selection must not move the hero. Reveal the total only after a user action.
  const interacted = useRef(false);
  useLayoutEffect(() => {
    if (interacted.current) summary.current?.scrollIntoView({ block: 'nearest' });
  }, [selected]);

  function selectPlan(plan) {
    interacted.current = true;
    if (selected === plan) summary.current?.scrollIntoView({ block: 'nearest' });
    else setSelected(plan);
  }

  return <div className="plan-grid">
    {plans.map(plan => <Fragment key={plan.id}>
      <PlanCard plan={plan} selected={selected === plan} onSelect={selectPlan} />
      {selected === plan && <section className="selected-plan" aria-label="所选套餐" data-plan={plan.id} ref={summary}>
        <h3><Icon name="bill" />订单合计</h3>
        <div className="product-art" aria-hidden="true" />
        <div className="chosen">
          <Icon name="check" size={23} />
          <div><strong>ChatGPT {plan.name}</strong><p>已选套餐 · 仅供模拟体验</p></div>
        </div>
        <Purchase plan={plan} />
      </section>}
    </Fragment>)}
  </div>;
}

const alternatives = [
  {
    name: '自主注册 ChatGPT', icon: 'person', action: '注册教程', summary: '还没有账号？从自己的账号开始',
    notes: ['打开 ChatGPT 官网，选择注册，使用你自己的邮箱或页面提供的登录方式。', '在官方页面按提示完成验证，登录后核对账号和当前套餐。请勿向他人提供验证码或密码。', '本站只演示订阅流程，不出售成品账号。无需注册即可体验模拟下单。'],
    link: 'https://chatgpt.com/', linkText: '前往 ChatGPT 官网',
  },
  {
    name: 'ChatGPT Go', icon: 'bolt', action: '了解方案', summary: '日常对话、图片创作和文件上传',
    notes: ['Go 适合希望增加消息、文件上传和图片创作用量的个人用户。', '如果经常使用复杂推理、深度研究或 Codex，可以再比较 Plus 和 Pro。Go 的价格和可用性请以账号页面为准。'],
    link: officialPlans, linkText: '对比官方方案',
  },
  {
    name: 'Codex 额度', icon: 'code', action: '用量说明', summary: '查看剩余额度，了解用完后的选择',
    notes: ['在 ChatGPT 的「设置 → 用量」查看余量和重置时间，也可在 Codex 中查看用量与账单。', '偶尔用完时可以等待重置，或在账号支持时通过官方入口购买额外额度。这里不出售兑换码，CheapBuddy API 余额也不能替代订阅用量。'],
    link: officialPro, linkText: '查看官方用量说明',
  },
  {
    name: 'ChatGPT Business', icon: 'team', action: '团队咨询', summary: '为团队选择工作区和成员管理方案',
    notes: ['Business 面向需要共享工作区、管理成员与集中计费的团队。每位成员应使用自己的账号。', '咨询前可先确定团队人数、计费周期和管理需求。不要提供成员的登录信息或内部文件。'],
    link: officialPlans, linkText: '查看官方团队方案',
  },
];

function OptionGuide({ item }) {
  const dialog = useRef(null);
  const [contact, setContact] = useState(false);
  function open() {
    setContact(false);
    dialog.current.showModal();
  }
  return <div>
    <button className="alternative" onClick={open} aria-haspopup="dialog">
      <Icon name={item.icon} size={23} />
      <span><strong>{item.name}</strong><small>{item.summary}</small></span>
      <span>{item.action} <Icon name="arrow" size={16} /></span>
    </button>
    <Dialog title={item.name} dialogRef={dialog} className="option-guide">
      {contact ? <ContactImage /> : <>
        <ol className="guide-list">{item.notes.map(note => <li key={note}>{note}</li>)}</ol>
        <a href={item.link} rel="noopener noreferrer" target="_blank" className="official-link">
          {item.linkText} <Icon name="external" size={16} />
        </a>
      </>}
      {item.icon !== 'person' && <button type="button" className="btn" aria-expanded={contact} onClick={() => setContact(!contact)}>
        {contact ? '返回说明' : '咨询客服'} <Icon name={contact ? 'back' : 'chat'} />
      </button>}
    </Dialog>
  </div>;
}

// An explicit help link opens the public contact image separately from the cashier.
function OrderContact() {
  const dialog = useRef(null);
  useEffect(() => {
    dialog.current.showModal();
  }, []);

  return <Dialog dialogRef={dialog} title="联系 CheapBuddy 客服" className="contact-dialog">
    <ContactImage />
    <p className="hint">订单仍保留在原来的结账页。请勿发送密码、验证码或登录信息。</p>
  </Dialog>;
}

function Introduction() {
  useInitialAnchor();

  return <>
    <Header />
    <main>
      <Hero />
      {window.location.hash === '#contact' && <OrderContact />}
      <section className="plans wrap" id="plans">
        <div className="section-heading">
          <h2>套餐对比</h2>
          <span>人民币演示价 · 单次 1 个月</span>
        </div>
        <PlanGrid />
        <div className="plan-assist">
          <p className="note"><Icon name="shield" size={16} />套餐权益和用量以 ChatGPT 账号显示为准。订阅代充不增加 CheapBuddy API 余额。</p>
          <a href="/topup/demo/pro/#compare">对比三档 Pro <Icon name="arrow" size={16} /></a>
        </div>
      </section>
      <section className="more-options wrap" id="options">
        <div className="section-heading"><h2>其他选择</h2><span>使用指南与咨询</span></div>
        <div className="alternative-grid">{alternatives.map(item => <OptionGuide item={item} key={item.name} />)}</div>
      </section>
      <Steps items={steps} />
      <Faq questions={questions} />
    </main>
    <Footer />
  </>;
}

createRoot(document.getElementById('root')).render(<Introduction />);
