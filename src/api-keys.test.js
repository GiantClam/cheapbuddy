import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as api from './api.js';
import { CLAUDE_API_KEY_GROUP_ID, OPENAI_API_KEY_GROUP_ID } from './key-groups.js';
import { modelCatalog } from './models.js';

function mockKeyApi(t, keys) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options = {}) => {
    calls.push({ url, options });
    const data = options.method === 'POST' ? { key: 'created-shared-key' } : { items: keys };
    return new Response(JSON.stringify({ data }), { headers: { 'content-type': 'application/json' } });
  });
  const oldWindow = globalThis.window;
  globalThis.window = { localStorage: { getItem: () => 'account-token' } };
  t.after(() => { globalThis.window = oldWindow; });
  return calls;
}

test('reuses the existing OpenAI group key without moving it to Claude', async (t) => {
  const calls = mockKeyApi(t, [{ key: 'existing-shared-key', status: 'active', group_id: 2 }]);
  assert.equal(await api.getOrCreateApiKey(OPENAI_API_KEY_GROUP_ID), 'existing-shared-key');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, '/api/v1/keys?page=1&page_size=20');
  assert.notEqual(calls[0].options.method, 'POST');
});

test('does not replace or widen an explicitly restricted existing group key', async (t) => {
  const existingKey = { key: 'restricted-key', status: 'active', group_id: 2, allowed_models: ['gpt-6-sol'] };
  const calls = mockKeyApi(t, [existingKey]);
  assert.equal(await api.getOrCreateApiKey(OPENAI_API_KEY_GROUP_ID), 'restricted-key');
  assert.deepEqual(existingKey.allowed_models, ['gpt-6-sol']);
  assert.equal(calls.length, 1);
});

test('does not create replacement credentials when only an inactive key exists', async (t) => {
  const calls = mockKeyApi(t, [{ key: 'disabled-key', status: 'disabled', group_id: 2 }]);
  assert.equal(await api.getOrCreateApiKey(OPENAI_API_KEY_GROUP_ID), 'disabled-key');
  assert.equal(calls.length, 1);
});

test('creates an OpenAI group key only when no matching key is available', async (t) => {
  const calls = mockKeyApi(t, []);
  assert.equal(await api.getOrCreateApiKey(OPENAI_API_KEY_GROUP_ID), 'created-shared-key');
  assert.equal(calls.length, 2);
  assert.deepEqual(JSON.parse(calls[1].options.body), { name: 'CheapBuddy WorkBuddy', group_id: OPENAI_API_KEY_GROUP_ID });
});

test('selects an existing Claude group key even when an OpenAI key is also present', async (t) => {
  const calls = mockKeyApi(t, [
    { key: 'openai-key', status: 'active', group_id: OPENAI_API_KEY_GROUP_ID },
    { key: 'claude-key', status: 'active', group_id: CLAUDE_API_KEY_GROUP_ID },
  ]);
  assert.equal(await api.getOrCreateApiKey(CLAUDE_API_KEY_GROUP_ID), 'claude-key');
  assert.equal(calls.length, 1);
  assert.notEqual(calls[0].options.method, 'POST');
});

test('creates a Claude group key for a user who has no matching key', async (t) => {
  const calls = mockKeyApi(t, [{ key: 'openai-key', status: 'active', group_id: OPENAI_API_KEY_GROUP_ID }]);
  assert.equal(await api.getOrCreateApiKey(CLAUDE_API_KEY_GROUP_ID), 'created-shared-key');
  assert.equal(calls.length, 2);
  assert.deepEqual(JSON.parse(calls[1].options.body), { name: 'CheapBuddy Claude', group_id: CLAUDE_API_KEY_GROUP_ID });
});

test('rejects an invalid group before reading or creating credentials', async (t) => {
  const calls = mockKeyApi(t, []);
  await assert.rejects(api.getOrCreateApiKey(0), /API Key/);
  assert.equal(calls.length, 0);
});

test('does not create alternate credentials after an authorization failure', async (t) => {
  const calls = mockKeyApi(t, []);
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push({ url, options });
    return new Response(JSON.stringify({ message: 'Access denied' }), { status: 403 });
  });
  await assert.rejects(api.getOrCreateApiKey(OPENAI_API_KEY_GROUP_ID), (error) => error.status === 403);
  assert.equal(calls.length, 1);
});

const sharedBaseUrl = 'https://api.example.test/v1';
const sharedModels = [{ id: 'gpt-6-sol' }, { id: 'claude-sonnet-5-5', channelId: 'claude' }];
const sharedGroup = { id: 9, name: 'Shared', platform: 'composite', status: 'active', rate_multiplier: 0.6, subscription_type: 'standard' };

function mockSharedKeyApi(t, { keys = [], groups = [sharedGroup], modelIds = sharedModels.map(({ id }) => id), respond } = {}) {
  const calls = [];
  const oldWindow = globalThis.window;
  globalThis.window = { localStorage: { getItem: () => 'account-token' } };
  t.after(() => { globalThis.window = oldWindow; });
  t.mock.method(globalThis, 'fetch', async (url, options = {}) => {
    calls.push({ url, options });
    const override = await respond?.(url, options);
    if (override) return override;
    const data = url === `${sharedBaseUrl}/models`
      ? modelIds.map((id) => ({ id }))
      : url.includes('/groups/available') ? groups
        : options.method === 'POST' ? { key: 'created-composite-key', status: 'active', group_id: sharedGroup.id }
          : { items: keys, total: keys.length };
    return new Response(JSON.stringify({ data }), { headers: { 'content-type': 'application/json' } });
  });
  return calls;
}

function mockSuppliedSharedKey(t, key, options) {
  return mockSharedKeyApi(t, {
    ...options, keys: [{ key, group_id: sharedGroup.id, status: 'active', group: sharedGroup }],
  });
}

test('rotates exactly the displayed key across pages, with the original account and no plaintext key in the request', async (t) => {
  const target = { id: 23, key: 'displayed-key', status: 'active', group_id: 9, group: sharedGroup };
  const sibling = { ...target, id: 24, key: 'another-shared-key' };
  const calls = mockSharedKeyApi(t, { respond(url, options) {
    if (options.method === 'POST') return Response.json({ data: { ...target, key: 'rotated-key' } });
    const items = url.includes('page=1&') ? [sibling] : [target];
    return Response.json({ data: { items, total: 2, page_size: 1 } });
  } });
  assert.equal(await api.rotateApiKey(target.key, 'account-token'), 'rotated-key');
  assert.deepEqual(calls.map(({ url }) => url), [
    '/api/v1/keys?page=1&page_size=20', '/api/v1/keys?page=2&page_size=20', '/api/v1/keys/23/rotate',
  ]);
  assert.ok(calls.every(({ options }) => options.headers.Authorization === 'Bearer account-token'));
  const { options } = calls.at(-1);
  assert.equal(options.method, 'POST');
  const { createHash } = await import('node:crypto');
  assert.deepEqual(JSON.parse(options.body), {
    group_id: target.group_id,
    current_key_sha256: createHash('sha256').update(target.key).digest('hex'),
  });
});

test('rotation refuses missing, stale, or inactive keys and session changes before the write', async (t) => {
  for (const fields of [{ id: 0 }, { key: 'replaced' }, { status: 'inactive' }, { quota: 5, quota_used: 5 }, { switchUser: true }]) {
    await t.test(JSON.stringify(fields), async (subtest) => {
      const calls = mockSharedKeyApi(subtest, {
        keys: [{ id: 3, key: 'shown', status: 'active', group_id: 9, ...fields }],
        respond() { if (fields.switchUser) window.localStorage.getItem = () => 'different-account'; },
      });
      await assert.rejects(api.rotateApiKey('shown', 'account-token'));
      assert.equal(calls.length, 1);
      assert.equal(calls[0].options.method, undefined);
    });
  }
  const calls = mockSharedKeyApi(t);
  await assert.rejects(api.rotateApiKey('', 'account-token'));
  await assert.rejects(api.rotateApiKey('stale', 'old-account'));
  assert.equal(calls.length, 0);
});

test('a failed or inconsistent rotation never falls back to deleting or creating keys', async (t) => {
  const target = { id: 3, group_id: 4, key: 'existing', status: 'active' };
  for (const fields of [null, { key: 'existing' }, { key: ' ' }, { id: 5 }, { group_id: 6 }, { status: 'inactive' }]) {
    await t.test(JSON.stringify(fields), async (subtest) => {
      const calls = mockSharedKeyApi(subtest, { keys: [target], respond(url, options) {
        if (options.method !== 'POST') return;
        return fields ? Response.json({ data: { ...target, key: 'new', ...fields } }) : new Response(null, { status: 409 });
      } });
      await assert.rejects(api.rotateApiKey(target.key, 'account-token'));
      assert.deepEqual(calls.map(({ options }) => options.method || 'GET'), ['GET', 'POST']);
    });
  }
});

test('checks both model families with the supplied key and does not request replacement credentials', async (t) => {
  const calls = mockSuppliedSharedKey(t, 'current-key');
  assert.equal(await api.getOrCreateSharedApiKey({ baseUrl: `${sharedBaseUrl}/`, models: sharedModels, apiKey: 'current-key' }), 'current-key');
  assert.equal(calls.length, 2);
  assert.equal(calls[1].url, `${sharedBaseUrl}/models`);
  assert.equal(calls[1].options.headers.Authorization, 'Bearer current-key');
  assert.ok(calls.every(({ options }) => !options.method));
});

test('returns an existing shared key for display before checking selected model access', async (t) => {
  const calls = mockSharedKeyApi(t, {
    keys: [{ key: 'shared-key', status: 'active', group_id: 9, group: sharedGroup }],
    modelIds: ['gpt-6-sol'],
  });
  const key = await api.getOrCreateSharedApiKey({ baseUrl: sharedBaseUrl, models: sharedModels, validateModels: false });
  assert.equal(key, 'shared-key');
  assert.deepEqual(calls.map(({ url }) => url), ['/api/v1/keys?page=1&page_size=20']);
  await assert.rejects(
    api.getOrCreateSharedApiKey({ baseUrl: sharedBaseUrl, models: sharedModels, apiKey: key }),
    (error) => error.code === 'API_KEY_MODELS_UNAVAILABLE',
  );
  assert.equal(calls.at(-1).url, `${sharedBaseUrl}/models`);
});

test('does not contact unavailable model catalogs when only reading a shared key', async (t) => {
  for (const failure of [401, 403, 'network', 'invalid']) {
    await t.test(String(failure), async (subtest) => {
      const calls = mockSharedKeyApi(subtest, {
        keys: [{ key: 'shared-key', status: 'active', group_id: 9, group: sharedGroup }],
        respond: (url) => {
          if (url !== `${sharedBaseUrl}/models`) return undefined;
          if (failure === 'network') throw new TypeError('network unavailable');
          if (failure === 'invalid') return new Response('null');
          return new Response(JSON.stringify({ message: 'Catalog unavailable' }), { status: failure });
        },
      });
      assert.equal(await api.getOrCreateSharedApiKey({
        baseUrl: sharedBaseUrl, models: sharedModels, validateModels: false,
      }), 'shared-key');
      assert.deepEqual(calls.map(({ url }) => url), ['/api/v1/keys?page=1&page_size=20']);
    });
  }
});

test('creates one authorized shared key for display without model catalog access', async (t) => {
  const calls = mockSharedKeyApi(t, { modelIds: [] });
  assert.equal(await api.getOrCreateSharedApiKey({
    baseUrl: sharedBaseUrl, models: sharedModels, validateModels: false,
  }), 'created-composite-key');
  assert.deepEqual(calls.map(({ url }) => url), [
    '/api/v1/keys?page=1&page_size=20', '/api/v1/groups/available', '/api/v1/keys',
  ]);
  assert.equal(calls.filter(({ options }) => options.method === 'POST').length, 1);
});

test('checks the supplied wallet key for display without querying the model catalog', async (t) => {
  const calls = mockSuppliedSharedKey(t, 'current-key');
  assert.equal(await api.getOrCreateSharedApiKey({ apiKey: ' current-key ', validateModels: false }), 'current-key');
  assert.deepEqual(calls.map(({ url }) => url), ['/api/v1/keys?page=1&page_size=20']);
});

test('reuses an active composite key instead of separate OpenAI or Claude keys', async (t) => {
  const calls = mockSharedKeyApi(t, { keys: [
    { key: 'openai-key', status: 'active', group_id: 2, group: { platform: 'openai' } },
    { key: 'claude-key', status: 'active', group_id: 3, group: { platform: 'anthropic' } },
    { key: 'shared-key', status: 'active', group_id: 9, group: sharedGroup },
  ] });
  assert.equal(await api.getOrCreateSharedApiKey({ baseUrl: sharedBaseUrl, models: sharedModels }), 'shared-key');
  assert.equal(calls.length, 2);
  assert.equal(calls[1].options.headers.Authorization, 'Bearer shared-key');
});

test('discovers an authorized composite group and creates only one shared key', async (t) => {
  const calls = mockSharedKeyApi(t, { groups: [
    { id: 2, platform: 'openai', status: 'active' },
    { id: 8, platform: 'composite', status: 'inactive' },
    sharedGroup,
  ] });
  assert.equal(await api.getOrCreateSharedApiKey({ baseUrl: sharedBaseUrl, models: sharedModels }), 'created-composite-key');
  assert.deepEqual(calls.map(({ url }) => url), [
    '/api/v1/keys?page=1&page_size=20', '/api/v1/groups/available', '/api/v1/keys', `${sharedBaseUrl}/models`,
  ]);
  assert.deepEqual(JSON.parse(calls[2].options.body), { name: 'CheapBuddy Shared', group_id: 9 });
  assert.equal(calls[3].options.headers.Authorization, 'Bearer created-composite-key');
});

test('shares pending discovery and creation for concurrent calls from the same account', async (t) => {
  const calls = mockSharedKeyApi(t);
  const keys = await Promise.all(Array.from({ length: 3 }, () => api.getOrCreateSharedApiKey({
    baseUrl: sharedBaseUrl, models: sharedModels,
  })));
  assert.deepEqual(keys, Array(3).fill('created-composite-key'));
  assert.equal(calls.filter(({ url }) => url.includes('/keys?')).length, 1);
  assert.equal(calls.filter(({ url }) => url.includes('/groups/available')).length, 1);
  assert.equal(calls.filter(({ options }) => options.method === 'POST').length, 1);
  assert.equal(calls.filter(({ url }) => url === `${sharedBaseUrl}/models`).length, 3);
});

test('independently checks each concurrent selection after sharing key creation', async (t) => {
  const calls = mockSharedKeyApi(t, { modelIds: ['gpt-6-sol'] });
  const results = await Promise.allSettled([
    api.getOrCreateSharedApiKey({ baseUrl: sharedBaseUrl, models: [sharedModels[0]] }),
    api.getOrCreateSharedApiKey({ baseUrl: sharedBaseUrl, models: sharedModels }),
  ]);
  assert.equal(results[0].status, 'fulfilled');
  assert.equal(results[0].value, 'created-composite-key');
  assert.equal(results[1].status, 'rejected');
  assert.equal(results[1].reason.code, 'API_KEY_MODELS_UNAVAILABLE');
  assert.equal(calls.filter(({ options }) => options.method === 'POST').length, 1);
  assert.equal(calls.filter(({ url }) => url === `${sharedBaseUrl}/models`).length, 2);
});

test('clears failed pending discovery so later calls can retry', async (t) => {
  let denyGroups = true;
  const calls = mockSharedKeyApi(t, { respond: (url) => url.includes('/groups/available') && denyGroups
    ? new Response(JSON.stringify({ message: 'Access denied' }), { status: 403 }) : undefined });
  const results = await Promise.allSettled(Array.from({ length: 2 }, () => api.getOrCreateSharedApiKey({
    baseUrl: sharedBaseUrl, models: sharedModels,
  })));
  for (const result of results) {
    assert.equal(result.status, 'rejected');
    assert.equal(result.reason.status, 403);
  }
  assert.equal(calls.filter(({ url }) => url.includes('/keys?')).length, 1);
  assert.equal(calls.filter(({ url }) => url.includes('/groups/available')).length, 1);
  assert.equal(calls.filter(({ options }) => options.method === 'POST').length, 0);
  denyGroups = false;
  assert.equal(await api.getOrCreateSharedApiKey({ baseUrl: sharedBaseUrl, models: sharedModels }), 'created-composite-key');
  assert.equal(calls.filter(({ url }) => url.includes('/keys?')).length, 2);
  assert.equal(calls.filter(({ options }) => options.method === 'POST').length, 1);
});

test('clears successful pending discovery and reads current credentials on the next call', async (t) => {
  let keyReads = 0;
  const calls = mockSharedKeyApi(t, { respond: (url) => {
    if (!url.includes('/keys?')) return undefined;
    keyReads += 1;
    return new Response(JSON.stringify({ data: { items: [{
      key: `current-key-${keyReads}`, status: 'active', group_id: 9, group: sharedGroup,
    }], total: 1 } }));
  } });
  assert.equal(await api.getOrCreateSharedApiKey({ baseUrl: sharedBaseUrl, models: sharedModels }), 'current-key-1');
  assert.equal(await api.getOrCreateSharedApiKey({ baseUrl: sharedBaseUrl, models: sharedModels }), 'current-key-2');
  assert.equal(calls.filter(({ url }) => url.includes('/keys?')).length, 2);
  assert.equal(calls.at(-1).options.headers.Authorization, 'Bearer current-key-2');
});

test('isolates pending discovery by account token and keeps that token through creation', async (t) => {
  let releaseLists;
  const listsReady = new Promise((resolve) => { releaseLists = resolve; });
  const calls = mockSharedKeyApi(t, { respond: async (url, options) => {
    if (url.includes('/keys?')) await listsReady;
    if (options.method !== 'POST') return undefined;
    const token = options.headers.Authorization.replace('Bearer ', '');
    return new Response(JSON.stringify({ data: { key: `key-for-${token}`, status: 'active', group_id: 9 } }));
  } });
  let token = 'account-a';
  globalThis.window.localStorage.getItem = () => token;
  const first = api.getOrCreateSharedApiKey({ baseUrl: sharedBaseUrl, models: sharedModels, validateModels: false });
  token = 'account-b';
  const second = api.getOrCreateSharedApiKey({ baseUrl: sharedBaseUrl, models: sharedModels });
  releaseLists();
  assert.deepEqual(await Promise.all([first, second]), ['key-for-account-a', 'key-for-account-b']);
  for (const accountToken of ['account-a', 'account-b']) {
    const accountCalls = calls.filter(({ url, options }) => url.startsWith('/api/v1/')
      && options.headers.Authorization === `Bearer ${accountToken}`);
    assert.deepEqual(accountCalls.map(({ url }) => url), [
      '/api/v1/keys?page=1&page_size=20', '/api/v1/groups/available', '/api/v1/keys',
    ]);
  }
  assert.ok(calls.every(({ options }) => !Object.hasOwn(options, 'authToken')));
  const modelCalls = calls.filter(({ url }) => url === `${sharedBaseUrl}/models`);
  assert.equal(modelCalls.length, 1);
  assert.equal(modelCalls[0].options.headers.Authorization, 'Bearer key-for-account-b');
});

test('reuses a matching active key when only available-group metadata identifies it as composite', async (t) => {
  const calls = mockSharedKeyApi(t, { keys: [{ key: 'shared-key', status: 'active', group_id: 9 }] });
  assert.equal(await api.getOrCreateSharedApiKey({ baseUrl: sharedBaseUrl, models: sharedModels }), 'shared-key');
  assert.equal(calls.length, 3);
  assert.equal(calls.filter(({ options }) => options.method === 'POST').length, 0);
});

test('refuses to create a provider-specific key when no shared group is authorized', async (t) => {
  const calls = mockSharedKeyApi(t, { groups: [{ id: 2, platform: 'openai', status: 'active' }] });
  await assert.rejects(api.getOrCreateSharedApiKey({ baseUrl: sharedBaseUrl, models: sharedModels }), (error) => error.code === 'SHARED_API_KEY_GROUP_UNAVAILABLE');
  assert.equal(calls.length, 2);
  assert.equal(calls.filter(({ options }) => options.method === 'POST').length, 0);
});

test('preserves account and group authorization when only reading a shared key', async (t) => {
  for (const failure of ['keys', 'groups', 'missing-group']) {
    await t.test(failure, async (subtest) => {
      const calls = mockSharedKeyApi(subtest, {
        groups: failure === 'missing-group' ? [{ id: 2, platform: 'openai', status: 'active' }] : [sharedGroup],
        respond: (url) => {
          if ((failure === 'keys' && url.includes('/keys?'))
            || (failure === 'groups' && url.includes('/groups/available'))) {
            return new Response(JSON.stringify({ message: 'Access denied' }), { status: 403 });
          }
          return undefined;
        },
      });
      await assert.rejects(api.getOrCreateSharedApiKey({
        baseUrl: sharedBaseUrl, models: sharedModels, validateModels: false,
      }), (error) => failure === 'missing-group' ? error.code === 'SHARED_API_KEY_GROUP_UNAVAILABLE' : error.status === 403);
      assert.equal(calls.filter(({ options }) => options.method === 'POST').length, 0);
      assert.equal(calls.filter(({ url }) => url === `${sharedBaseUrl}/models`).length, 0);
    });
  }
});

test('reads every key page before deciding whether a composite key must be created', async (t) => {
  const calls = mockSharedKeyApi(t, { respond: (url) => {
    if (!url.includes('/keys?')) return undefined;
    const page = Number(new URL(url, 'https://console.example.test').searchParams.get('page'));
    const items = page === 1
      ? [{ key: 'openai-key', group_id: 2, status: 'active' }]
      : [{ key: 'later-shared-key', group_id: 9, status: 'active', group: sharedGroup }];
    return new Response(JSON.stringify({ data: { items, total: 2, page, page_size: 1 } }));
  } });
  assert.equal(await api.getOrCreateSharedApiKey({ baseUrl: sharedBaseUrl, models: sharedModels }), 'later-shared-key');
  assert.equal(calls.length, 3);
  assert.match(calls[1].url, /page=2/);
  assert.equal(calls[2].options.headers.Authorization, 'Bearer later-shared-key');
});

test('rejects the exact missing model and retains the existing key restrictions', async (t) => {
  const calls = mockSuppliedSharedKey(t, 'restricted-key', { modelIds: ['gpt-6-sol', 'claude-opus-5'] });
  await assert.rejects(
    api.getOrCreateSharedApiKey({ baseUrl: sharedBaseUrl, models: sharedModels, apiKey: 'restricted-key' }),
    (error) => error.code === 'API_KEY_MODELS_UNAVAILABLE'
      && error.message.includes('claude-sonnet-5-5')
      && error.metadata.missingModels.includes('claude-sonnet-5-5'),
  );
  assert.equal(calls.length, 2);
});

test('checks the public model IDs exported in client configurations', async (t) => {
  const calls = mockSuppliedSharedKey(t, 'shared-key');
  const models = [{ id: 'gpt-6-sol', providerModelId: 'internal-openai-id' }, sharedModels[1]];
  assert.equal(await api.getOrCreateSharedApiKey({ baseUrl: sharedBaseUrl, models, apiKey: 'shared-key' }), 'shared-key');
  assert.equal(calls.length, 2);
});

test('accepts the public DeepSeek 1017 model when Relay publishes its exact ID', async (t) => {
  const calls = mockSuppliedSharedKey(t, 'shared-key', { modelIds: ['deepseek-v4.1-flash-1017'] });
  const deepseek = modelCatalog.find(({ id }) => id === 'deepseek-v4.1-flash-1017');
  assert.ok(deepseek);
  const models = [deepseek];
  assert.equal(await api.getOrCreateSharedApiKey({ baseUrl: sharedBaseUrl, models, apiKey: 'shared-key' }), 'shared-key');
  assert.equal(calls.length, 2);
  assert.equal(calls[1].url, `${sharedBaseUrl}/models`);
  assert.equal(calls[1].options.headers.Authorization, 'Bearer shared-key');
});

test('accepts Claude Opus 5.5 MAX only when its exact public ID is discoverable', async (t) => {
  const model = modelCatalog.find(({ id }) => id === 'claude-opus-5-5-MAX');
  assert.ok(model);
  assert.equal(model.apiKeyGroupId, 4);

  const calls = mockSuppliedSharedKey(t, 'shared-key', { modelIds: ['claude-opus-5-5-MAX'] });
  assert.equal(await api.getOrCreateSharedApiKey({ baseUrl: sharedBaseUrl, models: [model], apiKey: 'shared-key' }), 'shared-key');
  assert.equal(calls.length, 2);
  assert.equal(calls[1].url, `${sharedBaseUrl}/models`);

  const upstreamOnly = mockSuppliedSharedKey(t, 'shared-key', { modelIds: ['claude-opus-5-5'] });
  await assert.rejects(
    api.getOrCreateSharedApiKey({ baseUrl: sharedBaseUrl, models: [model], apiKey: 'shared-key' }),
    (error) => error.code === 'API_KEY_MODELS_UNAVAILABLE'
      && error.metadata.missingModels.includes('claude-opus-5-5-MAX'),
  );
  assert.equal(upstreamOnly.length, 2);
});

test('accepts deepseek-flash from the catalog when copying its generated configuration', async (t) => {
  const calls = mockSuppliedSharedKey(t, 'shared-key', { modelIds: ['deepseek-flash'] });
  const deepseek = modelCatalog.find(({ id }) => id === 'deepseek-flash');
  assert.ok(deepseek);
  assert.equal(await api.getOrCreateSharedApiKey({ baseUrl: sharedBaseUrl, models: [deepseek], apiKey: 'shared-key' }), 'shared-key');
  assert.equal(calls.length, 2);
  assert.equal(calls[1].url, `${sharedBaseUrl}/models`);
});

test('rejects DeepSeek 1017 aliases when the exact public ID is unavailable', async (t) => {
  const deepseek = modelCatalog.find(({ id }) => id === 'deepseek-v4.1-flash-1017');
  assert.ok(deepseek);
  for (const id of ['deepseek-4.1-flash-1017', 'deepseek/deepseek-v4.1-flash', 'deepseek-flash']) {
    await t.test(id, async (subtest) => {
      const calls = mockSuppliedSharedKey(subtest, 'restricted-key', { modelIds: [id] });
      await assert.rejects(
        api.getOrCreateSharedApiKey({ baseUrl: sharedBaseUrl, models: [deepseek], apiKey: 'restricted-key' }),
        (error) => {
          assert.equal(error.code, 'API_KEY_MODELS_UNAVAILABLE');
          assert.deepEqual(error.metadata.missingModels, ['deepseek-v4.1-flash-1017']);
          return true;
        },
      );
      assert.equal(calls.length, 2);
      assert.equal(calls[1].url, `${sharedBaseUrl}/models`);
      assert.equal(calls[1].options.headers.Authorization, 'Bearer restricted-key');
      assert.ok(calls.every(({ options }) => !options.method));
    });
  }
});

test('rejects a provider-only catalog entry when the exported public model ID is not visible', async (t) => {
  const calls = mockSuppliedSharedKey(t, 'shared-key', { modelIds: ['deepseek-v4.1-flash-1017', 'claude-sonnet-5-5'] });
  const models = [
    { id: 'deepseek-flash', providerModelId: 'deepseek-v4.1-flash-1017' },
    sharedModels[1],
  ];
  await assert.rejects(
    api.getOrCreateSharedApiKey({ baseUrl: sharedBaseUrl, models, apiKey: 'shared-key' }),
    (error) => {
      assert.equal(error.code, 'API_KEY_MODELS_UNAVAILABLE');
      assert.deepEqual(error.metadata.missingModels, ['deepseek-flash']);
      return true;
    },
  );
  assert.equal(calls.length, 2);
});

test('trims the public model ID and ignores provider metadata when checking access', async (t) => {
  const calls = mockSuppliedSharedKey(t, 'shared-key');
  const models = [
    { id: '  gpt-6-sol  ' },
    { id: '  claude-sonnet-5-5  ', providerModelId: 'internal-claude-id' },
  ];
  assert.equal(await api.getOrCreateSharedApiKey({ baseUrl: sharedBaseUrl, models, apiKey: 'shared-key' }), 'shared-key');
  assert.equal(calls.length, 2);
});

test('rechecks cached credentials when the selected models expand', async (t) => {
  const calls = mockSuppliedSharedKey(t, 'cached-key', { modelIds: ['gpt-6-sol'] });
  assert.equal(await api.getOrCreateSharedApiKey({ baseUrl: sharedBaseUrl, models: [sharedModels[0]], apiKey: 'cached-key' }), 'cached-key');
  await assert.rejects(
    api.getOrCreateSharedApiKey({ baseUrl: sharedBaseUrl, models: sharedModels, apiKey: 'cached-key' }),
    (error) => error.code === 'API_KEY_MODELS_UNAVAILABLE',
  );
  assert.equal(calls.length, 4);
});

test('does not switch composite keys to bypass an existing key model restriction', async (t) => {
  const calls = mockSharedKeyApi(t, { keys: [
    { key: 'restricted-key', group_id: 9, status: 'active', group: sharedGroup },
    { key: 'other-key', group_id: 9, status: 'active', group: sharedGroup },
  ], modelIds: ['gpt-6-sol'] });
  await assert.rejects(api.getOrCreateSharedApiKey({ baseUrl: sharedBaseUrl, models: sharedModels }), (error) => error.code === 'API_KEY_MODELS_UNAVAILABLE');
  assert.equal(calls.length, 2);
  assert.equal(calls[1].options.headers.Authorization, 'Bearer restricted-key');
});

test('preserves catalog authentication and network failures without creating replacement keys', async (t) => {
  for (const status of [401, 403, 'network']) {
    await t.test(String(status), async (subtest) => {
      const calls = mockSuppliedSharedKey(subtest, 'current-key', { respond: (url) => {
        if (url !== `${sharedBaseUrl}/models`) return undefined;
        if (status === 'network') throw new TypeError('network unavailable');
        return new Response(JSON.stringify({ error: { message: 'Key rejected', code: 'KEY_REJECTED' } }), { status });
      } });
      await assert.rejects(
        api.getOrCreateSharedApiKey({ baseUrl: sharedBaseUrl, models: sharedModels, apiKey: 'current-key' }),
        (error) => status === 'network' ? error.message === 'network unavailable' : error.status === status,
      );
      assert.equal(calls.length, 2);
    });
  }
});

test('does not create keys after group discovery is forbidden', async (t) => {
  const calls = mockSharedKeyApi(t, { respond: (url) => url.includes('/groups/available')
    ? new Response(JSON.stringify({ message: 'Access denied' }), { status: 403 }) : undefined });
  await assert.rejects(api.getOrCreateSharedApiKey({ baseUrl: sharedBaseUrl, models: sharedModels }), (error) => error.status === 403);
  assert.equal(calls.length, 2);
});

test('does not create keys when reading existing credentials fails', async (t) => {
  const calls = mockSharedKeyApi(t, { respond: (url) => url.includes('/keys?')
    ? new Response(JSON.stringify({ message: 'Access denied' }), { status: 401 }) : undefined });
  await assert.rejects(api.getOrCreateSharedApiKey({ baseUrl: sharedBaseUrl, models: sharedModels }), (error) => error.status === 401);
  assert.equal(calls.length, 1);
});

test('does not issue more credentials when a new shared key lacks selected models', async (t) => {
  const calls = mockSharedKeyApi(t, { groups: [sharedGroup, { id: 10, platform: 'composite', status: 'active' }], modelIds: ['gpt-6-sol'] });
  await assert.rejects(api.getOrCreateSharedApiKey({ baseUrl: sharedBaseUrl, models: sharedModels }), (error) => error.code === 'API_KEY_MODELS_UNAVAILABLE');
  assert.equal(calls.filter(({ options }) => options.method === 'POST').length, 1);
  assert.equal(calls.at(-1).options.headers.Authorization, 'Bearer created-composite-key');
});

test('does not create a replacement for a disabled, expired, or quota-exhausted shared key', async (t) => {
  const unavailableKeys = [
    { status: 'inactive' },
    { expires_at: '2020-01-01T00:00:00Z' },
    { quota: 1, quota_used: 1 },
    { group: { ...sharedGroup, status: 'disabled' } },
    { group: { ...sharedGroup, status: 'suspended' } },
    { group: { ...sharedGroup, id: 10 } },
    { group: { ...sharedGroup, id: 0 } },
  ];
  for (const validateModels of [true, false]) {
    for (const fields of unavailableKeys) {
      await t.test(JSON.stringify({ validateModels, ...fields }), async (subtest) => {
        const calls = mockSharedKeyApi(subtest, { keys: [{ key: 'limited-key', group_id: 9, group: sharedGroup, status: 'active', ...fields }] });
        await assert.rejects(api.getOrCreateSharedApiKey({ baseUrl: sharedBaseUrl, models: sharedModels, validateModels }), (error) => error.code === 'API_KEY_UNAVAILABLE');
        assert.equal(calls.filter(({ options }) => options.method === 'POST').length, 0);
        assert.equal(calls.filter(({ url }) => url === `${sharedBaseUrl}/models`).length, 0);
      });
    }
  }
});

test('rejects an invalid model catalog without assuming access or creating another key', async (t) => {
  const calls = mockSuppliedSharedKey(t, 'current-key', { respond: (url) => url === `${sharedBaseUrl}/models`
    ? new Response(JSON.stringify({ models: 'unavailable' })) : undefined });
  await assert.rejects(
    api.getOrCreateSharedApiKey({ baseUrl: sharedBaseUrl, models: sharedModels, apiKey: 'current-key' }),
    (error) => error.code === 'INVALID_MODEL_CATALOG',
  );
  assert.equal(calls.length, 2);
});

test('rejects malformed group metadata and null catalogs with actionable errors', async (t) => {
  await t.test('groups', async (subtest) => {
    const calls = mockSharedKeyApi(subtest, { respond: (url) => url.includes('/groups/available')
      ? new Response(JSON.stringify({ data: { items: 'invalid' } })) : undefined });
    await assert.rejects(api.getOrCreateSharedApiKey({ baseUrl: sharedBaseUrl, models: sharedModels }), (error) => error.code === 'SHARED_API_KEY_GROUP_UNAVAILABLE');
    assert.equal(calls.length, 2);
  });
  await t.test('catalog', async (subtest) => {
    const calls = mockSuppliedSharedKey(subtest, 'current-key', { respond: (url) => url === `${sharedBaseUrl}/models`
      ? new Response('null') : undefined });
    await assert.rejects(
      api.getOrCreateSharedApiKey({ baseUrl: sharedBaseUrl, models: sharedModels, apiKey: 'current-key' }),
      (error) => error.code === 'INVALID_MODEL_CATALOG',
    );
    assert.equal(calls.length, 2);
  });
});

const promoGroup = { id: 137, name: 'GPT 0.1 promotion', platform: 'openai', status: 'active', rate_multiplier: 0.1, subscription_type: 'standard' };
const promoModels = ['gpt-6-astra', 'gpt-6.2-astra', 'gpt-6.2-sol', 'gpt-6.3-astra'].map((id) => ({ id }));
const promoOptions = { baseUrl: sharedBaseUrl, models: promoModels };
const promoKey = { key: 'promo-key', group_id: promoGroup.id, status: 'active' };
const promoCall = (options = {}) => api.getOrCreateGptPromoApiKey({ ...promoOptions, ...options });

function mockPromoKeyApi(t, { groups = [promoGroup], modelIds = promoModels.map(({ id }) => id), respond, ...options } = {}) {
  return mockSharedKeyApi(t, { ...options, groups, modelIds, respond: async (url, request) => {
    const override = await respond?.(url, request);
    if (override) return override;
    if (request.method !== 'POST') return undefined;
    const { group_id } = JSON.parse(request.body);
    const key = group_id === sharedGroup.id ? 'created-composite-key' : 'created-promo-key';
    return new Response(JSON.stringify({ data: { key, group_id, status: 'active' } }));
  } });
}

async function apiWithGroupEnv(env) {
  let source = await readFile(new URL('./api.js', import.meta.url), 'utf8');
  for (const dependency of ['./affiliate.js', './key-groups.js', './public-copy.js']) {
    source = source.replaceAll(`'${dependency}'`, JSON.stringify(new URL(dependency, import.meta.url).href));
  }
  source = source.replaceAll('import.meta.env', `(${JSON.stringify(env)})`);
  return import(`data:text/javascript;charset=utf-8,${encodeURIComponent(source)}`);
}

const apiWithPromoGroupId = (groupId) => apiWithGroupEnv({ VITE_CHEAPBUDDY_GPT_PROMO_GROUP_ID: groupId });

const memberStandard = { ...sharedGroup, id: 81, name: 'Private plan', subscription_type: 'subscription' };
const memberPro = { ...memberStandard, id: 82 };
const memberEnv = {
  VITE_CHEAPBUDDY_MEMBER_STANDARD_GROUP_ID: '81',
  VITE_CHEAPBUDDY_MEMBER_PRO_GROUP_ID: '82',
};
const memberKey = (group, key, fields = {}) => ({ group_id: group.id, group, key, status: 'active', ...fields });

test('lists only configured composite subscriptions in the signed-in account’s available groups', async (t) => {
  const configured = await apiWithGroupEnv(memberEnv);
  const calls = mockSharedKeyApi(t, {
    groups: [memberStandard, { ...memberPro, platform: 'openai' }, { ...memberStandard, id: 83 }],
  });
  assert.deepEqual(await configured.listMembershipAccessModes(), ['member-standard']);
  assert.deepEqual(await api.listMembershipAccessModes(), []);
  const conflicting = await apiWithGroupEnv({ ...memberEnv, VITE_CHEAPBUDDY_MEMBER_PRO_GROUP_ID: '81' });
  assert.deepEqual(await conflicting.listMembershipAccessModes(), []);
  assert.deepEqual(calls.map(({ url, options }) => [url, options.headers.Authorization]), [
    ['/api/v1/groups/available', 'Bearer account-token'],
  ]);
});

test('wallet and promo discovery ignore subscription groups, including subscription Keys already on the account', async (t) => {
  const wallet = { ...sharedGroup, subscription_type: 'standard' };
  const subscriptionPromo = { ...promoGroup, subscription_type: 'subscription' };
  const calls = mockPromoKeyApi(t, {
    groups: [memberStandard, subscriptionPromo, wallet],
    keys: [memberKey(memberStandard, 'membership-key'), memberKey(wallet, 'wallet-key')],
  });
  assert.equal(await api.getOrCreateSharedApiKey({ validateModels: false }), 'wallet-key');
  await assert.rejects(promoCall({ validateModels: false }), { code: 'GPT_PROMO_API_KEY_GROUP_UNAVAILABLE' });
  await assert.rejects(api.getOrCreateSharedApiKey({ apiKey: 'membership-key', validateModels: false }));
  assert.ok(calls.every(({ options }) => !options.method));
});

test('a configured wallet or promo group that is a subscription fails without creating or falling back', async (t) => {
  const configured = await apiWithGroupEnv({
    VITE_CHEAPBUDDY_SHARED_GROUP_ID: '81', VITE_CHEAPBUDDY_GPT_PROMO_GROUP_ID: '82',
  });
  const calls = mockPromoKeyApi(t, {
    groups: [memberStandard, { ...memberPro, rate_multiplier: 0.1 }, { ...sharedGroup, subscription_type: 'standard' }],
    keys: [memberKey(memberStandard, 'membership-key')],
  });
  await assert.rejects(configured.getOrCreateSharedApiKey({ validateModels: false }), { code: 'SHARED_API_KEY_GROUP_UNAVAILABLE' });
  await assert.rejects(configured.getOrCreateGptPromoApiKey({ validateModels: false }), { code: 'GPT_PROMO_API_KEY_GROUP_UNAVAILABLE' });
  assert.ok(calls.every(({ options }) => !options.method));
});

test('membership uses the valid Key from its own tier and checks available groups on every call', async (t) => {
  const configured = await apiWithGroupEnv(memberEnv);
  let groups = [memberStandard, memberPro];
  const calls = mockSharedKeyApi(t, {
    keys: [memberKey(memberPro, 'pro-key'), memberKey(memberStandard, 'expired', { expires_at: '2000-01-01' }),
      memberKey(memberStandard, 'onesagent-managed-key')],
    respond: (url) => url.endsWith('/groups/available') ? Response.json({ data: groups }) : undefined,
  });
  const options = { baseUrl: sharedBaseUrl, mode: 'member-standard' };
  const result = await configured.getMembershipTextAccess(options);
  assert.equal(result.apiKey, 'onesagent-managed-key');
  assert.ok(calls.some(({ url, options }) => url.endsWith('/models') && options.headers.Authorization === 'Bearer onesagent-managed-key'));
  await assert.rejects(configured.getMembershipTextAccess({ ...options, apiKey: 'pro-key' }), { code: 'MEMBER_API_KEY_GROUP_MISMATCH' });
  groups = [{ ...memberStandard, subscription_type: 'standard' }, memberPro];
  await assert.rejects(configured.getMembershipTextAccess(options), { code: 'MEMBER_API_KEY_GROUP_UNAVAILABLE' });
  assert.ok(calls.every(({ options }) => !options.method));
});

test('deduplicates concurrent website Key creation for the same membership tier and keeps the other tier separate', async (t) => {
  const configured = await apiWithGroupEnv(memberEnv);
  const calls = mockSharedKeyApi(t, {
    groups: [memberStandard, memberPro],
    respond(url, options) {
      if (options.method !== 'POST') return;
      const { group_id } = JSON.parse(options.body);
      return Response.json({ data: { key: `member-key-${group_id}`, group_id, status: 'active' } });
    },
  });
  const access = (mode) => configured.getMembershipTextAccess({ mode, baseUrl: sharedBaseUrl });
  const results = await Promise.all([access('member-standard'), access('member-pro'), access('member-standard')]);
  assert.deepEqual(results.map(({ apiKey }) => apiKey), ['member-key-81', 'member-key-82', 'member-key-81']);
  const writes = calls.filter(({ options }) => options.method === 'POST');
  assert.deepEqual(writes.map(({ options }) => JSON.parse(options.body).group_id).sort(), [81, 82]);
});

test('membership creation stops if the account changes during the read', async (t) => {
  const configured = await apiWithGroupEnv(memberEnv);
  const calls = mockSharedKeyApi(t, {
    groups: [memberStandard],
    respond(url) {
      if (url.includes('/keys?')) window.localStorage.getItem = () => 'another-account';
    },
  });
  await assert.rejects(configured.getMembershipTextAccess({ mode: 'member-standard', baseUrl: sharedBaseUrl }), { code: 'STALE_API_KEY_REQUEST' });
  assert.ok(calls.every(({ options }) => !options.method && options.headers.Authorization === 'Bearer account-token'));
});

test('a second window reads the existing membership Key after the first window creates it', async (t) => {
  const windowA = await apiWithGroupEnv(memberEnv);
  const windowB = await apiWithGroupEnv(Object.fromEntries(Object.entries(memberEnv).reverse()));
  assert.notEqual(windowA, windowB);
  let lock = Promise.resolve();
  const navigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { locks: {
    request(name, task) {
      assert.equal(name, 'cheapbuddy-membership-key-81');
      const next = lock.then(task);
      lock = next.catch(() => {});
      return next;
    },
  } } });
  t.after(() => {
    if (navigatorDescriptor) Object.defineProperty(globalThis, 'navigator', navigatorDescriptor);
    else delete globalThis.navigator;
  });
  let key;
  const calls = mockSharedKeyApi(t, {
    groups: [memberStandard],
    respond(url, options) {
      if (options.method === 'POST') {
        key = memberKey(memberStandard, 'new-website-key');
        return Response.json({ data: key });
      }
      if (url.includes('/keys?')) return Response.json({ data: key ? [key] : [] });
    },
  });
  const options = { mode: 'member-standard', baseUrl: sharedBaseUrl };
  const results = await Promise.all([windowA.getMembershipTextAccess(options), windowB.getMembershipTextAccess(options)]);
  assert.deepEqual(results.map(({ apiKey }) => apiKey), ['new-website-key', 'new-website-key']);
  assert.equal(calls.filter(({ options }) => options.method === 'POST').length, 1);
});

test('a membership reload uses the current Key and leaves a missing credential untouched', async (t) => {
  const configured = await apiWithGroupEnv(memberEnv);
  let keys = [memberKey(memberStandard, 'externally-rotated-key')];
  const calls = mockSharedKeyApi(t, {
    groups: [memberStandard],
    respond: (url) => url.includes('/keys?') ? Response.json({ data: keys }) : undefined,
  });
  const options = { mode: 'member-standard', baseUrl: sharedBaseUrl };
  await assert.rejects(configured.getMembershipTextAccess({ ...options, apiKey: 'previous-key' }), { code: 'MEMBER_API_KEY_GROUP_MISMATCH' });
  assert.equal((await configured.getMembershipTextAccess({ ...options, createIfMissing: false })).apiKey, 'externally-rotated-key');
  keys = [];
  await assert.rejects(configured.getMembershipTextAccess({ ...options, createIfMissing: false }), { code: 'API_KEY_UNAVAILABLE' });
  assert.ok(calls.every(({ options }) => !options.method));
});

test('wallet rotation cannot mutate a configured membership Key even with lean group metadata', async (t) => {
  const configured = await apiWithGroupEnv(memberEnv);
  const calls = mockSharedKeyApi(t, { keys: [{ id: 3, key: 'managed-key', group_id: memberStandard.id, status: 'active' }] });
  await assert.rejects(configured.rotateApiKey('managed-key'), { code: 'MEMBER_API_KEY_ROTATION_UNAVAILABLE' });
  assert.ok(calls.every(({ options }) => !options.method));
});

test('excludes the configured promotion group from shared discovery without relying on nested pricing metadata', async (t) => {
  const configuredApi = await apiWithPromoGroupId(String(promoGroup.id));
  for (const fields of [{}, { rate_multiplier: 0.6 }, { id: undefined }]) {
    await t.test(JSON.stringify(fields), async (subtest) => {
      const calls = mockSharedKeyApi(subtest, { keys: [
        { ...promoKey, group: { id: promoGroup.id, platform: 'composite', status: 'active', ...fields } },
        { key: 'shared-key', group_id: sharedGroup.id, status: 'active', group: sharedGroup },
      ] });
      assert.equal(await configuredApi.getOrCreateSharedApiKey({
        baseUrl: sharedBaseUrl, models: sharedModels,
      }), 'shared-key');
      assert.equal(calls.at(-1).options.headers.Authorization, 'Bearer shared-key');
      assert.ok(calls.every(({ options }) => !options.method || options.method === 'GET'));
    });
  }
});

test('resolves lean composite key groups against authoritative groups before choosing shared credentials', async (t) => {
  const promotion = { ...promoGroup, platform: 'composite' };
  for (const fields of [{}, { name: promoGroup.name }, { rate_multiplier: 0.1 }]) {
    await t.test(JSON.stringify(fields), async (subtest) => {
      const calls = mockSharedKeyApi(subtest, {
        keys: [
          { ...promoKey, group: { id: promotion.id, platform: 'composite', status: 'active', ...fields } },
          { key: 'shared-key', group_id: sharedGroup.id, status: 'active', group: { id: sharedGroup.id, platform: 'composite', status: 'active' } },
        ],
        groups: { items: [promotion, sharedGroup] },
      });
      assert.equal(await api.getOrCreateSharedApiKey({ baseUrl: sharedBaseUrl, models: sharedModels }), 'shared-key');
      assert.deepEqual(calls.map(({ url }) => url), [
        '/api/v1/keys?page=1&page_size=20', '/api/v1/groups/available', `${sharedBaseUrl}/models`,
      ]);
      assert.equal(calls.at(-1).options.headers.Authorization, 'Bearer shared-key');
      assert.ok(calls.every(({ options }) => !options.method || options.method === 'GET'));
    });
  }
});

test('refuses ambiguous lean composite credentials when authoritative pricing cannot identify the group', async (t) => {
  const leanGroup = { id: promoGroup.id, platform: 'composite', status: 'active' };
  for (const groups of [[], [leanGroup], [{ ...leanGroup, rate_multiplier: 0.1 }], [{ ...leanGroup, rate_multiplier: '' }]]) {
    await t.test(JSON.stringify(groups), async (subtest) => {
      const calls = mockSharedKeyApi(subtest, { groups, keys: [{ ...promoKey, group: leanGroup }] });
      await assert.rejects(api.getOrCreateSharedApiKey({ validateModels: false }),
        (error) => error.code === 'SHARED_API_KEY_GROUP_UNAVAILABLE');
      assert.deepEqual(calls.map(({ url }) => url), ['/api/v1/keys?page=1&page_size=20', '/api/v1/groups/available']);
      assert.ok(calls.every(({ options }) => !options.method || options.method === 'GET'));
    });
  }
});

test('preserves authorization failures while resolving lean shared group metadata', async (t) => {
  for (const status of [401, 403]) await t.test(String(status), async (subtest) => {
    const calls = mockSharedKeyApi(subtest, {
      keys: [{ key: 'shared-key', group_id: sharedGroup.id, status: 'active', group: { id: sharedGroup.id, platform: 'composite', status: 'active' } }],
      respond: (url) => url.includes('/groups/available') ? new Response('{}', { status }) : undefined,
    });
    await assert.rejects(api.getOrCreateSharedApiKey({ validateModels: false }), (error) => error.status === status);
    assert.deepEqual(calls.map(({ url }) => url), ['/api/v1/keys?page=1&page_size=20', '/api/v1/groups/available']);
  });
});

test('does not bypass lean shared key limits after authoritative group classification', async (t) => {
  const leanGroup = { id: sharedGroup.id, platform: 'composite', status: 'active' };
  const otherGroup = { ...sharedGroup, id: 10 };
  for (const fields of [{ status: 'disabled' }, { expires_at: '2020-01-01T00:00:00Z' }, { quota: 1, quota_used: 1 }, { group: { ...leanGroup, status: 'disabled' } }, { group: { ...leanGroup, id: 10 } }]) {
    await t.test(JSON.stringify(fields), async (subtest) => {
      const calls = mockSharedKeyApi(subtest, {
        groups: [sharedGroup, otherGroup],
        keys: [
          { key: 'limited-key', group_id: sharedGroup.id, group: leanGroup, status: 'active', ...fields },
          ...(fields.status === 'disabled' ? [] : [{ key: 'other-key', group_id: otherGroup.id, group: otherGroup, status: 'active' }]),
        ],
      });
      await assert.rejects(api.getOrCreateSharedApiKey({ validateModels: false }), (error) => error.code === 'API_KEY_UNAVAILABLE');
      assert.equal(calls.filter(({ url }) => url.includes('/groups/available')).length, 1);
      assert.ok(calls.every(({ options }) => !options.method || options.method === 'GET'));
    });
  }
});

test('discovers an authorized GPT 0.1 group and creates only its dedicated key', async (t) => {
  for (const platform of ['openai', 'composite']) await t.test(platform, async (subtest) => {
    const groups = [{ ...promoGroup, id: 31, rate_multiplier: 0.6 }, { ...promoGroup, platform, rate_multiplier: '0.1' }];
    const calls = mockPromoKeyApi(subtest, { groups: platform === 'composite' ? { items: groups } : groups });
    assert.equal(await promoCall(), 'created-promo-key');
    assert.deepEqual(JSON.parse(calls.find(({ options }) => options.method === 'POST').options.body), {
      name: 'CheapBuddy GPT Promo', group_id: promoGroup.id,
    });
    assert.equal(calls.filter(({ options }) => options.method === 'POST').length, 1);
    assert.equal(calls[0].url, '/api/v1/groups/available');
    assert.equal(calls[0].options.headers.Authorization, 'Bearer account-token');
    assert.equal(calls.at(-1).options.headers.Authorization, 'Bearer created-promo-key');
  });
});

test('reads every key page and prefers an unexpired, unexhausted active promotion key', async (t) => {
  const keys = [
    { ...promoKey, key: 'shared-key', group_id: 9 }, { ...promoKey, status: 'disabled' },
    { ...promoKey, expires_at: '2020-01-01T00:00:00Z' }, { ...promoKey, quota: 1, quota_used: 1 },
    { ...promoKey, quota: 10, quota_used: 2, expires_at: '2099-01-01T00:00:00Z', allowed_models: ['gpt-6-astra'] },
  ];
  const original = structuredClone(keys);
  const calls = mockPromoKeyApi(t, { respond: (url) => {
    if (!url.includes('/keys?')) return undefined;
    const page = Number(new URL(url, 'https://console.example.test').searchParams.get('page'));
    return new Response(JSON.stringify({ data: { items: page === 1 ? keys.slice(0, 4) : keys.slice(4), total: 5 } }));
  } });
  assert.equal(await promoCall({ models: [promoModels[0]] }), 'promo-key');
  assert.deepEqual(keys, original);
  assert.equal(calls.filter(({ url }) => url.includes('/keys?')).length, 2);
  assert.ok(calls.every(({ options }) => !options.method));
});

test('validates supplied keys against the authorized promotion group even when only displaying them', async (t) => {
  for (const [key, fields, expected] of [
    [' promo-key ', {}, 'promo-key'], ['shared-key', { key: 'shared-key', group_id: 9 }, 'GPT_PROMO_API_KEY_GROUP_MISMATCH'],
    ['unknown-key', {}, 'GPT_PROMO_API_KEY_GROUP_MISMATCH'], ['promo-key', { status: 'disabled' }, 'API_KEY_UNAVAILABLE'],
    ['promo-key', { group: { ...promoGroup, id: 9 } }, 'API_KEY_UNAVAILABLE'],
  ]) await t.test(key + expected, async (subtest) => {
    const calls = mockPromoKeyApi(subtest, { keys: [{ ...promoKey, ...fields }] });
    const pending = promoCall({ apiKey: key, validateModels: false, models: [] });
    if (expected === 'promo-key') assert.equal(await pending, expected);
    else await assert.rejects(pending, (error) => error.code === expected);
    assert.ok(calls.every(({ url, options }) => url !== `${sharedBaseUrl}/models` && !options.method));
  });
});

test('fails closed for unavailable, invalid, or ambiguous promotion groups', async (t) => {
  const unavailable = 'GPT_PROMO_API_KEY_GROUP_UNAVAILABLE';
  for (const [groups, code] of [
    [[], unavailable], [{ items: 'invalid' }, unavailable], [[{ ...promoGroup, rate_multiplier: 0.6 }], unavailable],
    [[{ ...promoGroup, platform: 'anthropic' }], unavailable], [[{ ...promoGroup, status: 'disabled' }], unavailable],
    [[{ ...promoGroup, name: 'General 0.1' }], unavailable], [[{ ...promoGroup, id: 0 }], unavailable],
    [[promoGroup, { ...promoGroup, id: 138 }], 'GPT_PROMO_API_KEY_GROUP_AMBIGUOUS'],
  ]) await t.test(JSON.stringify(groups), async (subtest) => {
    const calls = mockPromoKeyApi(subtest, { groups });
    await assert.rejects(promoCall({ validateModels: false }), (error) => error.code === code);
    assert.equal(calls.length, 1);
  });
});

test('supports an explicit authorized promotion group without accepting invalid rate, status, or platform', async (t) => {
  for (const [configured, groups, expected] of [
    ['137', [promoGroup, { ...promoGroup, id: 138 }], 'created-promo-key'],
    ['137', [{ ...promoGroup, name: 'Explicit activity group' }], 'created-promo-key'],
    ['bad', [promoGroup], 'INVALID_GPT_PROMO_API_KEY_GROUP'], ['0', [promoGroup], 'INVALID_GPT_PROMO_API_KEY_GROUP'],
    ['1.1', [promoGroup], 'INVALID_GPT_PROMO_API_KEY_GROUP'], ['138', [promoGroup], 'GPT_PROMO_API_KEY_GROUP_UNAVAILABLE'],
    ...[{ rate_multiplier: 0.6 }, { status: 'disabled' }, { platform: 'anthropic' }]
      .map((fields) => ['137', [{ ...promoGroup, ...fields }], 'GPT_PROMO_API_KEY_GROUP_UNAVAILABLE']),
  ]) await t.test(configured + JSON.stringify(groups), async (subtest) => {
    const configuredApi = await apiWithPromoGroupId(configured);
    const calls = mockPromoKeyApi(subtest, { groups });
    const pending = configuredApi.getOrCreateGptPromoApiKey(promoOptions);
    if (expected === 'created-promo-key') assert.equal(await pending, expected);
    else await assert.rejects(pending, (error) => error.code === expected);
    assert.equal(calls.filter(({ options }) => options.method === 'POST').length, expected === 'created-promo-key' ? 1 : 0);
  });
});

test('rejects every non-promotion model before reading keys or checking model permissions', async (t) => {
  for (const models of [
    [{ id: 'claude-opus-5' }], [{ id: 'gemini-nano-banana-3' }], [{ id: 'gpt-6-sol' }],
    [...promoModels, { id: 'gpt-6.1-sol', providerModelId: 'gpt-6-astra' }], [{ id: '' }], null, 'gpt-6-astra',
  ]) for (const validateModels of [true, false]) await t.test(JSON.stringify({ models, validateModels }), async (subtest) => {
    const calls = mockPromoKeyApi(subtest);
    await assert.rejects(promoCall({ models, validateModels, apiKey: 'promo-key' }), (error) => error.code === 'GPT_PROMO_MODELS_UNAVAILABLE');
    assert.equal(calls.length, 0);
  });
  const calls = mockPromoKeyApi(t, { keys: [promoKey] });
  await assert.rejects(promoCall({ models: [] }), (error) => error.code === 'GPT_PROMO_MODELS_UNAVAILABLE');
  assert.equal(calls.length, 0);
  assert.equal(await api.getOrCreateGptPromoApiKey({ validateModels: false }), 'promo-key');
  assert.ok(calls.every(({ url }) => url !== `${sharedBaseUrl}/models`));
});

test('never widens restrictions, switches keys, or creates replacements after a promotion model denial', async (t) => {
  for (const existing of [true, false]) await t.test(String(existing), async (subtest) => {
    const keys = existing ? [{ ...promoKey, allowed_models: ['gpt-6-astra'] }, { ...promoKey, key: 'alternate-key' }] : [];
    const original = structuredClone(keys);
    const calls = mockPromoKeyApi(subtest, { keys, modelIds: ['gpt-6-astra'] });
    await assert.rejects(promoCall(), (error) => error.code === 'API_KEY_MODELS_UNAVAILABLE'
      && error.metadata.missingModels.includes('gpt-6.2-sol'));
    assert.deepEqual(keys, original);
    assert.equal(calls.filter(({ options }) => options.method === 'POST').length, existing ? 0 : 1);
    assert.equal(calls.at(-1).options.headers.Authorization, existing ? 'Bearer promo-key' : 'Bearer created-promo-key');
    assert.ok(calls.every(({ options }) => !['PATCH', 'PUT', 'DELETE'].includes(options.method)));
  });
});

test('preserves authorization and catalog failures without issuing alternate promotion credentials', async (t) => {
  for (const [path, response, code] of [
    ['/groups/available', () => new Response('{}', { status: 403 }), 403],
    ['/keys?', () => new Response('{}', { status: 401 }), 401],
    ['/models', () => new Response('{}', { status: 403 }), 403],
    ['/models', () => new Response('null'), 'INVALID_MODEL_CATALOG'],
    ['/models', () => { throw new TypeError('network unavailable'); }, 'network unavailable'],
  ]) await t.test(path + code, async (subtest) => {
    const calls = mockPromoKeyApi(subtest, { keys: [promoKey], respond: (url) => url.includes(path) ? response() : undefined });
    await assert.rejects(promoCall(), (error) => error.code === code || error.status === code || error.message === code);
    assert.ok(calls.every(({ options }) => !options.method));
  });
});

test('does not bypass exhausted, expired, disabled, or inconsistent promotion key limits', async (t) => {
  for (const fields of [{ quota: 1, quota_used: 1 }, { expires_at: '2020-01-01T00:00:00Z' },
    { status: 'disabled' }, { group: { ...promoGroup, status: 'disabled' } },
    { group: { ...promoGroup, platform: 'anthropic' } }, { group: { ...promoGroup, rate_multiplier: 0.6 } },
    { group: { ...promoGroup, id: promoGroup.id + 1 } },
  ]) await t.test(JSON.stringify(fields), async (subtest) => {
    const calls = mockPromoKeyApi(subtest, { keys: [{ ...promoKey, ...fields }] });
    await assert.rejects(promoCall(), (error) => error.code === 'API_KEY_UNAVAILABLE');
    assert.equal(calls.length, 2);
  });
});

test('shares promotion creation while independently validating each concurrent model selection', async (t) => {
  const calls = mockPromoKeyApi(t, { modelIds: ['gpt-6-astra'] });
  const results = await Promise.allSettled([
    promoCall({ models: [promoModels[0]] }), promoCall(), promoCall({ models: [], validateModels: false }),
  ]);
  assert.equal(results[0].value, 'created-promo-key');
  assert.equal(results[1].reason.code, 'API_KEY_MODELS_UNAVAILABLE');
  assert.equal(results[2].value, 'created-promo-key');
  for (const path of ['/groups/available', '/keys?', '/api/v1/keys']) {
    assert.equal(calls.filter(({ url }) => path === '/api/v1/keys' ? url === path : url.includes(path)).length, 1);
  }
  assert.equal(calls.filter(({ url }) => url === `${sharedBaseUrl}/models`).length, 2);
});

test('clears failed and successful promotion discovery so later calls recheck authorization', async (t) => {
  let forbidden = true;
  const calls = mockPromoKeyApi(t, { keys: [promoKey], respond: (url) => url.includes('/groups/available') && forbidden
    ? new Response('{}', { status: 403 }) : undefined });
  const failures = await Promise.allSettled([promoCall(), promoCall()]);
  assert.ok(failures.every(({ reason }) => reason.status === 403));
  forbidden = false;
  assert.equal(await promoCall(), 'promo-key');
  assert.equal(await promoCall(), 'promo-key');
  assert.equal(calls.filter(({ url }) => url.includes('/groups/available')).length, 3);
});

test('isolates concurrent shared 0.6 and GPT 0.1 credentials for both existing and new keys', async (t) => {
  for (const existing of [true, false]) await t.test(String(existing), async (subtest) => {
    const promotion = { ...promoGroup, platform: 'composite' };
    const shared = { ...sharedGroup, name: 'Shared', rate_multiplier: 0.6 };
    const keys = existing ? [{ ...promoKey, group: promotion }, { key: 'shared-key', group_id: shared.id, status: 'active', group: shared }] : [];
    const calls = mockPromoKeyApi(subtest, { keys, groups: [promotion, shared], modelIds: [...promoModels, ...sharedModels].map(({ id }) => id) });
    const result = await Promise.all([promoCall(), api.getOrCreateSharedApiKey({ baseUrl: sharedBaseUrl, models: sharedModels })]);
    assert.deepEqual(result, existing ? ['promo-key', 'shared-key'] : ['created-promo-key', 'created-composite-key']);
    assert.equal(calls.filter(({ options }) => options.method === 'POST').length, existing ? 0 : 2);
  });
});

test('isolates promotion discovery by account and captures the account token through creation', async (t) => {
  const calls = mockPromoKeyApi(t, { respond: (url, options) => options.method === 'POST'
    ? new Response(JSON.stringify({ data: { key: options.headers.Authorization, group_id: promoGroup.id } })) : undefined });
  let token = 'account-a';
  globalThis.window.localStorage.getItem = () => token;
  const first = promoCall({ validateModels: false });
  token = 'account-b';
  const second = promoCall({ validateModels: false });
  assert.deepEqual(await Promise.all([first, second]), ['Bearer account-a', 'Bearer account-b']);
  for (const account of ['account-a', 'account-b']) {
    assert.equal(calls.filter(({ options }) => options.headers.Authorization === `Bearer ${account}`).length, 3);
  }
});

test('accepts partial key group metadata and rejects credentials created for the wrong group', async (t) => {
  await t.test('partial metadata', async (subtest) => {
    mockPromoKeyApi(subtest, { keys: [{ ...promoKey, group: { id: promoGroup.id, status: 'active' } }] });
    assert.equal(await promoCall(), 'promo-key');
  });
  await t.test('wrong creation group', async (subtest) => {
    const calls = mockPromoKeyApi(subtest, { respond: (url, options) => options.method === 'POST'
      ? new Response(JSON.stringify({ data: { key: 'wrong-key', group_id: 9, status: 'active' } })) : undefined });
    await assert.rejects(promoCall(), (error) => error.code === 'API_KEY_UNAVAILABLE');
    assert.equal(calls.filter(({ options }) => options.method === 'POST').length, 1);
    assert.ok(calls.every(({ url }) => url !== `${sharedBaseUrl}/models`));
  });
});
