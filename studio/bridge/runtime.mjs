// Bun integration installed after the unmodified shared server starts. The
// original Studio run and canvas approval handlers own the creditLimit field.
// Only the provider's generate call can dispatch, after Studio's safety checks.
import './production-loader.mjs'
import {background} from './background.mjs'
import {installResearch} from './search.mjs'
import {inputSlots,referenceModes,pinInputs} from './references.mjs'
import { join } from 'node:path'
import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash, randomInt, randomUUID } from 'node:crypto'
import { check, imageModel, videoModel, origin } from './account.mjs'
import { checkTemplateStep } from './model-templates.mjs'

const SQLite=process.versions.bun ? (await import('bun:sqlite')).Database : undefined
// The Fari run and the authoritative Relay entry use different identifiers.
// Store only the immutable binding. Amount and state always come from the
// authenticated bridge. An unknown or unfinished receipt must never read as a refund.
function runReceipts(billing,request,getUserId) {
  if (!SQLite || !billing?.readRunReceipt) return
  const original=billing.readRunReceipt
  const db=new SQLite(join(process.env.TOONFLOW_DATA_DIR,'cb-production-receipts.sqlite'),{create:true})
  db.exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS run_receipts (
      actor TEXT NOT NULL, owner TEXT NOT NULL, run TEXT NOT NULL, operation TEXT UNIQUE NOT NULL,
      PRIMARY KEY(actor,run))`)
  const lookup=db.query("SELECT owner,operation FROM run_receipts WHERE actor=? AND run=?")
  const insert=db.query("INSERT OR IGNORE INTO run_receipts VALUES (?,?,?,?)")
  billing.readRunReceipt=async(run,actor)=>{
    const item=lookup.get(actor,run)
    if(!item || item.owner!==String(await getUserId())) return null
    const result=await request('/tasks/'+item.operation)
    if(result.status===404){await result.body?.cancel();return null}
    const {task}=await responseJson(result)
    if (!task.reservationId && !['settled','released'].includes(task.billing)) return null
    return receiptView(task,item.operation)
  }
  return {
    link(actor,owner,run,operation) {
      insert.run(actor,String(owner),run,operation)
      const item=lookup.get(actor,run)
      check(item?.owner===String(owner) && item.operation===operation,409,'IDEMPOTENCY_CONFLICT')
    },
    close(){billing.readRunReceipt=original;db.close()}
  }
}
function receiptView(task,id) {
  check(task.id===id && Number.isSafeInteger(task.quota) && task.quota>0,502,'INVALID_RECEIPT')
  if(!['settled','released'].includes(task.billing))return {status:'reserved',reserved:task.quota,charged:0}
  check(Number.isFinite(task.actual) && task.actual>=0 && Number.isFinite(task.quotaPerUSD) && task.quotaPerUSD>0,502,'INVALID_RECEIPT')
  const charged=Math.round(task.actual*task.quotaPerUSD)
  check(Number.isSafeInteger(charged) && charged>=0 && charged<=task.quota &&
    (task.billing!=='released'||charged===0),502,'INVALID_RECEIPT')
  return {status:task.billing,reserved:task.quota,charged}
}
const ratio = ['21:9','16:9','4:3','1:1','3:4','9:16']
const supported = (type,id) => type === 'image' ? imageModel(id) : type === 'video' && videoModel(id)
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/
// Fari's output moderation verifies the original UUID-shaped receipt contract.
// Use a dedicated UUID namespace to distinguish these operations from text.
const chargePrefix = 'cb4a1d2f-'
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const session = info => [info.userId,info.groupId,info.keyId,info.projectId ?? null]
const token = (type,id,info,payload) => digest([type,id,session(info),payload])
export function quoteOrigin(info,frame,origin) {
  const source=frame||origin?.canvas?'canvas':origin?.film?'template':origin?.session?'chat':origin?'manual':'chat'
  const context=info.projectId?{project:info.projectId}:{}
  if(origin?.project) {
    check(!context.project || context.project===origin.project,403,'PROJECT_CHANGED')
    context.project=origin.project
  }
  if(source==='canvas'||!origin?.session)return {source,context}
  const row=origin.user
  check(row?.role==='user'&&row.entryId,409,'TURN_CHANGED')
  context.session=digest(origin.session)
  context.turn=row.entryId
  if(origin.shot)context.shot=String(origin.shot)
  // The Fari route resolver also follows topic replies and retries. A new
  // turn need not repeat activeSkills. Never take a template from the POST.
  const selection=origin.template
  const explicit=row.turn?.activeSkills?.[0]?.id ?? row.studioTools?.find(item=>item.kind==='template')?.id
  const id=selection ? selection.kind+'.'+selection.id : explicit
  if(selection && explicit?.startsWith('mkt.'))check(false,409,'TEMPLATE_CONTEXT_CHANGED')
  if(id?.startsWith('mkt.')) {
    check(/^mkt\.[a-f0-9]{24}$/.test(id),403,'MARKET_SKILL_REQUIRED')
    return {source:'market',context:{...context,tool:id}}
  }
  if(row.automation) {
    check(selection?.engine!=='model',403,'TEMPLATE_CONTEXT_REQUIRED')
    check(uuid.test(row.automation.taskId)&&uuid.test(row.automation.runId),403,'INVALID_AUTOMATION')
    return {source:'automation',context:{...context,tool:row.automation.taskId,version:row.automation.runId}}
  }
  if(id&&/^(motion|opuscar)\.[a-zA-Z0-9_.-]{1,73}$/.test(id)) {
    return {source:'template',context:{...context,tool:id}}
  }
  return {source,context}
}
function editLimit(info,id) {
  if(!imageModel(id)||!Array.isArray(info?.imageEditModels)||!info.imageEditModels.includes(id))return 0
  const limit=info.imageEditLimits?.[id]
  if(limit===undefined)return 1
  return Number.isSafeInteger(limit)?Math.min(4,Math.max(0,limit)):0
}
function capabilities(id,limit=0) {
  const image = imageModel(id)
  return {
    type:image ? 'image':'video',providerId:'multiTenant',providerLabel:'CheapBuddy',
    modelId:id,label:id,routeId:id,supportsPrice:true,priceLabel:'CheapBuddy',rules:[],
    ...(image ? {imageSizes:['1024x1024'],imageRatios:['1:1'],textMaxChars:10000,
       ...(limit&&{mode:['text','singleImage',...(limit>1?['multiReference']:[])],referenceImageMinCount:limit>1?2:1,referenceImageMaxCount:limit,
         referenceImageFormats:['image/png','image/jpeg','image/webp']})} :
      {mode:referenceModes,...(process.env.CB_TEST_FIXTURES==='local-only'&&{audio:false}),durationResolutionMap:[{duration:Array.from({length:12},(_,i)=>i+4),resolution:['768P'],ratio}],
        textMaxChars:7000})
  }
}
function parameters(type,id,value,info) {
  check(value?.providerId === 'multiTenant' && value.modelId === id && typeof value.prompt === 'string' &&
    value.prompt.trim().length,400,'MEDIA_REQUEST_INVALID')
  const fields = ['providerId','modelId','prompt','outputDirectory','other','images','ratio',
    ...(type==='image'?['size']:['resolution','duration','mode','videos','audios','referenceOrder','firstFrame','lastFrame'])]
  // Reject unsupported controls and references instead of billing a different request.
  check(Object.entries(value).every(([key,v])=>v === undefined || fields.includes(key)) &&
    !Object.keys(value.other ?? {}).length &&
    !value.referenceOrder?.length,422,'MEDIA_OPTION_UNAVAILABLE')
  if (type==='image') {
    check((value.size ?? '1024x1024')==='1024x1024' && (value.ratio ?? '1:1')==='1:1',422,'MEDIA_OPTION_UNAVAILABLE')
    const images=value.images??[]
    check(Array.isArray(images)&&images.length<=4,422,'MEDIA_OPTION_UNAVAILABLE')
    if(!images.length)return {model:id,prompt:value.prompt.trim(),n:1}
    check(images.length<=editLimit(info,id),403,'IMAGE_EDIT_NOT_AUTHORIZED')
    const refs=inputSlots({images,mode:referenceModes.find(Array.isArray)})
    return {model:id,prompt:value.prompt.trim(),n:1,refs}
  }
  check((value.resolution ?? '768P').toUpperCase()==='768P' &&
    Number.isInteger(value.duration) && value.duration >= 4 && value.duration <= 15 &&
    ratio.includes(value.ratio ?? '16:9'),422,'MEDIA_OPTION_UNAVAILABLE')
  const refs=inputSlots(value)
  return {model:id,prompt:value.prompt.trim(),ratio:value.ratio ?? '16:9',seconds:value.duration,
    ...(refs.length&&{refs})}
}
async function responseJson(result) {
  if (!result.ok) {
    await result.body?.cancel()
    check(false,result.status,'MEDIA_BRIDGE_UNAVAILABLE')
  }
  return result.json()
}

// Provider VM source is static. No substituted user text, authorization headers
// or provider secrets. The Bun parent injects its internal grant in fetch.
export const providerSource = `
async function resume(ctx,id) {
  if (!/^[a-f0-9-]{36}$/.test(id)) throw Error("Invalid receipt")
  const path=ctx.config.base+"/tasks/"+id
  for (let i=0;i<300;i++) {
    ctx.signal?.throwIfAborted()
    const result=await ctx.tool.fetch(path)
    if(!result.ok)throw Error("Receipt unavailable")
    const {task}=await result.json()
    if(task.id!==id||task.model!==ctx.config.model)throw Error("Receipt conflict")
    if(["failed","cancelled"].includes(task.status)||task.billing==="released"){
      throw Object.assign(Error("Media task failed"),{code:"MEDIA_TASK_FAILED"})
    }
    if(task.status==="succeeded"&&task.billing==="settled"){
      const file=await ctx.tool.fetch(path+"/content")
      const mimeType=file.headers.get("content-type")?.split(";")[0]
      if(!file.ok||!mimeType?.startsWith(ctx.config.type+"/"))throw Error("Output unavailable")
      return [{type:"binary",data:Buffer.from(await file.arrayBuffer()),mediaType:ctx.config.type,mimeType}]
    }
    if(task.status==="unknown"||task.billing==="pending_reconciliation")break
    await new Promise(done=>setTimeout(done,2000))
  }
  throw Error("Receipt pending. Check this task before retrying.")
}
async function submit(ctx,input) {
  const {base,model,booking}=ctx.config
  if(!booking||input.model!==model)throw Error("Approve a new quote in Studio")
  const {operationId,quoteId,amount}=booking
  const refs=[input.firstFrame,input.lastFrame,...(input.images||[]),...(input.videos||[]),...(input.audios||[])].filter(Boolean)
  const files=refs.map(file=>{
    if(file.type!=='base64'||typeof file.data!=='string')throw Error("Invalid project file")
    return {data:file.data,mimeType:file.mimeType}
  })
  await ctx.saveTaskData?.({operationId})
  const result=await ctx.tool.fetch(base+"/tasks",{method:"POST",headers:{"content-type":"application/json"},
    body:JSON.stringify({quoteId,amount,approved:true,...(files.length&&{files})})})
  if(!result.ok)throw Object.assign(Error("Quote changed or access revoked"),{status:result.status})
  if((await result.json()).task?.id!==operationId)throw Error("Receipt conflict")
  return resume(ctx,operationId)
}
export default {
  id:"cheapBuddyMedia",label:"CheapBuddy",models:[],
  async generateImage(input){return submit(this,input)},
  async generateVideo(input){return submit(this,input)},
  async resumeTask(data){return resume(this,data.operationId)}
}
`

export async function readProductionWallet(request) {
  // Automation / A2A has a separate revocable text-only budget. Its session
  // revalidation must not depend on a media SKU or query the owner's wallet.
  if(background()){
    await responseJson(await request('/identity'))
    return {credits:0,membershipTier:'free',wallets:[],transactions:[]}
  }
  const {credits,membershipTier}=await responseJson(await request('/wallet'))
  check(membershipTier==='free'&&(credits===null||Number.isSafeInteger(credits)&&credits>=0),503,'INVALID_BALANCE')
  return {credits,membershipTier,wallets:[],transactions:[]}
}

export function installProduction({gateway,request,getUserId,base=process.env.CB_BRIDGE_ORIGIN,now=Date.now}) {
  const address = origin(base)
  check(address && new URL(address).hostname === '127.0.0.1',503,'LOOPBACK_REQUIRED')
  const original = {...gateway}
  const uninstallResearch=installResearch(request)
  // A restart invalidates outstanding approval offers. Previously submitted
  // operations are recovered by id through the original provider checkpoint.
  const quotes = new Map(), bookings = new Map()
  const preview = new AsyncLocalStorage(), canvas = new AsyncLocalStorage()
  const billing = globalThis[Symbol.for('fari.studio.billing')]
  const runs = runReceipts(billing,request,getUserId)
  // Shared Studio also exposes provider-level execution helpers. Those can
  // skip the native /run or canvas approval, including with a legacy route.
  // They keep their text path only. No second Fari wallet can be charged.
  const restore=[]
  // Keep refresh/end available for existing sessions. RTC creation and
  // quotations have no billable product in this Relay.
  const adventureKey=Symbol.for('fari.studio.adventure')
  const adventure=globalThis[adventureKey]
  if(adventure){
    const deny=()=>{check(false,403,'MEDIA_BRIDGE_REQUIRED')}
    const scoped={quote:deny,start:deny,refresh:(...args)=>adventure.refresh(...args)}
    globalThis[adventureKey]=scoped
    restore.push(()=>{if(globalThis[adventureKey]===scoped)globalThis[adventureKey]=adventure})
  }
  function onlyText(obj,key,kind) {
    if(typeof obj?.[key]!=='function')return
    const original=obj[key]
    obj[key]=function(arg,...rest){
      check(kind(arg)==='text',403,'MEDIA_BRIDGE_REQUIRED')
      return original.call(this,arg,...rest)
    }
    restore.push(()=>{obj[key]=original})
  }
  onlyText(billing,'reserve',input=>input?.route?.type)
  onlyText(billing,'quote',route=>route?.type)
  onlyText(billing,'routingCost',route=>route?.type)
  onlyText(gateway,'reserve',execution=>execution?.route?.type)
  onlyText(gateway,'run',input=>input?.execution?.route?.type)
  onlyText(gateway,'captureAlternate',type=>type)
  if(original.alternatives)gateway.alternatives=(type,...args)=>
    type==='text'?original.alternatives(type,...args):Promise.resolve([])
  const oldCanvas = billing?.withCanvasQuote
  if (billing) billing.withCanvasQuote = (scope,firm,fn)=>canvas.run({scope,firm:!!scope && firm===true},fn)
  const reuse = billing?.withPreviewReuse
  if (reuse) billing.withPreviewReuse = function(scope,callback,...rest) {
    return reuse.call(this,scope,()=>preview.run(true,callback),...rest)
  }
  const inspect = async () => responseJson(await request('/identity'))
  // This per-request response replaces Fari's product-tier regexes for the
  // exact models already authorized by /identity. No process-global policy or
  // subscription upgrade: the catalog, quotes and dispatch recheck the group.
  const oldPolicy=billing?.getModelPolicy
  if(billing)billing.getModelPolicy=async(_force,{signal}={})=>{
    signal?.throwIfAborted()
    const {models=[],mediaModels=[]}=await inspect()
    signal?.throwIfAborted()
    const text=models.filter(id=>typeof id==='string'&&!imageModel(id)&&!videoModel(id))
    const media=background()?[]:mediaModels.filter(id=>imageModel(id)||videoModel(id))
    return {models:[...new Set([...text,...media])].map(model_key=>({model_key,min_tier:'free'}))}
  }
  async function verify(type,provider,id) {
    check(!background(),403,'MEDIA_AUTH_REQUIRED')
    const info = await inspect()
    check(provider === 'multiTenant' && supported(type,id) && info.mediaModels?.includes(id),403,'MEDIA_MODEL_UNAVAILABLE')
    return info
  }
  function prune() {
    const current = now()
    for (const [key,entry] of quotes) if (entry.expires <= current) quotes.delete(key)
    for (const [key,entry] of bookings) if (entry.expires <= current) bookings.delete(key)
  }
  async function receipt(chargeId,userId,final) {
    const operationId = chargeId
    const current = [...bookings.values()].find(x=>x.chargeId===chargeId)
    check(uuid.test(operationId) && uuid.test(userId) && (!current || current.actor===userId),403,'INVALID_CHARGE')
    if (getUserId) check(await getUserId(),401,'LOGIN_REQUIRED')
    const result = await request('/tasks/'+operationId)
    // Studio validates its local booking immediately before launching the
    // provider. Before that first dispatch, no Relay transaction exists yet.
    if (result.status===404) {
      await result.body?.cancel()
      prune()
      const entry = [...bookings.values()].find(x=>x.chargeId===chargeId)
      if (final) return {status:'held'}
      check(entry && entry.owner===(await inspect()).userId,409,'APPROVAL_REQUIRED')
      return {id:chargeId,status:'reserved',amount:String(entry.maximum),currency:'credits'}
    }
    const {task} = await responseJson(result)
    const view=receiptView(task,operationId)
    if(view.status==='reserved' && final)return {status:'held'}
    return {id:chargeId,status:view.status,amount:String(view.status==='reserved'?view.reserved:view.charged),
      currency:'credits',capped:false}
  }
  Object.assign(gateway,{
    async catalog(types) {
      // The native text adapter emits protocol and limits but omits type.
      // Request text alone, then mark those entries for the outer group filter.
      const existing = types.includes('text')?(await original.catalog(['text']))
        .filter(m=>m.type==='text'||!m.type&&m.protocol).map(m=>({...m,type:'text'})):[]
      if (background()||!types.some(t=>t==='image'||t==='video')) return existing
      const info = await inspect()
      const items = [...new Set(info.mediaModels ?? [])].filter(id=>types.some(type=>supported(type,id)))
      return [...existing,...items.map(id=>capabilities(id,editLimit(info,id)))]
    },
    async quoteRequest(type,provider,id,value,tools) {
      if (type==='text') return original.quoteRequest(...arguments)
      const info = await verify(type,provider,id)
      const payload = parameters(type,id,value,info), operationId = chargePrefix+randomUUID().slice(9)
      const frame = canvas.getStore()
      const {source,context}=quoteOrigin(info,frame,tools?.cbOrigin)
      const {refs=[],...params}=payload
      const dimensions=type==='image'?{size:'1024x1024'}:{resolution:'768P'}
      checkTemplateStep({source,context,payload:{...params,...dimensions},assets:refs},true)
      const pins=await pinInputs(refs,tools)
      const body = {...params,...(pins.length&&{assets:pins.map(({id,version,role})=>({id,version,role})),studioInputs:pins}),
        groupId:info.groupId,keyId:info.keyId,source,operationId,context}
      const {quote} = await responseJson(await request('/quotes',{method:'POST',
        headers:{'content-type':'application/json'},body:JSON.stringify(body)}))
      check(quote?.model===id && quote.operationId===operationId && uuid.test(quote.quoteId) &&
        quote.groupId===info.groupId && quote.keyId===info.keyId && Date.parse(quote.expiresAt)>now() &&
        Number.isSafeInteger(quote.quota) && quote.quota>0 && quote.quota<=2147483647,503,'QUOTE_UNAVAILABLE')
      prune()
      const hash = token(type,id,info,payload)
      const tariff = digest([hash,pins,source,context,frame?.scope,quote.quota,quote.amount,quote.quotaPerUSD,quote.rate,quote.mode])
      // The existing Quick UI compares the preview's revision with the firm
      // quote after the user clicks Generate. Only promote an identical,
      // unclaimed preview. Independent firm quotes always have distinct IDs.
      const prior = !frame && [...quotes.entries()].find(([,item])=>item.preview && item.tariff===tariff)
      let revision = prior?.[0]
      if (!revision) {
        do revision=randomInt(1,1073741824)
        while (quotes.has(revision))
      }
      // A film is priced as a batch. Studio compares the *rate revision*
      // across all rows, while each DB run must retain its own unforgeable
      // approval. The public batch number is never a key into quotes.
      let batchKey,batchRevision
      if(tools?.cbOrigin?.batch&&context.session&&context.turn&&context.shot){
        batchKey=digest([session(info),context.project,context.session,context.turn,source,
          context.tool,context.version,type,id,quote.quotaPerUSD,quote.rate,quote.mode])
        batchRevision=[...quotes.values()].find(item=>item.batchKey===batchKey)?.batchRevision
        // Disjoint ranges prevent a displayed rate revision from being used
        // as an individual supplier authorization.
        if(!batchRevision)batchRevision=randomInt(1073741824,2147483648)
      }
      quotes.set(revision,{hash,tariff,batchKey,batchRevision,scope:frame?.scope??(pins.length||tools?.cbOrigin?tools.directory:null),preview:frame?!frame.firm:!!preview.getStore(),expires:Date.parse(quote.expiresAt),
        maximum:quote.quota,booking:{operationId,quoteId:quote.quoteId,amount:quote.amount}})
      return {currency:'credits',amount:String(quote.quota),revision,...(batchRevision&&{batchRevision}),reservesMaximum:true,
        comparisonCostUsd:quote.amount,usageUnit:type==='video'?'videoSeconds':'requested_images'}
    },
    async capture(type,provider,id,value) {
      if (type==='text') return original.capture(...arguments)
      const info = await verify(type,provider,id)
      return 'cb:'+randomUUID()+':'+token(type,id,info,parameters(type,id,value,info))
    },
    async reserveSnapshot(type,provider,id,snapshot,value,context,signal) {
      if (type==='text') return original.reserveSnapshot(...arguments)
      const info = await verify(type,provider,id)
      const hash = token(type,id,info,parameters(type,id,value,info))
      const {actor,requestId,creditLimit,payload} = context
      check(actor?.role==='user' && uuid.test(actor.id) && uuid.test(requestId) &&
        typeof snapshot==='string' && snapshot.startsWith('cb:') && snapshot.endsWith(':'+hash) &&
        token(type,id,info,parameters(type,id,payload,info))===hash,403,'MEDIA_REQUEST_INVALID')
      prune()
      const offer = quotes.get(creditLimit?.revision)
      check(offer && !offer.preview && (!offer.scope || offer.scope===context.scope) && offer.hash===hash && offer.maximum===creditLimit.maximum,409,'APPROVAL_REQUIRED')
      const key = digest([actor.id,requestId,snapshot])
      check((!offer.claim || offer.claim===key) && (!bookings.has(snapshot)||bookings.get(snapshot)===offer),
        409,'IDEMPOTENCY_CONFLICT')
      signal?.throwIfAborted()
      runs?.link(actor.id,info.userId,requestId,offer.booking.operationId)
      offer.claim = key
      offer.owner = info.userId
      offer.actor = actor.id
      offer.chargeId = offer.booking.operationId
      bookings.set(snapshot,offer)
      // The CheapBuddy Relay is the sole authority to reserve and settle money.
      return offer.chargeId
    },
    async resolve(type,provider,id,snapshot,value) {
      if (type==='text') return original.resolve(...arguments)
      const info = await verify(type,provider,id)
      prune()
      const approval = bookings.get(snapshot)
      if (value) {
        const hash = token(type,id,info,parameters(type,id,value,info))
        check(!snapshot || snapshot.startsWith('cb:') && snapshot.endsWith(':'+hash) &&
          (!approval || approval.hash===hash),409,'MEDIA_REQUEST_CHANGED')
      } else check(!approval,409,'MEDIA_REQUEST_CHANGED')
      const route = {type,providerId:'cheapBuddyMedia',upstreamModelId:id,publicId:id,label:id,enabled:true}
      return {route,upstream:{source:providerSource,upstreamModelId:id,
        config:{base:address,model:id,type,...(approval&&{booking:approval.booking})}}}
    },
    async getCharge(id,userId) {
      return id?.startsWith(chargePrefix) ? receipt(id,userId,false) : original.getCharge(...arguments)
    },
    async finalize(id,userId) {
      return id?.startsWith(chargePrefix) ? receipt(id,userId,true) : original.finalize(...arguments)
    }
  })
  return {uninstall(){
    runs?.close()
    uninstallResearch()
    for (const restoreMethod of restore)restoreMethod()
    if (reuse) billing.withPreviewReuse=reuse
    if (billing) { if (oldPolicy) billing.getModelPolicy=oldPolicy; else delete billing.getModelPolicy }
    if (billing) { if (oldCanvas) billing.withCanvasQuote=oldCanvas; else delete billing.withCanvasQuote }
    Object.assign(gateway,original)
    quotes.clear(); bookings.clear()
  }}
}
