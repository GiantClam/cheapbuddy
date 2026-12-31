import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { posix, resolve, sep } from 'node:path';
import { openPrizeStore } from './store.mjs';
import { CAMPAIGN_END, CAMPAIGN_PATH, PRIZE_COUNT, WALLET_PATH } from './config.mjs';

const cookieName = 'cb_new_year_browser';
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const digest = /^[0-9a-f]{64}$/;
const unavailable = { state: 'upcoming', remaining: 0, attemptsLeft: null, prizes: [] };

function json(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(JSON.stringify(data));
}

async function readInput(req) {
  const chunks = [];
  let size = 0;
  let tooLarge = false;
  // Drain an oversized request without buffering its body.
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 1024) tooLarge = true;
    else chunks.push(chunk);
  }
  if (tooLarge) return null;
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return null; }
}

async function accountId(env, upstream, token) {
  const response = await upstream(new URL('/api/v1/user/profile', env.SUB2API_URL || 'http://127.0.0.1:8080'), {
    headers: { Authorization: token }, signal: AbortSignal.timeout(8000), redirect: 'error',
  });
  if (response.status === 401 || response.status === 403) return null;
  if (!response.ok) throw new Error('Account lookup failed');
  const payload = await response.json();
  if (payload.code !== 0 || !Number.isSafeInteger(payload.data?.id) || payload.data.id <= 0) throw new Error('Invalid account response');
  return String(payload.data.id);
}

async function redeem(db, env, upstream, auth, claim, userId) {
  if (!claim.code) return claim;
  const url = new URL('/api/v1/redeem', env.SUB2API_URL || 'http://127.0.0.1:8080');
  const headers = { Authorization: auth, 'Content-Type': 'application/json' };
  const options = { headers, redirect: 'error' };
  const credited = () => {
    db.finishLink(claim, 'credited');
    return { value: claim.value, alreadyRedeemed: false };
  };
  const matches = row => row?.code === claim.code && row.type === 'balance' && row.value === claim.value &&
    (row.used_by == null || String(row.used_by) === userId);
  async function inHistory() {
    const history = await upstream(new URL(url.href + '/history'), { ...options, signal: AbortSignal.timeout(6000) });
    if (!history.ok) return null;
    const result = await history.json();
    if (result.code !== 0 || !Array.isArray(result.data)) return null;
    return result.data.some(matches);
  }
  // An interrupted request may already have credited the wallet. Only the same
  // account may resume that reservation, always using the same single-use code.
  if (claim.retry && await inHistory()) return credited();
  let used = false;
  try {
    const response = await upstream(url, {
      ...options, signal: AbortSignal.timeout(8000), method: 'POST', body: JSON.stringify({ code: claim.code }),
    });
    if (response.status === 401 || response.status === 403 || response.status === 429) {
      if (!claim.retry) db.finishLink(claim, 'open');
      return { error: response.status === 429 ? 'UNAVAILABLE' : 'LOGIN' };
    }
    const result = await response.json();
    if (response.ok && result.code === 0 && matches(result.data)) return credited();
    used = response.status === 409 && result.reason === 'REDEEM_CODE_USED';
  } catch {
    // The upstream transaction can commit before the response is lost.
  }
  const found = await inHistory().catch(() => null);
  if (found) return credited();
  if (used && found === false && !claim.retry) {
    db.finishLink(claim, 'used');
    return { error: 'USED' };
  }
  return { error: 'PENDING' };
}

async function configuredStore(env, now) {
  if (!env.NEW_YEAR_DATABASE) return null;
  if ((env.NEW_YEAR_FINGERPRINT_SECRET || '').length < 32) throw new Error('Set a stable campaign fingerprint secret');
  const path = resolve(env.NEW_YEAR_DATABASE);
  if (env.RAILWAY_ENVIRONMENT_ID && (!env.RAILWAY_VOLUME_MOUNT_PATH || !path.startsWith(resolve(env.RAILWAY_VOLUME_MOUNT_PATH) + sep))) {
    throw new Error('Campaign database must be on the persistent volume');
  }
  const db = await openPrizeStore(path);
  try {
    db.bindFingerprintKey(createHmac('sha256', env.NEW_YEAR_FINGERPRINT_SECRET).update('key-check').digest('hex'));
    if (db.status().total < PRIZE_COUNT) {
      const inventory = env.NEW_YEAR_PRIZE_JSON?.trim()
        ? JSON.parse(env.NEW_YEAR_PRIZE_JSON)
        : env.NEW_YEAR_PRIZE_FILE
          ? JSON.parse(await readFile(env.NEW_YEAR_PRIZE_FILE, 'utf8'))
          : null;
      if (inventory) db.seed(inventory);
    }
    if (now() < CAMPAIGN_END) {
      const issued = db.backfillGuarantees();
      if (issued) console.info(`[new-year] Guaranteed prizes backfilled: ${issued}`);
    }
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

function campaignPath(url) {
  try {
    const path = new URL(url, 'http://localhost').pathname;
    return posix.normalize(decodeURIComponent(path).replaceAll('\\', '/'));
  } catch {
    return null;
  }
}

export function newYearCampaign({ env = process.env, store, upstream = fetch, random, now = Date.now } = {}) {
  let opening;
  const hash = (kind, value) => createHmac('sha256', env.NEW_YEAR_FINGERPRINT_SECRET).update(kind + ':' + value).digest('hex');

  const handler = async (req, res) => {
    const path = campaignPath(req.url);
    if (!path) {
      json(res, 400, { error: 'BAD_PATH' });
      return true;
    }
    // The wallet only displays a single claim. It never mounts the draw page.
    const wallet = path === WALLET_PATH || path === WALLET_PATH + 'redeem';
    const campaign = path === '/new-year' || path.startsWith(CAMPAIGN_PATH);
    if (!campaign && !wallet) return false;
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Cloudflare-CDN-Cache-Control', 'no-store');
    if (path === WALLET_PATH) {
      if (req.url.split('?')[0] !== WALLET_PATH) {
        res.writeHead(308, { Location: WALLET_PATH });
        res.end();
        return true;
      }
      req.url = CAMPAIGN_PATH;
      return false;
    }
    if (campaign && now() >= CAMPAIGN_END) {
      json(res, 410, { error: 'EXPIRED' });
      return true;
    }
    if (!wallet && !path.startsWith('/new-year/api/')) return false;
    const draw = path === '/new-year/api/draw';
    const claim = wallet || path === '/new-year/api/redeem';
    if (!draw && !claim && path !== '/new-year/api/status') {
      json(res, 404, { error: 'NOT_FOUND' });
      return true;
    }
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      json(res, 405, { error: 'METHOD' });
      return true;
    }
    if (req.headers['sec-fetch-site'] === 'cross-site') {
      json(res, 403, { error: 'ORIGIN' });
      return true;
    }

    try {
      const db = store ?? await (opening ??= configuredStore(env, now).catch(error => { opening = undefined; throw error; }));
      const token = req.headers.authorization;
      if (!db && claim) {
        json(res, 503, { error: 'UNAVAILABLE' });
        return true;
      }
      if (!db || (!draw && !claim && !token)) {
        json(res, draw ? 409 : 200, db?.status() ?? unavailable);
        return true;
      }
      if (!/^Bearer [A-Za-z0-9_.-]{1,4096}$/i.test(token || '')) {
        json(res, 401, { error: 'LOGIN' });
        return true;
      }
      const fields = req.headers['content-type']?.split(';')[0] === 'application/json' ? await readInput(req) : null;
      if (claim && (typeof fields?.token !== 'string' || !digest.test(fields.token))) {
        json(res, 400, { error: 'INVALID_LINK' });
        return true;
      }
      if (!claim && (typeof fields?.device !== 'string' || !digest.test(fields.device) || typeof fields.browser !== 'string' || !digest.test(fields.browser) ||
          (draw && (typeof fields.drawId !== 'string' || !uuid.test(fields.drawId))))) {
        json(res, 400, { error: 'FINGERPRINT' });
        return true;
      }
      const account = await accountId(env, upstream, token);
      if (campaign && now() >= CAMPAIGN_END) {
        json(res, 410, { error: 'EXPIRED' });
        return true;
      }
      if (!account) {
        json(res, 401, { error: 'LOGIN' });
        return true;
      }
      if (claim) {
        const reservation = db.reserveLink(fields.token, hash('account', account));
        const result = await redeem(db, env, upstream, token, reservation, account);
        const codes = { LOGIN: 401, INVALID_LINK: 404, USED: 409, PENDING: 409, LIMIT: 409, UNAVAILABLE: 503 };
        json(res, codes[result.error] ?? 200, result);
        return true;
      }
      const marker = req.headers.cookie?.split(';').map(part => part.trim()).find(part => part.startsWith(cookieName + '='));
      const [id, signature] = (marker?.slice(cookieName.length + 1) || '').split('.');
      const valid = uuid.test(id) && digest.test(signature || '') && timingSafeEqual(Buffer.from(signature, 'hex'), Buffer.from(hash('cookie-signature', id), 'hex'));
      const browserId = valid ? id : randomUUID();
      if (!valid) {
        const secure = env.RAILWAY_ENVIRONMENT_ID || env.NODE_ENV === 'production' ? '; Secure' : '';
        res.setHeader('Set-Cookie', `${cookieName}=${browserId}.${hash('cookie-signature', browserId)}; Path=/new-year/; Max-Age=31536000; HttpOnly; SameSite=Strict${secure}`);
        if (draw) {
          json(res, 428, { error: 'BROWSER' });
          return true;
        }
      }
      const identities = [hash('account', account), hash('cookie', browserId), hash('browser', fields.browser), hash('device', fields.device)];
      json(res, 200, draw ? db.draw(identities, fields.drawId, random) : db.status(identities));
    } catch {
      json(res, 503, { error: 'UNAVAILABLE' });
    }
    return true;
  };
  handler.close = async () => {
    const pending = opening;
    opening = undefined;
    const database = await pending;
    database?.close();
  };
  return handler;
}
