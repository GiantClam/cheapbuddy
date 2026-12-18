// The login screen can only return to a known first-party subscription page.
// Never pass a URL, a payment credential, or an amount through the auth flow.
export function subscriptionLogin(hash) {
  const prefix = '#topup-login?';
  if (!hash.startsWith(prefix)) return null;
  const input = new URLSearchParams(hash.slice(prefix.length));
  const view = input.get('view');
  if (input.getAll('view').length !== 1 || (view !== 'checkout' && view !== 'orders')) return null;
  const lang = input.get('lang') === 'en' ? 'en' : 'zh';
  const query = new URLSearchParams({ lang });
  const rules = view === 'checkout'
    ? { plan: /^(plus|pro100|pro200|pro500)$/, attempt: /^[0-9a-f]{32}$/ }
    : { id: /^[1-9][0-9]{0,15}$/, page: /^[1-9][0-9]{0,8}$/ };
  for (const [key, pattern] of Object.entries(rules)) {
    const values = input.getAll(key);
    if (!values.length) continue;
    if (values.length !== 1 || !pattern.test(values[0])) return null;
    query.set(key, values[0]);
  }
  if (view === 'checkout' && !query.has('plan')) return null;
  return { lang, href: '/topup/' + view + '/?' + query };
}
