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

const work=mkdtempSync(join(import.meta.dirname,'../../test-results/bridge/task-'))
const home=join(work,'film.noindex')
const session={userId:1,groupId:1,keyId:1,token:'local-only-user-1'}
import {Readable} from 'node:stream'
import {readJson} from './account.mjs'
const released=new Set(),dispatch=[]
let count=0,handler,phase

const server=createServer(async(req,res)=>{
  const json=body=>res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify(body))
  try {
    if(req.url==='/identity')return json({userId:1,groupId:1,keyId:1,projectId:session.projectId,
      mediaModels:mediaModels.map(m=>m.id)})
    if(/^\/(wallet|quotes|tasks)(?:\/|$)/.test(req.url)) {
      req.url='/chat/api/bridge'+req.url
      return await handler.internal(req,res,session)
    }
    assert.equal(req.headers.authorization,'Bearer '+session.token)
    if(req.url==='/api/v1/user/profile')return json({data:{id:1,balance:20,status:'active'}})
    if(req.url==='/api/v1/groups/available')return json({data:[{id:1,name:'local',subscription_type:'standard',status:'active'}]})
    if(req.url.startsWith('/api/v1/keys'))return json({data:[{id:1,user_id:1,group_id:1,key:session.token,status:'active'}]})
    if(req.url==='/v1/models')return json({data:mediaModels})
    if(req.url==='/v1/images/generations'||req.url==='/v1/videos')count++
    if(req.url==='/v1/videos'){
      const input=await readJson(req)
      dispatch.push(input.seconds)
      console.log('Submitted shot of',input.seconds,'seconds in',phase)
      if(phase==='first' && input.seconds===5){
        // Let the other two accepted shots complete first.
        await new Promise(done=>setTimeout(done,2300))
        released.add(req.headers['x-request-id'])
        res.writeHead(422).end()
        return
      }
      const forwarded=Readable.from([Buffer.from(JSON.stringify(input))])
      req=Object.assign(forwarded,{headers:req.headers,method:req.method,url:req.url,socket:req.socket})
    }
    if(await fixtureInput(req,res))return
    if(!await media(req,res))res.writeHead(404).end()
  }catch(error){console.error(error.message);res.writeHead(500).end()}
})
server.listen(0,'127.0.0.1')
await once(server,'listening')
const base='http://127.0.0.1:'+server.address().port
const owner=randomUUID(),instance=randomUUID()
try {
  for(phase of ['first','resume']){
    handler=createBridge({dir:home,accountBase:base,relayBase:base,billingReceipt:async row=>
      released.has(row.requestId)?{...row,status:'released',finalQuota:0,reservationId:row.requestId}:billingReceipt(row)})
    const child=spawn(join(import.meta.dirname,'../../.local/bin/bun'),
      ['--no-install',join(import.meta.dirname,'film-worker.mjs'),phase],{stdio:'inherit',timeout:80000,
        env:{PATH:join(import.meta.dirname,'../../.local/bin')+':'+process.env.PATH,HOME:home,TMPDIR:home,
        CB_TEST_FIXTURES:"local-only",TOONFLOW_DATA_DIR:home,TOONFLOW_SHARED_INSTANCE_ID:instance,CB_FILM_OWNER:owner,CB_BRIDGE_ORIGIN:base}})
    const [code]=await once(child,'exit')
    await handler.close()
    assert.equal(code,0)
  }
  const db=new DatabaseSync(join(home,'bridge/receipts.sqlite'),{readOnly:true})
  const tasks=db.prepare('SELECT data FROM operations ORDER BY rowid').all().map(r=>JSON.parse(r.data))
  db.close()
  assert.deepEqual(dispatch.slice(0,3).sort(),[4,5,6])
  assert.deepEqual(dispatch.slice(3),[5])
  const proof=tasks.map(t=>[t.context.shot,t.count,t.status,t.billing,t.actual])
  console.log('Final ledger',JSON.stringify(proof))
  assert.equal(tasks.length,4)
  assert.equal(tasks.filter(t=>t.billing==='released'&&t.actual===0&&t.count===5).length,1)
  assert.equal(tasks.filter(t=>t.billing==='settled').length,3)
  assert.equal(Math.round(tasks.reduce((s,t)=>s+t.actual*t.quotaPerUSD,0)),15)
  console.log('PASS no hidden redispatch, four attempts, three settled, one released, 15 total simulated quota units')
} finally {
  server.closeAllConnections()
  server.close()
  rmSync(work,{recursive:true,force:true})
}
