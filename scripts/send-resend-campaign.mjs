import { pathToFileURL } from 'node:url';
import {
  buildCampaignEmail,
  normalizeDomainBlacklist,
  normalizeEmailBlacklist,
  selectNotificationRecipients,
  sendResendBatch,
} from '../src/email-campaign.js';

async function listAllUsers(baseUrl, token, fetchImpl) {
  const users = [];
  let total;
  for (let page = 1; page <= 1000; page += 1) {
    const failure = `Unable to list users on page ${page}`;
    const response = await fetchImpl(`${baseUrl}/admin/users?page=${page}&page_size=1000`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(30_000),
    }).catch(() => { throw new Error(`${failure} (network error)`); });
    if (!response.ok) throw new Error(`${failure} (HTTP ${response.status})`);
    const payload = await response.json().catch(() => null);
    const data = payload?.data ?? payload;
    const items = [data, data?.items, data?.users, payload?.items, payload?.users].find(Array.isArray);
    if (!items || payload.error || payload.success === false || Number(payload.code ?? 0) !== 0
      || Number(data.page ?? payload.page ?? page) !== page) {
      throw new Error(`${failure} (invalid response)`);
    }
    const count = data.total ?? payload.total;
    if (count != null) {
      const parsed = Number(count);
      if (!Number.isSafeInteger(parsed) || parsed < 0 || (total !== undefined && parsed !== total)) {
        throw new Error(`${failure} (invalid or changing total)`);
      }
      total = parsed;
    }
    users.push(...items);
    // The admin API can cap page_size below the requested 1000.
    if (total !== undefined) {
      if (users.length === total) return users;
      if (users.length > total || !items.length) throw new Error(`${failure} (incomplete pagination)`);
    } else {
      const pages = Number(data.pages ?? data.total_pages ?? payload.pages ?? payload.total_pages);
      const more = data.has_more ?? payload.has_more;
      if (!items.length && (more === true || pages > page)) throw new Error(`${failure} (empty page)`);
      if (!items.length || more === false || pages === page) return users;
    }
  }
  throw new Error('Unable to list all users within 1000 pages');
}

export async function runCampaign({ env, send = false, fetchImpl }) {
  if (typeof send !== 'boolean') throw new Error('send must be a boolean');
  const baseUrl = String(env.SUB2API_ADMIN_API_BASE_URL || env.CHEAPBUDDY_ADMIN_API_BASE_URL || '').trim().replace(/\/+$/, '');
  const token = String(env.SUB2API_ADMIN_TOKEN || env.CHEAPBUDDY_ADMIN_TOKEN || '').trim();
  const domainBlacklist = normalizeDomainBlacklist(env.EMAIL_DOMAIN_BLACKLIST || env.EMAIL_SUFFIX_BLACKLIST);
  const emailBlacklist = normalizeEmailBlacklist([env.EMAIL_ADDRESS_BLACKLIST, env.EMAIL_BLACKLIST]);
  if (!/^https?:\/\//i.test(baseUrl) || !URL.canParse(baseUrl)) throw new Error('SUB2API_ADMIN_API_BASE_URL must be an absolute URL');
  if (!token) throw new Error('SUB2API_ADMIN_TOKEN is required');
  if (!domainBlacklist.length || domainBlacklist.some((domain) => !/^[\p{L}\p{N}.-]+$/u.test(domain))) {
    throw new Error('A valid EMAIL_DOMAIN_BLACKLIST is required');
  }
  if (send && !env.RESEND_API_KEY?.trim()) throw new Error('RESEND_API_KEY is required when using --send');

  const users = await listAllUsers(baseUrl, token, fetchImpl);
  const selection = selectNotificationRecipients(users, { domainBlacklist, emailBlacklist });
  const summary = {
    mode: send ? 'send' : 'preview',
    users: users.length,
    recipients: selection.recipients.length,
    skipped: selection.skipped,
    blacklistDomains: domainBlacklist,
    blacklistEmails: emailBlacklist.length,
  };
  if (!send) return summary;

  const result = await sendResendBatch({
    apiKey: env.RESEND_API_KEY.trim(),
    from: (env.RESEND_FROM_EMAIL || 'CheapBuddy <no-reply@cheapbuddy.cc>').trim(),
    recipients: selection.recipients,
    fetchImpl,
    ...buildCampaignEmail(),
  });
  return { ...summary, sent: result.recipients, batches: result.batches };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const args = process.argv.slice(2);
    const send = args.includes('--send');
    if (send && args.length !== 1) throw new Error('Use --send alone to send this campaign');
    const result = await runCampaign({ env: process.env, send, fetchImpl: globalThis.fetch });
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
