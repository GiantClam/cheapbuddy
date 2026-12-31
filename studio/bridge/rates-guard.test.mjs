// Q15. The Fari directory is provenance only. A model listing, membership,
// native quote or user approval cannot substitute for a Relay reservation.
import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdirSync,mkdtempSync,rmSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {authorize} from './account.mjs'
import {catalog,verifiedRoutes} from './routing.mjs'
import {installProduction} from './runtime.mjs'
import {nativeCatalog} from './native-catalog.mjs'
import {createProduction} from './production.mjs'

const prototypes=await nativeCatalog()
const types=['3d','audio','image','imageTool','lyrics','transcription','video','world']
const sources=['manual','chat','canvas','template','automation','market']
const priced=['gpt-image-2.5','gpt-image-2.6','MiniMax-H3']
const controls=[{id:'local-text',type:'text'},...priced.map(id=>({id,type:id===priced[2]?'video':'image'}))]
const listed=prototypes.flatMap(m=>[m.modelId,m.upstreamModelId].map(id=>({id,type:m.type})))
const unavailable={status:403,code:'MEDIA_MODEL_UNAVAILABLE'}
const invalid={status:400,code:'INVALID_INPUT'}
const selection={groupId:1,keyId:11}
function body(model,source='manual'){
  const tool=source==='market'?'mkt.'+'c'.repeat(24):'test'
  return {...selection,model,source,prompt:'local fixture',operationId:randomUUID(),context:{tool},
    ...(model===priced[2]?{seconds:4}:model===priced[0]||model===priced[1]?{n:1}:{})}
}
function extra(m){
  return {native:{type:m.type,providerId:m.nativeProviderId,modelId:m.upstreamModelId,
    parameters:{prompt:'fixture',mode:m.intents[0]},costMicros:1,currency:'USD'}}
}
function context(){
  const calls={list:0,prices:[],other:[]}
  const ctx={...selection,owner:1,internal:true,now:Date.now,signal:new AbortController().signal,
    account:{balance:10,groups:[{id:1,media:true,keys:[{id:11,key:'mock',remaining:10}]}]},
    relayBase:'https://relay.invalid',routes:[],rows:[...controls,...listed],calls,
    studioPolicy:async input=>input.models?{allowed:input.models,revision:1}:{ok:true,record:'1'},
    async fetch(url,options){
      const {pathname,searchParams}=new URL(url)
      if(!options.method&&pathname==='/v1/models'){
        calls.list++
        return Response.json({data:ctx.rows})
      }
      if(!options.method&&pathname==='/v1/pricing'){
        const model=searchParams.get('model')
        calls.prices.push(model)
        // Example units are deliberately synthetic. Only Go Relay can price a real request.
        const n=Number(searchParams.get('n')),seconds=Number(searchParams.get('seconds'))
        const reservation={estimated_quota:n||seconds,estimated_amount_usd:(n||seconds)/1000,...(n?
          {basis:'requested_images',estimated_images:n}:{basis:'requested_seconds',estimated_seconds:seconds})}
        return Response.json({model,cheapbuddy:{billing_mode:'paid',media_multiplier:1,quota_per_usd:1000,
          ...(!ctx.missingPrice&&{reservation})}})
      }
      calls.other.push(pathname)
      assert.fail('Unexpected operation: '+pathname)
    }}
  return ctx
}
function journal(t){
  const root=resolve(import.meta.dirname,'../../test-results/bridge/rates')
  mkdirSync(root,{recursive:true})
  const dir=mkdtempSync(join(root,'guard-'))
  const production=createProduction({dir})
  const db=new DatabaseSync(join(dir,'bridge','receipts.sqlite'))
  t.after(()=>{db.close();production.close();rmSync(dir,{recursive:true,force:true})})
  return {handle:production.handle,db}
}
test('Q15 · identity and text/media catalog reject 649 original routes even when listed by Relay',async()=>{
  assert.equal(prototypes.length,649)
  assert.equal(new Set(prototypes.map(m=>m.modelId)).size,649)
  assert.deepEqual([...new Set(prototypes.map(m=>m.type))].sort(),types)
  const ctx=context()
  // A misconfigured text profile must not grant a route a second way in.
  ctx.routes=verifiedRoutes([...new Set(ctx.rows.map(r=>r.id))].map(id=>({groupId:1,id,protocol:'chat'})))
  const auth=await authorize(ctx,selection)
  assert.deepEqual([...auth.productionModels],priced)
  assert.deepEqual(auth.routes.map(r=>r.id),['local-text'])
  const result=catalog(auth,{})
  assert.deepEqual(result.mediaModels,priced)
  assert.deepEqual(result.models.map(m=>m.id),['local-text'])
  assert.deepEqual(ctx.calls,{list:1,prices:[],other:[]})
})
test('Q15 · polluted Studio identity cannot grant native quotes or capture handles',async t=>{
  const ctx=context(),auth=await authorize(ctx,selection)
  const gateway={}
  const identity={userId:1,...selection,mediaModels:[...auth.productionModels,...listed.map(r=>r.id)]}
  const bridge=installProduction({gateway,base:'http://127.0.0.1:7777',request:async path=>{
    assert.equal(path,'/identity')
    return Response.json(identity)
  }})
  t.after(()=>bridge.uninstall())
  assert.deepEqual((await gateway.catalog(types)).map(m=>m.modelId),priced)
  for(const m of prototypes){
    const args=[m.type,'multiTenant',m.modelId,extra(m).native]
    await assert.rejects(gateway.quoteRequest(...args),unavailable)
    await assert.rejects(gateway.capture(...args),unavailable)
  }
})
test('Q15 · all 649 native routes and upstream IDs denied for each of six sources before pricing or ordering',async t=>{
  const {handle,db}=journal(t)
  const ctx=context()
  for(const m of prototypes){
    // Keep the active row listed alongside the controls during every reauthorization.
    ctx.rows=[...controls,{id:m.modelId,type:m.type},{id:m.upstreamModelId,type:m.type}]
    for(const source of sources){
      const quote=body(m.modelId,source)
      await assert.rejects(handle(ctx,'quotes',quote),unavailable)
      await assert.rejects(handle(ctx,'quotes',{...quote,model:m.upstreamModelId,...extra(m)}),unavailable)
      await assert.rejects(handle(ctx,'tasks',{...quote,...extra(m),quoteId:randomUUID(),amount:0,approved:true}),invalid)
    }
  }
  assert.equal(db.prepare('SELECT count(*) AS n FROM approvals').get().n,0)
  assert.equal(db.prepare('SELECT count(*) AS n FROM operations').get().n,0)
  assert.deepEqual(ctx.calls,{list:prototypes.length*sources.length*2,prices:[],other:[]})
})
test('Q15 · 3 supported models × 6 sources require live reservations and reject source or native overrides',async t=>{
  const {handle,db}=journal(t)
  const ctx=context(),native=extra(prototypes.find(m=>m.type==='world'))
  for(const model of priced){
    for(const source of sources){
      const input=body(model,source)
      const {quote}=await handle(ctx,'quotes',input)
      assert.equal(quote.model,model)
      assert.equal(quote.source,source)
      assert.ok(quote.amount>0&&quote.mode==='paid')
      assert.equal(quote.unit,model===priced[2]?'second':'image')
      const approval={quoteId:quote.quoteId,amount:quote.amount,approved:true}
      await assert.rejects(handle(ctx,'quotes',{...input,...native}),invalid)
      await assert.rejects(handle(ctx,'quotes',{...input,source:'native'}),invalid)
      await assert.rejects(handle(ctx,'tasks',{...approval,...native}),invalid)
      await assert.rejects(handle(ctx,'tasks',{...approval,source:'manual'}),invalid)
      // Simulate an unexpired, pre-Q15 native order persisted on disk.
      db.prepare("UPDATE approvals SET data=json_set(data,'$.order.payload.native',json(?)) WHERE quote_id=?")
        .run(JSON.stringify(native.native),quote.quoteId)
      await assert.rejects(handle(ctx,'tasks',approval),{status:409,code:'QUOTE_CHANGED'})
    }
    ctx.missingPrice=true
    await assert.rejects(handle(ctx,'quotes',body(model)),{status:503,code:'QUOTE_UNAVAILABLE'})
    ctx.missingPrice=false
  }
  assert.equal(db.prepare('SELECT count(*) AS n FROM approvals').get().n,priced.length*sources.length)
  assert.equal(db.prepare('SELECT count(*) AS n FROM operations').get().n,0)
  assert.deepEqual(ctx.calls.prices,priced.flatMap(model=>Array(sources.length+1).fill(model)))
  assert.deepEqual(ctx.calls.other,[])
})
