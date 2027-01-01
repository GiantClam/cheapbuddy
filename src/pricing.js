import { selectPaymentType } from './payment.js';
import { GPT_PROMO_MODEL_IDS } from './key-groups.js';

export const GPT_PROMOTION = Object.freeze({
  id: 'gpt-one-tenth-2026-12',
  modelIds: GPT_PROMO_MODEL_IDS,
  startAt: '2026-12-10T00:00:00+08:00',
  multiplier: 0.1,
  savingsPercent: 90,
});

export function getGptPromotionState(now = new Date()) {
  const timestamp = now instanceof Date ? now.getTime() : Date.parse(now);
  return {
    ...GPT_PROMOTION,
    active: Number.isFinite(timestamp) && timestamp >= Date.parse(GPT_PROMOTION.startAt),
  };
}

export const MODEL_CAMPAIGN = Object.freeze({
  id: 'claude-opus-5-5-three-tenths-2026-10',
  modelId: 'claude-opus-5-5',
  modelIds: Object.freeze(['claude-opus-5-5', 'claude-opus-5-5-MAX']),
  startAt: '2026-10-28T15:00:00+08:00',
  endAt: '2026-11-12T15:00:00+08:00',
  multiplier: 0.3,
  savingsPercent: 70,
});

export function getModelCampaignState(now = new Date()) {
  const timestamp = now instanceof Date ? now.getTime() : Date.parse(now);
  const startsAt = Date.parse(MODEL_CAMPAIGN.startAt);
  const endsAt = Date.parse(MODEL_CAMPAIGN.endAt);
  return {
    ...MODEL_CAMPAIGN,
    active: Number.isFinite(timestamp) && timestamp >= startsAt && timestamp < endsAt,
  };
}

export function getNextModelCampaignBoundaryDelay(now = new Date()) {
  const timestamp = now instanceof Date ? now.getTime() : Date.parse(now);
  if (!Number.isFinite(timestamp)) return null;
  const nextDelay = [MODEL_CAMPAIGN.startAt, MODEL_CAMPAIGN.endAt]
    .map((value) => Date.parse(value) - timestamp)
    .filter((delay) => delay > 0)
    .sort((left, right) => left - right)[0];
  return nextDelay ?? null;
}

export const HOMEPAGE_PROMOTION = Object.freeze({
  id: 'gemini-helium-half-price-2026-12',
  startAt: '2026-12-21T00:00:00+08:00',
  endAt: '2099-12-31T23:59:59+08:00',
  multiplier: 0.5,
  savingsPercent: 50,
});

export function getHomepagePromotionState(now = new Date()) {
  const timestamp = now instanceof Date ? now.getTime() : Date.parse(now);
  const startsAt = Date.parse(HOMEPAGE_PROMOTION.startAt);
  const endsAt = Date.parse(HOMEPAGE_PROMOTION.endAt);
  return {
    ...HOMEPAGE_PROMOTION,
    active: Number.isFinite(timestamp) && timestamp >= startsAt && timestamp < endsAt,
  };
}

function scaleMoneyText(value, multiplier) {
  if (typeof value !== 'string' || !Number.isFinite(multiplier) || multiplier <= 0) return value;
  return value.replace(/([$¥])\s*(\d+(?:\.\d+)?)/g, (_match, currency, amount) => {
    const rounded = Math.round((Number(amount) * multiplier + Number.EPSILON) * 10000) / 10000;
    const [integer, fraction] = rounded.toFixed(4).split('.');
    return `${currency}${integer}.${fraction.replace(/0+$/, '').padEnd(2, '0')}`;
  });
}

export function applyModelCampaign(model, now = new Date()) {
  const gptPromotion = getGptPromotionState(now);
  const campaign = gptPromotion.active && gptPromotion.modelIds.includes(model?.id)
    ? gptPromotion
    : getModelCampaignState(now);
  if (!campaign.active || !campaign.modelIds.includes(model?.id)) return model;
  return {
    ...model,
    campaignActive: true,
    campaignId: campaign.id,
    campaignMultiplier: campaign.multiplier,
    campaignSavingsPercent: campaign.savingsPercent,
    campaignStartAt: campaign.startAt,
    campaignEndAt: 'endAt' in campaign ? campaign.endAt : undefined,
    campaignInput: scaleMoneyText(model.input, campaign.multiplier),
    campaignOutput: scaleMoneyText(model.output, campaign.multiplier),
    campaignPriceUnit: scaleMoneyText(model.priceUnit, campaign.multiplier),
  };
}

// Public promotional examples. Authenticated purchase offers and amounts come
// from checkout-info; these examples are never submitted as order prices.
export const pricingPlans = [
  {
    id: 'trial',
    name: '体验包',
    nameKey: 'planTrial',
    amount: 9.9,
    description: '先试一轮，再决定长期使用',
    descriptionKey: 'planTrialDescription',
  },
  {
    id: 'standard',
    name: '标准包',
    nameKey: 'planStandard',
    amount: 15,
    description: '日常 WorkBuddy 使用',
    descriptionKey: 'planStandardDescription',
    tag: '最常用',
    tagKey: 'planStandardTag',
    featured: true,
  },
  {
    id: 'regular',
    name: '常用包',
    nameKey: 'planRegular',
    amount: 30,
    description: '适合持续使用多个模型',
    descriptionKey: 'planRegularDescription',
    tag: '推荐',
    tagKey: 'planRegularTag',
  },
  {
    id: 'heavy',
    name: '重度包',
    nameKey: 'planHeavy',
    amount: 90,
    description: '长上下文与 Agent 任务',
    descriptionKey: 'planHeavyDescription',
    tag: '重度使用',
    tagKey: 'planHeavyTag',
  },
  {
    id: 'team',
    name: '团队包',
    nameKey: 'planTeam',
    amount: 150,
    description: '多设备、多模型共用',
    descriptionKey: 'planTeamDescription',
    tag: '大额充值',
    tagKey: 'planTeamTag',
  },
];

export function getRechargeBonusEndsAt(settings) {
  const endsAt = Date.parse(settings?.recharge_bonus_ends_at);
  return Number.isFinite(endsAt) ? endsAt : null;
}

export function getPublicRechargeBonusPercent(settings, now = Date.now()) {
  const percent = settings?.recharge_bonus_percent;
  const endsAt = getRechargeBonusEndsAt(settings);
  if (endsAt !== null && now >= endsAt) return 0;
  return Number.isFinite(percent) && percent > 0 && percent <= 1000 ? percent : 0;
}

export const defaultPricingPlan = pricingPlans.find((plan) => plan.featured) || pricingPlans[0];

export function getModelRetailPricing(model) {
  if (model.modality !== 'text' || model.priceStatus !== 'verified' ||
      !Number.isFinite(model.priceMultiplier) || model.priceMultiplier <= 0) return null;
  return {
    input: scaleMoneyText(model.input, model.priceMultiplier),
    output: scaleMoneyText(model.output, model.priceMultiplier),
    priceUnit: scaleMoneyText(model.priceUnit, model.priceMultiplier),
  };
}

function getRechargeBonusPercent(checkout, option) {
  if (checkout.recharge_bonus_mode !== 'bonus' || !Array.isArray(checkout.recharge_bonus_tiers)) return 0;
  const rate = checkout.balance_usd_to_cny_rate;
  const amount = option.currency === 'CNY' && Number.isFinite(rate) && rate > 0 ? option.amount / rate : option.amount;
  let matched;
  for (const tier of checkout.recharge_bonus_tiers) {
    if (Number.isFinite(tier?.min_amount) && tier.min_amount >= 0 && tier.min_amount <= amount + 1e-9 &&
      Number.isFinite(tier.bonus_percent) && tier.bonus_percent >= 0 && tier.bonus_percent <= 1000 &&
      (!matched || tier.min_amount > matched.min_amount)) matched = tier;
  }
  return matched?.bonus_percent ?? 0;
}

export function getCheckoutRechargePlans(checkout, language) {
  if (!checkout || checkout.balance_disabled || !Array.isArray(checkout.recharge_tiers)) return [];
  const currency = language === 'en' ? 'USD' : 'CNY';
  return checkout.recharge_tiers.flatMap((tier) => {
    if (!tier?.id || tier.order_type !== 'balance' || !Array.isArray(tier.payment_options)) return [];
    const isValidOption = (option) => option?.currency === currency && Number.isFinite(option.amount) && option.amount > 0 &&
      Number.isFinite(option.pay_amount) && option.pay_amount > 0 && Number.isFinite(option.credited_balance) && option.credited_balance >= 0;
    const allowedMethods = Object.fromEntries(Object.entries(checkout.methods || {}).filter(([type, method]) =>
      method?.currency === currency && tier.payment_options.some((option) => option?.payment_type === type && isValidOption(option))));
    const paymentType = selectPaymentType(allowedMethods, language);
    if (!paymentType) return [];
    const option = tier.payment_options.find((candidate) => candidate?.payment_type === paymentType && candidate.currency === currency);
    if (!isValidOption(option)) return [];
    return [{
      id: tier.id, name: tier.name, description: tier.description, featured: Boolean(tier.featured),
      amount: option.amount, payAmount: option.pay_amount, creditedBalance: option.credited_balance,
      paymentCurrency: currency, paymentType, bonusPercent: getRechargeBonusPercent(checkout, option),
    }];
  });
}
