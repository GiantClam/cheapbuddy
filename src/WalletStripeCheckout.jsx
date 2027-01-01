import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { confirmStripePayment, getStripeReturnUrl, mountStripePaymentElement } from './stripe-payment.js';
import './wallet-stripe-checkout.css';

export function WalletStripeCheckout(props) {
  if (!props.checkout) return null;
  return <WalletStripeCheckoutModal key={props.checkout.orderId} {...props} />;
}

function WalletStripeCheckoutModal({ checkout, language, onClose, onCheck }) {
  const { orderId, publishableKey, clientSecret, paymentLabel, expiresAt } = checkout;
  const titleId = useId();
  const title = useRef(null);
  const container = useRef(null);
  const form = useRef(null);
  const mounted = useRef(false);
  const phaseRef = useRef('idle');
  const [phase, renderPhase] = useState('idle');
  const [elementStatus, setElementStatus] = useState('loading');
  const [error, setError] = useState('');
  const [now, setNow] = useState(Date.now);

  const t = (zh, en) => language === 'zh' ? zh : en;
  const deadline = typeof expiresAt === 'number' ? expiresAt : Date.parse(expiresAt);
  const returnUrl = getStripeReturnUrl(checkout.returnUrl, globalThis.location?.origin, clientSecret);
  const hasOrder = (Number.isSafeInteger(orderId) && orderId > 0) || (typeof orderId === 'string' && orderId.trim());
  const valid = hasOrder && Number.isFinite(deadline) && returnUrl
    && typeof publishableKey === 'string' && publishableKey.startsWith('pk_')
    && typeof clientSecret === 'string' && clientSecret.trim()
    && typeof paymentLabel === 'string' && paymentLabel.trim();
  const expired = now >= deadline;
  const submitting = phase === 'submitting';
  const checking = phase === 'checking';
  const verifying = phase === 'verify' || checking;
  const showForm = Boolean(valid && !verifying && (!expired || submitting));

  useLayoutEffect(() => {
    mounted.current = true;
    title.current?.focus();
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    if (!Number.isFinite(deadline) || expired || verifying) return;
    let timer;
    function scheduleExpiry() {
      const time = Date.now();
      if (time >= deadline) setNow(time);
      else timer = setTimeout(scheduleExpiry, Math.min(deadline - time, 2_147_483_647));
    }
    scheduleExpiry();
    return () => clearTimeout(timer);
  }, [deadline, expired, verifying]);

  useLayoutEffect(() => {
    if (!showForm) return;
    setElementStatus('loading');
    const destroy = mountStripePaymentElement(container.current, {
      publishableKey, clientSecret, language,
      onReady(paymentForm) {
        form.current = paymentForm;
        setElementStatus('ready');
      },
      onLoadError() {
        form.current = null;
        setElementStatus('unavailable');
      },
    });
    return () => {
      form.current = null;
      destroy();
    };
  }, [showForm, publishableKey, clientSecret, language]);

  function setPhase(next) {
    phaseRef.current = next;
    renderPhase(next);
  }

  function close() {
    if (phaseRef.current !== 'submitting') onClose();
  }

  async function check() {
    if (phaseRef.current !== 'verify') return;
    setPhase('checking');
    setError('');
    try {
      await onCheck(orderId);
    } catch {
      if (mounted.current) setError('check');
    } finally {
      if (mounted.current) setPhase('verify');
    }
  }

  async function submit(event) {
    event.preventDefault();
    if (phaseRef.current !== 'idle' || !form.current || !showForm) return;
    const time = Date.now();
    if (time >= deadline) {
      setNow(time);
      return;
    }

    setError('');
    setPhase('submitting');
    const result = await confirmStripePayment(form.current, returnUrl);
    if (!mounted.current) return;
    if (result === 'retry') {
      setPhase('idle');
      setError('validation');
      return;
    }
    setPhase('verify');
    await check();
  }

  return <div className="modal-backdrop" role="presentation" onClick={close}>
    <div className="account-modal wallet-stripe-modal" role="dialog" aria-modal="true" aria-labelledby={titleId}
      onClick={(event) => event.stopPropagation()} onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          close();
        }
      }}>
      <div className="modal-header">
        <h2 id={titleId} ref={title} tabIndex={-1}>{t('Stripe 余额充值', 'Stripe wallet top-up')}</h2>
        <button type="button" className="modal-close" aria-label={t('关闭', 'Close')} disabled={submitting} onClick={close}>×</button>
      </div>
      {verifying ? <div className="wallet-stripe-body">
        <p role="status">{checking
          ? t('正在核对订单状态…', 'Checking the order status…')
          : t('请先核对本单状态，暂勿重复付款。', 'Check the status of this order before paying again.')}</p>
        {error === 'check' && <p className="account-error" role="alert">{t('暂时无法核对订单状态，请重试。', 'Unable to check the order status. Please try again.')}</p>}
        <button type="button" className="button button-ghost full-width" onClick={check} disabled={checking}>
          {t('核对订单状态', 'Check order status')}
        </button>
      </div> : <div className="wallet-stripe-body">
        {(!valid || (showForm && elementStatus === 'unavailable')) && <p className="account-error" role="alert">
          {t('Stripe 收银台暂不可用。请在支付订单中核对状态。', 'Stripe checkout is unavailable. Check the status in payment orders.')}
        </p>}
        {valid && expired && !submitting && <p role="status">{t('本单支付已过期。', 'This checkout has expired.')}</p>}
        {showForm && <form className="wallet-stripe-form" onSubmit={submit}>
          <div ref={container} />
          {elementStatus === 'loading' && <p role="status">{t('正在加载 Stripe 收银台…', 'Loading Stripe checkout…')}</p>}
          {error === 'validation' && <p className="account-error" role="alert">{t('请检查付款信息。', 'Check the payment details.')}</p>}
          <button type="submit" className="button button-primary full-width" disabled={submitting || elementStatus !== 'ready'}>
            {submitting ? t('正在提交付款…', 'Submitting payment…') : t('支付 ', 'Pay ') + paymentLabel}
          </button>
        </form>}
      </div>}
    </div>
  </div>;
}
