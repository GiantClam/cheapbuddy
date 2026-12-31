// Q15: Only the allowlisted local providers and fixture billing may run. The fixture
// provider returns the shot bound to the server-side task's original template id.
import {createServer} from 'node:http'
import {spawn} from 'node:child_process'
import {mkdtempSync,rmSync,readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {once} from 'node:events'
import {randomUUID,createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {createBridge} from '../bridge/index.mjs'
import {fixtureInput,uploaded} from '../bridge/reference-fixture.mjs'
import {media,mediaModels,billingReceipt} from '../bridge/fixtures.mjs'
assert.equal(process.env.CB_TEST_FIXTURES,'local-only')
const root=resolve(import.meta.dirname,'../..')
const out=join(root,'test-results/studio/films')
const verify=process.argv.includes('--verify')
const selected=process.argv.slice(2).filter(x=>x!=='--verify')
const report=verify?join(out,'../models34'):join(out,'mock')
mkdirSync(report,{recursive:true})
const stages=JSON.parse(readFileSync(join(out,'../template-stage.json')))
const byId=new Map(stages.map(r=>[r.id,r.code]))
const work=mkdtempSync(join(report,'.bridge-'))
const home=join(work,'local.noindex')
const session={userId:1,groupId:1,keyId:1,token:'local-only-user-1'}
let handler,journal
const received=new Map()
let gate='active'
const server=createServer(async(req,res)=>{
  const json=body=>res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify(body))
  try{
    assert.equal(req.socket.remoteAddress,'127.0.0.1')
    if(req.url==='/identity')return json({userId:1,groupId:1,keyId:1,models:['member-text'],
      mediaModels:mediaModels.map(m=>m.id),imageEditModels:mediaModels.filter(m=>m.type==='image').map(m=>m.id),imageEditLimits:{'gpt-image-2.5':4,'gpt-image-2.6':4}})
    if(/^\/(wallet|quotes|tasks)(?:\/|$)/.test(req.url)){
      req.url='/chat/api/bridge'+req.url
      return await handler.internal(req,res,session)
    }
    assert.equal(req.headers.authorization,'Bearer '+session.token)
    if(req.url==='/api/v1/user/profile')return json({data:{id:1,balance:20,status:'active'}})
    if(req.url==='/api/v1/groups/available')return json({data:[{id:1,name:'local',subscription_type:'standard',status:'active'}]})
    if(req.url.startsWith('/api/v1/keys'))return json({data:[{id:1,user_id:1,group_id:1,key:session.token,status:'active'}]})
    if(req.url==='/v1/models')return json({data:gate==='revoked'?[]:mediaModels})
    if(req.url.startsWith('/v1/pricing?')&&gate==='unpriced')return json({})
    if(await fixtureInput(req,res))return
    if(/^\/v1\/(videos$|images\/(edits|generations)$)/.test(req.url)&&req.method==='POST'){
      const id=req.headers['x-request-id']
      journal??=new DatabaseSync(join(home,"bridge/receipts.sqlite"),{readOnly:true})
      const task=JSON.parse(journal.prepare("SELECT data FROM operations WHERE json_extract(data,'$.requestId')=?").get(id).data)
      assert.equal(task.source,'template')
      const code=byId.get(task.context.tool)
      assert.ok(code)
      assert.equal(received.has(id),false)
      received.set(id,{code,endpoint:req.url,model:task.model})
    }
    const content=req.url.match(/^\/v1\/videos\/([\da-f-]+)\/content$/)
    const picture=/^\/v1\/images\/(edits|generations)$/.test(req.url)
    if(content||picture){
      const id=content?content[1]:req.headers['x-request-id']
      const source=received.get(id)
      assert.ok(source)
      // Keep the fixture's validation, idempotency, pricing and settlement intact.
      const end=res.end.bind(res)
      res.end=(data,...args)=>{
        if(res.statusCode!==200)return end(data,...args)
        const bytes=readFileSync(join(out,'mock',source.code,content?'provider.mp4':'sample.png'))
        source.fileDigest=createHash('sha256').update(bytes).digest('hex')
        if(content)return end(bytes,...args)
        return end(JSON.stringify({data:[{b64_json:bytes.toString('base64')}]}),...args)
      }
    }
    if(!await media(req,res))res.writeHead(404).end()
  }catch(e){console.error(e.message);if(!res.headersSent)res.writeHead(500);res.end()}
})
server.listen(0,'127.0.0.1')
await once(server,'listening')
const base='http://127.0.0.1:'+server.address().port
try{
  handler=createBridge({dir:home,accountBase:base,relayBase:base,billingReceipt})
  const child=spawn(join(root,'.local/bin/bun'),['--no-install','--no-env-file',join(import.meta.dirname,'model-worker.mjs'),...process.argv.slice(2)],
    {stdio:'inherit',timeout:300000,env:{PATH:join(root,'.local/bin')+':'+process.env.PATH,HOME:home,
      CB_TEST_FIXTURES:'local-only',TOONFLOW_DATA_DIR:home,TOONFLOW_SHARED_INSTANCE_ID:randomUUID(),CB_BRIDGE_ORIGIN:base}})
  const [code]=await once(child,'exit')
  assert.equal(code,0)
  const tasks=journal.prepare('SELECT data FROM operations ORDER BY rowid').all().map(r=>JSON.parse(r.data))
  assert.equal(tasks.length,received.size)
  if(verify){
    const stored=journal.prepare('SELECT data FROM approvals').all().map(row=>JSON.parse(row.data))
    // Preview rows have a quote in the private bridge but no Studio approval.
    // Challenge this layer independently of the native preview-only gate.
    const guards=[['revoked',403,'MEDIA_MODEL_UNAVAILABLE'],['unpriced',503,'QUOTE_UNAVAILABLE']]
    const submit=(quoteId,amount)=>fetch(base+'/tasks',{method:'POST',redirect:'error',
      headers:{'content-type':'application/json'},body:JSON.stringify({approved:true,quoteId,amount})})
    assert.equal(stored.length,tasks.length*2)
    await handler.close()
    handler=createBridge({dir:home,accountBase:base,relayBase:base,billingReceipt})
    for(const task of tasks){
      const input=stored.filter(r=>r.order.context.tool===task.context.tool&&r.quoteId!==task.quoteId)
      assert.equal(input.length,1)
      const [preview]=input
      assert.equal(preview.order.context.turn[0],'c')
      assert.equal(preview.order.context.turn,task.context.turn)
      const failures={}
      for(const [mode,status,reason] of guards){
        gate=mode
        const response=await submit(preview.quoteId,preview.price.amount)
        assert.equal(response.status,status)
        assert.equal((await response.json()).code,reason)
        failures[mode]=reason
      }
      gate='active'
      const repeat=await submit(task.quoteId,task.amount)
      assert.equal(repeat.status,200)
      const replay=(await repeat.json()).task
      assert.equal(replay.id,task.id)
      assert.equal(replay.billing,'settled')
      const res=await fetch(base+'/tasks/'+replay.id+'/content',{redirect:'error'})
      assert.equal(res.status,200)
      const output=received.get(task.requestId)
      const digest=createHash('sha256').update(new Uint8Array(await res.arrayBuffer())).digest('hex')
      assert.equal(digest,output.fileDigest)
      Object.assign(output,{continuedTurn:true,bridgeReopened:true,unchangedReceipt:true,restoredDigest:digest,failures})
    }
    assert.equal(journal.prepare('SELECT count(*) AS n FROM operations').get().n,tasks.length)
    assert.equal(received.size,tasks.length)
    console.log('PASS reopened bridge, same approval and content, independently refused revoked and unpriced submission',tasks.length)
  }
  const ledger=tasks.map(t=>{
    const result=received.get(t.requestId)
    assert.equal(t.source,'template')
    assert.equal(t.context.tool,stages.find(r=>r.code===result.code).id)
    assert.ok(t.billing==='settled' && t.actual>0 && t.status==='succeeded' && t.groupId===1 && t.keyId===1)
    assert.ok(result.fileDigest)
    assert.equal(result.model,t.model)
    return {...result,tool:t.context.tool,source:t.source,quota:t.quota,unitCount:t.count,status:t.status,billing:t.billing,
      deliveredQuota:Math.round(t.actual*t.quotaPerUSD),localOnly:true}
  })
  assert.equal(new Set(ledger.map(r=>r.code)).size,ledger.length)
  for(const record of ledger){
    const dir=join(report,record.code)
    const result=JSON.parse(readFileSync(join(dir,'result.json')))
    assert.equal(result.digest,record.fileDigest)
    assert.equal(record.deliveredQuota,result.receipt.charged)
    writeFileSync(join(dir,'ledger.json'),JSON.stringify(record,null,1)+'\n')
  }
  if(!selected.length){
    assert.equal(ledger.length,verify?26:29)
    writeFileSync(join(report,'ledger.json'),JSON.stringify(ledger,null,1)+'\n')
  }
  console.log('PASS isolated task source, keys, provider output, receipt, idempotence, authorisation',ledger.length,'synthetic operations',uploaded.length,'reference uploads')
}finally{journal?.close();server.closeAllConnections();server.close();await handler?.close();rmSync(work,{recursive:true,force:true})}
