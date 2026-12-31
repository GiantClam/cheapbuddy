import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { transformWithOxc } from 'vite';
import * as registration from './auth-registration.js';
import { languages, translate } from './i18n.js';
import { getHomepageModels, localizeModels, modelCatalog } from './models.js';
import { ATTEMPT_LIMIT, CAMPAIGN_END, CAMPAIGN_PATH, PRIZE_TOTAL } from '../new-year/config.mjs';

const source = readFileSync(new URL('./main.jsx', import.meta.url), 'utf8');

// Render navigation without starting either application or making account requests.
async function loadLayout() {
  const layout = readFileSync(new URL('./SiteLayout.jsx', import.meta.url), 'utf8');
  const { code } = await transformWithOxc(layout.replace(/^import .*$/gm, '').replace(/^export /gm, ''),
    'SiteLayout.jsx', { jsx: { runtime: 'classic' } });
  return vm.runInNewContext(`${code}\n({ SiteHeader, SiteFooter, FooterContact, pricingLanguageFromPath })`, {
    React, useState: React.useState, useEffect: React.useEffect, languages, translate,
  });
}

test('pricing links keep the invitation and match the locale of the static document', async () => {
  const { SiteHeader, pricingLanguageFromPath } = await loadLayout();
  for (const [language, path] of [['zh', '/pricing'], ['en', '/en/pricing']]) {
    for (const suffix of ['', '/', '/index.html']) assert.equal(pricingLanguageFromPath(path + suffix), language);
    const header = renderToStaticMarkup(React.createElement(SiteHeader, { language, pricing: true, referralCode: 'ABCD2345' }));
    assert.ok(header.includes(`href="${path}?aff=ABCD2345" aria-current="page"`));
    assert.ok(header.includes('href="/#models"'));
  }
  for (const path of ['/', '/pricing/missing', '/blog/pricing']) assert.equal(pricingLanguageFromPath(path), undefined);
});

test('home and subscriptions share navigation and footer with working home section links', async () => {
  const { SiteHeader, SiteFooter } = await loadLayout();
  for (const language of ['zh', 'en']) {
    const t = key => translate(language, key);
    for (const home of [true, false]) {
      const props = { language, home };
      const header = renderToStaticMarkup(React.createElement(SiteHeader, props));
      const footer = renderToStaticMarkup(React.createElement(SiteFooter, props));
      const prefix = home ? '' : '/';
      for (const id of ['models', 'how', 'guide']) assert.ok(header.includes(`href="${prefix}#${id}"`));
      assert.ok(header.includes(`href="${language === 'en' ? '/en/pricing' : '/pricing'}"`));
      for (const id of ['models', 'guide']) assert.ok(footer.includes(`href="${prefix}#${id}"`));
      for (const html of [header, footer]) {
        assert.ok(html.includes(`href="${home ? '#top' : '/'}"`));
        for (const path of ['/blog', '/api-docs', '/comfyui', '/hypit']) assert.ok(html.includes(`href="${path}"`));
        assert.doesNotMatch(html, /topup\/demo|模拟体验/);
      }
      assert.equal(header.includes(`href="/topup/?lang=${language}"`), !home);
      assert.ok(header.includes(`href="/chat/?lang=${language}"`));
      assert.doesNotMatch(header, /href="\/create\//);
      assert.ok(header.includes(language === 'en' ? 'AI Chat' : 'AI 对话'));
      for (const key of ['authAction', 'generateConfig', 'announcements']) assert.ok(header.includes(t(key)));
      for (const key of ['footerNote', 'serviceStatus', 'joinWechatGroup']) assert.ok(footer.includes(t(key)));
    }
  }
});

test('the bilingual home navigation groups chat and creation without a subscription shortcut', async () => {
  const { SiteHeader } = await loadLayout();
  for (const language of ['zh', 'en']) {
    const header = renderToStaticMarkup(React.createElement(SiteHeader, { language, home: true, showCreation: true }));
    assert.doesNotMatch(header, /订阅代充|Subscriptions|\/topup\//);
    const group = header.match(/<details\b.*?<\/details>/)?.[0];
    assert.ok(group?.includes(language === 'zh' ? 'AI 对话与创作' : 'AI Chat &amp; Studio'));
    for (const path of ['chat', 'create']) {
      const link = `href="/${path}/?lang=${language}"`;
      assert.ok(group.includes(link));
      assert.equal(header.split(link).length, 2);
    }
  }
});

test('the footer groups links by task and keeps service information separate from navigation', async () => {
  const { SiteFooter } = await loadLayout();
  for (const language of ['zh', 'en']) {
    const t = key => translate(language, key);
    const html = renderToStaticMarkup(React.createElement(SiteFooter, { language }));
    const groups = [...html.matchAll(/<nav aria-labelledby="([^"]+)">(.*?)<\/nav>/g)];
    assert.equal(groups.length, 2);
    const titles = language === 'zh' ? ['快速入门', '开发者资源'] : ['Get started', 'Developers'];
    const paths = [['/#models', '/#guide', '/blog'], ['/api-docs', '/comfyui', '/hypit']];
    groups.forEach(([, id, content], index) => {
      assert.ok(content.includes(`id="${id}">${titles[index]}</h2>`));
      assert.deepEqual([...content.matchAll(/href="([^"]+)"/g)].map(match => match[1]), paths[index]);
      assert.doesNotMatch(content, /<button/);
    });
    assert.ok(html.includes(`>${t('contact')}</h2>`));
    assert.ok(html.includes(t('poweredBy')));
    assert.match(html, /© 2026 CheapBuddy/);
    assert.ok(html.slice(html.lastIndexOf('</nav>')).includes(t('serviceStatus')));
  }
});

// Render the real homepage sections without running the browser entry point.
async function loadSection(name, context = {}) {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `Missing section: ${name}`);
  const end = source.indexOf('\n}', source.indexOf(') {', start)) + 2;
  const { code } = await transformWithOxc(source.slice(start, end), 'main.jsx', { jsx: { runtime: 'classic' } });
  return vm.runInNewContext(`${code}\n${name}`, { React, Icon: () => null, ModelMark: () => null, ...context });
}

test('registration highlights spam and links to the matching inbox only after a successful send', async () => {
  const AuthModal = await loadSection('AuthModal', registration);
  const render = (email, overrides = {}, language = 'zh') => renderToStaticMarkup(React.createElement(AuthModal, {
    authMode: 'register', authForm: { email, password: '' }, emailVerificationEnabled: true,
    verificationEmail: email.trim().toLowerCase(), verificationCode: '',
    t: (key, vars) => translate(language, key, vars), ...overrides,
  }));
  const sent = render('Demo@163.COM');
  assert.match(sent, /role="status"/);
  assert.match(sent, /查收/);
  assert.match(sent, /<strong>[^<]*垃圾邮件[^<]*<\/strong>/);
  assert.match(sent, /打开 163 邮箱/);
  assert.match(sent, /href="https:\/\/mail\.163\.com\/?" target="_blank" rel="noopener noreferrer"/);
  const english = render('reader@gmail.com', {}, 'en');
  assert.match(english, /Open Gmail/);
  assert.match(english, /<strong>[^<]*spam[^<]*<\/strong>/i);
  const custom = render('reader@company.test');
  assert.match(custom, /垃圾邮件/);
  assert.doesNotMatch(custom, /href=/);
  for (const props of [{ verificationEmail: '' }, { verificationEmail: 'old@126.com' },
    { authMode: 'login' }, { emailVerificationEnabled: false }]) {
    assert.doesNotMatch(render('reader@163.com', props), /垃圾邮件|href=/);
  }
});

test('the homepage links to New Year gifts only before Beijing midnight', async () => {
  const NewYearOffer = await loadSection('NewYearOffer', {
    ATTEMPT_LIMIT, CAMPAIGN_END, CAMPAIGN_PATH, PRIZE_TOTAL, paintCampaignBadge: () => {},
  });
  for (const language of ['zh', 'en']) {
    const t = (key, values) => translate(language, key, values);
    const render = offset => renderToStaticMarkup(React.createElement(NewYearOffer, { t, now: new Date(CAMPAIGN_END + offset) }));
    const html = render(-1);
    assert.ok(html.includes('href="/new-year/"'));
    assert.ok(html.includes(language === 'zh' ? '新年利是' : 'New Year Gifts'));
    assert.ok(html.includes('$1,000'));
    assert.equal(render(0), '');
    assert.equal(render(1), '');
  }
});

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
            assert.match(price, /常规组文本模型|standard group.*text models/i);
            assert.doesNotMatch(price, /sub2api|pptoken/i);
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

test('the Claude 5.6 offer links both model names to a bilingual guide while the launch is active', async () => {
  const HomeOffers = await loadSection('HomeOffers');
  for (const language of ['zh', 'en']) {
    const t = key => translate(language, key);
    const props = { t, language, homepagePromotion: { active: true }, gptPromotion: { active: true } };
    const html = renderToStaticMarkup(React.createElement(HomeOffers, { ...props, claudeLaunchActive: true }));
    const link = html.match(/<a [^>]*href="\/blog\/claude-5-6"[^>]*>.*?<\/a>/)?.[0] ?? '';
    assert.match(link, /Claude Opus 5\.6/);
    assert.match(link, /Claude Sonnet 5\.6/);
    assert.match(link, language === 'zh' ? /上线|上架/ : /live|new models/i);
    assert.doesNotMatch(link, /试用|preview/i);
    assert.doesNotMatch(link, /sub2api|pptoken/i);
    assert.doesNotMatch(renderToStaticMarkup(React.createElement(HomeOffers, props)), /claude-5-6/);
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
  const { FooterContact } = await loadLayout();
  for (const language of ['zh', 'en']) {
    const t = (key) => translate(language, key);
    const html = renderToStaticMarkup(React.createElement(FooterContact, { t }));
    assert.ok(html.includes(language === 'zh' ? '扫码加入微信群' : 'Join our WeChat group'));
    assert.match(html, /<a [^>]*href="\/wechat-group-qr\.png"[^>]*><img [^>]*src="\/wechat-group-qr\.png"/);
    assert.match(html, language === 'zh' ? /alt="[^"]*微信群[^"]*"/ : /alt="[^"]*WeChat group[^"]*"/);
  }
  assert.ok(source.includes('<SiteFooter '));
  assert.doesNotMatch(source, /wechat-contact-qr\.png/);
  const group = readFileSync(new URL('../public/wechat-group-qr.png', import.meta.url));
  assert.equal(group.readUInt32BE(16), group.readUInt32BE(20));
  assert.ok(!group.equals(readFileSync(new URL('../public/wechat-contact-qr.png', import.meta.url))));
});

test('the footer X action and handle are a single direct profile link in both languages', async () => {
  const { FooterContact } = await loadLayout();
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
