// Only the authenticated server session and Sub2API can select a customer key.
// Raw credentials are kept in this request scope and never enter the journal.
export class BridgeError extends Error {
  constructor(status, code) { super(code); this.status = status; this.code = code }
}
export function check(value, status = 400, code = 'INVALID_INPUT') {
  if (!value) throw new BridgeError(status, code)
}
export function id(value) {
  check(/^[1-9]\d*$/.test(String(value)) && Number.isSafeInteger(Number(value)))
  return Number(value)
}
export function origin(value) {
  if (!value) return null
  const url = new URL(value)
  check(!url.username && !url.password && url.href === url.origin + '/' &&
    (url.protocol === 'https:' || url.protocol === 'http:' && ['127.0.0.1','localhost','[::1]'].includes(url.hostname)),
    503, 'INVALID_ORIGIN')
  return url.origin
}
export async function readJson(source, limit = 4 * 1024 * 1024) {
  const bytes = []
  let size = 0
  for await (const chunk of source.iterator?.({destroyOnReturn:false}) ?? source) {
    size += chunk.length
    if (size > limit) {
      source.resume?.()
      throw new BridgeError(413, 'PAYLOAD_TOO_LARGE')
    }
    bytes.push(chunk)
  }
  return JSON.parse(Buffer.concat(bytes).toString())
}
export function upstreamError(status, account = false) {
  if (status === 401 && account) return new BridgeError(401, 'LOGIN_REQUIRED')
  if (status === 401 || status === 403) return new BridgeError(403, 'NOT_AUTHORIZED')
  if (status === 402) return new BridgeError(402, 'INSUFFICIENT_QUOTA')
  if (status === 429) return new BridgeError(429, 'RATE_LIMITED')
  if (status === 400 || status === 422) return new BridgeError(status, 'REQUEST_REJECTED')
  return new BridgeError(502, 'UPSTREAM_UNAVAILABLE')
}
async function getData(ctx, account, path, credential) {
  const base = account ? ctx.accountBase : ctx.relayBase
  check(base, 503, 'NOT_CONFIGURED')
  const response = await ctx.fetch(base + path, {
    redirect:'error', signal: AbortSignal.any([ctx.signal,AbortSignal.timeout(15000)]),
    headers: {Authorization: 'Bearer ' + credential, Accept:'application/json'}
  })
  if (!response.ok) {
    await response.body?.cancel()
    throw upstreamError(response.status, account)
  }
  const body = await readJson(response.body)
  if (!account) return body
  check(body && (body.code == null || body.code === 0), 502, 'ACCOUNT_UNAVAILABLE')
  return body.data ?? body
}

async function keyPages(ctx) {
  const keys = []
  for (let page = 1; page <= 1000; page++) {
    const data = await getData(ctx, true, '/api/v1/keys?page=' + page + '&page_size=20', ctx.token)
    const rows = Array.isArray(data) ? data : data?.items ?? data?.data
    check(Array.isArray(rows), 502, 'INVALID_KEY_LIST')
    keys.push(...rows)
    if (Array.isArray(data) || (data.total == null ? rows.length < (data.page_size || 20) : keys.length >= data.total)) return keys
    check(rows.length, 502, 'INVALID_KEY_LIST')
  }
  throw new BridgeError(502, 'INVALID_KEY_LIST')
}
function remaining(item, group, owner, now) {
  if (item?.status !== 'active' || !Number.isSafeInteger(item.id) || item.id < 1 ||
      typeof item.key !== 'string' || !/^[!-~]+$/.test(item.key) ||
      (item.user_id != null && item.user_id !== owner) ||
      (item.group && (item.group.id !== group.id || item.group.status !== 'active' ||
        item.group.subscription_type && item.group.subscription_type !== group.subscription_type)) ||
      (item.expires_at != null && !(Date.parse(item.expires_at) > now)) ||
      item.ip_whitelist?.length || item.ip_blacklist?.length) return null
  let credit = Infinity
  function limit(max = 0, used = 0) {
    if (!Number.isFinite(max) || max < 0 || !Number.isFinite(used) || used < 0) credit = NaN
    else if (max > 0) credit = Math.min(credit, max - used)
  }
  limit(item.quota, item.quota_used)
  for (const period of ['5h','1d','7d']) {
    const reset = item['reset_' + period + '_at']
    limit(item['rate_limit_' + period], reset && Date.parse(reset) <= now ? 0 : item['usage_' + period])
  }
  return credit
}
export async function account(ctx, {readReceipt=false}={}) {
  check(ctx.owner && ctx.token && typeof ctx.token === 'string' && /^[!-~]+$/.test(ctx.token),401,'LOGIN_REQUIRED')
  const profile = await getData(ctx, true, '/api/v1/user/profile', ctx.token)
  check(profile?.id === ctx.owner && (!profile.status || profile.status === 'active'),401,'LOGIN_REQUIRED')
  check(Number.isFinite(profile.balance),502,'ACCOUNT_UNAVAILABLE')
  const [groups,keys] = await Promise.all([
    getData(ctx, true, '/api/v1/groups/available', ctx.token), keyPages(ctx)
  ])
  const rows = Array.isArray(groups) ? groups : groups?.items
  check(Array.isArray(rows),502,'INVALID_GROUPS')
  const result = []
  const seen = new Set()
  for (const group of rows) {
    if (!Number.isSafeInteger(group?.id) || group.id <= 0 || group.status !== 'active' ||
        (group.expires_at != null && !(Date.parse(group.expires_at)>ctx.now())) ||
        !['standard','subscription'].includes(group.subscription_type)) continue
    check(!seen.has(group.id),502,'INVALID_GROUPS')
    seen.add(group.id)
    const keysInGroup = keys.filter(key => key?.group_id === group.id).map(key => ({
      id:key.id, key:key.key, remaining:remaining(key,group,ctx.owner,ctx.now())
    })).filter(key => key.remaining > 0 ||
      (readReceipt && key.remaining===0 && group.id===ctx.groupId && key.id===ctx.keyId))
    const media = group.subscription_type === 'standard' && !ctx.memberships.has(group.id)
    result.push({id:group.id,name:String(group.name ?? group.id).slice(0,120),
      type:media ? 'wallet' : 'subscription', media, keys:keysInGroup})
  }
  return {balance:profile.balance, groups:result}
}
export function groupList({balance,groups}) {
  return {balance, groups:groups.map(group => ({...group,keys:group.keys.map(({id}) => ({id,name:'Key #' + id}))}))}
}

const images = new Set(['gpt-image-2.5','gpt-image-2.6'])
export const imageModel = model => images.has(model)
export const videoModel = model => model === 'MiniMax-H3'
function media(row) {
  return imageModel(row.id) || videoModel(row.id) || ['video','image','audio','music','tts','stt','media','3d','world','imagetool','lyrics','transcription','voice'].includes(String(row.type).toLowerCase()) ||
    (Array.isArray(row.capabilities) && row.capabilities.some(c => /(?:_to_(?:image|video|audio|speech|music)|^image_|^video_|^audio_)/.test(c)))
}
function editLimit(row) {
  const schema=row.parameter_schema??{}
  const capabilities=Array.isArray(row.capabilities)?row.capabilities:[]
  if (!capabilities.some(c=>c==='image_edit'||c==='image_editing') &&
      (capabilities.length || !['image','images','mask'].some(name=>Object.hasOwn(schema,name)))) return 0
  const rule=schema.images??schema.image
  const limit=Number(rule?.maximum??rule?.maxItems??1)
  return Number.isInteger(limit)&&limit>0 ? Math.min(limit,4) : 0
}
export async function authorize(ctx, selected, production = false) {
  const groupId = id(selected.groupId)
  const keyId = selected.keyId == null ? undefined : id(selected.keyId)
  const group = ctx.account.groups.find(row => row.id === groupId)
  check(group && (!ctx.groupId || group.id === ctx.groupId),403,'GROUP_UNAVAILABLE')
  check(!production || group.media,403,'MEDIA_AUTH_REQUIRED')
  const key = group.keys.find(item => (!keyId || item.id === keyId) && (!ctx.keyId || item.id === ctx.keyId))
  check(key,403,'NO_KEY')
  const catalog = await getData(ctx, false, '/v1/models', key.key)
  const rows = Array.isArray(catalog?.data) ? catalog.data : catalog?.data?.data
  check(Array.isArray(rows),502,'INVALID_CATALOG')
  const visible = new Set(), productionModels = new Set()
  for (const row of rows) {
    if (typeof row?.id !== 'string') continue
    if (!media(row)) visible.add(row.id)
    else if (group.media && (imageModel(row.id)||videoModel(row.id))) productionModels.add(row.id)
  }
  if(ctx.studioPolicy){
    // Only subtract from the signed-in user's group. Neither a directory
    // revision nor a moderation response can add models, keys or prices.
    const models=[...new Set([...visible,...(group.media?productionModels:[])])]
    const policy=await ctx.studioPolicy({userId:ctx.owner,groupId,models,signal:ctx.signal})
    check(Array.isArray(policy?.allowed) && Number.isSafeInteger(policy.revision),503,'STUDIO_POLICY_UNAVAILABLE')
    const allowed=new Set(policy.allowed)
    for(const id of visible)if(!allowed.has(id)||productionModels.has(id))visible.delete(id)
    for(const id of productionModels)if(!group.media||!allowed.has(id))productionModels.delete(id)
  }
  const routes = ctx.routes.filter(route => route.groupId === group.id && visible.has(route.id) && !productionModels.has(route.id))
  const imageEditLimits={}
  for (const model of productionModels) if (imageModel(model)) {
    const limits=rows.filter(row=>row?.id===model).map(editLimit)
    const limit=Math.min(...limits)
    if (limit>0) imageEditLimits[model]=limit
  }
  return {groupId, keyId:key.id, secret:key.key, remaining:key.remaining, routes, productionModels,imageEditLimits,
    price: params => getData(ctx, false, '/v1/pricing?' + params, key.key)}
}
