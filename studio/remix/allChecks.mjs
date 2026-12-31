// Isolated local integration audit. No external provider, credentials or customer uploads.
import {strict as assert} from 'node:assert'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {testPattern} from '../bridge/fixtures.mjs'
import {startFixture} from './fixture.mjs'
import {planFor} from './recipe.mjs'

const source=readFileSync('.local/remix/catalog.json')
const rows=JSON.parse(source)
const input=Buffer.from(testPattern(),'base64')
const hash=bytes=>createHash('sha256').update(bytes).digest('hex')
const models=['gpt-image-2.5','gpt-image-2.6']
const films=new Map()
const expectedBlocks={
  ASSETS_MISSING:[163,164,165,182,204,205,206,230,232],
  SOUNDTRACK_REQUIRED:[233,234,235],SOURCE_VIDEO_REQUIRED:[231],LEGACY_WORKFLOW:[56,57,58,62]
}

async function login(host,owner){
  const cookies=new Map()
  const headers={origin:host,authorization:'Bearer fixture-'+owner,'x-cb-owner':String(owner)}
  async function call(path,method='GET',data,status=200){
    const mime=Buffer.isBuffer(data)?'image/png':'application/json'
    const api=path.startsWith('/')?path:'/chat/remix/api/'+path
    const r=await fetch(host+api,{method,redirect:'error',signal:AbortSignal.timeout(30000),
      headers:{...headers,'content-type':mime,cookie:[...cookies.values()].join('; ')},
      body:Buffer.isBuffer(data)?data:JSON.stringify(data)})
    for(const cookie of r.headers.getSetCookie())cookies.set(cookie.split('=')[0],cookie.split(';')[0])
    const json=r.headers.get('content-type')?.includes('json')?await r.json():null
    assert.equal(r.status,status,method+' '+api.split('/').filter(Boolean).at(-1)+' '+(json?.code??r.status))
    if(status!==200)return json?.code
    if(json)return json.data
    return Buffer.from(await r.arrayBuffer())
  }
  await call('/chat/api/session','POST',{})
  await call('/chat/api/group','POST',{groupId:1,keyId:owner})
  await call('/v1/media','POST',input,403)
  await call('consent','PUT',{accepted:true,version:'local-photo-v1'})
  return {owner,call}
}

function verifyFilm(output,seconds){
  assert.equal(output.toString('ascii',4,8),'ftyp')
  const key=hash(output)
  if(!films.has(key)){
    const {streams}=JSON.parse(execFileSync('.local/bin/ffprobe',['-v','error','-protocol_whitelist','pipe',
      '-f','mov','-i','pipe:0','-show_streams','-count_frames','-of','json'],{input:output}))
    assert.equal(streams.length,1)
    const [s]=streams
    assert.equal(s.codec_type,'video')
    assert.equal(s.width,768)
    assert.equal(s.height,1366)
    const [n,d]=s.avg_frame_rate.split('/').map(Number)
    assert.equal(Number(s.nb_read_frames)*d/n,seconds)
    assert(Math.abs(Number(s.duration)-seconds)<0.05)
    films.set(key,{seconds,width:s.width,height:s.height,codec:s.codec_name,audioStreams:0,bytes:output.length})
  }
  assert.equal(films.get(key).seconds,seconds)
  return key
}

async function verify({owner,call},row,model){
  const {id}=row,plan=planFor(row),runPath='run/'+id
  const estimate=await call('estimate/'+id)
  const args={group:1,keyId:owner,model,step:0,version:[],estimate:0}
  const blocked=Object.entries(expectedBlocks).find(([,ids])=>ids.includes(id))?.[0]
  if(blocked){
    assert.equal(estimate.reason,blocked)
    assert.equal(estimate.options.length,0)
    assert.equal(await call(runPath+'/quote','POST',args,422),blocked)
    assert.equal(await call(runPath),null)
    return {id,model,blocked,http:422}
  }
  assert.equal(estimate.reason,null)
  assert.equal(estimate.fixture,true)
  assert.deepEqual(estimate.order,plan.steps.map(s=>s.kind))
  assert.equal(estimate.seconds,JSON.parse(row.default_params).replication.duration)
  const {total,affordable}=estimate.options.find(x=>x.model===model)
  assert(affordable)
  const {character_slots}=await call('templates/'+id+'/structure')
  for(const slot of character_slots)await call('draft/'+id+'/'+slot.slot_index,'PUT',input)
  const version=(await call('draft/'+id)).map(x=>x.url)
  assert.equal(version.length,character_slots.length)
  Object.assign(args,{version,estimate:total})
  if(owner===10){
    assert.equal(await call(runPath+'/quote','POST',args,422),'STUDIO_CONTENT_BLOCKED')
    return
  }
  let run
  const steps=[]
  for(const [step,kind] of estimate.order.entries()){
    const q=await call(runPath+'/quote','POST',{...args,step})
    const {quote}=q
    assert.equal(quote.kind,kind)
    assert.equal(quote.model,step===2?'MiniMax-H3':model)
    assert.equal(quote.amount,(step===2?estimate.seconds:1)/1000)
    const confirm={id:q.id,approved:true,quoteId:quote.quoteId,amount:quote.amount,acceptMedia:true}
    if(id===177){
      const bypass={approved:true,quoteId:quote.quoteId,amount:quote.amount}
      assert.equal(await call('/chat/api/bridge/tasks','POST',bypass,403),'REVIEWED_INPUT_REQUIRED')
    }
    run=await call(runPath+'/confirm','POST',confirm)
    for(let i=0;i<3&&run.status==='submitted';i++)run=await call(runPath)
    assert.equal(run.status,step===2?'completed':'ready')
    assert.equal(run.receipts.length,step+1)
    const receipt=run.receipts.at(-1)
    assert.equal(receipt.billing,'settled')
    assert.equal(receipt.actual,quote.amount)
    assert.equal(receipt.operationId,quote.operationId)
    if(id===177){
      for(const suffix of ['','/content']){
        assert.equal(await call('/chat/api/bridge/tasks/'+quote.operationId+suffix,'GET',undefined,403),'REVIEWED_INPUT_REQUIRED')
      }
    }
    const replay=await call(runPath+'/confirm','POST',confirm)
    assert.deepEqual(replay.receipts,run.receipts)
    assert.equal(replay.work,run.work)
    steps.push({kind,quoted:quote.amount,settled:receipt.actual,replayUnchanged:true})
  }
  assert(Math.abs(steps.reduce((a,v)=>a+v.settled,0)-total)<1e-10)
  const frames={}
  for(const frame of run.frames){
    const b=await call(frame.url)
    assert.equal(b.toString('ascii',1,4),'PNG')
    assert.equal(b.readUInt32BE(16),720)
    assert.equal(b.readUInt32BE(20),1280)
    frames[frame.kind]=hash(b)
  }
  assert(frames.first&&frames.last&&frames.first!==frames.last)
  assert.equal((await call('tasks/'+run.work)).remix.seconds,estimate.seconds)
  const film=verifyFilm(await call('tasks/'+run.work+'/output.mp4'),estimate.seconds)
  return {id,model,slots:version.length,seconds:estimate.seconds,total,steps,frames,film}
}

function auditDB(dir,filename,query){
  const db=new DatabaseSync(join(dir,filename),{readOnly:true})
  try{return {...db.prepare(query).get()}}finally{db.close()}
}
async function audit({host,dir}){
  assert.match(host,/^http:\/\/127\.0\.0\.1:\d+$/)
  assert(!host.endsWith(':4790')&&!host.endsWith(':4780'))
  assert.equal(new Set(rows.map(row=>row.id)).size,161)
  const sessions=await Promise.all([1,2,3].map(n=>login(host,n)))
  await verify(await login(host,10),rows.find(row=>row.id===177),models[0])
  const checks=[]
  for(const model of models){
    for(let i=0;i<rows.length;i+=sessions.length){
      const batch=await Promise.allSettled(rows.slice(i,i+sessions.length).map((row,k)=>verify(sessions[k],row,model)))
      for(const [k,r] of batch.entries()){
        if(r.status==='rejected')throw new Error('Template '+rows[i+k].id+' '+model,{cause:r.reason})
        checks.push(r.value)
      }
    }
    console.log(model,'checked',rows.length)
  }
  const success=checks.filter(x=>!x.blocked)
  assert.equal(success.length,288)
  const seconds=success.reduce((s,r)=>s+r.seconds,0)
  const expected={count:3*success.length,settled:3*success.length,units:seconds+2*success.length}
  const provider=auditDB(dir,'fixture-receipts.sqlite',`SELECT count(*) count,
    sum(json_extract(payload,'$.status')='settled') settled,sum(json_extract(payload,'$.finalQuota')) units FROM mock_receipts`)
  const journal=auditDB(dir,'bridge/receipts.sqlite',`SELECT count(*) count,
    sum(json_extract(data,'$.billing')='settled') settled,sum(round(json_extract(data,'$.actual')*1000)) units FROM operations`)
  assert.deepEqual(provider,expected)
  assert.deepEqual(journal,expected)
  return {mode:'isolated-loopback-simulation',catalogSha256:hash(source),templates:rows.length,images:models,video:'MiniMax-H3',
    succeeded:success.length,blocked:checks.length-success.length,seconds,repeatConfirmations:expected.count,
    provider,journal,films:Object.fromEntries(films),checks}
}

const app=await startFixture()
try{
  const result=await audit(app)
  const dir='test-results/remix/transactions'
  mkdirSync(dir,{recursive:true})
  writeFileSync(join(dir,'checks.json'),JSON.stringify(result,null,2)+'\n')
  console.log('Simulated only',result.succeeded,'succeeded,',result.blocked,'blocked,',result.provider)
}finally{await app.close()}
