import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { link, lstat, mkdir, open, readdir, readFile, realpath, unlink } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import { CAMPAIGN_ID as campaign, PRIZE_COUNT, PRIZE_TIERS, PRIZE_TOTAL } from '../new-year/config.mjs';

const batches = PRIZE_TIERS.flatMap(({ value, count }) => Array.from({ length: Math.ceil(count / 100) }, (_, index) => ({
  value,
  count: Math.min(100, count - index * 100),
  key: `${campaign}-balance-${value}-${index + 1}`,
})));
const originalTiers = [
  { value: 1, count: 200 },
  { value: 5, count: 50 },
  { value: 20, count: 10 },
  { value: 50, count: 5 },
];
const extensionBatch = { value: 1, count: 100, key: 'new-year-2027-balance-1-3' };
const summary = {
  campaign,
  count: PRIZE_COUNT,
  totalValue: PRIZE_TOTAL,
};
const workspace = fileURLToPath(new URL('../', import.meta.url));
const codePattern = /^[0-9a-f]{32}$/;
const windows = process.platform === 'win32';
const runFile = promisify(execFile);
const usage = 'Usage: node scripts/provision-new-year.mjs --apply --manifest <absolute private path> [--extend-from <absolute private inventory path>] [--recover-from <absolute private receipt path>]';

class ProvisionError extends Error {}

async function statIfPresent(path) {
  try {
    return await lstat(path);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

async function checkWindowsAcl(path) {
  const checkAcl = `
    $ErrorActionPreference = 'Stop'
    $acl = Get-Acl -LiteralPath $env:PROVISION_ACL_PATH
    $sidType = [System.Security.Principal.SecurityIdentifier]
    $trusted = @([System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value, 'S-1-5-18', 'S-1-5-32-544')
    if ($acl.GetOwner($sidType).Value -notin $trusted) { exit 1 }
    foreach ($rule in $acl.GetAccessRules($true, $true, $sidType)) {
      if ($rule.AccessControlType -eq 'Allow' -and $rule.IdentityReference.Value -notin $trusted) { exit 1 }
    }
  `;
  const systemRoot = process.env.SystemRoot;
  try {
    await runFile(join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), [
      '-NoProfile', '-NonInteractive', '-Command', checkAcl,
    ], { windowsHide: true, timeout: 10_000, maxBuffer: 4096, env: { SystemRoot: systemRoot, PROVISION_ACL_PATH: path } });
  } catch {
    throw new ProvisionError('Limit Windows access to private files and directories to the current user, SYSTEM and Administrators.');
  }
}

async function checkPrivateDirectory(path) {
  const info = await lstat(path);
  if (!info.isDirectory() || (!windows && ((info.mode & 0o077) !== 0 || info.uid !== process.getuid()))) {
    throw new ProvisionError('Use a private directory owned by the current user with mode 0700.');
  }
  if (windows) await checkWindowsAcl(path);
}

async function privatePath(input) {
  if (typeof input !== 'string' || !isAbsolute(input)) {
    throw new ProvisionError('Specify an absolute path for each private file.');
  }
  const parent = await realpath(dirname(resolve(input)));
  const fromWorkspace = relative(await realpath(workspace), parent);
  if (fromWorkspace === '' || (fromWorkspace !== '..' && !fromWorkspace.startsWith(`..${sep}`) && !isAbsolute(fromWorkspace))) {
    throw new ProvisionError('Keep private files outside the workspace.');
  }
  for (let current = parent; ; current = dirname(current)) {
    if (await statIfPresent(join(current, '.git'))) {
      throw new ProvisionError('Keep private files outside Git worktrees.');
    }
    if (current === dirname(current)) break;
  }
  await checkPrivateDirectory(parent);
  // Reject Win32 aliases such as alternate data streams and trailing dots/spaces.
  const name = basename(resolve(input));
  if (windows && (/:|[. ]$/.test(name) || /^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)/i.test(name))) {
    throw new ProvisionError('Choose a regular Windows filename for the private file.');
  }
  return join(parent, name);
}

async function readPrivateJson(path) {
  const info = await statIfPresent(path);
  if (!info) return undefined;
  if (!info.isFile() || info.size > 100_000 || (!windows && ((info.mode & 0o077) !== 0 || info.uid !== process.getuid()))) {
    throw new ProvisionError('Expected a regular private JSON file.');
  }
  if (windows) await checkWindowsAcl(path);
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch {
    throw new ProvisionError('Could not read a private JSON file.');
  }
}

async function syncDirectory(path) {
  if (windows) return;
  const handle = await open(path, 'r');
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

// Publish complete, synced files without replacing an existing claim or manifest.
async function createPrivateJson(path, value) {
  const directory = dirname(path);
  const temporary = join(directory, `.provision-${randomUUID()}.tmp`);
  const handle = await open(temporary, 'wx', 0o600);
  try {
    try {
      await handle.writeFile(`${JSON.stringify(value)}\n`, 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    try {
      await link(temporary, path);
    } catch (error) {
      if (error.code === 'EEXIST') return false;
      throw error;
    }
    await syncDirectory(directory);
    return true;
  } finally {
    await unlink(temporary);
  }
}

function adminConfig(env) {
  const url = URL.canParse(env.SUB2API_ADMIN_API_BASE_URL) ? new URL(env.SUB2API_ADMIN_API_BASE_URL) : null;
  const loopback = url && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (!url || (url.protocol !== 'https:' && !(loopback && url.protocol === 'http:')) || url.username || url.password || url.search || url.hash) {
    throw new ProvisionError('Set SUB2API_ADMIN_API_BASE_URL to an HTTPS URL or loopback HTTP URL.');
  }
  const path = url.pathname.replace(/\/+$/, '');
  if (path && path !== '/api/v1') throw new ProvisionError('Set SUB2API_ADMIN_API_BASE_URL to the Sub2API origin or its /api/v1 URL.');
  const key = env.SUB2API_ADMIN_API_KEY?.trim();
  if (!key || !/^[\x21-\x7e]+$/.test(key)) throw new ProvisionError('Set SUB2API_ADMIN_API_KEY to the server-side admin API key.');
  return { baseUrl: `${url.origin}/api/v1`, key };
}

async function openStaging(manifestPath, identity) {
  const directory = `${manifestPath}.staging`;
  try {
    await mkdir(directory, { mode: 0o700 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  await checkPrivateDirectory(directory);
  await syncDirectory(dirname(directory));
  // Never assign a new identity to existing claims or receipts.
  if ((await readdir(directory)).length === 0) {
    await createPrivateJson(join(directory, 'campaign.json'), identity);
  }
  await checkStagingIdentity(directory, identity);
  return directory;
}

async function checkStagingIdentity(directory, { baseUrl, sourceHash }) {
  const path = join(directory, 'campaign.json');
  const state = await readPrivateJson(path);
  if (state === undefined) throw new ProvisionError('Staging is missing its campaign identity. Keep it for reconciliation.');
  if (state?.campaign !== campaign || state?.baseUrl !== baseUrl) {
    throw new ProvisionError('Staging belongs to a different campaign or Sub2API instance.');
  }
  if (state.sourceHash !== sourceHash) {
    throw new ProvisionError('Staging belongs to a different provisioning mode or source inventory.');
  }
}

function validIds(ids, batch) {
  return Array.isArray(ids) && ids.length === batch.count && new Set(ids).size === batch.count &&
    ids.every((id) => Number.isSafeInteger(id) && id > 0);
}

function validRow(row, batch) {
  return row?.type === 'balance' && row.status === 'unused' && row.value === batch.value && row.expires_at == null;
}

function validCodes(codes, value, count) {
  return Array.isArray(codes) && codes.length === count && new Set(codes.map((entry) => entry?.code)).size === count &&
    codes.every((entry) => entry?.value === value && typeof entry.code === 'string' && codePattern.test(entry.code) && Object.keys(entry).length === 2);
}

function checkManifest(manifest, tiers) {
  const codes = manifest?.codes;
  const size = tiers.reduce((total, { count }) => total + count, 0);
  if (manifest?.campaign !== campaign || Object.keys(manifest).length !== 2 || !Array.isArray(codes) || codes.length !== size ||
      new Set(codes.map((entry) => entry?.code)).size !== size ||
      !tiers.every(({ value, count }) => validCodes(codes.filter((entry) => entry?.value === value), value, count))) {
    throw new ProvisionError('The manifest does not match the new-year-2027 inventory.');
  }
}

async function readManifest(path, tiers, identity) {
  const manifest = await readPrivateJson(path);
  if (manifest === undefined) return;
  checkManifest(manifest, tiers);
  const staging = `${path}.staging`;
  if (await statIfPresent(staging)) {
    await checkPrivateDirectory(staging);
    await checkStagingIdentity(staging, identity);
  }
  return manifest.codes;
}

async function readOriginal(extendFrom, destination, baseUrl) {
  const source = await privatePath(extendFrom);
  if (relative(source, destination) === '') {
    throw new ProvisionError('Choose a separate destination for the extended inventory.');
  }
  const codes = await readManifest(source, originalTiers, { baseUrl });
  if (!codes) throw new ProvisionError('The source inventory is missing.');
  // An extension can only add the third $1 batch, even if the campaign plan changes later.
  const matchesPlan = originalTiers.every(({ value, count }) => {
    const target = PRIZE_TIERS.find((tier) => tier.value === value);
    return target?.count === count + (value === extensionBatch.value ? extensionBatch.count : 0);
  });
  if (campaign !== 'new-year-2027' || PRIZE_TIERS.length !== originalTiers.length || !matchesPlan) {
    throw new ProvisionError('Extension requires the 365-code new-year-2027 inventory plan.');
  }
  return codes;
}

async function request(fetchImpl, config, path, batch) {
  const headers = { Accept: 'application/json', 'x-api-key': config.key };
  const options = { method: 'GET', headers, redirect: 'error', signal: AbortSignal.timeout(30_000) };
  if (batch) {
    options.method = 'POST';
    options.body = JSON.stringify({ count: batch.count, type: 'balance', value: batch.value });
    headers['Content-Type'] = 'application/json';
    headers['Idempotency-Key'] = batch.key;
  }
  const response = await fetchImpl(`${config.baseUrl}/admin/redeem-codes/${path}`, options);
  const body = await response.json();
  return { status: response.status, replayed: response.headers.get('X-Idempotency-Replayed') === 'true', body };
}

async function generateBatch(fetchImpl, config, batch, claimPath) {
  let reply;
  try {
    reply = await request(fetchImpl, config, 'generate', batch);
  } catch {
    throw new ProvisionError(`Ambiguous Sub2API response for batch ${batch.key}. Keep staging and reconcile the server batch before resuming.`);
  }
  const { status, body, replayed } = reply;
  if ((status === 401 && ['INVALID_ADMIN_KEY', 'UNAUTHORIZED'].includes(body?.code)) || (status === 403 && body?.code === 'FORBIDDEN')) {
    await unlink(claimPath);
    await syncDirectory(dirname(claimPath));
    throw new ProvisionError(`Sub2API rejected authentication for batch ${batch.key} (HTTP ${status}). Fix the admin key and rerun.`);
  }
  const rows = body?.data;
  if (status !== 200 || body?.code !== 0 || !Array.isArray(rows) || !validIds(rows.map((row) => row?.id), batch) || !rows.every((row) => validRow(row, batch))) {
    throw new ProvisionError(`Unconfirmed Sub2API result for batch ${batch.key} (HTTP ${status}). Keep staging and reconcile the server batch before resuming.`);
  }
  // The fork masks `code` in its persisted idempotency response but retains the IDs.
  if (replayed) return { ids: rows.map(({ id }) => id) };
  return { codes: rows.map(({ code, value }) => ({ code, value })) };
}

async function readCodesById(fetchImpl, config, batch, ids) {
  const codes = [];
  try {
    for (let offset = 0; offset < ids.length; offset += 8) {
      const page = await Promise.all(ids.slice(offset, offset + 8).map(async (id) => {
        const { status, body } = await request(fetchImpl, config, id);
        const row = body?.data;
        if (status !== 200 || body?.code !== 0 || !validRow(row, batch) || row.id !== id) throw new Error();
        return { code: row.code, value: row.value };
      }));
      codes.push(...page);
    }
  } catch {
    throw new ProvisionError(`Could not read verified redeem codes for batch ${batch.key}. Rerun to retry the read.`);
  }
  return codes;
}

function checkBatch(codes, batch, seen) {
  if (!validCodes(codes, batch.value, batch.count) || codes.some(({ code }) => seen.has(code))) {
    throw new ProvisionError(`Invalid or duplicate codes for batch ${batch.key}. Keep staging and reconcile the server batch before resuming.`);
  }
}

async function obtainBatch(fetchImpl, config, directory, batch, recovery, seen) {
  const prefix = join(directory, batch.key);
  const receiptPath = `${prefix}.codes.json`;
  const existing = await readPrivateJson(receiptPath);
  if (existing !== undefined) {
    checkBatch(existing, batch, seen);
    return existing;
  }

  const claimPath = `${prefix}.pending.json`;
  const idsPath = `${prefix}.ids.json`;
  const savedIds = await readPrivateJson(idsPath);
  const suppliedIds = recovery?.batch === batch.key ? recovery.ids : undefined;
  if (savedIds !== undefined && suppliedIds && JSON.stringify(savedIds) !== JSON.stringify(suppliedIds)) {
    throw new ProvisionError(`Conflicting receipt IDs for batch ${batch.key}.`);
  }
  let ids = savedIds === undefined ? suppliedIds : savedIds;
  let codes;
  if (ids === undefined) {
    if (!(await createPrivateJson(claimPath, { batch: batch.key }))) {
      throw new ProvisionError(`Pending Sub2API batch ${batch.key}. Reconcile it on the server before using --recover-from.`);
    }
    ({ ids, codes } = await generateBatch(fetchImpl, config, batch, claimPath));
  }
  if (ids !== undefined) {
    if (!validIds(ids, batch)) throw new ProvisionError(`Invalid receipt IDs for batch ${batch.key}.`);
    if (!suppliedIds && !(await createPrivateJson(idsPath, ids))) {
      const saved = await readPrivateJson(idsPath);
      if (JSON.stringify(saved) !== JSON.stringify(ids)) throw new ProvisionError(`Conflicting receipt IDs for batch ${batch.key}.`);
    }
    codes = await readCodesById(fetchImpl, config, batch, ids);
  }
  checkBatch(codes, batch, seen);
  if (await createPrivateJson(receiptPath, codes)) return codes;
  const saved = await readPrivateJson(receiptPath);
  if (JSON.stringify(saved) !== JSON.stringify(codes)) throw new ProvisionError(`Conflicting code receipts for batch ${batch.key}.`);
  return saved;
}

async function readRecovery(recoveryPath, directory, plannedBatches) {
  if (recoveryPath === undefined) return;
  const path = await privatePath(recoveryPath);
  const recovery = await readPrivateJson(path);
  const batch = plannedBatches.find(({ key }) => key === recovery?.batch);
  if (!batch || !validIds(recovery.ids, batch) || (await readPrivateJson(join(directory, `${batch.key}.pending.json`)))?.batch !== batch.key) {
    throw new ProvisionError('Recovery requires an existing pending batch and its exact server-confirmed IDs.');
  }
  return recovery;
}

export async function runProvision({ manifestPath, extendFrom, recoveryPath, env = process.env, fetchImpl = globalThis.fetch }) {
  const path = await privatePath(manifestPath);
  const config = adminConfig(env);
  const original = extendFrom === undefined ? [] : await readOriginal(extendFrom, path, config.baseUrl);
  const identity = { campaign, baseUrl: config.baseUrl };
  if (original.length) {
    const entries = original.map(({ code, value }) => [code, value]);
    identity.sourceHash = createHash('sha256').update(JSON.stringify(entries)).digest('hex');
  }
  const existing = await readManifest(path, PRIZE_TIERS, identity);
  if (existing) {
    if (original.some(({ code, value }, i) => existing[i].code !== code || existing[i].value !== value)) {
      throw new ProvisionError('The destination does not preserve the original source inventory.');
    }
    return { ...summary };
  }

  const plannedBatches = original.length ? [extensionBatch] : batches;
  const staging = await openStaging(path, identity);
  const recovery = await readRecovery(recoveryPath, staging, plannedBatches);
  const codes = [...original];
  const seen = new Set(original.map(({ code }) => code));
  for (const batch of plannedBatches) {
    const items = await obtainBatch(fetchImpl, config, staging, batch, recovery, seen);
    for (const item of items) seen.add(item.code);
    codes.push(...items);
  }
  const manifest = { campaign, codes };
  checkManifest(manifest, PRIZE_TIERS);
  if (!(await createPrivateJson(path, manifest))) {
    const saved = await readPrivateJson(path);
    if (JSON.stringify(saved) !== JSON.stringify(manifest)) throw new ProvisionError('A different manifest already exists.');
  }
  return { ...summary };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { values } = parseArgs({ options: {
      apply: { type: 'boolean' },
      manifest: { type: 'string' },
      'extend-from': { type: 'string' },
      'recover-from': { type: 'string' },
    } });
    if (!values.apply || !values.manifest) throw new ProvisionError(usage);
    const result = await runProvision({
      manifestPath: values.manifest,
      extendFrom: values['extend-from'],
      recoveryPath: values['recover-from'],
    });
    console.log(JSON.stringify(result));
  } catch (error) {
    const message = error instanceof ProvisionError ? error.message : error.code?.startsWith('ERR_PARSE_ARGS') ? usage :
      'Provisioning failed. Keep the private manifest and staging for resumption.';
    console.error(message);
    process.exitCode = 1;
  }
}
