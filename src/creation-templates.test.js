import test from 'node:test';
import assert from 'node:assert/strict';
import { applyTemplate, builtInTemplates, readTemplates, saveTemplates, templateParameters } from '../create/templates.js';

const models = ['MiniMax-H3', 'gpt-image-2.6'];
const draft = { kind: 'video', mode: 'frames', prompt: 'Private prompt', seconds: 8, ratio: '16:9',
  uploads: { first_frame: [{ id: 'private-upload' }] }, apiKey: 'private-key', image: 'private-output' };

function storage() {
  const values = new Map();
  return { values, getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
}

test('templates whitelist only reusable inputs, and applying one clears all attachments', () => {
  const parameters = templateParameters(draft);
  assert.deepEqual(parameters, { kind: 'video', mode: 'frames', prompt: 'Private prompt', seconds: 8, ratio: '16:9' });
  const applied = applyTemplate({ parameters }, models);
  assert.equal(applied.prompt, draft.prompt);
  assert.equal(applied.seconds, 8);
  assert(Object.values(applied.uploads).every(items => items.length === 0));
  assert.equal(applied.imagePrompt, '');
  assert.deepEqual(templateParameters({ ...draft, kind: 'image', imagePrompt: 'A lamp', imageModel: models[1] }),
    { kind: 'image', imagePrompt: 'A lamp', imageModel: models[1] });
});

test('only explicitly saved account templates survive, without uploads, output or credentials', () => {
  const store = storage();
  assert.deepEqual(readTemplates(store, 1), []);
  const template = { id: 'template-1', name: 'My template', parameters: draft, task: 'private-result' };
  saveTemplates(store, 1, [template]);
  const json = [...store.values.values()][0];
  for (const excluded of ['private-upload', 'private-key', 'private-output', 'private-result']) assert(!json.includes(excluded));
  assert.equal(readTemplates(store, 1)[0].parameters.prompt, draft.prompt);
  assert.deepEqual(readTemplates(store, 2), []);
  saveTemplates(store, 1, []);
  assert.deepEqual(readTemplates(store, 1), []);
});

test('invalid or excessive template data is bounded; storage failures remain visible to the caller', () => {
  const store = storage();
  store.setItem('cb-studio-templates-v1:1', '{bad');
  assert.deepEqual(readTemplates(store, 1), []);
  saveTemplates(store, 1, Array.from({ length: 40 }, (_, i) => ({ id: 't' + i, name: 'A'.repeat(90), parameters: draft })));
  const saved = readTemplates(store, 1);
  assert.equal(saved.length, 30);
  assert.equal(saved[0].name.length, 60);
  assert.throws(() => saveTemplates({ setItem() { throw Error('Quota'); } }, 1, []), /Quota/);
  for (const template of builtInTemplates('zh')) {
    assert(template.name && template.thumbnail);
    assert(applyTemplate(template, models).kind);
  }
});

test('the maximum set of Unicode image templates can be read after saving', () => {
  const store = storage();
  const templates = Array.from({ length: 30 }, (_, index) => ({ id: 'image-' + index, name: 'Image ' + index,
    parameters: { kind: 'image', imagePrompt: '🌄'.repeat(10000), imageModel: 'gpt-image-2.6' } }));
  saveTemplates(store, 1, templates);
  const saved = readTemplates(store, 1);
  assert.equal(saved.length, 30);
  assert.equal(Array.from(saved[29].parameters.imagePrompt).length, 10000);
});
