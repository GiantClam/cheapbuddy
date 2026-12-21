import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { runCampaign } from '../scripts/send-resend-campaign.mjs';

const env = {
  SUB2API_ADMIN_API_BASE_URL: 'https://admin.test/api/v1/',
  SUB2API_ADMIN_TOKEN: 'mock-admin',
  EMAIL_DOMAIN_BLACKLIST: 'spam.test',
  EMAIL_ADDRESS_BLACKLIST: 'blocked@example.com',
};
const sendEnv = { ...env, RESEND_API_KEY: 'mock-resend' };
const active = { email: 'active@example.com', status: 'active' };

test('rejects ambiguous --send false before using any configuration', () => {
  const script = fileURLToPath(new URL('../scripts/send-resend-campaign.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [script, '--send', 'false'], { env: {}, encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /--send/);
  assert.equal(result.stdout, '');
});

test('preview reads all capped pages and applies later opt-outs before counting recipients', async () => {
  const pages = [
    [active, { email: 'O.ther+work@GoogleMail.com' }],
    [{ email: 'BLOCKED+tag@example.com' }, { email: 'person@mail.spam.test' }],
    [{ email: 'OTHER@gmail.com', email_opt_out: true }, { email: 'disabled@example.com', enabled: false }],
    [{ email: 'active+news@example.com' }],
  ];
  let page = 0;
  const fetchImpl = async (url, options) => {
    page += 1;
    assert.equal(url, `https://admin.test/api/v1/admin/users?page=${page}&page_size=1000`);
    assert.equal(options.headers.Authorization, 'Bearer mock-admin');
    return Response.json({ code: 0, data: { items: pages[page - 1], page, page_size: 2, total: 7 } });
  };
  const result = await runCampaign({ env, fetchImpl });
  assert.equal(page, 4);
  assert.equal(result.mode, 'preview');
  assert.equal(result.users, 7);
  assert.equal(result.recipients, 1);
  assert.deepEqual(result.skipped, {
    blacklistedEmail: 1, blacklistedDomain: 1, bannedAccount: 1,
    unsubscribed: 2, duplicateEmail: 1, invalidEmail: 0,
  });
  assert.doesNotMatch(JSON.stringify(result), /@|mock-admin/);
});

test('explicit send reads through the last page without a total and posts only eligible users', async () => {
  const original = 'A.ctive+Notify@GoogleMail.com';
  const pages = [[{ email: original }], [{ email: 'active@gmail.com' }, { email: 'skip@gmail.com' }], []];
  const requests = [];
  const fetchImpl = async (url, options) => {
    if (url.startsWith('https://admin.test/')) return Response.json({ users: pages.shift() });
    assert.equal(pages.length, 0);
    assert.equal(url, 'https://api.resend.com/emails/batch');
    assert.ok(options.headers['Idempotency-Key']);
    assert.equal(options.headers.Authorization, 'Bearer mock-resend');
    requests.push(...JSON.parse(options.body));
    return Response.json({ data: [{ id: 'accepted' }] });
  };
  const result = await runCampaign({
    env: { ...sendEnv, EMAIL_BLACKLIST: 'S.KIP+tag@googlemail.com' }, send: true, fetchImpl,
  });
  assert.equal(result.sent, 1);
  assert.equal(result.batches, 1);
  assert.deepEqual(requests.map(({ to }) => to), [[original]]);
  assert.match(requests[0].text, /gemini-helium/);
  assert.match(requests[0].subject, /Sub2API 常规组文本模型.*5 折/);
  assert.match(requests[0].html, /GPT 特价组、图片和视频.*计费.*不变/);
  assert.doesNotMatch(JSON.stringify(result), /@|mock-resend/);
});

test('incomplete or invalid admin responses prevent every send', async () => {
  for (const badPage of [
    new Response('bad response'),
    Response.json({ message: 'private' }, { status: 403 }),
    Response.json({ code: 42, data: { items: [active] } }),
    Response.json({ success: false, items: [active] }),
    Response.json({ data: { items: null } }),
    Response.json({ items: [], total: 2 }),
    Response.json({ items: [active], total: 2, page: 1 }),
    Response.json({ items: [active], total: 'invalid' }),
    Response.json({ items: [active], total: 3 }),
  ]) {
    let calls = 0;
    const fetchImpl = async (url) => {
      assert.ok(url.startsWith('https://admin.test/'));
      calls += 1;
      return calls === 1 ? Response.json({ items: [active], total: 2 }) : badPage;
    };
    await assert.rejects(runCampaign({ env: sendEnv, send: true, fetchImpl }), /page 2/);
    assert.equal(calls, 2);
  }
});

test('an empty page with more pages advertised cannot authorize a partial send', async () => {
  const pages = [{ items: [active], has_more: true }, { items: [], has_more: true }];
  const fetchImpl = async (url) => {
    assert.ok(url.startsWith('https://admin.test/'));
    return Response.json(pages.shift());
  };
  await assert.rejects(runCampaign({ env: sendEnv, send: true, fetchImpl }), /page 2/);
});

test('configuration errors stop before listing users or sending', async () => {
  for (const [key, value] of [
    ['SUB2API_ADMIN_TOKEN', ''], ['SUB2API_ADMIN_API_BASE_URL', 'invalid'],
    ['EMAIL_DOMAIN_BLACKLIST', ''], ['EMAIL_ADDRESS_BLACKLIST', 'broken'],
    ['EMAIL_DOMAIN_BLACKLIST', 'someone@example.com'],
    ['RESEND_API_KEY', ''],
  ]) {
    await assert.rejects(runCampaign({
      env: { ...sendEnv, [key]: value }, send: true, fetchImpl: assert.fail,
    }), new RegExp(key));
  }
  // @ts-expect-error A CLI wrapper passing a string must never opt into sending.
  await assert.rejects(runCampaign({ env: sendEnv, send: 'false', fetchImpl: assert.fail }), /send/);
});
