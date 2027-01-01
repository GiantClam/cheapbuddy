import assert from 'node:assert/strict';
import test from 'node:test';
import { applyPromotion } from '../scripts/prepare-recharge-promotion.mjs';

const clock = () => Date.parse('2027-01-02T00:00:00+08:00');
const endsAt = '2027-01-04T00:00:00+08:00';

function config() {
  return {
    enabled: true, balance_disabled: false, balance_usd_to_cny_rate: 6.5,
    recharge_bonus_mode: 'bonus', recharge_bonus_tiers: [], recharge_bonus_ends_at: '',
    recharge_tiers: [{ id: 'trial', order_type: 'balance', prices: { CNY: 3, USD: 0.46 }, credited_balance: 0.46153846 }],
  };
}

test('promotion rollout stops before writing when the backend does not expose a cutoff', async () => {
  const { recharge_bonus_ends_at: _, ...olderConfig } = config();
  const writes = [];
  await assert.rejects(applyPromotion(async (method, data) => {
    if (method === 'PUT') writes.push(data);
    return olderConfig;
  }, () => assert.fail('unexpected backup'), clock), /does not advertise/);
  assert.deepEqual(writes, []);
});

test('promotion rollout never submits bonus tiers until the backend reads back the cutoff', async () => {
  const before = config();
  const writes = [];
  await assert.rejects(applyPromotion(async (method, data) => {
    if (method === 'PUT') writes.push(data);
    return before;
  }, () => {}, clock), /did not retain the cutoff/);
  assert.deepEqual(writes, [{ recharge_bonus_ends_at: endsAt }]);
});

test('promotion rollout backs up the original settings and verifies activation after the cutoff is saved', async () => {
  const live = config();
  const writes = [];
  let backup;
  await applyPromotion(async (method, data) => {
    if (method === 'PUT') {
      writes.push(data);
      Object.assign(live, data);
    }
    return structuredClone(live);
  }, (snapshot) => { backup = snapshot; }, clock);
  assert.equal(backup.recharge_tiers[0].prices.CNY, 3);
  assert.deepEqual(writes[0], { recharge_bonus_ends_at: endsAt });
  assert.deepEqual(writes[1].recharge_bonus_tiers, [{ min_amount: 0, bonus_percent: 10 }]);
  assert.equal(live.recharge_tiers[0].prices.CNY, 9.9);
});

test('promotion rollout stops at the cutoff even if it began before the deadline', async () => {
  const live = config();
  const writes = [];
  let now = clock();
  await assert.rejects(applyPromotion(async (method, data) => {
    if (method === 'PUT') {
      writes.push(data);
      Object.assign(live, data);
      now = Date.parse(endsAt);
    }
    return structuredClone(live);
  }, () => {}, () => now), /cutoff has passed/);
  assert.deepEqual(writes, [{ recharge_bonus_ends_at: endsAt }]);
});
