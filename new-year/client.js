import { CAMPAIGN_PATH, WALLET_PATH } from './config.mjs';

export async function fingerprints() {
  const canvas = document.createElement('canvas');
  canvas.width = 180;
  canvas.height = 30;
  const context = canvas.getContext('2d');
  if (!context || !crypto.subtle) throw new Error('FINGERPRINT');
  context.fillStyle = '#c32025';
  context.fillRect(12, 4, 155, 22);
  context.fillStyle = '#f7cf80';
  context.font = '16px Georgia, serif';
  context.fillText('CheapBuddy · 2027', 17, 21);
  const hardware = [navigator.platform, navigator.hardwareConcurrency, navigator.deviceMemory,
    navigator.maxTouchPoints, ...[screen.width, screen.height].sort((a, b) => a - b), screen.colorDepth,
    navigator.language, Intl.DateTimeFormat().resolvedOptions().timeZone];
  const browser = [navigator.userAgent, navigator.vendor, canvas.toDataURL(), ...hardware];
  const hash = async fields => {
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(fields)));
    return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
  };
  const [deviceHash, browserHash] = await Promise.all([hash(hardware), hash(browser)]);
  return { device: deviceHash, browser: browserHash };
}

export async function campaignRequest(action, token, fields = {}, signal) {
  const endpoint = action === 'redeem' ? WALLET_PATH + 'redeem' : CAMPAIGN_PATH + 'api/' + action;
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: JSON.stringify(fields),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(12000)]) : AbortSignal.timeout(action === 'redeem' ? 32000 : 12000),
  });
  if (response.status === 410) window.location.replace('/');
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'UNAVAILABLE');
  return data;
}

export function redemptionUrl(link) {
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname);
  return new URL(link, local ? location.origin : 'https://cheapbuddy.cc').href;
}
