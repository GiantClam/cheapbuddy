import test from 'node:test';
import assert from 'node:assert/strict';
import { chatListing, chatLogin, chatPath, chatProject, chatRecoveryPath, studioPath } from './chat-entry.js';

test('chat sign-in and registration always return to the local language-specific entry', () => {
  for (const lang of ['zh', 'en']) {
    for (const mode of ['login', 'register']) {
      const entry = chatLogin('#chat-login?lang=' + lang + '&mode=' + mode + '&project=cb-123_42');
      assert.deepEqual(entry, { chat: true, lang, mode, href: '/chat/?lang=' + lang + '&project=cb-123_42' });
    }
  }
  assert.equal(chatPath('unrecognized'), '/chat/?lang=zh');
});

test('chat entry rejects repeated, unrecognized and unsafe selectors', () => {
  const valid = '#chat-login?lang=en&mode=login';
  for (const input of [
    '', '#topup-login?view=orders&lang=en', '#chat-login?mode=admin&lang=en',
    valid + '&returnTo=//invalid', valid + '&next=https%3A%2F%2Fexample.org',
    valid + '&mode=register', valid + '&token=forbidden', valid + '&lang=zh',
    valid + '&project=1&project=2', valid + '&project=..', valid + '&project=%2F%2Fx',
    valid + '&project=project%23fragment',
  ]) assert.equal(chatLogin(input), null, input);
});

test('Studio deep links require an exact server-confirmed project', () => {
  const params = new URLSearchParams('project=abc-456&message=drop&returnTo=drop');
  const project = chatProject(params);
  assert.equal(studioPath('zh', project, { projectId: 'abc-456' }), '/chat/studio/?lang=zh#/p/abc-456/chat');
  for (const session of [{}, { projectId: '456' }, null]) {
    assert.equal(studioPath('en', project, session), '/chat/studio/?lang=en#/home');
  }
  assert.equal(chatProject(new URLSearchParams('project=x&project=x')), '');
  assert.equal(chatProject(new URLSearchParams('project=../a')), '');
});

test('host middleware only handles Studio and bridge requests', async () => {
  const { handleChat } = await import('../chat/middleware.mjs');
  for (const url of ['/chat/', '/chat', '/chat/studios', '/chat/api-docs', '/api/v1/user/profile', '/']) {
    assert.equal(await handleChat({ url }, {}), false);
  }
});

test('skill links preserve only the public catalog or listing through login and language changes', () => {
  const id = 'mkt.0123456789abcdef01234567';
  for (const key of ['skills', id]) {
    const suffix = key === 'skills' ? '' : '&listingId=' + id;
    assert.equal(chatListing(new URLSearchParams('listingId=' + key + '&token=ignored')), key);
    assert.equal(chatPath('en', '', key), '/chat/?lang=en&listingId=' + key);
    for (const mode of ['login', 'register']) {
      const entry = chatLogin('#chat-login?lang=zh&mode=' + mode + '&listingId=' + key);
      assert.equal(entry.href, '/chat/?lang=zh&listingId=' + key);
    }
    assert.equal(studioPath('en', '', {}, key), '/chat/studio/?lang=en#/home?fariSection=skills' + suffix);
    assert.equal(studioPath('zh', 'demo', { projectId: 'demo' }, key), '/chat/studio/?lang=zh#/p/demo/chat');
    assert.equal(studioPath('zh', 'demo', {}, key), '/chat/studio/?lang=zh#/home');
    assert.equal(chatLogin('#chat-login?lang=zh&mode=login&listingId=' + key + '&project=demo').href,
      '/chat/?lang=zh&project=demo');
  }
});

test('same-tab recovery only carries a validated project to the local app', () => {
  const projectId = '11111111-2222-4333-8444-555555555555';
  const data = { type: 'cheapbuddy:recover', projectId, draft: 'private', target: '//other.invalid' };
  assert.equal(chatRecoveryPath('zh', data), '/chat/?lang=zh&project=' + projectId);
  assert.equal(chatRecoveryPath('en', { ...data, projectId: '' }), '/chat/?lang=en');
  for (const invalid of ['//example.invalid', 'bad', projectId + '?target=', null, 123, [projectId], undefined]) {
    assert.equal(chatRecoveryPath('zh', { ...data, projectId: invalid }), null);
  }
  assert.equal(chatRecoveryPath('zh', { ...data, type: 'recover' }), null);
});

test('skill links discard duplicate, private and unsafe selectors', () => {
  const prefix = '#chat-login?lang=en&mode=login&listingId=';
  for (const value of ['', 'skills&listingId=skills', 'skills%23other', 'personal.abc', 'mkt.0123', 'mkt.' + 'A'.repeat(24),
    'mkt.' + 'a'.repeat(25), 'mkt.' + 'b'.repeat(24) + '%26user%3D1', '%2F%2Fexample.org']) {
    assert.equal(chatLogin(prefix + value), null);
    assert.equal(chatListing(new URLSearchParams('listingId=' + value)), '');
    assert.equal(studioPath('en', '', {}, value), '/chat/studio/?lang=en#/home');
  }
});
