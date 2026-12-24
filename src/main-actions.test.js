import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import { getRegistrationVerificationPayload, hasValidRegistrationVerification } from './auth-registration.js';

const appSource = readFileSync(new URL('./main.jsx', import.meta.url), 'utf8');

// Execute the real event handlers with controlled account and request lifetimes.
function handler(name, context) {
  const start = appSource.indexOf(`  const ${name} = `);
  assert.ok(start >= 0, `Missing handler: ${name}`);
  const end = appSource.indexOf('\n  };', start);
  return vm.runInNewContext(`(() => { ${appSource.slice(start, end + 5)}; return ${name}; })()`, context);
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((success, failure) => { resolve = success; reject = failure; });
  return { promise, resolve, reject };
}

test('loadUsage starts records without waiting for stats or media credentials', async () => {
  const keys = deferred();
  const events = [];
  const loadUsage = handler('loadUsage', {
    session: { token: 'active' }, models: [], OPENAI_API_KEY_GROUP_ID: 1,
    setUsageLoading: () => {}, setUsageError: (message) => assert.equal(message, ''),
    getUsageDashboardStats: async () => ({}), getUsageDashboardModels: async () => [],
    listApiKeys: () => keys.promise, findApiKeyForGroup: () => ({ key: 'media' }),
    getMediaUsageDashboardModels: async () => { events.push('media'); return {}; },
    getUsageRecords: async () => { events.push('records'); return { items: [1] }; },
    setUsageSummary: () => {}, setUsageModels: () => {}, mergeUsageModels: () => [],
    mapUsageRecords: (items) => items, setUsageRecords: (items) => events.push(items[0]),
  });
  const done = loadUsage();
  assert.deepEqual(events, ['records']);
  keys.resolve([]);
  await done;
  assert.deepEqual(events, ['records', 'media', 1]);
});

function fixture() {
  const state = { token: 'account-token', session: { token: 'account-token', apiKey: '', gptPromoApiKey: '' }, loading: [], errors: [], notices: [], clipboard: [] };
  const context = {
    session: state.session, accessMode: 'gpt-promo', connectionBaseUrl: '/v1', baseUrl: '/v1',
    selectedModels: [{ id: 'gpt-6.2-sol' }], platformId: 'workbuddy', accessProtocol: 'openai-compatible',
    activePlatform: { name: 'WorkBuddy' }, apiKeyRequestVersion: { current: 0 }, keyRotation: { current: null },
    rotationChannel: { current: { postMessage: (mode) => { state.invalidated = mode; } } },
    getAuthToken: () => state.token,
    setApiKeyLoading: (value) => state.loading.push(value),
    setApiKeyError: (value) => state.errors.push(value),
    setSelected() {},
    setSession: (value) => { state.session = typeof value === 'function' ? value(state.session) : value; },
    getOrCreateGptPromoApiKey: async () => 'promo-key',
    getOrCreateSharedApiKey: async () => 'shared-key',
    notify: (value) => state.notices.push(value), t: (key) => key,
    writeClipboard: async (value) => state.clipboard.push(value),
    createPlatformArtifact: (_platform, options) => ({ content: JSON.stringify(options) }),
  };
  context.invalidateApiKeyRequest = handler('invalidateApiKeyRequest', context);
  context.ensureApiKey = handler('ensureApiKey', context);
  return { state, context };
}

for (const mode of ['shared', 'gpt-promo']) {
  test(`refreshing the ${mode} key only updates its own slot and blocks concurrent reads and writes`, async () => {
    const { state, context } = fixture();
    const pending = deferred();
    const calls = [];
    const field = mode === 'shared' ? 'apiKey' : 'gptPromoApiKey';
    const original = { ...state.session, apiKey: 'standard', gptPromoApiKey: 'promo' };
    Object.assign(context, {
      accessMode: mode, session: original, activeApiKey: original[field], apiKeyLoading: false,
      rotateApiKey: (...args) => { calls.push(args); return pending.promise; },
    });
    const refresh = handler('refreshUserApiKey', context);
    const result = refresh();
    await refresh();
    handler('toggleModel', context)('gpt-6.2-sol');
    await assert.rejects(context.ensureApiKey(), { code: 'STALE_API_KEY_REQUEST' });
    assert.equal(state.loading.at(-1), true);
    assert.deepEqual(calls, [[original[field], state.token]]);
    state.session = original;
    pending.resolve('fresh');
    await result;
    assert.deepEqual({ ...state.session }, { ...original, [field]: 'fresh' });
    assert.equal(state.loading.at(-1), false);
    assert.deepEqual(state.notices, ['apiKeyRotated']);
    assert.equal(state.invalidated, mode);
    assert.deepEqual(state.clipboard, []);
  });
}

test('an uncertain rotation discards the stale value so reload can fetch the server key without rotating again', async () => {
  const { context, state } = fixture();
  const before = { ...state.session, apiKey: 'standard', gptPromoApiKey: 'promo' };
  state.session = before;
  Object.assign(context, {
    session: before, activeApiKey: 'promo', apiKeyLoading: false,
    rotateApiKey: async () => { throw new Error('private server details'); },
  });
  await handler('refreshUserApiKey', context)();
  assert.equal(state.session.gptPromoApiKey, '');
  assert.equal(state.session.apiKey, 'standard');
  assert.equal(state.errors.at(-1), 'apiKeyRotationFailed');
  assert.equal(state.invalidated, undefined);
  assert.equal(state.loading.at(-1), false);
  assert.ok(!state.notices.includes('apiKeyRotated'));
  context.session = state.session;
  assert.equal(await context.ensureApiKey({ validateModels: false }), 'promo-key');
});

test('a rotation finishing after sign-out never writes a key or a notice into another session', async () => {
  const { context, state } = fixture();
  const pending = deferred();
  Object.assign(context, {
    session: { ...state.session, gptPromoApiKey: 'promo' }, activeApiKey: 'promo', apiKeyLoading: false,
    rotateApiKey: () => pending.promise,
  });
  const result = handler('refreshUserApiKey', context)();
  state.token = 'another-token';
  state.session = { token: state.token };
  pending.resolve('fresh');
  await result;
  assert.deepEqual(state.session, { token: state.token });
  assert.deepEqual(state.notices, []);
});

test('a superseded key failure cannot replace the current group error or clear its loading state', async () => {
  const { state, context } = fixture();
  const oldRequest = deferred();
  const currentRequest = deferred();
  context.getOrCreateGptPromoApiKey = () => oldRequest.promise;
  context.getOrCreateSharedApiKey = () => currentRequest.promise;
  const oldResult = context.ensureApiKey();
  context.apiKeyRequestVersion.current += 1;
  const currentResult = context.ensureApiKey({ mode: 'shared' });
  oldRequest.reject(new Error('old promo outage'));
  await assert.rejects(oldResult, { code: 'STALE_API_KEY_REQUEST' });
  assert.equal(state.errors.includes('old promo outage'), false);
  assert.equal(state.loading.at(-1), true);
  currentRequest.resolve('shared-key');
  assert.equal(await currentResult, 'shared-key');
  assert.equal(state.session.apiKey, 'shared-key');
  assert.equal(state.loading.at(-1), false);
});

test('changing the config context while resolving a key cancels the old clipboard export', async () => {
  const { state, context } = fixture();
  const pending = deferred();
  context.getOrCreateGptPromoApiKey = () => pending.promise;
  const copy = handler('copyConfig', context)();
  handler('toggleModel', context)('gpt-6.2-sol');
  pending.resolve('promo-key');
  await copy;
  assert.deepEqual(state.clipboard, []);
  assert.deepEqual(state.notices, []);
  assert.equal(state.session.gptPromoApiKey, '');
});

test('the GPT offer still selects the promo group before opening sign-in or config', async () => {
  for (const token of [null, 'account-token']) {
    const events = [];
    await handler('openGptPromotion', {
      platformId: 'claude', session: { token },
      changePlatform: (platform) => events.push(platform),
      changeAccessMode: async (mode) => events.push(mode),
      setShowAuth: (open) => events.push(open && 'auth'),
      setShowGenerator: (open) => events.push(open && 'config'),
    })();
    assert.deepEqual(events, ['workbuddy', 'gpt-promo', token ? 'config' : 'auth']);
  }
});

for (const accessMode of ['shared', 'gpt-promo']) {
  test(`registration initializes the ${accessMode} group key and opens the generator`, async () => {
    const { state, context } = fixture();
    const calls = [];
    state.token = null;
    context.session = { token: null, apiKey: '' };
    Object.assign(context, {
      accessMode, isAdminPortalHost: false, authMode: 'register', turnstileRequired: false,
      entry: null, mainCustomer: { login: async (result) => result },
      emailVerificationEnabled: false, authForm: { email: 'new@example.test', password: 'password1' },
      verificationEmail: '', verificationCode: '', turnstileToken: '', referralCode: '',
      getRegistrationVerificationPayload, hasValidRegistrationVerification,
      setAuthLoading() {}, setAuthError() {}, setBalance() {}, setShowAuth() {},
      setShowGenerator: (value) => { state.generatorOpen = value; },
      registerUser: async () => ({ access_token: 'new-token', user: { balance: 1 } }),
      saveSession: (result) => { state.token = result.access_token; },
      invalidateApiKeyRequest: () => { context.apiKeyRequestVersion.current += 1; },
      getOrCreateGptPromoApiKey: async () => { calls.push('gpt-promo'); return 'promo-key'; },
      getOrCreateSharedApiKey: async () => { calls.push('shared'); return 'shared-key'; },
    });
    await handler('submitLogin', context)({ preventDefault() {} });
    assert.deepEqual(calls, [accessMode]);
    assert.equal(state.session[accessMode === 'gpt-promo' ? 'gptPromoApiKey' : 'apiKey'], accessMode === 'gpt-promo' ? 'promo-key' : 'shared-key');
    assert.equal(state.generatorOpen, true);
    assert.equal(state.errors.filter(Boolean).length, 0);
  });
}
