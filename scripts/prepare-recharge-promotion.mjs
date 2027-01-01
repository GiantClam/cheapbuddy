import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const trialCNY = 9.9;
const bonusTiers = [{ min_amount: 0, bonus_percent: 10 }];
const bonusEndsAt = '2027-01-04T00:00:00+08:00';

export function prepareUpdate(config) {
  const { balance_usd_to_cny_rate: rate, recharge_tiers: tiers, recharge_bonus_tiers: currentBonus } = config;
  if (!config.enabled || config.balance_disabled || !Number.isFinite(rate) || rate <= 0) {
    throw new Error('This update requires enabled balance recharge with a USD settlement rate.');
  }
  if (currentBonus?.length && (config.recharge_bonus_mode !== 'bonus' || currentBonus.length !== 1 ||
    currentBonus[0].min_amount !== 0 || currentBonus[0].bonus_percent !== 10 ||
    Date.parse(config.recharge_bonus_ends_at) !== Date.parse(bonusEndsAt))) {
    throw new Error('A different recharge promotion is active. Review its rules before replacing it.');
  }

  const trial = Array.isArray(tiers) ? tiers.find((tier) => tier.id === 'trial') : undefined;
  if (trial?.order_type !== 'balance' || ![3, trialCNY].includes(trial.prices?.CNY) || !(trial.prices.USD > 0)) {
    throw new Error('Expected an existing CNY/USD balance tier with ID trial.');
  }
  const baseUSD = trialCNY / rate;
  const fixedCredit = Number(baseUSD.toFixed(8));
  const prices = { CNY: trialCNY, USD: Number(baseUSD.toFixed(2)) };
  if (Object.values(prices).some((amount) => !(amount > 0) || amount < (config.min_amount || 0) ||
    (config.max_amount > 0 && amount > config.max_amount))) {
    throw new Error('The new trial tier is outside the configured recharge range.');
  }

  return {
    recharge_tiers: tiers.map((tier) => tier.id === 'trial' ? { ...tier, prices: { ...tier.prices, ...prices }, credited_balance: fixedCredit } : tier),
    recharge_bonus_mode: 'bonus',
    recharge_bonus_tiers: bonusTiers,
    recharge_bonus_ends_at: bonusEndsAt,
  };
}

export async function applyPromotion(send, saveBackup, clock = Date.now) {
  const deadline = Date.parse(bonusEndsAt);
  if (clock() >= deadline) throw new Error('This recharge promotion has already ended.');
  const before = await send('GET');
  if (!Object.hasOwn(before, 'recharge_bonus_ends_at')) {
    throw new Error('The payment backend does not advertise support for a recharge cutoff.');
  }
  const update = prepareUpdate(before);
  await saveBackup({
    recharge_tiers: before.recharge_tiers,
    recharge_bonus_mode: before.recharge_bonus_mode,
    recharge_bonus_tiers: before.recharge_bonus_tiers ?? [],
    recharge_bonus_ends_at: before.recharge_bonus_ends_at,
  });
  // Set and read back the deadline before any request enables bonus tiers.
  await send('PUT', { recharge_bonus_ends_at: bonusEndsAt });
  const staged = await send('GET');
  if (Date.parse(staged.recharge_bonus_ends_at) !== deadline) {
    throw new Error('The backend did not retain the cutoff. Bonus tiers were not submitted.');
  }
  const stagedUpdate = prepareUpdate(staged);
  if (!isDeepStrictEqual(update, stagedUpdate)) throw new Error('Recharge pricing changed during rollout. Review the current settings before continuing.');
  if (clock() >= deadline) throw new Error('The cutoff has passed. Bonus tiers were not submitted.');
  const activation = {
    recharge_tiers: stagedUpdate.recharge_tiers,
    recharge_bonus_mode: stagedUpdate.recharge_bonus_mode,
    recharge_bonus_tiers: stagedUpdate.recharge_bonus_tiers,
  };
  await send('PUT', activation);
  const after = await send('GET');
  if (Date.parse(after.recharge_bonus_ends_at) !== deadline ||
      !Object.entries(activation).every(([key, value]) => isDeepStrictEqual(value, after[key]))) {
    throw new Error('The backend did not confirm the promotion settings. Check the live configuration against the saved backup.');
  }
}

function adminRequest(origin, key) {
  const url = new URL(origin);
  if (url.protocol !== 'https:' || url.username || url.password || !key?.trim()) {
    throw new Error('Use an HTTPS admin origin and supply SUB2API_ADMIN_API_KEY.');
  }
  const path = new URL('/api/v1/admin/payment/config', url.origin);
  return async (method, data) => {
    const response = await fetch(path, {
      method, redirect: 'error', signal: AbortSignal.timeout(10_000),
      headers: { 'x-api-key': key.trim(), 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      body: data && JSON.stringify(data),
    });
    if (!response.ok) throw new Error(`Payment configuration ${method} failed (${response.status}).`);
    const result = await response.json();
    if (result.code !== 0 || !result.data) throw new Error(`Payment configuration ${method} was not confirmed.`);
    return result.data;
  };
}

function saveJSON(path, data) {
  return writeFile(path, `${JSON.stringify(data, null, 2)}\n`, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
}

async function main() {
  const [command, next, backupPath] = process.argv.slice(2);
  if (command === '--apply') {
    if (!next || !backupPath) throw new Error('Usage: prepare-recharge-promotion.mjs --apply <admin-https-origin> <backup.json>');
    await applyPromotion(adminRequest(next, process.env.SUB2API_ADMIN_API_KEY), (backup) => saveJSON(backupPath, backup));
    console.log('The payment backend confirmed the promotion and its cutoff.');
    return;
  }
  if (!command || !next) throw new Error('Usage: prepare-recharge-promotion.mjs <admin-payment-config.json> <update.json>');
  const response = JSON.parse(await readFile(command, 'utf8'));
  await saveJSON(next, prepareUpdate(response.data ?? response));
  console.log('Prepared a review payload. Use --apply after deploying the cutoff-aware backend and checking the payment method limits.');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    await main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
