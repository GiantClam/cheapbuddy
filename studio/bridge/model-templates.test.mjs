import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {DatabaseSync} from 'node:sqlite'
import catalog from '../fari/services/web/toonflow/deploy/motion/templates.json' with {type:'json'}
import {checkTemplateStep,modelTemplates} from './model-templates.mjs'
import {quoteOrigin} from './runtime.mjs'
import {createProduction} from './production.mjs'

const steps=Object.entries(modelTemplates)
const visual={model:'MiniMax-H3',seconds:6,ratio:'16:9',resolution:'768P'}
const edit={model:'gpt-image-2.5',n:1,size:'1024x1024'}
const order=(tool,role,payload=visual)=>({source:'template',
  context:{tool,project:'project',session:'a'.repeat(64),turn:'turn'},
  payload,assets:role?[{role}]:[]})
const denied=(fn,code,status=422)=>assert.throws(fn,{status,code})
test('5.9 · all original model templates have a reviewed, stable binding to a Fari guide',()=>{
  const source=catalog.filter(t=>t.engine==='model')
  assert.equal(source.length,34)
  assert.deepEqual(steps.map(([id])=>id),source.map(t=>'motion.'+t.id))
  for(const [id,rule] of steps){
    const row=catalog[Number(rule.code.slice(1))-100]
    assert.deepEqual([row.engine,'motion.'+row.id,row.pack,row.guide],['model',id,rule.family,rule.guide])
    assert.notEqual(rule.reason,'TEMPLATE_NOT_REVIEWED')
    assert.ok([modelTemplates,rule,rule.ratios,rule.models].every(Object.isFrozen))
  }
  assert.deepEqual(steps.filter(([,r])=>r.step==='disabled').map(([,r])=>r.code),
    ['T545','T546','T547','T549','T575','T576','T577','T578'])
  denied(()=>checkTemplateStep(order('motion.unknown'),true),'TEMPLATE_UNKNOWN')
  const code=catalog.find(t=>t.engine==='code')
  assert.equal(checkTemplateStep(order('motion.'+code.id),true),undefined)
})
test('5.9 · all 34 bindings require an internal project, conversation digest and active turn',()=>{
  for(const [id,rule] of steps){
    const source=order(id)
    const reject=(body,internal=true)=>denied(()=>checkTemplateStep(body,internal),'TEMPLATE_CONTEXT_REQUIRED',403)
    reject(source,false)
    for(const kind of ['chat','automation','manual','canvas','market'])reject({...source,source:kind})
    for(const field of ['project','session','turn'])reject({...source,context:{...source.context,[field]:''}})
    reject({...source,context:{...source.context,session:'local.jsonl'}})
    if(rule.step==='disabled'){
      for(const payload of [visual,edit])denied(()=>checkTemplateStep(order(id,'reference_image',payload),true),'TEMPLATE_STEP_DISABLED')
    }
  }
})
test('5.9 · the 25 H3 routes require exact role, resolution, aspect and integer duration',()=>{
  const routes=steps.filter(([,r])=>r.step==='visual')
  assert.equal(routes.length,25)
  for(const [id,rule] of routes){
    const role=rule.reference==='first-frame'?'first_frame':rule.reference==='image'?'reference_image':undefined
    const check=(opt,slot=role)=>checkTemplateStep(order(id,slot,{...visual,...opt}),true)
    for(const ratio of ['16:9','9:16'])for(const seconds of [4,6,15])assert.equal(check({ratio,seconds}),rule)
    for(const opt of [{ratio:'1:1'},{ratio:'adaptive'},{resolution:'1080P'},{seconds:0},{seconds:16},{seconds:4.1}])
      denied(()=>check(opt),'TEMPLATE_FORMAT_UNAVAILABLE')
    for(const model of ['gpt-image-2.5','gpt-image-2.6','Seedance 2.6','Minimax-H3'])
      denied(()=>check({model}),'TEMPLATE_MODEL_UNAVAILABLE')
    if(role){
      for(const slot of [null,'last_frame','reference_audio','reference_video'])
        assert.throws(()=>check({},slot),/TEMPLATE_.*REQUIRED/)
    }
    if(rule.code==='T105')denied(()=>check({},'reference_image'),'TEMPLATE_OPENING_FRAME_REQUIRED')
    if(rule.code==='T106')denied(()=>check({},'first_frame'),'TEMPLATE_STYLE_REFERENCE_REQUIRED')
  }
})
test('5.9 · T548 is a single square product edit with original images, and no video or text-only fallback',()=>{
  const id='motion.ecom-pilot-pack'
  for(const model of ['gpt-image-2.5','gpt-image-2.6']){
    const check=(role,options={})=>checkTemplateStep(order(id,role,{...edit,model,...options}),true)
    assert.equal(check('reference_image').code,'T548')
    for(const role of [null,'first_frame','last_frame','reference_video'])denied(()=>check(role),'TEMPLATE_REFERENCE_REQUIRED')
    for(const options of [{n:0},{n:2},{size:'2K'},{size:'1024x1792'}])
      denied(()=>check('reference_image',options),'TEMPLATE_FORMAT_UNAVAILABLE')
    denied(()=>check('reference_image',visual),'TEMPLATE_MODEL_UNAVAILABLE')
  }
})
test('5.9 · follow-up uses the server resolver and rejects an unrelated group of tools',()=>{
  const selection={kind:'motion',id:'ecom-ugc-pitch',engine:'model'}
  const origin={template:selection,project:'p',session:'x',user:{role:'user',entryId:'u'}}
  const quote=quoteOrigin({},null,origin)
  assert.equal(quote.source,'template')
  assert.equal(quote.context.tool,'motion.ecom-ugc-pitch')
  denied(()=>checkTemplateStep({...quote,payload:visual},true),'TEMPLATE_STEP_DISABLED')
  denied(()=>quoteOrigin({projectId:'other'},null,origin),'PROJECT_CHANGED',403)
  const user={...origin.user,turn:{activeSkills:[{id:'mkt.'+'a'.repeat(24)}]}}
  denied(()=>quoteOrigin({},null,{...origin,user}),'TEMPLATE_CONTEXT_CHANGED',409)
  denied(()=>quoteOrigin({},null,{...origin,user:{...origin.user,automation:{}}}),'TEMPLATE_CONTEXT_REQUIRED',403)
})
test('5.9 · fresh price required, no public forged approvals or previously approved disabled model steps',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'cb-templates-'))
  const production=createProduction({dir})
  const db=new DatabaseSync(join(dir,'bridge','receipts.sqlite'))
  t.after(()=>{db.close();production.close();rmSync(dir,{recursive:true,force:true})})
  let priced=false,requests=0,quotes=0
  const ctx={owner:1,internal:true,groupId:1,keyId:11,routes:[],now:Date.now,signal:new AbortController().signal,
    account:{balance:20,groups:[{id:1,media:true,keys:[{id:11,key:'mock',remaining:20}]}]},
    relayBase:'https://relay.invalid',async fetch(url){
      requests++
      const {pathname,searchParams}=new URL(url)
      if(pathname==='/v1/models')return Response.json({data:[{id:visual.model,type:'video'}]})
      assert.equal(pathname,'/v1/pricing')
      assert.equal(searchParams.get('seconds'),'6')
      quotes++
      if(!priced)return Response.json({})
      return Response.json({model:visual.model,cheapbuddy:{billing_mode:'paid',media_multiplier:1,quota_per_usd:1000,
        reservation:{basis:'requested_seconds',estimated_seconds:6,estimated_quota:6,estimated_amount_usd:0.006}}})
    }}
  const body={operationId:randomUUID(),groupId:1,keyId:11,source:'template',prompt:'local',model:visual.model,
    seconds:6,context:order('motion.stick-a1').context}
  const quote=(context=ctx)=>production.handle(context,'quotes',body)
  await assert.rejects(quote({...ctx,internal:false}),{status:403,code:'TEMPLATE_CONTEXT_REQUIRED'})
  assert.equal(quotes,0)
  await assert.rejects(quote(),{status:503,code:'QUOTE_UNAVAILABLE'})
  assert.equal(db.prepare('SELECT count(*) AS n FROM approvals').get().n,0)
  priced=true
  const {quote:{quoteId,amount}}=await quote()
  const submit=(context=ctx)=>production.handle(context,'tasks',{quoteId,amount,approved:true})
  const before=requests
  await assert.rejects(submit({...ctx,internal:false}),{status:403,code:'TEMPLATE_CONTEXT_REQUIRED'})
  await assert.rejects(submit({...ctx,owner:2}),{status:404,code:'QUOTE_UNKNOWN'})
  // Recreate an older, unspent approval which predates the template gate.
  db.prepare("UPDATE approvals SET data=json_set(data,'$.order.context.tool',?) WHERE quote_id=?")
    .run('motion.ecom-story-drama',quoteId)
  await assert.rejects(submit(),{status:422,code:'TEMPLATE_STEP_DISABLED'})
  assert.equal(requests,before)
  assert.equal(db.prepare('SELECT count(*) AS n FROM operations').get().n,0)
})
