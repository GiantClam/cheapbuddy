import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCampaignEmail,
  isBannedAccount,
  isEmailDomainBlacklisted,
  normalizeDomainBlacklist,
  normalizeEmailBlacklist,
  normalizeEmailForAliasDedup,
  selectNotificationRecipients,
  sendResendBatch,
} from './email-campaign.js';

test('normalizes domain blacklist entries and matches subdomains', () => {
  const blacklist = normalizeDomainBlacklist(' @spam.test, .example.invalid; disposable.test ');
  assert.deepEqual(blacklist, ['spam.test', 'example.invalid', 'disposable.test']);
  assert.equal(isEmailDomainBlacklisted('person@mail.spam.test', blacklist), true);
  assert.equal(isEmailDomainBlacklisted('person@safe.test', blacklist), false);
  assert.equal(isEmailDomainBlacklisted('Person+test@GoogleMail.com.', ['gmail.com']), true);
  assert.equal(isEmailDomainBlacklisted('person@gmail.com', ['googlemail.com']), true);
  assert.equal(isEmailDomainBlacklisted('person@mx.googlemail.com', ['googlemail.com']), true);
  assert.equal(isEmailDomainBlacklisted('person@notgmail.com', ['gmail.com']), false);
});

test('matches Sub2API registration inbox identities without folding unrelated mailboxes', () => {
  for (const [address, identity] of [
    ['  User@Example.COM ', 'user@example.com'],
    ['First.Last+tag+news@qq.com.', 'first.last@qq.com'],
    ['s.o.m.e+x@gmail.com', 'some@gmail.com'],
    ['S.o.me+bulk@GoogleMail.com.', 'some@gmail.com'],
    ['s.ome@sub.googlemail.com', 's.ome@sub.googlemail.com'],
    ['+alice@gmail.com', '+alice@gmail.com'],
    ['...@gmail.com', '...@gmail.com'],
    [' NOT-AN-EMAIL ', 'not-an-email'],
    ['One+tag@@gmail.com', 'one+tag@@gmail.com'],
  ]) assert.equal(normalizeEmailForAliasDedup(address), identity);
});

test('filters invalid, blacklisted, banned, and duplicate notification recipients', () => {
  const result = selectNotificationRecipients([
    { email: 'Active@Example.com', status: 'active' },
    { email: 'active@example.com', status: 'active' },
    { email: 'blocked@example.com', status: 'banned' },
    { email: 'disabled@example.com', disabled: true },
    { email: 'bad-email' },
    { email: 'person@spam.test', status: 'active' },
  ], { domainBlacklist: ['spam.test'] });
  assert.deepEqual(result.recipients, ['Active@Example.com']);
  assert.deepEqual(result.skipped, {
    invalidEmail: 1,
    blacklistedDomain: 1,
    blacklistedEmail: 0,
    unsubscribed: 0,
    bannedAccount: 2,
    duplicateEmail: 1,
  });
});

test('filters alias-equivalent blacklist entries and opt-outs, keeping original delivery addresses', () => {
  const emailBlacklist = ['S.o.me+old@GoogleMail.com.', 'some@gmail.com', 'a.b+old@example.com'];
  assert.deepEqual(normalizeEmailBlacklist(emailBlacklist), ['some@gmail.com', 'a.b@example.com']);
  const { recipients, skipped } = selectNotificationRecipients([
    { email: 'so.me+new@gmail.com' },
    { email: 'a.b@example.com' },
    { email: 'ab+New@example.com' },
    { email: ' A.lice+Work@GoogleMail.com ' },
    { email: 'alice@gmail.com' },
    { email: 'u.ser+news@googlemail.com' },
    { user: { email: 'USER@gmail.com.', unsubscribed: true } },
    { email: '+alice@example.com' },
    { email: '+bob@example.com' },
  ], { emailBlacklist });
  assert.deepEqual(recipients, ['ab+New@example.com', 'A.lice+Work@GoogleMail.com', '+alice@example.com', '+bob@example.com']);
  assert.equal(skipped.blacklistedEmail, 2);
  assert.equal(skipped.duplicateEmail, 1);
  assert.equal(skipped.unsubscribed, 2);
});

test('blocks exact addresses without blocking the rest of their domain', () => {
  const result = selectNotificationRecipients([
    { email: 'One@example.com' },
    { user: { email: 'two@example.com' } },
    { email: 'three@example.com' },
    { email: 'four@example.com' },
    { email: 'five@mx.spam.test' },
    { email: 'six@notspam.test' },
    { email: 'name<seven@example.com>' },
  ], { emailBlacklist: ' one@example.com, TWO@example.com;\nthree@example.com ', domainBlacklist: ['spam.test'] });
  assert.deepEqual(result.recipients, ['four@example.com', 'six@notspam.test']);
  assert.equal(result.skipped.blacklistedEmail, 3);
  assert.equal(result.skipped.blacklistedDomain, 1);
  assert.equal(result.skipped.invalidEmail, 1);
});

test('an opt-out on any record overrides duplicates in either order', () => {
  const users = [
    { email: 'one@example.com', status: 'active' },
    { unsubscribed: true, user: { email: 'ONE@example.com', unsubscribed: false } },
    { user: { email: 'two@example.com', email_notifications_enabled: false } },
    { email: 'three@example.com', unsubscribed_at: '2026-10-01' },
    { email: 'four@example.com', marketing_opt_out: 'true' },
    { email: 'five@example.com', email_unsubscribed: 1 },
    { email: 'six@example.com', marketing_emails_enabled: 'false' },
    { email: 'seven@example.com', email_status: 'disabled' },
    { email: 'eight@example.com', email_notifications: false },
    { email: 'ok@example.com', unsubscribed: false, email_notifications_enabled: true },
  ];
  for (const list of [users, [...users].reverse()]) {
    const { recipients, skipped } = selectNotificationRecipients(list);
    assert.deepEqual(recipients, ['ok@example.com']);
    assert.equal(skipped.unsubscribed, 9);
  }
});

test('recognizes nested and explicit banned account states', () => {
  assert.equal(isBannedAccount({ user: { status: 'disabled' } }), true);
  assert.equal(isBannedAccount({ disabled: true, user: { disabled: false, status: 'active' } }), true);
  assert.equal(isBannedAccount({ user: { is_active: false } }), true);
  assert.equal(isBannedAccount({ status: 'inactive' }), true);
  assert.equal(isBannedAccount({ deleted_at: '2026-01-01' }), true);
  assert.equal(isBannedAccount({ is_banned: true }), true);
  assert.equal(isBannedAccount({ status: 'active' }), false);
});

test('limits half price to standard-group Sub2API text models in both languages and formats', () => {
  const email = buildCampaignEmail();
  assert.match(email.subject, /Gemini Helium.*Sub2API 常规组文本模型.*5 折/);
  assert.doesNotMatch([email.subject, email.text, email.html].join('\n'), /全[部]?模型|所有模型|all models|6 折|60%/i);
  for (const body of [email.text, email.html]) {
    assert.match(body, /Gemini Helium.*gemini-helium.*上线/);
    assert.match(body, /仅 Sub2API 常规组文本模型.*官网参考价.*5 折/);
    assert.match(body, /GPT 特价组、图片和视频.*计费.*不变/);
    assert.match(body, /Gemini Helium.*now available/);
    assert.match(body, /only text models in the standard Sub2API group.*50% of the official reference price/i);
    assert.match(body, /GPT special pricing group.*images.*videos.*unchanged/i);
    assert.ok(body.includes('https://cheapbuddy.cc/blog/gemini-helium'));
    assert.ok(body.includes('https://cheapbuddy.cc/#pricing'));
  }
  assert.match(email.html, /href="https:\/\/cheapbuddy\.cc\/blog\/gemini-helium"/);
  assert.match(email.html, /href="https:\/\/cheapbuddy\.cc\/#pricing"/);
});

test('sends one message per inbox to an actual supplied address, preserving case, dots and aliases', async () => {
  const calls = [];
  const result = await sendResendBatch({
    apiKey: 're_test',
    from: 'CheapBuddy <no-reply@cheapbuddy.cc>',
    recipients: ['O.ne+Work@GoogleMail.com', 'one@gmail.com', 'two+News@example.com', 'two@example.com'],
    subject: 'Subject',
    text: 'Text',
    html: '<p>HTML</p>',
    fetchImpl: async (url, options) => {
      calls.push({ url, options, body: JSON.parse(options.body) });
      return new Response(JSON.stringify({ data: [{ id: 'a' }, { id: 'b' }] }), { status: 200 });
    },
  });
  assert.equal(result.batches, 1);
  assert.equal(result.recipients, 2);
  assert.equal(calls[0].url, 'https://api.resend.com/emails/batch');
  assert.equal(calls[0].body.length, 2);
  assert.deepEqual(calls[0].body.map(({ to }) => to), [['O.ne+Work@GoogleMail.com'], ['two+News@example.com']]);
  assert.equal(calls[0].options.headers.Authorization, 'Bearer re_test');
});

const batchOptions = {
  apiKey: 'mock-key',
  from: 'test@example.com',
  recipients: ['c@example.com', 'B@example.com', 'a@example.com', 'b@example.com'],
  batchSize: 2,
  ...buildCampaignEmail(),
};

test('retries keep stable, distinct batch keys and payloads across user reordering', async () => {
  const calls = [];
  const fetchImpl = async (_, { headers, body }) => {
    calls.push({ key: headers['Idempotency-Key'], body });
    return Response.json({ data: JSON.parse(body).map((_, i) => ({ id: String(i) })) });
  };
  await sendResendBatch({ ...batchOptions, fetchImpl });
  await sendResendBatch({ ...batchOptions, recipients: [...batchOptions.recipients].reverse(), fetchImpl });
  assert.equal(calls.length, 4);
  assert.ok(calls[0].key && !calls[0].key.includes('@'));
  assert.notEqual(calls[0].key, calls[1].key);
  assert.deepEqual(calls.slice(0, 2), calls.slice(2));
});

test('stops on failed or incomplete Resend acknowledgements without echoing personal data', async () => {
  for (const response of [
    Response.json({ message: 'a@example.com' }, { status: 429 }),
    new Response('not JSON'),
    Response.json({ data: [{ id: 'one' }] }),
    Response.json({ data: [{ id: 'one' }, {}] }),
    Response.json({ data: [{ id: 'one' }, { id: 'one' }] }),
    Response.json({ data: [{ id: 'one' }, { id: 'two' }], errors: [{ message: 'invalid' }] }),
  ]) {
    let calls = 0;
    const fetchImpl = async () => { calls += 1; return response; };
    await assert.rejects(sendResendBatch({ ...batchOptions, fetchImpl }), (error) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /batch 1/);
      assert.doesNotMatch(error.message, /@/);
      return true;
    });
    assert.equal(calls, 1);
  }
});

test('a lost response stops later batches and a retry does not enqueue the same messages twice', async () => {
  const accepted = new Map();
  let attempts = 0;
  const fetchImpl = async (_, { headers, body }) => {
    const key = headers['Idempotency-Key'];
    if (accepted.has(key)) assert.equal(accepted.get(key), body);
    else accepted.set(key, body);
    if (++attempts === 2) throw new Error('network error for b@example.com');
    return Response.json({ data: [{ id: key }] });
  };
  const send = () => sendResendBatch({ ...batchOptions, batchSize: 1, fetchImpl });
  await assert.rejects(send(), /^Error: Resend batch 2 .*unknown.*$/);
  assert.equal(accepted.size, 2);
  assert.equal((await send()).recipients, 3);
  assert.equal(accepted.size, 3);
});

test('rejects invalid batch sizes before sending', async () => {
  for (const batchSize of [101, 0, -1, 1.5]) {
    await assert.rejects(sendResendBatch({
      ...batchOptions, batchSize, recipients: [], fetchImpl: assert.fail,
    }), /batchSize/);
  }
});
