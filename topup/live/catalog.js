import { formatPaymentAmount } from '../../src/payment.js';

export const orderType = 'chatgpt_topup';
export const products = Object.freeze({ plus: 'Plus', pro100: 'Pro 100', pro200: 'Pro 200', pro500: 'Pro 500' });
export const canBuy = plan => typeof plan === 'string' && Object.hasOwn(products, plan);
export const currencyFor = lang => lang === 'en' ? 'USD' : 'CNY';
export const channelFor = (currency, lang) => currency === 'USD' ? 'Stripe' : lang === 'en' ? 'Alipay' : '支付宝';
export const validId = id => (typeof id === 'number' || typeof id === 'string')
  && /^[1-9]\d*$/.test(id) && Number.isSafeInteger(Number(id));
export const validAttempt = id => typeof id === 'string' && /^[0-9a-f]{32}$/.test(id);
export const isClosed = status => status === 'CANCELLED' || status === 'EXPIRED';

export function oneParam(params, key) {
  const values = params.getAll(key);
  return values.length === 1 ? values[0] : null;
}

export function pageURL(lang, page = '', params = {}) {
  return '/topup/' + (page ? page + '/' : '') + '?' + new URLSearchParams({ lang, ...params });
}

// Discard gateway status hints and payment credentials before rendering the order screen.
// A malformed return must not silently open a different order.
export function orderQuery(input, lang) {
  const result = new URLSearchParams({ lang });
  const ids = [...input.getAll('id'), ...input.getAll('order_id')];
  if (ids.length) {
    result.set('id', ids.length === 1 && validId(ids[0]) ? ids[0] : '');
  } else {
    const page = oneParam(input, 'page');
    if (validId(page) && Number(page) <= 999999999) result.set('page', page);
  }
  return result;
}

export function formatMoney(amount, currency) {
  return formatPaymentAmount(amount, currency, Number.isInteger(amount) ? 0 : 2);
}

export function quotePrice(quote) {
  return formatMoney(quote.amount_minor / 100, quote.currency);
}

function matchesChannel(currency, method) {
  return currency === 'USD' ? method === 'stripe' :
    currency === 'CNY' && ['alipay', 'alipay_direct', 'easypay'].includes(method);
}

const plainInstructions = value => typeof value === 'string' && value.trim().length > 0 && !/<[^>]*>/.test(value);

// Do not accept duplicate offers, demo prices, malformed payloads or prices in the other currency.
export function quotesFor(response, lang) {
  const currency = currencyFor(lang);
  const quotes = Array.isArray(response?.quotes) ? response.quotes : [];
  const result = {};
  for (const plan of Object.keys(products)) {
    const filtered = quotes.filter(q => q?.plan === plan && q.currency === currency);
    if (filtered.length !== 1) continue;
    const { payment_type, amount_minor, delivery, offer_id, instructions } = filtered[0];
    if (Number.isSafeInteger(amount_minor) && amount_minor > 0 && matchesChannel(currency, payment_type)) {
      const price = { plan, currency, amount_minor, payment_type };
      if (delivery === undefined) result[plan] = price;
      else if (delivery === 'code' && validAttempt(offer_id) && plainInstructions(instructions)) {
        result[plan] = { ...price, delivery, offer_id, instructions };
      }
    }
  }
  return result;
}

export function newAttempt() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, n => n.toString(16).padStart(2, '0')).join('');
}

export function checkOrder(order, id, userId) {
  if (order?.order_type !== orderType || !validId(order.id) || (id && String(order.id) !== String(id))
    || (order.topup_delivery !== undefined && (order.topup_delivery !== 'code' || !plainInstructions(order.topup_instructions)))
    || !validId(userId) || !validId(order.user_id) || Number(order.user_id) !== Number(userId) || !canBuy(order.topup_plan)
    || !matchesChannel(order.currency, order.payment_type) || !(order.pay_amount > 0)
    || !Number.isFinite(order.pay_amount) || typeof order.out_trade_no !== 'string' || !order.out_trade_no
    || !Number.isFinite(Date.parse(order.expires_at))) {
    throw Object.assign(new Error('Invalid subscription order'), { status: 403 });
  }
  return order;
}

export function canReveal(order, progress, userId) {
  return order?.topup_delivery === 'code' && order.status === 'PAID'
    && validId(userId) && String(order.user_id) === String(userId)
    && progress?.stage === 'completed' && progress.procurement === 'delivered';
}

export function matchesCheckout(data, order) {
  return !!data && order?.status === 'PENDING' && data.status === 'PENDING'
    && data.order_id === order.id && data.out_trade_no === order.out_trade_no
    && data.currency === order.currency && data.pay_amount === order.pay_amount
    && data.payment_type === order.payment_type && Date.parse(data.expires_at) === Date.parse(order.expires_at);
}

function paymentURI(value) {
  return typeof value === 'string' && !/[\s\\\x00-\x1f\x7f\ud800-\udfff]/u.test(value);
}

export function gatewayURL(url, hostname = globalThis.location?.hostname) {
  const loopback = ['127.0.0.1', 'localhost', '[::1]'];
  try {
    if (!paymentURI(url) || !/^https?:\/\/[^/]/i.test(url)) return '';
    const target = new URL(url);
    if (target.username || target.password) return '';
    if (target.protocol === 'https:' || (target.protocol === 'http:' &&
      loopback.includes(hostname) && loopback.includes(target.hostname))) return target.href;
  } catch { /* Fail closed when the payment response contains no usable URL. */ }
  return '';
}

// The provider's QR payload may be signed. Never rewrite it or encode pay_url instead.
export function alipayEntry(data, hostname = globalThis.location?.hostname) {
  const code = data?.qr_code;
  if (paymentURI(code) && code.length < 1400
      && new TextEncoder().encode(code).length < 1400) {
    try {
      const target = new URL(code);
      const deepLink = /^alipays?:\/\//i.test(code) && target.hostname && !target.username && !target.password;
      if (deepLink || gatewayURL(code, hostname)) return { type: 'qr', value: code };
    } catch { /* Invalid QR payload. Try the separate checkout link below. */ }
  }
  const link = gatewayURL(data?.pay_url, hostname);
  return link ? { type: 'link', value: link } : null;
}
