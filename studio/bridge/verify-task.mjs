// Integration from the original Bun task manager to the Node bridge and a
// loopback-only simulated CheapBuddy account, generated image and ledger.
import {createServer} from 'node:http'
import {spawn} from 'node:child_process'
import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {once} from 'node:events'
import {randomUUID} from 'node:crypto'
import assert from 'node:assert/strict'
import {fixtureInput,uploaded} from './reference-fixture.mjs'
import {DatabaseSync} from 'node:sqlite'
import {createBridge} from './index.mjs'
import {media,mediaModels,billingReceipt} from './fixtures.mjs'

const home=mkdtempSync(join(import.meta.dirname,'../../test-results/bridge/task-'))
const session={userId:1,groupId:1,keyId:1,token:'local-only-user-1'}
let handler
const dispatches=[]
const server=createServer(async(req,res)=>{
  const json=body=>res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify(body))
  try {
    if(req.url==='/identity')return json({userId:1,groupId:1,keyId:1,projectId:session.projectId,
      models:['member-text'],mediaModels:mediaModels.map(m=>m.id),
      imageEditModels:['gpt-image-2.5'],imageEditLimits:{'gpt-image-2.5':1}})
    if(/^\/(wallet|quotes|tasks)(?:\/|$)/.test(req.url)) {
      req.url='/chat/api/bridge'+req.url
      return await handler.internal(req,res,session)
    }
    assert.equal(req.headers.authorization,'Bearer '+session.token)
    if(req.url==='/api/v1/user/profile')return json({data:{id:1,balance:20,status:'active'}})
    if(req.url==='/api/v1/groups/available')return json({data:[{id:1,name:'local',subscription_type:'standard',status:'active'}]})
    if(req.url.startsWith('/api/v1/keys'))return json({data:[{id:1,user_id:1,group_id:1,key:session.token,status:'active'}]})
    if(req.url==='/v1/models')return json({data:mediaModels})
    if(req.method==='POST'&&['/v1/images/generations','/v1/images/edits','/v1/videos'].includes(req.url))
      dispatches.push({endpoint:req.url,id:req.headers['x-request-id']})
    if(await fixtureInput(req,res))return
    if(!await media(req,res))res.writeHead(404).end()
  }catch(error){console.error(error.message);res.writeHead(500).end()}
})
server.listen(0,'127.0.0.1')
await once(server,'listening')
const base='http://127.0.0.1:'+server.address().port
let checks=0
handler=createBridge({dir:home,accountBase:base,relayBase:base,billingReceipt,studioPolicy:async input=>{
  assert.equal(input.userId,1)
  if(input.models)return {allowed:input.models,revision:1}
  if(input.skill){
    assert.equal(input.skill,'mkt.'+'1'.repeat(24))
    checks++
    return {ok:true,record:'101'}
  }
  return {ok:true}
}})
try{
  const child=spawn(join(import.meta.dirname,'../../.local/bin/bun'),
    ['--no-install',join(import.meta.dirname,'task-worker.mjs')],{stdio:'inherit',timeout:90000,
      env:{PATH:join(import.meta.dirname,'../../.local/bin')+':'+process.env.PATH,HOME:home,TOONFLOW_DATA_DIR:home,TOONFLOW_SHARED_INSTANCE_ID:randomUUID(),CB_BRIDGE_ORIGIN:base}})
  const [code]=await once(child,'exit')
  assert.equal(code,0)
  assert.equal(dispatches.length,15)
  const journal=new DatabaseSync(join(home,'bridge/receipts.sqlite'),{readOnly:true})
  const tasks=journal.prepare('SELECT data FROM operations ORDER BY rowid').all().map(r=>JSON.parse(r.data))
  journal.close()
  assert.equal(tasks.length,15)
  assert.equal(new Set(dispatches.map(d=>d.id)).size,15)
  assert.deepEqual(dispatches.map(d=>d.id).sort(),tasks.map(t=>t.requestId).sort())
  assert.equal(dispatches.filter(d=>d.endpoint==='/v1/videos').length,6)
  assert.equal(dispatches.filter(d=>d.endpoint==='/v1/images/generations').length,8)
  assert.deepEqual(dispatches.filter(d=>d.endpoint==='/v1/images/edits').map(d=>d.id),[tasks[10].requestId])
  assert.deepEqual(tasks.slice(8,13).map(t=>t.source),['manual','chat','template','automation','market'])
  assert.ok(tasks.slice(8,13).every(t=>t.billing==='settled'&&t.actual===tasks.at(-1).actual&&t.keyId===1&&t.groupId===1))
  assert.equal(tasks[12].marketOrder,'101')
  assert.ok(checks>=3)
  assert.equal(tasks[10].context.tool,'motion.ecom-pilot-pack')
  assert.equal(tasks[10].model,'gpt-image-2.5')
  assert.equal(tasks[10].count,1)
  assert.ok(tasks[11].context.version)
  console.log('PASS database owner and source mapping, identical charges, market authorization verified',checks,'times')
  assert.equal(uploaded.length,7)
  const canvas=tasks.slice(13)
  assert.ok(canvas.every(t=>t.billing==='settled'&&t.actual===tasks[8].actual&&t.source==='canvas'))
  assert.deepEqual(canvas.map(t=>t.model).sort(),['gpt-image-2.5','gpt-image-2.6'])
  console.log('PASS fifteen unique fixture requests, eight image generations, one multipart edit, six videos and seven authorized video reference uploads')
} finally {
  server.closeAllConnections()
  server.close()
  await handler.close()
  rmSync(home,{recursive:true,force:true})
}
