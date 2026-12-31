import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { access, chmod, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { runProvision } from '../scripts/provision-new-year.mjs';

const env = {
  SUB2API_ADMIN_API_BASE_URL: 'https://sub2api.test/api/v1/',
  SUB2API_ADMIN_API_KEY: 'mock-admin-key',
};
const plan = [[1, 100, 1], [1, 100, 2], [1, 100, 3], [5, 50, 1], [20, 10, 1], [50, 5, 1]];
const expectedSummary = { campaign: 'new-year-2027', count: 365, totalValue: 1000 };
const keyFor = (value, part) => `new-year-2027-balance-${value}-${part}`;
const endpoint = `${env.SUB2API_ADMIN_API_BASE_URL}admin/redeem-codes`;
const script = fileURLToPath(new URL('../scripts/provision-new-year.mjs', import.meta.url));
const success = (data, headers) => Response.json({ code: 0, data }, { headers });
const failOnFetch = () => assert.fail('Unexpected request');

async function setup(t) {
  const directory = await mkdtemp(join(tmpdir(), 'new-year-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const manifestPath = join(directory, 'manifest.json');
  return { directory, manifestPath, run: (options) => runProvision({ manifestPath, env, fetchImpl: failOnFetch, ...options }) };
}

async function setupExtension(t) {
  const fixture = await setup(t);
  const extendFrom = join(fixture.directory, 'original.json');
  const values = [...Array(200).fill(1), ...Array(50).fill(5), ...Array(10).fill(20), ...Array(5).fill(50)];
  const original = {
    campaign: 'new-year-2027',
    codes: values.map((value, i) => ({ code: (1000 + i).toString(16).padStart(32, '0'), value })),
  };
  const save = (data) => writeFile(extendFrom, JSON.stringify(data), { encoding: 'utf8', mode: 0o600 });
  await save(original);
  return { ...fixture, original, extendFrom, save, extend: (options) => fixture.run({ extendFrom, ...options }) };
}

function mockSub2API() {
  const posts = [];
  const rows = new Map();
  const get = [];
  const fetchImpl = async (url, options) => {
    assert.equal(options.headers['x-api-key'], env.SUB2API_ADMIN_API_KEY);
    assert.equal(options.redirect, 'error');
    assert.ok(options.signal instanceof AbortSignal);
    if (options.method === 'GET') {
      const id = Number(String(url).slice(`${endpoint}/`.length));
      assert.equal(String(url), `${endpoint}/${id}`);
      get.push(id);
      return success(rows.get(id));
    }
    assert.equal(String(url), `${endpoint}/generate`);
    assert.equal(options.method, 'POST');
    const body = JSON.parse(options.body);
    posts.push([body, options.headers['Idempotency-Key']]);
    const generated = Array.from({ length: body.count }, () => {
      const id = rows.size + 1;
      const row = { id, code: id.toString(16).padStart(32, '0'), value: body.value, type: 'balance', status: 'unused' };
      rows.set(id, row);
      return row;
    });
    return success(generated);
  };
  return { posts, rows, get, fetchImpl };
}

test('provisions six fresh batches and atomically publishes the private 365-code manifest', async (t) => {
  const { run, manifestPath } = await setup(t);
  const api = mockSub2API();
  const result = await run({ fetchImpl: async (...request) => {
    await assert.rejects(access(manifestPath), { code: 'ENOENT' });
    return api.fetchImpl(...request);
  } });
  assert.deepEqual(api.posts, plan.map(([value, count, part]) => [{ count, type: 'balance', value }, keyFor(value, part)]));
  assert.deepEqual(result, expectedSummary);
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  assert.deepEqual(manifest, {
    campaign: 'new-year-2027',
    codes: [...api.rows.values()].map(({ code, value }) => ({ code, value })),
  });
  if (process.platform !== 'win32') assert.equal((await stat(manifestPath)).mode & 0o777, 0o600);
  assert.deepEqual(await run({ fetchImpl: failOnFetch }), result);
});

test('extends the original 265 codes once and reuses both the receipt and completed manifest', async (t) => {
  const { extend, extendFrom, original, manifestPath } = await setupExtension(t);
  const api = mockSub2API();
  const result = await extend({ fetchImpl: async (...request) => {
    await assert.rejects(access(manifestPath), { code: 'ENOENT' });
    return api.fetchImpl(...request);
  } });
  assert.deepEqual(result, expectedSummary);
  assert.deepEqual(api.posts, [[{ count: 100, type: 'balance', value: 1 }, keyFor(1, 3)]]);
  assert.deepEqual(api.get, []);
  const added = [...api.rows.values()].map(({ code, value }) => ({ code, value }));
  const expected = { campaign: original.campaign, codes: [...original.codes, ...added] };
  assert.deepEqual(JSON.parse(await readFile(manifestPath, 'utf8')), expected);
  assert.deepEqual(await extend(), result);
  await rm(manifestPath);
  assert.deepEqual(await extend(), result);
  assert.deepEqual(JSON.parse(await readFile(manifestPath, 'utf8')), expected);
  assert.equal(await readFile(extendFrom, 'utf8'), JSON.stringify(original));

  const unrelated = { ...expected, codes: [...added, ...original.codes] };
  await writeFile(manifestPath, JSON.stringify(unrelated), 'utf8');
  await assert.rejects(extend(), /source|original/i);
  assert.equal(await readFile(manifestPath, 'utf8'), JSON.stringify(unrelated));
});

test('extension requires separate private paths and the exact original campaign inventory before staging', async (t) => {
  const { extend, extendFrom, directory, original, manifestPath, save } = await setupExtension(t);
  await assert.rejects(extend({ manifestPath: extendFrom }), /separate|different/i);
  await assert.rejects(extend({ extendFrom: 'relative.json' }), /absolute/i);
  await assert.rejects(extend({ extendFrom: join(process.cwd(), 'original.json') }), /outside.*workspace/i);
  await assert.rejects(extend({ extendFrom: join(directory, 'missing.json') }), /inventory|source/i);
  const nonFile = join(directory, 'directory');
  await mkdir(nonFile, { mode: 0o700 });
  await assert.rejects(extend({ extendFrom: nonFile }), /regular private/i);
  await writeFile(extendFrom, '{', 'utf8');
  await assert.rejects(extend(), /private JSON/i);
  const { codes } = original;
  for (const invalid of [
    { ...original, campaign: 'other' },
    { ...original, codes: codes.slice(1) },
    { ...original, codes: [codes[1], ...codes.slice(1)] },
    { ...original, codes: [{ ...codes[0], value: 5 }, ...codes.slice(1)] },
    { ...original, codes: [{ ...codes[0], code: 'bad' }, ...codes.slice(1)] },
  ]) {
    await save(invalid);
    await assert.rejects(extend(), /inventory/i);
  }
  if (process.platform !== 'win32') {
    await save(original);
    await chmod(extendFrom, 0o644);
    await assert.rejects(extend(), /private/i);
  }
  await assert.rejects(access(manifestPath), { code: 'ENOENT' });
  await assert.rejects(access(`${manifestPath}.staging`), { code: 'ENOENT' });
});

test('extension rejects a different source server, fresh staging and codes duplicated across inventories', async (t) => {
  const { extend, original, extendFrom, manifestPath } = await setupExtension(t);
  const sourceStaging = `${extendFrom}.staging`;
  await mkdir(sourceStaging, { mode: 0o700 });
  const identity = { campaign: original.campaign, baseUrl: 'https://other.test/api/v1' };
  await writeFile(join(sourceStaging, 'campaign.json'), JSON.stringify(identity), { mode: 0o600, encoding: 'utf8' });
  await assert.rejects(extend(), /different.*Sub2API/i);
  await rm(sourceStaging, { recursive: true });

  const freshStaging = `${manifestPath}.staging`;
  await mkdir(freshStaging, { mode: 0o700 });
  const fresh = { campaign: original.campaign, baseUrl: 'https://sub2api.test/api/v1' };
  await writeFile(join(freshStaging, 'campaign.json'), JSON.stringify(fresh), { mode: 0o600, encoding: 'utf8' });
  await assert.rejects(extend(), /different.*(source|mode)/i);
  await rm(join(freshStaging, 'campaign.json'));
  await writeFile(join(freshStaging, `${keyFor(1, 1)}.pending.json`), JSON.stringify({ batch: keyFor(1, 1) }), { mode: 0o600, encoding: 'utf8' });
  await assert.rejects(extend(), /staging.*(identity|campaign)/i);
  await assert.rejects(access(join(freshStaging, 'campaign.json')), { code: 'ENOENT' });
  await rm(freshStaging, { recursive: true });

  const api = mockSub2API();
  await assert.rejects(extend({ fetchImpl: async (...request) => {
    const { data } = await (await api.fetchImpl(...request)).json();
    return success([{ ...data[0], code: original.codes[0].code }, ...data.slice(1)]);
  } }), /duplicate/i);
  await assert.rejects(extend(), /pending|duplicate/i);
  await assert.rejects(access(manifestPath), { code: 'ENOENT' });
});

test('a pending extension only accepts its own recovery IDs and stays bound to its source and mode', async (t) => {
  const { run, extend, directory, original, save, manifestPath } = await setupExtension(t);
  const api = mockSub2API();
  await assert.rejects(extend({ fetchImpl: async (...request) => {
    await api.fetchImpl(...request);
    throw new Error('Lost response');
  } }), /ambiguous.*balance-1-3/i);
  await assert.rejects(extend(), /pending.*balance-1-3/i);
  await assert.rejects(run(), /different.*(source|mode)/i);
  await save({ ...original, codes: [{ ...original.codes[0], code: 'a'.repeat(32) }, ...original.codes.slice(1)] });
  await assert.rejects(extend(), /different.*source/i);
  await save(original);
  const recoveryPath = join(directory, 'recovery.json');
  const ids = [...api.rows.keys()];
  const saveRecovery = (batch, ids) => writeFile(recoveryPath, JSON.stringify({ batch, ids }), { encoding: 'utf8', mode: 0o600 });
  await saveRecovery(keyFor(1, 1), ids);
  await assert.rejects(extend({ recoveryPath }), /recovery/i);
  await saveRecovery(keyFor(1, 3), ids.slice(1));
  await assert.rejects(extend({ recoveryPath }), /exact server-confirmed IDs/i);
  await saveRecovery(keyFor(1, 3), ids);
  await assert.rejects(access(manifestPath), { code: 'ENOENT' });
  assert.deepEqual(await extend({ recoveryPath, fetchImpl: api.fetchImpl }), expectedSummary);
  assert.deepEqual(api.get, ids);
  assert.deepEqual(api.posts.map(([, key]) => key), [keyFor(1, 3)]);
  assert.deepEqual(await extend(), expectedSummary);
});

test('resumes completed batches after a definite authentication rejection using the same keys', async (t) => {
  const { run, manifestPath } = await setup(t);
  const api = mockSub2API();
  const sentKeys = [];
  await assert.rejects(run({ fetchImpl: async (url, options) => {
    sentKeys.push(options.headers['Idempotency-Key']);
    if (sentKeys.length === 2) {
      return Response.json({ code: 'INVALID_ADMIN_KEY', message: env.SUB2API_ADMIN_API_KEY }, { status: 401 });
    }
    return api.fetchImpl(url, options);
  } }), (error) => /401/.test(error.message) && !error.message.includes(env.SUB2API_ADMIN_API_KEY));
  await assert.rejects(access(manifestPath), { code: 'ENOENT' });
  await assert.rejects(run({ env: { ...env, SUB2API_ADMIN_API_BASE_URL: 'https://other.test/api/v1' }, fetchImpl: failOnFetch }), /different.*Sub2API/i);
  await run({ fetchImpl: api.fetchImpl });
  assert.deepEqual(sentKeys, [keyFor(1, 1), keyFor(1, 2)]);
  assert.deepEqual(api.posts.map(([, key]) => key), plan.map(([value, , part]) => keyFor(value, part)));
});

test('holds an ambiguous batch and resumes with IDs confirmed from the operator’s server record', async (t) => {
  const { run, directory, manifestPath } = await setup(t);
  const api = mockSub2API();
  await assert.rejects(run({ fetchImpl: async (url, options) => {
    await api.fetchImpl(url, options);
    if (api.posts.length === 2) throw new Error(`Lost response with ${env.SUB2API_ADMIN_API_KEY}`);
    return success([...api.rows.values()]);
  } }), (error) => /Ambiguous.*new-year-2027-balance-1-2/i.test(error.message) && !error.message.includes(env.SUB2API_ADMIN_API_KEY));
  await assert.rejects(access(manifestPath), { code: 'ENOENT' });
  await assert.rejects(run({ fetchImpl: failOnFetch }), /pending.*new-year-2027-balance-1-2/i);
  const recoveryPath = join(directory, 'recovery.json');
  const ids = [...api.rows.keys()].slice(100);
  await writeFile(recoveryPath, JSON.stringify({ batch: keyFor(1, 2), ids: ids.slice(1) }), { mode: 0o600 });
  await assert.rejects(run({ recoveryPath, fetchImpl: failOnFetch }), /exact server-confirmed IDs/i);
  await writeFile(recoveryPath, JSON.stringify({ batch: keyFor(1, 2), ids }), { mode: 0o600 });
  await run({ recoveryPath, fetchImpl: api.fetchImpl });
  assert.deepEqual(api.get, ids);
  assert.deepEqual(api.posts.map(([, key]) => key), plan.map(([value, , part]) => keyFor(value, part)));
  assert.equal(api.rows.size, expectedSummary.count);
});

test('recovers redacted idempotency replays by ID and survives an interrupted lookup', async (t) => {
  const { run, manifestPath } = await setup(t);
  const api = mockSub2API();
  await assert.rejects(run({ fetchImpl: async (url, options) => {
    if (options.method === 'GET') throw new Error('Read timed out');
    const response = await api.fetchImpl(url, options);
    const { data } = await response.json();
    return success(data.map((row) => ({ ...row, code: '***' })), { 'X-Idempotency-Replayed': 'true' });
  } }), /read.*new-year-2027-balance-1-1/i);
  await assert.rejects(access(manifestPath), { code: 'ENOENT' });
  await run({ fetchImpl: api.fetchImpl });
  assert.equal(api.get.length, 100);
  assert.equal(api.posts.length, plan.length);
});

test('blocks unproven replies, including partial generation failures and invalid inventory', async (t) => {
  const replies = [
    () => Response.json({ code: 500, message: 'sensitive-server-details' }, { status: 500 }),
    () => Response.json({ code: 409, reason: 'IDEMPOTENCY_RETRY_BACKOFF' }, { status: 409 }),
    () => new Response('sensitive-server-details', { status: 200 }),
    (rows) => success(rows.map((row) => ({ ...row, value: 2 }))),
    (rows) => success(rows.map((row) => ({ ...row, code: rows[0].code }))),
  ];
  await Promise.all(replies.map(async (makeResponse) => {
    const { run, manifestPath } = await setup(t);
    const api = mockSub2API();
    await assert.rejects(run({ fetchImpl: async (...request) => {
      const { data } = await (await api.fetchImpl(...request)).json();
      return makeResponse(data);
    } }), (error) => /batch.*new-year-2027-balance-1-1/i.test(error.message) && !error.message.includes('sensitive-server-details'));
    await assert.rejects(access(manifestPath), { code: 'ENOENT' });
    await assert.rejects(run({ fetchImpl: failOnFetch }), /pending/i);
  }));
});

test('makes concurrent attempts share a single batch claim', async (t) => {
  const { run } = await setup(t);
  const api = mockSub2API();
  const signals = new EventTarget();
  const entered = once(signals, 'entered');
  const release = once(signals, 'release');
  const first = run({ fetchImpl: async (url, options) => {
    signals.dispatchEvent(new Event('entered'));
    await release;
    return api.fetchImpl(url, options);
  } });
  try {
    await Promise.race([entered, first]);
    await assert.rejects(run({ fetchImpl: failOnFetch }), /pending/i);
  } finally {
    signals.dispatchEvent(new Event('release'));
    await first;
  }
  assert.equal(api.posts.length, plan.length);
});

test('requires explicit apply and a private out-of-workspace path before any write', async (t) => {
  const { run, manifestPath } = await setup(t);
  const result = spawnSync(process.execPath, [script, '--manifest', manifestPath], { env, encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /--apply/);
  await assert.rejects(access(manifestPath), { code: 'ENOENT' });
  await assert.rejects(run({ manifestPath: 'manifest.json', fetchImpl: failOnFetch }), /absolute/i);
  await assert.rejects(run({ manifestPath: join(process.cwd(), 'manifest.json'), fetchImpl: failOnFetch }), /outside.*(repo|workspace)/i);
  await assert.rejects(run({ env: { ...env, SUB2API_ADMIN_API_BASE_URL: 'http://remote.test/api/v1' }, fetchImpl: failOnFetch }), /HTTPS/i);
});

async function runMockCli(t, manifestPath, ...args) {
  const api = mockSub2API();
  const server = createServer(async (request, response) => {
    try {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      assert.equal(request.url, '/api/v1/admin/redeem-codes/generate');
      const reply = await api.fetchImpl(`${endpoint}/generate`, {
        method: request.method,
        body: Buffer.concat(chunks).toString('utf8'),
        headers: { 'x-api-key': request.headers['x-api-key'], 'Idempotency-Key': request.headers['idempotency-key'] },
        redirect: 'error',
        signal: new AbortController().signal,
      });
      response.setHeader('Content-Type', 'application/json');
      response.end(await reply.text());
    } catch {
      response.writeHead(500).end();
    }
  });
  const listening = once(server, 'listening');
  server.listen(0, '127.0.0.1');
  await listening;
  t.after(() => new Promise((done) => server.close(done)));
  const result = await promisify(execFile)(process.execPath, [script, '--apply', '--manifest', manifestPath, ...args], {
    env: { ...process.env, ...env, SUB2API_ADMIN_API_BASE_URL: `http://127.0.0.1:${server.address().port}` },
    timeout: 25_000,
  });
  assert.equal(result.stderr, '');
  assert.deepEqual(JSON.parse(result.stdout), expectedSummary);
  return api;
}

test('fresh CLI prints only a summary when run against a loopback mock Sub2API server', async (t) => {
  const { manifestPath } = await setup(t);
  const api = await runMockCli(t, manifestPath);
  assert.equal(api.rows.size, expectedSummary.count);
});

test('CLI --extend-from issues only the third $1 batch against the loopback mock', async (t) => {
  const { manifestPath, extendFrom } = await setupExtension(t);
  const api = await runMockCli(t, manifestPath, '--extend-from', extendFrom);
  assert.deepEqual(api.posts, [[{ count: 100, type: 'balance', value: 1 }, keyFor(1, 3)]]);
});
