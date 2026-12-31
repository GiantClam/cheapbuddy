import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {createBridge} from '../bridge/index.mjs'
const session={userId:1,groupId:7,keyId:5,token:'isolated'}
function fixture(t,key={},extra={}){
  const bridge=createBridge({dir:':memory:',routes:[],accountBase:'http://127.0.0.1:1',relayBase:'http://127.0.0.1:2',
    billingReceipt:async()=>null,...extra,
    async fetch(url,{method='GET'}){
      assert.equal(method,'GET')
      const data=x=>Response.json({code:0,data:x})
      switch(new URL(url).pathname){
        case '/api/v1/user/profile':return data({id:1,balance:0})
        case '/api/v1/groups/available':return data([{id:7,status:'active',subscription_type:'standard'}])
        case '/api/v1/keys':return data([{id:5,user_id:1,group_id:7,key:'fixture',status:'active',quota:1,quota_used:1,...key}])
        case '/v1/models':return data([{id:'MiniMax-H3',type:'video'}])
        default:throw Error('No provider permitted')
      }
    }})
  t.after(()=>bridge.close())
  return (readReceipt=false)=>bridge.mediaScope(session,AbortSignal.timeout(3000),{readReceipt})
}
test('Only a read-only receipt scope can recover a result with the exact active exhausted key',async t=>{
  const scope=fixture(t)
  await assert.rejects(scope(),{code:'NO_KEY'})
  const read=await scope(true)
  assert.equal(read.auth.remaining,0)
  const id=randomUUID()
  for(const endpoint of ['quotes','tasks','tasks/'+id+'/anything'])await assert.rejects(read.run(id,endpoint),{code:'READ_ONLY'})
  await assert.rejects(read.run(id,'tasks/'+id),{code:'TASK_UNKNOWN'})
})
test('Receipt reads never restore a revoked, restricted, malformed or different key',async t=>{
  for(const key of [{status:'disabled'},{quota:-1},{quota_used:'1'},{user_id:2},{ip_whitelist:['127.0.0.1']},
    {id:9},{group_id:8},{expires_at:'2000-01-01'},{key:''}]){
    await assert.rejects(fixture(t,key)(true),{code:'NO_KEY'})
  }
})
test('The three-step flow will not request a price or accept a job without a receipt reader',async t=>{
  await assert.rejects(fixture(t,{quota_used:0},{billingReceipt:undefined})(),{code:'RECEIPT_UNAVAILABLE'})
})
