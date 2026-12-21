import test from 'node:test';
import assert from 'node:assert/strict';
import * as keyGroups from './key-groups.js';
import {
  CLAUDE_API_KEY_GROUP_ID,
  OPENAI_API_KEY_GROUP_ID,
  getModelApiKeyGroupId,
  resolveApiKeyGroupId,
} from './key-groups.js';

test('uses the production OpenAI and Claude group defaults', () => {
  assert.equal(OPENAI_API_KEY_GROUP_ID, 2);
  assert.equal(CLAUDE_API_KEY_GROUP_ID, 3);
});

test('resolves Claude models independently of a catalog-embedded group id', () => {
  assert.equal(getModelApiKeyGroupId({ id: 'claude-sonnet-5-5' }), CLAUDE_API_KEY_GROUP_ID);
  assert.equal(getModelApiKeyGroupId({ channelId: 'claude', id: 'custom-claude-alias' }), CLAUDE_API_KEY_GROUP_ID);
  assert.equal(getModelApiKeyGroupId({ id: 'gpt-6.1-sol' }), OPENAI_API_KEY_GROUP_ID);
  assert.equal(getModelApiKeyGroupId({ id: 'custom-model', apiKeyGroupId: 17 }), 17);
});

test('rejects a configuration that needs more than one API key group', () => {
  assert.throws(
    () => resolveApiKeyGroupId([{ id: 'claude-sonnet-5-5' }, { id: 'gpt-6.1-sol' }]),
    (error) => error.code === 'API_KEY_GROUP_MISMATCH',
  );
  assert.equal(resolveApiKeyGroupId([]), null);
  assert.equal(resolveApiKeyGroupId([{ id: 'claude-opus-5' }]), CLAUDE_API_KEY_GROUP_ID);
});

test('publishes the immutable GPT promotion model IDs', () => {
  assert.deepEqual(keyGroups.GPT_PROMO_MODEL_IDS, ['gpt-6-astra', 'gpt-6.2-astra', 'gpt-6.2-sol', 'gpt-6.3-astra']);
  assert.ok(Object.isFrozen(keyGroups.GPT_PROMO_MODEL_IDS));
});

test('keeps shared catalog identity and filters promotion models without reordering or mutation', () => {
  const models = Object.freeze([
    { id: 'gemini-nano-banana-3' }, { id: 'gpt-6.2-sol' }, { id: 'claude-opus-5' },
    { id: 'gpt-6-astra' }, { id: 'gpt-6-sol' }, { id: 'gpt-6.2-astra' },
    { id: 'gpt-6.3-astra' },
  ].map(Object.freeze));
  assert.equal(keyGroups.getModelsForAccessMode(models), models);
  assert.equal(keyGroups.getModelsForAccessMode(models, 'shared'), models);
  assert.deepEqual(keyGroups.getModelsForAccessMode(models, 'gpt-promo'), [models[1], models[3], models[5], models[6]]);
  assert.deepEqual(keyGroups.getModelsForAccessMode([], 'gpt-promo'), []);
});

test('rejects unknown model access modes explicitly', () => {
  for (const mode of ['promo', 'claude', '', null]) {
    assert.throws(() => keyGroups.getModelsForAccessMode([], mode), (error) => error.code === 'INVALID_ACCESS_MODE');
  }
});
