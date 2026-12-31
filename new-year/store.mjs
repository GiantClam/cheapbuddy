import { randomBytes, randomInt } from 'node:crypto';
import { open } from 'node:fs/promises';
import { ATTEMPT_LIMIT, CAMPAIGN_ID, LEGACY_COUNT, LEGACY_TIERS, PRIZE_COUNT, PRIZE_TIERS, REDEEM_LIMIT, WALLET_PATH, WIN_PERCENT } from './config.mjs';

function validateInventory(inventory) {
  const tiers = inventory?.codes?.length === LEGACY_COUNT ? LEGACY_TIERS : PRIZE_TIERS;
  if (inventory?.campaign !== CAMPAIGN_ID || !Array.isArray(inventory.codes) || ![LEGACY_COUNT, PRIZE_COUNT].includes(inventory.codes.length)) {
    throw new Error('Invalid campaign inventory');
  }
  const codes = new Set();
  const counts = new Map();
  for (const item of inventory.codes) {
    if (typeof item?.code !== 'string' || !/^[\w-]{6,128}$/.test(item.code) || codes.has(item.code)) {
      throw new Error('Invalid campaign inventory code');
    }
    codes.add(item.code);
    counts.set(item.value, (counts.get(item.value) || 0) + 1);
  }
  if (tiers.some(({ value, count }) => counts.get(value) !== count)) throw new Error('Invalid campaign inventory counts');
}

export async function openPrizeStore(path) {
  const { DatabaseSync } = await import('node:sqlite');
  if (path !== ':memory:') await (await open(path, 'a', 0o600)).close();
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA busy_timeout=5000;
    PRAGMA journal_mode=WAL;
    PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS campaign_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS prizes (id INTEGER PRIMARY KEY, code TEXT NOT NULL UNIQUE, value INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS draws (
      id INTEGER PRIMARY KEY, request TEXT NOT NULL, account TEXT NOT NULL, cookie TEXT NOT NULL,
      browser TEXT NOT NULL, device TEXT NOT NULL, prize INTEGER UNIQUE REFERENCES prizes(id),
      UNIQUE (account, request)
    );
    CREATE INDEX IF NOT EXISTS draws_cookie ON draws(cookie);
    CREATE INDEX IF NOT EXISTS draws_browser ON draws(browser);
    CREATE INDEX IF NOT EXISTS draws_device ON draws(device);
    CREATE TABLE IF NOT EXISTS prize_links (
      prize INTEGER PRIMARY KEY REFERENCES prizes(id), token TEXT NOT NULL UNIQUE,
      account TEXT, state TEXT NOT NULL DEFAULT 'open', started INTEGER
    );
    CREATE INDEX IF NOT EXISTS links_account ON prize_links(account);
  `);

  const getSetting = db.prepare('SELECT value FROM campaign_settings WHERE key = ?');
  const saveSetting = db.prepare('INSERT INTO campaign_settings(key, value) VALUES (?, ?)');
  const savePrize = db.prepare('INSERT INTO prizes(code, value) VALUES (?, ?)');
  const prizeCount = db.prepare('SELECT count(*) AS count FROM prizes WHERE id NOT IN (SELECT prize FROM draws WHERE prize IS NOT NULL)');
  const total = db.prepare('SELECT count(*) AS count FROM prizes');
  const nextPrize = db.prepare('SELECT id FROM prizes WHERE id NOT IN (SELECT prize FROM draws WHERE prize IS NOT NULL) ORDER BY id LIMIT 1 OFFSET ?');
  const insertLink = db.prepare('INSERT INTO prize_links(prize,token) VALUES (?,?)');
  const issueLink = id => insertLink.run(id, randomBytes(32).toString('hex'));
  // Backfill the winners from the original campaign once, preserving draw IDs.
  transaction(() => {
    const missing = db.prepare('SELECT prize FROM draws WHERE prize IS NOT NULL EXCEPT SELECT prize FROM prize_links');
    for (const { prize } of missing.all()) issueLink(prize);
  });
  const saveDraw = db.prepare('INSERT INTO draws(request, account, cookie, browser, device, prize) VALUES (?, ?, ?, ?, ?, ?)');
  const results = `SELECT p.value, l.token, l.state, d.request AS drawId FROM draws d
    LEFT JOIN prizes p ON p.id = d.prize LEFT JOIN prize_links l ON l.prize = d.prize WHERE d.account = ?`;
  const oldDraw = db.prepare(results + ' AND d.request = ?');
  const wins = db.prepare(results + ' AND d.prize IS NOT NULL ORDER BY d.id DESC');
  const lookup = db.prepare('SELECT l.*, p.code, p.value FROM prize_links l JOIN prizes p ON l.prize = p.id WHERE token = ?');
  const redeemedCount = db.prepare('SELECT count(*) AS count FROM prize_links WHERE account = ?');
  const reserve = db.prepare("UPDATE prize_links SET account = ?, state = 'pending', started = ? WHERE token = ?");
  const settle = db.prepare("UPDATE prize_links SET state = ?, account = ?, started = NULL WHERE token = ? AND state = 'pending' AND started = ?");
  const used = db.prepare(`SELECT
    (SELECT count(*) FROM draws WHERE account = ?) AS accountDraws,
    max((SELECT count(*) FROM draws WHERE cookie = ?), (SELECT count(*) FROM draws WHERE browser = ?),
        (SELECT count(*) FROM draws WHERE device = ?)) AS sharedDraws`);

  function transaction(operation) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = operation();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function status(identities) {
    const remaining = prizeCount.get().count;
    const state = !getSetting.get('seeded') ? 'upcoming' : remaining ? 'active' : 'sold-out';
    const pool = { state, remaining, total: total.get().count };
    if (!identities) return { ...pool, attemptsLeft: null, prizes: [] };
    const { accountDraws, sharedDraws } = used.get(...identities);
    const attemptsLeft = Math.max(0, ATTEMPT_LIMIT - Math.max(accountDraws, sharedDraws));
    const prizes = wins.all(identities[0]).map(row => ({ drawId: row.drawId, ...publicPrize(row) }));
    return {
      ...pool, attemptsLeft, prizes,
      guaranteed: state === 'active' && attemptsLeft === 1 && accountDraws === ATTEMPT_LIMIT - 1 && prizes.length === 0,
    };
  }

  function issuePrize(remaining, random) {
    const { id } = nextPrize.get(random(remaining));
    issueLink(id);
    return id;
  }

  return {
    status,
    bindFingerprintKey(key) {
      transaction(() => {
        const current = getSetting.get('fingerprint_key');
        if (!current) saveSetting.run('fingerprint_key', key);
        else if (current.value !== key) throw new Error('Campaign fingerprint key changed');
      });
    },
    seed(inventory) {
      validateInventory(inventory);
      transaction(() => {
        const existing = new Map(db.prepare('SELECT code, value FROM prizes').all().map(row => [row.code, row.value]));
        if (existing.size >= inventory.codes.length) return;
        const supplied = new Map(inventory.codes.map(row => [row.code, row.value]));
        for (const [code, value] of existing) {
          if (supplied.get(code) !== value) throw new Error('Mismatched campaign inventory');
        }
        for (const { code, value } of inventory.codes) {
          if (!existing.has(code)) savePrize.run(code, value);
        }
        if (!getSetting.get('seeded')) saveSetting.run('seeded', CAMPAIGN_ID);
      });
    },
    backfillGuarantees() {
      return transaction(() => {
        const remaining = prizeCount.get().count;
        // Upgrade the original last miss so retries and restarts reuse the same link.
        const missed = db.prepare(`SELECT max(id) AS lastDraw FROM draws
          GROUP BY account HAVING count(*) = ? AND count(prize) = 0
          ORDER BY lastDraw LIMIT ?`).all(ATTEMPT_LIMIT, remaining);
        const award = db.prepare('UPDATE draws SET prize = ? WHERE id = ?');
        for (const [index, row] of missed.entries()) {
          award.run(issuePrize(remaining - index, randomInt), row.lastDraw);
        }
        return missed.length;
      });
    },
    draw(identities, request, random = randomInt) {
      return transaction(() => {
        const previous = oldDraw.get(identities[0], request);
        const before = status(identities);
        if (previous) return { ...before, result: drawResult(previous) };
        if (before.state !== 'active') return { ...before, result: { outcome: 'closed' } };
        if (!before.attemptsLeft) return { ...before, result: { outcome: 'limited' } };
        const won = before.guaranteed || random(100) < WIN_PERCENT;
        const prize = won ? issuePrize(before.remaining, random) : null;
        saveDraw.run(request, ...identities, prize);
        return { ...status(identities), result: drawResult(oldDraw.get(identities[0], request)) };
      });
    },
    reserveLink(token, account) {
      // Count pending credits too. Never hold a SQLite transaction across a network request.
      return transaction(() => {
        const row = lookup.get(token);
        if (!row) return { error: 'INVALID_LINK' };
        if (row.state === 'used') return { error: 'USED' };
        if (row.state === 'credited') {
          return row.account === account ? { value: row.value, alreadyRedeemed: true } : { error: 'USED' };
        }
        const started = Date.now();
        const retry = row.state === 'pending';
        if (retry && (row.account !== account || started - row.started < 30000)) return { error: 'PENDING' };
        if (!retry && redeemedCount.get(account).count >= REDEEM_LIMIT) return { error: 'LIMIT' };
        reserve.run(account, started, token);
        return { code: row.code, value: row.value, retry, started, account, token };
      });
    },
    finishLink(claim, state) {
      const account = state === 'credited' ? claim.account : null;
      if (!settle.run(state, account, claim.token, claim.started).changes) throw new Error('Stale claim');
    },
    close: () => db.close(),
  };
}

function publicPrize({ token, state, value }) {
  const redeemed = state === 'credited' || state === 'used';
  return { value, redeemed, link: redeemed ? null : WALLET_PATH + '#redeem=' + token };
}

function drawResult(prize) {
  return prize?.token ? { outcome: 'win', ...publicPrize(prize) } : { outcome: 'miss' };
}
