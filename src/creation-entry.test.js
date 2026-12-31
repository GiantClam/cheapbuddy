import test from 'node:test';
import assert from 'node:assert/strict';
import { creationLogin } from './creation-entry.js';

test('studio login accepts only the two fixed language destinations', () => {
  for (const lang of ['zh', 'en']) {
    assert.deepEqual(creationLogin('#create-login?lang=' + lang), { lang, href: '/create/?lang=' + lang });
  }
  for (const input of ['#account', '#topup-login?view=orders', '#create-login?lang=zh&next=//example.test',
    '#create-login?lang=en&lang=zh', '#create-login?lang=en%2F..', '#create-login?tokvi_user=1']) {
    assert.equal(creationLogin(input), null);
  }
});

import { activeInputs, clearLegacyDrafts, fileMime, imageBlob, restoreDraft } from '../create/studio.js';

test('draft restoration selects supported parameters and keeps inactive uploads out of each submission', () => {
  const models = ['MiniMax-H3', 'gpt-image-2.6'];
  const item = { id: 'file', name: 'frame.png', expiresAt: '2100-01-01' };
  const draft = restoreDraft({ seconds: 22, ratio: 'adaptive', uploads: {
    first_frame: [item, item], reference_video: [item], reference_image: [{ ...item, expiresAt: '2000-01-01' }],
  } }, models);
  assert.equal(draft.seconds, 6);
  assert.equal(activeInputs(draft).ratio, '16:9');
  assert.deepEqual(activeInputs(draft).uploads, {});
  assert.deepEqual(activeInputs({ ...draft, mode: 'frames' }).uploads, { first_frame: ['file'], last_frame: [] });
  assert.deepEqual(activeInputs({ ...draft, mode: 'reference' }).uploads,
    { reference_image: ['file'], reference_video: ['file'], reference_audio: [] });
  assert.deepEqual(activeInputs({ ...draft, kind: 'image' }), { kind: 'image', prompt: '', model: 'gpt-image-2.6' });
});

test('expired roles keep their original numbering and missing browser MIME gets a fallback', () => {
  const item = { name: '1.wav', id: 'expired', expiresAt: '2000-01-01' };
  const draft = restoreDraft({ mode: 'reference', uploads: {
    reference_audio: [item, { ...item, name: '2.wav', id: 'recent', expiresAt: '2100-01-01' }],
  } }, ['MiniMax-H3']);
  assert.deepEqual(activeInputs(draft).uploads.reference_audio, ['expired', 'recent']);
  assert.equal(fileMime({ name: 'clip.WAV', type: '' }), 'audio/wav');
  assert.equal(fileMime({ name: 'clip.wav', type: 'text/plain' }), 'text/plain');
});

test('legacy draft cleanup leaves login and explicitly saved templates intact', () => {
  const values = new Map([['cb-creation-1', 'private'], ['cb-creation-1-pending', 'private'],
    ['cb-studio-templates-v1:1', 'template'], ['cheapbuddy_auth_token', 'login']]);
  clearLegacyDrafts({ length: values.size, key: index => [...values.keys()][index], removeItem: key => values.delete(key) });
  assert.deepEqual([...values.keys()], ['cb-studio-templates-v1:1', 'cheapbuddy_auth_token']);
});

test('inline image results become browser blobs without a server content cache', async () => {
  const blob = imageBlob({ type: 'image/png', data: btoa('image-bytes') });
  assert.equal(blob.type, 'image/png');
  assert.equal(await blob.text(), 'image-bytes');
  assert.throws(() => imageBlob({ type: 'text/html', data: btoa('<script>') }));
});
