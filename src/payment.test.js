import test from 'node:test';
import assert from 'node:assert/strict';
import { formatLedgerAmount, formatPaymentAmount, formatPaymentOrderAmount, getPaymentCurrency, getPlanPaymentAmount, getRechargeLedgerAmount, hasPaymentCurrency, matchesRechargeOrderQuote, selectPaymentType, stripStripeReturnParameters } from './payment.js';

test('neither storefront falls back to WeChat Pay when the expected channel is unavailable', () => {
  const unsupported = { wxpay: {}, wxpay_direct: {}, wechat_pay: {}, wechat: {} };
  for (const lang of ['zh', 'en']) assert.equal(selectPaymentType(unsupported, lang), '');
  const mixed = { ...unsupported, alipay: {}, stripe: {} };
  assert.equal(selectPaymentType(mixed, 'zh'), 'alipay');
  assert.equal(selectPaymentType(mixed, 'en'), 'stripe');
  assert.equal(selectPaymentType({ ...mixed, alipay: { available: false } }, 'zh'), '');
  assert.equal(selectPaymentType({ ...mixed, stripe: { available: false } }, 'en'), '');
});

test('English checkout only selects an available Stripe method', () => {
  assert.equal(selectPaymentType({ easypay: { available: true }, stripe: { available: true } }, 'en'), 'stripe');
  assert.equal(selectPaymentType({ easypay: { available: true } }, 'en'), '');
});

test('Chinese checkout preserves the domestic payment priority', () => {
  assert.equal(selectPaymentType({ stripe: { available: true }, alipay: { available: true } }, 'zh'), 'alipay');
  assert.equal(selectPaymentType({ easypay: { available: true }, alipay: { available: true } }, 'zh'), 'easypay');
});

test('Stripe defaults to USD when the checkout method has no currency', () => {
  assert.equal(getPaymentCurrency('stripe', {}), 'USD');
  assert.equal(getPaymentCurrency('easypay', {}), 'CNY');
  assert.equal(formatPaymentAmount(15, 'USD'), '$15.00');
});

test('English Stripe checkout requires an explicit USD provider currency', () => {
  assert.equal(hasPaymentCurrency({ stripe: { currency: 'USD' } }, 'stripe', 'USD'), true);
  assert.equal(hasPaymentCurrency({ stripe: { currency: 'CNY' } }, 'stripe', 'USD'), false);
  assert.equal(hasPaymentCurrency({ stripe: {} }, 'stripe', 'USD'), false);
});

test('English Stripe plan amounts use the 1 USD to 6.5 CNY rate', () => {
  assert.equal(getPlanPaymentAmount(3, 'en'), 0.46);
  assert.equal(getPlanPaymentAmount(15, 'en'), 2.31);
  assert.equal(getPlanPaymentAmount(90, 'en'), 13.85);
});

test('Chinese plan amounts remain in CNY', () => {
  assert.equal(getPlanPaymentAmount(15, 'zh'), 15);
});

test('wallet and usage display dollars explicitly without converting the ledger amount', () => {
  assert.equal(formatLedgerAmount(10), '$10.00 USD');
  assert.equal(formatLedgerAmount(0.0001, 4), '$0.0001 USD');
  assert.equal(formatLedgerAmount(null), '$0.00 USD');
});

test('payment order display follows its recorded currency rather than the payment provider default', () => {
  assert.equal(formatPaymentOrderAmount({ pay_amount: 65, currency: 'CNY', payment_type: 'stripe' }), '¥65.00');
  assert.equal(formatPaymentOrderAmount({ pay_amount: 10, amount: 65, currency: 'USD', payment_type: 'alipay' }), '$10.00');
  assert.equal(formatPaymentOrderAmount({ amount: 2.31, payment_type: 'stripe' }), '$2.31');
});

test('quoted USD credit is never converted again, while unquoted CNY examples are reference conversions', () => {
  assert.equal(getRechargeLedgerAmount({ amount: 65, paymentCurrency: 'CNY', creditedBalance: 10 }), 10);
  assert.equal(getRechargeLedgerAmount({ amount: 10, paymentCurrency: 'USD', creditedBalance: 10 }), 10);
  assert.equal(getRechargeLedgerAmount({ amount: 65 }), 10);
  assert.equal(getRechargeLedgerAmount({ amount: 15 }), 15 / 6.5);
  assert.equal(getRechargeLedgerAmount({ amount: 65, creditedBalance: 0 }), 0);
});

test('checkout renders a payment entry only for the confirmed charge, currency, method and wallet credit', () => {
  const quote = { payAmount: 1.52, creditedBalance: 1.67538461, paymentCurrency: 'USD', paymentType: 'stripe' };
  const order = { pay_amount: 1.52, amount: 1.67538461, currency: 'USD', payment_type: 'stripe' };
  assert.equal(matchesRechargeOrderQuote(order, quote), true);
  assert.equal(matchesRechargeOrderQuote({ ...order, amount: 1.52307692 }, quote), false);
  assert.equal(matchesRechargeOrderQuote({ ...order, currency: 'CNY' }, quote), false);
  assert.equal(matchesRechargeOrderQuote({ ...order, pay_amount: 1.53 }, quote), false);
  assert.equal(matchesRechargeOrderQuote({ ...order, payment_type: 'alipay' }, quote), false);
  assert.equal(matchesRechargeOrderQuote({ ...order, currency: 'CNY', payment_type: 'alipay' },
    { ...quote, paymentCurrency: 'CNY', paymentType: 'alipay_direct' }), true);
});

test('Stripe return strips provider query credentials while keeping the order reference', () => {
  const url = new URL('https://cheapbuddy.test/payment/result?order_id=42&payment_intent_client_secret=placeholder&payment_intent=placeholder&redirect_status=succeeded');
  assert.equal(stripStripeReturnParameters(url), '/payment/result?order_id=42');
  assert.equal(stripStripeReturnParameters(url), '');
  assert.equal(stripStripeReturnParameters(new URL('https://cheapbuddy.test/?client_secret=placeholder')), '');
});
