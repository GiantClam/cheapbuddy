export const CAMPAIGN_ID = 'new-year-2027';
export const ATTEMPT_LIMIT = 3;
export const WIN_PERCENT = 40;
export const PRIZE_TIERS = [
  { value: 1, count: 300 },
  { value: 5, count: 50 },
  { value: 20, count: 10 },
  { value: 50, count: 5 },
];
export const PRIZE_COUNT = PRIZE_TIERS.reduce((total, { count }) => total + count, 0);
export const PRIZE_TOTAL = PRIZE_TIERS.reduce((total, { value, count }) => total + value * count, 0);
export const CAMPAIGN_PATH = '/new-year/';
export const CAMPAIGN_END = Date.parse('2027-01-03T00:00:00+08:00');
export const WALLET_PATH = '/wallet/new-year/';
export const CAMPAIGN_LOGIN = '#new-year-login';

export const REDEEM_LIMIT = 3;
export const REDEEM_LOGIN = '#new-year-redeem=';
export const LEGACY_TIERS = PRIZE_TIERS.map(tier => tier.value === 1 ? { ...tier, count: 200 } : tier);
export const LEGACY_COUNT = LEGACY_TIERS.reduce((total, { count }) => total + count, 0);

export function newYearLogin(hash, now = Date.now()) {
  if (hash === CAMPAIGN_LOGIN && now < CAMPAIGN_END) return { mode: 'login', lang: 'zh', href: CAMPAIGN_PATH };
  const token = /^#new-year-redeem=([a-f0-9]{64})$/.exec(hash)?.[1];
  return token ? { mode: 'login', lang: 'zh', redeem: true, href: WALLET_PATH + '#redeem=' + token } : null;
}
