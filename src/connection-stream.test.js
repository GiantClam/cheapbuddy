import test from 'node:test';
import assert from 'node:assert/strict';
import * as helpers from './platform-config.js';
import { modelCatalog } from './models.js';

const grok = modelCatalog.find(m => m.id === 'grok-4.7');
const other = modelCatalog.find(m => m.id === 'glm-5.3');
const baseUrl = 'https://api.cheapbuddy.cc/v1';
const probe = (model, platform = 'workbuddy') =>
  helpers.buildConnectionTestRequest(platform, { baseUrl, model });

test('Grok low effort is explicit, applies to WorkBuddy config and probe only, and leaves the catalog alone', () => {
  const selection = [grok, other];
  for (const [platform, enabled] of [['workbuddy', false], ['codex', true], ['opencode', true]]) {
    assert.deepEqual(helpers.configureGrokEffort(selection, platform, enabled), selection);
  }
  const configured = helpers.configureGrokEffort(selection, 'workbuddy', true);
  const { content } = helpers.createPlatformArtifact('workbuddy', { baseUrl, models: configured, apiKey: 'fixture' });
  const [first, second] = JSON.parse(content).models;
  assert.equal(first.reasoning.defaultEffort, 'low');
  assert.equal(first.reasoning.effort, 'low');
  assert.deepEqual(first.reasoning.supportedEfforts, grok.reasoning.supportedEfforts);
  assert.equal(first.reasoning.canDisableThinking, false);
  assert.equal(first.thinkingLevelMap.off, null);
  const otherArtifact = helpers.createPlatformArtifact('workbuddy', { baseUrl, models: [other], apiKey: 'fixture' });
  assert.deepEqual(second, JSON.parse(otherArtifact.content).models[0]);
  assert.equal(probe(configured[0]).body.reasoning_effort, 'low');
  assert.equal(probe(grok).body.reasoning_effort, undefined);
  assert.equal(probe(configured[0], 'opencode').body.reasoning_effort, undefined);
  assert.equal(probe(other).body.reasoning_effort, undefined);
  assert.equal(grok.reasoning.defaultEffort, 'medium');
});

function stream(...chunks) {
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(typeof chunk === 'string' ? new TextEncoder().encode(chunk) : chunk);
      controller.close();
    },
  });
}
const event = data => 'data: ' + JSON.stringify(data) + '\r\n\r\n';
const chat = delta => event({ choices: [{ delta }] });
const done = 'data: [DONE]\n\n';

test('times only nonblank visible text, including UTF-8 split in the middle of a character', async () => {
  const text = new TextEncoder().encode(chat({ content: '好' }));
  const split = text.indexOf(0xe5) + 1;
  const calls = [];
  let send, close;
  const body = new ReadableStream({ start(c) {
    send = s => c.enqueue(typeof s === 'string' ? new TextEncoder().encode(s) : s);
    close = () => c.close();
  } });
  const finished = helpers.readConnectionStream(body, probe(grok), () => calls.push('visible'));
  send(': ping\n\n' + chat({ role: 'assistant' }) + chat({ reasoning_content: 'hidden' }) + chat({ content: ' ' }));
  send(text.slice(0, split));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, []);
  send(text.slice(split));
  send(chat({ content: '!' }));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, ['visible']);
  send(done);
  await new Promise(resolve => setImmediate(resolve));
  close();
  assert.equal(await finished, true);
  assert.equal(body.locked, false);
});

test('drains a successful stream until EOF for connection reuse and detects errors after a terminal marker', async () => {
  const trailing = event({ type: 'error' });
  assert.equal(await helpers.readConnectionStream(stream(chat({ content: 'OK' }), done, trailing), probe(grok)), false);
  assert.equal(await helpers.readConnectionStream(stream(chat({ content: 'OK' }), 'data: [DONE]'), probe(grok)), true);
});

test('cancels the underlying stream on a late failure even after the completion marker', async () => {
  let cancelled = false;
  const body = new ReadableStream({
    start(c) { c.enqueue(new TextEncoder().encode(chat({ content: 'OK' }) + done + event({ type: 'error' }))); },
    cancel() { cancelled = true; },
  });
  assert.equal(await helpers.readConnectionStream(body, probe(grok)), false);
  assert.equal(cancelled, true);
  assert.equal(body.locked, false);
});

test('the 1 MiB event limit applies to UTF-8 bytes regardless of frame and network boundaries', async () => {
  const limit = 1024 * 1024;
  const exact = chat({ content: 'x'.repeat(limit - chat({ content: '' }).length + 4) });
  assert.equal(await helpers.readConnectionStream(stream(exact.slice(0, -1), exact.slice(-1), done), probe(grok)), true);
  for (const content of ['x'.repeat(limit), '好'.repeat(Math.ceil(limit / 3))]) {
    const oversized = chat({ content });
    for (const chunks of [[oversized + done], [oversized.slice(0, -4), '\r\n\r\n' + done], [oversized.trimEnd()]]) {
      let visible = false;
      assert.equal(await helpers.readConnectionStream(stream(...chunks), probe(grok), () => { visible = true; }), false);
      assert.equal(visible, false);
    }
  }
});

test('recognizes Responses and Messages text with protocol-specific completion', async () => {
  const claude = modelCatalog.find(m => m.id === 'claude-opus-5-6');
  for (const [request, start, text, end] of [
    [probe(grok, 'codex'), { type: 'response.created' }, { type: 'response.output_text.delta', delta: 'OK' }, { type: 'response.completed' }],
    [probe(claude, 'claude'), { type: 'message_start' }, { type: 'content_block_delta', delta: { type: 'text_delta', text: 'OK' } }, { type: 'message_stop' }],
  ]) {
    assert.equal(await helpers.readConnectionStream(stream(event(start), event(text), event(end)), request), true);
    assert.equal(await helpers.readConnectionStream(stream(event(start), event(end)), request), false);
    assert.equal(await helpers.readConnectionStream(stream(chat({ content: 'OK' }), done), request), false);
  }
});

test('rejects empty streams, malformed events, truncated text and errors after text', async () => {
  for (const data of [done, ': hi\n\n', chat({ content: 'partial' }), chat({ reasoning_content: 'hidden' }) + done,
    'data: invalid\n\n' + chat({ content: 'OK' }) + done,
    chat({ content: 'a' }) + event({ error: { message: 'failed' } }) + done,
    chat({ content: 'a' }) + event({ type: 'response.failed' }) + done,
    chat({ content: 'a' }) + event({ type: 'response.incomplete' }) + done]) {
    assert.equal(await helpers.readConnectionStream(stream(data), probe(grok)), false);
  }
  assert.equal(await helpers.readConnectionStream(null, probe(grok)), false);
});
