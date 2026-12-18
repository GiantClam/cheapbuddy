export { ContactImage, Steps, Faq, useInitialAnchor, officialPlans, officialPro } from './ui.jsx';
import { Icon } from './shared.jsx';
import { checkoutUrl, priceText } from './plans.js';
import './selection.css';

export function Purchase({ plan }) {
  return <div className="purchase" data-plan={plan.id}>
    <div aria-live="polite" aria-atomic="true">
      <small>合计 · 1 个月 · 手续费 ¥0</small>
      <strong>{priceText(plan)}</strong>
    </div>
    <a href={checkoutUrl(plan)} className="btn primary">立即购买 <Icon name="arrow" /></a>
  </div>;
}
