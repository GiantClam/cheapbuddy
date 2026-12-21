import test from 'node:test';
import assert from 'node:assert/strict';
import { localizedAnnouncementContent, localizedAnnouncementTitle, shouldShowLaunchNotice } from './announcements.js';

test('selects announcement text for the site language', () => {
  const announcement = {
    title: 'Legacy Chinese title',
    content: 'Legacy Chinese content',
    title_zh: '中文标题',
    title_en: 'English title',
    content_zh: '中文正文',
    content_en: 'English body',
  };

  assert.equal(localizedAnnouncementTitle(announcement, 'zh'), '中文标题');
  assert.equal(localizedAnnouncementContent(announcement, 'en'), 'English body');
});

test('falls back to existing announcement fields', () => {
  assert.equal(localizedAnnouncementTitle({ title: 'Existing title' }, 'en'), 'Existing title');
  assert.equal(localizedAnnouncementContent({ content_zh: '中文正文' }, 'en'), '中文正文');
});

test('launch popup respects dismissal, the launch window, and direct links', () => {
  const launch = { id: 'helium', active: true };
  const home = { hash: '', search: '' };
  assert.equal(shouldShowLaunchNotice(launch, home, null), true);
  assert.equal(shouldShowLaunchNotice(launch, home, 'older-offer'), true);
  assert.equal(shouldShowLaunchNotice(launch, home, 'helium'), false);
  assert.equal(shouldShowLaunchNotice({ ...launch, active: false }, home, null), false);
  assert.equal(shouldShowLaunchNotice(launch, { hash: '#account' }, null), false);
  assert.equal(shouldShowLaunchNotice(launch, { search: '?payment=success' }, null), false);
});
