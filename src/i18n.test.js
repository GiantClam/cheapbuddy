import test from 'node:test';
import assert from 'node:assert/strict';
import { formatPublicationDate, getInitialLanguage, setStoredLanguage, translate } from './i18n.js';

test('only standard-group text models get the half-price offer in both languages', () => {
  for (const language of ['zh', 'en']) {
    const t = (key) => translate(language, key);
    const zh = language === 'zh';
    assert.match(t('heroTitle'), zh ? /一份余额/ : /one balance/i);
    assert.match(t('launchLabel'), zh ? /新模型上架/ : /new model/i);
    assert.match(t('launchExample'), zh ? /接入示例/ : /example/i);
    assert.match(t('priceUpdateLabel'), zh ? /折扣更新/ : /pricing|rate/i);
    assert.match(t('heliumGuideLink'), zh ? /介绍/ : /guide|about|overview/i);
    for (const copy of [
      t('homepagePromotionTitle') + ' ' + t('homepagePromotionDuration'),
      t('pricingLead'), t('officialPriceBilling'), t('priceNote'), t('homeDescription'), t('homepagePromotionSalePrices'),
    ]) {
      assert.match(copy, zh ? /常规组文本模型/ : /text models/i);
      assert.doesNotMatch(copy, /sub2api|pptoken/i);
      if (!zh) assert.match(copy, /standard group/i);
      assert.match(copy, zh ? /官网参考价 5 折/ : /50% of official reference (?:prices|rates)/i);
      assert.match(copy, zh ? /GPT 特价组/ : /GPT special group/i);
      assert.match(copy, zh ? /图片.*视频.*不变/ : /image.*video.*unchanged/i);
      assert.doesNotMatch(copy, /全(?:部)?模型|所有模型|all models|every model|6 折|60%|40%/i);
    }
    assert.match(t('homepagePromotionDuration'), zh ? /不变|沿用/ : /unchanged|keep/i);
    assert.equal(t('homepagePromotionSavings'), '50%');
    assert.equal(t('homepagePromotionSaleDiscount'), zh ? '5 折' : '50%');
    assert.equal(t('gptPromotionDiscount'), zh ? '1 折' : '10%');
    assert.doesNotMatch(t('pricingComparisonNote'), /不承诺统一折扣|no universal discount/i);
    assert.match(t('inputOutput'), zh ? /百万 Token/ : /1M tokens/);
    for (const key of ['usageExample', 'modelGroupShared', 'retailModelPrice', 'sharedGroupPrice']) {
      assert.match(t(key), zh ? /文本模型/ : /text models/i);
      assert.doesNotMatch(t(key), /sub2api|pptoken/i);
      assert.match(t(key), zh ? /常规组/ : /standard group/i);
      assert.match(t(key), zh ? /5 折/ : /50%/);
    }
    assert.doesNotMatch(t('allModelsShared'), /全部模型|所有模型|all models/i);
    assert.match(t('pricingLead'), /\$0\.20/);
    assert.match(t('claudePricePolicy'), zh ? /官网参考价 5 折/ : /50% of official reference rates/i);
    assert.match(t('claudePricePolicy'), zh ? /缓存/ : /cache/i);
    assert.match(t('claudePricePolicy'), zh ? /协议/ : /protocol/i);
    assert.match(t('claudePricePolicy'), zh ? /常规组文本模型/ : /text models/i);
  }
});

test('GPT promotion copy scopes the discount and states its unstable availability', () => {
  for (const language of ['zh', 'en']) {
    for (const key of ['gptPromotionTitle', 'gptPromotionBadge', 'gptPromotionPrice', 'gptPromotionWarning', 'gptPromotionModels', 'gptPromotionAction', 'chooseModelGroup', 'modelGroupShared', 'modelGroupGptPromo', 'sharedGroupPrice']) {
      assert.notEqual(translate(language, key), key);
    }
    const warning = translate(language, 'gptPromotionWarning');
    assert.match(warning, /不稳定|unstable/i);
    assert.match(warning, /便宜|cheap/i);
    const scope = translate(language, 'gptPromotionModels');
    for (const id of ['gpt-6-astra', 'gpt-6.2-astra', 'gpt-6.2-sol', 'gpt-6.3-astra']) assert.ok(scope.includes(id));
    assert.doesNotMatch(translate(language, 'gptPromotionTitle'), /全模型|all models/i);
    assert.match(translate(language, 'officialPriceBilling'), /1 折|10%/);
  }
});

test('publication dates preserve their calendar day independently of the browser timezone', () => {
  assert.equal(formatPublicationDate('2026-11-05', 'zh'), '2026年11月5日');
  assert.equal(formatPublicationDate('2026-11-05', 'en'), 'Nov 5, 2026');
});

function installBrowserFixture(t, { storedLanguage = 'zh', hasLocale = true } = {}) {
  let stored = storedLanguage;
  const locale = { content: 'zh_CN', setAttribute: (name, value) => { locale[name] = value; } };
  const window = { localStorage: {
    getItem: () => stored,
    setItem: (key, value) => { stored = value; },
  } };
  const document = {
    documentElement: { lang: 'zh-CN' },
    querySelector: (selector) => hasLocale && selector === 'meta[property="og:locale"]' ? locale : null,
  };
  for (const [name, value] of Object.entries({ window, document })) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true });
    t.after(() => {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    });
  }
  return { document, locale, window };
}

test('English selection updates HTML and Open Graph language together', (t) => {
  const { document, locale, window } = installBrowserFixture(t);
  setStoredLanguage('en');
  assert.equal(document.documentElement.lang, 'en');
  assert.equal(locale.content, 'en_US');
  assert.equal(window.localStorage.getItem('cheapbuddy_language'), 'en');
});

test('switching back to Chinese restores the Open Graph locale', (t) => {
  const { document, locale, window } = installBrowserFixture(t);
  setStoredLanguage('en');
  assert.equal(locale.content, 'en_US');
  setStoredLanguage('zh');
  assert.equal(document.documentElement.lang, 'zh-CN');
  assert.equal(locale.content, 'zh_CN');
  assert.equal(window.localStorage.getItem('cheapbuddy_language'), 'zh');
});

test('reload initialization replaces the HTML default with the stored English locale', (t) => {
  const { document, locale } = installBrowserFixture(t, { storedLanguage: 'en' });
  setStoredLanguage(getInitialLanguage());
  assert.equal(document.documentElement.lang, 'en');
  assert.equal(locale.content, 'en_US');
});

test('language selection remains usable on a page without Open Graph metadata', (t) => {
  const { document } = installBrowserFixture(t, { hasLocale: false });
  assert.doesNotThrow(() => setStoredLanguage('en'));
  assert.equal(document.documentElement.lang, 'en');
});

test('model and generator copy explains shared credentials and alternative protocols in both languages', () => {
  for (const language of ['zh', 'en']) {
    for (const key of ['sharedModelAccess', 'claudeProtocolSupport', 'chooseAccessProtocol', 'protocol_anthropic', 'protocol_openai-compatible', 'officialModelPrice', 'retailModelPrice', 'claudePricePolicy', 'modelAccessRestrictions', 'modelGroupSelectionRequired', 'openCodeCompatibilityNote']) {
      assert.notEqual(translate(language, key), key);
    }
    assert.match(translate(language, 'claudePricePolicy'), /分组|group/i);
    assert.match(translate(language, 'claudeProtocolSupport'), /Anthropic.*OpenAI-compatible/);
    for (const key of ['claudeProtocolSupport', 'claudePricePolicy']) {
      assert.doesNotMatch(translate(language, key), /sub2api|pptoken/i);
    }
    const sharedAccess = translate(language, 'sharedModelAccess');
    assert.match(sharedAccess, /Claude/);
    assert.match(sharedAccess, /OpenAI/);
    assert.match(sharedAccess, /同一把|one CheapBuddy API key/);
    assert.doesNotMatch(sharedAccess, /分别|separate|Claude-group/);
    assert.doesNotMatch(translate(language, 'claudeModelInstruction', { model: 'claude-sonnet-5-5' }), /\{fastModel\}/);
    assert.match(translate(language, 'openCodeCompatibilityNote'), /provider.*npm.*options/);
  }
});

test('Claude Opus 5.5 campaign copy is complete in both languages', () => {
  const expected = {
    zh: {
      campaignTitle: 'Claude Opus 5.5 · 限时 15 天',
      campaignSavingsLabel: '立省',
      campaignSavings: '70%',
      campaignSaleRate: '活动价',
      campaignSaleDiscount: '3 折',
      campaignSalePrices: '输入 {input}/M · 输出 {output}/M',
      campaignRegularRate: '官网价',
      campaignRegularDiscount: '原价',
      campaignRegularPrices: '输入 {input}/M · 输出 {output}/M',
      campaignDuration: 'Claude Opus 5.5 系列享受活动价 · 至 {end}（北京时间）',
      campaignModelBadge: '限时 3 折',
      campaignCustomerPrice: '活动价（官网价 3 折）',
    },
    en: {
      campaignTitle: 'Claude Opus 5.5 · 15 days only',
      campaignSavingsLabel: 'SAVE',
      campaignSavings: '70%',
      campaignSaleRate: 'Campaign rate',
      campaignSaleDiscount: '30%',
      campaignSalePrices: 'Input {input}/M · output {output}/M',
      campaignRegularRate: 'Official rate',
      campaignRegularDiscount: 'List',
      campaignRegularPrices: 'Input {input}/M · output {output}/M',
      campaignDuration: 'Claude Opus 5.5 models receive this rate · Ends {end} China Standard Time',
      campaignModelBadge: '30% for 15 days',
      campaignCustomerPrice: 'Campaign rate (30% of official)',
    },
  };
  for (const [language, messages] of Object.entries(expected)) {
    for (const [key, value] of Object.entries(messages)) assert.equal(translate(language, key), value);
  }
});
