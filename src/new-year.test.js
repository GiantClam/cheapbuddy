import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { CAMPAIGN_ID, PRIZE_TIERS, newYearLogin } from '../new-year/config.mjs';
import { newYearCampaign } from '../new-year/server.mjs';
import { openPrizeStore } from '../new-year/store.mjs';

const hasSqlite = await import('node:sqlite').then(() => true, () => false);
const requiresSqlite = { skip: hasSqlite ? false : 'Campaign storage requires Node.js 22.13 or later' };
const cutoff = Date.parse('2027-01-02T16:00:00Z');
const duringCampaign = () => cutoff - 1000;

function manifest() {
  return { campaign: CAMPAIGN_ID, codes: PRIZE_TIERS.flatMap(({ value, count }) =>
    Array.from({ length: count }, (_, i) => ({ value, code: `fixture-${value}-${i}` }))) };
}

test('login entry returns only to the campaign', () => {
  assert.deepEqual(newYearLogin('#new-year-login', cutoff - 1), { mode: 'login', lang: 'zh', href: '/new-year/' });
  assert.equal(newYearLogin('#new-year-login', cutoff), null);
  assert.equal(newYearLogin('#new-year-login?next=https://other.test/'), null);
  const token = 'a'.repeat(64);
  assert.equal(newYearLogin('#new-year-redeem=' + token, cutoff)?.href, '/wallet/new-year/#redeem=' + token);
  assert.equal(newYearLogin('#new-year-redeem=' + token + '&next=foo'), null);
});

test('the store rejects partial or duplicate inventory and seeds only once', requiresSqlite, async () => {
  const store = await openPrizeStore(':memory:');
  try {
    const partial = manifest();
    partial.codes.pop();
    assert.throws(() => store.seed(partial), /inventory/i);
    const duplicate = manifest();
    duplicate.codes[1].code = duplicate.codes[0].code;
    assert.throws(() => store.seed(duplicate), /inventory/i);
    assert.equal(store.status().state, 'upcoming');
    store.seed(manifest());
    assert.equal(store.status().remaining, 365);
    store.draw(['a', 'b', 'c', 'd'], 'draw-1', () => 0);
    store.seed(manifest());
    assert.equal(store.status().remaining, 364);
  } finally { store.close(); }
});

test('draws use a 40 percent boundary, persist wins, and cap each identity', requiresSqlite, async () => {
  const store = await openPrizeStore(':memory:');
  try {
    store.seed(manifest());
    const player = ['a', 'b', 'c', 'd'];
    const first = store.draw(player, 'draw-1', ceiling => ceiling === 100 ? 39 : ceiling - 1);
    assert.match(first.result.link, /^\/wallet\/new-year\/#redeem=[a-f0-9]{64}$/);
    assert.deepEqual(first.result, { outcome: 'win', link: first.result.link, value: 50, redeemed: false });
    assert.doesNotMatch(JSON.stringify(first), /fixture|"code"/);
    assert.equal(first.attemptsLeft, 2);
    assert.equal(store.draw(player, 'draw-2', () => 40).result.outcome, 'miss');
    assert.deepEqual(store.draw(player, 'draw-1', () => assert.fail('unexpected reroll')).result, first.result);
    assert.equal(store.draw(player, 'draw-3', () => 0).attemptsLeft, 0);
    for (const identity of player) {
      const matched = ['e', 'f', 'g', 'h'];
      matched[player.indexOf(identity)] = identity;
      assert.equal(store.draw(matched, 'draw-4', () => assert.fail('unexpected reroll')).result.outcome, 'limited');
    }
    assert.equal(store.status(['a', 'new', 'new', 'new']).prizes.length, 2);
    assert.equal(store.status().prizes.length, 0);
  } finally { store.close(); }
});

test('two account misses guarantee one random prize on the third draw, including retries', requiresSqlite, async t => {
  const store = await openPrizeStore(':memory:');
  t.after(() => store.close());
  store.seed(manifest());
  const player = ['a', 'b', 'c', 'd'];
  const highRoll = ceiling => ceiling - 1;
  assert.equal(store.draw(player, 'first', highRoll).result.outcome, 'miss');
  assert.equal(store.draw(player, 'second', highRoll).result.outcome, 'miss');
  const shared = store.status(['another', 'other', 'browser', 'd']);
  assert.equal(shared.attemptsLeft, 1);
  assert.equal(shared.guaranteed, false);
  const moved = ['a', 'new', 'new', 'new'];
  assert.equal(store.status(moved).guaranteed, true);
  const third = store.draw(moved, 'third', highRoll);
  assert.equal(third.result.outcome, 'win');
  assert.equal(third.result.value, 50);
  assert.equal(third.guaranteed, false);
  assert.equal(third.attemptsLeft, 0);
  assert.equal(third.remaining, 364);
  assert.deepEqual(store.draw(player, 'third', () => assert.fail('reroll')), third);
  assert.equal(store.draw(player, 'fourth').result.outcome, 'limited');
  assert.equal(store.status(player).prizes.length, 1);
});

test('redeeming an earlier win keeps the third draw at the ordinary probability', requiresSqlite, async t => {
  const store = await openPrizeStore(':memory:');
  t.after(() => store.close());
  store.seed(manifest());
  const player = ['a', 'b', 'c', 'd'];
  const first = store.draw(player, 'first', () => 0);
  const token = first.result.link.split('=')[1];
  store.finishLink(store.reserveLink(token, 'a'), 'credited');
  assert.equal(store.draw(player, 'second', () => 40).guaranteed, false);
  assert.equal(store.draw(player, 'third', () => 40).result.outcome, 'miss');
  assert.equal(store.status(player).remaining, 364);
});

test('inventory hands out each code once and closes at zero while preserving claims', requiresSqlite, async () => {
  const store = await openPrizeStore(':memory:');
  try {
    store.seed(manifest());
    const values = new Map();
    const unique = new Set();
    const waiting = ['waiting', 'cookie', 'browser', 'device'];
    store.draw(waiting, 'first', () => 99);
    store.draw(waiting, 'second', () => 99);
    for (let i = 0; i < 365; i++) {
      const ids = ['a', 'b', 'c', 'd'].map(kind => kind + i);
      const { result } = store.draw(ids, `draw-${i}`, () => 0);
      assert.equal(result.outcome, 'win');
      unique.add(result.link);
      values.set(result.value, (values.get(result.value) || 0) + 1);
    }
    assert.equal(unique.size, 365);
    assert.equal(store.status(waiting).guaranteed, false);
    assert.equal(store.draw(waiting, 'third').result.outcome, 'closed');
    assert.deepEqual([...values], PRIZE_TIERS.map(({ value, count }) => [value, count]));
    assert.equal(store.draw(['end', 'end', 'end', 'end'], 'last', () => assert.fail('sold out')).result.outcome, 'closed');
    assert.equal(store.status(['a0', 'b0', 'c0', 'd0']).prizes.length, 1);
  } finally { store.close(); }
});

test('inventory, account claims and attempt counts survive a database restart', requiresSqlite, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'cheapbuddy-new-year-'));
  const path = join(directory, 'campaign.sqlite');
  t.after(() => rm(directory, { recursive: true, force: true }));
  const ids = ['account', 'cookie', 'browser', 'device'];
  let link;
  const first = await openPrizeStore(path);
  try {
    first.bindFingerprintKey('original-key');
    first.seed(manifest());
    link = first.draw(ids, 'request', () => 0).result.link;
  } finally { first.close(); }
  const reopened = await openPrizeStore(path);
  try {
    reopened.bindFingerprintKey('original-key');
    assert.throws(() => reopened.bindFingerprintKey('different-key'), /key changed/i);
    assert.equal(reopened.status(ids).remaining, 364);
    assert.equal(reopened.status(ids).attemptsLeft, 2);
    assert.equal(reopened.status(ids).prizes[0].link, link);
    assert.equal(reopened.draw(ids, 'request', () => assert.fail('unexpected reroll')).result.link, link);
  } finally { reopened.close(); }
});

test('HTTP draws verify the Sub2API account and a signed browser cookie', requiresSqlite, async (t) => {
  const store = await openPrizeStore(':memory:');
  store.seed(manifest());
  const handler = newYearCampaign({
    env: { NEW_YEAR_FINGERPRINT_SECRET: 'test-only-secret-for-fingerprints', SUB2API_URL: 'https://sub2api.test' },
    store, random: () => 0, now: duringCampaign,
    upstream: async (url, options) => {
      assert.equal(String(url), 'https://sub2api.test/api/v1/user/profile');
      const valid = options.headers.Authorization === 'Bearer test-session';
      return Response.json({ code: valid ? 0 : 401, data: valid ? { id: 41 } : {} }, { status: valid ? 200 : 401 });
    },
  });
  const server = createServer((req, res) => handler(req, res));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); store.close(); });
  const base = `http://127.0.0.1:${server.address().port}/new-year/api`;
  const drawId = 'fcc9ad02-5c20-4d6c-99b8-6b2a50ab10fe';
  const post = (path, token, cookie, fields = {}, extraHeaders = {}) => fetch(base + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(cookie ? { Cookie: cookie } : {}), ...extraHeaders },
    body: JSON.stringify({ device: '1'.repeat(64), browser: '2'.repeat(64), drawId, ...fields }),
  });
  assert.equal((await post('/draw')).status, 401);
  assert.equal((await post('/draw', 'test-session', null, { device: 'invalid' })).status, 400);
  assert.equal((await post('/draw', 'test-session')).status, 428);
  const status = await post('/status', 'test-session');
  const cookie = status.headers.get('set-cookie').split(';')[0];
  assert.match(status.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/);
  assert.equal(status.headers.get('cache-control'), 'no-store');
  assert.equal((await post('/draw', 'fake', cookie)).status, 401);
  assert.equal((await post('/draw', 'test-session', cookie, {}, { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  const draw = await post('/draw', 'test-session', cookie);
  assert.equal(draw.status, 200);
  assert.equal((await draw.json()).result.value, 1);
  const repeat = await post('/draw', 'test-session', cookie);
  assert.equal((await repeat.json()).remaining, 364);
  const concurrent = await Promise.all([1, 2, 3, 4].map(async i => {
    const response = await post('/draw', 'test-session', cookie, { drawId: drawId.slice(0, -1) + i });
    return (await response.json()).result.outcome;
  }));
  assert.deepEqual(concurrent.sort(), ['limited', 'limited', 'win', 'win']);
});

test('concurrent requests for the guaranteed third draw consume only one prize', requiresSqlite, async t => {
  const store = await openPrizeStore(':memory:');
  store.seed(manifest());
  const handler = newYearCampaign({
    env: { NEW_YEAR_FINGERPRINT_SECRET: 'test-only-fingerprint-secret-key' },
    store, random: max => max - 1, now: duringCampaign,
    upstream: () => Response.json({ code: 0, data: { id: 42 } }),
  });
  const server = createServer((req, res) => handler(req, res));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); store.close(); });
  const base = 'http://127.0.0.1:' + server.address().port + '/new-year/api/';
  const headers = { 'Content-Type': 'application/json', Authorization: 'Bearer fixture' };
  const fields = { device: '1'.repeat(64), browser: '2'.repeat(64) };
  const status = await fetch(base + 'status', { method: 'POST', headers, body: JSON.stringify(fields) });
  const cookie = status.headers.get('set-cookie').split(';')[0];
  const draw = async i => (await fetch(base + 'draw', {
    method: 'POST', headers: { ...headers, Cookie: cookie },
    body: JSON.stringify({ ...fields, drawId: 'fcc9ad02-5c20-4d6c-99b8-6b2a50ab10f' + i }),
  })).json();
  assert.equal((await draw(1)).result.outcome, 'miss');
  assert.equal((await draw(2)).result.outcome, 'miss');
  const responses = await Promise.all([3, 4, 5].map(draw));
  assert.deepEqual(responses.map(row => row.result.outcome).sort(), ['limited', 'limited', 'win']);
  assert.equal(store.status().remaining, 364);
});

test('legacy inventory grows once and old wins get links without losing attempts', requiresSqlite, async () => {
  const store = await openPrizeStore(':memory:');
  try {
    const old = manifest();
    old.codes.splice(200, 100);
    store.seed(old);
    const player = ['a', 'b', 'c', 'd'];
    const first = store.draw(player, 'first', () => 0);
    assert.equal(first.remaining, 264);
    const invalid = manifest();
    invalid.codes[0].code = 'changed-code';
    assert.throws(() => store.seed(invalid), /inventory/i);
    assert.equal(store.status().remaining, 264);
    store.seed(manifest());
    store.seed(old);
    assert.equal(store.status(player).remaining, 364);
    assert.equal(store.status(player).attemptsLeft, 2);
    assert.equal(store.status(player).prizes[0].link, first.result.link);
  } finally { store.close(); }
});

test('Beijing midnight retires the campaign and stops draws crossing the deadline', async t => {
  let time = cutoff - 1;
  let draws = 0;
  let expireDuringAuth = false;
  const handler = newYearCampaign({
    now: () => time,
    env: { NEW_YEAR_FINGERPRINT_SECRET: 'test-only-fingerprint-secret-key' },
    store: { status: () => ({ state: 'active' }), draw: () => { draws++; return {}; } },
    upstream: () => {
      if (expireDuringAuth) time = cutoff;
      return Response.json({ code: 0, data: { id: 1 } });
    },
  });
  const server = createServer(async (req, res) => {
    if (!await handler(req, res)) res.end('static ' + req.url);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  const post = (action, cookie = '') => fetch(base + '/new-year/api/' + action, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer fixture', Cookie: cookie },
    body: JSON.stringify({ device: '1'.repeat(64), browser: '2'.repeat(64), drawId: 'fcc9ad02-5c20-4d6c-99b8-6b2a50ab10fe' }),
  });
  assert.equal((await fetch(base + '/new-year/')).status, 200);
  const status = await post('status');
  assert.equal(status.status, 200);
  const cookie = status.headers.get('set-cookie').split(';')[0];
  expireDuringAuth = true;
  assert.equal((await post('draw', cookie)).status, 410);
  assert.equal(time, cutoff);
  for (const path of ['/new-year', '/new-year/?source=share', '/new-year/index.html', '/new%2Dyear//index.html']) {
    const response = await fetch(base + path);
    assert.equal(response.status, 410, path);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.doesNotMatch(await response.text(), /static|<script/);
  }
  assert.equal((await fetch(base + '/new-year/', { method: 'HEAD' })).status, 410);
  assert.equal((await post('status')).status, 410);
  assert.equal((await post('draw', cookie)).status, 410);
  assert.equal((await fetch(base + '/')).status, 200);
  assert.equal((await fetch(base + '/wallet/new-year/')).status, 200);
  assert.equal(draws, 0);
});

async function redemptionServer(t, redeem) {
  const store = await openPrizeStore(':memory:');
  store.seed(manifest());
  const tokens = Array.from({ length: 5 }, (_, i) => {
    const { result } = store.draw(['a', 'b', 'c', 'd'].map(k => k + i), 'won', () => 0);
    return result.link.split('=')[1];
  });
  const handler = newYearCampaign({
    store, now: () => cutoff + 1, env: { NEW_YEAR_FINGERPRINT_SECRET: 'test-only-fingerprint-secret-key', SUB2API_URL: 'https://sub2api.test' },
    upstream: (url, opts) => {
      const account = Number(opts.headers.Authorization.slice(7));
      if (url.pathname === '/api/v1/user/profile') return Response.json({ code: 0, data: { id: account } });
      return redeem(url.pathname, opts, account);
    },
  });
  const server = createServer((req, res) => handler(req, res));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); store.close(); });
  return async (i, account) => {
    const response = await fetch('http://127.0.0.1:' + server.address().port + '/wallet/new-year/redeem', {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...(account && { Authorization: 'Bearer ' + account }) },
      body: JSON.stringify({ token: tokens[i] ?? i }),
    });
    const data = await response.json();
    assert.doesNotMatch(JSON.stringify(data), /fixture|"code"/);
    return data;
  };
}

test('link reservation is unique, idempotent and accounts cannot claim a fourth even concurrently', requiresSqlite, async t => {
  const calls = [];
  const claim = await redemptionServer(t, async (path, opts, account) => {
    assert.equal(path, '/api/v1/redeem');
    assert.equal(opts.method, 'POST');
    const { code } = JSON.parse(opts.body);
    calls.push(code);
    await new Promise(resolve => setTimeout(resolve, 25));
    return Response.json({ code: 0, data: { type: 'balance', code, value: 1, used_by: account } });
  });
  assert.equal((await claim(0)).error, 'LOGIN');
  assert.equal((await claim('invalid', 2)).error, 'INVALID_LINK');
  assert.equal((await claim('0'.repeat(64), 2)).error, 'INVALID_LINK');
  const results = await Promise.all([0, 0, 1, 2, 3].map(i => claim(i, 2)));
  assert.equal(results.filter(r => r.value && !r.alreadyRedeemed).length, 3);
  assert.equal(results.filter(r => r.error === 'LIMIT').length, 1);
  assert.equal((await claim(0, 2)).alreadyRedeemed, true);
  assert.equal((await claim(0, 3)).error, 'USED');
  assert.equal((await claim(4, 2)).error, 'LIMIT');
  assert.equal(calls.length, 3);
  assert.equal(new Set(calls).size, 3);
  assert.equal((await claim(4, 3)).value, 1);
});

test('lost redemption responses reconcile through account history and handle rejection safely', requiresSqlite, async t => {
  let code;
  const claim = await redemptionServer(t, (path, opts, account) => {
    if (path.endsWith('/history')) return Response.json({ code: 0, data: [{ code, type: 'balance', value: 1, used_by: 6 }] });
    if (account === 7) return Response.json({ code: 401 }, { status: 401 });
    if (account === 8) return Response.json({ reason: 'REDEEM_CODE_USED' }, { status: 409 });
    code = JSON.parse(opts.body).code;
    throw new Error('timeout after credit');
  });
  assert.equal((await claim(0, 7)).error, 'LOGIN');
  assert.equal((await claim(0, 6)).value, 1);
  assert.equal((await claim(0, 6)).alreadyRedeemed, true);
  assert.equal((await claim(1, 8)).error, 'USED');
  assert.equal((await claim(1, 6)).error, 'USED');
});

test('active campaign repairs completed losing accounts once, even after reopening for wallet claims', requiresSqlite, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'campaign-guarantee-'));
  const path = join(directory, 'stock.sqlite');
  const player = ['a', 'b', 'c', 'd'];
  const initial = await openPrizeStore(path);
  initial.seed(manifest());
  const winner = ['winner', 'other', 'browser', 'device'];
  const win = initial.draw(winner, 'first', () => 0);
  initial.draw(winner, 'second', () => 99);
  initial.draw(winner, 'third', () => 99);
  initial.draw(player, 'first', () => 99);
  initial.draw(player, 'second', () => 99);
  initial.close();
  const { DatabaseSync } = await import('node:sqlite');
  const legacy = new DatabaseSync(path);
  legacy.exec(`
    INSERT INTO draws(request,account,cookie,browser,device) VALUES
      ('third','a','b','c','d'), ('first','partial','e','f','g'), ('second','partial','e','f','g');
  `);
  legacy.close();

  let time = cutoff;
  const handler = newYearCampaign({
    env: { NEW_YEAR_DATABASE: path, NEW_YEAR_FINGERPRINT_SECRET: 'test-only-fingerprint-secret-key' },
    now: () => time,
  });
  const server = createServer((req, res) => handler(req, res));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.close();
    await handler.close();
    await rm(directory, { recursive: true, force: true });
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  const post = path => fetch(base + path, { method: 'POST' });
  assert.equal((await post('/wallet/new-year/redeem')).status, 401);
  await handler.close();
  const expired = await openPrizeStore(path);
  assert.equal(expired.status().remaining, 364);
  expired.close();
  time = duringCampaign();
  for (let i = 0; i < 2; i++) {
    const state = await (await post('/new-year/api/status')).json();
    assert.equal(state.remaining, 363);
    await handler.close();
  }
  const repaired = await openPrizeStore(path);
  try {
    const state = repaired.status(player);
    assert.equal(state.attemptsLeft, 0);
    assert.equal(state.prizes.length, 1);
    assert.equal(state.prizes[0].drawId, 'third');
    assert.match(state.prizes[0].link, /^\/wallet\/new-year\/#redeem=[a-f0-9]{64}$/);
    assert.equal(repaired.draw(player, 'third').result.link, state.prizes[0].link);
    assert.equal(repaired.draw(player, 'first').result.outcome, 'miss');
    assert.equal(repaired.status(winner).prizes[0].link, win.result.link);
    assert.equal(repaired.status(['partial', 'e', 'f', 'g']).prizes.length, 0);
  } finally { repaired.close(); }
});

test('configured campaign supports a private legacy manifest and reports actual stock', requiresSqlite, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'campaign-load-'));
  const inventory = manifest();
  inventory.codes.splice(200, 100);
  const env = {
    NEW_YEAR_DATABASE: join(directory, 'stock.sqlite'),
    NEW_YEAR_PRIZE_JSON: JSON.stringify(inventory),
    NEW_YEAR_FINGERPRINT_SECRET: 'test-only-fingerprint-key-for-inventory',
    RAILWAY_ENVIRONMENT_ID: 'test',
    RAILWAY_VOLUME_MOUNT_PATH: directory,
  };
  const handler = newYearCampaign({ env, now: duringCampaign });
  const server = createServer((req, res) => handler(req, res));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.close();
    await handler.close();
    await rm(directory, { recursive: true, force: true });
  });
  const url = 'http://127.0.0.1:' + server.address().port + '/new-year/api/';
  assert.equal((await fetch(url + 'status')).status, 405);
  assert.equal((await fetch(url + 'other')).status, 404);
  const status = await (await fetch(url + 'status', { method: 'POST' })).json();
  assert.deepEqual(status, { state: 'active', total: 265, remaining: 265, attemptsLeft: null, prizes: [] });
  await handler.close();
  env.NEW_YEAR_PRIZE_JSON = JSON.stringify(manifest());
  const expanded = await (await fetch(url + 'status', { method: 'POST' })).json();
  assert.equal(expanded.total, 365);
  assert.equal(expanded.remaining, 365);
});
