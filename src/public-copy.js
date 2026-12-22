// Older announcements and upstream errors can include private service names or URLs.
const serviceName = /sub2api|pptoken/i;

export function publicMessage(value) {
  const text = String(value ?? '');
  if (!serviceName.test(text)) return text;
  return text
    .replace(/https?:\/\/[^\s<>"'，。；）)]+/gi, url => serviceName.test(url) ? '' : url)
    .replace(/sub2api|pptoken/gi, 'CheapBuddy')
    .trim();
}
