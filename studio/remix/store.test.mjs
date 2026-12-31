import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {openRemixStore,eligibility,uploadSlots} from './store.mjs'
import {remixRoutes} from './routes.mjs'
import {check} from '../bridge/account.mjs'

const folder='.local/remix'
const setup=t=>{
  const dir=mkdtempSync(folder+'/test-')
  const store=openRemixStore(dir,folder)
  t.after(()=>{store.close();rmSync(dir,{force:true,recursive:true})})
  return {store,dir}
}
const photo=()=>readFileSync(folder+'/media/trending-now-fifth-avenue-muse-cover.jpg')
test('slots from original recipes drive validation including non-contiguous ids',()=>{
  assert.deepEqual(uploadSlots({default_params:{replication:{enabled:true,version:2,inputs:[{slot_index:2},{slot_index:5}]}}}),[2,5])
  assert.deepEqual(uploadSlots({default_params:{replication:{enabled:true,version:3,independent_first_frame:false}}}),[])
  assert.deepEqual(uploadSlots({default_params:{workflow:{nodes:[{kind:'input'},{kind:'model'},{kind:'input'}]}}}),[1,2])
  assert.equal(eligibility({models:{video:'MiniMax-H3',image:'gpt-image-2.5'}}).reason,'WORKFLOW_UNAVAILABLE')
})
test('every catalog recipe denies dispatch even after supplying all required photos',async t=>{
  const {store}=setup(t)
  const data=photo()
  store.accept(1,{accepted:true,version:store.consent(1).version})
  for(const row of store.rows){
    assert.throws(()=>store.authorizeOrder(1,row.id),{code:'MISSING_PHOTOS'})
    for(const slot of uploadSlots(row))await store.upload(1,row.id,slot,data,'image/jpeg')
    assert.throws(()=>store.authorizeOrder(1,row.id),e=>['RATE_UNAVAILABLE','WORKFLOW_UNAVAILABLE'].includes(e.code))
    store.clear(1,row.id)
  }
  assert.equal(store.history(1,10,0).total,0)
})
test('photo permissions, replace, restart, user isolation and deletion',async t=>{
  const {store,dir}=setup(t)
  const {id}=store.rows[0]
  await assert.rejects(store.upload(1,id,1,photo(),'image/jpeg'),{code:'CONSENT_REQUIRED'})
  assert.throws(()=>store.accept(1,{accepted:true,version:'other'}),{code:'CONSENT_VERSION'})
  store.accept(1,{accepted:true,version:store.consent(1).version})
  assert.equal(store.consent(2).accepted,false)
  await assert.rejects(store.upload(1,id,9,photo(),'image/jpeg'),{code:'INVALID_SLOT'})
  await assert.rejects(store.upload(1,id,1,Buffer.from('not an image'),'image/jpeg'),{code:'INVALID_MEDIA'})
  const old=(await store.upload(1,id,1,photo(),'image/jpeg')).url.split('/').pop()
  assert.throws(()=>store.photo(2,old),{code:'PHOTO_MISSING'})
  const next=(await store.upload(1,id,1,photo(),'image/jpeg')).url.split('/').pop()
  assert.throws(()=>store.photo(1,old),{code:'PHOTO_MISSING'})
  const restored=openRemixStore(dir,folder)
  assert.equal(restored.draft(1,id).length,1)
  assert.equal(restored.draft(2,id).length,0)
  assert.deepEqual(Buffer.from(restored.photo(1,next).bytes),photo())
  restored.clear(1,id)
  restored.close()
  assert.throws(()=>store.photo(1,next),{code:'PHOTO_MISSING'})
})
test('only active owner shares completed work, revoke, reissue, delete and report',t=>{
  const {store}=setup(t)
  const id=store.deliver(1,177,Buffer.of(1,2,3))
  const failed=store.deliver(1,177,null,'failed')
  assert.throws(()=>store.share(1,failed),{code:'NOT_FINISHED'})
  for(const f of ['output','task','share','remove','revoke'])assert.throws(()=>store[f](2,id),{code:'WORK_MISSING'})
  assert.equal(store.task(1,id).params,'{}')
  assert.equal(store.history(2,20,0).total,0)
  assert.equal(store.history(1,1,1).data[0].id,id)
  const {token}=store.share(1,id)
  assert.equal(store.ownsShare(1,token),true)
  assert.equal(store.ownsShare(2,token),false)
  assert.equal(store.share(1,id).token,token)
  assert.deepEqual(Object.keys(store.publicWork(token)).sort(),['localized_titles','poster_url','title','video_url'])
  assert.deepEqual(Array.from(store.publicWork(token,true)),[1,2,3])
  assert.throws(()=>store.report(token,{reason:'invalid'}),{code:'INVALID_REPORT'})
  for(let i=0;i<10;i++)store.report(token,{reason:'privacy',details:'local review'})
  assert.throws(()=>store.report(token,{reason:'privacy'}),{code:'RATE_LIMIT'})
  store.revoke(1,id)
  assert.equal(store.ownsShare(1,token),false)
  for(const media of [true,false])assert.throws(()=>store.publicWork(token,media),{code:'SHARE_EXPIRED'})
  const next=store.share(1,id).token
  assert.notEqual(token,next)
  store.remove(1,id)
  assert.throws(()=>store.publicWork(next,true),{code:'SHARE_EXPIRED'})
  assert.throws(()=>store.output(1,id),{code:'WORK_MISSING'})
})
test('member reports require a single accessible subject and deduplicate retries per account',t=>{
  const {store}=setup(t)
  const id=store.deliver(1,177,Buffer.of(1))
  const body={task_id:id,reason:'privacy',client_report_id:'member-retry-001'}
  const receipt=store.memberReport(1,body)
  assert.deepEqual(store.memberReport(1,body),receipt)
  assert.throws(()=>store.memberReport(2,body),{code:'WORK_MISSING'})
  assert.throws(()=>store.memberReport(1,{...body,template_id:177}),{code:'INVALID_REPORT'})
  const subject={template_id:177,reason:'other',client_report_id:body.client_report_id}
  assert.throws(()=>store.memberReport(1,subject),{code:'REPORT_CONFLICT'})
  assert.notEqual(store.memberReport(2,subject).id,receipt.id)
  assert.equal(store.task(1,id).params,'{}')
})
test('HTTP origin, changed account, public access, private ranges and direct bypass',async t=>{
  const {store,dir}=setup(t)
  const id=store.deliver(1,177,Buffer.of(1,2,3,4,5))
  let api
  const server=createServer(async(req,res)=>{
    const session=req.headers.cookie==='test=1'?{userId:1,auth:{},groupId:3}:undefined
    try{await api.handle(req,res,session)}catch(e){res.writeHead(e.status||500).end(e.code)}
  }).listen(0,'127.0.0.1')
  await once(server,'listening')
  const webOrigin='http://127.0.0.1:'+server.address().port,studioOrigin='http://127.0.0.1:4792'
  api=remixRoutes({config:{webOrigin,studioOrigin},dir,verify:async s=>check(s,401,'LOGIN_REQUIRED'),json:(res,status,value)=>res.writeHead(status).end(JSON.stringify(value))})
  t.after(()=>{server.close();api.close()})
  const request=(path,headers={},method='GET',body)=>fetch(webOrigin+'/chat/remix/api/'+path,{method,headers,body})
  const owner={cookie:'test=1',origin:webOrigin,'x-cb-owner':'1'}
  assert.equal((await request('tasks')).status,401)
  assert.equal((await request('tasks',{...owner,origin:studioOrigin})).status,403)
  assert.equal((await request('tasks/'+id+'/share',{...owner,origin:'https://example.invalid'},'POST')).status,403)
  assert.equal((await request('tasks/'+id+'/share',{...owner,'x-cb-owner':'2'},'POST')).status,409)
  assert.equal((await request('tasks/'+id+'/output.mp4')).status,401)
  const range=await request('tasks/'+id+'/output.mp4',{...owner,range:'bytes=1-2'})
  assert.equal(range.status,206)
  assert.deepEqual(Array.from(new Uint8Array(await range.arrayBuffer())),[2,3])
  assert.equal((await request('tasks/'+id+'/output.mp4',{...owner,range:'bytes=50-70'})).status,416)
  assert.equal((await request('pipeline/start',owner,'POST',JSON.stringify({template_id:177,model:'MiniMax-H3',amount:0}))).status,422)
  const {data}=await (await request('tasks/'+id+'/share',owner,'POST')).json()
  const path='share/'+data.token+'/output'
  assert.equal((await request(path)).status,200)
  assert.equal((await request('handoff/'+data.token)).status,401)
  assert.equal((await (await request('handoff/'+data.token,owner)).json()).data.author,true)
  assert.equal((await request('tasks/'+id+'/share',owner,'DELETE')).status,200)
  assert.equal((await request(path)).status,404)
})
