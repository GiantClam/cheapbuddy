import { useEffect, useReducer, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Dialog, Header, Footer, Icon } from './shared.jsx';
import { checkoutUrl, planFromSearch, priceText } from './plans.js';
import { deadlineFor, demoPayment, initialState, paymentReducer, prepareOrder, processingDuration, timeLeft } from './simulation.js';
import { exampleAccount, accountReducer } from './account.js';
import { SessionField } from './sessionField.jsx';
import './checkout.css';

const plan = planFromSearch(window.location.search);
// This fragment opens the built-in example without leaving the demo.
const exampleUrl = plan && window.location.origin + window.location.pathname + window.location.search + '#example';
// The fragment identifies a view, never an order. A new document always starts at review.
if (window.location.hash === '#order') {
  window.history.replaceState(null, '', window.location.pathname + window.location.search);
}
const labels = ['核对订单', '模拟支付', '支付结果', '订单详情'];

function Progress({ stage }) {
  const step = { review: 0, pay: 1, processing: 3, complete: 3 }[stage] ?? 2;
  return <ol className="progress" aria-label="下单进度">
    {labels.map((label, index) => <li key={label} aria-current={index === step ? 'step' : undefined}
      className={index < step ? 'done' : ''}>
      <span>{index < step ? <Icon name="check" size={16} /> : index + 1}</span>{label}
    </li>)}
  </ol>;
}

function ProductHero() {
  return <div className="product-hero">
    <div className="product-art" aria-hidden="true" />
    <div className="product-caption">
      <h2>ChatGPT <span>{plan.name}</span></h2>
      <p>月度订阅 · 1 个月</p>
      <strong className="mobile-total">{priceText(plan)} <small>演示价</small></strong>
    </div>
  </div>;
}

const localDateTime = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

function OrderTime({ value }) {
  return <time dateTime={new Date(value).toISOString()}>{localDateTime.format(value)}</time>;
}

function OrderReference({ id }) {
  const number = useRef(null);
  const [selected, setSelected] = useState(false);

  function selectNumber(event) {
    event.currentTarget.focus({ preventScroll: true });
    window.getSelection().selectAllChildren(number.current);
    setSelected(true);
  }

  return <div className="bill-reference">
    <dt>模拟订单号</dt>
    <dd>
      <span ref={number} className="order-id">{id}</span>
      <button type="button" aria-label="选中订单号" title="选中订单号" onClick={selectNumber} onBlur={() => setSelected(false)}>
        <Icon name="select" size={17} />
      </button>
      {selected && <small role="status">已选中，可手动复制</small>}
    </dd>
  </div>;
}

function Support({ paid }) {
  const dialog = useRef(null);
  return <>
    <button type="button" className="support" aria-haspopup="dialog" onClick={event => {
      event.currentTarget.focus({ preventScroll: true });
      dialog.current.showModal();
    }}>
      <Icon name="chat" size={16} />帮助与客服
    </button>
    <Dialog dialogRef={dialog} title="订单帮助与客服">
      <ol className="guide-list">
        <li>{paid
          ? '本单已模拟付款。进入订单详情后，充值进度会在 8 秒内走完，完成后可查看通知预览。'
          : '本单的付款期限为 2 小时。收起示意图后可以继续支付，失败后可在有效期内重试。已超时或取消的订单需要重新下单。'}</li>
        <li>全程无需扫码或转账。模拟订单只在本页显示，刷新后无法找回。</li>
        <li>如需咨询，可在新标签页查看客服微信。不会自动发送本单信息，请勿提供登录资料。</li>
      </ol>
      <a className="btn" href="/topup/demo/#contact" target="_blank" rel="noopener noreferrer">
        查看客服微信 <Icon name="external" size={16} />
      </a>
    </Dialog>
  </>;
}

function Bill({ order, showAccount = false, accountStatus, confirmation = false }) {
  return <dl className="bill">
    {order && <>
      <OrderReference id={order.id} />
      <div className="created-at"><dt>下单时间</dt><dd><OrderTime value={order.createdAt} /></dd></div>
      {order.paidAt != null && <div className="paid-at"><dt>支付时间</dt><dd><OrderTime value={order.paidAt} /></dd></div>}
    </>}
    {(showAccount || accountStatus) && <div className="bill-account"><dt>{confirmation ? '充值账号' : '示例账号'}</dt><dd>{accountStatus || exampleAccount}</dd></div>}
    <div className="order-plan"><dt>{confirmation ? '充值产品' : '订阅套餐'}</dt><dd>ChatGPT {plan.name}</dd></div>
    {order && <div className="order-count"><dt>订阅数量</dt><dd>1 份 · 1 个月</dd></div>}
    {confirmation && <div className="bill-cycle"><dt>订阅周期</dt><dd>1 个月 · 自助充值</dd></div>}
    <div><dt>支付方式</dt><dd>{demoPayment.name}</dd></div>
    <div><dt>套餐月价</dt><dd>{priceText(plan)}</dd></div>
    <div><dt>手续费</dt><dd>¥0</dd></div>
    <div className="total"><dt>模拟支付合计</dt><dd>{priceText(plan)}</dd></div>
  </dl>;
}

function PaymentMethod() {
  return <dl className="demo-method">
    <dt>模拟支付方式</dt>
    <dd><span className="channel-mark" aria-hidden="true">支</span>{demoPayment.name}</dd>
  </dl>;
}

function Notice({ dialog }) {
  return <Dialog dialogRef={dialog} title="购买须知">
    <ol className="guide-list">
      <li>这里演示一次月度订阅。不会扣款、开通会员或自动续费。</li>
      <li>仅模拟复制和粘贴内置示例 Session，不使用真实登录信息。核对后点击「确认此账号」，回到结账页点击「立即购买」才会生成模拟订单。</li>
      <li>本页模拟支付宝付款，手续费 ¥0。无需扫码或打开支付应用。</li>
      <li>付款期限为 2 小时。失败后可在时限内重试，超时需重新下单。</li>
      <li>模拟付款成功后可立即查看，5 秒后自动进入本单详情。进入详情 8 秒后显示模拟完成。</li>
      <li>订单与通知预览仅在本页有效，刷新即清空。CheapBuddy 账户和 API 余额不受影响。</li>
    </ol>
    <button className="btn primary" type="button" onClick={() => dialog.current.close()}>我知道了</button>
  </Dialog>;
}

function ReviewForm({ dispatch }) {
  const accountAction = useRef(null);
  const consent = useRef(null);
  const notice = useRef(null);
  const confirm = useRef(null);
  const [errors, setErrors] = useState({});
  const [account, dispatchAccount] = useReducer(accountReducer, 'empty');
  const confirmed = account === 'confirmed';
  const busy = account === 'checking' || account === 'passed';
  const accountStatus = { empty: '待获取', copied: '待粘贴' }[account] || '待核对';

  function showConfirmation() {
    // Safari does not focus a button on pointer activation.
    accountAction.current.focus({ preventScroll: true });
    confirm.current.showModal();
  }

  // Each phase owns its timer. Clearing the example cancels the pending step.
  useEffect(() => {
    if (account === 'ready') {
      showConfirmation();
      return;
    }
    if (account !== 'checking' && account !== 'passed') return;
    const checking = account === 'checking';
    const timer = setTimeout(() => dispatchAccount(checking ? 'pass' : 'review'), checking ? 800 : 450);
    return () => clearTimeout(timer);
  }, [account]);

  function updateAccount(event) {
    dispatchAccount(event);
    setErrors(current => ({ ...current, verified: null }));
  }

  function confirmAccount() {
    confirm.current.close();
    updateAccount('confirm');
    consent.current.focus();
  }

  function submit(event) {
    event.preventDefault();
    if (busy) return;
    const result = prepareOrder(plan, { verified: confirmed, accepted: consent.current.checked });
    if (result.errors) {
      if (account === 'empty') result.errors.verified = '请先点击「去复制」获取示例 Session';
      if (account === 'copied') result.errors.verified = '请先粘贴示例 Session，再验证账号信息';
      setErrors(result.errors);
      if (result.errors.verified) accountAction.current.focus();
      else consent.current.focus();
      return;
    }
    dispatch({ type: 'submit', order: result.order });
  }

  return <form className="checkout-grid review" autoComplete="off" onSubmit={submit} noValidate>
    <ProductHero />
    <section className="order-panel" aria-labelledby="info-title">
      <h2 id="info-title">结账信息</h2>
      <SessionField exampleUrl={exampleUrl} stage={account} change={updateAccount} nextAction={accountAction} error={errors.verified}
        onVerify={() => account === 'ready' ? showConfirmation() : updateAccount('verify')} />
      <PaymentMethod />
      <div className="consent">
        <input ref={consent} id="consent" type="checkbox" required
          aria-invalid={!!errors.accepted} aria-describedby={errors.accepted ? 'consent-error' : undefined}
          onChange={() => setErrors({ ...errors, accepted: null })} />
        <label htmlFor="consent">我已阅读并同意</label>
        <button type="button" disabled={busy} aria-haspopup="dialog" onClick={() => notice.current.showModal()}>《购买须知》</button>
      </div>
      {errors.accepted && <p id="consent-error" className="error" role="alert">{errors.accepted}</p>}
      <Notice dialog={notice} />
    </section>
    <section className="product" aria-label="所选套餐与合计">
      <div className="review-bill">
        <div className="bill-heading"><h2>订单明细</h2><a href="/topup/demo/#plans">更换套餐</a></div>
        <Bill showAccount accountStatus={confirmed ? null : accountStatus} />
        <button className="btn primary submit" type="submit" disabled={busy}>立即购买 <Icon name="arrow" /></button>
        <p className="privacy"><Icon name="shield" size={18} />模拟体验，不扣款、不开通。刷新后订单清空。</p>
      </div>
    </section>
    <Dialog dialogRef={confirm} title="确认订阅信息" className="confirmation">
      <p className="verified hint"><Icon name="check" size={16} />模拟验证成功，请核对充值账号</p>
      <Bill showAccount confirmation />
      <p className="membership-note"><Icon name="alert" size={17} />
        如果已有有效会员，请先核对订阅状态和到期日。本次演示不会查询或更改真实会员。
      </p>
      <p className="dialog-note">确认后返回结账页，点「立即购买」才会下单。</p>
      <div className="confirm-actions">
        <button type="button" className="btn" onClick={() => confirm.current.close()}>返回修改</button>
        <button type="button" className="btn primary" onClick={confirmAccount}>确认此账号 <Icon name="arrow" /></button>
      </div>
    </Dialog>
  </form>;
}

const resultTitles = {
  success: '模拟支付成功',
  failure: '模拟支付失败',
  cancel: '模拟订单已取消',
  expired: '模拟订单已超时',
};

function PaymentTimer({ state }) {
  return <div className="time-left">
    <Icon name="clock" size={16} />剩余支付时间
    <time role="timer">{timeLeft(state.order, state.now)}</time>
  </div>;
}

function ScanExample({ act }) {
  const [scan, setScan] = useState('loading');
  const ready = scan === 'ready';
  const loading = scan === 'loading';

  useEffect(() => {
    if (scan !== 'loading') return;
    const timer = setTimeout(() => setScan('ready'), 700);
    return () => clearTimeout(timer);
  }, [scan]);

  function toggleCode(event) {
    if (loading) return;
    event.currentTarget.focus({ preventScroll: true });
    act('tick');
    setScan(ready ? 'closed' : 'loading');
  }

  return <>
    {ready && <div className="scan-demo" data-method={demoPayment.id}>
      <div className="scan-art" role="img" aria-label={demoPayment.name + '扫码示意图，仅供演示，不可付款'}>
        <svg viewBox="0 0 100 100" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="5">
          <path d="M4 26V4h22m48 0h22v22M4 74v22h22m48 0h22V74" />
          <path strokeWidth="7" strokeDasharray="10 6 5 7 12 4" d="M14 16h71M86 26H13m13 10h56M17 64h55m14 10H17m-4 10h73" />
        </svg>
        <b>仅供演示</b>
      </div>
      <p className="scan-channel">{demoPayment.name}仅供演示，请选择模拟结果。</p>
    </div>}
    {loading && <div className="scan-placeholder" role="status">
      <div aria-hidden="true"><Icon name="clock" size={34} /></div>
      <p>正在准备{demoPayment.name}模拟扫码图…</p>
    </div>}
    {scan === 'closed' && <p className="result-caption" role="status">扫码示意图已收起，订单仍在等待支付。</p>}
    <button type="button" className={ready ? 'toggle-code' : 'btn primary'} aria-expanded={ready}
      aria-disabled={loading} onClick={toggleCode}>
      {ready ? <><Icon name="cross" size={15} />收起扫码示意图</>
        : <>{loading && <span className="spinner" />}继续支付</>}
    </button>
    {ready && <button className="btn primary" onClick={() => act('success')}>模拟扫码成功 <Icon name="check" /></button>}
    <div className="cashier-options">
      {ready && <button onClick={() => act('failure')}>模拟支付失败</button>}
      <button onClick={() => act('cancel')}>取消支付</button>
    </div>
  </>;
}

function PaymentResult({ state, act }) {
  const { stage } = state;
  const symbol = { success: 'check', failure: 'alert', cancel: 'cross', expired: 'clock' }[stage];
  return <>
    <div className="result-symbol"><Icon name={symbol} size={35} /></div>
    <h2>{resultTitles[stage]}</h2>
    <p className="mobile-total">ChatGPT {plan.name} · {priceText(plan)}</p>
    {stage === 'failure' && <PaymentTimer state={state} />}
    {stage === 'expired' && <p className="expired-note">已超过 2 小时付款期限，请重新下单。</p>}
    <p className="result-caption">未实际扣款，未开通会员。</p>
    {stage === 'failure' && <>
      <button className="btn primary" onClick={() => act('retry')}>重试支付 <Icon name="retry" /></button>
      <div className="cashier-options"><button onClick={() => act('cancel')}>取消订单</button></div>
    </>}
    {(stage === 'cancel' || stage === 'expired') && <>
      <button className="btn primary" onClick={() => act('restart')}>重新下单 <Icon name="retry" /></button>
      <div className="cashier-options"><a href="/topup/demo/#plans">重选套餐</a></div>
    </>}
    {stage === 'success' && <>
      <button className="btn primary view-order" aria-label="查看订单" aria-describedby="entry-hint" onClick={() => act('details')}>
        <Icon name="bill" />查看订单
        <span role="timer" aria-label="自动查看订单倒计时">{Math.ceil((deadlineFor(state) - state.now) / 1000)} 秒</span>
      </button>
      <p className="entry-hint" id="entry-hint">倒计时结束后自动进入本单详情</p>
      <div className="cashier-options"><a href="/topup/demo/">返回订阅代充 <Icon name="arrow" size={16} /></a></div>
    </>}
  </>;
}

function OrderDetails({ state }) {
  useEffect(() => {
    document.title = '订单详情 · 订阅代充｜CheapBuddy';
    window.history.replaceState(null, '', '#order');
  }, []);

  const complete = state.stage === 'complete';
  const percent = complete ? 100 : Math.max(0, Math.floor((state.now - state.startedAt) * 100 / processingDuration));
  return <section className="order-panel receipt" aria-label="充值进度">
    <div className="receipt-head"><h2>订单详情</h2><span><Icon name="check" size={16} />模拟支付成功</span></div>
    <div className={'fulfillment ' + state.stage}>
      <div className="result-symbol"><Icon name={complete ? 'check' : 'hourglass'} size={34} /></div>
      <h3 role="status">{complete ? '模拟充值完成' : '充值处理中'}</h3>
      <p>ChatGPT {plan.name} · {exampleAccount}</p>
      <div className="progress-line">
        <progress max="100" value={percent} aria-label="模拟充值进度" />
        <span>{percent}%</span>
      </div>
    </div>
    {complete ? <section className="notification" aria-label="通知预览">
      <h3><Icon name="mail" />通知预览</h3>
      <p>订单 {state.order.id} 的 ChatGPT {plan.name} 模拟充值已完成，演示金额 {priceText(plan)}。</p>
      <p>仅供预览，未发送邮件，未实际扣款，未开通会员。</p>
    </section> : <p className="processing-note">模拟充值用时 8 秒，完成后可查看通知预览。<br />未实际扣款，未开通会员。</p>}
    <a className="btn" href="/topup/demo/">返回订阅代充 <Icon name="arrow" size={16} /></a>
  </section>;
}

function OrderSummary({ order }) {
  return <section className="product" aria-label="本单明细">
    <ProductHero />
    <div className="order-bill">
      <div className="bill-heading">
        <h2>本单明细</h2>
        <Support paid={order.paidAt != null} />
      </div>
      <Bill order={order} showAccount />
      <p className="privacy"><Icon name="shield" />本单仅在当前页面有效，刷新后清空。</p>
    </div>
  </section>;
}

function Cashier({ state, dispatch }) {
  const { stage, order } = state;
  const act = type => dispatch({ type, now: Date.now() });
  const summary = <OrderSummary order={order} />;

  if (stage === 'processing' || stage === 'complete') {
    return <div className="checkout-grid has-order order-details">
      <OrderDetails state={state} />
      {summary}
    </div>;
  }

  return <div className="checkout-grid has-order">
    {summary}
    <section className={'order-panel cashier ' + stage} aria-label={resultTitles[stage] || '模拟收银台'}>
      {stage === 'pay' ? <>
        <h2>等待支付</h2>
        <p className="mobile-total">ChatGPT {plan.name} · {priceText(plan)}</p>
        <PaymentTimer state={state} />
        <PaymentMethod />
        <ScanExample act={act} />
      </> : <PaymentResult state={state} act={act} />}
    </section>
  </div>;
}

function useOrderClock(state, dispatch) {
  const deadline = deadlineFor(state);
  const step = state.stage;
  useEffect(() => {
    if (deadline === null) return;
    const tick = () => dispatch({ type: 'tick', now: Date.now() });
    const timer = setInterval(tick, step === 'processing' ? 100 : step === 'success' ? 200 : 1000);
    const end = setTimeout(tick, Math.max(0, deadline - Date.now()));
    document.addEventListener('visibilitychange', tick);
    window.addEventListener('focus', tick);
    return () => {
      clearInterval(timer);
      clearTimeout(end);
      document.removeEventListener('visibilitychange', tick);
      window.removeEventListener('focus', tick);
    };
  }, [deadline, step, dispatch]);
}

// A double-click can land on a new button after the panel changes steps.
function ignoreRepeatedAction(event) {
  if (event.detail > 1 && event.target.closest('button, a')) {
    event.preventDefault();
    event.stopPropagation();
  }
}

function Checkout() {
  const [state, dispatch] = useReducer(paymentReducer, initialState);
  const { stage, order } = state;
  useOrderClock(state, dispatch);
  const panel = useRef(null);
  const previousStage = useRef(stage);

  useEffect(() => {
    if (stage === previousStage.current || stage === 'complete') return;
    previousStage.current = stage;
    panel.current.focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, [stage]);

  if (!plan) {
    return <main className="wrap not-found">
      <h1>未找到所选套餐</h1>
      <p>链接中的套餐信息有误，请返回套餐页重新选择。</p>
      <a className="btn primary" href="/topup/demo/#plans">
        重选套餐 <Icon name="arrow" />
      </a>
    </main>;
  }

  return <main className="wrap checkout" data-plan={plan.id}>
    <div className="order-heading">
      <h1>订阅代充 <span>模拟体验</span></h1>
      <Progress stage={stage} />
    </div>
    <div ref={panel} className="checkout-content" tabIndex={-1} onClickCapture={ignoreRepeatedAction}>
      {order ? <Cashier state={state} dispatch={dispatch} /> : <ReviewForm dispatch={dispatch} />}
    </div>
  </main>;
}

createRoot(document.getElementById('root')).render(<>
  <Header checkout />
  <Checkout />
  <Footer />
</>);
