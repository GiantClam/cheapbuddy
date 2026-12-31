import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { mkdir, mkdtemp, rm, readFile } from 'node:fs/promises'
import { join,resolve } from 'node:path'
import { createBridge, relayReceiptReader } from './index.mjs'
import { installProduction } from './runtime.mjs'
import { plan,verifiedRoutes,catalog } from './routing.mjs'
import { studioTextNeedsPlanning } from '../fari/services/web/toonflow/deploy/modes/ui/studioAutoModel.ts'

const testOutput=resolve(import.meta.dirname,'../../test-results/bridge')
await mkdir(testOutput,{recursive:true})
const images = ['gpt-image-2.5','gpt-image-2.6'], video = 'MiniMax-H3'
const protocols = ['chat','messages','responses']
const route = (name,price,extra) => ({groupId:1,id:name,protocol:'chat',tools:true,inputPerMillion:price * 500,outputPerMillion:0,...extra})
const rows = [
  route('A',0.002,{supplier:'one',family:'x'}),
  route('B',0.006,{supplier:'one',family:'x'}),
  route('C',0.009,{supplier:'one',family:'y'}),
  route('D',0.012,{supplier:'two',family:'z'}),
  route('E',0.01200001,{supplier:'other'}),
  route('F',0.004,{tools:false}),
  route('G',NaN)
]
const selection = {groupId:1,keyId:11}
const chatBody = {model:'auto',...selection,messages:[{role:'user',content:'hi'}],preference:'economy'}
const defaults = {tools:true,preference:'economy'}
test('A09 · exact price boundaries, non-cascading guard, three preference passes',()=>{
  const run = (list,opts={})=>plan(verifiedRoutes(list),{...defaults,...opts}).map(r=>r.id)
  assert.deepEqual(run(rows),['A','D','C'])
  assert.deepEqual(run(rows.slice(0,3)),['A','C','B'])
  assert.deepEqual(run([rows[0],...rows.slice(4)]),['A'])
  assert.deepEqual(run([route('r',0.02),route('s',0.06),route('t',0.06000001)]),['r','s'])
  assert.deepEqual(run(rows,{bound:true}),['A'])
  assert.deepEqual(run([rows[6]]),['G'])
  assert.deepEqual(run(rows,{model:'C'}),['C'])
  assert.equal(studioTextNeedsPlanning('x'.repeat(650)),false)
  assert.equal(studioTextNeedsPlanning('x'.repeat(651)),true)
})
test('A09 · history modalities, capability/price intersection, native PDF and sampled speed',()=>{
  const rows = verifiedRoutes([route('brief',0.001,{contextWindow:1024}),route('image',0.005,{modalities:['image','pdf']}),
    route('both',0.015,{modalities:['video','image'],webSearch:true})])
  assert.equal(plan(rows,{...defaults,inputs:[{dataType:'image'}]})[0].id,'image')
  assert.equal(plan(rows,{...defaults,inputs:[{dataType:'image'}],historyModalities:['video']})[0].id,'both')
  assert.equal(plan(rows,{...defaults,inputs:[{dataType:'pdf'}]})[0].id,'image')
  assert.equal(plan(rows,{...defaults,web:'on'})[0].id,'both')
  const disabled=verifiedRoutes([route('unrated',0.001,{webSearch:true,inputPerMillion:undefined}),route('unlisted',0.001,{webSearch:true,allowedTools:[]})])
  assert.ok(disabled.every(r=>!r.studioWebSearch))
  assert.throws(()=>plan(disabled,{...defaults,web:'on'}),/NO_COMPATIBLE_MODEL/)
  assert.throws(()=>plan(rows,{...defaults,historyModalities:['audio']}),/NO_COMPATIBLE_MODEL/)
  const speed = verifiedRoutes([route('slow',0.005),route('fast',0.02,{observation:{p50:7,count:5,successRate:0.8}}),
    route('small',0.005,{observation:{p50:3,count:4,successRate:1}})])
  assert.equal(plan(speed,{preference:'speed'})[0].id,'fast')
  assert.equal(plan(speed,{preference:'economy'})[0].id,'slow')
})
test('A08 · search by model, label and supplier, preserve selection in recommendations',()=>{
  const models = verifiedRoutes([...rows,route('new',0.003,{label:'New Model',supplier:'supplier'})])
  assert.deepEqual(catalog({routes:models},{q:'Model supplier'}).models.map(m=>m.id),['new'])
  const result = catalog({routes:models},{current:'G'})
  assert.ok(result.recommended.length<=5)
  assert.ok(result.recommended.some(m=>m.id==='G'))
})
const sse = (events) => {
  const stream = events.map(e=>'data: '+(typeof e === 'string' ? e : JSON.stringify(e))+'\r\n\r\n').join('')
  return new Response(new ReadableStream({start(controller){
    const bytes = new TextEncoder().encode(stream)
    for (let i=0;i<bytes.length;i+=2) controller.enqueue(bytes.slice(i,i+2))
    controller.close()
  }}),{headers:{'Content-Type':'text/event-stream'}})
}
const outputs = {
  '/v1/chat/completions':[{choices:[{delta:{content:'汉字'}}]},{usage:{prompt_tokens:3,completion_tokens:2}},'[DONE]'],
  '/v1/messages':[{type:'message_start',message:{usage:{input_tokens:3}}},{type:'content_block_delta',delta:{type:'text_delta',text:'汉字'}},
    {type:'message_delta',usage:{output_tokens:2}},{type:'message_stop'}],
  '/v1/responses':[{type:'response.output_text.delta',delta:'汉字'},{type:'response.completed',response:{usage:{input_tokens:3,output_tokens:2}}}]
}

async function fixture(t,options={}) {
  const token=randomUUID(), secret=randomUUID(), other=randomUUID(), subscription=randomUUID(), second=randomUUID()
  const groups=[{id:1,status:'active',name:'Wallet',subscription_type:'standard'},{id:2,status:'active',name:'Pro',subscription_type:'subscription'}]
  const keys=[{id:11,key:secret,group_id:1},{id:12,key:other,group_id:1},{id:21,key:subscription,group_id:2}].map(k=>({...k,user_id:1,status:'active'}))
  const state={now:Date.now(),keys,balance:9,groups,media:[],texts:[],authorized:true,visible:true,price:1000,rate:1}
  const routes=[...rows,route('msg',0.1,{protocol:'messages'}),route('resp',0.2,{protocol:'responses'}),
    route('member',0.01,{groupId:2}),route('hidden',1),route(video,0)]
  const json = data=>Response.json(data)
  async function fakeFetch(url,init) {
    const {pathname,hostname,searchParams} = new URL(url)
    const auth=init.headers.Authorization.slice(7)
    if (hostname==='accounts.test') {
      assert.ok(auth===token || auth===second)
      if (pathname==='/api/v1/user/profile') return json({data:{id:auth===token ? 1:2,balance:state.balance}})
      if (pathname==='/api/v1/groups/available') return json({data:groups})
      if (pathname==='/api/v1/keys') return json({data:{items:keys,total:keys.length}})
      throw Error('unexpected account request')
    }
    assert.equal(hostname,'relay.test')
    assert.ok([secret,other,subscription].includes(auth))
    if (pathname==='/v1/models') {
      if (!state.visible) return new Response(null,{status:503})
      const items=routes.filter(r=>r.id!=='hidden' && r.id!==video).map(r=>({id:r.id,type:'text'}))
      if (state.authorized) for(const id of [...images,video,'missing-price']) items.push({id,type:id===video?'video':'image'})
      return json({data:items})
    }
    if (pathname==='/v1/pricing') {
      const model=searchParams.get('model'), n=Number(searchParams.get('n')), seconds=Number(searchParams.get('seconds'))
      const quota = state.price * (n || seconds)
      const reservation = state.priceless ? undefined : {basis:n?'requested_images':'requested_seconds',
        estimated_images:n,estimated_seconds:seconds,estimated_amount_usd:quota/100000,estimated_quota:quota}
      return json({model,cheapbuddy:{billing_mode:'paid',media_multiplier:state.rate,quota_per_usd:100000,reservation}})
    }
    if (pathname==='/v1/videos' || pathname==='/v1/images/generations') {
      const body=JSON.parse(init.body)
      state.media.push({body,requestId:init.headers['X-Request-ID'],idempotency:init.headers['Idempotency-Key']})
      if(state.post) return state.post()
      if (state.unknown) throw Error('uncertain acceptance')
      if (pathname==='/v1/videos') return json({id:'video-1',status:'queued'})
      return json({data:Array.from({length:state.partial?1:body.n},()=>({b64_json:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='}))})
    }
    if (pathname==='/v1/videos/video-1') return json({id:'video-1',status:state.status||'completed'})
    if (outputs[pathname]) {
      const body=JSON.parse(init.body)
      assert.equal(auth,body.model==='member'?subscription:secret)
      state.texts.push(body)
      if (state.text) return state.text(body,init)
      return sse(outputs[pathname])
    }
    throw Error('unknown relay route')
  }
  const settings={accountBase:'https://accounts.test',relayBase:'https://relay.test',routes,fetch:fakeFetch,dir:':memory:',
    now:()=>state.now,retryDelay:1,billingReceipt:async request=>state.receipt && {...request,...state.receipt},...options}
  let handler = createBridge(settings)
  const server=createServer(async(req,res)=>{
    const identity = req.headers['x-other'] ? {userId:2,token:second} : {userId:1,token}
    if (!await handler(req,res,identity)) res.writeHead(404).end()
  })
  await new Promise(done=>server.listen(0,'127.0.0.1',done))
  t.after(async()=>{server.closeAllConnections();server.close();await handler.close()})
  const base='http://127.0.0.1:'+server.address().port+'/chat/api/bridge/'
  async function call(path,body,headers={},signal) {
    const result=await fetch(base+path,{method:body?'POST':'GET',headers:{'content-type':'application/json',...headers},
      body:body?JSON.stringify(body):undefined,signal})
    const raw=await result.text()
    for(const value of [secret,other,subscription,token,second]) assert.ok(!raw.includes(value))
    if (result.headers.get('content-type')?.includes('application/json')) return {status:result.status,...JSON.parse(raw)}
    return {status:result.status,raw}
  }
  const quote = (params={})=>call('quotes',{...selection,source:'chat',operationId:randomUUID(),model:images[0],prompt:'a picture',...params})
  const send = ({quoteId,amount},extra={})=>call('tasks',{quoteId,amount,approved:true,...extra})
  const restart = async()=>{await handler.close();handler=createBridge(settings)}
  return {call,quote,send,state,base,restart,review:()=>handler,secrets:[secret,other,subscription,token,second]}
}

test('A08 · key ownership, subscription boundaries, disabled key and discovery rejection',async t=>{
  const {call,state}=await fixture(t)
  const {groups}=await call('groups')
  assert.deepEqual(groups.map(x=>x.media),[true,false])
  assert.deepEqual(groups[0].keys.map(k=>k.id),[11,12])
  assert.equal((await call('models?groupId=1&keyId=21')).status,403)
  assert.equal((await call('models?groupId=1&keyId=11',null,{'x-other':'1'})).status,403)
  const member=await call('models?groupId=2&keyId=21')
  assert.deepEqual(member.models.map(x=>x.id),['member'])
  assert.deepEqual(member.mediaModels,[])
  assert.equal((await call('chat',{...chatBody,model:video})).status,403)
  assert.equal((await call('chat',{...chatBody,model:'hidden'})).status,403)
  state.keys[0].quota=1;state.keys[0].quota_used=1
  assert.equal((await call('chat',chatBody)).code,'NO_KEY')
  state.visible=false
  assert.equal((await call('models?groupId=1&keyId=12')).status,502)
  assert.equal(state.texts.length,0)
})
for(const [index,path] of Object.keys(outputs).entries()) {
  test('A08 · streaming, usage and native tool events '+path,async t=>{
    const {call,state}=await fixture(t)
    const model=['A','msg','resp'][index]
    const result=await call('chat',{...chatBody,model})
    const events=result.raw.split('\n\n').filter(Boolean).map(row=>JSON.parse(row.slice(6)))
    assert.equal(events[0].protocol,protocols[index])
    assert.equal(events.at(-1).type,'done')
    assert.equal(events.find(e=>e.type==='text').text,'汉字')
    assert.ok(events.some(e=>e.outputTokens===2))
    assert.ok(events.some(e=>e.inputTokens===3))
    const marker = index===0 ? {choices:[{delta:{tool_calls:[{id:'call-id'}]}}]} :
      index===1 ? {type:'content_block_start',content_block:{type:'tool_use',id:'call-id'}} :
        {type:'response.output_item.added',item:{type:'function_call',call_id:'call-id'}}
    state.text=()=>sse([marker,...outputs[path]])
    const native=await call(path.slice(1),{model,stream:true,...(index===2 ? {input:'hi'} : {messages:chatBody.messages}),
      tools:[{type:'function',name:'demo'}]},{'x-cheapbuddy-group':'1','x-cheapbuddy-key-id':'11'})
    assert.match(native.raw,/call-id/)
    assert.equal(state.texts.at(-1).tools[0].name,'demo')
  })
}
const confirmed=async ({requestId})=>({requestId,reason:'transient',billing:'released',output:false,sideEffect:false})
test('A09 · original channel once, then two alternatives. First output stops all retries',async t=>{
  const {call,state}=await fixture(t,{confirmRetry:confirmed})
  state.text=body=>body.model==='C'?sse(outputs['/v1/chat/completions']):new Response(null,{status:503})
  const result=await call('chat',chatBody)
  assert.deepEqual(state.texts.map(m=>m.model),['A','A','D','C'])
  assert.match(result.raw,/"fallback":2/)
  state.texts=[];state.text=()=>sse([{choices:[{delta:{content:'hello'}}]},{error:{message:'lost'}}])
  assert.match((await call('chat',chatBody)).raw,/UPSTREAM_STREAM_ERROR/)
  assert.equal(state.texts.length,1)
})
test('A09 · uncertain billing, quota, membership exhaustion and cancellation never switch group',async t=>{
  const {call,state}=await fixture(t)
  for (const status of [503,402,429,403]) {
    state.text=()=>new Response(null,{status})
    const result=await call('chat',{...chatBody,groupId:2,keyId:21})
    assert.equal(result.status,status===503?502:status)
  }
  assert.deepEqual(state.texts.map(m=>m.model),Array(4).fill('member'))
  const controller = new AbortController()
  let started
  const pending = new Promise(resolve=>{started=resolve})
  state.text=(_body,init)=>new Promise((_,reject)=>{
    started()
    init.signal.addEventListener('abort',()=>reject(init.signal.reason),{once:true})
  })
  const request=call('chat',chatBody,{},controller.signal)
  await pending
  controller.abort()
  await assert.rejects(request,{name:'AbortError'})
  assert.equal(state.texts.length,5)
})
test('A14.1 · all production sources use identical authorization and server quotes',async t=>{
  const {quote,send,state}=await fixture(t)
  for(const source of ['chat','manual','canvas','template','automation','market']) {
    assert.equal((await quote({source,groupId:2,keyId:21})).code,'MEDIA_AUTH_REQUIRED')
    state.balance=0
    assert.equal((await quote({source})).code,'INSUFFICIENT_BALANCE')
    state.balance=1; state.priceless=true
    assert.equal((await quote({source})).code,'QUOTE_UNAVAILABLE')
    state.priceless=false
    const result=await quote({source})
    assert.equal(result.quote.amount,0.01)
    assert.equal((await send(result.quote)).task.status,'succeeded')
  }
  assert.equal(state.media.length,6)
})
test('A14.2 · approval, duplicate, group change, price change, expired quote and lost permission',async t=>{
  const {quote,send,state,call}=await fixture(t)
  const {quote:q}=await quote({model:images[1],n:3})
  assert.equal(q.amount,0.03)
  assert.equal((await send(q,{approved:false})).code,'APPROVAL_REQUIRED')
  assert.equal((await send(q,{n:2})).code,'INVALID_INPUT')
  assert.equal((await send(q,{amount:0})).code,'QUOTE_CHANGED')
  assert.equal((await call('tasks',{quoteId:q.quoteId,amount:q.amount,approved:true},{'x-other':'1'})).status,404)
  state.rate=2
  assert.equal((await send(q)).code,'QUOTE_CHANGED')
  state.rate=1; state.authorized=false
  assert.equal((await send(q)).code,'MEDIA_MODEL_UNAVAILABLE')
  state.authorized=true; state.now+=300000
  assert.equal((await send(q)).code,'QUOTE_EXPIRED')
  assert.equal(state.media.length,0)
  const {quote:live}=await quote({n:3})
  state.partial=true
  await Promise.all(Array.from({length:7},()=>send(live)))
  assert.equal(state.media.length,1)
  assert.equal((await send(live)).task.status,'partial')
  assert.equal((await call('tasks/'+live.operationId+'/content')).status,200)
  const {quote:changed}=await quote({operationId:live.operationId,keyId:12})
  assert.equal((await send(changed)).code,'IDEMPOTENCY_CONFLICT')
  assert.equal(state.media.length,1)
})
test('A14.3 · H3 usage over hold, delayed status and terminal release do not cause extra charge',async t=>{
  const {quote,send,state,call}=await fixture(t)
  const {quote:q}=await quote({model:video,seconds:6})
  assert.equal(q.amount,0.06)
  const submitted=await send(q)
  const path='tasks/'+q.operationId
  assert.equal(submitted.task.status,'queued')
  state.receipt={status:'settled',finalQuota:6001}
  assert.equal((await call(path)).code,'INVALID_RECEIPT')
  state.receipt={status:'release_pending'}
  assert.equal((await call(path)).task.billing,'release_pending')
  state.receipt={status:'settled',finalQuota:6000}
  assert.equal((await call(path)).task.billing,'release_pending')
  state.receipt={status:'released',finalQuota:0}
  assert.equal((await call(path)).task.actual,0)
  state.receipt={status:'settled',finalQuota:3000}
  assert.equal((await call(path)).task.actual,0)
  assert.equal(state.media.length,1)
})
test('A14.3 · lost submit receipt is durable, owner-bound and cannot replay after restart',async t=>{
  const dir=await mkdtemp(join(testOutput,'local-'))
  const {quote,send,state,call,restart,secrets}=await fixture(t,{dir})
  state.unknown=true
  const {quote:q}=await quote({model:video,seconds:10})
  assert.equal((await send(q)).task.status,'unknown')
  await restart()
  assert.equal((await send(q)).task.status,'unknown')
  assert.equal((await call('tasks/'+q.operationId,null,{'x-other':'1'})).status,404)
  state.receipt={status:'capture_pending'}
  assert.equal((await call('tasks/'+q.operationId)).task.billing,'capture_pending')
  state.receipt={status:'settled',finalQuota:7000}
  assert.equal((await call('tasks/'+q.operationId)).task.actual,0.07)
  state.receipt={status:'settled',finalQuota:9000}
  assert.equal((await call('tasks/'+q.operationId)).task.actual,0.07)
  assert.equal(state.media.length,1)
  const db=await readFile(join(dir,'bridge','receipts.sqlite'))
  for(const s of secrets) assert.equal(db.includes(s),false)
  await rm(dir,{recursive:true})
})

test('A08 · native media and hosted tools need separate explicit authorization',async t=>{
  const {call,state}=await fixture(t)
  const headers={'x-cheapbuddy-group':'1','x-cheapbuddy-key-id':'11'}
  for (const extra of [{audio:{voice:'sample'}},{modalities:['text','audio']},
    {tools:[{type:'image_generation'}]},{web_search_options:{}},{tools:{type:'function'}}]) {
    const r=await call('v1/chat/completions',{model:'A',messages:chatBody.messages,...extra},headers)
    assert.equal(r.status,403)
  }
  assert.equal(state.texts.length,0)
  assert.throws(()=>plan(verifiedRoutes([rows[5]]),{tools:false}),/NO_COMPATIBLE_MODEL/)
  assert.equal(plan(verifiedRoutes([rows[5]]),{model:'F',tools:false})[0].id,'F')
})
test('A09 · only current bound media restricts fallback. Recheck revoked key before retry',async t=>{
  const routes = [route('A',0.002,{modalities:['audio']}),route('B',0.004,{modalities:['audio']})]
  const {call,state}=await fixture(t,{confirmRetry:confirmed,routes})
  const headers={'x-cheapbuddy-group':'1','x-cheapbuddy-key-id':'11'}
  const audio={role:'user',content:[{type:'input_audio',data:'dummy'}]}
  const request=messages=>call('v1/chat/completions',{model:'auto',stream:true,messages},headers)
  state.text=()=>new Response(null,{status:503})
  await request([audio])
  assert.deepEqual(state.texts.map(x=>x.model),['A','A'])
  state.texts=[]
  await request([audio,{role:'assistant',content:'ok'},...chatBody.messages])
  assert.deepEqual(state.texts.map(x=>x.model),['A','A','B'])
  state.texts=[]
  state.text=()=>{state.keys[0].status='disabled';return new Response(null,{status:503})}
  assert.equal((await request(chatBody.messages)).status,403)
  assert.equal(state.texts.length,1)
})
test('A14.2 · changing an approved asset invalidates confirmation, no URL from client',async t=>{
  let version='v1'
  const {quote,send,state}=await fixture(t,{resolveAsset:async()=>({version,approved:true,
    kind:'image',url:'https://relay.test/v1/media/'+'a'.repeat(64)})})
  const asset={id:'asset',version,role:'first_frame'}
  const order={model:video,seconds:7,assets:[asset]}
  const {quote:offer}=await quote(order)
  assert.equal((await quote({...order,assets:[{...asset,url:'https://invalid.test'}]})).status,400)
  version='v2'
  assert.equal((await send(offer)).code,'ASSET_CHANGED')
  assert.equal(state.media.length,0)
  const {quote:live}=await quote({...order,assets:[{...asset,version}]})
  assert.equal((await send(live)).task.status,'queued')
  assert.equal(state.media[0].body.content[0].role,'first_frame')
})
test('A14.3 · trusted receipt query is read-only, scoped and total checked against original hold',async()=>{
  const request={userId:1,keyId:11,requestId:randomUUID(),model:video,idempotencyKey:randomUUID(),quota:500}
  const row={request_id:request.requestId,reservation_id:request.requestId,cheapbuddy_user_id:'1',api_key_id:'11',model:video,
    idempotency_key:request.idempotencyKey,reservation_amount:'500',native_task_id:'v1',billing_status:'settled',final_quota:'336'}
  const reader=relayReceiptReader(async(sql,args)=>{
    assert.match(sql,/^SELECT /)
    assert.deepEqual(args,[request.requestId,1,11,video,request.idempotencyKey])
    return {rows:[row]}
  })
  assert.equal((await reader(request)).finalQuota,336)
  for (const [key,value] of Object.entries({request_id:'wrong',reservation_id:'other',cheapbuddy_user_id:'2',api_key_id:'12',
    model:images[1],idempotency_key:'wrong',reservation_amount:'600',final_quota:'501'})) {
    const save = row[key]; row[key]=value
    await assert.rejects(reader(request),/INVALID_RECEIPT/)
    row[key]=save
  }
  row.billing_status='released'
  assert.equal((await reader(request)).finalQuota,0)
})
test('A14.3 · browser disconnect and early settlement race preserve the accepted H3 task',async t=>{
  const {quote,call,state,send}=await fixture(t)
  const {quote:q}=await quote({model:video,seconds:6})
  const controller=new AbortController()
  const entering=Promise.withResolvers(), leaving=Promise.withResolvers()
  state.post=async()=>{entering.resolve();await leaving.promise;return Response.json({id:'video-1',status:'queued'})}
  const dispatch=call('tasks',{quoteId:q.quoteId,amount:q.amount,approved:true},{},controller.signal)
  await entering.promise
  controller.abort()
  await assert.rejects(dispatch,{name:'AbortError'})
  state.receipt={status:'settled',finalQuota:4321}
  const path='tasks/'+q.operationId
  assert.equal((await call(path)).task.billing,'settled')
  leaving.resolve()
  let status
  for(let i=0;i<12;i++) {
    status=(await call(path)).task
    if(status.status==='succeeded')break
  }
  assert.equal(status.status,'succeeded')
  assert.equal(status.actual,0.04321)
  await send(q)
  assert.equal(state.media.length,1)
  assert.equal(state.media[0].idempotency,state.media[0].requestId)
  assert.notEqual(state.media[0].idempotency,q.operationId)
})
test('A14.1 · Studio approval is bounded to one task, prompt, owner, project and active group',async t=>{
  const {state,base}=await fixture(t)
  const gateway={catalog:async()=>[{type:'text',modelId:'A'}]}
  const info={userId:1,...selection,projectId:randomUUID(),mediaModels:[...images,video,'unpriced']}
  const request=async (path,init)=>path==='/identity' ? Response.json(info):fetch(base+path.slice(1),init)
  const registration=installProduction({gateway,request,getUserId:async()=>info.userId,
    base:new URL(base).origin,now:()=>state.now})
  const models=await gateway.catalog(['image','video','text'])
  assert.deepEqual(models.map(m=>m.modelId),['A',...images,video])
  const payload={providerId:'multiTenant',modelId:images[1],prompt:'一棵树'}
  const args=['image',payload.providerId,payload.modelId]
  const {amount,revision}=await gateway.quoteRequest(...args,payload)
  const snapshot=await gateway.capture(...args,payload)
  const actor={role:'user',id:randomUUID()}, requestId=randomUUID()
  const context={actor,requestId,payload,creditLimit:{maximum:Number(amount),revision}}
  const approve=(patch={})=>gateway.reserveSnapshot(...args,snapshot,payload,{...context,...patch})
  await assert.rejects(approve({creditLimit:null}),/APPROVAL_REQUIRED/)
  await assert.rejects(approve({payload:{...payload,prompt:'另一棵树'}}),/MEDIA_REQUEST_INVALID/)
  await assert.rejects(approve({creditLimit:{revision,maximum:999}}),/APPROVAL_REQUIRED/)
  for (const [key,value] of Object.entries({userId:2,projectId:randomUUID(),groupId:2,keyId:12})) {
    const original=info[key];info[key]=value
    await assert.rejects(approve(),/MEDIA_REQUEST_INVALID/)
    info[key]=original
  }
  assert.equal(state.media.length,0)
  const charge=await approve()
  assert.equal(await approve(),charge)
  await assert.rejects(approve({requestId:randomUUID()}),/IDEMPOTENCY_CONFLICT/)
  await assert.rejects(gateway.getCharge(charge,randomUUID()),/INVALID_CHARGE/)
  assert.equal((await gateway.getCharge(charge,actor.id)).status,'reserved')
  const {upstream}=await gateway.resolve(...args,snapshot,payload)
  const {default:provider}=await import('data:text/javascript,'+encodeURIComponent(upstream.source))
  let checkpoint
  const ctx={config:upstream.config,saveTaskData:async data=>{checkpoint=data},
    tool:{fetch:(url,init)=>request(new URL(url).pathname,init)}}
  state.receipt={status:'settled',finalQuota:700}
  const results=await provider.generateImage.call(ctx,{model:payload.modelId,prompt:payload.prompt})
  assert.equal(results[0].mimeType,'image/png')
  await provider.resumeTask.call(ctx,checkpoint)
  assert.equal(state.media.length,1)
  assert.equal((await gateway.finalize(charge,actor.id)).amount,'700')
  state.now+=300001
  await assert.rejects(approve(),/APPROVAL_REQUIRED/)
  registration.uninstall()
})

test('A08 · all native protocols fail closed for wrong protocol, disabled account scope and transport errors',async t=>{
  const {state,call}=await fixture(t)
  const headers={'x-cheapbuddy-group':'1','x-cheapbuddy-key-id':'11'}
  for (const [index,path] of Object.keys(outputs).entries()) {
    const body={model:['A','msg','resp'][index],stream:true,...(index===2 ? {input:'test'} : {messages:chatBody.messages})}
    const send=patch=>call(path.slice(1),{...body,...patch},headers)
    assert.equal((await send({model:index?'A':'resp'})).status,403)
    state.text=()=>new Response('redact-specific-upstream-error',{status:429})
    const limited=await send()
    assert.equal(limited.status,429)
    assert.equal(limited.error.message,'RATE_LIMITED')
    state.text=()=>sse([{error:{message:'redact-specific-upstream-error'}}])
    const stream=await send()
    assert.doesNotMatch(stream.raw,/redact-specific/)
    assert.match(stream.raw,/UPSTREAM_STREAM_ERROR/)
    state.text=()=>{throw Error('unreachable')}
    assert.equal((await send()).status,502)
  }
  const before=state.texts.length
  state.groups[0].expires_at=new Date(state.now).toISOString()
  assert.equal((await call('chat',chatBody)).code,'GROUP_UNAVAILABLE')
  delete state.groups[0].expires_at
  state.keys[0].expires_at=new Date(state.now).toISOString()
  assert.equal((await call('chat',chatBody)).code,'NO_KEY')
  state.keys[0].expires_at=null
  state.keys[0].rate_limit_5h=5;state.keys[0].usage_5h=5
  assert.equal((await call('chat',chatBody)).code,'NO_KEY')
  assert.equal(state.texts.length,before)
})
test('A09 · compression, small edits and long tasks repeatably change the eligible model',()=>{
  const models=verifiedRoutes([route('mini',0.001,{contextWindow:3200}),route('analysis',0.004,{contextWindow:9000}),
    route('deep',0.006,{contextWindow:64000,reasoningLevels:['high']})])
  const chosen=(prompt,historyTokens,patch={})=>plan(models,{...defaults,prompt,historyTokens,...patch})[0].id
  for (let i=0;i<3;i++) {
    assert.equal(chosen('Polish this line',200),'mini')
    assert.equal(chosen('x'.repeat(650),200),'mini')
    assert.equal(chosen('x'.repeat(651),200),'analysis')
    assert.equal(chosen('x'.repeat(651),8400),'deep')
    assert.equal(chosen('x'.repeat(651),1800),'analysis')
  }
  assert.throws(()=>chosen('title',65000),/NO_COMPATIBLE_MODEL/)
  assert.throws(()=>chosen('title',300,{model:'analysis',params:{temperature:1}}),/MODEL_UNAVAILABLE/)
  assert.throws(()=>chosen('title',300,{web:'on'}),/NO_COMPATIBLE_MODEL/)
  const measured=verifiedRoutes([route('cheap',0.001),route('degraded',0.005,{observation:{count:5,p50:1,successRate:0.799}}),
    route('available',0.004,{observation:{count:5,p50:20,successRate:0.8}})])
  assert.equal(plan(measured,{preference:'speed'})[0].id,'available')
  assert.equal(plan(measured,{preference:'economy'})[0].id,'cheap')
  assert.equal(plan(measured,{preference:'balanced'})[0].id,'cheap')
})
test('A09 · receipt proof, tool side effects, cross-group isolation and no automatic external search',async t=>{
  let evidence={}
  const {call,state}=await fixture(t,{confirmRetry:async info=>({...await confirmed(info),...evidence})})
  state.text=()=>new Response(null,{status:503})
  for (const bad of [{requestId:randomUUID()},{reason:'moderation'},{billing:'charged'},{billing:'pending'},
    {sideEffect:true},{output:true},{sideEffect:undefined}]) {
    evidence=bad
    state.texts=[]
    await call('chat',chatBody)
    assert.deepEqual(state.texts.map(x=>x.model),['A'])
  }
  evidence={}
  state.texts=[]
  const headers={'x-cheapbuddy-group':'1','x-cheapbuddy-key-id':'11'}
  const body={model:'auto',stream:true,messages:[...chatBody.messages,{role:'tool',content:'already submitted'}]}
  await call('v1/chat/completions',body,headers)
  assert.equal(state.texts.length,1)
  state.texts=[]
  assert.equal((await call('chat',{...chatBody,web:'on'})).code,'TOOL_UNAVAILABLE')
  assert.equal((await call('v1/chat/completions',{...body,tools:[{type:'web_search'}]},headers)).status,403)
  assert.equal(state.texts.length,0)
  await call('chat',{...chatBody,groupId:2,keyId:21})
  assert.deepEqual(state.texts.map(x=>x.model),['member','member'])
})
test('A09 · current manual selection survives transient errors and protocol stays fixed',async t=>{
  const {call,state}=await fixture(t,{confirmRetry:confirmed})
  state.text=()=>new Response(null,{status:503})
  await call('chat',{...chatBody,model:'D'})
  assert.deepEqual(state.texts.map(x=>x.model),['D','D'])
  state.texts=[]
  await call('v1/messages',{model:'auto',messages:chatBody.messages},
    {'x-cheapbuddy-group':'1','x-cheapbuddy-key-id':'11'})
  assert.deepEqual(state.texts.map(x=>x.model),['msg','msg'])
})
test('A14.3 · lost H3 acknowledgement, native task rediscovery, cancelled release and late completion',async t=>{
  const {quote,send,call,state}=await fixture(t)
  state.unknown=true
  const {quote:offer}=await quote({model:video,seconds:9})
  assert.equal((await send(offer)).task.status,'unknown')
  const status=async()=>(await call('tasks/'+offer.operationId)).task
  state.receipt={status:'pending_reconciliation',upstream:'video-1'}
  assert.equal((await status()).billing,'pending_reconciliation')
  state.status='cancelled'
  state.receipt={status:'release_pending',upstream:'video-1'}
  const cancelled=await status()
  assert.equal(cancelled.status,'cancelled')
  assert.equal(cancelled.billing,'release_pending')
  state.receipt={status:'released',finalQuota:0}
  assert.equal((await status()).actual,0)
  state.status='completed'
  state.receipt={status:'settled',finalQuota:9000}
  const late=await status()
  assert.equal(late.status,'cancelled')
  assert.equal(late.billing,'released')
  assert.equal(late.actual,0)
  assert.equal((await send(offer)).task.billing,'released')
  assert.equal(state.media.length,1)
})
test('A09 · explicit offline requests send only model parameters and messages to same-group Relay',async t=>{
  const {call,state}=await fixture(t)
  const result=await call('chat',{...chatBody,web:'off'})
  assert.equal(result.status,200)
  assert.equal(state.texts.length,1)
  assert.deepEqual(Object.keys(state.texts[0]).sort(),['messages','model','stream','stream_options'])
})
test('A14 · each source retains the same quote, unit, reservation, final ledger and balance relationship',async t=>{
  const {quote,send,state,call}=await fixture(t)
  for (const source of ['chat','manual','canvas','template','automation','market']) {
    for (const [model,quantity] of [[images[0],{n:1}],[images[1],{n:1}],[video,{seconds:6}]]) {
      state.balance=9
      const {quote:offer}=await quote({model,source,...quantity})
      const {task}=await send(offer)
      const finalQuota=model===video?3500:1000
      const transactionId='batch_image_capture:'+task.requestId
      state.receipt={status:'settled',finalQuota,reservationId:task.requestId,transactionId}
      state.balance-=finalQuota/offer.quotaPerUSD
      const result=await call('tasks/'+offer.operationId)
      assert.equal(result.task.source,source)
      assert.equal(result.task.unit,model===video?'second':'image')
      assert.equal(result.task.quota,model===video?6000:1000)
      assert.equal(result.task.rate,offer.rate)
      assert.equal(result.task.reservationId,task.requestId)
      assert.equal(result.task.transactionId,transactionId)
      assert.equal(result.task.actual,finalQuota/offer.quotaPerUSD)
      assert.equal(result.task.balanceAtApproval-result.task.actual,result.balance)
      assert.equal((await send(offer)).task.transactionId,transactionId)
    }
  }
  assert.equal(state.media.length,18)
})

test('A14.2 · identical preview can be promoted once, price changes and unapproved previews stay blocked',async t=>{
  const {state,base}=await fixture(t)
  const gateway={catalog:async()=>[]}
  const scope={userId:1,...selection,projectId:randomUUID(),mediaModels:images}
  const get=async (path,init)=>path==='/identity' ? Response.json(scope) : fetch(base+path.slice(1),init)
  const billing=Symbol.for('fari.studio.billing')
  const previous=globalThis[billing]
  globalThis[billing]={withPreviewReuse:(_scope,action)=>action()}
  const registration=installProduction({gateway,request:get,base:new URL(base).origin,now:()=>state.now})
  t.after(()=>{registration.uninstall();globalThis[billing]=previous})
  const value={modelId:images[0],providerId:'multiTenant',prompt:'示例'}
  const args=['image','multiTenant',images[0]]
  const capture=await gateway.capture(...args,value)
  const context={actor:{id:randomUUID(),role:'user'},requestId:randomUUID(),payload:value}
  const approve=offer=>gateway.reserveSnapshot(...args,capture,value,{...context,
    creditLimit:{maximum:Number(offer.amount),revision:offer.revision}})
  const firm=()=>gateway.quoteRequest(...args,value)
  const preview=()=>globalThis[billing].withPreviewReuse('local-scope',firm,true)
  const initial=await preview()
  await assert.rejects(approve(initial),/APPROVAL_REQUIRED/)
  state.rate=2
  const updated=await firm()
  assert.notEqual(updated.revision,initial.revision)
  await assert.rejects(approve(initial),/APPROVAL_REQUIRED/)
  const refreshed=await preview()
  const same=await firm()
  assert.equal(refreshed.revision,same.revision)
  assert.match(await approve(same),/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/)
  assert.notEqual((await firm()).revision,same.revision)
  assert.equal(state.media.length,0)
})

test('A14.2 · native canvas accepts only the confirmed workspace, amount, fresh revision and payload once',async t=>{
  const {state,base}=await fixture(t)
  const gateway={catalog:async()=>[]}
  const scope={userId:1,...selection,projectId:randomUUID(),mediaModels:images}
  const request=async (path,init)=>{
    if(path==='/identity')return Response.json(scope)
    assert.equal(JSON.parse(init.body).source,'canvas')
    return fetch(base+path.slice(1),init)
  }
  const billing=Symbol.for('fari.studio.billing')
  const previous=globalThis[billing]
  globalThis[billing]={}
  const registration=installProduction({gateway,request,base:new URL(base).origin,now:()=>state.now})
  t.after(()=>{registration.uninstall();globalThis[billing]=previous})
  const value={modelId:images[1],providerId:'multiTenant',prompt:'示例'}
  const args=['image','multiTenant',images[1]]
  const capture=await gateway.capture(...args,value)
  const identity={actor:{id:randomUUID(),role:'user'},requestId:randomUUID(),payload:value,scope:'one'}
  const approve=(offer,overrides={})=>gateway.reserveSnapshot(...args,capture,value,{...identity,
    creditLimit:{maximum:Number(offer.amount),revision:offer.revision},...overrides})
  const offer=(scope,firm)=>globalThis[billing].withCanvasQuote(scope,firm,()=>gateway.quoteRequest(...args,value))
  const [initial,fresh,parallel]=await Promise.all([offer('one',false),offer('one',true),offer('one',true)])
  assert.equal(new Set([initial.revision,fresh.revision,parallel.revision]).size,3)
  await assert.rejects(approve(initial),/APPROVAL_REQUIRED/)
  await assert.rejects(approve(await offer(undefined,true)),/APPROVAL_REQUIRED/)
  await assert.rejects(approve(fresh,{scope:'two'}),/APPROVAL_REQUIRED/)
  await assert.rejects(approve(fresh,{creditLimit:{revision:fresh.revision,maximum:1+Number(fresh.amount)}}),/APPROVAL_REQUIRED/)
  await assert.rejects(approve(fresh,{payload:{...value,prompt:'changed'}}),/MEDIA_REQUEST_INVALID/)
  const id=await approve(fresh)
  assert.equal(await approve(fresh),id)
  await assert.rejects(approve(fresh,{requestId:randomUUID()}),/IDEMPOTENCY_CONFLICT/)
  assert.equal(state.media.length,0)
})

test('A14.1 · no legacy paid provider, alternate, direct execution, admin shortcut or hidden media tool',async t=>{
  const {call,state}=await fixture(t)
  const headers={'x-cheapbuddy-group':'1','x-cheapbuddy-key-id':'11'}
  for(const [endpoint,model] of [['v1/chat/completions','A'],['v1/messages','msg'],['v1/responses','resp']]) {
    const prompt=model==='resp'?{input:'hi'}:{messages:chatBody.messages}
    for(const extra of [{tool_choice:{type:'image_generation'}},{plugins:[{id:'paid'}]},
      {tool_choice:{type:'allowed_tools',tools:[{type:'video_generation'}]}},{text:{format:{type:'image'}}},
      {response_format:'b64_json'},{video_generation:{}},{extra_body:{modalities:['audio']}}])
      assert.equal((await call(endpoint,{...prompt,model,...extra},headers)).status,403)
  }
  const billing=Symbol.for('fari.studio.billing')
  const previous=globalThis[billing]
  const old=()=>{throw Error('legacy charge')}
  globalThis[billing]={reserve:old,quote:old,routingCost:old}
  const gateway={reserve:old,run:old,captureAlternate:old,alternatives:old,catalog:async()=>[
    {protocol:'openai-completions',modelId:'A'},{type:'audio',modelId:'legacy-audio'},{type:'image',modelId:'legacy'}]}
  const registered=installProduction({gateway,base:'http://127.0.0.1:4500',
    request:async path=>{assert.equal(path,'/identity');return Response.json({mediaModels:images})}})
  t.after(()=>{registered.uninstall();globalThis[billing]=previous})
  const models=await gateway.catalog(['audio','image','video','text'])
  assert.deepEqual(models.map(m=>m.modelId),['A',...images])
  assert.equal(models[0].type,'text')
  for(const type of ['image','video','imageTool','audio','lyrics','3d','world','transcription']){
    const route={type}
    const execution={route}
    assert.throws(()=>gateway.reserve(execution),/MEDIA_BRIDGE_REQUIRED/)
    assert.throws(()=>gateway.run({execution,context:{actor:{role:'admin'}}}),/MEDIA_BRIDGE_REQUIRED/)
    assert.throws(()=>gateway.captureAlternate(type),/MEDIA_BRIDGE_REQUIRED/)
    assert.deepEqual(await gateway.alternatives(type),[])
    assert.throws(()=>globalThis[billing].reserve({route}),/MEDIA_BRIDGE_REQUIRED/)
    assert.throws(()=>globalThis[billing].quote(route),/MEDIA_BRIDGE_REQUIRED/)
    assert.throws(()=>globalThis[billing].routingCost(route),/MEDIA_BRIDGE_REQUIRED/)
  }
  assert.equal(state.texts.length+state.media.length,0)
})

test('A14.2 · a committed approval survives quote expiration, cleanup and service restart without dispatch',async t=>{
  const dir=await mkdtemp(join(testOutput,'replay-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const {state,quote,send,restart}=await fixture(t,{dir})
  const {quote:offer}=await quote()
  const first=await send(offer)
  state.now+=86400000
  await quote()
  await restart()
  assert.deepEqual((await send(offer)).task,first.task)
  assert.equal((await send(offer,{amount:offer.amount+1})).code,'QUOTE_CHANGED')
  assert.equal((await send(offer,{approved:false})).code,'APPROVAL_REQUIRED')
  assert.equal(state.media.length,1)
})

const operator={userId:91}
const authorized=(actor,action)=>actor.userId===operator.userId && ['list','reconcile'].includes(action)
const reviewBody=item=>({userId:item.userId,operationId:item.operationId,revision:item.revision,
  reason:'manual_review',reviewId:randomUUID()})
test('A14 · review is server-authorized, paged and excludes raw orders or client-controlled money',async t=>{
  const {review,quote,send,state,call,secrets}=await fixture(t,{authorizeProductionReview:authorized})
  for(const source of ['manual','canvas','automation'])await send((await quote({source,prompt:'not for reviewers'})).quote)
  assert.equal((await call('review')).status,404)
  for(const actor of [{userId:1},{userId:1,role:'admin'},null]){
    await assert.rejects(review().list(actor),/REVIEW_FORBIDDEN/)
    await assert.rejects(review().reconcile(actor,{}),/REVIEW_FORBIDDEN/)
  }
  const page=await review().list(operator,{limit:2})
  const tail=await review().list(operator,{limit:2,before:page.nextBefore})
  assert.equal(tail.nextBefore,null)
  assert.deepEqual([...page.items,...tail.items].map(row=>row.source),['automation','canvas','manual'])
  for(const secret of [...secrets,'not for reviewers'])assert.ok(!JSON.stringify(page).includes(secret))
  const request=reviewBody(page.items[0])
  for(const invalid of [{amount:9},{status:'released'},{reason:'malicious input'},{reservationId:randomUUID()}])
    await assert.rejects(review().reconcile(operator,{...request,...invalid}),/INVALID_INPUT/)
  await assert.rejects(review().list(operator,{limit:500}),/INVALID_INPUT/)
  await assert.rejects(review().reconcile(operator,{...request,revision:99}),/REVIEW_STALE/)
  await assert.rejects(review().reconcile(operator,{...request,userId:2}),/TASK_UNKNOWN/)
  assert.equal(state.media.length,3)
  assert.equal((await review().list(operator)).items[0].reviewCount,0)
})

test('A14.2 · pending and over-hold manual reviews remain open, original receipt settles once and is immutable',async t=>{
  const dir=await mkdtemp(join(testOutput,'review-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  let reads=0, receipt
  const {review,quote,send,state,restart}=await fixture(t,{dir,authorizeProductionReview:authorized,
    billingReceipt:async q=>{reads++;return receipt && {...q,reservationId:q.requestId,...receipt}}})
  const offer=(await quote({source:'template'})).quote
  await send(offer)
  const [first]=(await review().list(operator)).items
  const request=reviewBody(first)
  const check=args=>review().reconcile(operator,{...request,reviewId:randomUUID(),...args})
  assert.equal((await check()).outcome,'pending')
  receipt={status:'settled',finalQuota:offer.quota+1}
  assert.equal((await check({reason:'amount_mismatch'})).outcome,'conflict')
  receipt={status:'settled',finalQuota:offer.quota,userId:2}
  assert.equal((await check()).outcome,'conflict')
  receipt={status:'settled',finalQuota:offer.quota,transactionId:'confirmed-1'}
  const final=await check(request)
  assert.equal(final.outcome,'updated')
  assert.equal(final.item.billing,'settled')
  assert.equal(final.item.actual,offer.amount)
  assert.equal(final.item.reviewCount,4)
  assert.equal(final.item.lastReview.operatorId,operator.userId)
  assert.equal((await review().list(operator)).items.length,0)
  await restart()
  assert.equal((await check(request)).duplicate,true)
  assert.equal(reads,4)
  await assert.rejects(check({...request,reason:'refund_check'}),/IDEMPOTENCY_CONFLICT/)
  await assert.rejects(check(),/REVIEW_STALE/)
  const unchanged=await check(reviewBody(final.item))
  assert.equal(unchanged.outcome,'unchanged')
  receipt={status:'released',finalQuota:0}
  const conflict=await check({...reviewBody(final.item),reason:'refund_check'})
  assert.equal(conflict.outcome,'conflict')
  assert.equal(conflict.item.actual,offer.amount)
  assert.equal(conflict.item.transactionId,'confirmed-1')
  assert.equal((await review().list(operator)).items[0].reviewCount,6)
  assert.equal(state.media.length,1)
})

test('A14.3 · reviewer read racing a release cannot turn a late H3 success into another payment',async t=>{
  const pending=Promise.withResolvers()
  const seen=Promise.withResolvers()
  let reads=0
  const {review,state,quote,send,call}=await fixture(t,{authorizeProductionReview:authorized,
    billingReceipt:async q=>{
      const ref={...q,reservationId:q.requestId}
      if(++reads===1){seen.resolve();await pending.promise;return {...ref,status:'settled',finalQuota:200}}
      return {...ref,status:'released',finalQuota:0}
    }})
  state.status='cancelled'
  const offer=(await quote({model:video,seconds:4,source:'market'})).quote
  await send(offer)
  const [item]=(await review().list(operator)).items
  const request=reviewBody(item)
  const first=review().reconcile(operator,request)
  await seen.promise
  assert.equal((await review().reconcile(operator,request)).duplicate,true)
  const result=await call('tasks/'+offer.operationId)
  assert.equal(result.task.billing,'released')
  pending.resolve()
  const final=await first
  assert.equal(final.outcome,'conflict')
  assert.equal(final.item.billing,'released')
  assert.equal(final.item.actual,0)
  assert.equal(final.item.reviewCount,1)
  assert.equal((await review().reconcile(operator,request)).outcome,'conflict')
  assert.equal(reads,2)
  assert.equal(state.media.length,1)
})

test('A14 · review requires a trusted service and permission, no state change on an unavailable receipt',async t=>{
  const disabled=await fixture(t)
  await assert.rejects(disabled.review().list(operator),/REVIEW_FORBIDDEN/)
  const offline=await fixture(t,{authorizeProductionReview:authorized,billingReceipt:null})
  const offer=(await offline.quote()).quote
  await offline.send(offer)
  const [item]=(await offline.review().list(operator)).items
  await assert.rejects(offline.review().reconcile(operator,reviewBody(item)),/RECEIPT_SERVICE_REQUIRED/)
  assert.equal(offline.state.media.length,1)
  const unavailable=await fixture(t,{authorizeProductionReview:authorized,billingReceipt:async()=>{throw Error('offline')}})
  await unavailable.send((await unavailable.quote()).quote)
  const [before]=(await unavailable.review().list(operator)).items
  const req=reviewBody(before)
  await assert.rejects(unavailable.review().reconcile(operator,req),/RECEIPT_UNAVAILABLE/)
  const [after]=(await unavailable.review().list(operator)).items
  assert.equal(after.billing,before.billing)
  assert.equal(after.revision,before.revision)
  assert.equal(after.lastReview.outcome,'pending')
  assert.equal((await unavailable.review().reconcile(operator,req)).duplicate,true)
  assert.equal(unavailable.state.media.length,1)
})

test('A06/A14 · signed-in group intersects published models, revocation and moderation block before dispatch',async t=>{
  let allowed=['A',images[0],'phantom'],blocked=false
  const prompts=[]
  const {quote,call,send,state}=await fixture(t,{studioPolicy:async input=>{
    assert.equal(input.userId,1)
    if (input.models){
      assert.equal(input.groupId,1)
      return {allowed,revision:1}
    }
    assert.equal(input.kind,'text')
    assert.equal(input.stage,'input')
    prompts.push(input.value)
    if(blocked)return {ok:false}
    return {ok:true}
  }})
  const lookup=()=>call('models?groupId=1&keyId=11')
  assert.deepEqual((await lookup()).models.map(m=>m.id),['A'])
  assert.deepEqual((await lookup()).mediaModels,[images[0]])
  const offer=(await quote()).quote
  allowed=['A']
  assert.equal((await send(offer)).status,403)
  allowed=[images[0]]
  assert.equal((await call('chat',chatBody)).status,403)
  allowed=['A',images[0]]
  blocked=true
  assert.equal((await send(offer)).status,503)
  assert.equal((await quote()).status,503)
  assert.equal((await call('chat',chatBody)).status,503)
  assert.equal(state.texts.length+state.media.length,0)
  assert.ok(prompts.includes('hi') && prompts.includes('a picture'))
  allowed=null
  assert.equal((await lookup()).status,503)
})
test('A06 · strict per-route function list covers explicit tool_choice, legacy provider plugins and auto fallback',async t=>{
  const {call,state}=await fixture(t,{routes:[route('A',0.002,{allowedTools:['lookup']}),route('B',0.004,{allowedTools:[]})]})
  const headers={'x-cheapbuddy-group':'1','x-cheapbuddy-key-id':'11'}
  const ask=extra=>call('v1/chat/completions',{model:'auto',stream:true,messages:chatBody.messages,...extra},headers)
  const tools=[{type:'function',function:{name:'lookup',parameters:{type:'object'}}}]
  for(const input of [{tools:[{type:'function',name:'hidden'}]},{tools:[...tools,...tools]},
    {tools,tool_choice:{type:'function',function:{name:'other'}}},{functions:[]},{search_parameters:{mode:'on'}},{enable_search:true},{search_options:{}},{grounding:true},{google_search:{}},
    {file_search:true},{connectors:['other']},{web_search:{}}])assert.equal((await ask(input)).status,403)
  assert.equal(state.texts.length,0)
  assert.equal((await ask({tools})).status,200)
  assert.deepEqual(state.texts.map(r=>r.model),['A'])
})

test('A14 · market authorization cannot be supplied by client, revoked or changed between quote and approval',async t=>{
  let record='8'
  const {quote,state,send,call}=await fixture(t,{studioPolicy:async input=>
    input.models?{allowed:input.models,revision:1}:input.skill?{ok:!!record,record}:{ok:true}})
  const req={source:'market',context:{tool:'mkt.'+'a'.repeat(24)}}
  assert.equal((await quote({...req,marketOrder:'8'})).status,400)
  assert.equal((await quote({...req,context:{}})).code,'SKILL_ENTITLEMENT_REQUIRED')
  const first=(await quote(req)).quote
  record='9'
  assert.equal((await send(first)).code,'SKILL_ENTITLEMENT_CHANGED')
  record=''
  assert.equal((await send(first)).code,'SKILL_ENTITLEMENT_REQUIRED')
  assert.equal(state.media.length,0)
  record='0'
  assert.equal((await send((await quote(req)).quote)).task.marketOrder,'0')
  assert.equal((await call('wallet')).status,404)
  assert.equal((await call('search',{model:'A',query:'public'})).status,404)
})

test('P07 · same film tariff is visible across rows but never authorizes dispatch',async t=>{
  const {state,base}=await fixture(t)
  const gateway={}
  const info={userId:1,...selection,projectId:randomUUID(),mediaModels:images}
  const request=async(path,init)=>path==='/identity'?Response.json(info):fetch(base+path.slice(1),init)
  const registration=installProduction({gateway,request,base:new URL(base).origin,now:()=>state.now})
  t.after(()=>registration.uninstall())
  const args=['image','multiTenant',images[0]]
  const stamp={batch:true,project:info.projectId,session:'review',user:{role:'user',entryId:randomUUID()}}
  const input=step=>({modelId:images[0],providerId:'multiTenant',prompt:'灯光设计 '+step})
  const quote=(step,changes={})=>gateway.quoteRequest(...args,input(step),{directory:'set',cbOrigin:{...stamp,shot:step,...changes}})
  const [a,b]=await Promise.all([quote(1),quote(2)])
  assert.ok(Number.isSafeInteger(a.batchRevision))
  assert.equal(a.batchRevision,b.batchRevision)
  assert.notEqual(a.revision,b.revision)
  assert.notEqual((await quote(3,{session:'other'})).batchRevision,a.batchRevision)
  const snapshot=await gateway.capture(...args,input(1))
  const context={actor:{id:randomUUID(),role:'user'},requestId:randomUUID(),payload:input(1),scope:'set'}
  const reserve=revision=>gateway.reserveSnapshot(...args,snapshot,input(1),{...context,creditLimit:{maximum:Number(a.amount),revision}})
  await assert.rejects(reserve(a.batchRevision),/APPROVAL_REQUIRED/)
  await assert.rejects(reserve(b.revision),/APPROVAL_REQUIRED/)
  assert.equal(await reserve(a.revision),await reserve(a.revision))
  state.rate=2
  assert.notEqual((await quote(3)).batchRevision,a.batchRevision)
  assert.equal(state.media.length,0)
})
