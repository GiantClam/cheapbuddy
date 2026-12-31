// This is an approval/dispatch journal, not a wallet. The only component
// permitted to reserve, capture or release funds is the existing Go Relay.
import { DatabaseSync } from 'node:sqlite'
import {approvedContent,approvedImageEdit,validatePins} from './references.mjs'
import { productionReviews } from './review.mjs'
import { createHash, randomUUID } from 'node:crypto'
import { isAbsolute, join } from 'node:path'
import { lstatSync, mkdirSync } from 'node:fs'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { authorize, check, imageModel, videoModel, readJson } from './account.mjs'
import { checkTemplateStep } from './model-templates.mjs'

const origins = new Set(['chat','manual','canvas','template','automation','market'])
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/
const opaque = /^[\w-]{1,128}$/
const approvedFields = ['quoteId','approved','amount']
const common = ['source','operationId','model','groupId','keyId','prompt','context']
const roles = {first_frame:1,last_frame:1,reference_image:9,reference_audio:3,reference_video:3}
const cents = v => Number.isFinite(v) && v >= 0
function fields(object,allowed) {
  check(object && typeof object === 'object' && !Array.isArray(object) && Object.keys(object).every(k=>allowed.includes(k)))
}
function scopeRemix(ctx,order) {
  if(ctx.remixId || order.context?.tool==='remix'){
    check(ctx.internal && ctx.remixId && order.source==='template' && order.context?.tool==='remix' &&
      order.context.session===ctx.remixId,403,'REVIEWED_INPUT_REQUIRED')
  }
}
function normalize(body,auth) {
  check(typeof body.operationId === 'string' && uuid.test(body.operationId) && origins.has(body.source))
  const {model,operationId,source,context={}} = body
  fields(context,['project','session','branch','turn','tool','shot','version'])
  check(Object.entries(context).every(([k,v])=>typeof v === 'string' && (opaque.test(v) ||
    k==='tool' && source==='market' && /^mkt\.[0-9a-f]{24}$/.test(v) ||
    k==='tool' && source==='template' && /^(motion|opuscar)\.[a-zA-Z0-9_.-]{1,73}$/.test(v))))
  check(auth.productionModels.has(model),403,'MEDIA_MODEL_UNAVAILABLE')
  const isImage = imageModel(model)
  check(isImage || videoModel(model),503,'QUOTE_UNAVAILABLE')
  check(typeof body.prompt === 'string' && body.prompt.trim() && Array.from(body.prompt).length <= (isImage ? 10000 : 7000))
  const payload = {model,prompt:body.prompt.trim()}
  let assets = []
  if (isImage) {
    fields(body,[...common,'n','assets','studioInputs'])
    if(body.assets!==undefined || body.studioInputs!==undefined){
      check(Array.isArray(body.assets)&&body.assets.length&&body.studioInputs,400,'INVALID_ASSET')
      check(body.assets.length<=(auth.imageEditLimits[model]??0),422,'MEDIA_OPTION_UNAVAILABLE')
      assets=body.assets.map(asset=>{
        fields(asset,['id','version','role'])
        check(asset.role==='reference_image',400,'INVALID_ASSET')
        return asset
      })
    }
    const n = body.n ?? 1
    check(Number.isInteger(n) && n >= 1 && n <= 128)
    Object.assign(payload,{n,size:'1024x1024',response_format:'b64_json'})
  } else {
    fields(body,[...common,'ratio','seconds','assets','studioInputs'])
    const {seconds,ratio='16:9'} = body
    check(Number.isInteger(seconds) && seconds >= 4 && seconds <= 15)
    const counts = new Map()
    check(Array.isArray(body.assets ?? []))
    assets = (body.assets ?? []).map(asset => {
      fields(asset,['id','version','role'])
      const {id,version,role} = asset
      check(typeof id === 'string' && opaque.test(id) && typeof version === 'string' && opaque.test(version))
      const count = (counts.get(role) ?? 0) + 1
      check(Object.hasOwn(roles,role) && count <= roles[role])
      counts.set(role,count)
      return {id,version,role}
    })
    check(!assets.some(a=>a.role.startsWith('reference_')) || !assets.some(a=>a.role.endsWith('_frame')))
    check(['21:9','16:9','4:3','1:1','3:4','9:16'].includes(ratio) || assets.length && ratio === 'adaptive')
    Object.assign(payload,{seconds,ratio,resolution:'768P',context_ir_enabled:false,aigc_watermark:false})
  }
  const studioInputs=body.studioInputs===undefined?undefined:validatePins(body.studioInputs,assets)
  return {operationId,source,...(studioInputs&&{studioInputs}),context:Object.fromEntries(Object.entries(context).sort()),payload,assets,
    groupId:auth.groupId,keyId:auth.keyId}
}
async function reviewPrompt(ctx,order) {
  check(!ctx.internal || order.source!=='market' || ctx.studioPolicy,503,'STUDIO_POLICY_UNAVAILABLE')
  if(!ctx.studioPolicy)return
  if(order.source==='market'){
    check(/^mkt\.[0-9a-f]{24}$/.test(order.context.tool),403,'SKILL_ENTITLEMENT_REQUIRED')
    const access=await ctx.studioPolicy({userId:ctx.owner,skill:order.context.tool,signal:ctx.signal})
    check(access?.ok===true && typeof access.record==='string' && /^\d{1,18}$/.test(access.record),
      403,'SKILL_ENTITLEMENT_REQUIRED')
    check(!order.marketOrder || order.marketOrder===access.record,409,'SKILL_ENTITLEMENT_CHANGED')
    order.marketOrder=access.record
  }
  const result=await ctx.studioPolicy({userId:ctx.owner,stage:'input',kind:'text',value:order.payload.prompt,signal:ctx.signal})
  check(result?.ok===true,503,'STUDIO_SAFETY_UNAVAILABLE')
}
export async function pricing(auth,order,balance,checkFunds=true) {
  const {model,n,seconds} = order.payload
  check(auth.productionModels.has(model),403,'MEDIA_MODEL_UNAVAILABLE')
  const body = await auth.price(new URLSearchParams(n ? {model,n} : {model,seconds}))
  const info = body?.cheapbuddy, hold = info?.reservation
  const amount = hold?.estimated_amount_usd
  check(body?.model === model && ['paid','free'].includes(info?.billing_mode) &&
    Number.isFinite(info.media_multiplier) && (info.media_multiplier > 0 || info.billing_mode === 'free' && info.media_multiplier === 0) &&
    Number.isFinite(info.quota_per_usd) && info.quota_per_usd > 0 &&
    Number.isSafeInteger(hold?.estimated_quota) && hold.estimated_quota >= 0 &&
    cents(amount) && (info.billing_mode === 'free' ? amount === 0 : amount > 0) &&
    Math.abs(hold.estimated_quota / info.quota_per_usd - amount) < 1e-10 &&
    (n ? hold.basis === 'requested_images' && hold.estimated_images === n :
      hold.basis === 'requested_seconds' && hold.estimated_seconds === seconds),503,'QUOTE_UNAVAILABLE')
  if(checkFunds)check(amount <= balance && amount <= auth.remaining,402,'INSUFFICIENT_BALANCE')
  return {amount,unit:n ? 'image' : 'second',count:n ?? seconds,currency:'USD',
    rate:info.media_multiplier,quota:hold.estimated_quota,quotaPerUSD:info.quota_per_usd,mode:info.billing_mode}
}
export async function mediaWallet(ctx,selected) {
  const auth=await authorize(ctx,selected)
  const group=ctx.account.groups.find(g=>g.id===auth.groupId)
  const empty={credits:0,membershipTier:'free'}
  if(!group?.media)return empty
  const models=[...auth.productionModels].filter(m=>imageModel(m)||videoModel(m))
  if(!models.length)return empty
  // The legacy film verifier compares integer quota against integer quotes.
  // Never use the UI's dollar balance here, or an inferred conversion rate.
  const checks=await Promise.allSettled(models.map(model=>pricing(auth,
    {payload:{model,...(imageModel(model)?{n:1}:{seconds:4})}},ctx.account.balance,false)))
  const rates=checks.filter(row=>row.status==='fulfilled').map(row=>row.value.quotaPerUSD)
  if(!rates.length || new Set(rates).size!==1)return {...empty,credits:null}
  const credits=Math.floor(Math.max(0,Math.min(ctx.account.balance,auth.remaining))*rates[0])
  check(Number.isSafeInteger(credits),503,'INVALID_BALANCE')
  return {credits,membershipTier:'free'}
}
function publicQuote(row,balance) {
  const {groupId,keyId,operationId,payload,source,context} = row.order
  return {quoteId:row.quoteId,operationId,groupId,keyId,model:payload.model,source,context,balance,
    ...row.price,expiresAt:new Date(row.expiresAt).toISOString()}
}
function openJournal(dir) {
  check(dir === ':memory:' || typeof dir === 'string' && isAbsolute(dir),503,'PRIVATE_STORE_REQUIRED')
  let file = ':memory:'
  if (dir !== ':memory:') {
    const root = join(dir,'bridge')
    mkdirSync(root,{recursive:true,mode:0o700})
    const stat = lstatSync(root)
    check(stat.isDirectory() && !(stat.mode & 0o077),503,'PRIVATE_STORE_REQUIRED')
    file = join(root,'receipts.sqlite')
    check(!lstatSync(file,{throwIfNoEntry:false})?.isSymbolicLink(),503,'PRIVATE_STORE_REQUIRED')
  }
  const db = new DatabaseSync(file)
  db.exec(`
    PRAGMA busy_timeout=5000;
    PRAGMA synchronous=FULL;
    CREATE TABLE IF NOT EXISTS approvals (
      owner INTEGER, quote_id TEXT PRIMARY KEY, expires INTEGER, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS operations (
      owner INTEGER, id TEXT, digest TEXT NOT NULL, version INTEGER DEFAULT 1,
      data TEXT NOT NULL, PRIMARY KEY(owner,id));
    CREATE TABLE IF NOT EXISTS images (
      owner INTEGER, id TEXT, ordinal INTEGER, mime TEXT, bytes BLOB,
      PRIMARY KEY(owner,id,ordinal));
  `)
  return db
}
function taskResult(task) {
  const {upstream,...publicTask} = task
  return {task:publicTask}
}
const progress = new Map([
  ['queued','queued'],['pending','queued'],['running','running'],['in_progress','running'],
  ['succeeded','succeeded'],['completed','succeeded'],['failed','failed'],
  ['cancelled','cancelled'],['canceled','cancelled']
])
function observe(db,owner,task,body) {
  if (imageModel(task.model) && Array.isArray(body?.data)) {
    check(body.data.length > 0 && body.data.length <= task.count)
    const files = body.data.map(item=>{
      check(typeof item?.b64_json === 'string')
      const bytes = Buffer.from(item.b64_json,'base64')
      const mime = bytes.toString('hex',0,8) === '89504e470d0a1a0a' ? 'image/png' :
        bytes.toString('hex',0,3) === 'ffd8ff' ? 'image/jpeg' :
          bytes.toString('ascii',0,4)==='RIFF' && bytes.toString('ascii',8,12)==='WEBP' ? 'image/webp' : null
      check(mime && bytes.length > 20 && bytes.length <= 20*1024*1024)
      return {mime,bytes}
    })
    const put = db.prepare('INSERT OR IGNORE INTO images VALUES(?,?,?,?,?)')
    for (const [index,file] of files.entries()) put.run(owner,task.id,index,file.mime,file.bytes)
    task.outputs = files.length
    task.status = files.length === task.count ? 'succeeded':'partial'
    return
  }
  const taskId = body?.id ?? body?.task_id
  check(typeof taskId === 'string' && opaque.test(taskId) && (!task.upstream || task.upstream === taskId))
  task.upstream = taskId
  task.status = progress.get(String(body.status).toLowerCase()) ?? 'unknown'
  if (task.status === 'succeeded' && imageModel(task.model)) task.status = 'unknown'
}
async function mediaAssets(options,ctx,order) {
  if (!order.assets.length) return undefined
  check(options.resolveAsset,503,'ASSET_RESOLVER_REQUIRED')
  const totals = {audio:0,video:0}
  return Promise.all(order.assets.map(async ref=>{
    const result = await options.resolveAsset({userId:ctx.owner,context:order.context,...ref})
    const kind = ref.role.startsWith('reference_') ? ref.role.slice(10) : 'image'
    check(result?.approved === true && result.version === ref.version && result.kind === kind,409,'ASSET_CHANGED')
    const url = new URL(result.url)
    check(url.origin === ctx.relayBase && /^\/v1\/media\/[a-f0-9]{64}$/.test(url.pathname) &&
      !url.username && !url.password && !url.search && !url.hash,409,'ASSET_CHANGED')
    if (kind !== 'image') {
      check(Number.isFinite(result.seconds) && result.seconds >= 2)
      totals[kind] += result.seconds
      check(totals[kind] <= 15)
    }
    const type = kind + '_url'
    return {role:ref.role,type,[type]:{url:url.href}}
  }))
}

export function createProduction(options) {
  const db = openJournal(options.dir ?? process.env.CHEAPBUDDY_STUDIO_DIR)
  const lookup = db.prepare('SELECT digest,version,data FROM operations WHERE owner=? AND id=?')
  const save = db.prepare('UPDATE operations SET data=?,version=version+1 WHERE owner=? AND id=? AND version=?')
  const find = (ctx,key) => lookup.get(ctx.owner,key)
  const store = (ctx,task,version) => {
    const changed = save.run(JSON.stringify(task),ctx.owner,task.id,version)
    if (!changed.changes && task.status!=='unknown') {
      // A receipt may arrive before the initial response. Keep settled amounts
      // while filling in a previously missing result or provider task id.
      const latest = find(ctx,task.id)
      const merged = JSON.parse(latest.data)
      if (merged.status==='unknown' && (!merged.upstream || merged.upstream===task.upstream)) {
        merged.status=task.status
        merged.upstream=task.upstream
        merged.outputs=task.outputs
        save.run(JSON.stringify(merged),ctx.owner,task.id,latest.version)
      }
    }
    return JSON.parse(find(ctx,task.id).data)
  }
  async function quote(ctx,body) {
    const auth = await authorize(ctx,body,true)
    check(ctx.internal || !Object.hasOwn(body,'studioInputs'),403,'REVIEWED_INPUT_REQUIRED')
    const order = normalize(body,auth)
    scopeRemix(ctx,order)
    if (ctx.projectId) {
      check(!order.context.project || ctx.projectId===order.context.project,403,'PROJECT_CHANGED')
      order.context.project=ctx.projectId
    }
    checkTemplateStep(order,ctx.internal)
    await reviewPrompt(ctx,order)
    if(!order.studioInputs)await mediaAssets(options,ctx,order)
    const price = await pricing(auth,order,ctx.account.balance)
    const row = {order,price,quoteId:randomUUID(),expiresAt:ctx.now() + (options.quoteTtl ?? 300000)}
    db.prepare('DELETE FROM approvals WHERE expires<=?').run(ctx.now())
    db.prepare('INSERT INTO approvals VALUES(?,?,?,?)').run(ctx.owner,row.quoteId,row.expiresAt,JSON.stringify(row))
    return {quote:publicQuote(row,ctx.account.balance)}
  }
  async function submit(ctx,body) {
    fields(body,ctx.internal?[...approvedFields,'files']:approvedFields)
    check(uuid.test(body.quoteId) && body.approved === true && cents(body.amount),400,'APPROVAL_REQUIRED')
    const prior=db.prepare("SELECT data FROM operations WHERE owner=? AND json_extract(data,'$.quoteId')=?").get(ctx.owner,body.quoteId)
    if(prior) {
      // Approved quotes can outlive the temporary price snapshot. Replay the
      // original operation after expiry without creating a new reservation.
      const task=JSON.parse(prior.data)
      scopeRemix(ctx,task)
      check(body.amount===task.amount,409,'QUOTE_CHANGED')
      check(!ctx.projectId || ctx.projectId===task.context.project,403,'PROJECT_CHANGED')
      check((!ctx.groupId || ctx.groupId===task.groupId) && (!ctx.keyId || ctx.keyId===task.keyId),403,'IDENTITY_CHANGED')
      return taskResult(task)
    }
    const saved = db.prepare('SELECT data FROM approvals WHERE owner=? AND quote_id=?').get(ctx.owner,body.quoteId)
    check(saved,404,'QUOTE_UNKNOWN')
    const row = JSON.parse(saved.data)
    const {order,price} = row
    scopeRemix(ctx,order)
    check(body.amount === price.amount,409,'QUOTE_CHANGED')
    check(!ctx.projectId || ctx.projectId===order.context.project,403,'PROJECT_CHANGED')
    check((!ctx.groupId || order.groupId === ctx.groupId) && (!ctx.keyId || order.keyId === ctx.keyId),403,'IDENTITY_CHANGED')
    const digest = createHash('sha256').update(JSON.stringify(order)).digest('hex')
    const replay = previous => {
      check(previous.digest === digest,409,'IDEMPOTENCY_CONFLICT')
      return taskResult(JSON.parse(previous.data))
    }
    const previous = find(ctx,order.operationId)
    if (previous) return replay(previous)
    check(ctx.now() < row.expiresAt,409,'QUOTE_EXPIRED')
    // A valid historical approval is not permission to start a newly
    // disabled template step. Completed requests still replay above.
    checkTemplateStep(order,ctx.internal)
    const auth = await authorize(ctx,order,true)
    await reviewPrompt(ctx,order)
    check(!body.files || order.studioInputs,400,'UNEXPECTED_ASSET')
    check(!order.payload.native,409,'QUOTE_CHANGED')
    const live = await pricing(auth,order,ctx.account.balance)
    check(JSON.stringify(live) === JSON.stringify(price),409,'QUOTE_CHANGED')
    const editing=imageModel(order.payload.model)&&order.assets.length>0
    if(editing)check(order.assets.length<=(auth.imageEditLimits[order.payload.model]??0),409,'QUOTE_CHANGED')
    const content=editing ? await approvedImageEdit(ctx,order.payload,order.studioInputs,body.files)
      : order.studioInputs ? await approvedContent(ctx,auth,order.studioInputs,body.files)
      : await mediaAssets(options,ctx,order)
    check(ctx.now() < row.expiresAt,409,'QUOTE_EXPIRED')
    ctx.signal.throwIfAborted()
    const task = {id:order.operationId,requestId:randomUUID(),groupId:order.groupId,keyId:order.keyId,
      quoteId:row.quoteId,source:order.source,context:order.context,model:order.payload.model,
      ...(order.marketOrder&&{marketOrder:order.marketOrder}),
      ...price,balanceAtApproval:ctx.account.balance,status:'unknown',billing:'pending',createdAt:new Date(ctx.now()).toISOString()}
    // Durable claim before the first network write. Losing processes only read.
    const claim = db.prepare('INSERT OR IGNORE INTO operations(owner,id,digest,data) VALUES(?,?,?,?)')
      .run(ctx.owner,task.id,digest,JSON.stringify(task))
    if (!claim.changes) return replay(find(ctx,task.id))
    try {
      // A closed browser is not a cancellation of a potentially accepted job.
      const path = editing ? '/v1/images/edits' : imageModel(task.model) ? '/v1/images/generations' : '/v1/videos'
      const response = await ctx.fetch(ctx.relayBase + path, {
        method:'POST',redirect:'error',signal:AbortSignal.timeout(180000),
        headers:{Authorization:'Bearer ' + auth.secret,...(!editing&&{'Content-Type':'application/json'}),
          'Idempotency-Key':task.requestId,'X-Request-ID':task.requestId},
        body:editing ? content : JSON.stringify({...order.payload,content})
      })
      if (!response.ok) {
        await response.body?.cancel()
        if (response.status >= 400 && response.status < 500 && ![408,409].includes(response.status)) task.status = 'failed'
      } else observe(db,ctx.owner,task,await readJson(response.body,128*1024*1024))
    } catch { task.status = 'unknown' }
    return taskResult(store(ctx,task,1))
  }

  async function status(ctx,task) {
    if (task.upstream && ['queued','running','unknown'].includes(task.status)) {
      try {
        const auth = await authorize(ctx,task,true)
        const path = imageModel(task.model) ? '/v1/images/tasks/' : '/v1/videos/'
        const response = await ctx.fetch(ctx.relayBase + path + task.upstream,{
          headers:{Authorization:'Bearer ' + auth.secret},signal:AbortSignal.any([ctx.signal,AbortSignal.timeout(15000)]),redirect:'error'
        })
        if (response.ok) observe(db,ctx.owner,task,await readJson(response.body,128*1024*1024))
        else await response.body?.cancel()
      } catch { /* No authority to infer failure, refund or retry from a failed poll. */ }
    }
    if (!options.billingReceipt || ['settled','released'].includes(task.billing)) return
    const row=await readReceipt(ctx.owner,task)
    if(row)applyReceipt(task,row)
  }
  async function readReceipt(owner,task) {
    const row = await options.billingReceipt({userId:owner,requestId:task.requestId,keyId:task.keyId,
      model:task.model,quota:task.quota,idempotencyKey:task.requestId})
    if (row)check(row.userId === owner && row.keyId === task.keyId && row.requestId === task.requestId &&
      (row.model==null || row.model===task.model),502,'INVALID_RECEIPT')
    return row
  }
  function applyReceipt(task,row) {
    if (row.reservationId) {
      check(row.reservationId===task.requestId,502,'INVALID_RECEIPT')
      task.reservationId=row.reservationId
    }
    if (row.upstream) {
      check(typeof row.upstream==='string' && opaque.test(row.upstream) && (!task.upstream || task.upstream===row.upstream),
        502,'INVALID_RECEIPT')
      task.upstream=row.upstream
    }
    if (['capture_pending','release_pending'].includes(task.billing)) {
      const final = task.billing === 'capture_pending' ? 'settled' : 'released'
      if (row.status !== final) return
    }
    if (['settled','released'].includes(row.status)) {
      check(Number.isSafeInteger(row.finalQuota) && row.finalQuota >= 0 && row.finalQuota <= task.quota &&
        (row.status !== 'released' || row.finalQuota === 0),502,'INVALID_RECEIPT')
      task.actual = row.finalQuota / task.quotaPerUSD
      if (row.transactionId) {
        check(typeof row.transactionId==='string' && /^[a-zA-Z0-9._:-]{1,256}$/.test(row.transactionId),502,'INVALID_RECEIPT')
        task.transactionId=row.transactionId
      }
    }
    if (['settled','released','capture_pending','release_pending','pending_reconciliation'].includes(row.status)) {
      task.billing = row.status
    }
  }
  async function handle(ctx,path,body,res) {
    if (path === 'quotes') return quote(ctx,body)
    if (path === 'tasks') return submit(ctx,body)
    const [,operationId,resource] = path.split('/')
    const row = find(ctx,operationId)
    check(row,404,'TASK_UNKNOWN')
    const task = JSON.parse(row.data)
    scopeRemix(ctx,task)
    if (!resource) {
      await status(ctx,task)
      return {...taskResult(JSON.stringify(task) === row.data ? task : store(ctx,task,row.version)),balance:ctx.account.balance}
    }
    check(['succeeded','partial'].includes(task.status),409,'NOT_READY')
    if (imageModel(task.model)) {
      const ordinal = Number(body.index ?? 0)
      check(Number.isInteger(ordinal) && ordinal >= 0 && ordinal < task.outputs)
      const file = db.prepare('SELECT mime,bytes FROM images WHERE owner=? AND id=? AND ordinal=?').get(ctx.owner,task.id,ordinal)
      check(file,404,'NOT_FOUND')
      res.writeHead(200,{'Content-Type':file.mime})
      res.end(file.bytes)
    } else {
      const auth = await authorize(ctx,task,true)
      const response = await ctx.fetch(ctx.relayBase + '/v1/videos/' + task.upstream + '/content',{
        redirect:'error',signal:ctx.signal,headers:{Authorization:'Bearer ' + auth.secret}
      })
      if (!response.ok || !response.headers.get('content-type')?.startsWith('video/')) {
        await response.body?.cancel()
        check(false,response.status === 410 ? 410 : 502,'VIDEO_UNAVAILABLE')
      }
      res.writeHead(200,{'Content-Type':response.headers.get('content-type')})
      await pipeline(Readable.fromWeb(response.body),res)
    }
  }
  return {handle,close:()=>db.close(),...productionReviews(db,readReceipt,applyReceipt,options)}
}
