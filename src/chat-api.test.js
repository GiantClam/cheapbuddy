import test from 'node:test';
import assert from 'node:assert/strict';
import { buildChatRequest, chatModelsUrl, chatProtocol, listChatAccess } from './chat-api.js';

test('CheapBuddy chat selects the native Anthropic protocol for Claude models', () => {
  assert.equal(chatProtocol('claude-sonnet-5-5'), 'anthropic');
  assert.equal(chatProtocol('gpt-6-sol'), 'openai');
  const request = buildChatRequest({
    secret: 'key', model: 'claude-sonnet-5-5',
    messages: [{ role: 'system', content: 'Be concise.' }, { role: 'user', content: 'Hello' }],
  });
  assert.equal(request.url, '/v1/messages');
  assert.equal(request.headers['x-api-key'], 'key');
  assert.equal(request.headers['anthropic-version'], '2023-06-01');
  assert.equal(request.body.system, 'Be concise.');
  assert.deepEqual(request.body.messages, [{ role: 'user', content: 'Hello' }]);
});

test('CheapBuddy chat keeps OpenAI-compatible requests on chat completions', () => {
  const request = buildChatRequest({
    secret: 'key', model: 'gpt-6-sol', messages: [{ role: 'user', content: 'Hello' }],
  });
  assert.equal(request.url, '/v1/chat/completions');
  assert.equal(request.headers.Authorization, 'Bearer key');
  assert.equal(request.body.messages[0].content, 'Hello');
  assert.equal(chatModelsUrl('https://api.cheapbuddy.cc/v1'), 'https://api.cheapbuddy.cc/v1/models');
});

test('chat access reads every API key page before exposing active group keys', async (t) => {
  const originalWindow = globalThis.window;
  globalThis.window = { localStorage: { getItem: () => 'account-token' } };
  t.after(() => { if (originalWindow === undefined) delete globalThis.window; else globalThis.window = originalWindow; });
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    calls.push(String(url));
    if (String(url).endsWith('/groups/available')) {
      return Response.json({ data: [{ id: 7, name: 'Claude', status: 'active', subscription_type: 'standard' }] });
    }
    if (String(url).includes('page=1')) {
      return Response.json({ data: { items: [{ id: 1, key: 'first', status: 'active', group_id: 7 }], total: 2, page_size: 20 } });
    }
    return Response.json({ data: { items: [{ id: 2, key: 'second', status: 'active', group_id: 7 }], total: 2, page_size: 20 } });
  });
  const access = await listChatAccess('account-token');
  assert.deepEqual(access[0].keys.map(({ id, secret }) => ({ id, secret })), [
    { id: 1, secret: 'first' }, { id: 2, secret: 'second' },
  ]);
  assert.ok(calls.some(url => url.includes('/keys?page=1&page_size=20')));
  assert.ok(calls.some(url => url.includes('/keys?page=2&page_size=20')));
});
