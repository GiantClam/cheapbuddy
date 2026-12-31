import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {createServer} from 'node:http'
import test from 'node:test'
import {billingReceipt,media,mediaModels,testPattern} from './fixtures.mjs'
import {authorize} from './account.mjs'
import {createProduction} from './production.mjs'

const bytes=Buffer.from(testPattern(),'base64')
const digest=value=>createHash('sha256').update(value).digest('hex')
const mimeType='image/png'
function order(model,count) {
  const assets=Array.from({length:count},(_,i)=>({id:digest('file'+i),role:'reference_image',version:digest(bytes)}))
  const studioInputs=assets.map(a=>({...a,mimeType,kind:'image',size:bytes.length}))
  return {groupId:1,keyId:1,source:'manual',prompt:'Move the sun above the horizon',operationId:randomUUID(),
    model,n:1,assets,studioInputs}
}
async function setup(t) {
  const server=createServer(async(req,res)=>{
    if(!await media(req,res)){res.writeHead(404);res.end()}
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const service=createProduction({dir:':memory:',billingReceipt})
  t.after(()=>{service.close();server.close()})
  const state={catalog:structuredClone(mediaModels),posts:[],raise:false}
  const ctx={owner:1,internal:true,routes:[],now:Date.now,signal:AbortSignal.timeout(10000),
    relayBase:'http://127.0.0.1:'+server.address().port,
    account:{balance:50,groups:[{id:1,media:true,keys:[{id:1,key:'local-only-user-1',remaining:50}]}]},
    fetch:async(url,init)=>{
      const path=new URL(url).pathname
      if(path==='/v1/models')return Response.json({data:state.catalog})
      if(init.method==='POST')state.posts.push({path,...init})
      const res=await fetch(url,init)
      if(path==='/v1/pricing'&&state.raise){
        const price=await res.json()
        price.cheapbuddy.media_multiplier*=2
        return Response.json(price)
      }
      return res
    }}
  const call=(path,body)=>service.handle(ctx,path,body)
  const approve=async body=>{
    const {quote}=await call('quotes',body)
    const files=body.assets.map(()=>({data:bytes.toString('base64'),mimeType}))
    return {approved:true,quoteId:quote.quoteId,amount:quote.amount,files}
  }
  return {ctx,state,approve,call}
}
for (const model of mediaModels.filter(m=>m.type==='image').map(m=>m.id)) {
  test('A10 I002–I003 · '+model+' multipart edit, cost by outputs, single capture on replay',async t=>{
    const {call,state,approve}=await setup(t)
    const prices=[]
    for(const count of [1,2,3,4]){
      const o=order(model,count)
      const body=await approve(o)
      prices.push(body.amount)
      assert.equal(state.posts.length,count-1)
      const {task}=await call('tasks',body)
      assert.equal(task.status,'succeeded')
      assert.equal(task.outputs,1)
      assert.equal(task.count,1)
      assert.equal(state.posts.length,count)
      const request=state.posts.at(-1)
      assert.equal(request.path,'/v1/images/edits')
      assert.equal(request.body.get('n'),'1')
      assert.equal(request.body.get('model'),model)
      assert.equal(request.body.get('prompt'),o.prompt)
      const images=request.body.getAll('image[]')
      assert.equal(images.length,count)
      for(const f of images)assert.deepEqual(Buffer.from(await f.arrayBuffer()),bytes)
      const result=await call('tasks/'+task.id,{})
      assert.equal(result.task.billing,'settled')
      assert.equal(result.task.actual,body.amount)
      assert.equal((await call('tasks',body)).task.id,task.id)
      assert.equal(state.posts.length,count)
    }
    assert.equal(new Set(prices).size,1)
  })
}
test('A10 · image edit fails closed on role, server identity, attachment, rate, capability or quota changes',async t=>{
  const {state,ctx,call,approve}=await setup(t)
  const model=state.catalog[0].id
  const o=order(model,2)
  await assert.rejects(approve(order(model,5)),/MEDIA_OPTION_UNAVAILABLE/)
  await assert.rejects(approve({...o,assets:[{...o.assets[0],role:'first_frame'}]}),/INVALID_ASSET/)
  await assert.rejects(approve({...o,studioInputs:undefined}),/INVALID_ASSET/)
  ctx.internal=false
  await assert.rejects(approve(o),/REVIEWED_INPUT_REQUIRED/)
  ctx.internal=true
  const body=await approve(o)
  const send=patch=>call('tasks',{...body,...patch})
  await assert.rejects(send({files:[body.files[0],{mimeType,data:Buffer.alloc(bytes.length).toString('base64')}]}),/ASSET_CHANGED/)
  await assert.rejects(send({files:[]}),/REVIEWED_INPUT_REQUIRED/)
  await assert.rejects(send({amount:0}),/QUOTE_CHANGED/)
  state.raise=true
  await assert.rejects(send(),/QUOTE_CHANGED/)
  state.raise=false
  ctx.account.balance=0
  await assert.rejects(send(),/INSUFFICIENT_BALANCE/)
  ctx.account.balance=50
  delete state.catalog[0].parameter_schema
  assert.equal((await authorize(ctx,o,true)).imageEditLimits[model],1)
  await assert.rejects(approve(o),/MEDIA_OPTION_UNAVAILABLE/)
  await assert.rejects(send(),/QUOTE_CHANGED/)
  state.catalog[0].capabilities=['text_to_image']
  await assert.rejects(approve(order(model,1)),/MEDIA_OPTION_UNAVAILABLE/)
  state.catalog.shift()
  await assert.rejects(send(),/MEDIA_MODEL_UNAVAILABLE/)
  assert.deepEqual(state.posts,[])
})
