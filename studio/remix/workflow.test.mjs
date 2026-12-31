import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createHash,randomUUID} from 'node:crypto'
import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {BridgeError} from '../bridge/account.mjs'
import {fixturePrice,testPattern} from '../bridge/fixtures.mjs'
import {inspectMedia} from '../bridge/reference-validation.mjs'
import {openRemixStore,uploadSlots} from './store.mjs'
import {assess,images,video} from './estimate.mjs'
import {planFor} from './recipe.mjs'

const folder=join(import.meta.dirname,'../../.local/remix')
const first=Buffer.from(testPattern(),'base64'),last=Buffer.from(testPattern(true),'base64')
const hash=bytes=>createHash('sha256').update(bytes).digest('hex')
const missing=code=>new BridgeError(404,code)
const approval=s=>({id:s.id,quoteId:s.quote.quoteId,amount:s.quote.amount,approved:true,acceptMedia:true})
const consent={accepted:true,version:'local-photo-v1'}
const reject=(promise,code)=>assert.rejects(promise,{code})
let clip
function movie() {
  // A local color frame and empty AAC track exercise the actual MP4 remuxer.
  return clip??=execFileSync(join(import.meta.dirname,'../../.local/bin/ffmpeg'),[
    '-v','error','-f','lavfi','-i','color=black:size=768x1366:rate=12','-f','lavfi','-i','anullsrc=r=48000:cl=mono',
    '-t','5','-threads','1','-c:v','libx264','-preset','ultrafast','-c:a','aac','-movflags',
    'frag_keyframe+empty_moov+default_base_moof','-f','mp4','pipe:1',
  ],{timeout:15000})
}

// Exercise the real SQLite workflow, scene checks, estimate and media transforms.
// Only account, relay pricing and the provider journal are isolated in memory.
async function setup(t,id=69,{disk=false,ready=true}={}) {
  const dir=disk?mkdtempSync(join(folder,'run-test-')):':memory:'
  const h={db:openRemixStore(dir,folder),quotes:[],dispatch:[],journal:new Map(),reviewed:[]}
  t.after(()=>{h.db.close();if(disk)rmSync(dir,{recursive:true,force:true})})
  h.restart=()=>{h.db.close();h.db=openRemixStore(dir,folder)}
  h.row=()=>h.db.get(id)
  h.upload=()=>Promise.all(uploadSlots(h.row()).map(slot=>h.db.upload(1,id,slot,first,'image/png')))
  if(ready){h.db.accept(1,consent);await h.upload()}
  const auth={groupId:3,keyId:7,productionModels:new Set([...images,video]),remaining:1,
    imageEditLimits:Object.fromEntries(images.map(m=>[m,4])),price:async p=>fixturePrice(p)}
  const scope={auth,balance:1,
    review:async(bytes,mime,stage)=>{
      h.reviewed.push({stage,mime,hash:hash(bytes)})
      return h.block!==stage
    },
    async run(run,path,body,stream) {
      if(path==='quotes'){
        const quote={...body,quoteId:randomUUID(),amount:h.amount??(body.seconds??1)/1000,
          expiresAt:new Date(Date.now()+(h.ttl??60000)).toISOString()}
        h.quotes.push(quote)
        return {quote}
      }
      if(path==='tasks'){
        const q=h.quotes.find(v=>v.quoteId===body.quoteId)
        assert.ok(q)
        assert.equal(run,q.context.session)
        assert.equal(body.approved,true)
        assert.equal(body.amount,q.amount)
        const files=body.files.map(f=>Buffer.from(f.data,'base64'))
        assert.deepEqual(files.map(hash),q.assets.map(a=>a.version))
        assert.deepEqual(files.map(b=>b.length),q.studioInputs.map(i=>i.size))
        if(h.rejectBeforeClaim)throw missing('QUOTE_EXPIRED')
        const task={model:q.model,groupId:q.groupId,keyId:q.keyId,status:'succeeded',billing:h.billing??'settled',actual:q.amount}
        h.journal.set(q.operationId,task)
        h.dispatch.push({q,task,files})
        if(h.lostResponse)throw missing('UPSTREAM_UNAVAILABLE')
        return {task}
      }
      const [,op,resource]=path.split('/')
      if(h.offline)throw missing('UPSTREAM_UNAVAILABLE')
      const task=h.journal.get(op)
      if(!task)throw missing('TASK_UNKNOWN')
      if(!resource)return {task}
      assert.equal(resource,'content')
      const q=h.quotes.find(v=>v.operationId===op)
      const output=h.output??(q.model===video?movie():q.context.shot==='first'?first:last)
      stream.writeHead(200,{'Content-Type':q.model===video?'video/mp4':'image/png'})
      stream.end(output)
    }}
  const ctx={owner:1,fixture:true,session:{groupId:3,keyId:7},scope:async()=>scope,ensure:async()=>{}}
  h.ctx=ctx;h.scope=scope;h.auth=auth
  h.call=(method,body,context=ctx)=>h.db.runs.action(context,h.row(),method,body)
  h.body=(step=0)=>({step,estimate:(2+planFor(h.row()).seconds)/1000,model:images[0],group:3,keyId:7,
    version:h.db.draft(1,id).map(p=>p.url)})
  h.quote=(step=0,patch={})=>h.call('quote',{...h.body(step),...patch})
  h.confirm=(q,patch={})=>h.call('confirm',{...approval(q),...patch})
  return h
}

test('All 161 templates check actual files, edit limits and per-image/per-second estimates before approval',async t=>{
  const h=await setup(t)
  let permitted=0,disabled=0,scopes=0
  for(const row of h.db.rows) {
    const plan=planFor(row)
    const report=await assess(row,folder,async()=>{scopes++;return h.scope})
    if(!plan.candidate) {
      disabled++
      assert.equal(report.reason,plan.reason)
      assert.deepEqual(report.options,[])
      await reject(h.db.runs.action(h.ctx,row,'quote',h.body()),plan.reason)
      continue
    }
    permitted++
    assert.equal(report.reason,null)
    assert.deepEqual(report.options.map(o=>o.model),images)
    assert.deepEqual(report.order,plan.steps.map(s=>s.kind))
    assert.equal(report.seconds,plan.seconds)
    for(const o of report.options)assert.deepEqual([o.frame,o.film,o.total,o.remaining,o.video,o.affordable],
      [0.001,plan.seconds/1000,(plan.seconds+2)/1000,(plan.seconds+2)/1000,video,true])
  }
  assert.deepEqual([permitted,disabled,scopes],[144,17,144])
  assert.equal(h.dispatch.length,0)
  assert.equal(h.quotes.length,0)
})

test('Missing originals, model access, quote basis, group funds or remaining key quota prevent ordering',async t=>{
  const h=await setup(t,225)
  const check=(completed=0)=>assess(h.row(),folder,h.ctx.scope,completed)
  assert.equal((await assess(h.row(),join(folder,'absent'),h.ctx.scope)).reason,'ASSETS_MISSING')
  assert.equal((await assess(h.row(),folder,async()=>{throw missing('NO_KEY')})).reason,'GROUP_UNAVAILABLE')
  h.auth.imageEditLimits[images[0]]=3
  assert.deepEqual((await check()).options.map(o=>o.model),[images[1]])
  await reject(h.quote(),'IMAGE_EDIT_UNAVAILABLE')
  h.auth.imageEditLimits[images[1]]=2
  assert.equal((await check()).reason,'IMAGE_EDIT_UNAVAILABLE')
  h.auth.imageEditLimits[images[0]]=4
  h.auth.productionModels.delete(video)
  await reject(h.quote(),'VIDEO_UNAVAILABLE')
  h.auth.productionModels.add(video)
  h.auth.price=async()=>null
  await reject(h.quote(),'QUOTE_UNAVAILABLE')
  h.auth.price=async p=>{
    const v=fixturePrice(p)
    if(p.has('n'))v.cheapbuddy.reservation.basis='requested_seconds'
    return v
  }
  await reject(h.quote(),'QUOTE_UNAVAILABLE')
  h.auth.price=async p=>fixturePrice(p)
  h.scope.balance=0.014
  await reject(h.quote(),'INSUFFICIENT_BALANCE')
  assert.equal((await check(2)).options[0].remaining,0.014)
  assert.equal((await check(2)).reason,null)
  h.scope.balance=1
  h.auth.remaining=0.015
  await reject(h.quote(),'INSUFFICIENT_BALANCE')
  assert.equal(h.dispatch.length,0)
})

test('Consent, login continuity, current photos, review and explicit media approval are independently required',async t=>{
  const h=await setup(t,69,{ready:false})
  await reject(h.quote(),'CONSENT_REQUIRED')
  h.db.accept(1,consent)
  await reject(h.quote(),'MISSING_PHOTOS')
  await h.upload()
  const before=h.body()
  await h.upload()
  await reject(h.call('quote',before),'ASSET_CHANGED')
  await reject(h.quote(0,{group:99}),'GROUP_CHANGED')
  await reject(h.quote(0,{keyId:99}),'GROUP_CHANGED')
  await reject(h.quote(0,{step:1}),'RUN_CHANGED')
  await reject(h.quote(0,{estimate:0}),'QUOTE_CHANGED')
  h.block='input'
  await reject(h.quote(),'STUDIO_CONTENT_BLOCKED')
  h.block=null
  const q=await h.quote()
  assert.equal(h.db.history(1,10,0).total,0)
  await reject(h.confirm(q,{approved:false}),'APPROVAL_REQUIRED')
  await reject(h.confirm(q,{acceptMedia:false}),'APPROVAL_REQUIRED')
  await reject(h.confirm(q,{amount:0}),'QUOTE_CHANGED')
  await reject(h.call('confirm',approval(q),{...h.ctx,owner:2}),'RUN_MISSING')
  await reject(h.call('confirm',approval(q),{...h.ctx,session:{groupId:8,keyId:7}}),'GROUP_CHANGED')
  await reject(h.call('confirm',approval(q),{...h.ctx,ensure:async()=>{throw missing('LOGIN_REQUIRED')}}),'LOGIN_REQUIRED')
  h.block='input'
  await reject(h.confirm(q),'STUDIO_CONTENT_BLOCKED')
  h.block=null
  // A replacement invalidates the unclaimed quote, including during the
  // final account verification after a successful input review.
  await reject(h.call('confirm',approval(q),{...h.ctx,ensure:h.upload}),'ASSET_CHANGED')
  assert.equal(h.db.runs.active(1,69),null)
  await reject(h.confirm(q),'RUN_MISSING')
  const changed=await h.quote()
  await h.upload()
  await reject(h.confirm(changed),'RUN_MISSING')
  assert.equal(h.dispatch.length,0)
})

test('Expired, paused, repriced or superseded approvals cannot issue a request',async t=>{
  const h=await setup(t)
  h.ttl=-1000
  const expired=await h.quote()
  await reject(h.confirm(expired),'QUOTE_EXPIRED')
  h.ttl=60000
  h.amount=0.005
  await reject(h.quote(),'QUOTE_CHANGED')
  h.amount=null
  const q=await h.quote()
  await reject(h.confirm(expired),'QUOTE_CHANGED')
  h.auth.price=async p=>{
    const v=fixturePrice(p),r=v.cheapbuddy.reservation
    if(p.has('seconds')){r.estimated_quota*=2;r.estimated_amount_usd*=2}
    return v
  }
  await reject(h.confirm(q),'QUOTE_CHANGED')
  h.auth.price=async p=>fixturePrice(p)
  h.auth.remaining=0
  await reject(h.confirm(q),'INSUFFICIENT_BALANCE')
  h.auth.remaining=1
  h.auth.productionModels.delete(video)
  await reject(h.confirm(q),'VIDEO_UNAVAILABLE')
  assert.equal(await h.call('pause',approval(q)),null)
  await reject(h.confirm(q),'RUN_MISSING')
  assert.equal(h.dispatch.length,0)
})

test('Three separate confirmations survive restart, pause and repeated clicks, including reversed endpoint generation',async t=>{
  const h=await setup(t,69,{disk:true})
  const q=await h.quote()
  assert.equal(q.quote.kind,'last')
  assert.equal(h.dispatch.length,0)
  const double=await Promise.allSettled([h.confirm(q),h.confirm(q)])
  assert.ok(double.some(r=>r.status==='fulfilled'))
  for(const r of double)if(r.status==='rejected')assert.equal(r.reason.code,'RUN_CHANGED')
  const one=await h.call('read')
  assert.equal(one.status,'ready')
  assert.equal(one.step,1)
  assert.equal(h.dispatch.length,1)
  assert.equal((await h.confirm(q)).step,1)
  assert.equal(h.dispatch.length,1)
  assert.equal(h.db.history(1,10,0).total,1)
  assert.equal(h.db.history(2,10,0).total,0)
  assert.throws(()=>h.db.share(1,one.work),{code:'NOT_FINISHED'})
  assert.throws(()=>h.db.runs.frame(2,one.id,'last'),{code:'FRAME_MISSING'})
  assert.throws(()=>h.db.clear(1,69),{code:'RUN_ACTIVE'})
  await reject(h.upload(),'RUN_ACTIVE')
  const end=Buffer.from(h.db.runs.frame(1,one.id,'last'))
  const dimensions=await inspectMedia(end,'image/png')
  assert.deepEqual([dimensions.width,dimensions.height],[720,1280])
  h.restart()
  assert.equal((await h.call('read')).id,one.id)
  assert.equal(await h.call('read',null,{...h.ctx,owner:2}),null)
  await reject(h.call('read',null,{...h.ctx,session:{groupId:3,keyId:9}}),'GROUP_CHANGED')
  await reject(h.quote(1,{model:images[1]}),'MODEL_CHANGED')
  const pause=await h.quote(1)
  assert.equal((await h.call('pause',approval(pause))).status,'ready')
  await h.confirm(pause)
  assert.equal(h.dispatch.length,1)
  const q2=await h.quote(1)
  assert.equal(q2.quote.kind,'first')
  assert.equal(q2.quote.choice.remaining,0.006)
  await reject(h.confirm(pause),'QUOTE_CHANGED')
  const two=await h.confirm(q2)
  assert.deepEqual([two.status,two.step,h.dispatch.length],['ready',2,2])
  assert.deepEqual(h.dispatch[1].files,[end,first])
  const start=Buffer.from(h.db.runs.frame(1,one.id,'first'))
  assert.notDeepEqual(start,end)
  const q3=await h.quote(2)
  assert.equal(q3.quote.kind,'video')
  assert.equal(q3.quote.choice.remaining,0.005)
  assert.equal(h.dispatch.length,2)
  const completed=await h.confirm(q3)
  assert.deepEqual([completed.status,completed.step],['completed',3])
  assert.deepEqual(completed.receipts.map(r=>[r.kind,r.billing,r.actual]),[
    ['last','settled',0.001],['first','settled',0.001],['video','settled',0.005]])
  assert.deepEqual(h.dispatch[2].files,[start,end])
  assert.deepEqual(h.dispatch[2].q.assets.map(a=>a.role),['first_frame','last_frame'])
  assert.deepEqual(h.dispatch.map(d=>d.q.model),[images[0],images[0],video])
  assert.deepEqual([h.dispatch[2].q.seconds,h.dispatch[2].q.ratio],[5,'9:16'])
  assert.equal(new Set(h.dispatch.map(d=>d.q.operationId)).size,3)
  assert.equal((await h.confirm(q3)).status,'completed')
  assert.equal(h.dispatch.length,3)
  assert.equal(h.db.task(1,one.work).status,'completed')
  assert.equal(h.db.history(1,10,0).total,1)
  const output=Buffer.from(h.db.output(1,one.work))
  assert.ok(movie().includes('soun'))
  assert.ok(output.includes('vide')&&!output.includes('soun'))
  assert.throws(()=>h.db.output(2,one.work),{code:'WORK_MISSING'})
  const {token}=h.db.share(1,one.work)
  assert.deepEqual(Buffer.from(h.db.publicWork(token,true)),output)
  h.db.remove(1,one.work)
  assert.throws(()=>h.db.publicWork(token),{code:'SHARE_EXPIRED'})
  assert.throws(()=>h.db.runs.frame(1,one.id,'first'),{code:'FRAME_MISSING'})
})

test('Independent opening and adult ending each send exactly one disjoint reference',async t=>{
  const h=await setup(t,60)
  h.auth.imageEditLimits[images[1]]=1
  const choice={model:images[1]}
  const q=await h.quote(0,choice)
  await h.confirm(q)
  assert.equal(h.dispatch[0].files.length,1)
  assert.notEqual(hash(h.dispatch[0].files[0]),hash(first))
  const q2=await h.quote(1,choice)
  await h.confirm(q2)
  assert.deepEqual(h.dispatch[1].files,[first])
  assert.deepEqual(h.dispatch.map(d=>d.q.model),[images[1],images[1]])
})

test('Unknown response and pending reconciliation recover the existing operation without issuing a new one',async t=>{
  const h=await setup(t,69,{disk:true})
  const q=await h.quote()
  h.billing='pending_reconciliation'
  h.lostResponse=true
  h.offline=true
  const unknown=await h.confirm(q)
  assert.equal(unknown.status,'unknown')
  assert.throws(()=>h.db.remove(1,unknown.work),{code:'RUN_ACTIVE'})
  h.restart()
  h.offline=false
  assert.equal((await h.call('read')).status,'unknown')
  await reject(h.quote(),'RUN_ACTIVE')
  assert.equal((await h.confirm(q)).status,'unknown')
  assert.equal(h.dispatch.length,1)
  h.dispatch[0].task.billing='settled'
  const recovered=await h.call('read')
  assert.deepEqual([recovered.status,recovered.step,recovered.receipts.length],['ready',1,1])
  assert.equal(recovered.receipts[0].operationId,q.quote.operationId)
  assert.equal(h.dispatch.length,1)
})

test('Rejection before claim needs a new quote, release after claim ends the work',async t=>{
  const h=await setup(t)
  const q=await h.quote()
  h.rejectBeforeClaim=true
  await reject(h.confirm(q),'QUOTE_EXPIRED')
  assert.equal(h.dispatch.length,0)
  assert.equal((await h.call('read')).status,'ready')
  h.rejectBeforeClaim=false
  await h.confirm(q)
  assert.equal(h.dispatch.length,0)
  const replacement=await h.quote()
  assert.notEqual(replacement.quote.quoteId,q.quote.quoteId)
  h.billing='released'
  const failed=await h.confirm(replacement)
  assert.equal(failed.status,'failed')
  assert.equal(failed.receipts[0].billing,'released')
  assert.equal(h.db.task(1,failed.work).status,'failed')
  assert.equal(await h.call('read'),null)
  await h.confirm(replacement)
  assert.equal(h.dispatch.length,1)
})

for(const [expected,step] of [['STUDIO_CONTENT_BLOCKED',0],['INVALID_FRAME',1],['DUPLICATE_FRAME',1],['INVALID_FILM',2]]) {
  test('A settled result rejected with '+expected+' ends the run and preserves receipts',async t=>{
    const h=await setup(t,expected==='INVALID_FILM'?225:69)
    for(let i=0;i<step;i++)assert.equal((await h.confirm(await h.quote(i))).status,'ready')
    const q=await h.quote(step)
    if(expected==='STUDIO_CONTENT_BLOCKED')h.block='output'
    if(expected==='INVALID_FRAME')h.output=Buffer.from(h.db.runs.frame(1,q.id,'last')) // 720×1280 instead of 1024×1024
    if(expected==='DUPLICATE_FRAME')h.output=last
    if(expected==='INVALID_FILM')h.output=movie() // 5 seconds instead of 14
    const failed=await h.confirm(q)
    assert.equal(failed.status,'failed')
    assert.equal(failed.errorCode,expected)
    assert.equal(failed.receipts.length,step+1)
    const current=h.db.task(1,failed.work)
    assert.equal(current.status,'failed')
    assert.deepEqual(current.remix.receipts.map(r=>r.actual),failed.receipts.map(r=>r.actual))
    const receipt=current.remix.receipts.at(-1)
    assert.deepEqual([receipt.errorCode,receipt.billing,receipt.actual],[expected,'settled',q.quote.amount])
    assert.equal(await h.call('read'),null)
    assert.throws(()=>h.db.output(1,failed.work),{code:'WORK_MISSING'})
    assert.throws(()=>h.db.share(1,failed.work),{code:'NOT_FINISHED'})
    await h.confirm(q)
    assert.equal(h.dispatch.length,step+1)
    h.db.remove(1,failed.work)
    h.db.clear(1,h.row().id)
    assert.deepEqual(h.db.draft(1,h.row().id),[])
  })
}

test('An unclaimed operation only becomes ready after expiry and two consecutive journal misses',async t=>{
  const h=await setup(t)
  const q=await h.quote()
  h.rejectBeforeClaim=true
  h.offline=true
  assert.equal((await h.confirm(q)).status,'unknown')
  h.offline=false
  const original=h.scope.run
  let reads=0
  h.scope.run=async(...args)=>{
    if(args[1]==='tasks/'+q.quote.operationId)reads++
    return original(...args)
  }
  assert.equal((await h.call('read')).status,'unknown')
  assert.equal(reads,1)
  const clock=t.mock.method(Date,'now',()=>Date.parse(q.quote.expiresAt)+1)
  reads=0
  const pending=await h.call('read')
  assert.equal(reads,2)
  assert.equal(pending.status,'ready')
  assert.equal(pending.step,0)
  assert.equal(h.db.task(1,pending.work).status,'pending')
  assert.equal(h.dispatch.length,0)
  await h.confirm(q)
  assert.equal(h.dispatch.length,0)
  clock.mock.restore()
  const replacement=await h.quote()
  assert.notEqual(replacement.quote.operationId,q.quote.operationId)
  assert.equal(h.dispatch.length,0)
})

test('Malformed image headers and undecodable MP4 outputs are terminal media failures',async t=>{
  for(const [step,code] of [[0,'INVALID_FRAME'],[2,'INVALID_FILM']]) {
    const h=await setup(t)
    for(let i=0;i<step;i++)await h.confirm(await h.quote(i))
    const q=await h.quote(step)
    h.output=Buffer.from('not valid media')
    const result=await h.confirm(q)
    assert.equal(result.status,'failed')
    assert.equal(result.errorCode,code)
    assert.equal(h.db.task(1,result.work).remix.receipts.at(-1).billing,'settled')
    assert.equal(await h.call('read'),null)
    await h.confirm(q)
    assert.equal(h.dispatch.length,step+1)
  }
})
