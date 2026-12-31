import { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { mainCustomer, topupEnabled } from '../../src/main-customer.js';
import { subscriptionPayments as api } from '../../src/api.js';
import { Icon } from '../ui.jsx';
import { Page, SubscriptionLinks, Support, lang, params, root, t, url, useIdentity, useQuotes, view } from './ui.jsx';
import { canBuy, checkOrder, currencyFor, newAttempt, oneParam, quotePrice, validAttempt, validId } from './catalog.js';
import { disclaimer } from './content.js';
import { CodeInstructions, Heading, Login, Message, OrderLink, PlansLink, Receipt, Retry } from './order-ui.jsx';
import { Orders } from './orders.jsx';
import { TargetAccount } from './target-account.jsx';
import './orders.css';

function openOrder(id) {
  if (!validId(id)) throw new Error('Missing order');
  location.replace(url('orders', { id }));
}

function Purchase({ plan, originalAttempt }) {
  const user = useIdentity();
  const [attempt, setAttempt] = useState(originalAttempt);
  const [stage, setStage] = useState(originalAttempt ? 'checking' : 'review');
  const [notice, setNotice] = useState('');
  const [accepted, setAccepted] = useState(false);
  const [target, setTarget] = useState('');
  const [consent, setConsent] = useState(false);
  const checked = Boolean(target);
  const checkAccount = useCallback(confirmed => {
    setTarget(confirmed || '');
    setConsent(false);
    setAccepted(false);
  }, []);
  const busy = useRef(false);
  const reading = stage === 'review';
  const catalog = useQuotes(reading);
  const price = catalog.quotes[plan];
  const code = price?.delivery === 'code';
  const confirmed = accepted && (code || (checked && consent));
  const query = attempt ? { plan, attempt } : { plan };
  const stepTitle = t('确认订阅订单', 'Review your order');

  // A reload, timeout or disconnected browser always looks up the original request first.
  // If the server never saw it, a retry still reuses the exact same request identifier.
  useEffect(() => {
    if (stage !== 'checking' || user.status !== 'signed') return;
    let active = true;
    api.attempt(attempt).then(order => {
      if (active) openOrder(checkOrder(order, null, user.id).id);
    }).catch(error => {
      if (!active) return;
      if (error.status === 404 && error.reason === 'TOPUP_NOT_FOUND') {
        busy.current = false;
        setNotice(t('尚未查到订单。请核对报价，重试将沿用本次请求。', 'No order was found. Review the price and retry with the same purchase reference.'));
        setAccepted(false);
        setStage('review');
      } else setStage(error.status === 401 ? 'login' : 'unknown');
    });
    return () => { active = false; };
  }, [attempt, stage, user.status, user.id]);

  async function create() {
    if (!reading || !price || !confirmed || user.status !== 'signed' || busy.current) return;
    busy.current = true;
    const id = attempt || newAttempt();
    checkAccount(false);
    setAttempt(id);
    setStage('creating');
    setNotice('');
    history.replaceState(null, '', url('checkout', { plan, attempt: id }));
    try {
      const permission = code ? { code_consent: accepted } : { target_email: target, target_consent: consent };
      const order = await api.create({ ...price, request_id: id, ...permission,
        return_url: location.origin + '/payment/result' });
      openOrder(order.order_id);
    } catch (error) {
      if (error.reason === 'TOPUP_ORDER_EXISTS' && validId(error.metadata?.order_id)) {
        openOrder(error.metadata.order_id);
      } else if (!code && error.reason === 'TOPUP_ACCOUNT_CONFLICT') {
        setStage('different-target');
      } else if (error.status === 401) {
        setStage('login');
      } else if (error.reason === 'TOPUP_QUOTE_UNAVAILABLE' || error.reason === 'PAYMENT_CURRENCY_CHANGED') {
        setNotice(t('报价或支付方式已更新。请重新核对后再确认。', 'The price or payment method has changed. Please review it again.'));
        setAccepted(false);
        busy.current = false;
        setStage('review');
      } else if ([400, 403, 429].includes(error.status)) {
        setStage('rejected');
      } else {
        setStage('checking');
      }
    }
  }

  if (stage === 'creating' || (stage === 'checking' && !['offline', 'guest'].includes(user.status))) {
    return <Message icon="clock" title={stage === 'creating' ? t('正在创建订单', 'Placing your order') : t('正在查找原订单', 'Checking your order')}
      body={t('请勿重复提交。', 'Please do not submit again.')} />;
  }
  if (stage === 'login' || (stage === 'checking' && user.status === 'guest')) {
    return <Message title={t('登录后查看本单', 'Sign in to check this order')}><Login view="checkout" query={query} /></Message>;
  }
  if (stage === 'unknown' || (stage === 'checking' && user.status === 'offline')) {
    return <Message title={t('订单状态待核对', 'Order status unconfirmed')} icon="clock"
      body={t('请恢复网络后先查询原单，暂时不要重新下单或付款。', 'Reconnect and check your original order before attempting another payment.')}>
      <Retry /><OrderLink /><Support />
    </Message>;
  }
  if (stage === 'different-target') {
    return <Message title={t('已有待付款订单', 'An order is already pending')}
      body={t('本次核对的账号与原订单不一致，原单信息未修改。请先查看原单。如需更换账号，请取消原单后重新下单。', 'This account does not match the existing order. Its details have not changed. Check the original order and cancel it before ordering for another account.')}>
      <OrderLink /><Support />
    </Message>;
  }
  if (stage === 'rejected') {
    return <Message title={t('暂时无法下单', 'Unable to place the order')}
      body={t('请检查订阅订单是否有未付款项，或稍后再试。', 'Check for pending orders or try again later.')}><OrderLink /><Support /></Message>;
  }

  const reviewQuote = user.status === 'signed' ? price : null;
  return <>
    <Heading title={stepTitle} step={1} />
    <div className="order-layout" data-plan={plan}>
      <Receipt plan={plan} currency={currencyFor(lang)} amount={price && price.amount_minor / 100} />
      <section className="order-panel review-panel">
        <h2>{t('付款前确认', 'Before you pay')}</h2>
        {notice && <p role="alert" className="warning">{notice}</p>}
        {user.status === 'guest' && <>
          <p className="login-hint">{t('登录后将返回本页，保留所选套餐。', 'Sign in to return here with your selected plan.')}</p>
          <Login view="checkout" query={query} />
        </>}
        {catalog.status === 'loading' || user.status === 'loading' ? <p role="status">
          {catalog.status === 'loading' ? t('获取报价中…', 'Checking the price…') : t('正在确认登录状态…', 'Checking sign-in status…')}
        </p> :
          user.status === 'offline' ? <>
            <p role="alert" className="warning">{t('暂时无法确认登录状态，请检查网络后重试。', 'We couldn’t check your sign-in status. Check your connection and try again.')}</p>
            <Retry />
          </> : <>
            {!price && <p className="warning">{t('暂未取得有效报价，当前不可付款。请稍后刷新或联系客服。', 'No current quote is available. Checkout is closed. Refresh later or contact support.')}</p>}
            {code ? <CodeInstructions text={price.instructions} /> :
              <TargetAccount quote={reviewQuote} checked={checked} onChecked={checkAccount} />}
            <div className="sale-terms">
              <h3>{t('购买须知', 'Order terms')}</h3>
              <ul>
                <li>{code ? t('付款确认后自动采购。请在本人订单中查看授权码，按说明自行兑换。', 'After payment, we source your code automatically. Open your order to view it and redeem it yourself.') : disclaimer}</li>
                <li>{t('本次只购买 1 个月，不自动续费，不增加 API 余额。', 'This is a one-month order with no auto-renewal or API credit.')}</li>
                <li>{t('订单创建后金额和渠道固定。断网时请先查看原单，避免重复付款。', 'Price and payment method are fixed at checkout. Check the order after a connection loss before retrying.')}</li>
              </ul>
            </div>
            {!price && <div className="action-row"><Retry onRetry={catalog.reload} /><Support /></div>}
            {reviewQuote && <>
              {!code && <div className="target-permission">
                <label className="email-consent">
                  <input type="checkbox" disabled={!checked} checked={consent} onChange={e => setConsent(e.target.checked)} />
                  {t('同意随单加密保存目标邮箱，供管理员在收款后查看并手动办理。', 'I agree to store the target email encrypted with this order so an administrator can process it after payment.')}
                </label>
                <p>{t('完成或登记退款后最多保留 30 天，未付款取消或过期后保留 24 小时。进度邮件发至下单的 CheapBuddy 邮箱。', 'We remove it within 30 days of completion or a recorded refund, or 24 hours after an unpaid order is canceled or expires. Updates go to your CheapBuddy email.')}</p>
              </div>}
              <label className="consent">
                <input type="checkbox" disabled={!code && !checked} checked={accepted} onChange={e => setAccepted(e.target.checked)} />
                {code ? t('我已核对套餐和金额，同意购买须知并自行兑换授权码', 'I’ve reviewed the plan and total, accept the terms and will redeem the code myself.')
                  : t('我已核对套餐和金额，并同意购买须知', 'I’ve reviewed the plan, total and order terms.')}
              </label>
              <button type="button" className="btn primary place-order" disabled={!confirmed} onClick={create}>
                {t('确认下单', 'Place order')} · {quotePrice(price)} <Icon name="arrow" />
              </button>
            </>}
            <p className="fine-print"><Icon name="shield" size={16} />{t('无需手机号、密码或验证码。', 'No phone number, password or verification code needed.')}</p>
          </>}
      </section>
    </div>
    <p className="manage-link">{t('已经有订单？', 'Already ordered?')} <a href={url('orders')}>{t('查询订阅订单', 'View my orders')} <Icon name="arrow" size={15} /></a></p>
  </>;
}

function Checkout() {
  const plan = oneParam(params, 'plan');
  const attempt = oneParam(params, 'attempt');
  if (!canBuy(plan) || (params.has('attempt') && !validAttempt(attempt))) {
    return <Message title={t('请选择有效套餐', 'Choose a valid plan')}><PlansLink /><OrderLink /></Message>;
  }
  return <Purchase plan={plan} originalAttempt={attempt} />;
}

Promise.resolve(mainCustomer?.start()).then(() => createRoot(root).render(<Page>
  <main className="live-orders"><div className="wrap order-content">
    <SubscriptionLinks />
    {!topupEnabled
      ? <Message title={t('订阅代充暂未开放收款', 'Subscription checkout is currently closed')}><PlansLink /><Support /></Message>
      : view === 'orders' ? <Orders /> : <Checkout />}
  </div></main>
</Page>));
