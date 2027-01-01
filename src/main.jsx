import { StrictMode, useEffect, useMemo, useRef, useState } from 'react';
import { getRegistrationInbox, getRegistrationVerificationPayload, hasValidRegistrationVerification, isEmailVerificationEnabled, isEmailVerificationRequiredError } from './auth-registration.js';
import { createRoot } from 'react-dom/client';
import { creationLogin } from './creation-entry';
import { subscriptionLogin } from './subscription-entry';
import { chatLogin } from './chat-entry';
import { ATTEMPT_LIMIT, CAMPAIGN_END, CAMPAIGN_PATH, newYearLogin, PRIZE_TOTAL } from '../new-year/config.mjs';
import { mainCustomer, topupEnabled } from './main-customer';
import { baseUrl, imageLaunchModel, updateSeoMetadata, writeClipboard } from './public-page.js';
import { Icon, ModelMark, pricingLanguageFromPath, pricingPath, SiteFooter, SiteHeader } from './SiteLayout.jsx';
import { PricingPage, pricingMetadata } from './PricingPage.jsx';
import './styles.css';
import './home-offers.css';
import './paywall.css';
import {
  cancelPaymentOrder, clearSession, createPaymentOrder, findApiKeyForGroup,
  getAffiliateDetail, getAuthToken, getCheckoutInfo, getMediaUsageDashboardModels, getMembershipTextAccess,
  getOrCreateGptPromoApiKey, getOrCreateSharedApiKey, getProfile, getPublicSettings, getSavedUser,
  getUsageDashboardModels, getUsageDashboardStats, getUsageRecords, isMembershipAccessMode, listApiKeys,
  listMembershipAccessModes, listPaymentOrders, loginUser, registerUser, rotateApiKey, saveSession,
  sendVerificationCode, transferAffiliateQuota, verifyAdminAccess,
} from './api';
import { buildAffiliateInviteLink, getAffiliateCodeFromSearch, normalizeAffiliateDetail } from './affiliate';
import { applyModelCampaign, defaultPricingPlan, getCheckoutRechargePlans, getGptPromotionState, getHomepagePromotionState, getModelCampaignState, getNextModelCampaignBoundaryDelay, getPublicRechargeBonusPercent, getRechargeBonusEndsAt, MODEL_CAMPAIGN, pricingPlans } from './pricing';
import { formatLedgerAmount, formatPaymentAmount, formatPaymentOrderAmount, getPlanPaymentAmount, getRechargeLedgerAmount, isStripePaymentType, matchesRechargeOrderQuote, stripStripeReturnParameters, USD_TO_CNY_RATE } from './payment';
import { getInitialLanguage, setStoredLanguage, translate } from './i18n';
import {
  buildConnectionTestRequest, buildInstallPrompt, buildMediaMcpInstallPrompt, configureGrokEffort,
  createPlatformArtifact, getMembershipModelsForPlatform, getModelsForPlatform, mediaMcpPlatformOptions,
  MEDIA_MCPB_DOWNLOAD_PATH, parseConnectionTestResponse, platformOptions, readConnectionStream,
} from './platform-config';
import { publicMessage } from './public-copy.js';
import { LaunchNotice } from './LaunchNotice';
import { getUsageBilledTotal, hasTokenBreakdown, isUsageCostReported, mapUsageRecords, mergeUsageModels } from './usage';
import { getModelsForAccessMode, OPENAI_API_KEY_GROUP_ID } from './key-groups';

import { getHomepageModels, isModelRecentlyLaunched, localizeModels, modelCatalog as models } from './models';

// The public API host can duplicate CORS headers. Browser access checks use
// the same-origin Worker alias, while generated clients keep their base URL.
const connectionBaseUrl = !import.meta.env.SSR && ['cheapbuddy.cc', 'www.cheapbuddy.cc'].includes(window.location.hostname)
  ? `${window.location.origin}/v1`
  : baseUrl;
const configuredTurnstileSiteKey = String(import.meta.env.VITE_TURNSTILE_SITE_KEY || '').trim();
const accessModeLabels = {
  shared: 'modelGroupShared',
  'gpt-promo': 'modelGroupGptPromo',
  'member-standard': 'modelGroupMemberStandard',
  'member-pro': 'modelGroupMemberPro',
};
const turnstileRequiredByEnv = String(import.meta.env.VITE_TURNSTILE_REQUIRED || '').toLowerCase() === 'true';
const adminPortalHost = String(import.meta.env.VITE_ADMIN_PORTAL_HOST || 'admin.cheapbuddy.cc').trim().toLowerCase();
const isAdminPortalHost = typeof window !== 'undefined' && window.location.hostname.toLowerCase() === adminPortalHost;

function getAdminConsoleUrl(value) {
  const candidate = String(value || '').trim();
  if (!candidate) return '';
  try {
    const url = new URL(candidate);
    return ['http:', 'https:'].includes(url.protocol) ? url.toString().replace(/\/+$/, '') : '';
  } catch {
    return '';
  }
}

const adminConsoleUrls = {
  sub2api: getAdminConsoleUrl(import.meta.env.VITE_ADMIN_SUB2API_URL),
  newapi: getAdminConsoleUrl(import.meta.env.VITE_ADMIN_NEWAPI_URL),
};
let turnstileScriptPromise;

function loadTurnstileScript() {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (!turnstileScriptPromise) {
    turnstileScriptPromise = new Promise((resolve, reject) => {
      const existing = document.querySelector('script[data-cheapbuddy-turnstile]');
      if (existing) {
        existing.addEventListener('load', () => resolve(window.turnstile), { once: true });
        existing.addEventListener('error', () => reject(new Error('Cloudflare Turnstile 加载失败')), { once: true });
        return;
      }
      const script = document.createElement('script');
      script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      script.async = true;
      script.defer = true;
      script.dataset.cheapbuddyTurnstile = 'true';
      script.onload = () => resolve(window.turnstile);
      script.onerror = () => reject(new Error('Cloudflare Turnstile 加载失败'));
      document.head.appendChild(script);
    });
  }
  return turnstileScriptPromise;
}

function TurnstileWidget({ siteKey, action, resetKey, onToken, onError, t = (key) => translate('zh', key) }) {
  const containerRef = useRef(null);
  const tokenRef = useRef(onToken);
  const errorRef = useRef(onError);
  tokenRef.current = onToken;
  errorRef.current = onError;

  useEffect(() => {
    let active = true;
    let widgetId = null;
    loadTurnstileScript().then((turnstile) => {
      if (!active || !turnstile || !containerRef.current) return;
      widgetId = turnstile.render(containerRef.current, {
        sitekey: siteKey,
        action,
        theme: 'dark',
        callback: (token) => tokenRef.current(token),
        'expired-callback': () => tokenRef.current(''),
        'error-callback': () => {
          tokenRef.current('');
          errorRef.current(t('turnstileUnavailable'));
        },
      });
    }).catch((error) => {
      if (active) errorRef.current(error.message);
    });

    return () => {
      active = false;
      if (widgetId !== null && window.turnstile?.remove) window.turnstile.remove(widgetId);
    };
  }, [action, resetKey, siteKey]);

  return <div className="turnstile-wrap"><div ref={containerRef} /><small>{t('turnstileNote')}</small></div>;
}

function AuthModal({
  creationIntro, redeemIntro,
  authMode, authForm, authLoading, authError, turnstileRequired, turnstileSiteKey, turnstileToken,
  turnstileError, turnstileResetKey, verificationCode, verificationEmail, verificationSending, emailVerificationEnabled,
  isAdminPortalHost, referralCode, chatLanguage, onClose, onSwitchMode, onEmailChange, onPasswordChange,
  onVerificationCodeChange, onSendVerification, onSubmit, onToken, onTurnstileError, t,
}) {
  const verificationSent = Boolean(verificationEmail) && verificationEmail === authForm.email.trim().toLowerCase();
  const inbox = verificationSent ? getRegistrationInbox(authForm.email) : null;
  const submitDisabled = authLoading
    || (authMode === 'register' && emailVerificationEnabled && (!verificationSent || !hasValidRegistrationVerification({ emailVerificationEnabled, email: authForm.email, verificationEmail, verificationCode })))
    || (authMode === 'register' && !emailVerificationEnabled && turnstileRequired && (!turnstileSiteKey || !turnstileToken))
    || (authMode === 'login' && turnstileRequired && (!turnstileSiteKey || !turnstileToken));

  return <div className="modal-backdrop" role="presentation" onClick={onClose}>
    <div className="generator-modal auth-modal" role="dialog" aria-modal="true" aria-labelledby="auth-title" onClick={(event) => event.stopPropagation()}>
      <div className="modal-header"><div><span className="modal-kicker">CHEAPBUDDY ACCOUNT</span><h2 id="auth-title">{t(authMode === 'login' ? 'loginTitle' : 'registerTitle')}</h2></div><button className="modal-close" onClick={onClose} aria-label={t('close')}>×</button></div>
      <div className="auth-tabs" role="tablist" aria-label={t('accountOperations')}>
        <button className={authMode === 'login' ? 'auth-tab active' : 'auth-tab'} type="button" onClick={() => onSwitchMode('login')} role="tab" aria-selected={authMode === 'login'}>{t('loginTab')}</button>
        {!isAdminPortalHost && <button className={authMode === 'register' ? 'auth-tab active' : 'auth-tab'} type="button" onClick={() => onSwitchMode('register')} role="tab" aria-selected={authMode === 'register'}>{t('registerTab')}</button>}
      </div>
      <p className="auth-intro">{redeemIntro || (chatLanguage
        ? chatLanguage === 'en' ? 'Continue to AI Chat with your CheapBuddy account. Choose a billing group before your first message.' : '使用 CheapBuddy 账号进入 AI 对话。首次发送前，请先选择计费分组。'
        : (authMode === 'login' && creationIntro) || t(authMode === 'login' ? 'loginIntro' : emailVerificationEnabled ? 'registerIntro' : 'registerIntroWithoutEmailVerification'))}</p>
      {authMode === 'register' && referralCode && <p className="affiliate-registration-notice">{t('affiliateRegistrationNotice', { code: referralCode })}</p>}
      <form className="auth-form" onSubmit={onSubmit}>
        <label>{t('email')}
          {authMode === 'register' && emailVerificationEnabled ? <div className="auth-email-row">
            <input type="email" value={authForm.email} onChange={(event) => onEmailChange(event.target.value)} placeholder={t('emailPlaceholder')} autoComplete="email" required />
            <button className={`button ${verificationSent ? 'button-ghost' : 'button-primary'} button-small auth-code-button`} type="button" onClick={onSendVerification} disabled={authLoading || verificationSending || (turnstileRequired && (!turnstileSiteKey || !turnstileToken))}>
              <Icon name="mail" size={15} /> {verificationSending ? t('sendingVerificationCode') : verificationSent ? t('resendVerificationCode') : t('sendVerificationCode')}
            </button>
          </div> : <input type="email" value={authForm.email} onChange={(event) => onEmailChange(event.target.value)} placeholder={t('emailPlaceholder')} autoComplete="email" required />}
        </label>
        {authMode === 'register' && emailVerificationEnabled && <>
          <div id="registration-inbox-hint" role="status" aria-atomic="true" className={verificationSent ? 'auth-inbox-notice' : 'auth-verification-hint'}>
            {verificationSent ? <>
              <div>
                <span><Icon name="check" size={17} />{t('verificationCodeSent')}</span>
                <strong>{t('verificationSpamHint')}</strong>
              </div>
              {inbox && <a className="button button-primary button-small" href={inbox.url} target="_blank" rel="noopener noreferrer">
                {t('openRegistrationInbox', { provider: inbox.name })}<Icon name="arrow" size={16} />
              </a>}
            </> : t('emailVerificationHint')}
          </div>
          <label>{t('verificationCode')}<input id="registration-verification-code" aria-describedby="registration-inbox-hint" type="text" value={verificationCode} onChange={(event) => onVerificationCodeChange(event.target.value)} placeholder={t('verificationCodePlaceholder')} inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required /></label>
        </>}
        <label>{t('password')}<input type="password" value={authForm.password} onChange={(event) => onPasswordChange(event.target.value)} placeholder={t(authMode === 'register' ? 'registerPasswordPlaceholder' : 'loginPasswordPlaceholder')} autoComplete={authMode === 'register' ? 'new-password' : 'current-password'} minLength={6} required /></label>
        {turnstileRequired && turnstileSiteKey && <TurnstileWidget key={`${authMode}-${turnstileResetKey}`} siteKey={turnstileSiteKey} action={authMode} resetKey={turnstileResetKey} onToken={(token) => { onToken(token); }} onError={onTurnstileError} t={t} />}
        {turnstileError && <p className="auth-error">{turnstileError}</p>}
        {turnstileRequired && !turnstileSiteKey && <p className="auth-error">{t('turnstileMissing', { action: t(authMode === 'register' ? 'registerTab' : 'loginTab').toLowerCase() })}</p>}
        {authError && <p className="auth-error">{authError}</p>}
        <button className="button button-primary full-width" disabled={submitDisabled}>{authLoading ? authMode === 'register' ? t('processing') : t('loggingIn') : authMode === 'register' ? chatLanguage ? t('registerTab') : t('registerTrial') : t('loginContinue')} <Icon name="arrow" size={16} /></button>
      </form>
      <p className="auth-footnote">{t(emailVerificationEnabled ? 'authFootnote' : 'authFootnoteEmailVerificationDisabled')}</p>
    </div>
  </div>;
}

function formatAmount(value) {
  return Number(value).toFixed(2).replace(/\.00$/, '');
}

function formatUsageDiscount(multiplier, language) {
  if (!Number.isFinite(multiplier) || multiplier <= 0) return null;
  const value = (multiplier * (language === 'en' ? 100 : 10)).toFixed(1).replace(/\.0$/, '');
  return language === 'en' ? `${value}% of official` : `${value}折`;
}

function formatCompactNumber(value) {
  const number = Number(value || 0);
  if (number >= 1000000) return `${(number / 1000000).toFixed(1).replace(/\.0$/, '')}M`;
  if (number >= 1000) return `${(number / 1000).toFixed(1).replace(/\.0$/, '')}K`;
  return number.toLocaleString('en-US');
}

function formatRecordTime(value, language) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '--';
  return new Intl.DateTimeFormat(language === 'en' ? 'en-US' : 'zh-CN', {
    month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).format(date);
}

function formatCampaignEnd(endsAt, language) {
  return new Intl.DateTimeFormat(language === 'zh' ? 'zh-CN' : 'en-US', {
    timeZone: 'Asia/Shanghai',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(endsAt));
}

function downloadTextFile(filename, content, type = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function RechargePlanCards({ plans, selectedPlanId, paymentLoading, onRecharge, language, t, checkoutLoading, checkoutError, bonusEndsAt = null }) {
  if (checkoutLoading) return <p className="pricing-plan-note" role="status">{language === 'en' ? 'Loading recharge offers…' : '正在加载充值商品…'}</p>;
  if (checkoutError) return <p className="pricing-plan-note" role="status">{language === 'en' ? 'Unable to load recharge offers. Please refresh and try again.' : '充值商品读取失败，请刷新后重试。'}</p>;
  if (!plans.length) return <p className="pricing-plan-note">{language === 'en' ? 'No recharge offers are currently available.' : '当前暂无可用的充值商品。'}</p>;
  const hasBonus = plans.some((plan) => plan.bonusPercent > 0);
  return <>
    {hasBonus && <p className="pricing-promotion-note">
      {t('rechargeBonusLead')}
      {bonusEndsAt !== null && <> <time dateTime={new Date(bonusEndsAt).toISOString()}>{t('rechargeBonusEnd', { time: formatCampaignEnd(bonusEndsAt, language) })}</time></>}
    </p>}
    <div className="pricing-plan-grid">{plans.map((plan) => {
      const currency = plan.paymentCurrency || (language === 'en' ? 'USD' : 'CNY');
      const paymentAmount = plan.payAmount ?? getPlanPaymentAmount(plan.amount, language);
      const quoted = plan.creditedBalance !== undefined;
      const estimatedBonus = quoted ? 0 : (plan.bonusPercent || 0);
      const creditedBalance = formatLedgerAmount(getRechargeLedgerAmount(plan) * (1 + estimatedBonus / 100), quoted ? 8 : 2);
      const bonusActive = plan.bonusPercent > 0;
      const creatingOrder = paymentLoading && selectedPlanId === plan.id;
      const cardClass = `pricing-plan-card${plan.featured ? ' featured' : ''}${bonusActive ? ' has-recharge-bonus' : ''}`;
      return <article className={cardClass} key={plan.id}>
        <div className="pricing-plan-top">
          <h3>{plan.name}</h3>
          {bonusActive
            ? <span className="pricing-plan-bonus"><span>{t('rechargeBonusLabel')}</span><strong>{plan.bonusPercent}%</strong></span>
            : plan.tag && <small>{plan.tag}</small>}
        </div>
        <div className="pricing-plan-price"><span>{t('rechargePaymentLabel')}</span><strong>{formatPaymentAmount(paymentAmount, currency)}</strong></div>
        <div className="pricing-plan-balance"><span>{t(quoted ? 'rechargeWalletCredit' : 'rechargeReferenceCredit')}</span><b>{creditedBalance}</b></div>
        {plan.description && <p>{plan.description}</p>}
        <button className={plan.featured ? 'button button-primary full-width' : 'button button-ghost full-width'} onClick={() => onRecharge(plan)} disabled={paymentLoading}
          aria-label={creatingOrder ? t('creatingOrder') : t(currency === 'USD' ? 'rechargeUsdAmount' : 'rechargeAmount', { amount: formatAmount(paymentAmount) })}>
          {creatingOrder ? t('creatingOrder') : t('recharge')} <Icon name="arrow" size={15} />
        </button>
      </article>;
    })}</div>
  </>;
}

function PaywallPanel({ plans, selectedPlanId, paymentLoading, onRecharge, onClose, language, t, checkoutLoading, checkoutError, bonusEndsAt }) {
  return <div className="modal-backdrop" role="presentation" onClick={onClose}>
    <div className="account-modal paywall-modal" role="dialog" aria-modal="true" aria-labelledby="paywall-title" onClick={(event) => event.stopPropagation()}>
      <div className="modal-header"><div><span className="modal-kicker">CHEAPBUDDY PAYWALL</span><h2 id="paywall-title">{t('paywallTitle')}</h2></div><button className="modal-close" onClick={onClose} aria-label={t('close')}>×</button></div>
      <p className="paywall-intro">{paymentLoading ? t('creatingOrder') : t('paywallLead')}</p>
      <RechargePlanCards {...{ plans, selectedPlanId, paymentLoading, onRecharge, language, t, checkoutLoading, checkoutError, bonusEndsAt }} />
      <p className="pricing-footnote"><span className="pricing-footnote-dot" />{t('paywallFootnote')}</p>
    </div>
  </div>;
}

function AccountPanel({ user, balance, usageSummary, usageModels, usageRecords, usageLoading, usageError, language, onAffiliate, onOrders, onClose, onRefresh, onRecharge, onConfig, onLogout, t }) {
  const stats = usageSummary || {};
  const rangeCost = getUsageBilledTotal(usageModels);
  const costReported = isUsageCostReported(usageModels);
  // The stats endpoint prefixes breakdown fields with total_ while the
  // per-model endpoint does not; normalize so one helper reads both shapes.
  const statsBreakdown = {
    input_tokens: stats.total_input_tokens,
    output_tokens: stats.total_output_tokens,
    cache_creation_tokens: stats.total_cache_creation_tokens,
    cache_read_tokens: stats.total_cache_read_tokens,
  };
  return <div className="modal-backdrop" role="presentation" onClick={onClose}>
    <div className="account-modal" role="dialog" aria-modal="true" aria-labelledby="account-title" onClick={(event) => event.stopPropagation()}>
      <div className="modal-header"><div><span className="modal-kicker">CHEAPBUDDY ACCOUNT</span><h2 id="account-title">{t('accountTitle')}</h2><p className="account-email">{user?.email || t('cheapbuddyUser')}</p></div><button className="modal-close" onClick={onClose} aria-label={t('close')}>×</button></div>
      <div className="account-balance"><div><span>{t('currentBalance')}</span><strong>{formatLedgerAmount(balance || 0)}</strong><small>{t('sharedBalance')}</small></div><div className="account-actions"><button className="button button-primary" onClick={onRecharge}>{t('recharge')}</button><button className="button button-ghost" onClick={onOrders}>{t('paymentOrders')}</button><button className="button button-ghost" onClick={onConfig}>{t('generate')}</button><button className="button button-ghost" onClick={onAffiliate}>{t('affiliate')}</button></div></div>
      <div className="account-stats"><div><span>{t('totalRequests')}</span><strong>{formatCompactNumber(stats.total_requests)}</strong></div><div><span>{t('totalTokens')}</span><strong>{formatCompactNumber(stats.total_tokens)}</strong>{hasTokenBreakdown(statsBreakdown) && <small>{t('tokenBreakdown', { input: formatCompactNumber(statsBreakdown.input_tokens), output: formatCompactNumber(statsBreakdown.output_tokens), cache: formatCompactNumber(Number(statsBreakdown.cache_read_tokens || 0) + Number(statsBreakdown.cache_creation_tokens || 0)) })}</small>}</div><div><span>{t('rangeBilledCost')}</span><strong>{costReported ? formatLedgerAmount(rangeCost, 4) : '—'}</strong><small>{t('todayCost')} {formatLedgerAmount(stats.today_actual_cost || 0, 4)}</small></div></div>
      <div className="account-usage-head"><div><span className="modal-kicker">USAGE</span><h3>{t('recentUsage')}</h3></div><button className="text-button" onClick={onRefresh} disabled={usageLoading}>{usageLoading ? t('syncing') : t('refreshData')}</button></div>
      {usageError && <p className="account-error">{usageError}</p>}
      {usageLoading ? <div className="account-loading"><span /><span /><span /></div> : usageModels.length ? <div className="account-usage-list">{usageModels.slice(0, 7).map((item) => { const model = models.find((entry) => entry.id === item.model); const requestCount = Number(item.total_requests ?? item.requests ?? 0); const breakdown = hasTokenBreakdown(item); const costShare = Number(item.actual_cost || 0); const maxShare = (costReported ? Math.max(...usageModels.map((entry) => Number(entry.actual_cost || 0)), 0) : 0) || Math.max(...usageModels.map((entry) => Number(entry.total_requests ?? entry.requests ?? 0)), 1); const share = costReported ? costShare : requestCount; return <div className="account-usage-row" key={item.model}><span className="account-model-mark">{model?.mark || 'AI'}</span><div><b>{item.model || t('unknownModel')}</b><small>{t('requestCount', { count: formatCompactNumber(requestCount) })}{breakdown ? ` · ${t('tokenBreakdown', { input: formatCompactNumber(item.input_tokens), output: formatCompactNumber(item.output_tokens), cache: formatCompactNumber(Number(item.cache_read_tokens || 0) + Number(item.cache_creation_tokens || 0)) })}` : ''}</small></div><strong>{item.total_tokens > 0 ? `${formatCompactNumber(item.total_tokens)} ` : '— '}<small>tokens</small></strong><strong>{item.cost_reported ? formatLedgerAmount(item.actual_cost, 4) : '—'}</strong><i><em style={{ width: `${Math.min(100, Math.max(7, ((share / maxShare) * 100)))}%` }} /></i></div>; })}</div> : <div className="account-empty">{t('noUsage')}</div>}
      <div className="account-usage-head"><div><span className="modal-kicker">LEDGER</span><h3>{t('billingRecords')}</h3><p className="account-usage-note">{t('billingRecordsNote')}</p></div></div>
      {usageLoading ? <div className="account-loading"><span /><span /></div> : usageRecords.length ? <div className="account-records">{usageRecords.slice(0, 8).map((record) => { const discount = formatUsageDiscount(record.effectiveDiscount, language); return <div className="account-record-row" key={record.id}><span>{formatRecordTime(record.createdAt, language)}</span><b>{record.model || t('unknownModel')}</b><small>{t('recordTokens', { input: formatCompactNumber(record.inputTokens), output: formatCompactNumber(record.outputTokens), cache: formatCompactNumber(record.cacheReadTokens + record.cacheCreationTokens) })}</small><strong>{formatLedgerAmount(record.actualCost, 6)}</strong><em className={discount ? '' : 'unverified'} title={t('effectiveDiscountLabel')}>{discount || t('recordEffectiveDiscountUnavailable')}</em></div>; })}</div> : <div className="account-empty">{t('noBillingRecords')}</div>}
      <div className="account-footer"><p className="account-source">{t('readOnlyData')}</p><button className="text-button account-logout" onClick={onLogout}>{t('logout')}</button></div>
    </div>
  </div>;
}

function paymentOrderStatusKey(status) {
  const normalized = String(status || '').toUpperCase();
  return {
    PENDING: 'paymentOrderPending',
    PAID: 'paymentOrderPaid',
    COMPLETED: 'paymentOrderCompleted',
    EXPIRED: 'paymentOrderExpired',
    CANCELLED: 'paymentOrderCancelled',
    CANCELED: 'paymentOrderCancelled',
    FAILED: 'paymentOrderFailed',
  }[normalized] || 'paymentOrderStatusUnknown';
}

function PaymentOrdersPanel({ orders, error, language, loading, cancellingId, onClose, onRefresh, onCancel, t }) {
  return <div className="modal-backdrop" role="presentation" onClick={onClose}>
    <div className="account-modal payment-orders-modal" role="dialog" aria-modal="true" aria-labelledby="payment-orders-title" onClick={(event) => event.stopPropagation()}>
      <div className="modal-header"><div><span className="modal-kicker">CHEAPBUDDY PAYMENTS</span><h2 id="payment-orders-title">{t('paymentOrders')}</h2></div><button className="modal-close" onClick={onClose} aria-label={t('close')}>×</button></div>
      <div className="affiliate-toolbar"><p>{t('paymentOrdersIntro')}</p><button className="text-button" onClick={onRefresh} disabled={loading}>{loading ? t('syncing') : t('refreshData')}</button></div>
      {error && <p className="account-error">{error}</p>}
      {loading ? <div className="account-loading"><span /><span /><span /></div> : orders.length ? <div className="payment-orders-list">{orders.map((order) => {
        const statusKey = paymentOrderStatusKey(order.status);
        const pending = String(order.status || '').toUpperCase() === 'PENDING';
        const paymentAmount = formatPaymentOrderAmount(order);
        const orderId = order.id ?? order.order_id ?? order.out_trade_no;
        return <article className="payment-order-row" key={orderId}>
          <div className="payment-order-main"><strong>{paymentAmount}</strong><span>{order.out_trade_no || `#${order.id ?? '—'}`}</span></div>
          <div className="payment-order-meta"><span>{t(statusKey)}</span><time>{formatAffiliateDate(order.created_at || order.createdAt, language)}</time></div>
          {pending && <button className="text-button payment-order-cancel" onClick={() => onCancel(orderId)} disabled={cancellingId === orderId}>{cancellingId === orderId ? t('paymentOrderCancelling') : t('paymentOrderCancel')}</button>}
        </article>;
      })}</div> : <div className="account-empty">{t('paymentOrdersEmpty')}</div>}
    </div>
  </div>;
}

function formatAffiliateDate(value, language) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat(language === 'zh' ? 'zh-CN' : 'en-US', {
    timeZone: 'Asia/Shanghai',
    dateStyle: 'medium',
  }).format(date);
}

function AffiliatePanel({ detail, error, language, loading, transferring, onClose, onCopyCode, onCopyLink, onRefresh, onTransfer, t }) {
  const inviteLink = buildAffiliateInviteLink(detail?.affCode);
  const stats = [
    ['affiliateRebateRate', `${formatAmount(detail?.rebateRatePercent || 0)}%`],
    ['affiliateInvitedUsers', formatCompactNumber(detail?.invitedCount || 0)],
    ['affiliateAvailableBalance', formatLedgerAmount(detail?.availableQuota || 0)],
    ['affiliateTotalBalance', formatLedgerAmount(detail?.totalQuota || 0)],
  ];

  return <div className="modal-backdrop" role="presentation" onClick={onClose}>
    <div className="account-modal affiliate-modal" role="dialog" aria-modal="true" aria-labelledby="affiliate-title" onClick={(event) => event.stopPropagation()}>
      <div className="modal-header"><div><span className="modal-kicker">CHEAPBUDDY AFFILIATE</span><h2 id="affiliate-title">{t('affiliate')}</h2></div><button className="modal-close" onClick={onClose} aria-label={t('close')}>×</button></div>
      <div className="affiliate-toolbar"><p>{t('affiliateAccountData')}</p><button className="text-button" onClick={onRefresh} disabled={loading}>{loading ? t('syncing') : t('refreshData')}</button></div>
      {error && <p className="account-error">{error}</p>}
      {loading ? <div className="account-loading"><span /><span /><span /></div> : detail ? <>
        <div className="affiliate-stat-grid">{stats.map(([key, value]) => <div key={key}><span>{t(key)}</span><strong>{value}</strong></div>)}</div>
        {detail.frozenQuota > 0 && <p className="affiliate-frozen">{t('affiliateFrozenBalance', { amount: formatLedgerAmount(detail.frozenQuota) })}</p>}
        <section className="affiliate-share-card"><div><span className="modal-kicker">INVITE</span><h3>{t('affiliateInviteLink')}</h3></div><div className="affiliate-code-row"><code>{inviteLink || '—'}</code><button className="button button-ghost" type="button" disabled={!inviteLink} onClick={() => onCopyLink(inviteLink)}><Icon name="copy" size={15} /> {t('copy')}</button></div><div className="affiliate-code-meta"><span>{t('affiliateCode')}</span><code>{detail.affCode || '—'}</code><button className="text-button" type="button" disabled={!detail.affCode} onClick={() => onCopyCode(detail.affCode)}>{t('affiliateCopyCode')}</button></div></section>
        <section className="affiliate-transfer"><div><span className="modal-kicker">BALANCE</span><h3>{t('affiliateTransferTitle')}</h3><p>{t('affiliateTransferDescription')}</p></div><button className="button button-primary" type="button" disabled={transferring || detail.availableQuota <= 0} onClick={onTransfer}>{transferring ? t('processing') : t('affiliateTransfer')}</button></section>
        <section className="affiliate-invitees"><div className="account-usage-head"><div><span className="modal-kicker">RECORDS</span><h3>{t('affiliateInviteRecords')}</h3></div></div>{detail.invitees.length ? <div className="affiliate-table-wrap"><table><thead><tr><th>{t('affiliateInvitee')}</th><th>{t('affiliateJoinedAt')}</th><th>{t('affiliateRebate')}</th></tr></thead><tbody>{detail.invitees.map((invitee) => <tr key={`${invitee.userId}-${invitee.email}`}><td><b>{invitee.email || '—'}</b><small>{invitee.username || '—'}</small></td><td>{formatAffiliateDate(invitee.createdAt, language)}</td><td>{formatLedgerAmount(invitee.totalRebate)}</td></tr>)}</tbody></table></div> : <div className="account-empty">{t('affiliateNoInvitees')}</div>}</section>
      </> : <div className="account-empty">{t('affiliateUnavailable')}</div>}
    </div>
  </div>;
}

function AdminConsolePicker({ onClose, t }) {
  const consoles = [
    { id: 'sub2api', mark: 'S2', titleKey: 'adminSub2ApiTitle', descriptionKey: 'adminSub2ApiDescription', url: adminConsoleUrls.sub2api },
    { id: 'newapi', mark: 'N', titleKey: 'adminNewApiTitle', descriptionKey: 'adminNewApiDescription', url: adminConsoleUrls.newapi },
  ];

  return <div className="modal-backdrop admin-picker-backdrop" role="presentation" onClick={onClose}>
    <div className="admin-picker-modal" role="dialog" aria-modal="true" aria-labelledby="admin-picker-title" onClick={(event) => event.stopPropagation()}>
      <div className="modal-header"><div><span className="modal-kicker">CHEAPBUDDY ADMIN</span><h2 id="admin-picker-title">{t('adminPickerTitle')}</h2></div><button className="modal-close" onClick={onClose} aria-label={t('close')}>×</button></div>
      <p className="admin-picker-intro">{t('adminPickerIntro')}</p>
      <div className="admin-console-grid">
        {consoles.map((consoleItem) => consoleItem.url ? <a className={`admin-console-card admin-console-${consoleItem.id}`} key={consoleItem.id} href={consoleItem.url} target="_blank" rel="noopener noreferrer" onClick={onClose}>
          <span className="admin-console-mark">{consoleItem.mark}</span><span className="admin-console-copy"><strong>{t(consoleItem.titleKey)}</strong><small>{t(consoleItem.descriptionKey)}</small></span><Icon name="arrow" size={17} />
        </a> : <div className="admin-console-card admin-console-disabled" key={consoleItem.id} aria-disabled="true">
          <span className="admin-console-mark">{consoleItem.mark}</span><span className="admin-console-copy"><strong>{t(consoleItem.titleKey)}</strong><small>{t('adminConsoleNotConfigured')}</small></span><span className="admin-console-status">ENV</span>
        </div>)}
      </div>
      <p className="admin-picker-note">{t('adminPickerNote')}</p>
    </div>
  </div>;
}

function ConfigGeneratorModal({
  platformId, onPlatformChange, selectedModels, displayModels, selected, onToggleModel, onToggleAllModels,
  protocol, onProtocolChange,
  accessMode, membershipModes, onAccessModeChange, rotating,
  apiKey, apiKeyLoading, apiKeyError, onCopyApiKey, onRefreshApiKey, onRetryApiKey, balance, onRecharge, paymentLoading, endpoint,
  testing, testState, testLatency, testTimings, grokLow, onGrokLow, onTest, onCopyPrompt, onCopyMcpPrompt, onCopyConfig, onDownload,
  onCopyEndpoint, onClose, t,
}) {
  const [apiKeyVisible, setApiKeyVisible] = useState(false);
  const [confirmRotation, setConfirmRotation] = useState(false);
  useEffect(() => {
    setApiKeyVisible(false);
    setConfirmRotation(false);
  }, [apiKey, accessMode]);
  const platform = platformOptions.find(({ id }) => id === platformId) || platformOptions[0];
  const membership = isMembershipAccessMode(accessMode);
  const allModelsSelected = displayModels.length > 0 && displayModels.every(({ id }) => selected.includes(id));
  const hasApiKey = Boolean(apiKey);
  const canRotate = !membership && hasApiKey && !apiKeyLoading && !testing;
  const displayedApiKey = hasApiKey
    ? apiKeyVisible ? apiKey : `${apiKey.slice(0, 8)}••••${apiKey.slice(-4)}`
    : t(apiKeyLoading ? 'syncingKey' : 'apiKeyNotLoaded');
  const mediaOnlyWorkBuddy = platformId === 'workbuddy' && selectedModels.length > 0
    && selectedModels.every((model) => model.modality && model.modality !== 'text');
  const previewArtifact = selectedModels.length && !mediaOnlyWorkBuddy && (!membership || hasApiKey) ? createPlatformArtifact(platformId, {
    models: selectedModels,
    apiKey: apiKey || 'sk-cheapbuddy-••••••••',
    baseUrl: endpoint,
    protocol,
  }) : null;
  const preview = previewArtifact?.content || '';
  const selectedModelIds = selectedModels.map((model) => model.id).join(', ');
  const modelInstruction = platformId === 'claude'
    ? t('claudeModelInstruction', { model: selectedModels[0]?.id || '—' })
    : platformId === 'codex'
      ? t('codexModelInstruction', { model: selectedModels[0]?.id || '—' })
      : t('defaultModelInstruction', { model: selectedModels[0]?.id || '—' });

  return <div className="modal-backdrop" role="presentation" onClick={onClose}>
    <div className="generator-modal generator-modal-wide" role="dialog" aria-modal="true" aria-labelledby="generator-title" onClick={(event) => event.stopPropagation()}>
      <div className="modal-header"><div><span className="modal-kicker">CHEAPBUDDY CONFIG</span><h2 id="generator-title">{t('configCenter')}</h2></div><button className="modal-close" onClick={onClose} aria-label={t('close')}>×</button></div>
      <div className="modal-balance"><span>{t('currentBalance')}</span><strong>{balance === null ? t('loginToSync') : formatLedgerAmount(balance)}</strong><button onClick={onRecharge} disabled={paymentLoading}>{paymentLoading ? t('creatingOrder') : t('recharge')}</button></div>
      <div className="generator-access-note">{membership ? <p>{t('membershipTextAccess')}</p> : accessMode === 'gpt-promo' ? <><p>{t('gptPromotionModels')}</p><p>{t('gptPromotionWarning')}</p></> : <><p>{t('sharedModelAccess')}</p><p>{t('claudeProtocolSupport')}</p></>}<small>{t('modelAccessRestrictions')}</small></div>

      <div className="modal-field">
        <label>{t('chooseModelGroup')}</label>
        <div className="access-protocol-selector" role="group" aria-label={t('chooseModelGroup')}>
          {['shared', 'gpt-promo', ...membershipModes].map((mode) => <button key={mode} type="button" className={accessMode === mode ? 'button button-primary' : 'button button-ghost'} aria-pressed={accessMode === mode} onClick={() => onAccessModeChange(mode)} disabled={rotating || (mode === accessMode && apiKeyLoading) || (mode === 'gpt-promo' && platformId === 'claude')}>{t(accessModeLabels[mode])}</button>)}
        </div>
      </div>

      <div className="modal-field platform-field">
        <label>{t('choosePlatform')} <span>{platform.name}</span></label>
        <div className="platform-selector" role="tablist" aria-label={t('choosePlatform')}>
          {platformOptions.map((option) => <button className={option.id === platformId ? 'platform-option active' : 'platform-option'} key={option.id} type="button" role="tab" aria-selected={option.id === platformId} disabled={apiKeyLoading} onClick={() => onPlatformChange(option.id)}><span>{option.mark}</span><div><b>{option.name}</b><small>{t(`platform_${option.id}`)}</small></div><i>{option.id === platformId ? <Icon name="check" size={14} /> : ''}</i></button>)}
        </div>
      </div>

      {platformId === 'opencode' && (membership || selectedModels.some(({ id }) => id.startsWith('claude-'))) && <div className="modal-field">
        <label>{t('chooseAccessProtocol')}</label>
        <div className="access-protocol-selector" role="group" aria-label={t('chooseAccessProtocol')}>
          {['openai-compatible', 'anthropic'].map((option) => <button key={option} type="button" className={protocol === option ? 'button button-primary' : 'button button-ghost'} aria-pressed={protocol === option} disabled={apiKeyLoading} onClick={() => onProtocolChange(option)}>{t(`protocol_${option}`)}</button>)}
        </div>
        {!membership && <p className="model-selection-hint">{t('openCodeCompatibilityNote')}</p>}
      </div>}

      <div className="modal-field"><div className="model-selection-heading"><label>{t('chooseModels')} <span>{t('selectedModels', { selected: selectedModels.length, total: displayModels.length })}</span></label><button className="model-selection-toggle" type="button" onClick={onToggleAllModels} disabled={displayModels.length === 0}>{allModelsSelected ? t('clearModelSelection') : t('selectAllModels')}</button></div><p className="model-selection-hint">{t(`platformModelSelection_${platform.modelMode}`)}</p><div className="modal-models">{displayModels.map((model) => <button className={selected.includes(model.id) ? 'modal-model selected' : 'modal-model'} key={model.id} onClick={() => onToggleModel(model.id)}><ModelMark model={model} /><span><b>{model.id}</b><small>{model.description}</small>{accessMode === 'gpt-promo' && <small>{t('gptPromotionPrice')}: {model.campaignInput} / {model.campaignOutput} / M</small>}<em className={`model-modality model-modality-${model.modality}`}>{model.modality === 'image' ? t('imageModel') : model.modality === 'video' ? t('videoModel') : t('textModel')}</em></span><span className="modal-check">{selected.includes(model.id) ? <Icon name="check" size={14} /> : ''}</span></button>)}</div></div>
      <div className="modal-field">
        {membership && hasApiKey && !displayModels.length && <p className="model-selection-hint" role="status">{t('membershipNoProtocolModels')}</p>}
        <label>{t('userApiKey')} <span>{apiKeyLoading ? t('syncingKey') : t(membership ? 'membershipApiKey' : 'managedByCheapBuddy')}</span></label>
        <div className="key-field">
          <code className={hasApiKey ? undefined : 'key-placeholder'}>{displayedApiKey}</code>
          <div className="key-field-actions">
            <button className="key-icon-button" type="button" onClick={() => setApiKeyVisible((visible) => !visible)} disabled={!hasApiKey || apiKeyLoading} aria-label={t(apiKeyVisible ? 'hideApiKey' : 'showApiKey')} aria-pressed={apiKeyVisible} title={t(apiKeyVisible ? 'hideApiKey' : 'showApiKey')}><Icon name={apiKeyVisible ? 'eyeOff' : 'eye'} size={17} /></button>
            {!membership && <button className="key-icon-button" type="button" onClick={() => setConfirmRotation(!confirmRotation)}
              disabled={!canRotate} aria-expanded={confirmRotation}
              aria-label={t('refreshApiKey')} title={t('refreshApiKey')}><Icon name="refresh" size={16} /></button>}
            <button type="button" onClick={onCopyApiKey} disabled={apiKeyLoading || (!hasApiKey && Boolean(apiKeyError))}><Icon name="copy" size={15} /> {t('copyApiKey')}</button>
          </div>
        </div>
        {confirmRotation && <div className="key-rotation-confirm" role="group" aria-label={t('refreshApiKey')}>
          <p role="alert">{t('apiKeyRotationWarning')}</p>
          <div>
            <button className="button button-small button-ghost" type="button" onClick={() => setConfirmRotation(false)}>{t('cancelRotation')}</button>
            <button className="button button-small button-primary" type="button" disabled={!canRotate} onClick={() => {
              setConfirmRotation(false);
              setApiKeyVisible(false);
              onRefreshApiKey();
            }}>{t('confirmRotation')}</button>
          </div>
        </div>}
        {apiKeyError && <p className="auth-error key-error" role="alert">{apiKeyError} <button className="text-button" type="button" onClick={onRetryApiKey} disabled={apiKeyLoading}>{t('retryApiKey')}</button></p>}
      </div>
      {platformId === 'workbuddy' && selectedModels.some(model => model.id === 'grok-4.7') &&
        <div className="modal-field">
          <button className={grokLow ? 'button button-primary' : 'button button-ghost'} type="button"
            aria-pressed={grokLow} disabled={testing || apiKeyLoading} onClick={() => onGrokLow(!grokLow)}>{t('grokLowEffort')}</button>
          <p className="connection-note">{t('grokLowExplanation')}</p>
        </div>}
      <div className="modal-field"><label>{t('endpoint')} <span>{t(`protocol_${protocol}`)}</span></label><div className="key-field"><code>{endpoint}</code><button onClick={onCopyEndpoint}><Icon name="copy" size={15} /> {t('copy')}</button></div></div>

      {previewArtifact && <div className="modal-field"><label>{t('generatedConfig')} <span>{previewArtifact.filename}</span></label><div className="config-preview"><div><span>{t('targetPath')}</span><code>{previewArtifact.configPath}</code></div><div className="config-model-summary"><span>{t('includedModels')}</span><code title={selectedModelIds}>{selectedModelIds}</code></div><pre>{preview}</pre>{previewArtifact.credentialEnvKey && <div className="config-model-summary"><span>{t('credentialEnvInstruction', { env: previewArtifact.credentialEnvKey })}</span><code>{previewArtifact.credentialEnvKey}={previewArtifact.apiKey}</code></div>}</div></div>}

      {mediaOnlyWorkBuddy && <p className="model-selection-hint">{t('workbuddyMediaSelectionHint')}<br /><code>{selectedModels.map((model) => `${model.id} → POST /v1${model.endpointPath}`).join(' · ')}</code></p>}
      <div className="test-row"><button className="button button-ghost" onClick={onTest} disabled={testing || apiKeyLoading || !previewArtifact}>{testing ? t('testing') : t('testConnection')} {testState === 'success' && <span className="success-mark">{t('connectionElapsed', { latency: testLatency })}</span>}</button><span>{testState === 'success' ? t('connectionSuccess') : testState === 'error' ? t('connectionFailed') : t('testBeforeDownload')}</span></div>
      {testTimings.length > 0 && <ul className="connection-times" aria-live="polite">
        {testTimings.map(({ id, firstTextMs }) => <li key={id}><code>{id}</code><span>{t('firstTextTime', { ms: firstTextMs })}</span></li>)}
      </ul>}
      <div className="config-methods"><div className="config-methods-head"><span>{t('methodTitle')}</span><small>{t('readyForPlatform', { platform: platform.name })}</small></div><div className="config-method-grid"><div className="config-method featured"><div className="config-method-title"><span className="config-method-mark">01</span><div><b>{t('generatedActions')}</b><small>{previewArtifact?.filename || t('selectModelFirst')}</small></div></div><p>{t('platformConfigDescription', { platform: platform.name })}</p><div className="config-method-actions"><button className="button button-primary" onClick={onCopyPrompt} disabled={apiKeyLoading || !previewArtifact}><Icon name="copy" size={15} /> {t('copySetupPrompt')}</button><button className="button button-ghost" onClick={onCopyConfig} disabled={apiKeyLoading || !previewArtifact}><Icon name="copy" size={15} /> {t('copyConfig')}</button><button className="button button-blue" onClick={onDownload} disabled={apiKeyLoading || !previewArtifact}><Icon name="download" size={15} /> {t('downloadConfig')}</button></div></div></div>{previewArtifact && <ol className="config-instructions"><li>{t('pathInstruction', { path: previewArtifact?.configPath || '—' })}</li><li>{t('backupInstruction')}</li><li>{modelInstruction}</li><li>{t('restartInstruction', { platform: platform.name })}</li><li>{previewArtifact?.credentialEnvKey ? t('credentialEnvInstruction', { env: previewArtifact.credentialEnvKey }) : t('configSecurityInstruction')}</li></ol>}</div>
      <div className="mcp-install-panel"><div className="config-methods-head"><span>{t('mediaMcpInstallTitle')}</span><small>{t('mediaMcpInstallBadge')}</small></div><p className="mcp-install-description">{t('mediaMcpInstallDescription')}</p><div className="mcp-install-actions"><a className="button button-blue mcp-download-button" href={MEDIA_MCPB_DOWNLOAD_PATH} download><span className="mcp-install-mark">CD</span>{t('mediaMcpDownloadExtension')}</a>{mediaMcpPlatformOptions.map((target) => <button className="button button-ghost" key={target.id} type="button" onClick={() => onCopyMcpPrompt(target.id)}><span className="mcp-install-mark">{target.mark}</span>{t(`mediaMcpPlatform_${target.id}`)}</button>)}</div><small className="mcp-install-note">{t('mediaMcpInstallNote')}</small></div>
    </div>
  </div>;
}

const USD_CNY_REFERENCE_RATE = USD_TO_CNY_RATE;

function PricingComparison({ plan, language, t }) {
  if (!plan || plan.paymentCurrency) return null;
  const usdValue = getPlanPaymentAmount(plan.amount, 'en');
  const displayAmount = language === 'en' ? usdValue : plan.amount;
  const displayCurrency = language === 'en' ? '$' : '¥';
  const workBuddyCredits = Math.round(plan.amount / 100 * 2000);
  const gpt6SolInputTokens = Math.round(usdValue / 2 * 1000000);
  const gpt6SolOutputTokens = Math.round(usdValue / 10 * 1000000);
  const claudeMonthlyPercent = Math.round(usdValue / 20 * 1000) / 10;
  const openCodeMonthlyPercent = Math.round(usdValue / 10 * 1000) / 10;

  return <section className="pricing-comparison" aria-labelledby="pricing-comparison-title">
    <div className="pricing-comparison-heading">
      <div><span className="section-index">REFERENCE</span><h3 id="pricing-comparison-title">{t('pricingComparisonTitle', { amount: formatAmount(displayAmount), currency: displayCurrency })}</h3></div>
      <p>{t('pricingComparisonLead', { amount: formatAmount(displayAmount), cny: formatAmount(plan.amount), usd: usdValue.toFixed(2), rate: USD_CNY_REFERENCE_RATE.toFixed(2) })}</p>
    </div>
    <div className="pricing-comparison-grid">
      <article className="pricing-comparison-card featured">
        <div className="pricing-comparison-label">WorkBuddy</div>
        <strong>≈ {workBuddyCredits.toLocaleString()} Credits</strong>
        <p>{t('pricingComparisonWorkbuddy', { amount: formatAmount(displayAmount), cny: formatAmount(plan.amount), usd: usdValue.toFixed(2), credits: workBuddyCredits.toLocaleString() })}</p>
        <a href="https://cloud.tencent.com/document/product/1831/134333" target="_blank" rel="noopener noreferrer">{t('officialPricingSource')} ↗</a>
      </article>
      <article className="pricing-comparison-card">
        <div className="pricing-comparison-label">Codex · GPT-6 Sol API</div>
        <strong>≈ {gpt6SolInputTokens.toLocaleString()} / {gpt6SolOutputTokens.toLocaleString()}</strong>
        <p>{t('pricingComparisonCodex', { amount: formatAmount(displayAmount), cny: formatAmount(plan.amount), usd: usdValue.toFixed(2), inputTokens: gpt6SolInputTokens.toLocaleString(), outputTokens: gpt6SolOutputTokens.toLocaleString() })}</p>
        <a href="https://developers.openai.com/api/docs/pricing" target="_blank" rel="noopener noreferrer">{t('apiPricingSource')} ↗</a>
      </article>
      <article className="pricing-comparison-card">
        <div className="pricing-comparison-label">Claude Code</div>
        <strong>{claudeMonthlyPercent}% {t('ofProMonth')}</strong>
        <p>{t('pricingComparisonClaude', { amount: formatAmount(displayAmount), cny: formatAmount(plan.amount), usd: usdValue.toFixed(2), percent: claudeMonthlyPercent })}</p>
        <a href="https://claude.com/pricing" target="_blank" rel="noopener noreferrer">{t('officialPricingSource')} ↗</a>
      </article>
      <article className="pricing-comparison-card">
        <div className="pricing-comparison-label">OpenCode Go</div>
        <strong>{openCodeMonthlyPercent}% {t('ofGoMonth')}</strong>
        <p>{t('pricingComparisonOpenCode', { amount: formatAmount(displayAmount), cny: formatAmount(plan.amount), usd: usdValue.toFixed(2), low: (15 * openCodeMonthlyPercent / 100).toFixed(2), high: (60 * openCodeMonthlyPercent / 100).toFixed(2) })}</p>
        <a href="https://dev.opencode.ai/docs/go/" target="_blank" rel="noopener noreferrer">{t('officialPricingSource')} ↗</a>
      </article>
    </div>
    <p className="pricing-comparison-note">{t('pricingComparisonNote', { rate: USD_CNY_REFERENCE_RATE })} <a href="https://www.imf.org/external/np/fin/ert/GUI/Pages/Report.aspx" target="_blank" rel="noopener noreferrer">{t('exchangeRateSource')} ↗</a></p>
  </section>;
}

function MediaDocs({ t, language = 'zh' }) {
  const imageRequest = `curl ${baseUrl}/images/generations \\\n  -H "Authorization: Bearer $CHEAPBUDDY_API_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d '{"model":"gpt-image-2.6","prompt":"a cinematic city at night","size":"1024x1024","response_format":"b64_json"}'`;
  const videoRequest = `curl -X POST ${baseUrl}/videos -H "Authorization: Bearer $CHEAPBUDDY_API_KEY" -F "model=MiniMax-H3" -F "prompt=A slow camera move through a misty forest"`;
  const videoPoll = `curl ${baseUrl}/videos/{video_id} \\
  -H "Authorization: Bearer $CHEAPBUDDY_API_KEY"

curl ${baseUrl}/videos/{video_id}/content \\
  -H "Authorization: Bearer $CHEAPBUDDY_API_KEY" \\
  -o output.mp4`;

  return <section id="media-docs" className="media-docs-section section-wrap">
    <div className="section-heading compact"><span className="section-index">06</span><div><h2>{t('mediaDocsTitle')}</h2><p>{t('mediaDocsLead')}</p></div></div>
    <div className="media-docs-intro"><span className="media-docs-badge">OPENAI COMPATIBLE MEDIA</span><p>{t('mediaDocsIntro')}</p><code>{baseUrl}</code></div>
    <div className="media-doc-grid">
      <article className="media-doc-card media-doc-image"><div className="media-doc-card-head"><span className="media-doc-mark">I26</span><div><h3>gpt-image-2.6</h3><p>{t('imageDocsSummary')}</p></div></div><div className="media-doc-meta"><span>POST</span><code>/v1/images/generations</code></div><div className="media-doc-meta"><span>EDIT</span><code>/v1/images/edits</code></div><pre><code>{imageRequest}</code></pre><ol><li>{t('imageDocsStepOne')}</li><li>{t('imageDocsStepTwo')}</li><li>{t('imageDocsStepThree')}</li></ol><a className="text-link" href={language === 'en' ? imageLaunchModel.seoPathEn : imageLaunchModel.seoPath}>{t('imageModelDetails')} <Icon name="arrow" size={14} /></a></article>
      <article className="media-doc-card media-doc-video"><div className="media-doc-card-head"><span className="media-doc-mark">H3</span><div><h3>MiniMax-H3</h3><p>{t('videoDocsSummary')}</p></div></div><div className="media-doc-meta"><span>POST</span><code>/v1/videos</code></div><pre><code>{videoRequest}</code></pre><div className="media-doc-meta"><span>GET</span><code>/v1/videos/{'{video_id}'}</code></div><pre><code>{videoPoll}</code></pre><ol><li>{t('videoDocsStepOne')}</li><li>{t('videoDocsStepTwo')}</li><li>{t('videoDocsStepThree')}</li></ol></article>
    </div>
    <div className="media-doc-note"><strong>{t('mediaDocsConfigTitle')}</strong><p>{t('mediaDocsConfigText')}</p><a href="/comfyui">{t('mediaDocsOpenComfyUI')} <Icon name="arrow" size={14} /></a></div>
  </section>;
}

function paintCampaignBadge(canvas) {
  if (!canvas) return;
  import('../new-year/art.js')
    .then(art => art.paintCampaignBadge(canvas))
    .catch(() => { canvas.hidden = true; });
}

function NewYearOffer({ t, now }) {
  if (now >= CAMPAIGN_END) return null;
  return <a className="new-year-offer" href={CAMPAIGN_PATH}>
    <canvas aria-hidden="true" ref={paintCampaignBadge} />
    <strong>{t('newYearTitle')}</strong>
    <span>{t('newYearPool', { total: PRIZE_TOTAL.toLocaleString('en-US') })}</span>
    <span className="new-year-chances">{t('newYearChances', { count: ATTEMPT_LIMIT })}</span>
    <span className="new-year-action">{t('newYearAction')} <Icon name="arrow" size={16} /></span>
  </a>;
}

function HeroCopy({ t, count, openGenerator }) {
  return <div className="hero-copy reveal">
    <div className="status-line"><span className="status-dot" />{t('heroStatus')}</div>
    <h1>{t('heroTitle')}<br />{t('heroConnect')} <em>{t('heroTitleAccent', { count })}</em></h1>
    <p className="hero-lead">{t('heroLead1')}</p>
    <div className="hero-actions">
      <button className="button button-primary" onClick={openGenerator}>{t('generateConfig')} <Icon name="arrow" /></button>
      <a className="button button-ghost" href="#models">{t('browseModels')} <Icon name="arrow" size={16} /></a>
    </div>
  </div>;
}

function HomeOffers({ t, language, launchModel, claudeLaunchActive, homepagePromotion, gptPromotion, campaignModel, campaignEnd, openGptPromotion }) {
  const discount = <em>{t('homepagePromotionSaleDiscount')}</em>;
  return <div className="home-offers section-wrap">
    {claudeLaunchActive && <a className="claude-launch" href="/blog/claude-5-6">
      <span className="claude-launch-symbol" aria-hidden="true">✳</span>
      <div>
        <span className="claude-launch-label">Anthropic · {t('claudeLaunchLabel')}</span>
        <h2><span>Claude Opus 5.6</span> <span>Claude Sonnet 5.6</span></h2>
      </div>
      <span className="offer-action">{t('claudeGuideLink')} <Icon name="arrow" size={16} /></span>
    </a>}
    {(launchModel || homepagePromotion.active) && <div className="offer-pair">
      {launchModel && <a className="home-offer launch-offer" href="/blog/gemini-helium">
        <div className="offer-label"><Icon name="sparkle" size={17} />{t('launchLabel')}<span>Google</span></div>
        <h2>{launchModel.short}</h2>
        <p>{t('launchUseCase')}</p>
        <span className="offer-action">{t('launchExample')} <Icon name="arrow" size={16} /></span>
      </a>}
      {homepagePromotion.active && <a className="home-offer price-offer" href="#pricing">
        <div className="offer-label"><Icon name="tag" size={17} />{t('priceUpdateLabel')}<span>{t('homepagePromotionSaleRate')}</span></div>
        <h2>{language === 'en' ? <>{discount} {t('priceBasis')}</> : <>{t('priceBasis')} {discount}</>}</h2>
        <p>{t('homepagePromotionDuration')}</p>
        <span className="offer-action">{t('viewModelPrices')} <Icon name="arrow" size={16} /></span>
      </a>}
    </div>}
    {!homepagePromotion.active && campaignModel && <aside className="campaign-banner" aria-label={t('campaignTitle')}>
      <div className="campaign-banner-head"><strong>{t('campaignTitle')}</strong><span className="campaign-saving-badge"><small>{t('campaignSavingsLabel')}</small><b>{t('campaignSavings')}</b></span></div>
      <div className="campaign-rates">
        <div className="campaign-rate sale"><small>{t('campaignSaleRate')}</small><b>{t('campaignSaleDiscount')}</b><span>{t('campaignSalePrices', { input: campaignModel.campaignInput, output: campaignModel.campaignOutput })}</span></div>
        <span className="campaign-rate-arrow" aria-hidden="true">←</span>
        <div className="campaign-rate regular"><small>{t('campaignRegularRate')}</small><b>{t('campaignRegularDiscount')}</b><span>{t('campaignRegularPrices', { input: campaignModel.input, output: campaignModel.output })}</span></div>
      </div>
      <p>{t('campaignDuration', { end: campaignEnd })}</p>
    </aside>}
    {gptPromotion.active && <button className="gpt-promotion-banner" type="button" onClick={openGptPromotion}>
      <strong><Icon name="bolt" size={20} />{t('gptPromotionTitle')}</strong>
      <span className="gpt-warning">{t('gptPromotionWarning')}</span>
      <span className="gpt-action">{t('gptPromotionAction')} <Icon name="arrow" size={16} /></span>
    </button>}
  </div>;
}

function UsageExamples({ models, t }) {
  const priority = (model) => model.id === 'gemini-helium' ? 2 : model.showInUsageExample ? 1 : 0;
  const examples = models
    .filter((model) => model.modality === 'text' && model.showPricing !== false && model.retailInput && model.retailOutput)
    .sort((a, b) => priority(b) - priority(a))
    .slice(0, 7);
  if (!examples.length) return null;

  return <div className="usage-card">
    <div className="usage-top"><span>{t('usageExample')}</span><span className="usage-range">{t('inputOutput')}</span></div>
    <div className="usage-list">
      {examples.map((model) => <div className="usage-row" key={model.id}>
        <ModelMark model={model} />
        <span>{model.priceSourceUrl
          ? <a href={model.priceSourceUrl} target="_blank" rel="noopener noreferrer" aria-label={t('modelPriceSource', { model: model.id })}>{model.id} ↗</a>
          : model.id}</span>
        <b title={model.retailPriceUnit}>{model.retailInput} / {model.retailOutput}</b>
      </div>)}
    </div>
    <div className="usage-footer">
      <span><i className="usage-dot" /> {t('usageRealtime')}</span>
      <span>{t('transparentBilling')}</span>
    </div>
  </div>;
}

export function HomePage({ pricingLanguage }) {
  const pricing = Boolean(pricingLanguage);
  const [entry, setEntry] = useState(() => {
    if (import.meta.env.SSR || isAdminPortalHost || pricing) return null;
    const hash = window.location.hash;
    return newYearLogin(hash) || chatLogin(hash) || creationLogin(hash) || (topupEnabled ? subscriptionLogin(hash) : null);
  });
  const [language, setLanguage] = useState(() => pricingLanguage || entry?.lang || getInitialLanguage());
  const changeLanguage = (next) => {
    if (pricing) window.history.replaceState(null, '', pricingPath(next) + window.location.search + window.location.hash);
    setLanguage(next);
  };
  useEffect(() => {
    if (!pricing) return;
    const syncLanguage = () => setLanguage(pricingLanguageFromPath(window.location.pathname));
    window.addEventListener('popstate', syncLanguage);
    return () => window.removeEventListener('popstate', syncLanguage);
  }, [pricing]);
  const [campaignNow, setCampaignNow] = useState(() => new Date());
  const [selected, setSelected] = useState(() => models.map((model) => model.id));
  const [memberSelected, setMemberSelected] = useState(() => models.map((model) => model.id));
  const [membershipOptions, setMembershipOptions] = useState(null);
  const [grokLow, setGrokLow] = useState(false);
  const [toast, setToast] = useState('');
  const [showGenerator, setShowGenerator] = useState(false);
  const [platformId, setPlatformId] = useState('workbuddy');
  const [accessMode, setAccessMode] = useState('shared');
  const [openCodeProtocol, setOpenCodeProtocol] = useState('openai-compatible');
  const [showAccount, setShowAccount] = useState(false);
  const [showPaywall, setShowPaywall] = useState(false);
  const [showPaymentOrders, setShowPaymentOrders] = useState(false);
  const [showAffiliate, setShowAffiliate] = useState(false);
  const [showAuth, setShowAuth] = useState(Boolean(entry));
  const [showAdminPicker, setShowAdminPicker] = useState(false);
  const [authMode, setAuthMode] = useState(entry?.mode || 'login');
  const [authForm, setAuthForm] = useState({ email: '', password: '' });
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState('');
  const [turnstileToken, setTurnstileToken] = useState('');
  const [turnstileError, setTurnstileError] = useState('');
  const [turnstileResetKey, setTurnstileResetKey] = useState(0);
  const [verificationCode, setVerificationCode] = useState('');
  const [verificationEmail, setVerificationEmail] = useState('');
  const [verificationSending, setVerificationSending] = useState(false);
  const [emailVerificationEnabled, setEmailVerificationEnabled] = useState(true);
  const [publicTurnstile, setPublicTurnstile] = useState({ enabled: false, siteKey: '' });
  const [publicRechargeSettings, setPublicRechargeSettings] = useState(null);
  const [session, setSession] = useState(() => ({ token: import.meta.env.SSR ? null : getAuthToken(), user: import.meta.env.SSR ? null : getSavedUser(), apiKey: '' }));
  const [balance, setBalance] = useState(null);
  const [apiKeyLoading, setApiKeyLoading] = useState(false);
  const [apiKeyError, setApiKeyError] = useState('');
  const apiKeyRequestVersion = useRef(0);
  const keyRotation = useRef(null);
  const rotationChannel = useRef(null);
  const [paymentLoading, setPaymentLoading] = useState(false);
  const [stripeCheckout, setStripeCheckout] = useState(null);
  const WalletStripeCheckout = stripeCheckout?.component;
  const [checkoutInfo, setCheckoutInfo] = useState(null);
  const [checkoutRevision, setCheckoutRevision] = useState(0);
  const [checkoutLoading, setCheckoutLoading] = useState(false);
  const [checkoutError, setCheckoutError] = useState(false);
  const lastExpiredQuoteRefresh = useRef(0);
  const paymentRequestRef = useRef(false);
  const [selectedPlanId, setSelectedPlanId] = useState(defaultPricingPlan.id);
  const [testing, setTesting] = useState(false);
  const connectionTestController = useRef(null);
  const [testState, setTestState] = useState('idle');
  const [usageSummary, setUsageSummary] = useState(null);
  const [usageModels, setUsageModels] = useState([]);
  const [usageRecords, setUsageRecords] = useState([]);
  const [usageLoading, setUsageLoading] = useState(false);
  const [usageError, setUsageError] = useState('');
  const [affiliateDetail, setAffiliateDetail] = useState(null);
  const [affiliateLoading, setAffiliateLoading] = useState(false);
  const [affiliateError, setAffiliateError] = useState('');
  const [affiliateTransferLoading, setAffiliateTransferLoading] = useState(false);
  const [paymentOrders, setPaymentOrders] = useState([]);
  const [paymentOrdersLoading, setPaymentOrdersLoading] = useState(false);
  const [paymentOrdersError, setPaymentOrdersError] = useState('');
  const [paymentOrderCancellingId, setPaymentOrderCancellingId] = useState(null);
  const [testLatency, setTestLatency] = useState(0);
  const [testTimings, setTestTimings] = useState([]);

  const t = (key, variables) => translate(language, key, variables);
  const campaign = getModelCampaignState(campaignNow);
  const homepagePromotion = getHomepagePromotionState(campaignNow);
  const gptPromotion = getGptPromotionState(campaignNow);
  const campaignEnd = formatCampaignEnd(MODEL_CAMPAIGN.endAt, language);
  const imageLaunchActive = isModelRecentlyLaunched(imageLaunchModel, campaignNow);
  const imageModelPath = language === 'en' ? imageLaunchModel.seoPathEn : imageLaunchModel.seoPath;
  const turnstileSiteKey = publicTurnstile.siteKey || configuredTurnstileSiteKey;
  const turnstileEnabled = publicTurnstile.enabled || Boolean(configuredTurnstileSiteKey);
  const turnstileRequired = turnstileRequiredByEnv || turnstileEnabled;
  const checkoutBonusEndsAt = checkoutInfo?.recharge_bonus_tiers?.length ? getRechargeBonusEndsAt(checkoutInfo) : null;
  const rechargeBonusEndsAt = session.token ? checkoutBonusEndsAt : getRechargeBonusEndsAt(publicRechargeSettings);
  const checkoutBonusExpired = checkoutBonusEndsAt !== null && campaignNow >= checkoutBonusEndsAt;
  const rechargeLoading = checkoutLoading || checkoutBonusExpired;
  const publicRechargeBonusPercent = getPublicRechargeBonusPercent(publicRechargeSettings, campaignNow);
  const referralCode = useMemo(() => getAffiliateCodeFromSearch(import.meta.env.SSR ? '' : window.location.search), []);

  useEffect(() => {
    // A checkout may be in a different language from the user's home-page preference.
    if (entry) document.documentElement.lang = language === 'en' ? 'en' : 'zh-CN';
    else setStoredLanguage(language);
    updateSeoMetadata(pricing ? pricingMetadata(language) : {
      title: `CheapBuddy | ${t('homeTitle')}`,
      description: t('homeDescription'),
      path: '/',
    });
  }, [language, entry, pricing]);

  useEffect(() => {
    let boundaryTimer;
    const syncAndScheduleCampaign = () => {
      if (boundaryTimer !== undefined) window.clearTimeout(boundaryTimer);
      const now = new Date();
      setCampaignNow(now);
      const nextDelay = Math.min(
        getNextModelCampaignBoundaryDelay(now) ?? Infinity,
        now < CAMPAIGN_END ? CAMPAIGN_END - now : Infinity,
        rechargeBonusEndsAt !== null && now < rechargeBonusEndsAt ? rechargeBonusEndsAt - now : Infinity,
      );
      if (nextDelay < 60_000) boundaryTimer = window.setTimeout(syncAndScheduleCampaign, nextDelay);
    };
    syncAndScheduleCampaign();
    const heartbeatTimer = window.setInterval(syncAndScheduleCampaign, 60_000);
    window.addEventListener('pageshow', syncAndScheduleCampaign);
    document.addEventListener('visibilitychange', syncAndScheduleCampaign);
    return () => {
      window.removeEventListener('pageshow', syncAndScheduleCampaign);
      document.removeEventListener('visibilitychange', syncAndScheduleCampaign);
      if (boundaryTimer !== undefined) window.clearTimeout(boundaryTimer);
      window.clearInterval(heartbeatTimer);
    };
  }, [rechargeBonusEndsAt]);

  const activePlatform = platformOptions.find(({ id }) => id === platformId) || platformOptions[0];
  const displayModels = useMemo(
    () => localizeModels(models, language).map((model) => applyModelCampaign(model, campaignNow)),
    [language, campaignNow],
  );
  const campaignModel = campaign.active
    ? displayModels.find((model) => model.id === campaign.modelId && model.campaignActive)
    : null;
  const membership = isMembershipAccessMode(accessMode);
  const memberAccess = session.memberAccess?.mode === accessMode ? session.memberAccess : null;
  const memberProtocol = platformId === 'claude' ? 'anthropic' : platformId === 'opencode' ? openCodeProtocol : 'openai-compatible';
  const platformDisplayModels = useMemo(() => membership
    ? getMembershipModelsForPlatform(platformId, displayModels, memberAccess?.catalog || [], memberProtocol)
    : getModelsForPlatform(platformId, getModelsForAccessMode(displayModels, accessMode)),
  [membership, memberAccess, memberProtocol, platformId, displayModels, accessMode]);
  const chosenModelIds = membership ? memberSelected : selected;
  const selectedModels = useMemo(() => configureGrokEffort(
    platformDisplayModels.filter((model) => chosenModelIds.includes(model.id)), platformId, grokLow,
  ), [platformDisplayModels, chosenModelIds, platformId, grokLow]);
  const activeApiKey = membership ? memberAccess?.apiKey || '' : accessMode === 'gpt-promo' ? session.gptPromoApiKey || '' : session.apiKey;
  const accessProtocol = membership ? memberProtocol : platformId === 'claude' ? 'anthropic' : platformId === 'opencode' && selectedModels.some(({ id }) => id.startsWith('claude-')) ? openCodeProtocol : 'openai-compatible';
  const configDisplayModels = [...platformDisplayModels.filter((model) => model.featured), ...platformDisplayModels.filter((model) => !model.featured)];
  const homepageModels = getHomepageModels(displayModels);
  const claudeLaunchActive = homepageModels.some(model => model.guidePath === '/blog/claude-5-6' && isModelRecentlyLaunched(model, campaignNow));
  const launchModel = homepageModels.find(({ id }) => id === 'gemini-helium');
  const resetConnectionTest = () => {
    connectionTestController.current?.abort();
    connectionTestController.current = null;
    setTesting(false);
    setTestState('idle');
    setTestLatency(0);
    setTestTimings([]);
  };
  useEffect(() => resetConnectionTest,
    [showGenerator, platformId, openCodeProtocol, chosenModelIds, accessMode, session.token, grokLow]);
  useEffect(() => {
    // The test can acquire its own key. Invalidate only when an existing key goes away or changes.
    if (activeApiKey) return resetConnectionTest;
  }, [activeApiKey]);
  useEffect(() => {
    if (!showGenerator || platformId !== 'workbuddy' || !chosenModelIds.includes('grok-4.7')) setGrokLow(false);
  }, [showGenerator, platformId, chosenModelIds, session.token]);
  const consoleModels = displayModels.slice(0, 2);
  const displayPricingPlans = useMemo(() => session.token
    ? getCheckoutRechargePlans(checkoutBonusExpired ? null : checkoutInfo, language)
    : pricingPlans.map((plan) => ({
      ...plan, name: t(plan.nameKey), description: t(plan.descriptionKey), tag: plan.tagKey && t(plan.tagKey),
      bonusPercent: publicRechargeBonusPercent,
    })), [language, session.token, checkoutInfo, checkoutBonusExpired, publicRechargeBonusPercent]);
  const selectedPricingPlan = displayPricingPlans.find((plan) => plan.id === selectedPlanId) || displayPricingPlans[0];

  useEffect(() => {
    let active = true;
    setCheckoutInfo(null);
    setCheckoutError(false);
    setCheckoutLoading(Boolean(session.token));
    if (session.token) getCheckoutInfo().then((info) => {
      if (active) setCheckoutInfo(info);
    }).catch(() => {
      if (active) setCheckoutError(true);
    }).finally(() => {
      if (active) setCheckoutLoading(false);
    });
    return () => { active = false; };
  }, [session.token, checkoutRevision]);

  useEffect(() => {
    if (!session.token || !checkoutBonusExpired) return;
    const delay = Math.max(0, lastExpiredQuoteRefresh.current + 15_000 - Date.now());
    const timer = window.setTimeout(() => {
      lastExpiredQuoteRefresh.current = Date.now();
      setCheckoutRevision((revision) => revision + 1);
    }, delay);
    return () => window.clearTimeout(timer);
  }, [session.token, checkoutBonusExpired]);

  useEffect(() => {
    getPublicSettings().then((settings) => {
      setEmailVerificationEnabled(isEmailVerificationEnabled(settings));
      setPublicRechargeSettings(settings);
      setPublicTurnstile({
        enabled: Boolean(settings?.turnstile_enabled),
        siteKey: settings?.turnstile_enabled ? String(settings.turnstile_site_key || '').trim() : '',
      });
    }).catch(() => {});
  }, []);

  useEffect(() => {
    if (!session.token) return undefined;
    let active = true;
    const loadSession = async () => {
      try {
        if (isAdminPortalHost) await verifyAdminAccess();
        const profile = await getProfile();
        if (!active || getAuthToken() !== session.token) return;
        if (entry && !isAdminPortalHost) {
          window.location.replace(entry.href);
          return;
        }
        setSession((current) => ({ ...current, user: profile }));
        setBalance(profile?.balance ?? null);
      } catch (error) {
        if (!active || getAuthToken() !== session.token) return;
        if (!isAdminPortalHost && mainCustomer?.sites && ![401, 403].includes(error.status)) return;
        closeGenerator();
        clearSession();
        setSession({ token: null, user: null, apiKey: '' });
      }
    };
    loadSession();
    return () => { active = false; };
  }, [session.token, entry]);

  useEffect(() => {
    if (referralCode && !session.token && !isAdminPortalHost) {
      setAuthMode('register');
      setShowAuth(true);
    }
  }, [referralCode, session.token]);

  const notify = (message) => {
    setToast(publicMessage(message));
    window.setTimeout(() => setToast(''), 2600);
  };

  const invalidateApiKeyRequest = (force = false) => {
    if (!force && session.token && keyRotation.current === session.token) return;
    apiKeyRequestVersion.current += 1;
    setApiKeyLoading(false);
    setApiKeyError('');
    resetConnectionTest();
  };

  const closeGenerator = () => {
    invalidateApiKeyRequest(true);
    if (isMembershipAccessMode(accessMode)) {
      setAccessMode('shared');
      setSession((current) => ({ ...current, memberAccess: null }));
    }
    setShowGenerator(false);
  };

  const changePlatform = (nextPlatformId) => {
    invalidateApiKeyRequest();
    if (nextPlatformId === 'claude' && accessMode === 'gpt-promo') setAccessMode('shared');
    setPlatformId(nextPlatformId);
  };

  const changeAccessMode = async (mode) => {
    invalidateApiKeyRequest(true);
    setAccessMode(mode);
    if (isMembershipAccessMode(mode) || isMembershipAccessMode(accessMode)) {
      setSession((current) => ({ ...current, memberAccess: null }));
    }
    if (!isMembershipAccessMode(mode)) {
      setSelected((current) => [...new Set([...current, ...getModelsForAccessMode(models, mode).map(({ id }) => id)])]);
    }
    if (session.token) {
      try {
        await ensureApiKey({ validateModels: false, mode, reload: isMembershipAccessMode(mode) });
      } catch (error) {
        if (error.code !== 'STALE_API_KEY_REQUEST') notify(error.message || t('apiKeyReadFailed'));
      }
    }
  };

  const toggleModel = (id) => {
    invalidateApiKeyRequest();
    const setChosenModels = isMembershipAccessMode(accessMode) ? setMemberSelected : setSelected;
    setChosenModels((current) => {
      if (current.includes(id)) return current.filter((item) => item !== id);
      if (!platformDisplayModels.some((model) => model.id === id)) return current;
      return [...current, id];
    });
  };

  const toggleAllModels = () => {
    invalidateApiKeyRequest();
    const setChosenModels = isMembershipAccessMode(accessMode) ? setMemberSelected : setSelected;
    setChosenModels((current) => {
      const modelIds = configDisplayModels.map(({ id }) => id);
      if (modelIds.every((id) => current.includes(id))) {
        return current.filter((id) => !modelIds.includes(id));
      }
      return [...new Set([...current, ...modelIds])];
    });
  };

  const changeAccessProtocol = (protocol) => {
    invalidateApiKeyRequest();
    setOpenCodeProtocol(protocol);
  };

  useEffect(() => {
    setApiKeyError('');
    if (!session.token) setApiKeyLoading(false);
  }, [session.token]);

  useEffect(() => {
    if (!session.token || !session.user?.id || typeof BroadcastChannel === 'undefined') return;
    const channel = new BroadcastChannel(`cheapbuddy-key-rotation-${session.user.id}`);
    rotationChannel.current = channel;
    channel.onmessage = ({ data: mode }) => {
      if (!['shared', 'gpt-promo'].includes(mode) || getAuthToken() !== session.token) return;
      const field = mode === 'gpt-promo' ? 'gptPromoApiKey' : 'apiKey';
      setSession((current) => current.token === session.token ? { ...current, [field]: '' } : current);
      if (mode === accessMode && !keyRotation.current) {
        invalidateApiKeyRequest();
        setApiKeyError(t('apiKeyRotatedElsewhere'));
      }
    };
    return () => {
      rotationChannel.current = null;
      channel.close();
    };
  }, [session.token, session.user?.id, accessMode, language]);

  const ensureApiKey = async ({
    validateModels = true, mode = accessMode, authSession = session, reload = false, createIfMissing = true,
  } = {}) => {
    if (!authSession.token) return '';
    if (keyRotation.current === authSession.token || getAuthToken() !== authSession.token) {
      throw Object.assign(new Error(t('syncingKey')), { code: 'STALE_API_KEY_REQUEST' });
    }
    const requestVersion = ++apiKeyRequestVersion.current;
    const requireCurrentRequest = () => {
      if (requestVersion !== apiKeyRequestVersion.current || getAuthToken() !== authSession.token) {
        const error = new Error(t('loginForConfig'));
        error.code = 'STALE_API_KEY_REQUEST';
        throw error;
      }
    };
    setApiKeyLoading(true);
    setApiKeyError('');
    const memberMode = isMembershipAccessMode(mode);
    let memberAccessLoaded = false;
    try {
      if (memberMode) {
        const cached = authSession.memberAccess?.mode === mode ? authSession.memberAccess.apiKey : '';
        if (reload && cached) {
          setSession((current) => current.token === authSession.token ? { ...current, memberAccess: null } : current);
        }
        const access = await getMembershipTextAccess({
          mode, baseUrl: connectionBaseUrl, authToken: authSession.token, apiKey: reload ? '' : cached, createIfMissing,
        });
        requireCurrentRequest();
        setSession((current) => current.token === authSession.token
          ? { ...current, memberAccess: { mode, apiKey: access.apiKey, catalog: access.catalog } } : current);
        memberAccessLoaded = true;
        if (validateModels) {
          const allowed = getMembershipModelsForPlatform(platformId, selectedModels, access.catalog, accessProtocol);
          if (!selectedModels.length || allowed.length !== selectedModels.length) throw new Error(t('membershipModelAccessChanged'));
        }
        return access.apiKey;
      }
      const keyField = mode === 'gpt-promo' ? 'gptPromoApiKey' : 'apiKey';
      const getKey = mode === 'gpt-promo' ? getOrCreateGptPromoApiKey : getOrCreateSharedApiKey;
      const apiKey = await getKey({ baseUrl: connectionBaseUrl, models: validateModels ? selectedModels : [], apiKey: reload ? '' : authSession[keyField], validateModels });
      requireCurrentRequest();
      setSession((current) => current.token === authSession.token ? { ...current, [keyField]: apiKey } : current);
      return apiKey;
    } catch (error) {
      requireCurrentRequest();
      if (memberMode && !memberAccessLoaded) {
        setSession((current) => current.token === authSession.token ? { ...current, memberAccess: null } : current);
        const messageKey = {
          MEMBER_API_KEY_GROUP_UNAVAILABLE: 'membershipGroupUnavailable',
          MEMBER_API_KEY_GROUP_MISMATCH: 'membershipKeyChanged',
          API_KEY_UNAVAILABLE: 'membershipKeyUnavailable',
        }[error.code];
        if (messageKey) error = Object.assign(new Error(t(messageKey)), { code: error.code });
      }
      setApiKeyError(error.message || t('apiKeyReadFailed'));
      throw error;
    } finally {
      if (requestVersion === apiKeyRequestVersion.current) setApiKeyLoading(false);
    }
  };

  useEffect(() => {
    const { token } = session;
    if (!showGenerator || !token || isAdminPortalHost) return;
    let version = 0;
    let resumeFrame;
    const refreshModes = async () => {
      const request = ++version;
      const modes = await listMembershipAccessModes(token).catch(() => []);
      if (request === version && getAuthToken() === token) setMembershipOptions({ token, modes });
    };
    const resume = () => {
      resumeFrame = undefined;
      if (document.hidden || getAuthToken() !== token) return;
      void refreshModes();
      if (isMembershipAccessMode(accessMode)) {
        resetConnectionTest();
        void ensureApiKey({ validateModels: false, reload: true, createIfMissing: false }).catch(() => {});
      }
    };
    const onFocus = () => {
      if (!document.hidden && resumeFrame === undefined) resumeFrame = window.requestAnimationFrame(resume);
    };
    const onPageShow = (event) => { if (event.persisted) onFocus(); };
    const onStorage = (event) => {
      if ((event.key === 'cheapbuddy_auth_token' || event.key === null) && getAuthToken() !== token) closeGenerator();
    };
    void refreshModes();
    window.addEventListener('focus', onFocus);
    window.addEventListener('pageshow', onPageShow);
    window.addEventListener('storage', onStorage);
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      version += 1;
      if (resumeFrame !== undefined) window.cancelAnimationFrame(resumeFrame);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('pageshow', onPageShow);
      window.removeEventListener('storage', onStorage);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, [showGenerator, session.token, accessMode, language]);

  const refreshUserApiKey = async () => {
    const { token } = session;
    if (isMembershipAccessMode(accessMode) || !activeApiKey || !token || getAuthToken() !== token
      || apiKeyLoading || keyRotation.current === token) return;
    keyRotation.current = token;
    const requestVersion = ++apiKeyRequestVersion.current;
    const keyField = accessMode === 'gpt-promo' ? 'gptPromoApiKey' : 'apiKey';
    const isCurrent = () => getAuthToken() === token && requestVersion === apiKeyRequestVersion.current;
    const updateKey = (key) => setSession((current) => current.token === token && current[keyField] === activeApiKey
      ? { ...current, [keyField]: key } : current);
    setApiKeyLoading(true);
    setApiKeyError('');
    try {
      const key = await rotateApiKey(activeApiKey, token);
      if (getAuthToken() !== token) return;
      updateKey(key);
      rotationChannel.current?.postMessage(accessMode);
      if (isCurrent()) notify(t('apiKeyRotated'));
    } catch {
      if (getAuthToken() !== token) return;
      // The server may have completed the change even if its response was lost.
      updateKey('');
      rotationChannel.current?.postMessage(accessMode);
      if (isCurrent()) setApiKeyError(t('apiKeyRotationFailed'));
    } finally {
      if (keyRotation.current === token) keyRotation.current = null;
      if (requestVersion === apiKeyRequestVersion.current) setApiKeyLoading(false);
    }
  };

  const copyUserApiKey = async () => {
    try {
      const apiKey = await ensureApiKey({ validateModels: false });
      if (!apiKey) throw new Error(t('missingApiKey'));
      await writeClipboard(apiKey);
      notify(t('apiKeyCopied'));
    } catch (error) {
      if (error.code !== 'STALE_API_KEY_REQUEST') notify(error.message || t('copyFailed'));
    }
  };

  const loadUsage = async () => {
    if (!session.token) return;
    setUsageLoading(true);
    setUsageError('');
    try {
      const endDate = new Date();
      const startDate = new Date(endDate);
      startDate.setDate(startDate.getDate() - 29);
      const toDate = (date) => date.toISOString().slice(0, 10);
      const range = { start_date: toDate(startDate), end_date: toDate(endDate) };
      const [stats, modelResult, mediaResult, recordResult] = await Promise.all([
        getUsageDashboardStats(),
        getUsageDashboardModels(range),
        listApiKeys().then((keys) => findApiKeyForGroup(keys, OPENAI_API_KEY_GROUP_ID)?.key || '').then((apiKey) => getMediaUsageDashboardModels(apiKey, range)).catch((error) => {
          if (error?.status !== 404 && error?.status !== 405) console.warn('Media usage is unavailable', error);
          return { models: [], summary: {} };
        }),
        getUsageRecords({ page: 1, page_size: 8, ...range }).catch((error) => {
          if (error?.status !== 404 && error?.status !== 405) console.warn('Usage records are unavailable', error);
          return null;
        }),
      ]);
      const textModels = Array.isArray(modelResult?.models) ? modelResult.models : Array.isArray(modelResult) ? modelResult : [];
      const mediaModels = Array.isArray(mediaResult?.models) ? mediaResult.models : [];
      setUsageSummary(stats || {});
      setUsageModels(mergeUsageModels(textModels, mediaModels));
      setUsageRecords(mapUsageRecords(recordResult?.items || recordResult?.data || [], models));
    } catch (error) {
      setUsageError(error.message || t('usageSyncFailed'));
    } finally {
      setUsageLoading(false);
    }
  };

  const loadAffiliate = async () => {
    if (!session.token) return;
    setAffiliateLoading(true);
    setAffiliateError('');
    try {
      setAffiliateDetail(normalizeAffiliateDetail(await getAffiliateDetail()));
    } catch (error) {
      setAffiliateError(error.code === 'REQUEST_TIMEOUT' ? t('affiliateRequestTimeout') : error.message || t('affiliateLoadFailed'));
    } finally {
      setAffiliateLoading(false);
    }
  };

  const loadPaymentOrders = async () => {
    if (!session.token) return;
    setPaymentOrdersLoading(true);
    setPaymentOrdersError('');
    try {
      const result = await listPaymentOrders();
      const items = Array.isArray(result) ? result : result?.items || result?.data?.items || [];
      setPaymentOrders(items);
    } catch (error) {
      setPaymentOrdersError(error.message || t('paymentOrdersLoadFailed'));
    } finally {
      setPaymentOrdersLoading(false);
    }
  };

  const openAccount = async () => {
    if (!session.token) {
      setShowAuth(true);
      return;
    }
    setShowAccount(true);
    await loadUsage();
  };

  useEffect(() => {
    // The home sections mount after the browser first resolves a cross-page fragment.
    const section = window.location.hash.slice(1);
    if (['models', 'how', 'pricing', 'guide', 'generator', 'special'].includes(section)) {
      document.getElementById(section)?.scrollIntoView({ behavior: 'instant' });
    }
  }, []);

  useEffect(() => {
    const openAccountLink = () => {
      if (window.location.hash === '#account') openAccount();
    };
    openAccountLink();
    window.addEventListener('hashchange', openAccountLink);
    return () => window.removeEventListener('hashchange', openAccountLink);
  }, [session.token]);

  const openAffiliate = async () => {
    if (!session.token) {
      setShowAuth(true);
      return;
    }
    setShowAffiliate(true);
    await loadAffiliate();
  };

  const openPaymentOrders = async () => {
    if (!session.token) {
      setShowAuth(true);
      return;
    }
    setShowAccount(false);
    setShowPaymentOrders(true);
    await loadPaymentOrders();
  };

  useEffect(() => {
    setStripeCheckout(null);
    if (window.location.pathname === '/payment/result') void openPaymentOrders();
  }, [session.token]);

  const cancelUserPaymentOrder = async (orderId) => {
    if (!orderId || paymentOrderCancellingId) return;
    setPaymentOrderCancellingId(orderId);
    try {
      await cancelPaymentOrder(orderId);
      notify(t('paymentOrderCancelSuccess'));
      await loadPaymentOrders();
    } catch (error) {
      setPaymentOrdersError(error.message || t('paymentOrdersLoadFailed'));
    } finally {
      setPaymentOrderCancellingId(null);
    }
  };

  const copyAffiliateValue = async (value, successKey) => {
    try {
      await writeClipboard(value);
      notify(t(successKey));
    } catch {
      notify(t('copyFailed'));
    }
  };

  const transferAffiliateBalance = async () => {
    if (!affiliateDetail || affiliateDetail.availableQuota <= 0 || affiliateTransferLoading) return;
    setAffiliateTransferLoading(true);
    setAffiliateError('');
    try {
      const result = await transferAffiliateQuota();
      const nextBalance = Number(result?.balance);
      if (Number.isFinite(nextBalance)) {
        setBalance(nextBalance);
        setSession((current) => ({ ...current, user: current.user ? { ...current.user, balance: nextBalance } : current.user }));
      }
      notify(t('affiliateTransferSuccess', { amount: formatLedgerAmount(result?.transferred_quota || 0) }));
      await loadAffiliate();
    } catch (error) {
      setAffiliateError(error.code === 'REQUEST_TIMEOUT' ? t('affiliateRequestTimeout') : error.message || t('affiliateTransferFailed'));
    } finally {
      setAffiliateTransferLoading(false);
    }
  };

  const openGenerator = async ({ reload = false } = {}) => {
    if (!session.token) {
      setShowAuth(true);
      return;
    }
    setShowGenerator(true);
    try {
      await ensureApiKey({ validateModels: false, reload });
    } catch (error) {
      if (error.code !== 'STALE_API_KEY_REQUEST') notify(error.message || t('apiKeyReadFailed'));
    }
  };

  const openGptPromotion = async () => {
    if (platformId === 'claude') changePlatform('workbuddy');
    const changed = changeAccessMode('gpt-promo');
    if (!session.token) setShowAuth(true);
    else setShowGenerator(true);
    await changed;
  };

  const switchAuthMode = (mode) => {
    setAuthMode(mode);
    setAuthError('');
    setTurnstileToken('');
    setTurnstileError('');
    setVerificationCode('');
    setVerificationEmail('');
    setTurnstileResetKey((current) => current + 1);
  };

  const isExistingUserError = (error) => /exist|已存在|already/i.test(error?.message || '');

  const sendRegistrationVerificationCode = async () => {
    const email = authForm.email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setAuthError(t('enterEmailFirst'));
      return;
    }
    if (turnstileRequired && !turnstileSiteKey) {
      setAuthError(t('turnstileNotConfigured'));
      return;
    }
    if (turnstileRequired && !turnstileToken) {
      setAuthError(t('completeTurnstile'));
      return;
    }
    setVerificationSending(true);
    setAuthError('');
    try {
      await sendVerificationCode(email, turnstileToken);
      setVerificationEmail(email.toLowerCase());
      setVerificationCode('');
      setTurnstileToken('');
      setTurnstileError('');
      setTurnstileResetKey((current) => current + 1);
      setAuthError('');
    } catch (error) {
      setAuthError(error.message || t('verificationCodeSendFailed'));
    } finally {
      setVerificationSending(false);
    }
  };

  const handleAuthEmailChange = (email) => {
    setAuthForm((current) => ({ ...current, email }));
    if (verificationEmail && verificationEmail !== email.trim().toLowerCase()) {
      setVerificationEmail('');
      setVerificationCode('');
      setTurnstileToken('');
      setTurnstileError('');
      setTurnstileResetKey((current) => current + 1);
    }
    setAuthError('');
  };

  const handleAuthPasswordChange = (password) => {
    setAuthForm((current) => ({ ...current, password }));
    setAuthError('');
  };

  const handleVerificationCodeChange = (code) => {
    setVerificationCode(code.replace(/\D/g, '').slice(0, 6));
    setAuthError('');
  };

  const submitLogin = async (event) => {
    event.preventDefault();
    if (isAdminPortalHost && authMode === 'register') {
      setAuthError(t('adminLoginOnly'));
      return;
    }
    if (turnstileRequired && !turnstileSiteKey) {
      setAuthError(t('turnstileNotConfigured'));
      return;
    }
    const registrationVerificationValid = hasValidRegistrationVerification({
      emailVerificationEnabled,
      email: authForm.email,
      verificationEmail,
      verificationCode,
    });
    if (turnstileRequired && !turnstileToken && !(authMode === 'register' && emailVerificationEnabled && registrationVerificationValid)) {
      setAuthError(t('completeTurnstile'));
      return;
    }
    if (authMode === 'register' && emailVerificationEnabled && !verificationEmail) {
      setAuthError(t('sendVerificationCodeFirst'));
      return;
    }
    if (authMode === 'register' && emailVerificationEnabled && verificationEmail !== authForm.email.trim().toLowerCase()) {
      setAuthError(t('verificationEmailChanged'));
      return;
    }
    if (authMode === 'register' && emailVerificationEnabled && !/^\d{6}$/.test(verificationCode.trim())) {
      setAuthError(t('enterVerificationCode'));
      return;
    }
    setAuthLoading(true);
    setAuthError('');
    try {
      let result;
      let action = authMode;
      if (authMode === 'register') {
        try {
          const verificationPayload = getRegistrationVerificationPayload({ emailVerificationEnabled, turnstileToken, verificationCode });
          result = await registerUser(authForm.email.trim(), authForm.password, verificationPayload.turnstileToken, referralCode, verificationPayload.verificationCode);
        } catch (error) {
          if (isEmailVerificationRequiredError(error)) {
            setEmailVerificationEnabled(true);
            setVerificationEmail('');
            setVerificationCode('');
            setTurnstileToken('');
            setTurnstileError('');
            setTurnstileResetKey((current) => current + 1);
            throw new Error(t('sendVerificationCodeFirst'));
          }
          if (!isExistingUserError(error)) throw error;
          switchAuthMode('login');
          throw new Error(t('alreadyRegistered'));
        }
      } else {
        result = await loginUser(authForm.email.trim(), authForm.password, turnstileToken);
      }
      if (result.requires_2fa) throw new Error(t('twoFactorRequired'));
      if (!isAdminPortalHost && mainCustomer) result = await mainCustomer.login(result);
      invalidateApiKeyRequest(true);
      const initialMode = isMembershipAccessMode(accessMode) ? 'shared' : accessMode;
      if (initialMode !== accessMode) setAccessMode(initialMode);
      saveSession(result);
      const nextSession = { token: result.access_token, user: result.user, apiKey: '', gptPromoApiKey: '' };
      if (isAdminPortalHost && action === 'login') {
        try {
          await verifyAdminAccess();
        } catch {
          clearSession();
          throw new Error(t('adminAccessDenied'));
        }
      }
      // Return before mounting the home-page account effects. An aborted profile
      // fetch during navigation would clear the session we just saved.
      if (entry) {
        window.location.replace(entry.href);
        return;
      }
      setSession(nextSession);
      setBalance(result.user?.balance ?? null);
      setShowAuth(false);
      if (action === 'register') {
        try {
          await ensureApiKey({ validateModels: false, mode: initialMode, authSession: nextSession });
          setShowGenerator(true);
          notify(t('registerSuccess'));
        } catch (error) {
          if (error.code === 'STALE_API_KEY_REQUEST') return;
          setShowGenerator(true);
          notify(t('registerKeyFailed', { message: error.message || t('apiKeyReadFailed') }));
        }
      } else {
        if (isAdminPortalHost) setShowAdminPicker(true);
        notify(t('loginSuccess'));
      }
    } catch (error) {
      setAuthError(error.message || t(authMode === 'register' ? 'registerFailed' : 'loginFailed'));
    } finally {
      setAuthLoading(false);
    }
  };

  const startRecharge = async (plan = defaultPricingPlan) => {
    if (paymentRequestRef.current || stripeCheckout) return;
    if (!plan) return notify(language === 'en' ? 'No recharge offer is available.' : '当前暂无可用的充值商品。');
    if (!session.token) {
      setSelectedPlanId(plan.id);
      setShowAuth(true);
      return;
    }
    paymentRequestRef.current = true;
    setSelectedPlanId(plan.id);
    setPaymentLoading(true);
    try {
      const checkout = await getCheckoutInfo();
      if (getAuthToken() !== session.token) return;
      setCheckoutInfo(checkout);
      const currentOffer = getCheckoutRechargePlans(checkout, language).find((offer) => offer.id === plan.id);
      if (!currentOffer) throw new Error(language === 'en' ? 'This recharge offer is unavailable. Please refresh.' : '该充值商品暂不可用，请刷新后重试。');
      const bonusEndsAt = getRechargeBonusEndsAt(checkout);
      if (currentOffer.bonusPercent > 0 && bonusEndsAt !== null && Date.now() >= bonusEndsAt) {
        setCheckoutRevision((revision) => revision + 1);
        notify(t('rechargeQuoteChanged'));
        return;
      }
      if (plan.creditedBalance !== undefined && (currentOffer.payAmount !== plan.payAmount || currentOffer.creditedBalance !== plan.creditedBalance)) {
        notify(t('rechargeQuoteChanged'));
        return;
      }
      const paymentType = currentOffer.paymentType;
      const stripe = isStripePaymentType(paymentType);
      const stripeModule = stripe ? await import('./WalletStripeCheckout.jsx') : null;
      if (getAuthToken() !== session.token) return;
      const paymentResultUrl = `${window.location.origin}/payment/result`;
      const order = await createPaymentOrder({
        amount: currentOffer.amount, payment_type: paymentType, order_type: 'balance', payment_source: 'cheapbuddy',
        expected_pay_amount: currentOffer.payAmount, expected_credited_amount: currentOffer.creditedBalance,
        return_url: paymentResultUrl, is_mobile: window.innerWidth < 700,
      });
      if (getAuthToken() !== session.token) return;
      const orderId = order?.order_id;
      const hasOrderId = Number.isSafeInteger(orderId) && orderId > 0;
      const quoteMatches = matchesRechargeOrderQuote(order, currentOffer);
      const hasStripeCredentials = Boolean(order?.client_secret && order?.stripe_publishable_key);
      if (!hasOrderId || !quoteMatches || (stripe && !hasStripeCredentials)) {
        if (hasOrderId && order.status === 'PENDING') await cancelPaymentOrder(orderId).catch(() => {});
        if (!quoteMatches) setCheckoutRevision((revision) => revision + 1);
        return notify(t(!quoteMatches ? 'rechargeQuoteChanged' : 'paymentFailed'));
      }
      if (stripeModule) {
        const returnUrl = new URL(paymentResultUrl);
        returnUrl.searchParams.set('order_id', String(orderId));
        setShowPaywall(false);
        setStripeCheckout({ token: session.token, component: stripeModule.WalletStripeCheckout, details: {
          orderId, publishableKey: order.stripe_publishable_key, clientSecret: order.client_secret,
          paymentLabel: formatPaymentOrderAmount(order), expiresAt: order.expires_at, returnUrl: returnUrl.toString(),
        } });
      } else if (order.pay_url) window.location.assign(order.pay_url);
      else if (order.qr_code) notify(t('orderCreatedQr'));
      else notify(t('orderCreated'));
    } catch (error) {
      if (error?.reason === 'RECHARGE_QUOTE_CHANGED') {
        setCheckoutRevision((revision) => revision + 1);
        notify(t('rechargeQuoteChanged'));
      } else if (error?.reason === 'REQUEST_TIMEOUT') {
        notify(t('rechargeRequestTimeout'));
        void openPaymentOrders();
      } else if (error?.reason === 'TOO_MANY_PENDING') {
        const maxPending = error.metadata?.max || '';
        notify(t('paymentTooManyPending', { max: maxPending }));
        setShowAccount(false);
        setShowPaymentOrders(true);
        loadPaymentOrders();
      } else {
        notify(error.message || t('paymentFailed'));
      }
    } finally {
      setPaymentLoading(false);
      paymentRequestRef.current = false;
    }
  };

  const openPaywall = () => {
    setShowAccount(false);
    closeGenerator();
    setShowPaywall(true);
  };

  const downloadConfig = async () => {
    if (!session.token) {
      setAuthMode('login');
      setShowAuth(true);
      notify(t('loginForConfig'));
      return;
    }
    if (!selectedModels.length) return notify(t('selectModelFirst'));
    try {
      const apiKey = await ensureApiKey();
      if (!apiKey) throw new Error(t('missingApiKey'));
      const artifact = createPlatformArtifact(platformId, { models: selectedModels, apiKey, baseUrl, protocol: accessProtocol });
      downloadTextFile(artifact.filename, artifact.content, artifact.mimeType);
      notify(t('configDownloaded', { filename: artifact.filename, platform: activePlatform.name }));
    } catch (error) {
      if (error.code !== 'STALE_API_KEY_REQUEST') notify(error.message || t('apiKeyReadFailed'));
    }
  };

  const copyConfig = async () => {
    if (!session.token) {
      setAuthMode('login');
      setShowAuth(true);
      notify(t('loginForConfig'));
      return;
    }
    if (!selectedModels.length) return notify(t('selectModelFirst'));
    try {
      const apiKey = await ensureApiKey();
      if (!apiKey) throw new Error(t('missingApiKey'));
      const artifact = createPlatformArtifact(platformId, { models: selectedModels, apiKey, baseUrl, protocol: accessProtocol });
      await writeClipboard(artifact.content);
      notify(t('configCopied', { platform: activePlatform.name }));
    } catch (error) {
      if (error.code !== 'STALE_API_KEY_REQUEST') notify(error.message || t('copyFailed'));
    }
  };

  const copyInstallPrompt = async () => {
    if (!session.token) {
      setAuthMode('login');
      setShowAuth(true);
      notify(t('loginForPrompt'));
      return;
    }
    if (!selectedModels.length) return notify(t('selectModelFirst'));
    try {
      const apiKey = await ensureApiKey();
      if (!apiKey) throw new Error(t('missingApiKey'));
      const artifact = createPlatformArtifact(platformId, { models: selectedModels, apiKey, baseUrl, protocol: accessProtocol });
      await writeClipboard(buildInstallPrompt(artifact, language));
      notify(t('promptCopied', { platform: activePlatform.name }));
    } catch (error) {
      if (error.code !== 'STALE_API_KEY_REQUEST') notify(error.message || t('copyFailed'));
    }
  };

  const copyMediaMcpPrompt = async (targetPlatformId) => {
    try {
      await writeClipboard(buildMediaMcpInstallPrompt(targetPlatformId, language));
      const target = mediaMcpPlatformOptions.find(({ id }) => id === targetPlatformId);
      notify(t('mediaMcpPromptCopied', { platform: target?.name || targetPlatformId }));
    } catch (error) {
      notify(error.message || t('copyFailed'));
    }
  };

  const testConnection = async () => {
    if (!selectedModels.length) {
      notify(t('selectModelFirst'));
      return;
    }
    setTesting(true);
    connectionTestController.current?.abort();
    const controller = new AbortController();
    connectionTestController.current = controller;
    let timeoutId;
    setTestState('idle');
    setTestLatency(0);
    setTestTimings([]);
    const startedAt = performance.now();

    try {
      const apiKey = await ensureApiKey();
      if (controller !== connectionTestController.current) return;
      if (!apiKey) throw new Error(t('missingApiKey'));
      for (const model of selectedModels) {
        // ensureApiKey already checked the entire selection against /models.
        if (model.modality && model.modality !== 'text') continue;
        const protocolRequest = buildConnectionTestRequest(platformId, {
          baseUrl: connectionBaseUrl, model, protocol: accessProtocol,
        });
        clearTimeout(timeoutId);
        timeoutId = setTimeout(() => controller.abort(), 60_000);
        const sentAt = performance.now();
        const response = await fetch(protocolRequest.url, {
          signal: controller.signal,
          method: protocolRequest.method || 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
            ...(protocolRequest.headers || {}),
          },
          body: protocolRequest.body ? JSON.stringify(protocolRequest.body) : undefined,
        });
        if (!response.ok) {
          const body = parseConnectionTestResponse(await response.text().catch(() => ''));
          throw new Error(`${model.id}: ${body.error?.message || body.message || t('apiRequestFailed', { status: response.status })}`);
        }
        if (!response.headers.get('content-type')?.toLowerCase().includes('text/event-stream')) {
          await response.body?.cancel().catch(() => {});
          throw new Error(`${model.id}: ${t('streamingResponseRequired')}`);
        }
        const complete = await readConnectionStream(response.body, protocolRequest, () => {
          if (controller.signal.aborted) return;
          const firstTextMs = Math.max(1, Math.round(performance.now() - sentAt));
          setTestTimings(current => [...current, { id: model.id, firstTextMs }]);
        });
        if (controller !== connectionTestController.current) return;
        controller.signal.throwIfAborted();
        if (!complete) {
          throw new Error(`${model.id}: ${t('badModelResponse')}`);
        }
      }

      setTestLatency(Math.max(1, Math.round(performance.now() - startedAt)));
      setTestState('success');
    } catch (error) {
      if (controller !== connectionTestController.current) return;
      setTestState('error');
      notify(controller.signal.aborted ? t('connectionTestTimeout') : error.message || t('connectionTestFailed'));
    } finally {
      clearTimeout(timeoutId);
      if (controller === connectionTestController.current) {
        connectionTestController.current = null;
        setTesting(false);
      }
    }
  };

  const logout = () => {
    closeGenerator();
    if (!isAdminPortalHost) void mainCustomer?.logout();
    clearSession();
    setSession({ token: null, user: null, apiKey: '' });
    setBalance(null);
    setUsageSummary(null);
    setUsageModels([]);
    setUsageRecords([]);
    setAffiliateDetail(null);
    setAffiliateError('');
    setShowAccount(false);
    setShowAffiliate(false);
    notify(t('loggedOut'));
  };

  const rechargePlans = <RechargePlanCards checkoutLoading={rechargeLoading} checkoutError={checkoutError} plans={displayPricingPlans}
    selectedPlanId={selectedPlanId} paymentLoading={paymentLoading} onRecharge={startRecharge} language={language} t={t} bonusEndsAt={rechargeBonusEndsAt} />;

  return <div id="top" className="app-shell">
    <div className="noise" />
    {!pricing && !import.meta.env.SSR && !isAdminPortalHost && <LaunchNotice promotion={homepagePromotion} model={displayModels.find(({ id }) => id === 'gemini-helium')} language={language} t={t} />}
    <SiteHeader home={!pricing} pricing={pricing} referralCode={referralCode} showCreation={!isAdminPortalHost}
      language={language} onLanguageChange={changeLanguage} signedIn={Boolean(session.token)}
      openAccount={openAccount} openGenerator={openGenerator} />

    <main>{pricing ? <PricingPage models={homepageModels} t={t}>{rechargePlans}</PricingPage> : <>
      {!import.meta.env.SSR && !isAdminPortalHost && <NewYearOffer t={t} now={campaignNow} />}
      {imageLaunchActive && <aside className="model-launch-banner" aria-labelledby="image-launch-title">
        <div className="model-launch-inner section-wrap">
          <div className="model-launch-copy"><span className="model-new-badge">NEW</span><div><strong id="image-launch-title">{t('imageLaunchTitle')}</strong><p>{t('imageLaunchDescription')}</p></div></div>
          <div className="model-launch-actions"><a className="model-launch-primary" href={`${imageModelPath}#request`}>{t('imageLaunchStart')} <Icon name="arrow" size={14} /></a><a href="/api-docs#api-image">{t('imageLaunchDocs')}</a></div>
        </div>
      </aside>}
      <section className="hero section-wrap">
        <HeroCopy t={t} count={homepageModels.length} openGenerator={openGenerator} />
      </section>
      <HomeOffers t={t} language={language} launchModel={launchModel} claudeLaunchActive={claudeLaunchActive} homepagePromotion={homepagePromotion} gptPromotion={gptPromotion}
        campaignModel={campaignModel} campaignEnd={campaignEnd} openGptPromotion={openGptPromotion} />

      <section id="models" className="models-section section-wrap">
        <div className="section-heading"><span className="section-index">01</span><div><h2>{t('modelShelfTitle')}</h2><p>{t('modelShelfLead', { count: homepageModels.length })}</p></div><a href="#generator" className="heading-link" onClick={(event) => { event.preventDefault(); openGenerator(); }}>{t('startCombining')} <Icon name="arrow" size={15} /></a></div>
        <p className="model-protocol-note">{t('claudeProtocolSupport')}</p>
        <div className="model-grid">{homepageModels.map((model) => <article className={`model-card model-card-${model.modality}${model.campaignActive ? ' model-card-campaign' : ''}${isModelRecentlyLaunched(model, campaignNow) ? ' model-card-new' : ''}`} key={model.id}>
          <div className="model-card-top"><ModelMark model={model} /><div className="model-card-labels">
            {isModelRecentlyLaunched(model, campaignNow) && <span className="model-new-badge">NEW</span>}
            <span className="model-state"><span className="mini-dot" /> {model.campaignActive ? t(model.campaignId === gptPromotion.id ? 'gptPromotionBadge' : 'campaignModelBadge') : t('available')}</span>
          </div></div>
          <div className="model-card-name"><small>{model.vendor} / {model.short}</small><h3>{model.guidePath ? <a href={model.guidePath}>{model.id}</a> : model.seoPath ? <a href={language === 'en' ? model.seoPathEn || model.seoPath : model.seoPath}>{model.id}</a> : model.id}</h3></div><p>{model.description}</p>
          {model.showPricing === false ? <div className="model-api-summary"><span>OpenAI-compatible</span><code>POST /v1{model.endpointPath}</code></div> : <div className="model-prices" title={model.priceUnit}>{model.modality === 'text' ? <><strong>{t('officialModelPrice')}</strong><span>{t('input')} <b>{model.input}</b> / M</span><span>{t('output')} <b>{model.output}</b> / M</span></> : <><span>{model.billingUnit}</span><span><b>{model.input}</b> · <b>{model.output}</b></span></>}</div>}
          {model.campaignActive && <div className="model-prices model-campaign-prices" title={model.campaignPriceUnit}><strong>{t(model.campaignId === gptPromotion.id ? 'gptPromotionPrice' : 'campaignCustomerPrice')}</strong><span>{t('input')} <b>{model.campaignInput}</b> / M</span><span>{t('output')} <b>{model.campaignOutput}</b> / M</span></div>}
          {model.campaignId === gptPromotion.id && <p>{t('gptPromotionWarning')}</p>}
          {model.modality === 'text' && model.showPricing !== false && model.retailInput && model.retailOutput && <div className="model-prices model-retail-prices" title={model.retailPriceUnit}><strong>{t(model.campaignId === gptPromotion.id ? 'sharedGroupPrice' : 'retailModelPrice')}</strong><span>{t('input')} <b>{model.retailInput}</b> / M</span><span>{t('output')} <b>{model.retailOutput}</b> / M</span></div>}
          {model.channelId === 'claude' && <div className="model-cache-prices"><span>{t('officialModelPrice')}: {model.priceUnit}</span>{model.campaignPriceUnit && <span>{t('campaignCustomerPrice')}: {model.campaignPriceUnit}</span>}{model.retailPriceUnit && <span>{t('retailModelPrice')}: {model.retailPriceUnit}</span>}<a href={model.priceSourceUrl} target="_blank" rel="noopener noreferrer">{t('officialPricingSource')} ↗ · {model.priceCheckedAt}</a><span>{t('claudePricePolicy')}</span></div>}
          <div className="model-card-meta"><span className={`model-modality model-modality-${model.modality}`}>{model.modality === 'image' ? t('imageModel') : model.modality === 'video' ? t('videoModel') : t('textModel')}</span>{model.seoPath ? <a className="model-detail-link" href={language === 'en' ? model.seoPathEn || model.seoPath : model.seoPath}>{language === 'zh' ? '查看模型页 ↗' : 'Model page ↗'}</a> : <b>{model.endpointPath}</b>}</div>
          {model.id === imageLaunchModel.id && <a className="model-docs-link" href="/api-docs#api-image">{t('imageLaunchDocs')} <Icon name="arrow" size={14} /></a>}
        </article>)}</div>
        <div className="shelf-note"><span className="shelf-line" /><span>{t('priceNote')}</span><span className="shelf-line" /></div>
      </section>

      <section id="how" className="steps-section section-wrap">
        <div className="section-heading compact"><span className="section-index">02</span><div><h2>{t('howTitle')}</h2><p>{t('howLead')}</p></div></div>
        <div className="step-grid">
          {[['01', 'stepRegister', 'stepRegisterText', '¥'], ['02', 'stepChoose', 'stepChooseText', '✦'], ['03', 'stepImport', 'stepImportText', '{ }']].map(([number, titleKey, textKey, mark], index) => <div className="step-card" key={number}><span className="step-number">{number}</span><div className={`step-visual step-visual-${index + 1}`}><span>{mark}</span></div><h3>{t(titleKey)}</h3><p>{t(textKey)}</p>{index < 2 && <span className="step-arrow"><Icon name="arrow" size={16} /></span>}</div>)}
        </div>
      </section>

      <section id="generator" className="generator-section section-wrap">
        <div className="generator-panel"><div className="generator-copy"><span className="section-index">03</span><h2>{t('generatorTitle')}<br /><em>{t('generatorTitleAccent')}</em></h2><p>{t('generatorLead')}</p><div className="generator-perks"><span><Icon name="shield" size={17} /> {t('boundKey')}</span><span><Icon name="bolt" size={17} /> {t('readyNow')}</span></div><button className="button button-primary" onClick={openGenerator}>{t('openConfigCenter')} <Icon name="arrow" /></button></div><div className="mini-console"><div className="console-bar"><span><i /><i /><i /></span><small>cheapbuddy / models.json</small><span className="console-live">● {t('live')}</span></div><pre><code><span className="code-key">models</span>: [{consoleModels.map((model, index) => <span key={model.id}><br />  {'{'} <span className="code-key">id</span>: <span className="code-string">"{model.id}"</span>,<br />    <span className="code-key">name</span>: <span className="code-string">"{model.short}"</span>,<br />    <span className="code-key">url</span>: <span className="code-string">{JSON.stringify(baseUrl + '/chat/completions')}</span><br />  {'}'}{index < consoleModels.length - 1 ? ',' : ''}</span>)}<br />]</code></pre><div className="console-footer"><span><span className="mini-dot" /> {t('modelsReady', { count: homepageModels.length })}</span><span>JSON</span></div></div></div>
      </section>

      <section id="pricing" className="pricing-section section-wrap">
        <div className="pricing-head"><div><span className="section-index">04</span><h2>{t('pricingTitle')}<br /><em>{t('pricingTitleAccent')}</em></h2></div><p>{t('pricingLead')}</p></div>
        {rechargePlans}
        <p className="pricing-footnote"><span className="pricing-footnote-dot" />{t('pricingFootnote')}</p>
        <PricingComparison plan={selectedPricingPlan} language={language} t={t} />
        <div className="pricing-grid">
          <div className="balance-card">
            <div className="balance-label">{t('currentBalance')} <span>{t('allModelsShared')}</span></div>
            <div className="balance-amount">{balance === null ? <strong className="balance-login">{t('loginToSync')}</strong> : <><strong>{formatLedgerAmount(balance)}</strong><span>{t('availableBalance')}</span></>}</div>
            <div className="rate-highlight"><span>{t('actualBilling')}</span><strong>{t('perModelRates')}</strong><small>{t('officialPriceBilling')}</small></div>
            <button className="button button-blue full-width" onClick={() => startRecharge(selectedPricingPlan)} disabled={paymentLoading || rechargeLoading || checkoutError || !selectedPricingPlan}>{paymentLoading ? t('creatingOrder') : selectedPricingPlan ? t(language === 'en' ? 'rechargeUsdAmount' : 'rechargeAmount', { amount: formatAmount(selectedPricingPlan.payAmount ?? getPlanPaymentAmount(selectedPricingPlan.amount, language)) }) : language === 'en' ? 'Recharge unavailable' : '暂不可充值'} <Icon name="arrow" size={16} /></button>
          </div>
          <UsageExamples models={homepageModels} t={t} />
        </div>
      </section>

          <section id="guide" className="guide-section section-wrap"><div className="guide-copy"><span className="section-index">05</span><h2>{t('guideTitle')}<br />{t('guideTitleAccent')}</h2><p>{t('guideLead')}</p><button className="button button-primary guide-config-button" type="button" onClick={openGenerator}>{t('choosePlatformAndGenerate')} <Icon name="arrow" size={15} /></button><p className="guide-prompt-hint">{t('promptDescription')}</p><a className="text-link" href="/blog/deepseek-harness-cheapbuddy">{t('harnessGuideLink')} <Icon name="arrow" size={15} /></a></div><div className="guide-detail"><div className="guide-method"><span className="guide-method-mark">01</span><div><b>{t('guideStepDownload')}</b><p>{t('guideStepDownloadText')}</p></div></div><div className="guide-method"><span className="guide-method-mark">02</span><div><b>{t('guideStepRestart')}</b><p>{t('guideStepRestartText')}</p></div></div><div className="os-list platform-guide-list">{platformOptions.map((platform) => <button className={platform.id === platformId ? 'os-row active' : 'os-row'} key={platform.id} type="button" onClick={() => { changePlatform(platform.id); openGenerator(); }}><span className="os-icon">{platform.mark}</span><div><b>{platform.name}</b><small>{t(`platform_${platform.id}`)}</small></div><Icon name="arrow" size={17} /></button>)}</div></div></section>
    </>}</main>

    <SiteFooter home={!pricing} language={language} />

    {showAccount && <AccountPanel user={session.user} balance={balance} usageSummary={usageSummary} usageModels={usageModels} usageRecords={usageRecords} usageLoading={usageLoading} usageError={usageError} language={language} onAffiliate={() => { setShowAccount(false); openAffiliate(); }} onOrders={openPaymentOrders} onClose={() => setShowAccount(false)} onRefresh={loadUsage} onRecharge={openPaywall} onConfig={() => { setShowAccount(false); openGenerator(); }} onLogout={logout} t={t} />}
    {showPaywall && <PaywallPanel checkoutLoading={rechargeLoading} checkoutError={checkoutError} plans={displayPricingPlans} selectedPlanId={selectedPlanId} paymentLoading={paymentLoading} onRecharge={startRecharge} onClose={() => setShowPaywall(false)} language={language} t={t} bonusEndsAt={rechargeBonusEndsAt} />}
    {stripeCheckout && stripeCheckout.token === session.token && <WalletStripeCheckout checkout={stripeCheckout.details} language={language} onClose={() => setStripeCheckout(null)}
      onCheck={() => { setStripeCheckout(null); return openPaymentOrders(); }} />}
    {showPaymentOrders && <PaymentOrdersPanel orders={paymentOrders} error={paymentOrdersError} language={language} loading={paymentOrdersLoading} cancellingId={paymentOrderCancellingId} onClose={() => setShowPaymentOrders(false)} onRefresh={loadPaymentOrders} onCancel={cancelUserPaymentOrder} t={t} />}

    {showAffiliate && <AffiliatePanel detail={affiliateDetail} error={affiliateError} language={language} loading={affiliateLoading} transferring={affiliateTransferLoading} onClose={() => setShowAffiliate(false)} onCopyCode={(code) => copyAffiliateValue(code, 'affiliateCodeCopied')} onCopyLink={(link) => copyAffiliateValue(link, 'affiliateLinkCopied')} onRefresh={loadAffiliate} onTransfer={transferAffiliateBalance} t={t} />}

    {showGenerator && <ConfigGeneratorModal key={accessMode} platformId={platformId} onPlatformChange={changePlatform} protocol={accessProtocol} onProtocolChange={changeAccessProtocol} accessMode={accessMode} membershipModes={membershipOptions?.token === session.token ? membershipOptions.modes : []} onAccessModeChange={changeAccessMode} rotating={Boolean(session.token && keyRotation.current === session.token)} selectedModels={selectedModels} displayModels={configDisplayModels} selected={chosenModelIds} onToggleModel={toggleModel} onToggleAllModels={toggleAllModels} apiKey={activeApiKey} apiKeyLoading={apiKeyLoading} apiKeyError={apiKeyError} onCopyApiKey={copyUserApiKey} onRefreshApiKey={refreshUserApiKey} onRetryApiKey={() => openGenerator({ reload: true })} balance={balance} onRecharge={openPaywall} paymentLoading={paymentLoading} endpoint={baseUrl} testing={testing} testState={testState} testLatency={testLatency} testTimings={testTimings} grokLow={grokLow} onGrokLow={setGrokLow} onTest={testConnection} onCopyPrompt={copyInstallPrompt} onCopyMcpPrompt={copyMediaMcpPrompt} onCopyConfig={copyConfig} onDownload={downloadConfig} onCopyEndpoint={() => writeClipboard(baseUrl).then(() => notify(t('endpointCopied'))).catch(() => notify(t('copyFailed')))} onClose={closeGenerator} t={t} />}
    {showAuth && <AuthModal
      redeemIntro={entry?.redeem && '登录或注册 CheapBuddy 后，新年利是将自动存入当前账号的钱包。'}
      creationIntro={entry?.href.startsWith('/create/') && (import.meta.env.VITE_STUDIO_MOCK === 'true'
        ? (language === 'en' ? 'Demo only. Use a test account and a made-up password. No charges.' : '模拟创作不扣款。请使用测试账号和虚构密码。')
        : (language === 'en' ? 'Image and video generation uses your CheapBuddy wallet. Check the estimate before generating.' : '生成图片和视频会从当前账户的钱包扣费。请在生成前核对预估费用。'))}
      chatLanguage={entry?.chat ? language : undefined}
      authMode={authMode}
      authForm={authForm}
      authLoading={authLoading}
      authError={authError}
      turnstileRequired={turnstileRequired}
      turnstileSiteKey={turnstileSiteKey}
      turnstileToken={turnstileToken}
      turnstileError={turnstileError}
      turnstileResetKey={turnstileResetKey}
      verificationCode={verificationCode}
      verificationEmail={verificationEmail}
      verificationSending={verificationSending}
      emailVerificationEnabled={emailVerificationEnabled}
      isAdminPortalHost={isAdminPortalHost}
      referralCode={referralCode}
      onClose={() => {
        setShowAuth(false);
        if (entry?.chat || entry?.href === CAMPAIGN_PATH) {
          window.location.replace(entry.href);
          return;
        }
        if (entry) {
          window.history.replaceState(null, '', window.location.pathname + window.location.search);
          setEntry(null);
          setLanguage(getInitialLanguage());
        }
      }}
      onSwitchMode={switchAuthMode}
      onEmailChange={handleAuthEmailChange}
      onPasswordChange={handleAuthPasswordChange}
      onVerificationCodeChange={handleVerificationCodeChange}
      onSendVerification={sendRegistrationVerificationCode}
      onSubmit={submitLogin}
      onToken={(token) => { setTurnstileToken(token); setTurnstileError(''); setAuthError(''); }}
      onTurnstileError={(message) => { setTurnstileToken(''); setTurnstileError(message); }}
      t={t}
    />}
    {showAdminPicker && <AdminConsolePicker onClose={() => setShowAdminPicker(false)} t={t} />}
    {toast && <div className="toast"><span className="toast-icon">✓</span>{toast}</div>}
  </div>;
}

async function mount() {
  const cleanPath = stripStripeReturnParameters(new URL(window.location.href));
  if (cleanPath) window.history.replaceState(null, '', cleanPath);
  const path = window.location.pathname;
  let page;
  if (path === '/blog' || path.startsWith('/blog/')) {
    const { BlogPage, loadBlogPost } = await import('./BlogPage.jsx');
    const props = await loadBlogPost(path.split('/')[2]);
    page = <BlogPage {...props} />;
  } else if (['/api-docs', '/api-docs/', '/comfyui', '/comfyui/', '/hypit', '/hypit/'].includes(path)) {
    const docs = await import('./DocsPages.jsx');
    const Page = path.startsWith('/api-docs') ? docs.ApiDocsPage : path.startsWith('/comfyui') ? docs.ComfyUIDocsPage : docs.HypitDocsPage;
    page = <Page />;
  } else {
    const pricingLanguage = pricingLanguageFromPath(path);
    if (!isAdminPortalHost && (path === '/' || pricingLanguage)) await mainCustomer?.start();
    page = <HomePage pricingLanguage={pricingLanguage} />;
  }
  createRoot(document.getElementById('root')).render(<StrictMode>{page}</StrictMode>);
}

if (!import.meta.env.SSR) void mount();
