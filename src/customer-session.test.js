import test from 'node:test';
import assert from 'node:assert/strict';
import { customerSession, customerSites } from './customer-session.js';

const main = 'https://cheapbuddy.cc';
const consoleSite = 'https://console.cheapbuddy.cc';
const key = 'cheapbuddy_auth_token';
const synthetic = (sid, id = 1, role = 'user') =>
  'example.' + Buffer.from(JSON.stringify({ sid, user_id: id, role })).toString('base64url') + '.test';

function setup(t, origin, pathname, reply) {
  const memory = new Map();
  const store = {
    getItem: name => memory.get(name) ?? null,
    setItem: (name, value) => memory.set(name, value),
    removeItem: name => memory.delete(name),
  };
  const location = { origin, pathname, search: '', hash: '' };
  const originals = new Map();
  const calls = [];
  const globals = {
    localStorage: store, sessionStorage: store, location,
    window: { location, addEventListener() {} }, document: { addEventListener() {} },
    fetch: async (url, options) => {
      calls.push({ url, ...options });
      return reply(url, options);
    },
  };
  for (const [name, value] of Object.entries(globals)) {
    originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, value });
  }
  t.mock.method(globalThis, 'setInterval', () => 0);
  t.after(() => {
    for (const [name, desc] of originals) {
      if (desc) Object.defineProperty(globalThis, name, desc);
      else delete globalThis[name];
    }
  });
  return { store, calls };
}

test('SSO is limited to the two public frontends and the www alias', () => {
  for (const origin of [main, consoleSite, 'https://www.cheapbuddy.cc']) {
    assert.deepEqual(customerSites(origin), { main, console: consoleSite, api: consoleSite });
  }
  for (const origin of ['http://cheapbuddy.cc', 'https://admin.cheapbuddy.cc', 'https://cheapbuddy.cc.bad.example', 'http://127.0.0.1:5184']) {
    assert.equal(customerSites(origin), null);
  }
  assert.equal(customerSites('http://127.0.0.1:5187', true).main, 'http://127.0.0.1:5184');
  assert.equal(customerSites('http://127.0.0.1:5185', true), null);
});

test('administrator, callback and pending second-factor pages do not request a customer login', async t => {
  const { calls, store } = setup(t, consoleSite, '/admin/orders/chatgpt-topup');
  for (const path of ['/admin/orders/chatgpt-topup', '/auth/callback', '/payment/result', '/setup']) {
    location.pathname = path;
    await customerSession('console').start();
  }
  location.pathname = '/login';
  location.search = '?redirect=%2Fadmin%2Forders';
  await customerSession('console').start();
  location.search = '';
  store.setItem('pending_auth_session', 'test');
  await customerSession('console').start();
  store.removeItem('pending_auth_session');
  store.setItem('auth_token', synthetic('admin', 3, 'admin'));
  await customerSession('console').start();
  assert.equal(calls.length, 0);
});

test('linked logout records only the session identifier and retries before restore', async t => {
  let down = true;
  const { calls, store } = setup(t, main, '/', () => {
    if (down) throw new Error('offline');
    return { status: 204 };
  });
  store.setItem(key, synthetic('cb1_example'));
  await customerSession('main').logout();
  assert.equal(store.getItem('cb_pending_signout'), 'cb1_example');
  store.removeItem(key);
  down = false;
  await customerSession('main').start();
  assert.equal(store.getItem('cb_pending_signout'), null);
  assert.deepEqual(calls.map(c => c.url), ['logout', 'logout', 'resume'].map(op => consoleSite + '/api/v1/auth/console-session/' + op));
  for (const call of calls) {
    assert.equal(call.method, 'POST');
    assert.equal(call.redirect, 'error');
    assert.equal(call.credentials, 'include');
    assert.equal(call.cache, 'no-store');
    assert.equal(call.body, undefined);
    assert.equal(call.headers.Authorization, undefined);
  }
});

test('transient errors keep the local identity and a successful late restore cannot overwrite a newer login', async t => {
  const next = synthetic('cb1_next', 2);
  const { store } = setup(t, main, '/', () => {
    if (store.getItem(key)) throw new Error('offline');
    store.setItem(key, next);
    return { status: 200, json: async () => ({ data: {
      access_token: synthetic('cb1_old'), refresh_token: 'dummy', expires_in: 100, user: { id: 1, role: 'user' },
    } }) };
  });
  const original = synthetic('cb1_start');
  store.setItem(key, original);
  await customerSession('main').start();
  assert.equal(store.getItem(key), original);
  store.removeItem(key);
  await customerSession('main').start();
  assert.equal(store.getItem(key), next);
});

test('expired linked login restores only its own user and clears a revoked session', async t => {
  let status = 200;
  const { store, calls } = setup(t, main, '/topup/orders/', url => {
    if (url.endsWith('/link')) return { status: 401 };
    return { status, json: async () => ({ data: {
      access_token: synthetic('cb1_foreign', 2), refresh_token: 'dummy', expires_in: 100, user: { id: 2, role: 'user' },
    } }) };
  });
  const original = synthetic('cb1_first');
  store.setItem(key, original);
  await customerSession('main').start();
  assert.equal(calls[1].headers['X-CB-Session'], 'cb1_first');
  assert.equal(store.getItem(key), original);
  status = 204;
  await customerSession('main').start();
  assert.equal(store.getItem(key), null);
});
