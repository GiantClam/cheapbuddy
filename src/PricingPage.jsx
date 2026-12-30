import { useState } from 'react';
import { translate } from './i18n.js';
import { GPT_PROMOTION } from './pricing.js';
import { Icon, ModelMark, pricingPath } from './SiteLayout.jsx';
import './pricing-page.css';

export function pricingMetadata(language) {
  return {
    title: language === 'en' ? 'Model Pricing | CheapBuddy' : 'CheapBuddy Pricing | 模型价格',
    description: translate(language, 'pricingDescription'),
    path: pricingPath(language),
  };
}

function RateRow({ model, special, t }) {
  const input = special ? model.campaignInput : model.retailInput;
  const output = special ? model.campaignOutput : model.retailOutput;
  return <tr className={input.includes(' · ') ? 'rate-tiers' : undefined}>
    <th scope="row">
      <details>
        <summary><ModelMark model={model} /><span>{model.id}</span><Icon name="chevron" size={14} /></summary>
        <p>{special ? model.campaignPriceUnit : model.retailPriceUnit}</p>
      </details>
    </th>
    <td data-label={t('input')}>{input}</td>
    <td data-label={t('output')}>{output}</td>
  </tr>;
}

function RateTable({ models, special = false, t }) {
  const title = t(special ? 'modelGroupGptPromo' : 'modelGroupShared');
  return <section className="rate-group" id={special ? 'special' : 'standard'}>
    <div className="rate-heading">
      <h2>{title}</h2>
      <span>{t('pricingUnit')}</span>
    </div>
    {special && <p>{t('gptPromotionWarning')}</p>}
    <table aria-label={title + ' · ' + t('pricingUnit')}>
      <thead><tr>
        <th scope="col">{t('pricingModel')}</th>
        <th scope="col">{t('input')}</th>
        <th scope="col">{t('output')}</th>
      </tr></thead>
      <tbody>{models.map(model => <RateRow key={model.id} model={model} special={special} t={t} />)}</tbody>
    </table>
  </section>;
}

export function PricingPage({ models, t, children }) {
  const [search, setSearch] = useState('');
  const query = search.trim().toLowerCase();
  const standard = models.filter(model => model.modality === 'text' && model.showPricing !== false
    && model.retailInput && model.retailOutput
    && [model.id, model.short, model.vendor].some(value => value?.toLowerCase().includes(query)));
  const special = standard.filter(model => model.campaignId === GPT_PROMOTION.id && model.campaignInput && model.campaignOutput);

  return <div className="price-page section-wrap">
    <header className="price-intro">
      <div>
        <h1>{t('pricingPageTitle')}</h1>
        <p>{t('pricingHint')}</p>
      </div>
      <div className="price-links">
        {special.length > 0 && <a href="#special">{t('pricingSpecial')} ↓</a>}
        <a href="#pricing">{t('pricingRecharge')} ↓</a>
      </div>
    </header>
    <div className="price-tools">
      <input type="search" value={search} aria-label={t('pricingSearch')} placeholder={t('pricingSearch')}
        onChange={event => setSearch(event.target.value)} />
      <a href="/api-docs">{t('pricingMedia')} ↗</a>
    </div>
    {standard.length ? <RateTable models={standard} t={t} /> : <p role="status">{t('pricingEmpty')}</p>}
    {special.length > 0 && <RateTable models={special} special t={t} />}
    <section id="pricing">
      <h2>{t('pricingRecharge')}</h2>
      <p>{t('pricingLead')}</p>
      {children}
      <p className="pricing-footnote"><span className="pricing-footnote-dot" />{t('pricingFootnote')}</p>
    </section>
  </div>;
}
