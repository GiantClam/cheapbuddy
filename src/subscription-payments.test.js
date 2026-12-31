import test from 'node:test';
import assert from 'node:assert/strict';
import { subscriptionPayments, listPaymentOrders, cancelPaymentOrder, clearSession, saveSession } from './api.js';
import { subscriptionLogin } from './subscription-entry.js';
import { mainCustomer, topupEnabled } from './main-customer.js';
import { targetEmail } from '../topup/live/target-email.js';
import * as catalog from '../topup/live/catalog.js';
import {
  alipayEntry, canBuy, checkOrder, currencyFor, gatewayURL, isClosed, matchesCheckout, newAttempt, oneParam,
  orderQuery, orderType, quotePrice, quotesFor, validAttempt, validId,
} from '../topup/live/catalog.js';

const cn = { plan: 'plus', amount_minor: 12345, currency: 'CNY', payment_type: 'alipay' };
test('the storefront stays read-only and console sign-in stays off without opt-in', () => {
  assert.equal(topupEnabled, false);
  assert.equal(mainCustomer, null);
});
const us = { plan: 'pro100', amount_minor: 10750, currency: 'USD', payment_type: 'stripe' };
const row = {
  order_type: orderType, id: 11, user_id: 91, topup_plan: 'plus', status: 'PENDING',
  currency: 'CNY', payment_type: 'alipay', pay_amount: 123.45, out_trade_no: 'order-11',
  expires_at: '2026-12-16T10:30:00Z',
};

const offer = { ...cn, delivery: 'code', offer_id: 'ab12'.repeat(8), instructions: '自行兑换\nUse once' };
const delivered = { ...row, status: 'PAID', topup_delivery: 'code', topup_instructions: offer.instructions };

test('code quotes require one valid offer per plan and currency and plain instructions', () => {
  const usd = { ...offer, ...us, plan: 'plus' };
  assert.deepEqual(quotesFor({ quotes: [offer, usd] }, 'zh'), { plus: offer });
  assert.deepEqual(quotesFor({ quotes: [offer, usd] }, 'en'), { plus: usd });
  assert.deepEqual(quotesFor({ quotes: [offer, cn] }, 'zh'), {});
  for (const bad of [{ delivery: 'other' }, { delivery: null }, { offer_id: 'A'.repeat(32) },
    { offer_id: 'abc' }, { instructions: ' ' }, { instructions: '<img src=x>' }, { instructions: 1 }]) {
    assert.deepEqual(quotesFor({ quotes: [{ ...offer, ...bad }] }, 'zh'), {});
  }
});

test('only the owner of a paid, completed and delivered code order can reveal', () => {
  const ready = { stage: 'completed', procurement: 'delivered' };
  assert.equal(catalog.canReveal(checkOrder(delivered, 11, 91), ready, 91), true);
  assert.equal(catalog.canReveal(delivered, ready, 92), false);
  assert.equal(catalog.canReveal({ ...row, status: 'PAID' }, ready, 91), false);
  assert.equal(catalog.canReveal({ ...delivered, status: 'PENDING' }, ready, 91), false);
  for (const stage of ['waiting', 'processing', 'refunded']) {
    assert.equal(catalog.canReveal(delivered, { ...ready, stage }, 91), false);
  }
  for (const procurement of [undefined, 'queued', 'checking', 'review']) {
    assert.equal(catalog.canReveal(delivered, { ...ready, procurement }, 91), false);
  }
  for (const bad of [{ topup_delivery: 'other' }, { topup_instructions: '<b>x</b>' }, { topup_instructions: null }]) {
    assert.throws(() => checkOrder({ ...delivered, ...bad }, 11, 91));
  }
});

test('same-tab logout and session replacement notify the code viewer immediately', t => {
  const original = globalThis.window;
  const storage = new Map();
  globalThis.window = new EventTarget();
  globalThis.window.localStorage = {
    getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: key => storage.delete(key),
  };
  t.after(() => { if (original === undefined) delete globalThis.window; else globalThis.window = original; });
  const revoke = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 204 }));
  const reset = t.mock.fn();
  window.addEventListener('cheapbuddy:session-change', reset);
  saveSession({ access_token: 'replacement' });
  clearSession();
  assert.equal(reset.mock.callCount(), 2);
  assert.deepEqual(revoke.mock.calls.map(call => call.arguments), [
    ['/chat/api/session', { method: 'DELETE', credentials: 'same-origin', keepalive: true }],
  ]);
});

test('code purchase and reveal whitelist fields and discard mismatched or stale responses', async t => {
  const original = globalThis.window;
  let token = 'fixture';
  globalThis.window = { localStorage: { getItem: () => token } };
  t.after(() => { if (original === undefined) delete globalThis.window; else globalThis.window = original; });
  const calls = [];
  let reply = { order_id: 11, code: 'fixture-only' };
  t.mock.method(globalThis, 'fetch', async (path, options) => {
    calls.push({ path, ...options });
    return Response.json({ code: 0, data: reply });
  });
  const purchase = { ...offer, request_id: newAttempt(), return_url: '/payment/result', code_consent: true };
  for (const bad of [{ code_consent: false }, { delivery: 'other' }, { offer_id: 'bad' }]) {
    await assert.rejects(subscriptionPayments.create({ ...purchase, ...bad }));
  }
  assert.equal(calls.length, 0);
  await subscriptionPayments.create({ ...purchase, target_email: 'ignore', target_consent: true });
  const { instructions, ...expected } = purchase;
  assert.deepEqual(JSON.parse(calls[0].body), expected);
  assert.deepEqual(await subscriptionPayments.reveal(11), reply);
  assert.ok(calls[1].path.endsWith('/payment/chatgpt-topup/11/reveal'));
  assert.equal(calls[1].method, 'POST');
  assert.equal(calls[1].cache, 'no-store');
  assert.ok(calls[1].headers.Authorization);
  await assert.rejects(subscriptionPayments.reveal(12));
  const controller = new AbortController();
  const late = subscriptionPayments.reveal(11, controller.signal);
  controller.abort();
  await assert.rejects(late);
  const stale = subscriptionPayments.reveal(11);
  token = 'changed';
  await assert.rejects(stale);
  reply = { order_id: 11, code: ' ' };
  await assert.rejects(subscriptionPayments.reveal(11));
  reply = { order_id: [11], code: 'wrong-id-type' };
  await assert.rejects(subscriptionPayments.reveal(11));
  reply = { order_id: 11, code: 'fixture-only' };
  token = '';
  await assert.rejects(subscriptionPayments.reveal(11));
});

test('account review keeps a single email intact, including aliases and private relay addresses', () => {
  for (const email of ['client+test@example.com', 'Test.Name@sub.example.co.uk', 'anon@privaterelay.appleid.com',
    "q'case@example.org", 'id@xn--example-9d0b.org', 'u'.repeat(64) + '@example.com',
    'q'.repeat(64) + '@' + 's'.repeat(63) + '.' + 't'.repeat(63) + '.' + 'a'.repeat(61)]) {
    assert.equal(targetEmail('  ' + email + '\n'), email);
  }
});

test('account review rejects non-email data instead of extracting an address from it', () => {
  const a = 'client@example.com';
  for (const bad of [null, undefined, 12, [a], { email: a }, '', ' ', '@example.com', 'user@', 'user@localhost',
    'user@@example.com', 'u..x@example.com', '.u@example.com', 'u.@example.com', 'user@.com', 'x@bad-.com',
    'a@-example.test', 'a@host..test', 'u@1.2.3.4', 'u@host.example.', 'a b@example.com', 'a\u202E@example.com',
    'q'.repeat(65) + '@example.com', 'q@' + 'x'.repeat(64) + '.example', 'x'.repeat(256) + '@example.com',
    'q'.repeat(64) + '@' + 's'.repeat(63) + '.' + 't'.repeat(63) + '.' + 'a'.repeat(62),
    'Test <' + a + '>', 'mailto:' + a, 'email=' + a, '?email=' + a, 'https://example.test/?email=' + a,
    a + '\n' + a, a + ',' + a, a + ';' + a, JSON.stringify({user:{email:a}}), 'arbitrary-token-like-string']) {
    assert.equal(targetEmail(bad), '');
  }
});

test('only matching server quotes are eligible, in their own currency and channel', () => {
  const offers = { quotes: [{ ...cn, price: 179, other: 'ignored' }, us, { ...cn, plan: 'pro999' }] };
  assert.deepEqual(quotesFor(offers, 'zh'), { plus: cn });
  assert.deepEqual(quotesFor(offers, 'en'), { pro100: us });
  assert.equal(currencyFor('zh'), 'CNY');
  assert.equal(currencyFor('en'), 'USD');
  assert.equal(quotePrice(cn), '¥123.45');
  assert.equal(quotePrice(us), '$107.50');
  for (const method of ['alipay', 'alipay_direct', 'easypay']) {
    const offer = { ...cn, payment_type: method };
    assert.deepEqual(quotesFor({ quotes: [offer] }, 'zh'), { plus: offer });
  }
  for (const plan of ['plus', 'pro100', 'pro200', 'pro500']) assert.ok(canBuy(plan));
  for (const plan of [null, 'pro999', ['pro500'], 'constructor', 'PLUS', 'default']) assert.ok(!canBuy(plan));
});

test('Pro 500 uses a single matching server price, including on checkout recovery', () => {
  for (const [lang, base, amount_minor, price] of [['zh', cn, 320000, '¥3,200'], ['en', us, 47700, '$477']]) {
    const offer = { ...base, plan: 'pro500', amount_minor };
    const { pro500 } = quotesFor({ quotes: [offer] }, lang);
    assert.equal(quotePrice(pro500), price);
    assert.equal(quotesFor({ quotes: [base] }, lang).pro500, undefined);
    assert.equal(quotesFor({ quotes: [offer, offer] }, lang).pro500, undefined);
    const order = { ...row, topup_plan: offer.plan, payment_type: offer.payment_type,
      currency: offer.currency, pay_amount: amount_minor / 100 };
    assert.equal(checkOrder(order, '11', 91), order);
    assert.ok(matchesCheckout({ ...order, order_id: order.id }, order));
    assert.ok(!matchesCheckout({ ...order, order_id: order.id, pay_amount: 1 }, order));
  }
});

test('WeChat Pay is unavailable for quotes, saved orders and recovered cashiers in either currency', () => {
  for (const payment_type of ['wxpay', 'wxpay_direct', 'wechat_pay', 'wechat']) {
    for (const [lang, quote] of [['zh', cn], ['en', us]]) {
      assert.deepEqual(quotesFor({ quotes: [{ ...quote, payment_type }] }, lang), {});
      const order = { ...row, currency: quote.currency, payment_type: quote.payment_type };
      assert.throws(() => checkOrder({ ...order, payment_type }, '11', 91));
      assert.ok(!matchesCheckout({ ...order, order_id: order.id, payment_type }, order));
    }
  }
});

test('missing, ambiguous, misrouted and invalid prices always close checkout', () => {
  for (const quotes of [null, {}, [], [null], [cn, cn], [cn, { ...cn, amount_minor: 1 }],
    [{ ...cn, payment_type: 'stripe' }], [{ ...us, payment_type: 'alipay' }],
    [{ ...cn, payment_type: 'wxpay' }], [{ ...us, plan: 'pro999' }]]) {
    for (const lang of ['zh','en']) assert.deepEqual(quotesFor({ quotes }, lang), {});
  }
  for (const amount_minor of [null, -1, 0, 1.5, NaN, Infinity, '100', Number.MAX_SAFE_INTEGER + 1]) {
    assert.deepEqual(quotesFor({ quotes: [{ ...cn, amount_minor }] }, 'zh'), {});
  }
});

test('only a paid or closed status from the server can end the pending flow', () => {
  assert.deepEqual(['PENDING','PAID','FAILED','EXPIRED','CANCELLED','unknown'].filter(isClosed), ['EXPIRED','CANCELLED']);
  assert.equal(checkOrder(row, '11', 91), row);
  for (const change of [
    { order_type: 'balance' }, { order_type: 'subscription' }, { id: 5 }, { user_id: 92 }, { user_id: null },
    { topup_plan: 'pro999' }, { payment_type: 'stripe' }, { currency: 'USD' }, { pay_amount: 0 },
    { pay_amount: '123.45' }, { expires_at: 'x' }, { out_trade_no: '' },
  ]) assert.throws(() => checkOrder({ ...row, ...change }, '11', 91));
  const data = { ...row, order_id: row.id };
  assert.ok(matchesCheckout(data, row));
  assert.ok(!matchesCheckout(null, row));
  for (const change of [
    { order_id: 1 }, { status: 'PAID' }, { payment_type: 'stripe' }, { out_trade_no: 'x' },
    { currency: 'USD' }, { pay_amount: 1 }, { expires_at: '2026-12-16T10:31:00Z' },
  ]) assert.ok(!matchesCheckout({ ...data, ...change }, row));
  assert.ok(!matchesCheckout(data, { ...row, status: 'EXPIRED' }));
});

test('cashier redirects discard credentials and status hints, preserving one unambiguous order ID', () => {
  for (const key of ['id','order_id']) {
    const params = new URLSearchParams(key + '=11&payment_intent_client_secret=ignore&status=success&paid=1&amount=1');
    assert.equal(orderQuery(params, 'en').toString(), 'lang=en&id=11');
  }
  for (const query of ['id=11&id=11', 'id=11&order_id=12', 'id=-1','order_id=0','id=1e5']) {
    assert.equal(orderQuery(new URLSearchParams(query), 'zh').toString(), 'lang=zh&id=');
  }
  assert.equal(orderQuery(new URLSearchParams('page=3&extra=1'), 'zh').toString(), 'lang=zh&page=3');
  assert.equal(oneParam(new URLSearchParams('plan=plus&plan=plus'), 'plan'), null);
  for (const bad of [0, null, '1.3', '01', '1e5', [4], Number.MAX_SAFE_INTEGER + 1]) assert.ok(!validId(bad));
});

test('recovery references are independent random IDs, not gateway or login data', () => {
  const ids = new Set(Array.from({ length: 50 }, () => newAttempt()));
  assert.equal(ids.size, 50);
  for (const id of ids) assert.ok(validAttempt(id));
  for (const bad of ['a'.repeat(31), 'F'.repeat(32), 'z'.repeat(32), null, []]) assert.ok(!validAttempt(bad));
});

test('the first-party login handoff can return only to checkout and own orders', () => {
  const attempt = 'a'.repeat(32);
  const login = values => subscriptionLogin('#topup-login?' + values);
  assert.deepEqual(login('view=checkout&lang=en&plan=plus&amount=30&attempt=' + attempt + '&next=https://example.invalid'), {
    lang: 'en', href: '/topup/checkout/?lang=en&plan=plus&attempt=' + attempt,
  });
  assert.deepEqual(login('view=orders&id=12&token=ignore'), { lang: 'zh', href: '/topup/orders/?lang=zh&id=12' });
  assert.equal(login('view=orders&page=2').href, '/topup/orders/?lang=zh&page=2');
  for (const lang of ['zh', 'en']) {
    assert.equal(login('view=checkout&lang=' + lang + '&plan=pro500&amount=1').href,
      '/topup/checkout/?lang=' + lang + '&plan=pro500');
  }
  for (const value of ['view=checkout', 'view=checkout&plan=pro999', 'view=checkout&plan=plus&plan=pro100',
    'view=orders&id=1&id=2', 'view=orders&view=checkout', 'view=checkout&plan=plus&attempt=1',
    'view=//example.invalid', 'view=orders&id=../../', 'view=orders&page=0']) assert.equal(login(value), null);
  assert.equal(subscriptionLogin('#pricing'), null);
});

test('only HTTPS cashier URLs and explicitly local test links are allowed', () => {
  assert.equal(gatewayURL('https://example.test/a?q=2'), 'https://example.test/a?q=2');
  for (const bad of ['javascript:alert(1)', 'http://example.test', '//example.test', 'data:,no',
    'https://user@example.test', 'file:///path', 'http://127.0.0.1:8000']) assert.equal(gatewayURL(bad, 'store.example'), '');
  assert.equal(gatewayURL('http://127.0.0.1:8000', 'localhost'), 'http://127.0.0.1:8000/');
});

test('Alipay keeps a valid QR payload intact and never offers two payment entries', () => {
  const pay_url = 'https://pay.example.test/checkout?id=12';
  for (const qr_code of ['https://QR.example.test/a%2Fb?sig=abc%2B123', 'alipays://platformapi/startapp?x=42', 'alipay://qr/42']) {
    const expected = { type: 'qr', value: qr_code };
    assert.deepEqual(alipayEntry({ qr_code, pay_url }), expected);
    assert.deepEqual(alipayEntry({ qr_code }), expected);
  }
  assert.equal(alipayEntry({ qr_code: 'http://127.0.0.1/test' }, 'shop.example'), null);
  assert.equal(alipayEntry({ qr_code: 'http://127.0.0.1/test' }, '127.0.0.1').type, 'qr');
});

test('Alipay uses only the separate, validated link when a QR is unusable', () => {
  const pay_url = 'https://pay.example.test/checkout?id=12';
  for (const qr_code of [null, undefined, '', ['https://example.test'], {}, 1, 'alipays://', 'alipay://a:b@host',
    'javascript:bad', 'http://example.test/qr', 'https://a:b@example.test', 'https://bad.test/\nx',
    'https://bad.test/\u0000', 'https://bad.test/\ud800', 'https:///bad.test',
    'https://qr.example.test/' + 'a'.repeat(1400), 'https://qr.example.test/' + '字'.repeat(500)]) {
    assert.deepEqual(alipayEntry({ qr_code, pay_url }), { type: 'link', value: pay_url });
    assert.equal(alipayEntry({ qr_code, pay_url: 'javascript:bad' }), null);
  }
  assert.equal(alipayEntry({ pay_url: [pay_url] }), null);
  assert.equal(alipayEntry(null), null);
});

test('the order API reuses authentication but separates public prices and creation from wallet payments', async t => {
  const calls = [];
  const original = globalThis.window;
  globalThis.window = { localStorage: { getItem: () => 'local-fixture' } };
  t.after(() => { if (original === undefined) delete globalThis.window; else globalThis.window = original; });
  t.mock.method(globalThis, 'fetch', async (path, options) => {
    calls.push({ path, ...options });
    return Response.json({ code: 0, data: {} });
  });
  await subscriptionPayments.quotes();
  const purchase = { ...cn, request_id: newAttempt(), return_url: 'https://example.test/payment/result',
    target_email: 'target@example.invalid', target_consent: true };
  await assert.rejects(subscriptionPayments.create({ ...purchase, target_consent: false }));
  await assert.rejects(subscriptionPayments.create({ ...purchase, target_email: '' }));
  await subscriptionPayments.create({ ...purchase, order_type: 'balance', access_token: 'ignore', price: 1,
    email: 'local@example.com', targetEmail: 'local@example.com', session: 'ignored', target_session: 'ignored' });
  await subscriptionPayments.attempt(purchase.request_id);
  await subscriptionPayments.checkout(11);
  await subscriptionPayments.order(11);
  await subscriptionPayments.verify('order-11');
  await listPaymentOrders({ order_type: orderType });
  await cancelPaymentOrder(11);
  await subscriptionPayments.updates([11, 13]);
  await subscriptionPayments.updates([11]);
  await subscriptionPayments.updates([11], true);
  await subscriptionPayments.read(11, 2);
  assert.deepEqual(JSON.parse(calls.at(-1).body), { revision: 2 });
  assert.ok(calls.every((c, i) => i === 1 || !JSON.stringify(c).includes('target@example.invalid')));
  assert.ok(!calls[0].headers.Authorization);
  for (const call of calls.slice(1)) assert.ok(call.headers.Authorization);
  assert.deepEqual(calls.map(x => [x.method || 'GET', x.path.replace('/api/v1/payment/', '')]), [
    ['GET', 'public/chatgpt-topup'], ['POST', 'chatgpt-topup'], ['GET', 'chatgpt-topup/attempt/' + purchase.request_id],
    ['GET', 'chatgpt-topup/11/checkout'], ['GET', 'orders/11'], ['POST', 'orders/verify'],
    ['GET', 'orders/my?page=1&page_size=50&order_type=chatgpt_topup'], ['POST', 'orders/11/cancel'],
    ['GET', 'chatgpt-topup/updates?ids=11,13'], ['GET', 'chatgpt-topup/updates?ids=11'],
    ['GET', 'chatgpt-topup/updates?ids=11&detail=1'], ['POST', 'chatgpt-topup/11/read'],
  ]);
  assert.deepEqual(JSON.parse(calls[1].body), purchase);
  assert.deepEqual(JSON.parse(calls[5].body), { out_trade_no: 'order-11' });
});
