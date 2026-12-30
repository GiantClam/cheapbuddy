// The browser supplies a login token, never a media credential. Sub2API and
// Relay have different authentication contracts, including different 401s.
export const models = ['gpt-image-2.6', 'gpt-image-2.5', 'MiniMax-H3']
export const failure = (status, code) => Object.assign(new Error(code), { status, code })

export async function readJson(source, limit = 4 * 1024 * 1024) {
  const chunks = []
  let length = 0
  const chunksSource = source.iterator?.({ destroyOnReturn: false }) ?? source
  for await (const chunk of chunksSource) {
    length += chunk.length
    if (length > limit) {
      source.resume?.()
      throw failure(413, 'INVALID_INPUT')
    }
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString())
}

async function readApi(url, credential, account = false) {
  const response = await fetch(url, {
    headers: { Authorization: 'Bearer ' + credential },
    redirect: 'error', signal: AbortSignal.timeout(15_000)
  })
  if (!response.ok) {
    await response.body?.cancel()
    if (account && response.status === 401) throw failure(401, 'LOGIN_REQUIRED')
    if (!account && [401, 403].includes(response.status)) throw failure(403, 'NO_KEY')
    throw failure(503, 'UNAVAILABLE')
  }
  const body = await readJson(response.body)
  if (!account) return body
  if (body?.code !== undefined && body.code !== 0) throw failure(503, 'UNAVAILABLE')
  return body?.data ?? body
}

export async function authenticate(req, accountBase) {
  const token = /^Bearer ([^\s,]+)$/i.exec(req.headers.authorization || '')?.[1]
  if (!token) throw failure(401, 'LOGIN_REQUIRED')
  const profile = await readApi(accountBase + '/api/v1/user/profile', token, true)
  const { id, balance, status } = profile
  if (status && status !== 'active') throw failure(401, 'LOGIN_REQUIRED')
  if (!Number.isSafeInteger(id) || id < 1 || !Number.isFinite(balance)) throw failure(503, 'UNAVAILABLE')
  const expected = req.headers['x-cheapbuddy-user']
  if (expected !== undefined && expected !== String(id)) throw failure(409, 'ACCOUNT_CHANGED')
  return { token, user: { id, balance } }
}

function availableCredit(item, owner, now) {
  if (item?.status !== 'active' || typeof item.key !== 'string' || !/^[!-~]+$/.test(item.key) ||
      (item.user_id != null && item.user_id !== owner) ||
      (item.group && (item.group.status !== 'active' || (item.group_id != null && item.group.id !== item.group_id))) ||
      (item.expires_at != null && !(Date.parse(item.expires_at) > now))) return null
  // Forwarding a client-restricted key from the studio server would change its source IP.
  if (item.ip_whitelist?.length || item.ip_blacklist?.length) return null
  let remaining = Infinity
  function applyLimit(limit = 0, used = 0) {
    if (!Number.isFinite(limit) || !Number.isFinite(used) || limit < 0 || used < 0) remaining = 0
    else if (limit > 0) remaining = Math.min(remaining, limit - used)
  }
  applyLimit(item.quota, item.quota_used)
  for (const period of ['5h', '1d', '7d']) {
    const reset = item['reset_' + period + '_at']
    const usage = reset && Date.parse(reset) <= now ? 0 : item['usage_' + period]
    applyLimit(item['rate_limit_' + period], usage)
  }
  return remaining
}

async function* credentials(context) {
  const { accountBase, user, token, now } = context
  let count = 0
  for (let page = 1; page <= 1000; page++) {
    const result = await readApi(accountBase + '/api/v1/keys?page=' + page + '&page_size=20', token, true)
    const items = Array.isArray(result) ? result : result?.items ?? result?.data
    if (!Array.isArray(items)) throw failure(503, 'UNAVAILABLE')
    for (const item of items) {
      const remaining = availableCredit(item, user.id, now())
      if (remaining !== null) yield { key: item.key, keyId: item.id, remaining }
    }
    count += items.length
    if (Array.isArray(result) || (result.total != null ? count >= result.total : items.length < (result.page_size || 20))) return
    if (!items.length) break
  }
  throw failure(503, 'UNAVAILABLE')
}

// Only for GETs against a task already loaded from the authenticated owner's index.
// Relay checks task ownership. A fresh model quote would reject a depleted wallet.
export async function receiptKey(context, keyId) {
  let fallback
  for await (const credential of credentials(context)) {
    // The identity endpoint accepts active keys only. Another active key of
    // the same account may retrieve its receipt when the original is exhausted.
    if (credential.keyId === keyId) return credential.key
    fallback ??= credential.key
  }
  if (!fallback) throw failure(403, 'NO_KEY')
  return fallback
}

// A user's first key may be text-only. Resolve the account's visible intersection
// across usable keys without accepting a client-chosen key or creating a new one.
async function* visible(context) {
  for await (const credential of credentials(context)) {
    if (credential.remaining <= 0) continue
    let body
    try {
      body = await readApi(context.relayBase + '/v1/models', credential.key)
    } catch (error) {
      if (error.code === 'NO_KEY') continue
      throw error
    }
    const rows = Array.isArray(body?.data) ? body.data : body?.data?.data
    if (!Array.isArray(rows)) throw failure(503, 'UNAVAILABLE')
    yield { ...credential, ids: new Set(rows.map(row => row?.id).filter(id => models.includes(id))) }
  }
}

export async function catalog(context, required) {
  if (required && !models.includes(required)) throw failure(400, 'INVALID_INPUT')
  const choices = new Set()
  let hasKey = false
  for await (const credential of visible(context)) {
    hasKey = true
    if (required && credential.ids.has(required)) return credential
    for (const model of credential.ids) choices.add(model)
    if (choices.size === models.length) break
  }
  if (required) throw failure(403, hasKey ? 'MODEL_UNAVAILABLE' : 'NO_KEY')
  return { user: context.user, hasKey, models: models.filter(model => choices.has(model)) }
}

export async function quote(context, model, seconds = 6) {
  const video = model === 'MiniMax-H3'
  if (!models.includes(model) || (video && (!Number.isInteger(seconds) || seconds < 4 || seconds > 15))) {
    throw failure(400, 'INVALID_INPUT')
  }
  const params = new URLSearchParams({ model, ...(video ? { seconds } : { n: 1 }) })
  let hasKey = false, authorized = false
  for await (const { key, keyId, remaining, ids } of visible(context)) {
    hasKey = true
    if (!ids.has(model)) continue
    authorized = true
    let body
    try {
      body = await readApi(context.relayBase + '/v1/pricing?' + params, key)
    } catch (error) {
      if (error.code === 'NO_KEY') continue
      throw failure(503, 'QUOTE_UNAVAILABLE')
    }
    const estimate = body?.cheapbuddy?.reservation
    const amount = estimate?.estimated_amount_usd
    if (body?.model !== model || !Number.isFinite(amount) || amount < 0 ||
        (video && estimate.estimated_seconds != null && estimate.estimated_seconds !== seconds) ||
        (!video && estimate.estimated_images != null && estimate.estimated_images !== 1)) {
      throw failure(503, 'QUOTE_UNAVAILABLE')
    }
    if (amount <= remaining + 1e-10) return { amount, key, keyId }
  }
  throw failure(403, hasKey && !authorized ? 'MODEL_UNAVAILABLE' : 'NO_KEY')
}
