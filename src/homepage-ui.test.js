import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { transformWithOxc } from 'vite';
import { translate } from './i18n.js';
import { getHomepageModels, localizeModels, modelCatalog } from './models.js';

const source = readFileSync(new URL('./main.jsx', import.meta.url), 'utf8');

// Render the real homepage sections without running the browser entry point.
async function loadSection(name) {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `Missing section: ${name}`);
  const end = source.indexOf('\n}', start) + 2;
  const { code } = await transformWithOxc(source.slice(start, end), 'main.jsx', { jsx: { runtime: 'classic' } });
  return vm.runInNewContext(`${code}\n${name}`, { React, Icon: () => null, ModelMark: () => null });
}

test('the homepage headline describes the shared balance and uses the live catalog count', async () => {
  const HeroCopy = await loadSection('HeroCopy');
  for (const language of ['zh', 'en']) {
    const t = (key, values) => translate(language, key, values);
    const html = renderToStaticMarkup(React.createElement(HeroCopy, { t, count: 42 }));
    assert.match(html, /<h1>.*(?:余额|balance).*42.*(?:模型|models).*<\/h1>/i);
    assert.doesNotMatch(html, /Helium|Sub2API|GPT|折|50%/);
    assert.ok(html.includes(t('generateConfig')));
    assert.ok(html.includes('href="#models"'));
  }
});

test('model launch, standard rates and GPT promotion have independent homepage slots', async () => {
  const HomeOffers = await loadSection('HomeOffers');
  for (const language of ['zh', 'en']) {
    const t = (key, values) => translate(language, key, values);
    const helium = localizeModels(modelCatalog, language).find(model => model.id === 'gemini-helium');
    for (const showModel of [true, false]) {
      for (const standard of [true, false]) {
        for (const gpt of [true, false]) {
          const html = renderToStaticMarkup(React.createElement(HomeOffers, {
            t, language, launchModel: showModel ? helium : null,
            homepagePromotion: { active: standard }, gptPromotion: { active: gpt },
          }));
          const links = html.match(/<a [^>]*>.*?<\/a>/g) || [];
          const launch = links.find(link => link.includes('href="/blog/gemini-helium"'));
          const price = links.find(link => link.includes('href="#pricing"'));
          assert.equal(!!launch, showModel);
          assert.equal(!!price, standard);
          if (launch) {
            assert.match(launch, /Gemini Helium/);
            assert.doesNotMatch(launch, /5 折|50%|Sub2API/);
            assert.ok(launch.includes(t('launchExample')));
          }
          if (price) {
            assert.match(price, /Sub2API (文本模型常规组|text.*standard group)/i);
            assert.match(price, /官网参考价.*5 折|50%.*list price/i);
            assert.ok(price.includes(t('homepagePromotionDuration')));
            assert.doesNotMatch(price, /全(?:部)?模型|所有模型|all models|every model/i);
          }
          assert.equal(html.includes(t('gptPromotionAction')), gpt);
          assert.equal(html.includes(t('gptPromotionWarning')), gpt);
        }
      }
    }
  }
});

test('standard examples lead with Helium and only show complete retail token prices', async () => {
  const UsageExamples = await loadSection('UsageExamples');
  const text = { modality: 'text', input: '$1.50', output: '$7.50', retailInput: '$0.75', retailOutput: '$3.75', retailPriceUnit: 'standard unit' };
  const models = [
    { ...text, id: 'incomplete', retailOutput: undefined },
    { ...text, id: 'media', modality: 'image' },
    { ...text, id: 'video', modality: 'video' },
    { ...text, id: 'hidden', showPricing: false },
    { ...text, id: 'gpt-promo-model', campaignInput: '$0.15', campaignOutput: '$0.75', showInUsageExample: true },
    ...Array.from({ length: 7 }, (_, i) => ({ ...text, id: `other-${i}`, showInUsageExample: true })),
    { ...text, id: 'gemini-helium' },
  ];
  const t = (key) => translate('en', key);
  const html = renderToStaticMarkup(React.createElement(UsageExamples, { models, t }));
  assert.equal(html.match(/class="usage-row"/g).length, 7);
  assert.match(html, /gemini-helium.*standard unit.*\$0\.75 \/ \$3\.75.*gpt-promo-model/);
  assert.doesNotMatch(html, /\$1\.50|\$7\.50|\$0\.15/);
  assert.equal(renderToStaticMarkup(React.createElement(UsageExamples, { models: models.slice(0, 4), t })), '');
});

test('localized Helium examples show the actual standard prices with their source', async () => {
  const UsageExamples = await loadSection('UsageExamples');
  for (const language of ['zh', 'en']) {
    const models = getHomepageModels(localizeModels(modelCatalog, language));
    const helium = models.find(({ id }) => id === 'gemini-helium');
    const t = (key, values) => translate(language, key, values);
    const html = renderToStaticMarkup(React.createElement(UsageExamples, { models, t }));
    const first = html.split('class="usage-row"')[1];
    assert.match(first, /gemini-helium/);
    assert.match(first, /\$0\.75 \/ \$3\.75/);
    assert.ok(first.includes(`href="${helium.priceSourceUrl}"`));
    assert.ok(first.includes(t('modelPriceSource', { model: helium.id })));
    assert.ok(first.includes(helium.retailPriceUnit));
  }
});

test('homepage links to the group invitation in both languages and keeps the support QR separate', async () => {
  const FooterContact = await loadSection('FooterContact');
  for (const language of ['zh', 'en']) {
    const t = (key) => translate(language, key);
    const html = renderToStaticMarkup(React.createElement(FooterContact, { t }));
    assert.ok(html.includes(language === 'zh' ? '扫码加入微信群' : 'Join our WeChat group'));
    assert.match(html, /<a [^>]*href="\/wechat-group-qr\.png"[^>]*><img [^>]*src="\/wechat-group-qr\.png"/);
    assert.match(html, language === 'zh' ? /alt="[^"]*微信群[^"]*"/ : /alt="[^"]*WeChat group[^"]*"/);
  }
  assert.ok(source.includes('<FooterContact t={t} />'));
  assert.doesNotMatch(source, /wechat-contact-qr\.png/);
  const group = readFileSync(new URL('../public/wechat-group-qr.png', import.meta.url));
  assert.equal(group.readUInt32BE(16), group.readUInt32BE(20));
  assert.ok(!group.equals(readFileSync(new URL('../public/wechat-contact-qr.png', import.meta.url))));
});

test('the footer X action and handle are a single direct profile link in both languages', async () => {
  const FooterContact = await loadSection('FooterContact');
  for (const language of ['zh', 'en']) {
    const t = (key) => translate(language, key);
    const html = renderToStaticMarkup(React.createElement(FooterContact, { t }));
    const links = html.match(/<a [^>]*href="https:\/\/x\.com\/dennis_huangbei"[^>]*>.*?<\/a>/g);
    assert.equal(links?.length, 1);
    assert.match(links[0], /target="_blank"/);
    assert.match(links[0], /rel="noopener noreferrer"/);
    assert.ok(links[0].includes(language === 'zh' ? '访问 X 主页' : 'View X profile'));
    assert.match(links[0], />@dennis_huangbei</);
  }
});
