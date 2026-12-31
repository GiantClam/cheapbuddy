// Isolated Bun worker for verify-task.mjs. Loads the original Fari media task
// lifecycle, including its own content-review hooks and private output checks.
import assert from 'node:assert/strict'
import {createHash,randomBytes,randomUUID} from 'node:crypto'
import {join} from 'node:path'
import {mkdirSync,readFileSync,writeFileSync,copyFileSync,readdirSync} from 'node:fs'
import {installProduction,readProductionWallet} from '../bridge/runtime.mjs'
import {modelTemplates} from '../bridge/model-templates.mjs'

assert.equal(process.env.CB_TEST_FIXTURES,'local-only')
const base=process.env.CB_BRIDGE_ORIGIN
assert.match(base,/^http:\/\/127\.0\.0\.1:\d+$/)
const http=globalThis.fetch
globalThis.fetch=Object.assign(async(input,init)=>{
  const url=new URL(input?.url ?? input)
  assert.equal(url.origin,base)
  return http(input,{...init,redirect:'error'})
},{preconnect(){throw Error('External requests disabled')}})
const checked=[]
const {createFariBilling}=await import('../fari/services/web/toonflow/fari-billing.mjs')
const {createStudioSafety}=await import('../fari/services/web/toonflow/studio-safety.mjs')
const billing=createFariBilling({secret:randomBytes(32).toString('hex')})
billing.getCharge=async()=>{throw Object.assign(Error('Unknown local task'),{status:404})}
globalThis[Symbol.for('fari.studio.billing')]=billing
const checkOutput=createStudioSafety(billing.safetyCredentials,{fetch:async (url,init)=>{
  assert.equal(url,'https://web.farivideo.com/api/v1/studio/safety/review')
  assert.ok(init.headers['X-Fari-Studio-Safety-Proof'])
  return new Response(null,{status:204})
}})
globalThis[Symbol.for('fari.studio.contentSafety')]=async (stage,kind,...args)=>{
  if (stage==='output') await checkOutput(stage,kind,...args)
  checked.push(stage+':'+kind)
}
const home=process.env.TOONFLOW_DATA_DIR
const project=join(home,'project')
mkdirSync(project,{mode:0o700})
const {default:conf}=await import('../../.local/runtime/apps/server/src/utils/conf/index.ts')
conf.set('settings',{multiTenantEnabled:true})
const {modelGateway:gateway}=await import('../../.local/runtime/apps/server/src/utils/multiTenant/gateway.ts')
const request=(path,init)=>fetch(base+path,init)
billing.read=()=>readProductionWallet(request)
assert.deepEqual(await billing.read(),{membershipTier:'free',credits:20000,wallets:[],transactions:[]})
console.log('PASS verified current group quota conversion from local /v1/pricing and wallet')
let bridge=installProduction({gateway,request,getUserId:async()=>1})
const tasks=await import('../../.local/runtime/apps/server/src/utils/media/tasks.ts')
const {getMediaPrice,listMediaModels}=await import('../../.local/runtime/apps/server/src/utils/media/generation.ts')
const owner={role:'user',id:randomUUID()}
const models=await listMediaModels()
assert.deepEqual(models.map(model=>model.modelId),['gpt-image-2.5','gpt-image-2.6','MiniMax-H3'])
const {default:express}=await import('../../.local/runtime/apps/server/node_modules/express/index.js')
const {default:router,registerStudioProject}=await import('../../.local/runtime/apps/server/src/routes/workspaces/fariStudioModes.ts')
const {getAccountStorageDirectory}=await import('../../.local/runtime/apps/server/src/utils/workspace/index.ts')
const root=await getAccountStorageDirectory(owner,'workspaces')
function makeProject(title) {
  const path=join(root,title)
  mkdirSync(path,{mode:0o700})
  return registerStudioProject(owner.id,path,{title,mode:'quick'})
}
const first=makeProject('first')
const other={role:'user',id:randomUUID()}
const {runWithIdentity}=await import('../../.local/runtime/apps/server/src/utils/multiTenant/context.ts')
const {prepareMotionProject,verifyMotionProject}=await import('../../.local/runtime/apps/server/src/utils/workspace/fariStudioOpuscarFilm.ts')
const {motionPrompt,motionWorkState}=await import('../../.local/runtime/apps/server/src/utils/workspace/motion/catalog.mjs')
const {resolveStudioTemplatePhase,allowsStudioTemplateTool}=await import('../../.local/runtime/apps/server/src/utils/kernel/studioTemplateToolGate.ts')
const app=express()
app.use(express.json())
app.use((req,res,next)=>{
  res.locals.multiTenantUser=req.headers['x-other']?other:owner
  res.locals.multiTenantWeb=true
  runWithIdentity(res.locals.multiTenantUser,next)
})
app.use('/api/faristudio',router)
app.use((err,_req,res,_next)=>{
  res.status(err.status??500).json({code:err.status??500,message:err.message})
})
const server=app.listen(0,'127.0.0.1')
await new Promise(resolve=>server.once('listening',resolve))
const call=async(path,method='GET',body,foreign=false,expected=200)=>{
  const response=await http('http://127.0.0.1:'+server.address().port+'/api/faristudio'+path,
    {method,redirect:'error',body:body && JSON.stringify(body),
      headers:{'content-type':'application/json',...(foreign&&{'x-other':'true'})}})
  const answer=await response.json()
  assert.equal(response.status,expected,answer.message)
  return answer.data
}
const out=join(import.meta.dirname,'../../test-results/studio/films')
const stages=JSON.parse(readFileSync(join(out,'../template-stage.json')))
const mock=join(out,'mock')
const journals=join(first.directory,'.agent/sessions')
mkdirSync(journals,{recursive:true,mode:0o700})
mkdirSync(join(first.directory,'assets'),{recursive:true,mode:0o700})
const verify=process.argv.includes('--verify')
const destination=verify?join(out,'../models34'):mock
const full=verify?stages.filter(s=>s.engine==='model').map(s=>s.code):readdirSync(mock).filter(f=>/^T\d{3}$/.test(f)).sort()
const selected=process.argv.slice(2).filter(x=>x!=='--verify')
const only=selected.length?full.filter(c=>selected.includes(c)):full
const hash=data=>createHash('sha256').update(data).digest('hex')
for(const code of only){
  const index=Number(code.slice(1)),dir=join(mock,code)
  const stage=stages.find(r=>r.code===code)
  const rule=modelTemplates[stage.id]
  const proofDir=join(destination,code)
  mkdirSync(proofDir,{recursive:true})
  const reference=join(import.meta.dirname,'../../.local/runtime/apps/server/src/utils/workspace/motion')
  const t=JSON.parse(readFileSync(join(reference,'templates.json'))).find(t=>'motion.'+t.id===stage.id)
  const guide=t?readFileSync(join(reference,t.guide),'utf8'):''
  const image=[42,56,57,548].includes(index)
  const id=randomUUID(),session=id+'.jsonl',turn='u'+id.slice(0,7),timestamp=new Date().toISOString()
  const blocked=verify&&rule.step==='disabled'
  const useRef=!blocked&&(index===548 || (index>=530 && !image) || [105,106].includes(index))
  let refs=[]
  if(useRef){
    const path='assets/'+code+'.jpg'
    copyFileSync(index===548?join(out,'T551/0.jpg'):join(dir,'0.jpg'),join(first.directory,path))
    refs=[{path,mimeType:'image/jpeg'}]
  }
  if(verify){
    assert.equal(rule.code,code)
    assert.equal(rule.family,t.pack)
    assert.equal(rule.guide,t.guide)
    const localePrompts=['zh-CN','en'].map(lang=>hash(motionPrompt(t.id,lang)))
    assert.deepEqual(localePrompts,stage.prompts)
    const history=[{role:'user',id:turn,content:motionPrompt(t.id,'zh-CN'),
      turn:{activeSkills:[{id:stage.id,params:{source:'gallery'}}]}}]
    const phaseNow=()=>resolveStudioTemplatePhase({motion:motionWorkState(history)})
    const startPhase=phaseNow()
    assert.equal(startPhase.stage,'awaiting_topic')
    for(const tool of ['studio_plan_image','studio_plan_video','studio_plan_film_sequence','studio_plan_audio'])
      assert.equal(allowsStudioTemplateTool(tool,startPhase),false)
    const receive=(name,details)=>history.push({role:'assistant',replyTo:turn,parts:[{tool:{name,status:'success',details}}]})
    receive('askUser',{values:{motionTopic:'本地流程检查'}})
    const prepPhase=phaseNow()
    assert.equal(prepPhase.stage,'ready_to_prepare')
    assert.equal(allowsStudioTemplateTool('prepareMotionRemix',prepPhase),true)
    const project=await runWithIdentity(owner,()=>prepareMotionProject(owner,first.directory,t,{assets:refs.map(r=>r.path)}))
    receive('prepareMotionRemix',project)
    assert.equal(motionWorkState(history).project,project.project)
    const existing={project:project.project,scope:'motion'}
    assert.equal(project.engine,'model')
    assert.equal(project.style,t.id)
    await verifyMotionProject(first.directory,{...existing,style:t.id})
    const another=t.id==='stick-a1'?'stick-a2':'stick-a1'
    await assert.rejects(verifyMotionProject(first.directory,{...existing,style:another}),{status:409})
    await assert.rejects(runWithIdentity(other,()=>prepareMotionProject(other,first.directory,t,{existing})),{status:404})
    const docs=[...new Set([...project.guides,project.skill,project.brief])].map(path=>({
      path:path.slice(project.dir.length+1),sha256:hash(readFileSync(join(first.directory,path)))}))
    assert.deepEqual(docs,stage.documents)
    const phase=phaseNow()
    assert.equal(phase.stage,'in_production')
    for(const operation of ['runMotionFilmStep','importMotionAudio','deliverMotionFilm'])
      assert.equal(allowsStudioTemplateTool(operation,phase),false)
    assert.equal(project.assets.length,refs.length)
    const inputDigests=project.assets.map(({source,path},i)=>{
      assert.equal(source,refs[i].path)
      const digest=hash(readFileSync(join(first.directory,source)))
      const imported=join(project.dir,path)
      assert.equal(digest,hash(readFileSync(join(first.directory,imported))))
      refs[i].path=imported
      return digest
    })
    const document=readFileSync(join(first.directory,project.brief))
    writeFileSync(join(proofDir,'MOTION.md'),document)
    const plan={id:stage.id,code,phase:phase.stage,engine:t.engine,briefSHA256:hash(document),
      localePrompts,docs,inputDigests,otherOwnerDenied:true,wrongStyleRejected:true,codeRenderDisabled:true,
      stages:[startPhase.stage,prepPhase.stage,phase.stage],
      step:rule.step,models:rule.models,reason:rule.reason,reference:rule.reference,
      request:blocked?null:rule.step==='product-image'?'studio_plan_image':'studio_plan_video',
      deliveredFilm:false}
    if(plan.request)assert.equal(allowsStudioTemplateTool(plan.request,phase),true)
    const planBytes=JSON.stringify(plan,null,1)+'\n'
    writeFileSync(join(first.directory,project.dir,'local-step.json'),planBytes)
    const reopened=await runWithIdentity(owner,()=>prepareMotionProject(owner,first.directory,t,{existing}))
    assert.equal(reopened.project,project.project)
    assert.deepEqual(reopened.assets,project.assets)
    assert.equal(readFileSync(join(first.directory,reopened.dir,'local-step.json'),'utf8'),planBytes)
    assert.equal(hash(readFileSync(join(first.directory,reopened.brief))),plan.briefSHA256)
    writeFileSync(join(proofDir,'plan.json'),planBytes)
  }
  const film=index<100||index===548||blocked?null:JSON.parse(readFileSync(join(dir,'film.json')))
  const lock=index===106?[...guide.matchAll(/```text\n([\s\S]*?)\n```/g)].slice(0,2).map(m=>m[1]).join('\n'):
    index===108?guide.split('\n').find(x=>x.startsWith('> ')).slice(2):
    stage.family==='vox'?guide.split('\n').filter(x=>/Idiom|Palette|Motion Energy/.test(x)).join('\n'):
    stage.family==='factory'?guide.split('\n').find(x=>x.includes('Visual Signature')):''
  if([106,108].includes(index))assert.ok(lock.length>300)
  const prompt=blocked?'核对当前模板的付费制作条件':image?({42:'山谷与明亮天色的原创方形插画',56:'石柱间的原创赛跑剪影插画',57:'原创漫画分格里的跳跃动作',548:'按照附带的原创样品示意，制作无字正方形产品主图'})[index]:
    [lock, t.descriptionZh, '原创六秒无声视觉测试，横向构图，固定角色与相机方向，不含外部作品、音乐或品牌。',
      film.cuts.map((s,i)=>i*2+'–'+(i+1)*2+'秒 '+s).join('，'),film.voice,
      stage.family==='vox'?'Flat paper cutouts. Slow controlled pan. The contour, colors and paper layers stay stable.':''].filter(Boolean).join('\n')
  const rows=[{type:'session',version:3,id,timestamp,cwd:first.directory},
    {type:'message',id:turn,parentId:null,timestamp,message:{role:'user',content:[{type:'text',text:prompt}],timestamp:Date.now()}},
    {type:'custom',customType:'toonflowUserMessage',id:'r'+turn.slice(1),parentId:turn,timestamp,
      data:{messageId:turn,content:prompt,attachments:[],turn:{activeSkills:[{id:stage.id,params:{source:'gallery'}}]}}}]
  const followup='c'+turn.slice(1)
  if(verify)rows.push({type:'message',id:followup,parentId:'r'+turn.slice(1),timestamp,message:{role:'user',
    content:[{type:'text',text:'继续'}],timestamp:Date.now()}})
  writeFileSync(join(journals,session),rows.map(row=>JSON.stringify(row)).join('\n')+'\n',{mode:0o600})
  if(verify){
    const denied=[]
    const invalidVideo={providerId:'multiTenant',modelId:'MiniMax-H3',prompt,ratio:'16:9',resolution:'768P',duration:6,mode:'text'}
    const invalidImage={providerId:'multiTenant',modelId:'gpt-image-2.5',prompt,ratio:'1:1',size:'1024x1024'}
    const invalid=blocked?[invalidVideo,invalidImage]:rule.step==='product-image'?[invalidVideo,invalidImage]:
      rule.reference==='optional'?[invalidImage]:[invalidImage,invalidVideo]
    for(const parameters of invalid){
      for(const anchor of [{session,turn},{session,turn:followup}]){
        for(const preview of [true,false]){
          const body={projectId:first.id,mediaType:parameters===invalidVideo?'video':'image',parameters,anchor,preview}
          const r=await http('http://127.0.0.1:'+server.address().port+'/api/faristudio/quote',
            {method:'POST',redirect:'error',headers:{'content-type':'application/json'},body:JSON.stringify(body)})
          const doc=await r.json()
          assert.ok(r.status===422&&!doc?.data?.id,code+' '+r.status+' '+JSON.stringify(doc).slice(0,120))
          denied.push({model:parameters.modelId,preview,followup:anchor.turn===followup,reason:doc.message,status:r.status})
        }
      }
    }
    writeFileSync(join(proofDir,'denied.json'),JSON.stringify(denied,null,1)+'\n')
    if(blocked){console.log(code,'disabled on initial and follow-up quotes');continue}
  }
  const model=image?index%2?'gpt-image-2.5':'gpt-image-2.6':'MiniMax-H3'
  const parameters={providerId:'multiTenant',modelId:model,prompt,
    ...image?{ratio:'1:1',size:'1024x1024',...(useRef&&{images:refs})}:
    {ratio:'16:9',resolution:'768P',duration:6,...(useRef?{mode:index===106?['imageReference:9','videoReference:3','audioReference:3']:'singleImage',images:refs}:{mode:'text'})}}
  const body={projectId:first.id,mediaType:image?'image':'video',parameters,anchor:{session,turn}}
  if(verify)body.anchor.turn=followup
  const start=checked.length
  const preview=await call('/quote','POST',{...body,preview:true})
  const firm=await call('/quote','POST',body)
  assert.equal(preview.credits,firm.credits)
  assert.ok(firm.credits>0 && firm.id && !preview.id)
  const approval={projectId:first.id,quoteId:firm.id}
  await call('/run','POST',approval,true,404)
  const {taskId}=await call('/run','POST',approval)
  const [asset]=await tasks.wait(first.directory,taskId,owner,AbortSignal.timeout(30000))
  const bytes=readFileSync(join(first.directory,asset.path))
  const digest=hash(bytes)
  assert.equal(digest,hash(readFileSync(join(dir,image?'sample.png':'provider.mp4'))))
  if(verify)writeFileSync(join(proofDir,image?'product.png':'visual.mp4'),bytes)
  assert.equal((await call('/run','POST',approval)).taskId,taskId)
  const receipt=await call('/receipt?projectId='+first.id+'&taskId='+taskId)
  await call('/receipt?projectId='+first.id+'&taskId='+taskId,'GET',undefined,true,404)
  assert.deepEqual(receipt,{status:'settled',reserved:firm.credits,charged:firm.credits})
  const reviewed=checked.slice(start)
  assert.ok(reviewed.includes(image?'output:image':'output:video'))
  const proofs={id:stage.id,code,model,promptSHA256:hash(prompt),mode:parameters.mode??(useRef?'image-edit':'text'),references:refs.length,
    receipt,reviewed,digest,ratio:parameters.ratio,localFixtureOnly:true,foreignDenied:true,replaySameTask:true}
  writeFileSync(join(proofDir,'result.json'),JSON.stringify(proofs,null,1)+'\n')
  console.log(code,model,'ok',receipt.charged,'fixture units')
}
bridge.uninstall()
server.close()
process.exit(0)
