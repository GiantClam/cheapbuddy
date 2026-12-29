// The login fragment is an operation, never an arbitrary return address.
export function creationLogin(hash) {
  const match = /^#create-login\?lang=(zh|en)$/.exec(hash);
  return match ? { lang: match[1], href: '/create/?lang=' + match[1] } : null;
}
