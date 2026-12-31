import {createServer} from 'node:http'
import {randomUUID} from 'node:crypto'
import {readFileSync,writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {createBridge} from '../bridge/index.mjs'
import {media,mediaModels,openFixtureReceipts,billingReceipt} from '../bridge/fixtures.mjs'
import {studioPolicy} from './policy.mjs'
import {operatorJournal} from './operations-journal.mjs'
const {LIFE_LISTING:listing,LIFE_ORDER:order,LIFE_PHASE:phase,LIFE_DIR:dir,MKT_TEST_SERVER:base,MKT_OUTPUT:out}=process.env
assert.match(base,/^http:\/\/127\.0\.0\.1:\d+$/)
const native=globalThis.fetch
globalThis.fetch=(url,init)=>{
 const u=new URL(url)
 assert.equal(u.origin,'http://127.0.0.1:4726')
 return native(base+u.pathname+u.search,init)
}
const stop=await openFixtureReceipts(dir)
const key='local-only-user-'+1
const token=randomUUID()
let count=0
const relay=createServer(async(req,res)=>{
 const path=req.url.split('?')[0]
 const send=data=>res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({data}))
 if(path.startsWith('/api/')){
   assert.equal(req.headers.authorization,'Bearer '+token)
   if(path==='/api/v1/user/profile')return send({id:1,status:'active',balance:7})
   if(path==='/api/v1/groups/available')return send([{id:1,name:'Local demo',status:'active',subscription_type:'standard'}])
   if(path==='/api/v1/keys')return send([{id:1,user_id:1,key,group_id:1,status:'active'}])
 }
 if(path==='/v1/models')return send(mediaModels)
 if(path==='/v1/images/generations')count++
 if(!await media(req,res))res.writeHead(404).end()
})
const serve=async server=>{
 await new Promise(done=>server.listen(0,'127.0.0.1',done))
 return 'http://127.0.0.1:'+server.address().port
}
const upstream=await serve(relay)
const handler=createBridge({fetch:native,accountBase:upstream,relayBase:upstream,studioPolicy,dir,routes:[],billingReceipt})
const api=createServer((req,res)=>handler(req,res,{userId:1,groupId:1,keyId:1,token}))
const origin=await serve(api)
async function call(path,body,code=200){
 const reply=await native(origin+'/chat/api/bridge/'+path,{method:body?'POST':'GET',headers:{'content-type':'application/json'},body:body?JSON.stringify(body):undefined})
 const result=await reply.json()
 assert.equal(reply.status,code,path+' '+reply.status+' '+result.code)
 return result
}
const pending=dir+'/pending.json',settled=dir+'/settled.json'
const quoteBody=()=>({groupId:1,keyId:1,source:'market',context:{tool:listing},model:'gpt-image-2.5',operationId:randomUUID(),prompt:'本地分镜封面，蓝绿色背景',n:1})
const approval=q=>({quoteId:q.quoteId,amount:q.amount,approved:true})
try{
 if(phase==='settle'){
  await assert.rejects(studioPolicy({userId:3,skill:listing}),{status:403})
  assert.deepEqual(await studioPolicy({userId:1,skill:listing}),{ok:true,record:order})
  const {quote}=await call('quotes',quoteBody())
  await call('tasks',{...approval(quote),approved:false},400)
  assert.equal(count,0)
  const {task}=await call('tasks',approval(quote))
  const {task:done}=await call('tasks/'+task.id)
  assert.equal(done.marketOrder,order)
  assert.equal(done.source,'market')
  assert.equal(done.billing,'settled')
  assert.equal(done.actual,quote.amount)
  assert.equal(done.reservationId,done.requestId)
  assert.equal((await call('tasks',approval(quote))).task.transactionId,done.transactionId)
  const next=await call('quotes',quoteBody())
  writeFileSync(pending,JSON.stringify(approval(next.quote)))
  assert.equal(count,1)
  writeFileSync(settled,JSON.stringify(done))
 }else{
  await call('quotes',quoteBody(),403)
  await call('tasks',JSON.parse(readFileSync(pending)),403)
  assert.equal(count,0)
 }
 const prior=JSON.parse(readFileSync(settled))
 const {task}=await call('tasks/'+prior.id)
 assert.equal(task.transactionId,prior.transactionId)
 assert.equal(task.actual,prior.actual)
 assert.equal(task.billing,'settled')
 const journal=await operatorJournal({dir})
 assert.equal(journal.receipts.length,1)
 const receipt=journal.receipts[0]
 assert.equal(receipt.check,'recorded')
 assert.equal(receipt.request,prior.requestId)
 assert.equal(receipt.marketOrder,order)
 if(phase==='refunded')await (await import('./control-capture.mjs')).capture('receipt',dir)
 const evidence={phase,listing,marketOrder:task.marketOrder,receipt,dispatches:count,totalReceipts:journal.receipts.length}
 writeFileSync(out+'/media-'+phase+'.json',JSON.stringify(evidence,null,2))
 console.log('RECEIPT',phase,receipt.request,receipt.actual,count)
}finally{
 await handler.close()
 for(const server of [relay,api]){server.closeAllConnections();server.close()}
 stop()
}
