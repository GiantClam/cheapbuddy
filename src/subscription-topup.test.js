import test from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { build, normalizePath } from 'vite';
import { accountReducer, exampleAccount, exampleSession } from '../topup/account.js';
import { checkoutUrl, planFromSearch, plans, priceText, proPlans } from '../topup/plans.js';
import { proLabels } from '../topup/tiers.js';
import { deadlineFor, demoPayment, detailsDelay, initialState, paymentReducer, paymentWindow, prepareOrder, processingDuration, reviewErrors, timeLeft } from '../topup/simulation.js';

test('all four plans link to their own monthly demo checkout', () => {
  assert.deepEqual(plans.map(plan => [plan.name, priceText(plan)]), [
    ['Plus', '¥139'], ['Pro 100', '¥640'], ['Pro 200', '¥1,300'], ['Pro 500', '¥3,200'],
  ]);
  assert.deepEqual(proPlans.map(p => proLabels[p.id]), ['5x', '20x', '50x']);
  for (const plan of plans) {
    const url = new URL(checkoutUrl(plan), 'https://example.test');
    assert.equal(url.pathname, '/topup/demo/checkout/');
    assert.deepEqual([...url.searchParams], [['plan', plan.id]]);
    assert.equal(planFromSearch(url.search), plan);
    assert.equal(planFromSearch(url.search + '&amount=1&price=1&status=success'), plan);
  }
});

test('the Pro selector and comparison use the same catalog and checkout eligibility', () => {
  assert.deepEqual(proPlans.map(plan => plan.id), ['pro100', 'pro200', 'pro500']);
  for (const plan of proPlans) {
    assert.ok(plans.includes(plan));
    assert.ok(plan.pro.workload && plan.pro.usage && plan.pro.speed && plan.pro.example);
    assert.equal(checkoutUrl(plan), '/topup/demo/checkout/?plan=' + plan.id);
  }
});

test('a direct visit defaults to Plus but ambiguous or unknown plans need reselection', () => {
  assert.equal(planFromSearch('').name, 'Plus');
  for (const search of ['?plan=', '?plan=other', '?plan=constructor', '?plan=plus&plan=pro100', '?plan=plus&plan=plus']) {
    assert.equal(planFromSearch(search), null);
  }
});

test('the Session demo exposes only a fictional fixture and accepts no input data', () => {
  assert.deepEqual(JSON.parse(exampleSession), {
    demo: true, email: 'demo@example.com', purpose: '仅供模拟验证', name: '示例用户',
  });
  assert.equal(exampleAccount, JSON.parse(exampleSession).email);
  assert.equal(accountReducer('copied', { type: 'paste', text: 'unrelated' }), 'copied');
  assert.equal(accountReducer('empty', 'paste'), 'empty');
});

test('only a copied then pasted example can advance to verification and confirmation', () => {
  const actions = ['copy', 'paste', 'verify', 'pass', 'review', 'confirm'];
  const stages = ['empty', 'copied', 'filled', 'checking', 'passed', 'ready', 'confirmed'];
  for (const [i, stage] of stages.entries()) {
    for (const action of actions) {
      const expected = action === actions[i] ? stages[i + 1] : stage;
      assert.equal(accountReducer(stage, action), expected, stage + ' / ' + action);
    }
  }
  assert.equal(actions.reduce(accountReducer, 'empty'), 'confirmed');
});

test('clearing a demo discards copy, pasted text and verification progress', () => {
  for (const stage of ['copied', 'filled', 'checking', 'passed', 'ready', 'confirmed']) {
    const next = accountReducer(stage, 'clear');
    assert.equal(next, 'empty');
    assert.equal(['pass', 'review', 'confirm', 'paste', 'verify'].reduce(accountReducer, next), 'empty');
  }
});

const example = { accepted: true, verified: true };

test('review requires verification of the built-in example and never returns an order', () => {
  assert.deepEqual(reviewErrors(plans[0], example), {});
  for (const verified of [undefined, false, 'true', 1]) {
    const input = { ...example, verified };
    assert.ok(reviewErrors(plans[0], input).verified);
    assert.equal(prepareOrder(plans[0], input).order, undefined);
  }
});

test('Pro 500 uses the catalog price even with an injected amount and ignores a forged status', () => {
  const plan = planFromSearch('?plan=pro500&price=1&amount=1&status=success');
  assert.equal(priceText(plan), '¥3,200');
  const { order } = prepareOrder({ ...plan, price: 1 }, example);
  assert.equal(order.planId, 'pro500');
  assert.equal(order.price, undefined);
  assert.equal(order.status, undefined);
  const unknown = { ...plan, id: 'pro999' };
  assert.equal(checkoutUrl(unknown), null);
  assert.ok(prepareOrder(unknown, example).errors.plan);
});

test('checkout requires a confirmed example and consent and rejects other methods', () => {
  for (const accepted of [undefined, false, 'true', 1]) {
    const result = prepareOrder(plans[0], { ...example, accepted });
    assert.ok(result.errors.accepted);
    assert.equal(result.order, undefined);
  }
  for (const method of ['', 'wechat', 'wxpay', 'wechat_pay', 'stripe', 'balance', 'other']) {
    const result = prepareOrder(plans[1], { ...example, method });
    assert.ok(result.errors.method);
    assert.equal(result.order, undefined);
  }
  assert.deepEqual(Object.keys(reviewErrors(plans[0], {})), ['verified', 'accepted']);
});

test('all four demo plans always create Alipay orders with no user-supplied price or status', () => {
  assert.deepEqual(demoPayment, { id: 'alipay', name: '支付宝' });
  for (const plan of plans) {
    const { order } = prepareOrder(plan, { ...example, price: 1, status: 'paid' }, 123456);
    assert.match(order.id, /^DEMO-[A-F0-9]{8}$/);
    assert.deepEqual(order, { id: order.id, planId: plan.id, method: 'alipay', createdAt: 123456 });
  }
});

test('remaining time is derived from the order time across skipped ticks and rollover', () => {
  const start = 10000;
  const { order } = prepareOrder(plans[0], example, start);
  for (const [offset, text] of [
    [-100, '02:00:00'], [0, '02:00:00'], [4100, '01:59:56'], [3600000, '01:00:00'],
    [paymentWindow - 1, '00:00:01'], [paymentWindow, '00:00:00'], [paymentWindow + 1, '00:00:00'],
  ]) assert.equal(timeLeft(order, start + offset), text);
});

function startPayment() {
  const { order } = prepareOrder(plans[2], example, 123000);
  return paymentReducer(initialState, { type: 'submit', order });
}

test('only one order is created and retries keep the original deadline', () => {
  const pay = startPayment();
  const { order } = pay;
  const now = order.createdAt + 10;
  assert.equal(pay.stage, 'pay');
  assert.equal(paymentReducer(initialState, { type: 'success', now }), initialState);
  assert.equal(paymentReducer(initialState, { type: 'submit' }), initialState);
  assert.equal(paymentReducer(pay, { type: 'submit', order: prepareOrder(plans[1], example).order, now }), pay);
  const failed = paymentReducer(pay, { type: 'failure', now });
  assert.equal(failed.stage, 'failure');
  assert.equal(paymentReducer(failed, { type: 'success', now }), failed);
  const retry = paymentReducer(failed, { type: 'retry', now: now + 100 });
  assert.equal(retry.stage, 'pay');
  assert.equal(retry.order, order);
  assert.equal(deadlineFor(retry), order.createdAt + 7200000);
  assert.equal(deadlineFor(failed), deadlineFor(pay));
  assert.equal(paymentReducer(retry, { type: 'details', now }), retry);
});

test('the demo rejects forged payment methods and ignores legacy switching events', () => {
  const pay = startPayment();
  const now = pay.now + 1000;
  for (const method of ['wechat', 'wxpay', 'stripe', undefined, '']) {
    const order = { ...pay.order, method };
    assert.equal(paymentReducer(initialState, { type: 'submit', order }), initialState);
    assert.equal(paymentReducer(pay, { type: 'changeMethod', method, now }), pay);
  }
  const failed = paymentReducer(pay, { type: 'failure', now });
  const retry = paymentReducer(failed, { type: 'retry', now: now + 50 });
  assert.equal(retry.order, pay.order);
  assert.equal(deadlineFor(retry), deadlineFor(pay));
  const paid = paymentReducer(retry, { type: 'success', now: now + 100 });
  assert.deepEqual(paid.order, { ...pay.order, method: 'alipay', paidAt: now + 100 });
});

test('the last millisecond permits payment, the deadline and late clicks expire a pending or failed order', () => {
  const pay = startPayment();
  const deadline = deadlineFor(pay);
  const failure = paymentReducer(pay, { type: 'failure', now: deadline - 5 });
  assert.equal(paymentReducer(pay, { type: 'success', now: deadline - 1 }).stage, 'success');
  for (const state of [pay, failure]) {
    for (const now of [deadline, deadline + 3600000]) {
      for (const type of ['tick', 'success', 'failure', 'retry', 'cancel']) {
        const expired = paymentReducer(state, { type, now });
        assert.equal(expired.stage, 'expired');
        assert.equal(expired.order, pay.order);
        assert.equal(deadlineFor(expired), null);
        assert.equal(paymentReducer(expired, { type: 'success', now }), expired);
        assert.equal(paymentReducer(expired, { type: 'retry', now }), expired);
        assert.equal(paymentReducer(expired, { type: 'restart', now }), initialState);
      }
    }
  }
});

test('a paid order is final and starts its own eight-second timeline only when details open', () => {
  const pay = startPayment();
  const success = paymentReducer(pay, { type: 'success', now: deadlineFor(pay) - 1 });
  const now = deadlineFor(pay) + 1000;
  assert.equal(success.stage, 'success');
  assert.equal(deadlineFor(success), success.order.paidAt + 5000);
  assert.equal(paymentReducer(success, { type: 'tick', now }).stage, 'success');
  const details = paymentReducer(success, { type: 'details', now });
  assert.equal(details.stage, 'processing');
  assert.deepEqual(success.order, { ...pay.order, paidAt: deadlineFor(pay) - 1 });
  assert.equal(details.order, success.order);
  assert.equal(processingDuration, 8000);
  assert.equal(deadlineFor(details), now + 8000);
  assert.equal(paymentReducer(details, { type: 'tick', now: now + 7999 }).stage, 'processing');
  const complete = paymentReducer(details, { type: 'tick', now: now + 8000 });
  assert.equal(complete.stage, 'complete');
  assert.equal(complete.order, success.order);
  assert.equal(deadlineFor(complete), null);
  assert.equal(paymentReducer(details, { type: 'tick', now: now + 8001 }).stage, 'complete');
  for (const state of [success, details, complete]) {
    for (const type of ['submit', 'retry', 'success', 'failure', 'cancel', 'restart']) {
      assert.equal(paymentReducer(state, { type, order: pay.order, now: now + 1 }), state);
    }
  }
});

test('success opens once at five seconds, with a fresh eight seconds even after a delayed tick', () => {
  const pay = startPayment();
  const paidAt = deadlineFor(pay) - 1;
  const success = paymentReducer(pay, { type: 'success', now: paidAt });
  assert.equal(detailsDelay, 5000);
  const end = deadlineFor(success);
  assert.equal(end, paidAt + 5000);
  const last = paymentReducer(success, { type: 'tick', now: end - 1 });
  assert.equal(last.stage, 'success');
  assert.equal(last.order, success.order);
  for (const type of ['tick', 'details']) {
    for (const now of [end, end + 7200000]) {
      const entered = paymentReducer(last, { type, now });
      assert.equal(entered.stage, 'processing');
      assert.equal(entered.startedAt, now);
      assert.equal(entered.order, success.order);
      assert.equal(deadlineFor(entered), now + 8000);
      assert.equal(paymentReducer(entered, { type: 'details', now: now + 10 }), entered);
      assert.equal(paymentReducer(entered, { type: 'tick', now: now + 7999 }).stage, 'processing');
      assert.equal(paymentReducer(entered, { type: 'tick', now: now + 8000 }).stage, 'complete');
    }
  }
});

test('manual entry immediately after payment cannot be restarted by an old countdown', () => {
  const pay = startPayment();
  const now = pay.now + 520;
  const success = paymentReducer(pay, { type: 'success', now });
  const details = paymentReducer(success, { type: 'details', now });
  assert.equal(details.stage, 'processing');
  const tick = paymentReducer(details, { type: 'tick', now: now + 5000 });
  assert.equal(tick.startedAt, now);
  assert.equal(deadlineFor(tick), now + 8000);
  assert.equal(paymentReducer(tick, { type: 'details', now: now + 5001 }), tick);
  const done = paymentReducer(tick, { type: 'tick', now: now + 8000 });
  assert.equal(done.stage, 'complete');
  for (const state of [details, tick, done]) {
    assert.equal(paymentReducer(state, { type: 'changeMethod', method: 'wechat', now: now + 5500 }), state);
  }
});

test('a pending or failed order can be cancelled and cleared for a new review', () => {
  const pay = startPayment();
  const now = pay.order.createdAt + 1;
  for (const state of [pay, paymentReducer(pay, { type: 'failure', now })]) {
    const cancelled = paymentReducer(state, { type: 'cancel', now });
    assert.equal(cancelled.stage, 'cancel');
    assert.equal(deadlineFor(cancelled), null);
    assert.equal(paymentReducer(cancelled, { type: 'success', now }), cancelled);
    assert.equal(paymentReducer(cancelled, { type: 'restart', now }), initialState);
  }
});

test('storefront, offline demo and home page have separate business entry points', async () => {
  const { output } = await build({ logLevel: 'error', build: { write: false, copyPublicDir: false } });
  const chunks = output.filter(file => file.type === 'chunk');
  const local = file => normalizePath(resolve(file));

  for (const chunk of chunks) {
    if (chunk.moduleIds.some(id => id.startsWith(local('topup/live') + '/'))) {
      assert.doesNotMatch(chunk.code, /\/topup\/demo|模拟体验|体验模拟支付|try the demo/i,
        'Live subscriptions must not promote the demo in ' + chunk.fileName);
    }
  }

  function checkGraph(entry, forbidden, includeDynamic, visited = new Set()) {
    assert.ok(entry, 'Missing application chunk');
    if (visited.has(entry)) return;
    visited.add(entry);
    for (const id of entry.moduleIds) {
      assert.ok(!forbidden.some(path => id === local(path) || id.startsWith(local(path) + '/')), 'Unexpected dependency: ' + id);
    }
    for (const name of entry.imports.concat(includeDynamic ? entry.dynamicImports : [])) {
      checkGraph(chunks.find(file => file.fileName === name), forbidden, includeDynamic, visited);
    }
  }
  // Vite may inline shared entry chunks into several HTML files without a facadeModuleId.
  function checkPage(path, forbidden, includeDynamic = true) {
    const html = output.find(file => file.type === 'asset' && file.fileName === path);
    assert.ok(html, 'Missing page ' + path);
    const scripts = [...String(html.source).matchAll(/<script[^>]* src="\/([^"]+\.js)"/g)];
    assert.ok(scripts.length, 'Missing entry script for ' + path);
    for (const [, name] of scripts) checkGraph(chunks.find(file => file.fileName === name), forbidden, includeDynamic);
  }
  for (const path of ['topup/demo/index.html', 'topup/demo/pro/index.html', 'topup/demo/checkout/index.html']) {
    checkPage(path, ['src', 'topup/live', 'node_modules/@stripe', 'node_modules/qrcode.react']);
  }
  for (const path of ['topup/index.html', 'topup/pro/index.html', 'topup/checkout/index.html', 'topup/orders/index.html']) {
    checkPage(path, [
      'src/main.jsx', 'topup/demo', 'topup/simulation.js', 'topup/plans.js', 'topup/account.js', 'topup/checkout.jsx',
    ]);
  }
  checkPage('index.html', ['topup']);
  checkPage('index.html', ['node_modules/@stripe'], false);
});
