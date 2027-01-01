import assert from 'node:assert/strict';
import test from 'node:test';
import { confirmStripePayment, getStripeReturnUrl } from './stripe-payment.js';

const origin = 'https://wallet.example';
const clientSecret = 'pi_mock_secret_checkout';

test('Stripe return URL preserves the caller’s same-origin order route', () => {
  const route = '/?payment_order=42#account';
  assert.equal(getStripeReturnUrl(route, origin, clientSecret), origin + route);
  assert.equal(getStripeReturnUrl(origin + route, origin, clientSecret), origin + route);
});

test('Stripe return URL rejects invalid destinations and credentials', () => {
  for (const url of [
    '', '//other.example/', 'https://wallet.example.other.example/',
    'http://wallet.example/', 'blob:https://wallet.example/id',
    'https://user:password@wallet.example/', 'https://[',
    '/?payment_intent_client_secret=mock', '/?CLIENT_SECRET=mock',
    `/?unexpected=${clientSecret}`, `/#${clientSecret.replaceAll('_', '%5F')}`,
  ]) {
    assert.equal(getStripeReturnUrl(url, origin, clientSecret), null, url);
  }
});

test('Stripe confirms using Elements and the supplied return URL, then requests verification', async (t) => {
  const elements = {};
  const returnUrl = `${origin}/?payment_order=42`;
  const confirmPayment = t.mock.fn(async () => ({ paymentIntent: { status: 'succeeded' } }));
  const stripe = { confirmPayment };
  assert.equal(await confirmStripePayment({ stripe, elements }, returnUrl), 'verify');
  assert.equal(confirmPayment.mock.callCount(), 1);
  assert.deepEqual(confirmPayment.mock.calls[0].arguments, [{
    elements,
    confirmParams: { return_url: returnUrl },
    redirect: 'if_required',
  }]);
});

test('only Stripe validation errors allow another attempt before verification', async () => {
  const returnUrl = `${origin}/?payment_order=42`;
  const confirm = (confirmPayment) => confirmStripePayment({ stripe: { confirmPayment }, elements: {} }, returnUrl);
  assert.equal(await confirm(async () => ({ error: { type: 'validation_error' } })), 'retry');
  assert.equal(await confirm(async () => ({ error: { type: 'card_error' } })), 'verify');
  assert.equal(await confirm(async () => ({ paymentIntent: { status: 'processing' } })), 'verify');
  assert.equal(await confirm(async () => { throw new Error('network disconnected'); }), 'verify');
});
