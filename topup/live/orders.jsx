import { useCallback, useEffect, useRef, useState } from 'react';
import { listPaymentOrders, cancelPaymentOrder, subscriptionPayments as api } from '../../src/api.js';
import { Dialog, Icon } from '../ui.jsx';
import { Support, lang, params, t, url, useIdentity } from './ui.jsx';
import { canReveal, channelFor, checkOrder, formatMoney, isClosed, oneParam, orderType, products, validId } from './catalog.js';
import { CodeInstructions, Heading, Login, Message, OrderLink, PlansLink, Receipt, Retry, Status, dateText, stageLabel } from './order-ui.jsx';
import { RedeemCode } from './redeem-code.jsx';
import { Cashier } from './cashier.jsx';
import { PlanEmblem } from './plan-emblem.jsx';
import { useUpdates } from './inbox.jsx';

function ProgressError({ retry }) {
  return <p className="warning" role="alert">{t('暂时无法同步最新进度。', 'Latest progress is unavailable.')} <button onClick={retry} className="text-action">{t('重新加载', 'Try again')}</button></p>;
}

function RefundDetails({ refund }) {
  const reasons = {
    requested: t('用户申请', 'Customer request'),
    unavailable: t('无法办理', 'Unable to fulfill'),
    duplicate: t('重复支付', 'Duplicate payment'),
    other: t('其他', 'Other'),
  };
  const missing = t('未记录', 'Not recorded');
  const tail = typeof refund?.last4 === 'string' && /^[a-zA-Z0-9._:/-]{4}$/.test(refund.last4) ? refund.last4 : '';
  return <dl className="refund-details">
    <div><dt>{t('退款原因', 'Refund reason')}</dt><dd>{reasons[refund?.reason] || missing}</dd></div>
    <div><dt>{t('退款流水号', 'Refund reference')}</dt>
      <dd>{tail ? <bdi className="refund-tail">•••• {tail}</bdi> : missing}</dd>
    </div>
  </dl>;
}

function Progress({ data, offline, retry, code }) {
  const notes = {
    waiting: t('款项已确认，管理员将按提交的账号与套餐手动办理。', 'Payment confirmed. An administrator will process your order for the submitted account and plan.'),
    processing: t('管理员正在办理这笔订单，请勿重复下单。', 'An administrator is processing this order. Please do not order again.'),
    completed: t('管理员已确认办理完成，请在 ChatGPT 账号中核对订阅。', 'An administrator marked this order complete. Check the subscription in your ChatGPT account.'),
    refunded: t('管理员已登记这笔订单的全额退款。实际到账情况请查看原支付渠道。', 'An administrator recorded a full refund. Check your original payment method for the credit.'),
  };
  return <div className="handoff" aria-live="polite">
    <h2>{t('办理进度', 'Order progress')}</h2>
    {offline && <ProgressError retry={retry} />}
    {!data && !offline && <p>{t('正在获取进度…', 'Loading updates…')}</p>}
    {data && <>
      <p className="stage-message">{code && data.stage !== 'refunded'
        ? data.stage === 'completed' && data.procurement === 'delivered'
          ? t('请自行兑换并妥善保管授权码，勿向他人透露。', 'Redeem the code yourself and keep it private.')
          : t('请在本单查看采购进度，无需重复下单。', 'Track your code here. Please do not order again.')
        : data.needs_target && !code
        ? t('本单没有目标邮箱。请凭订单号联系客服核对充值账号，切勿提供登录凭据。', 'This order has no target email. Contact support with your order number to confirm the account. Never share login credentials.')
        : notes[data.stage]}</p>
      {data.stage === 'refunded' && <RefundDetails refund={data.refund} />}
      <ol className="order-timeline">
        {data.events.map(event => <li key={event.revision} data-event={event.stage}>
          <span>{stageLabel(event.stage, code, event.stage === data.stage ? data.procurement : undefined)}</span>
          <time dateTime={event.time}>{dateText(event.time)}</time>
        </li>)}
      </ol>
      {!code && <p className="fine-print">{t('进度邮件发至下单时的 CheapBuddy 邮箱。如需帮助，请提供订单号。', 'Updates go to your CheapBuddy account email. Share the order number with support if you need help.')}</p>}
    </>}
  </div>;
}

function LoginNote({ query }) {
  return <Message title={t('查看我的订阅订单', 'My subscription orders')} icon="bill"
    body={t('请登录下单时使用的 CheapBuddy 账号。这里仅展示订阅订单。', 'Sign in with the CheapBuddy account used for this purchase. Only subscription orders are shown here.')}>
    <Login view="orders" query={query} /><PlansLink />
  </Message>;
}

function OrderHistory({ userId }) {
  const n = oneParam(params, 'page');
  const page = validId(n) ? Number(n) : 1;
  const [result, setResult] = useState(null);
  const [failure, setFailure] = useState('');
  const updates = useUpdates(result?.items.map(o => o.id) || []);
  useEffect(() => {
    let active = true;
    listPaymentOrders({ order_type: orderType, page, page_size: 10 }).then(list => {
      if (!active) return;
      if (!Array.isArray(list.items)) throw new Error('Orders unavailable');
      const items = list.items.map(o => checkOrder(o, null, userId));
      setResult({ items, pages: list.pages });
    }).catch(e => { if (active) setFailure(e.status === 401 ? 'login' : 'offline'); });
    return () => { active = false; };
  }, [page, userId]);
  if (failure === 'login') return <LoginNote query={{ page }} />;
  if (failure) return <Message title={t('暂时无法查看订单', 'Orders are unavailable')} body={t('网络恢复后请刷新。', 'Refresh once you’re connected.')}><Retry /></Message>;
  if (!result) return <Message title={t('正在查询订单…', 'Loading orders…')} icon="clock" />;
  return <>
    <Heading title={t('我的订阅订单', 'My subscription orders')} />
    <section className="history-panel order-panel">
      <div className="history-heading"><p>{t('这里只显示本人的订阅订单。打开订单查看进度或领取授权码。', 'Only your subscription orders appear here. Open an order to track progress or view your code.')}</p><PlansLink /></div>
      {updates.offline && <ProgressError retry={updates.retry} />}
      {result.items.length === 0 && <div className="empty-list"><Icon name="bill" size={38} /><h2>{t('这里还没有订阅订单', 'No subscription orders here yet')}</h2></div>}
      <ul className="order-list">
        {result.items.map(order => <li key={order.id}>
          <a href={url('orders', { id: order.id })} data-plan={order.topup_plan}>
            <PlanEmblem plan={order.topup_plan} />
            <div className="history-item">
              <h3>ChatGPT {products[order.topup_plan]}{order.topup_delivery === 'code' && t(' · 自兑码', ' · Code')}</h3>
              {updates.items[order.id]?.unread > 0 && <b className="new-update">{t('新进度', 'New update')}</b>}
              <span>{dateText(order.created_at)}</span>
              <span className="ref">{order.out_trade_no}</span>
            </div>
            <div className="history-amount"><strong>{formatMoney(order.pay_amount, order.currency)}</strong><span>{channelFor(order.currency, lang)} · {order.currency}</span></div>
            <Status code={order.topup_delivery === 'code'} status={updates.items[order.id] ? 'PAID' : order.status} progress={updates.items[order.id]} /><Icon name="arrow" />
          </a>
        </li>)}
      </ul>
      <div className="pagination">
        {page > 1 && <a href={url('orders', { page: page - 1 })}><Icon name="back" />{t('上一页', 'Previous')}</a>}
        {page < result.pages && <a href={url('orders', { page: page + 1 })}>{t('下一页', 'Next')}<Icon name="arrow" /></a>}
      </div>
    </section>
  </>;
}

function Remaining({ deadline }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const s = Math.max(0, Math.ceil((deadline - now) / 1000));
  const time = [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map(x => String(x).padStart(2, '0')).join(':');
  return <span className="remaining"><Icon name="clock" size={15} />{time}</span>;
}

function Details({ id, userId }) {
  const [order, setOrder] = useState(null);
  const [issue, setIssue] = useState('');
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [expired, setExpired] = useState(false);
  const confirm = useRef(null);
  const sequence = useRef(0);
  const pending = order?.status === 'PENDING';
  const paid = order?.status === 'PAID';
  const updates = useUpdates(paid ? [id] : [], paid ? id : null);
  const progress = updates.items[id];
  const deadline = order && Date.parse(order.expires_at);

  const refresh = useCallback(async (action = 'read', current) => {
    const version = ++sequence.current;
    const manual = action !== 'read';
    if (manual) setBusy(true);
    let cancelFailure = false;
    try {
      if (action === 'cancel') {
        try { await cancelPaymentOrder(id); } catch { cancelFailure = true; }
      }
      const response = action === 'verify' || action === 'confirm' ? await api.verify(current.out_trade_no) : await api.order(id);
      const next = checkOrder(response, id, userId);
      if (sequence.current !== version) return;
      setOrder(next);
      // Reading a pending row alone cannot resolve an uncertain cancellation or payment.
      setIssue(previous => {
        if (next.status !== 'PENDING') return '';
        if (cancelFailure) return 'cancel';
        return action === 'read' && ['cancel', 'verify'].includes(previous) ? previous : '';
      });
      if (action === 'verify' && next.status === 'PENDING') setRevision(v => v + 1);
    } catch (error) {
      if (sequence.current !== version) return;
      setIssue(previous => {
        if (error.status === 401) return 'login';
        if ([403, 404].includes(error.status)) return 'denied';
        if (action === 'cancel') return 'cancel';
        if (action === 'read') return previous || 'network';
        return 'verify';
      });
    } finally {
      if (sequence.current === version) setBusy(false);
    }
  }, [id, userId]);

  useEffect(() => {
    refresh();
    return () => { sequence.current++; };
  }, [refresh]);

  const canPoll = pending && !busy && !submitting && issue !== 'login' && issue !== 'denied';
  useEffect(() => {
    if (!canPoll) return;
    let stopped = false;
    let checking = false;
    let timer;
    // A second network failure may not change state. Always schedule from completion.
    async function check() {
      if (stopped || checking || document.hidden) return;
      clearTimeout(timer);
      checking = true;
      try {
        await refresh();
      } finally {
        checking = false;
        if (!stopped) timer = setTimeout(check, 6500);
      }
    }
    timer = setTimeout(check, 6500);
    document.addEventListener('visibilitychange', check);
    window.addEventListener('online', check);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('online', check);
    };
  }, [canPoll, refresh]);

  useEffect(() => {
    if (!pending) { confirm.current?.close(); return; }
    const remaining = deadline - Date.now();
    setExpired(remaining <= 0);
    if (remaining > 0 && remaining < 2147483647) {
      const timer = setTimeout(() => { setExpired(true); confirm.current?.close(); }, remaining);
      return () => clearTimeout(timer);
    }
  }, [pending, deadline]);

  if (issue === 'login') return <LoginNote query={{ id }} />;
  if (issue === 'denied') return <Message title={t('未找到本人的订阅订单', 'Order unavailable')}><OrderLink /></Message>;
  if (!order) return issue ? <Message title={t('暂时无法核对订单', 'Unable to check the order')} body={t('请先恢复网络，勿重复下单。', 'Reconnect before retrying. Please do not place another order.')}><Retry /><OrderLink /></Message> :
    <Message title={t('正在核对订单…', 'Checking the order…')} icon="clock" />;

  const code = order.topup_delivery === 'code';
  const closed = isClosed(order.status);
  const canPay = pending && !expired && deadline > Date.now();
  function verify() { if (!submitting && !busy) refresh('verify', order); }
  return <>
    <Heading title={pending ? t('订单支付', 'Payment') : t('订单详情', 'Order details')} step={pending ? 2 : paid ? 3 : null} />
    <div className="order-layout" data-plan={order.topup_plan} data-currency={order.currency}>
      <Receipt plan={order.topup_plan} amount={order.pay_amount} currency={order.currency} order={order} />
      <section className="order-panel live-cashier">
        <div className="payment-state" aria-live="polite">
          <Status code={code} status={order.status} progress={progress} />
          {canPay && <Remaining deadline={deadline} />}
        </div>
        <p className="order-ref">{t('订单号', 'Order number')} <b className="ref">{order.out_trade_no}</b></p>
        {code && <CodeInstructions text={order.topup_instructions} />}
        {issue && <p role="alert" className="warning">{issue === 'cancel' ?
          t('未能确认取消。请先查询本单，暂勿重复下单。', 'Cancellation could not be confirmed. Check this order before trying again.') :
          t('付款状态未确认。请恢复网络后查询本单，暂勿重复支付。', 'Payment status is unconfirmed. Reconnect and check this order before paying again.')}</p>}
        {pending && <>
          {!canPay && <p className="warning">{t('付款时间已到，正在等待后端核对。请勿继续扫码或重复下单。', 'The payment window has ended. Wait for confirmation before placing another order.')}</p>}
          {canPay && !issue && <Cashier key={revision} order={order} busy={busy} setSubmitting={setSubmitting} onCheck={() => refresh('confirm', order)} />}
          <p className="fine-print">{code ? t('付款确认后自动采购，请回到本单查看授权码。', 'We source your code after payment. Return to this order to view it.') : t('支付状态会自动更新。确认收款后，管理员将按下单时提交的账号手动办理。旧单缺少邮箱时请凭订单号联系客服。', 'Payment status updates automatically. An administrator will process the submitted account after payment is confirmed. For older orders without an email, contact support with your order number.')}</p>
          <div className="action-row">
            <button className="btn check-payment" onClick={verify} disabled={busy || submitting}><Icon name="retry" size={16} />{busy ? t('正在核对…', 'Checking…') : t('刷新支付状态', 'Check payment status')}</button>
            {canPay && <button className="cancel-order" disabled={busy || submitting} aria-haspopup="dialog" onClick={() => confirm.current.showModal()}>{t('取消订单', 'Cancel order')}</button>}
          </div>
          <Dialog dialogRef={confirm} title={t('确认取消这笔订单？', 'Cancel this order?')} closeLabel={t('关闭', 'Close')}>
            <p className="warning">{t('如果已经付款，请先返回并查询本单。取消后请勿使用原支付链接或二维码。', 'If you have paid, go back and check the original order. Do not use the old payment link or QR code after cancellation.')}</p>
            <div className="action-row">
              <button className="btn primary" onClick={() => confirm.current.close()}>{t('保留订单', 'Keep order')}</button>
              <button className="btn confirm-cancel" disabled={busy || submitting} onClick={() => { confirm.current.close(); refresh('cancel'); }}>{t('确认取消', 'Confirm cancellation')}</button>
            </div>
          </Dialog>
        </>}
        {paid && <Progress code={code} data={progress} offline={updates.offline} retry={updates.retry} />}
        {!issue && !updates.offline && canReveal(order, progress, userId) &&
          <RedeemCode key={`${userId}:${id}:${progress.revision}`} id={id} />}
        {closed && <p>{t('本单已关闭，请勿使用原付款链接或二维码。', 'This order is closed. Do not use its payment link or QR code.')}</p>}
        <div className="action-row detail-actions">
          {closed && <a className="btn primary" href={url('checkout', { plan: order.topup_plan })}>{t('重新下单', 'Order again')} <Icon name="arrow" /></a>}
          <Support orderNo={order.out_trade_no} />
        </div>
      </section>
    </div>
    <div className="manage-link"><OrderLink /></div>
  </>;
}

export function Orders() {
  const user = useIdentity();
  const id = oneParam(params, 'id');
  const page = oneParam(params, 'page');
  if (params.has('id') && !validId(id)) return <Message title={t('无效订单号', 'Invalid order number')}><OrderLink /></Message>;
  if (user.status === 'guest') return <LoginNote query={id ? { id } : page ? { page } : {}} />;
  if (user.status === 'loading') return <Message title={t('正在核对登录状态…', 'Checking sign-in…')} icon="clock" />;
  if (user.status !== 'signed') return <Message title={t('暂时无法确认登录状态', 'Unable to check sign-in')}><Retry /></Message>;
  return id ? <Details key={`${user.id}:${id}`} id={id} userId={user.id} /> : <OrderHistory userId={user.id} />;
}
