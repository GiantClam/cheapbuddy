export function mountStripePaymentElement(container, { publishableKey, clientSecret, language, onReady, onLoadError }) {
  let active = true;
  let element;

  async function mount() {
    const { loadStripe } = await import('@stripe/stripe-js/pure');
    if (!active) return;
    const stripe = await loadStripe(publishableKey, { locale: language === 'zh' ? 'zh' : 'en' });
    if (!active) return;
    if (!stripe) throw new Error('Stripe unavailable');

    const elements = stripe.elements({
      clientSecret,
      appearance: { theme: 'night', variables: { colorPrimary: '#47f6ac', colorBackground: '#102235', borderRadius: '10px' } },
    });
    element = elements.create('payment', { layout: 'tabs' });
    element.on('ready', () => { if (active) onReady({ stripe, elements }); });
    element.on('loaderror', () => { if (active) onLoadError(); });
    element.mount(container);
  }

  mount().catch(() => { if (active) onLoadError(); });
  return () => {
    active = false;
    element?.destroy();
  };
}

export function getStripeReturnUrl(value, origin, clientSecret) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value, origin);
    if (url.origin !== origin || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    for (const name of url.searchParams.keys()) {
      if (/^(payment_intent_)?client_secret$/i.test(name)) return null;
    }
    if (clientSecret && decodeURIComponent(url.href).includes(clientSecret)) return null;
    return url.href;
  } catch {
    return null;
  }
}

export async function confirmStripePayment({ stripe, elements }, returnUrl) {
  try {
    const result = await stripe.confirmPayment({
      elements,
      confirmParams: { return_url: returnUrl },
      redirect: 'if_required',
    });
    if (result?.error?.type === 'validation_error') return 'retry';
  } catch {
    // A failed request can still reach Stripe. Verify the order before another attempt.
  }
  return 'verify';
}
