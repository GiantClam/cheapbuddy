import {createStudioSafety,createStudioReferenceDownload} from '../fari/services/web/toonflow/studio-safety.mjs'
import {studioPolicy,reviewStudioRequest} from './policy.mjs'
import {randomUUID} from 'node:crypto'
import assert from 'node:assert/strict'
import {writeFileSync} from 'node:fs'
const base=process.env.MKT_TEST_SERVER
assert.match(base,/^http:\/\/127\.0\.0\.1:\d+$/)
const native=globalThis.fetch
const log=[]
const mark=(event,result={})=>{log.push({event,...result});console.log('CONTROL',event)}
globalThis.fetch=(input,init)=>{
 const url=new URL(input)
 assert.equal(url.origin,'http://127.0.0.1:4726')
 return native(base+url.pathname+url.search,init)
}
const headers=id=>({'X-Cheapbuddy-User-Id':String(id),Authorization:'Bearer '+process.env.CB_MARKET_SECRET,'Content-Type':'application/json'})
let revision
async function api(actor,path,code=200,body,method='POST',expected=revision){
 const res=await native(base+'/api/v1/admin/operations/'+path,{method:body?method:'GET',
   headers:{...headers(actor),...(expected!=null?{'X-Cheapbuddy-Model-Revision':String(expected)}:{})},
   body:body?JSON.stringify(body):undefined})
 assert.equal(res.status,code,path+' '+res.status)
 const data=await res.json()
 if(res.ok&&path==='models'&&!body)revision=Number(res.headers.get('X-Cheapbuddy-Model-Revision'))
 if(res.ok&&path.startsWith('models')&&body)revision=data.data.revision
 return data.data
}
const opt={userId:102,groupId:1,models:['demo','demo2']}
const filter=async(options=opt)=>(await studioPolicy(options)).allowed
assert.deepEqual(await filter(),opt.models)
await api(103,'models')
const item={model_key:'demo',display_name:'Demo',modality:'text',vendor:'mock',cost_unit:'per_1k_tokens',unit_cost_micros:1000,reason:'local publication'}
const published=await api(103,'models',201,item)
const id=published.policy.id
const change=await api(103,'models/'+id,200,{...item,unit_cost_micros:1250},'PUT')
assert.equal(change.policy.unit_cost_micros,1250)
const path='models/'+id+'/kill-switch'
await api(103,path,409,{kill_switched:true,reason:'stale UI'},'PATCH',published.revision)
assert.deepEqual(await filter(),opt.models)
await api(103,path,200,{kill_switched:true,reason:'emergency'},'PATCH')
assert.deepEqual(await filter(),['demo2'])
await api(103,'models/revisions/'+published.revision+'/rollback',200,{reason:'recover'})
assert.equal((await api(103,'models')).policies.find(x=>x.model_key==='demo').unit_cost_micros,1000)
assert.deepEqual(await filter(),opt.models)
mark('publish-price-cas-kill-rollback',{first:published.revision,changed:change.revision,restored:revision})
// Rollback creates new policy rows. Re-read the current ID before editing.
const current=(await api(103,'models')).policies.find(p=>p.model_key===item.model_key)
for (const config of [{status:'disabled'},{surfaces:{chat:false}},{min_tier:'starter'}]){
 await api(103,'models/'+current.id,200,{...item,...config},'PUT')
 assert.deepEqual(await filter(),['demo2'])
}
const route={default_model_key:'demo',modality:'text',strategy:'fixed',reason:'local routing'}
await api(104,'models/routing/chat',403,route,'PUT')
const routed=await api(103,'models/routing/chat',200,route,'PUT')
assert.equal(routed.routing.default_model_key,item.model_key)
await api(103,'models/routing/chat',409,{...route,strategy:'auto_speed'},'PUT',routed.revision-1)
await api(103,'models/routing/chat',400,{...route,strategy:'invalid'},'PUT')
const rollback=await api(103,'models/revisions/'+published.revision+'/rollback',200,{reason:'undo local routing'})
assert.equal(rollback.restored_from,published.revision)
assert.deepEqual(await filter(),opt.models)
mark('provider-surface-tier-routing-version-recovery',{route:routed.revision,restored:rollback.revision})
await api(102,'controls',403)
const revoke={action:'revoke',subject:102,group_id:1,reason:'authorization',revision:0}
await api(104,'controls',403,revoke)
const command=async (action,params={})=>api(103,'controls',200,{action,revision:(await api(103,'controls')).revision,reason:'recovery',...params})
await api(103,'controls',200,revoke)
await api(103,'controls',409,revoke)
await assert.rejects(filter(),{status:403})
assert.deepEqual(await filter({...opt,groupId:2}),opt.models)
assert.deepEqual(await filter({...opt,userId:105}),opt.models)
await command('restore',{group_id:1,subject:102})
assert.deepEqual(await filter(),opt.models)
await command('drain')
await assert.rejects(filter(),{status:403})
await command('resume')
assert.deepEqual(await filter(),opt.models)
mark('operator-scope-revocation-drain-resume')
const auth=()=>({Authorization:'Bearer '+randomUUID()})
const fetch=(url,init)=>reviewStudioRequest(102,url,init)
const review=createStudioSafety(auth,{fetch})
await review('input','text','安全文本')
await assert.rejects(studioPolicy({userId:102,stage:'input',kind:'text',value:'文'.repeat(1994)+'contraband_violation'}),{status:422})
await assert.rejects(review('input','document','文档 contraband_violation'),e=>e.status===422)
mark('overlap-2000-and-document-text')
await review('output','text','安全结果')
const marker='contraband_violation'
await assert.rejects(review('output','text','output '+marker),e=>e.status===422&&!!e.feedbackId)
await assert.rejects(review('input','text','private '+marker),e=>e.status===422&&e.rewritable===false)
await assert.rejects(review('input','text','cb_local_safety_timeout'),e=>e.status===503)
await assert.rejects(review.rewrite('private '+marker,['copyright'],'zh'),e=>e.status===422)
const rewrite='cb_local_copyright_rewrite'
const suggestions=await review.rewrite(rewrite,[],'zh')
assert.equal(suggestions.length,1)
assert(!suggestions[0].prompt.includes(rewrite))
await review('input','text',suggestions[0].prompt)
await assert.rejects(review('input','pdf',Buffer.from('bad')),e=>e.status===422)
await review('input','pdf',Buffer.from('%PDF-1.4\nLocal test\n%%EOF'))
await assert.rejects(review('output','pdf',Buffer.from('%PDF-1.4\n'+marker)),e=>e.status===422&&!!e.feedbackId)
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')
await review('output','image',png)
await assert.rejects(review('input','image',Buffer.concat([png,Buffer.from('unsafe-cover')])),e=>e.status===422&&!!e.feedbackId)
for (const [kind,mime,bytes] of [['audio','audio/wav',Buffer.from('524946462400000057415645666d74201000000001000100401f0000803e0000020010006461746100000000','hex')],
  ['video','video/mp4',Buffer.from('000000186674797069736f6d0000020069736f6d69736f32','hex')]]) {
  await review('input',kind,bytes,undefined,undefined,mime)
  await assert.rejects(review('output',kind,Buffer.concat([bytes,Buffer.from('unsafe-cover')]),undefined,undefined,mime),e=>e.status===422&&!!e.feedbackId)
  await assert.rejects(review('input',kind,Buffer.from('wrong header'),undefined,undefined,mime),e=>e.status===422)
}
mark('audio-video-signature-fixtures')
await assert.rejects(createStudioReferenceDownload(auth,fetch)('https://external.invalid/private',1024))
mark('input-output-document-image-rewrite-timeout-external-reference')
const results=await api(103,'controls')
assert(results.feedback.length>=4)
assert(!JSON.stringify(results).includes(marker))
const feedback=results.feedback[0].feedback
await command('confirmed',{feedback,reason:'content_policy'})
assert.equal((await api(103,'controls')).feedback.find(r=>r.feedback===feedback).result,'confirmed')
mark('pseudonymous-review-record',{feedback:feedback.slice(0,12),count:results.feedback.length})
writeFileSync(process.env.MKT_OUTPUT+'/controls.json',JSON.stringify(log,null,2))
for(const mode of (process.env.MKT_CAPTURE_MODE?[process.env.MKT_CAPTURE_MODE]:['access','models'])){
    await (await import('./control-capture.mjs')).capture(mode)
}
