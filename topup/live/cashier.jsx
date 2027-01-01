import { useEffect, useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { subscriptionPayments as api } from '../../src/api.js';
import { confirmStripePayment, mountStripePaymentElement } from '../../src/stripe-payment.js';
import { Icon } from '../ui.jsx';
import { alipayEntry, formatMoney, matchesCheckout } from './catalog.js';
import { lang, t, url } from './ui.jsx';

function StripePayment({ data, order, onCheck, setSubmitting, busy }) {
  const container = useRef(null);
  const [step, setStep] = useState('idle');
  const [alert, setAlert] = useState('');
  const form = useRef(null);
  const locked = useRef(false);
  const started = step !== 'idle' && step !== 'unavailable';
  useEffect(() => {
    if (!started) return;
    const destroy = mountStripePaymentElement(container.current, {
      publishableKey: data.stripe_publishable_key,
      clientSecret: data.client_secret,
      language: lang,
      onReady(paymentForm) {
        form.current = paymentForm;
        setStep('ready');
      },
      onLoadError: () => setStep('unavailable'),
    });
    return () => { form.current = null; destroy(); };
  }, [started, data]);

  async function submit(e) {
    e.preventDefault();
    if (busy || !form.current || step !== 'ready' || locked.current || Date.now() >= Date.parse(order.expires_at)) return;
    setAlert('');
    locked.current = true;
    setSubmitting(true);
    setStep('paying');
    const result = await confirmStripePayment(form.current, location.origin + url('orders', { id: order.id }));
    setSubmitting(false);
    if (result === 'retry') {
      locked.current = false;
      setStep('ready');
      setAlert(t('请检查付款信息。', 'Check the payment details.'));
      return;
    }
    if (!form.current) return;
    setStep('verifying');
    onCheck();
  }

  if (!started) return <div className="stripe-open">
    {step === 'unavailable' && <p role="alert" className="warning">{t('暂时无法加载 Stripe。请重新核对本单。', 'Unable to load Stripe. Check this order before trying again.')}</p>}
    <button className="btn primary" onClick={() => setStep('loading')}>{t('使用 Stripe 付款', 'Pay with Stripe')} <Icon name="arrow" /></button>
  </div>;
  return <form className="stripe-form" onSubmit={submit}>
    <div ref={container} className="stripe-element" />
    {alert && <p role="alert" className="warning">{alert}</p>}
    {step === 'loading' && <p role="status">{t('正在加载 Stripe 收银台…', 'Loading Stripe…')}</p>}
    {step === 'verifying' ? <p role="status">{t('请先查询本单付款结果，暂勿重复付款。', 'Check the payment status of this order before paying again.')}</p> :
      <button type="submit" className="btn primary" disabled={busy || step !== 'ready'}>{step === 'paying' ? t('正在提交…', 'Submitting…') : t('支付 ', 'Pay ') + formatMoney(order.pay_amount, order.currency)}</button>}
  </form>;
}

function Alipay({ data }) {
  const entry = alipayEntry(data);
  if (!entry) return <p role="status" className="warning">{t('暂时无法获取付款信息，请刷新支付状态或咨询客服。', 'Payment details are unavailable. Check payment status or contact support.')}</p>;
  if (entry.type === 'link') return <div className="alipay">
    <a href={entry.value} target="_blank" rel="noopener noreferrer" className="btn primary">{t('打开支付宝收银台', 'Open Alipay')} <Icon name="external" size={16} /></a>
  </div>;

  const test = data.test_only === true;
  return <div className="alipay">
    <figure className="alipay-qr">
      <QRCodeSVG value={entry.value} size={220} level="M" marginSize={4}
        title={test ? t('测试二维码，不可付款', 'Test code, no payment possible') : t('本单支付宝付款码', 'Alipay code for this order')} />
      <figcaption>
        <h2>{t('支付宝扫码支付', 'Scan with Alipay')}</h2>
        <strong>{formatMoney(data.pay_amount, data.currency)}</strong>
        {test && <span className="test-code">{t('测试用 · 不可付款', 'Test only · No payment')}</span>}
        <p>{test
          ? t('请在本地验收面板找到本单，点击「模拟本单收款」。', 'Find this order in the local review panel and simulate payment.')
          : t('用支付宝扫一扫，核对金额后付款。', 'Scan this code in Alipay and check the amount before paying.')}</p>
      </figcaption>
    </figure>
  </div>;
}

export function Cashier({ order, onCheck, setSubmitting, busy }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    let active = true;
    setError(false);
    api.checkout(order.id).then(result => {
      if (!active) return;
      if (!matchesCheckout(result, order) || (order.currency === 'USD' && (!result.client_secret || !result.stripe_publishable_key))) {
        throw new Error('Unavailable checkout');
      }
      setData(result);
    }).catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [order.id]);
  if (error) return <p className="warning" role="alert">{t('付款入口暂不可用。请先刷新支付状态，或联系客户支持。', 'Checkout is unavailable. Check payment status or contact support.')}</p>;
  if (!matchesCheckout(data, order)) return <p role="status">{t('正在恢复本单收银台…', 'Loading this order’s checkout…')}</p>;
  return order.currency === 'USD' ? <StripePayment data={data} order={order} onCheck={onCheck} setSubmitting={setSubmitting} busy={busy} /> : <Alipay data={data} />;
}
