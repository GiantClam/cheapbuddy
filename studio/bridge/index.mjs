import {account,authorize,BridgeError,check,groupList,id,origin,readJson} from './account.mjs'
import {catalog,endpoints,verifiedRoutes} from './routing.mjs'
import {chat} from './text.mjs'
import {research} from './search.mjs'

const prefix = '/chat/api/bridge/'
const native = new Map(Array.from(endpoints, ([protocol,path])=>[path.slice(1),protocol]))

function json(res, status, data) {
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'})
  res.end(JSON.stringify(data))
}
function failure(res,error,isNative) {
  if (res.destroyed || res.writableEnded) return
  const {status,code} = error instanceof BridgeError ? error : {status:502,code:'BRIDGE_UNAVAILABLE'}
  if (res.headersSent) {
    res.end('data: ' + JSON.stringify(isNative ? {error:{type:'upstream_error',message:code}} : {type:'error',code}) + '\n\n')
  } else json(res,status,isNative ? {error:{type:'bridge_error',message:code}} : {code,...(status===422 && /^[a-zA-Z0-9_-]{1,128}$/.test(error?.feedbackId||'')?{feedbackId:error.feedbackId}:{})})
}
async function parse(req) {
  check(/^application\/json(\s*;|$)/i.test(req.headers['content-type'] || ''),415,'JSON_REQUIRED')
  try {
    const body = await readJson(req,140*1024*1024)
    check(body && typeof body === 'object' && !Array.isArray(body))
    return body
  } catch(error) {
    if (error instanceof SyntaxError) throw new BridgeError(400,'INVALID_JSON')
    throw error
  }
}
function environmentRoutes() {
  try { return JSON.parse(process.env.CHEAPBUDDY_CHAT_ROUTES || '[]') }
  catch { throw new BridgeError(503,'INVALID_ROUTES') }
}
export function createBridge(options={}) {
  const setup = {
    accountBase:origin(options.accountBase ?? process.env.SUB2API_URL),
    relayBase:origin(options.relayBase ?? process.env.CHEAPBUDDY_RELAY_URL),
    routes:verifiedRoutes(options.routes ?? environmentRoutes()),
    memberships:new Set((options.membershipGroupIds ?? [
      process.env.VITE_CHEAPBUDDY_MEMBER_STANDARD_GROUP_ID,process.env.VITE_CHEAPBUDDY_MEMBER_PRO_GROUP_ID
    ]).filter(Boolean).map(id)),
    studioPolicy:options.studioPolicy,
    fetch:options.fetch ?? globalThis.fetch,now:options.now ?? Date.now,confirmRetry:options.confirmRetry,
    streamTimeout:options.streamTimeout ?? 300000,retryDelay:options.retryDelay ?? 300
  }
  let production
  const orders=()=>production ??= import('./production.mjs').then(({createProduction})=>createProduction(options))
  const internallyAuthenticated = new WeakSet()
  const handle = async (req,res,identity) => {
    if (!req.url?.startsWith(prefix)) return false
    res.setHeader('Cache-Control','private, no-store')
    res.setHeader('X-Content-Type-Options','nosniff')
    const controller = new AbortController()
    const closed = () => controller.abort()
    res.once('close',closed)
    const raw = req.url.startsWith(prefix + 'v1/')
    try {
      const url = new URL(req.url,'http://localhost')
      check(url.pathname.startsWith(prefix),404,'NOT_FOUND')
      const path = url.pathname.slice(prefix.length)
      const query = Object.fromEntries(url.searchParams)
      const get = req.method === 'GET', post = req.method === 'POST'
      const taskPath = /^tasks\/[a-f\d-]{36}(?:\/content)?$/.test(path)
      check(post && path==='search' && internallyAuthenticated.has(req) || get && path==='wallet' && internallyAuthenticated.has(req) || get && ['groups','models','v1/models'].includes(path) || get && taskPath ||
        post && (native.has(path) || ['quotes','tasks','chat'].includes(path)),404,'NOT_FOUND')
      check(identity?.userId && identity.token,401,'LOGIN_REQUIRED')
      const ctx = {...setup,internal:internallyAuthenticated.has(req),projectId:identity.projectId,signal:controller.signal,owner:id(identity.userId),token:identity.token,
        groupId:identity.groupId == null ? null : id(identity.groupId),
        keyId:identity.keyId == null ? null : id(identity.keyId)}
      ctx.account = await account(ctx)
      const body = post ? await parse(req) : query
      if (path==='search'){
        const auth=await authorize(ctx,{groupId:ctx.groupId,keyId:ctx.keyId})
        json(res,200,await research(ctx,auth,body))
      } else if (path==='wallet'){
        const {mediaWallet}=await import('./production.mjs')
        json(res,200,await mediaWallet(ctx,{groupId:ctx.groupId,keyId:ctx.keyId}))
      } else if (path === 'groups') {
        json(res,200,groupList(ctx.account))
      } else if (path === 'quotes' || path === 'tasks' || taskPath) {
        const value = await (await orders()).handle(ctx,path,body,res)
        if (value) json(res,200,value)
      } else {
        const choice = raw ? {groupId:req.headers['x-cheapbuddy-group'] ?? ctx.groupId,
          keyId:req.headers['x-cheapbuddy-key-id'] ?? ctx.keyId} : body
        const auth = await authorize(ctx,choice)
        if (path === 'models') {
          const result = catalog(auth,query)
          if (!ctx.account.groups.find(g=>g.id === auth.groupId).media) result.mediaModels = []
          json(res,200,result)
        } else if (path === 'v1/models') {
          const ids = new Set(auth.routes.map(route=>route.id))
          json(res,200,{object:'list',data:[...ids].map(id=>({id,object:'model'}))})
        } else await chat(ctx,res,auth,body,native.get(path))
      }
    } catch(error) {
      failure(res,error,raw)
    } finally { res.off('close',closed) }
    return true
  }
  // Only the authenticated loopback server calls this member. An HTTP
  // header or an untrusted request body cannot mark provider input as reviewed.
  handle.internal=async(req,res,identity)=>{
    internallyAuthenticated.add(req)
    try{return await handle(req,res,identity)}
    finally{internallyAuthenticated.delete(req)}
  }
  // These methods are intentionally separate from the customer URL router.
  // A trusted caller must independently authorize a server-derived actor.
  for(const action of ['list','reconcile'])handle[action]=async (actor,params)=>{
    check(Number.isSafeInteger(actor?.userId) && actor.userId>0,403,'REVIEW_FORBIDDEN')
    const who=Object.freeze({userId:actor.userId})
    let permitted=false
    try{permitted=await options.authorizeProductionReview?.(who,action)}catch{}
    check(permitted===true,403,'REVIEW_FORBIDDEN')
    return (await orders())[action](who,params)
  }
  // Server-only access to the same journal, pricing and group checks as Studio.
  handle.mediaScope=async(session,signal,{readReceipt=false}={})=>{
    check(typeof options.billingReceipt==='function',503,'RECEIPT_UNAVAILABLE')
    const ctx={...setup,owner:id(session.userId),groupId:id(session.groupId),keyId:id(session.keyId),
      signal,token:session.token}
    ctx.account=await account(ctx,{readReceipt})
    const auth=await authorize(ctx,ctx,true)
    return {auth,balance:ctx.account.balance,
      // Neither scope nor run identity can be selected on the public bridge.
      async run(runId,path,params={},stream){
        check(!readReceipt||/^tasks\/[a-f0-9-]{36}(?:\/content)?$/.test(path),403,'READ_ONLY')
        check(typeof runId==='string'&&/^[a-f0-9-]{36}$/.test(runId),403,'INVALID_RUN')
        return (await orders()).handle({...ctx,internal:true,remixId:runId},path,params,stream)
      },
      async review(value,mime,stage){
        if(options.reviewRemixMedia)return options.reviewRemixMedia(ctx.owner,value,mime,stage,signal)
        const {reviewStudioRequest}=await import('../market/policy.mjs')
        const reply=await reviewStudioRequest(ctx.owner,'https://web.farivideo.com/api/v1/studio/safety/review',
          {method:'POST',signal,headers:{'Content-Type':mime.startsWith('image/')?'application/octet-stream':mime,
           'X-Fari-Studio-Safety-Stage':stage},body:value})
        check(reply.status===204,reply.status===422?422:503,reply.status===422?'STUDIO_CONTENT_BLOCKED':'STUDIO_SAFETY_UNAVAILABLE')
        return true
      }
    }
  }
  handle.close = async () => (await production)?.close()
  return handle
}

export {relayReceiptReader} from './receipts.mjs'
