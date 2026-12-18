import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Dialog, Icon } from '../ui.jsx';
import { products, quotePrice } from './catalog.js';
import { targetEmail } from './target-email.js';
import { t } from './ui.jsx';

const accountUrl = 'https://chatgpt.com/';
const invalidEmail = t('请只粘贴一个完整邮箱，不要粘贴账号资料或登录链接。', 'Use one complete email address. Do not paste account data or sign-in links.');

function EmailSource({ ready }) {
  return <>
    <a className="target-source" href={accountUrl} target="_blank" rel="noopener noreferrer">
      <span>{accountUrl}</span>
      <b>{t('去复制邮箱', 'Find email')} <Icon name="external" size={14} /></b>
    </a>
    <p>{ready
      ? t('在 ChatGPT 的「设置 → 账号」复制邮箱，回到这里粘贴。', 'Copy your email from Settings → Account in ChatGPT, then paste it here.')
      : t('可在 ChatGPT 的「设置 → 账号」查看需要充值的账号邮箱。', 'Find your email in ChatGPT under Settings → Account.')}</p>
  </>;
}

// Only an explicitly reviewed address reaches checkout. Consent is a separate step.
export function TargetAccount({ quote, checked = false, onChecked }) {
  const input = useRef(null);
  const dialog = useRef(null);
  const edit = useRef(null);
  const [email, setEmail] = useState('');
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!quote) return;
    function forget() {
      dialog.current?.close();
      // Clear even when a browser retains this document for Back/Forward.
      flushSync(() => {
        if (input.current) input.current.value = '';
        setEmail('');
        setError(false);
        onChecked(false);
      });
    }
    window.addEventListener('pagehide', forget);
    return () => window.removeEventListener('pagehide', forget);
  }, [onChecked, quote]);

  function paste(event) {
    event.preventDefault();
    const address = targetEmail(event.clipboardData.getData('text/plain'));
    setEmail('');
    input.current.value = address;
    setError(!address);
  }

  function review(event) {
    event.preventDefault();
    const address = targetEmail(input.current.value);
    if (!address) {
      input.current.value = '';
      setEmail('');
      setError(true);
      input.current.focus();
      return;
    }
    setError(false);
    setEmail(address);
    dialog.current.showModal();
  }

  function confirm() {
    if (!email || !dialog.current?.open) return;
    dialog.current.close();
    onChecked(email);
    requestAnimationFrame(() => edit.current?.focus({ preventScroll: true }));
  }

  function change() {
    onChecked(false);
    setEmail('');
    requestAnimationFrame(() => input.current?.focus());
  }

  return <section className="target-account" aria-labelledby="target-title">
    <h3 id="target-title"><Icon name="mail" size={18} />{t('ChatGPT 充值账号', 'ChatGPT account')}
      {checked && <small role="status"><Icon name="check" size={14} />{t('本人已核对', 'You confirmed')}</small>}
    </h3>
    {checked ? <div className="target-summary">
      <bdi dir="ltr">{email}</bdi>
      <button type="button" className="target-edit" ref={edit} onClick={change}>{t('更换账号', 'Change account')}</button>
    </div> : <>
      <EmailSource ready={!!quote} />
      {quote && <form className="target-form" autoComplete="off" noValidate onSubmit={review}>
        <input type="text" inputMode="email" dir="ltr" autoComplete="off" spellCheck={false}
          autoCorrect="off" autoCapitalize="none" ref={input} aria-invalid={error}
          aria-label={t('目标 ChatGPT 邮箱', 'Target ChatGPT email')}
          aria-describedby={error ? 'target-error target-hint' : 'target-hint'}
          placeholder={t('粘贴 ChatGPT 账号邮箱', 'Paste your ChatGPT email')}
          onPaste={paste} onDrop={event => event.preventDefault()} onInput={() => { setEmail(''); setError(false); }} />
        <button className="btn target-verify" type="submit">{t('验证账号信息', 'Check email')}<Icon name="arrow" size={15} /></button>
        {error && <p id="target-error" role="alert">{invalidEmail}</p>}
      </form>}
    </>}
    {quote && <p id="target-hint">{checked
      ? t('下单后无法修改。请确认这是需要充值的账号。', 'This address cannot be changed after you place the order.')
      : t('仅在本页检查邮箱格式，无法验证账号归属。切勿粘贴密码或令牌。', 'Only the email format is checked here. Ownership is not verified. Never paste passwords or tokens.')}</p>}
    {quote && !checked && <Dialog dialogRef={dialog} title={t('确认充值账号', 'Confirm the account')}
      className="target-dialog" closeLabel={t('关闭', 'Close')}>
      <p>{t('请核对要充值的 ChatGPT 邮箱和套餐。', 'Check the ChatGPT email and plan you intend to use.')}</p>
      <dl>
        <div><dt>{t('目标 ChatGPT 邮箱', 'Target ChatGPT email')}</dt><dd><bdi dir="ltr">{email}</bdi></dd></div>
        <div><dt>{t('订阅套餐', 'Plan')}</dt><dd>ChatGPT {products[quote.plan]}</dd></div>
        <div><dt>{t('应付金额', 'Total')}</dt><dd>{quotePrice(quote)} {quote.currency}</dd></div>
      </dl>
      <p>{t('确认后请阅读并同意邮箱用途。只有提交订单时才会保存邮箱。', 'Review how your email will be used next. It is saved only when you place the order.')}</p>
      <div className="target-actions">
        <button type="button" className="btn" onClick={() => { dialog.current.close(); input.current.focus(); }}>{t('返回修改', 'Edit email')}</button>
        <button type="button" className="btn primary" onClick={confirm}>{t('确认此账号', 'Confirm account')}</button>
      </div>
    </Dialog>}
  </section>;
}
