import { modelCatalog as models } from './models.js';

export const baseUrl = String(import.meta.env.VITE_WORKBUDDY_BASE_URL || 'https://api.cheapbuddy.cc/v1').replace(/\/+$/, '');
const siteOrigin = 'https://cheapbuddy.cc';
export const imageLaunchModel = models.find(({ id }) => id === 'gpt-image-2.6');

export function updateSeoMetadata({ title, description, path, type = 'website' }) {
  document.title = title;
  const canonicalUrl = `${siteOrigin}${path}`;
  const definitions = [
    ['name', 'description', description],
    ['property', 'og:type', type],
    ['property', 'og:title', title],
    ['property', 'og:description', description],
    ['property', 'og:url', canonicalUrl],
    ['name', 'twitter:title', title],
    ['name', 'twitter:description', description],
  ];

  definitions.forEach(([attribute, key, value]) => {
    const selector = `meta[${attribute}="${key}"]`;
    const meta = document.querySelector(selector);
    if (meta) meta.setAttribute('content', value);
  });

  const canonical = document.querySelector('link[rel="canonical"]');
  if (canonical) canonical.setAttribute('href', canonicalUrl);
}

export async function writeClipboard(text) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', 'true');
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.select();
  const copied = document.execCommand('copy');
  textarea.remove();
  if (!copied) throw new Error('Clipboard unavailable');
}
