import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import { buildConnectionTestRequest, getMembershipModelsForPlatform, parseConnectionTestResponse, readConnectionStream } from './platform-config.js';
import { isMembershipAccessMode } from './api.js';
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

test('connection test uses one catalog check, records first visible text after auth and never replays a failed stream', async () => {
  for (const failure of [false, true]) {
    let now = 0;
    const events = [];
    const run = handler('testConnection', {
      selectedModels: [{ id: 'a', modality: 'image' }, { id: 'grok-4.7' }, { id: 'b', modality: 'video' }],
      connectionTestController: { current: null }, AbortController, setTimeout, clearTimeout,
      platformId: 'workbuddy', accessProtocol: 'openai-compatible',
      connectionBaseUrl: 'https://cheapbuddy.cc/v1', performance: { now: () => now },
      setTesting() {}, setTestState: state => events.push(state), setTestLatency() {},
      setTestTimings: update => {
        if (typeof update === 'function') events.push(update([])[0].firstTextMs);
      },
      ensureApiKey: async () => { events.push('catalog'); now = 1000; return 'fixture'; },
      buildConnectionTestRequest, parseConnectionTestResponse, readConnectionStream,
      fetch: async url => {
        events.push(url);
        now += 300;
        const end = failure ? '{"error":{"message":"failed"}}' : '[DONE]';
        return new Response('data: {"choices":[{"delta":{"content":"OK"}}]}\n\ndata: ' + end + '\n\n',
          { headers: { 'content-type': 'text/event-stream' } });
      },
      notify() {}, t: key => key,
    });
    await run();
    assert.deepEqual(events, ['idle', 'catalog', 'https://cheapbuddy.cc/v1/chat/completions', 300, failure ? 'error' : 'success']);
  }
});

test('first key acquisition preserves a probe but key rotation, revocation and closing the modal abort it', () => {
  const begin = appSource.indexOf('  const claudeLaunchActive = ');
  const end = appSource.indexOf('  const consoleModels = ', begin);
  assert.ok(begin > 0 && end > begin);
  const hooks = [];
  let index, resets = 0;
  const context = {
    homepageModels: [], showGenerator: true, activeApiKey: '', platformId: 'workbuddy', grokLow: false,
    openCodeProtocol: 'openai-compatible', chosenModelIds: ['grok-4.7'], accessMode: 'shared', session: { token: 'test' },
    connectionTestController: { current: null },
    setTestState: () => resets++, setTesting() {}, setTestLatency() {}, setTestTimings() {}, setGrokLow() {},
    useEffect(effect, deps) {
      const i = index++, previous = hooks[i];
      if (previous && deps.every((value, j) => value === previous.deps[j])) return;
      previous?.cleanup?.();
      hooks[i] = { deps, cleanup: effect() };
    },
  };
  const render = (changes) => {
    index = 0;
    Object.assign(context, changes);
    vm.runInNewContext('(() => {' + appSource.slice(begin, end) + '})()', context);
  };
  render({});
  const first = new AbortController();
  context.connectionTestController.current = first;
  const before = resets;
  render({ activeApiKey: 'first' });
  assert.equal(first.signal.aborted, false);
  assert.equal(resets, before);
  render({ activeApiKey: 'rotated' });
  assert.equal(first.signal.aborted, true);
  assert.ok(resets > before);
  for (const change of [{ activeApiKey: '' }, { showGenerator: false }]) {
    const current = new AbortController();
    context.connectionTestController.current = current;
    render(change);
    assert.equal(current.signal.aborted, true);
    assert.equal(context.connectionTestController.current, null);
  }
});

test('a stream left open after DONE times out or is invalidated without starting another model', async () => {
  for (const invalidate of [false, true]) {
    const events = [];
    const connectionTestController = { current: null };
    let expire, signal, cleared = false;
    const run = handler('testConnection', {
      selectedModels: [{ id: 'grok-4.7' }, { id: 'glm-5.3' }], connectionTestController, AbortController,
      platformId: 'workbuddy', accessProtocol: 'openai-compatible', connectionBaseUrl: 'https://cheapbuddy.cc/v1',
      performance, setTesting: value => events.push(value), setTestState: state => events.push(state),
      setTestLatency() {}, setTestTimings() {}, ensureApiKey: async () => 'fixture',
      buildConnectionTestRequest, parseConnectionTestResponse, readConnectionStream,
      setTimeout: (fn, ms) => { assert.ok(ms > 0 && ms <= 120000); expire = fn; return 1; },
      clearTimeout: id => { if (id === 1) cleared = true; },
      fetch: async (url, options) => {
        events.push('fetch');
        signal = options.signal;
        const body = new ReadableStream({ start(c) {
          c.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"OK"}}]}\n\ndata: [DONE]\n\n'));
          signal.addEventListener('abort', () => c.error(signal.reason));
        } });
        return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
      },
      notify: message => events.push(message), t: key => key,
    });
    const pending = run();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(signal?.aborted, false);
    if (invalidate) {
      connectionTestController.current.abort();
      connectionTestController.current = null;
    } else expire();
    await pending;
    assert.equal(signal.aborted, true);
    assert.equal(cleared, true);
    assert.deepEqual(events, [true, 'idle', 'fetch', ...(invalidate ? [] : ['error', 'connectionTestTimeout', false])]);
  }
});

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
    isMembershipAccessMode, getMembershipModelsForPlatform,
    resetConnectionTest() {},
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
  assert.equal(state.invalidated, 'gpt-promo');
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

test('closing the config window cancels a pending clipboard export', async () => {
  const { state, context } = fixture();
  const pending = deferred();
  context.getOrCreateGptPromoApiKey = () => pending.promise;
  context.setShowGenerator = (value) => { state.generatorOpen = value; };
  const copy = handler('copyConfig', context)();
  handler('closeGenerator', context)();
  pending.resolve('promo-key');
  await copy;
  assert.deepEqual(state.clipboard, []);
  assert.equal(state.generatorOpen, false);
});

test('switching from Standard to Pro ignores a late Standard catalog, including its credential', async () => {
  const { state, context } = fixture();
  const standard = deferred();
  const pro = deferred();
  Object.assign(context, {
    accessMode: 'member-standard',
    getMembershipTextAccess: ({ mode }) => mode === 'member-standard' ? standard.promise : pro.promise,
  });
  const first = context.ensureApiKey({ validateModels: false });
  const second = context.ensureApiKey({ validateModels: false, mode: 'member-pro' });
  pro.resolve({ apiKey: 'pro-key', catalog: [{ id: 'pro-model' }] });
  assert.equal(await second, 'pro-key');
  standard.resolve({ apiKey: 'standard-key', catalog: [{ id: 'standard-model' }] });
  await assert.rejects(first, { code: 'STALE_API_KEY_REQUEST' });
  assert.deepEqual({ ...state.session.memberAccess }, { mode: 'member-pro', apiKey: 'pro-key', catalog: [{ id: 'pro-model' }] });
  assert.equal(state.session.apiKey, '');
});

test('the generator never rotates a membership Key reused from onesagent', async () => {
  const { state, context } = fixture();
  const calls = [];
  Object.assign(context, {
    accessMode: 'member-standard', activeApiKey: 'onesagent-key', apiKeyLoading: false,
    rotateApiKey: (...args) => { calls.push(args); },
  });
  await handler('refreshUserApiKey', context)();
  assert.deepEqual(calls, []);
  assert.deepEqual(state.loading, []);
});

test('a membership clipboard export rechecks the target protocol and blocks a removed permission', async () => {
  const { state, context } = fixture();
  const member = { mode: 'member-standard', apiKey: 'standard-key', catalog: [{ id: 'gpt-6-sol' }] };
  state.session.memberAccess = member;
  Object.assign(context, {
    accessMode: member.mode, platformId: 'codex',
    selectedModels: [{ id: 'gpt-6-sol', modality: 'text', endpointPath: '/chat/completions' }],
    getMembershipTextAccess: async ({ mode, apiKey }) => {
      assert.equal(mode, member.mode);
      assert.equal(apiKey, member.apiKey);
      return { apiKey, catalog: [{ id: 'gpt-6-sol', supported_endpoint_types: ['openai'] }] };
    },
  });
  await handler('copyConfig', context)();
  assert.deepEqual(state.clipboard, []);
  assert.equal(state.errors.at(-1), 'membershipModelAccessChanged');
  assert.deepEqual(state.session.memberAccess.catalog[0].supported_endpoint_types, ['openai']);
});

test('a rotation that completes after the modal closes still invalidates the old Key in other windows', async () => {
  const { state, context } = fixture();
  const pending = deferred();
  state.session.gptPromoApiKey = 'promo';
  Object.assign(context, {
    activeApiKey: 'promo', apiKeyLoading: false, setShowGenerator() {},
    rotateApiKey: () => pending.promise,
  });
  const result = handler('refreshUserApiKey', context)();
  handler('closeGenerator', context)();
  pending.resolve('fresh');
  await result;
  assert.equal(state.session.gptPromoApiKey, 'fresh');
  assert.equal(state.invalidated, 'gpt-promo');
  assert.deepEqual(state.notices, []);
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

for (const [accessMode, defaultMode] of [['shared', 'shared'], ['gpt-promo', 'gpt-promo'], ['member-standard', 'shared']]) {
  test(`registration from ${accessMode} initializes the ${defaultMode} group key and opens the generator`, async () => {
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
      setAccessMode: (value) => { state.mode = value; },
      setShowGenerator: (value) => { state.generatorOpen = value; },
      registerUser: async () => ({ access_token: 'new-token', user: { balance: 1 } }),
      saveSession: (result) => { state.token = result.access_token; },
      invalidateApiKeyRequest: () => { context.apiKeyRequestVersion.current += 1; },
      getOrCreateGptPromoApiKey: async () => { calls.push('gpt-promo'); return 'promo-key'; },
      getOrCreateSharedApiKey: async () => { calls.push('shared'); return 'shared-key'; },
    });
    await handler('submitLogin', context)({ preventDefault() {} });
    assert.deepEqual(calls, [defaultMode]);
    assert.equal(state.session[defaultMode === 'gpt-promo' ? 'gptPromoApiKey' : 'apiKey'], defaultMode === 'gpt-promo' ? 'promo-key' : 'shared-key');
    if (accessMode !== defaultMode) assert.equal(state.mode, defaultMode);
    assert.equal(state.generatorOpen, true);
    assert.equal(state.errors.filter(Boolean).length, 0);
  });
}
