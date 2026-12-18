// A single plain address for a user-confirmed order. Never extract an address from an
// object, a sign-in link, a list or a display-name string.
const mailbox = /^[a-zA-Z0-9._%+'-]+$/;
const label = /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/;

export function targetEmail(value) {
  if (typeof value !== 'string' || value.length > 320) return '';
  const address = value.trim();
  if (address.length > 254) return '';
  const parts = address.split('@');
  if (parts.length !== 2) return '';
  const [local, domain] = parts;
  if (!mailbox.test(local) || local.length > 64 || local.startsWith('.') || local.endsWith('.') || local.includes('..')) return '';
  const labels = domain.split('.');
  if (labels.length < 2 || !labels.every(item => label.test(item)) || !/[a-zA-Z]/.test(labels.at(-1))) return '';
  return address;
}
