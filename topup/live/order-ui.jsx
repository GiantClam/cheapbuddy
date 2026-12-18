import { useEffect, useState } from 'react';
import { getAuthToken, getProfile } from '../../src/api.js';
import { Icon } from '../ui.jsx';
import { channelFor, formatMoney, products, validId } from './catalog.js';
import { monthly, waiting } from './content.js';
import { PlanPass } from './plan-pass.jsx';
import { en, lang, t, url } from './ui.jsx';

export function Login({ view, query = {} }) {
  const target = '/#topup-login?' + new URLSearchParams({ lang, view, ...query });
  return <a className="btn primary login-btn" href={target}>{t('登录 CheapBuddy', 'Sign in to CheapBuddy')} <Icon name="arrow" /></a>;
}

export function useIdentity() {
  const [state, set] = useState({ status: 'loading' });
  useEffect(() => {
    let alive = true;
    const token = getAuthToken();
    function refreshIdentity(event) {
      if (event.persisted || token !== getAuthToken()) location.reload();
    }
    window.addEventListener('storage', refreshIdentity);
    window.addEventListener('pageshow', refreshIdentity);
    if (!token) set({ status: 'guest' });
    else getProfile().then(user => {
      if (!validId(user?.id)) throw new Error();
      if (alive) set({ status: 'signed', id: user.id });
    }).catch(error => {
      if (alive) set({ status: error.status === 401 ? 'guest' : 'offline' });
    });
    return () => {
      alive = false;
      window.removeEventListener('storage', refreshIdentity);
      window.removeEventListener('pageshow', refreshIdentity);
    };
  }, []);
  return state;
}

export function Message({ title, body, children, icon = 'shield' }) {
  return <section className="order-panel center-card">
    <Icon name={icon} size={36} />
    <h1>{title}</h1>
    {body && <p>{body}</p>}
    <div className="action-row">{children}</div>
  </section>;
}

export function Retry({ onRetry = () => location.reload() }) {
  return <button type="button" className="btn" onClick={onRetry}><Icon name="retry" size={16} />{t('重新加载', 'Reload')}</button>;
}

export const stageLabels = {
  waiting,
  processing: t('充值处理中', 'In progress'),
  completed: t('充值已完成', 'Completed'),
  refunded: t('已退款', 'Refunded'),
};

export function Status({ status, progress }) {
  const labels = {
    PAID: stageLabels[progress?.stage] || t('已支付', 'Paid'),
    CANCELLED: t('订单已取消', 'Canceled'),
    EXPIRED: t('订单已过期', 'Expired'),
    PENDING: t('待支付', 'Pending payment'),
  };
  return <span className="order-status" data-status={status} data-stage={progress?.stage}>{labels[status] || t('请联系客服核对', 'Check with support')}</span>;
}

export function OrderLink() {
  return <a className="btn" href={url('orders')}>{t('代充订单', 'My orders')} <Icon name="arrow" size={16} /></a>;
}

export function PlansLink() {
  return <a className="btn" href={url() + '#plans'}><Icon name="back" size={16} />{t('返回套餐页', 'Back to plans')}</a>;
}

export function dateText(iso) {
  if (!iso || !Number.isFinite(Date.parse(iso))) return '—';
  return new Intl.DateTimeFormat(en ? 'en-US' : 'zh-CN', { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
}

export function Receipt({ plan, currency, amount, order }) {
  const price = amount ? formatMoney(amount, currency) : '—';
  const info = [
    [t('订阅周期', 'Subscription'), monthly],
    [t('支付方式', 'Payment method'), channelFor(currency, lang) + ' · ' + currency],
    [t('手续费', 'Fees'), formatMoney(order?.fee_rate ? order.pay_amount - order.amount : 0, currency)],
  ];
  return <aside className="order-panel order-receipt" data-plan={plan}>
    <div className="pass-title">
      <div><span>ChatGPT</span><h2>{products[plan]}</h2></div>
      <PlanPass name={products[plan]} />
    </div>
    <dl>
      {info.map(([name, text]) => <div key={name}><dt>{name}</dt><dd>{text}</dd></div>)}
      {order && <>
        <div><dt>{t('下单时间', 'Placed')}</dt><dd>{dateText(order.created_at)}</dd></div>
        {order.paid_at && <div><dt>{t('支付时间', 'Paid')}</dt><dd>{dateText(order.paid_at)}</dd></div>}
        {order.status === 'PENDING' && <div><dt>{t('付款截止', 'Pay by')}</dt><dd>{dateText(order.expires_at)}</dd></div>}
      </>}
    </dl>
    <div className="amount-total"><span>{order?.status === 'PAID' ? t('实付', 'Paid') : t('订单合计', 'Total')}</span><strong>{price}</strong></div>
    {!order && <a className="edit-plan" href={url() + '#plans'}><Icon name="back" size={15} />{t('更换套餐', 'Change plan')}</a>}
  </aside>;
}

export function Heading({ title, step }) {
  return <div className="order-title">
    <h1>{title}</h1>
    {step && <ol>{[t('核对订单', 'Review'), t('付款', 'Payment'), t('办理进度', 'Progress')].map((label, i) =>
      <li key={label} aria-current={step === i + 1 ? 'step' : undefined} className={i < step ? 'reached' : ''}>
        <b>{i < step - 1 ? <Icon name="check" size={15} /> : i + 1}</b>{label}
      </li>)}</ol>}
  </div>;
}
