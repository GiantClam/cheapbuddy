import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ApiRequestError } from './api.js';
import { localizedAnnouncementTitle, localizedAnnouncementContent } from './announcements.js';
import { messages } from './i18n.js';
import { modelCatalog } from './models.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const internalName = /sub2api|pptoken/i;

test('public documents and localized model information omit internal service names and links', () => {
  const files = ['index.html', 'api-docs/index.html'];
  for (const dir of ['content/blog', 'public']) {
    for (const file of readdirSync(join(root, dir), { recursive: true })) {
      if (/\.(html|md|txt|xml|svg)$/i.test(file)) files.push(join(dir, file));
    }
  }
  const matches = files.filter((file) => internalName.test(readFileSync(join(root, file), 'utf8')));
  for (const [language, copy] of Object.entries(messages)) {
    for (const [key, value] of Object.entries(copy)) {
      if (internalName.test(value)) matches.push(language + '.' + key);
    }
  }
  for (const { id, pricingScope, ...model } of modelCatalog) {
    if (internalName.test(JSON.stringify([id, model]))) matches.push(id);
  }
  assert.deepEqual(matches, []);
});

test('legacy notices and service errors keep useful details without internal names', () => {
  const title = localizedAnnouncementTitle({ title_zh: 'SuB2Api 常规组 5 折' }, 'zh');
  assert.doesNotMatch(title, internalName);
  assert.match(title, /常规组 5 折/);
  for (const field of ['content_en', 'content', 'content_md', 'body']) {
    const content = localizedAnnouncementContent({ [field]: 'PPToken updates https://api.pptoken.cc/' }, 'en');
    assert.match(content, /updates/);
    assert.doesNotMatch(content, internalName);
    assert.doesNotMatch(content, /https:/);
  }
  assert.equal(localizedAnnouncementContent({ body: 'PPToken updates https://cheapbuddy.cc/' }, 'en'),
    'CheapBuddy updates https://cheapbuddy.cc/');
  const error = new ApiRequestError('Sub2API: PPToken timeout', { status: 504 });
  assert.doesNotMatch(error.message, internalName);
  assert.match(error.message, /timeout/);
  assert.equal(error.status, 504);
});
