const EMAIL_PATTERN = /^[^\s@<>,;:"]+@[^\s@<>,;:".]+(?:\.[^\s@<>,;:".]+)+$/;

export const BANNED_ACCOUNT_STATUSES = new Set([
  'banned',
  'blocked',
  'deactivated',
  'deleted',
  'disabled',
  'inactive',
  'locked',
  'suspended',
]);

export function normalizeEmail(value) {
  const email = typeof value === 'string' ? value.trim() : '';
  return EMAIL_PATTERN.test(email.replace(/\.+$/, '')) ? email : '';
}

const inboxDomain = (domain) => domain === 'googlemail.com' ? 'gmail.com' : domain;

// Mirrors Sub2API registration_email_alias.go. Never use the identity as the delivery address.
export function normalizeEmailForAliasDedup(value) {
  const email = String(value ?? '').trim().toLowerCase();
  const [local, host, extra] = email.split('@');
  const domain = inboxDomain(host?.replace(/\.+$/, ''));
  if (!local || !domain || extra !== undefined) return email;
  const plus = local.indexOf('+');
  const base = plus > 0 ? local.slice(0, plus) : local;
  const name = domain === 'gmail.com' ? base.replaceAll('.', '') || base : base;
  return `${name}@${domain}`;
}

export function normalizeEmailBlacklist(value) {
  const emails = String(value || '').split(/[\s,;]+/).filter(Boolean).map(normalizeEmail);
  if (emails.includes('')) throw new Error('Invalid EMAIL_ADDRESS_BLACKLIST entry');
  return [...new Set(emails.map(normalizeEmailForAliasDedup))];
}

export function normalizeDomainBlacklist(value) {
  const entries = Array.isArray(value) ? value : String(value || '').split(/[\s,;]+/);
  return [...new Set(entries
    .map((entry) => String(entry || '').trim().toLowerCase().replace(/^@+|^\*\./, '').replace(/^\.+/, '').replace(/\.+$/, ''))
    .filter(Boolean))];
}

export function isEmailDomainBlacklisted(email, blacklist) {
  const normalizedEmail = normalizeEmail(email);
  if (!normalizedEmail) return false;
  return matchesDomain(normalizedEmail, normalizeDomainBlacklist(blacklist));
}

function matchesDomain(email, domains) {
  const domain = email.slice(email.lastIndexOf('@') + 1).toLowerCase().replace(/\.+$/, '');
  return domains.some((rule) => inboxDomain(domain) === inboxDomain(rule) || domain.endsWith(`.${rule}`));
}

// Choose a real address deterministically so reordered pages produce the same retry payload.
function rememberAddress(recipients, identity, email) {
  const previous = recipients.get(identity);
  if (!previous || email < previous) recipients.set(identity, email);
}

const isOff = (value) => /^(false|0)$/i.test(String(value).trim());
const isSet = (value) => Boolean(value) && !isOff(value);
const accountEmail = (account) => normalizeEmail(account?.user?.email ?? account?.email);

export function isBannedAccount(account) {
  return [account, account?.user].some((user) => user && (
    [user.status, user.account_status, user.user_status].some((status) =>
      BANNED_ACCOUNT_STATUSES.has(String(status).trim().toLowerCase()))
    || [user.banned, user.is_banned, user.disabled, user.is_disabled, user.deleted, user.is_deleted,
      user.deleted_at, user.disabled_at, user.banned_at, user.deactivated_at].some(isSet)
    || [user.active, user.is_active, user.enabled, user.is_enabled].some(isOff)
  ));
}

function isUnsubscribed(account) {
  return [account, account?.user].some((user) => user && (
    [user.unsubscribed, user.is_unsubscribed, user.unsubscribed_at, user.email_unsubscribed,
      user.email_unsubscribed_at, user.email_opt_out, user.marketing_opt_out, user.email_disabled,
      user.email_blacklisted, user.email_notifications_disabled].some(isSet)
    || [user.subscribed, user.email_subscribed, user.email_enabled, user.email_notifications,
      user.email_notifications_enabled, user.marketing_emails, user.marketing_emails_enabled,
      user.email_opt_in, user.marketing_opt_in].some(isOff)
    || /^unsubscribed$/i.test(user.status) || /^(unsubscribed|disabled|blocked|suppressed)$/i.test(user.email_status)
  ));
}

/**
 * @param {object[]} users
 * @param {{domainBlacklist?: string | string[], emailBlacklist?: string | string[]}} [options]
 */
export function selectNotificationRecipients(users, { domainBlacklist = [], emailBlacklist = [] } = {}) {
  const accounts = Array.isArray(users) ? users : [];
  const domains = normalizeDomainBlacklist(domainBlacklist);
  const blocked = new Set(normalizeEmailBlacklist(emailBlacklist));
  // A later page can contain an opt-out for an address seen on an earlier page.
  const unsubscribed = new Set(accounts.filter(isUnsubscribed).map((user) => normalizeEmailForAliasDedup(accountEmail(user))));
  const recipients = new Map();
  const skipped = {
    invalidEmail: 0,
    blacklistedDomain: 0,
    blacklistedEmail: 0,
    unsubscribed: 0,
    bannedAccount: 0,
    duplicateEmail: 0,
  };

  for (const account of accounts) {
    const email = accountEmail(account);
    const identity = normalizeEmailForAliasDedup(email);
    if (isBannedAccount(account)) skipped.bannedAccount += 1;
    else if (!email) skipped.invalidEmail += 1;
    else if (matchesDomain(email, domains)) skipped.blacklistedDomain += 1;
    else if (blocked.has(identity)) skipped.blacklistedEmail += 1;
    else if (unsubscribed.has(identity)) skipped.unsubscribed += 1;
    else {
      if (recipients.has(identity)) skipped.duplicateEmail += 1;
      rememberAddress(recipients, identity, email);
    }
  }

  return { recipients: [...recipients.values()], skipped };
}

export function buildCampaignEmail() {
  const subject = 'CheapBuddy｜Gemini Helium 上线，Sub2API 常规组文本模型 5 折';
  const blog = 'https://cheapbuddy.cc/blog/gemini-helium';
  const pricing = 'https://cheapbuddy.cc/#pricing';
  const zh = 'Gemini Helium（gemini-helium）已在 CheapBuddy 上线。';
  const zhPrice = '本次仅 Sub2API 常规组文本模型调整为官网参考价的 5 折。GPT 特价组、图片和视频的计费规则保持不变。';
  const en = 'Gemini Helium (gemini-helium) is now available on CheapBuddy.';
  const enPrice = 'Only text models in the standard Sub2API group are now billed at 50% of the official reference price. Rates for the GPT special pricing group, images and videos remain unchanged.';
  const text = [
    zh, zhPrice, `模型介绍 ${blog}\n查看价格 ${pricing}`,
    en, enPrice, `Read about Gemini Helium at ${blog}\nView pricing at ${pricing}`,
  ].join('\n\n');
  const html = [
    '<div style="font-family:Arial,sans-serif;line-height:1.7;color:#17252b">',
    `<p><strong>${zh}</strong></p><p>${zhPrice}</p>`,
    `<p><a href="${blog}">了解 Gemini Helium</a> · <a href="${pricing}">查看价格</a></p>`,
    '<hr style="border:0;border-top:1px solid #dce5e7;margin:24px 0">',
    `<p><strong>${en}</strong></p><p>${enPrice}</p>`,
    `<p><a href="${blog}">Read about Gemini Helium</a> · <a href="${pricing}">View pricing</a></p>`,
    '</div>',
  ].join('');
  return { subject, text, html };
}

export async function sendResendBatch({
  apiKey, from, recipients, subject, text, html, fetchImpl = globalThis.fetch, batchSize = 100,
  campaignId = 'cheapbuddy-gemini-helium-50-v1',
}) {
  if (!String(apiKey || '').trim()) throw new Error('RESEND_API_KEY is required');
  if (!String(from || '').trim()) throw new Error('RESEND_FROM_EMAIL is required');
  if (typeof fetchImpl !== 'function') throw new Error('fetch is unavailable');
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 100) throw new Error('batchSize must be 1–100');
  const inboxes = new Map();
  for (const email of (recipients || []).map(normalizeEmail).filter(Boolean)) {
    rememberAddress(inboxes, normalizeEmailForAliasDedup(email), email);
  }
  const normalizedRecipients = [...inboxes.values()].sort();
  const responses = [];

  for (let offset = 0; offset < normalizedRecipients.length; offset += batchSize) {
    const batch = normalizedRecipients.slice(offset, offset + batchSize);
    const number = responses.length + 1;
    const response = await fetchImpl('https://api.resend.com/emails/batch', {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(30_000),
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        // A changed payload must conflict on retry instead of silently resending it.
        'Idempotency-Key': `${campaignId}/${number}`,
      },
      body: JSON.stringify(batch.map((to) => ({ from, to: [to], subject, text, html }))),
    }).catch(() => {
      throw new Error(`Resend batch ${number} delivery status unknown after a network error`);
    });
    if (!response.ok) throw new Error(`Resend batch ${number} failed (HTTP ${response.status})`);
    const payload = await response.json().catch(() => null);
    const ids = Array.isArray(payload?.data) ? payload.data.map((item) => item?.id) : [];
    if (ids.length !== batch.length || new Set(ids).size !== batch.length
      || ids.some((id) => typeof id !== 'string' || !id.trim()) || payload.error || payload.errors?.length) {
      throw new Error(`Resend batch ${number} returned an incomplete acknowledgement`);
    }
    responses.push(payload);
  }

  return { batches: responses.length, recipients: normalizedRecipients.length, responses };
}
