// Bun entry. Boot the unmodified shared service, then attach the local transports.
import {AsyncLocalStorage} from 'node:async_hooks'
import {randomUUID} from 'node:crypto'
import {join} from 'node:path'
import {Database} from 'bun:sqlite'
import {installProduction,readProductionWallet} from './bridge/runtime.mjs'
import {textControls} from './bridge/search.mjs'
import {reviewStudioRequest} from './market/policy.mjs'
import {marketMethods} from './market/bridge.mjs'
import {backgroundLedger,background} from './bridge/background.mjs'
const ctx=new AsyncLocalStorage()
let ledger
const fixture=process.env.CB_TEST_FIXTURES==='local-only'
const address=process.env.CB_BRIDGE_ORIGIN
const network=globalThis.fetch
function grant(){
  const value=ctx.getStore()
  if(!value)throw Object.assign(Error('Select your CheapBuddy group again'),{status:401})
  return value
}
async function request(path,init={}){
  const url=new URL(address+path)
  if(!path.startsWith('/')||url.origin!==address) throw Error('Unknown internal route')
  ledger?.check()
  if(background()&&!['/identity','/wallet','/v1/chat/completions','/v1/responses','/v1/messages'].includes(path))throw Object.assign(Error('Text-only background authorization'),{status:403})
  const headers=new Headers(init.headers)
  headers.set('authorization','Bearer '+grant())
  return network(url,{...init,headers,redirect:'error'})
}
async function identity(){
  const r=await request('/identity')
  if(!r.ok)throw Object.assign(Error('Studio session expired'),{status:401})
  return r.json()
}
globalThis.fetch=Object.assign(async function(input,init){
  const url=new URL(input?.url??input)
  if(address&&url.origin===address) {
    const req=new Request(input,init)
    return request(url.pathname+url.search,{method:req.method,headers:{'content-type':'application/json'},signal:req.signal,body:req.body,duplex:'half'})
  }
  // The local verification harness can only answer the specific known test service.
  if(fixture&&url.origin==='https://web.farivideo.com'&&['review','rewrite','reference'].some(kind=>url.pathname==='/api/v1/studio/safety/'+kind)) {
    return reviewStudioRequest((await identity()).userId,input,init)
  }
  return network(input,init)
},network)
if(fixture){
  const {startFixtureWorker}=await import('./fixture-worker.mjs')
  const {connector,mcpOrigin,teamOrigin}=await import('./fixtures/connectors.mjs')
  process.env.FARI_STUDIO_MCP_ORIGINS=mcpOrigin
  process.env.FARI_STUDIO_A2A_ORIGINS=teamOrigin
  const local=globalThis.fetch
  globalThis.fetch=Object.assign(async(input,init)=>{
    const url=new URL(input?.url??input)
    if([mcpOrigin,teamOrigin].includes(url.origin))return connector(url,input,init)
    return local(input,init)
  },local)
  const {bridge,catalog}=await startFixtureWorker(process.argv[2])
  globalThis[Symbol.for('fari.studio.accountMedia')]=bridge
  process.env.FARI_STUDIO_EXTENSION_CATALOG=catalog.path
  process.env.FARI_STUDIO_EXTENSION_TRUST_KEY=catalog.trust
  process.env.FARI_STUDIO_A2A='1'
}
if(address){
  globalThis[Symbol.for('cheapbuddy.installBackground')]=billing=>{
    const db=new Database(join(process.env.TOONFLOW_DATA_DIR,'cb-task-budget.sqlite'),{create:true})
    ledger=backgroundLedger(db,{identity,enter:(token,fn)=>ctx.run(token,fn),async resume({owner,grp,key_id}){
      const reply=await network(address+'/resume-run',{method:'POST',redirect:'error',signal:AbortSignal.timeout(5000),
        headers:{authorization:'Bearer '+process.env.CB_TASK_AUTHORITY,'content-type':'application/json'},body:JSON.stringify({owner,grp,key_id})})
      if(!reply.ok)throw Object.assign(Error('Reauthorize this account and group to resume'),{status:403})
      return (await reply.json()).grant
    }})
    const original=billing.withAutomation.bind(billing)
    Object.assign(billing,ledger.methods,{
      withAutomation:(scope,run,fn)=>ledger.methods.withAutomation(scope,run,()=>original(scope,run,fn)),
      prepareStudioDelegationBudget(scope,maximum){
        const parent=grant()
        if(background()||!Number.isInteger(maximum)||maximum<1||maximum>60)throw Error('Invalid specialist budget')
        let claimed=false
        return async signal=>{
          signal.throwIfAborted()
          if(claimed)throw Object.assign(Error('Approval already used'),{status:409})
          claimed=true
          await ctx.run(parent,()=>ledger.methods.authorizeAutomation(scope,{runLimit:maximum,totalLimit:maximum}))
          const release=()=>ledger.methods.revokeAutomation(scope)
          if(signal.aborted){await release();signal.throwIfAborted()}
          return {run:fn=>billing.withoutStudioWebGrant(()=>billing.withAutomation(scope,scope.taskId,fn)),release}
        }
      }
    })
  }
}
await import('../.local/adapter/cb-shared-server.mjs')
const billing=globalThis[Symbol.for('fari.studio.billing')]
const withGrant=billing.withGrant
billing.withGrant=(token,fn,expires)=>ctx.run(token,()=>withGrant(token,fn,expires))
Object.assign(billing,marketMethods(async()=>(await identity()).userId))
if(address) {
  const {modelGateway:gateway}=await import(join(process.argv[2],'apps/server/src/utils/multiTenant/gateway.ts'))
  installProduction({gateway,request,getUserId:async()=>(await identity()).userId})
  const routes=JSON.parse(process.env.CB_STUDIO_ROUTES||'[]')
  const protocols={chat:'openai-completions',messages:'anthropic-messages',responses:'openai-responses'}
  const providers=[], offers=[]
  for(const [protocol,api] of Object.entries(protocols)) {
    const models=[]
    for(const item of routes.filter(x=>x.protocol===protocol&&x.enabled!==false)) {
      if(offers.some(x=>x.publicId===item.id))continue
      if(!/^[a-zA-Z0-9][\w.:-]{0,127}$/.test(item.id))continue
      const {id,label=id,inputPerMillion,outputPerMillion}=item
      if(![inputPerMillion,outputPerMillion].every(v=>Number.isFinite(v)&&v>=0))continue
      const price={mode:'perMillionTokens',currency:'USD',input:String(inputPerMillion),output:String(outputPerMillion),cacheRead:'0',cacheWrite:'0'}
      models.push({id,label,contextWindow:item.contextWindow,maxOutputTokens:item.maxOutputTokens})
      offers.push({id:randomUUID(),publicId:id,label,type:'text',target:'backend',providerId:'cheapbuddy-'+protocol,
        upstreamModelId:id,enabled:true,salePrice:price,costPrice:price})
    }
    if(models.length)providers.push({kind:'text',id:'cheapbuddy-'+protocol,label:'CheapBuddy',config:{
      apiUrl:address+'/v1',protocol:api,apiKey:'runtime-session',models}})
  }
  const published=gateway.catalog.bind(gateway)
  gateway.catalog=async(types)=>{
    const items=await published(types)
    if(!ctx.getStore()||!types.includes('text'))return items
    const info=await identity()
    const map=new Map(routes.filter(x=>x.groupId===info.groupId&&info.models.includes(x.id)).map(x=>[x.id,x]))
    return items.filter(m=>m.type!=='text'||map.has(m.modelId)).map(m=>{
      if(m.type!=='text')return m
      const policy=map.get(m.modelId)
      return {...m,...textControls(policy,m.maxOutputTokens),label:policy.label||policy.id,studioInlineVision:m.studioInlineVision&&policy.modalities?.includes('image')}
    })
  }
  if(providers.length){
    const old=await gateway.getProviders()
    if(old.providers.some(p=>!p.id.startsWith('cheapbuddy-')))throw Error('Use a dedicated empty CheapBuddy workspace')
    const existing=await gateway.read()
    for(const offer of offers)offer.id=existing.routes.find(x=>x.publicId===offer.publicId)?.id??offer.id
    await gateway.saveProviders(providers,old.revision)
    await gateway.save(offers,(await gateway.read()).revision)
  }
  // Text usage is billed by the authorized API on dispatch. Never place a second
  // credit hold in Fari. Keep a separate local execution record for replay.
  const journal = new Database(join(process.env.TOONFLOW_DATA_DIR,'cb-text-replay.sqlite'),{create:true})
  journal.exec("PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS executions(id TEXT PRIMARY KEY, userId TEXT NOT NULL, requestHash TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('reserved','settled','released')))")
  const lookup=journal.query("SELECT * FROM executions WHERE id=?")
  const textRequests={
    has:id=>Boolean(lookup.get(id)),
    get:id=>lookup.get(id),
    set:(id,entry)=>journal.query("INSERT INTO executions VALUES (?,?,?,'reserved')").run(id,String(entry.userId),entry.requestHash),
    finish:(entry,stage)=>{
      journal.query("UPDATE executions SET status=? WHERE id=? AND userId=? AND status='reserved'").run(stage,entry.id,entry.userId)
      return lookup.get(entry.id)
    }
  }
  const base={...billing}
  const charge=(requestId,userId)=>{
    const entry=textRequests.get(requestId)
    if(!entry||entry.userId!==String(userId))throw Object.assign(Error('Unknown execution'),{status:404})
    return entry
  }
  const record=({id,status})=>({id,status,currency:'USD',amount:'0',capped:false})
  Object.assign(billing,{
    async reserve(input) {
      if(input.route.type!=='text')return base.reserve(input)
      const {requestId:id,userId,requestHash,route}=input
      const owner=await identity()
      if(!owner.models.includes(route.upstreamModelId))throw Object.assign(Error('Model not in selected group'),{status:403})
      const reused=textRequests.has(id)
      if(reused&&charge(id,userId).requestHash!==requestHash)throw Object.assign(Error('Duplicate request'),{status:409})
      if(!reused)ledger.reserve(input)
      if(!reused)textRequests.set(id,{id,userId,requestHash,status:'reserved'})
      return {...record(charge(id,userId)),reused}
    },
    async settle(id,userId,usage){
      charge(id,userId)
      ledger.settle(id,usage)
      return record(textRequests.finish(charge(id,userId),'settled'))
    },
    async release(id,userId){
      charge(id,userId)
      ledger.release(id)
      return record(textRequests.finish(charge(id,userId),'released'))
    },
    async getCharge(id,userId){
      return record(charge(id,userId))
    },
    async read(){return readProductionWallet(request)},
    async quote(route,usage,...args){
      if(route.type!=='text')return base.quote(route,usage,...args)
      const price=route.salePrice
      return {amount:String(((usage?.input||0)*Number(price.input)+(usage?.output||0)*Number(price.output))/1e6),currency:'USD'}
    },
    textRoutingRates(route,...args){
      if(route.type!=='text')return base.textRoutingRates(route,...args)
      return {input:Number(route.salePrice.input),output:Number(route.salePrice.output)}
    }
  })
}
console.log('CheapBuddy Studio integration ready')
