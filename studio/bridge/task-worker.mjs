// Isolated Bun worker for verify-task.mjs. Loads the original Fari media task
// lifecycle, including its own content-review hooks and private output checks.
import assert from 'node:assert/strict'
import {randomBytes,randomUUID} from 'node:crypto'
import {join} from 'node:path'
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {installProduction,readProductionWallet} from './runtime.mjs'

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
for(const type of ['image','video','audio','imageTool','world','lyrics','3d','transcription']){
  const route={type},execution={route}
  assert.throws(()=>billing.reserve({route}),/MEDIA_BRIDGE_REQUIRED/)
  assert.throws(()=>billing.routingCost(route),/MEDIA_BRIDGE_REQUIRED/)
  assert.throws(()=>gateway.reserve(execution),/MEDIA_BRIDGE_REQUIRED/)
  assert.throws(()=>gateway.run({execution,context:{actor:{role:'admin'}}}),/MEDIA_BRIDGE_REQUIRED/)
  assert.throws(()=>gateway.captureAlternate(type),/MEDIA_BRIDGE_REQUIRED/)
  assert.deepEqual(await gateway.alternatives(type),[])
}
console.log('PASS original gateway, billing, direct run, admin and alternate provider stopped before reservation for 8 non-text types')
const {backgroundLedger}=await import('./background.mjs')
const {Database}=await import('bun:sqlite')
const autoDB=new Database(':memory:')
const auto=backgroundLedger(autoDB,{identity:async()=>({userId:1,groupId:1,keyId:1}),resume:async()=>1,enter:(_,fn)=>fn()})
const scope={taskId:randomUUID(),userId:owner.id,projectId:randomUUID(),authorizationId:randomUUID()}
await auto.methods.authorizeAutomation(scope,{runLimit:1,totalLimit:1})
await auto.methods.withAutomation(scope,randomUUID(),async()=>{
  const reads=[]
  const wallet=await readProductionWallet(path=>{reads.push(path);return request(path)})
  assert.deepEqual(reads,['/identity'])
  assert.equal(wallet.credits,0)
  assert.deepEqual((await billing.getModelPolicy()).models.map(i=>i.model_key),['member-text'])
  assert.deepEqual(await listMediaModels(),[])
  await assert.rejects(gateway.quoteRequest('image','multiTenant','gpt-image-2.5',{}),/MEDIA_AUTH_REQUIRED/)
  const requestId=randomUUID()
  auto.reserve({userId:owner.id,requestId,maximumUsage:{input:30,output:50},route:{type:'text',salePrice:{currency:'USD',input:1,output:1}}})
  auto.settle(requestId,{input:30,output:20})
  assert.equal(autoDB.query("SELECT held FROM attempts WHERE state='settled'").get().held,50)
})
await auto.methods.revokeAutomation(scope)
await assert.rejects(auto.methods.withAutomation(scope,randomUUID(),()=>{}),/revoked/)
autoDB.close()
console.log('PASS text automation rechecks identity without media wallet or pricing, spent text budget only, no media catalog or approval, revocation enforced')
const models=await listMediaModels()
assert.deepEqual(models.map(model=>model.modelId),['gpt-image-2.5','gpt-image-2.6','MiniMax-H3'])
const stills=[]
for(const model of models.filter(m=>m.type==='image')) {
  const payload={providerId:model.providerId,modelId:model.modelId,prompt:'A local test card',ratio:'1:1',size:'1024x1024'}
  const price=await getMediaPrice(project,'image',payload)
  assert.equal(price.currency,'credits')
  const attachment={creditLimit:{maximum:Number(price.amount),revision:price.revision}}
  const taskId=randomUUID()
  await assert.rejects(tasks.start(project,randomUUID(),'image',payload,{},owner),/APPROVAL_REQUIRED/)
  const started=await tasks.start(project,taskId,'image',payload,attachment,owner)
  assert.equal(started.taskId,taskId)
  const [output]=await tasks.wait(project,taskId,owner,AbortSignal.timeout(10000))
  stills.push({path:output.path,mimeType:'image/png'})
  const bytes=readFileSync(join(project,output.path))
  const meta=await new Bun.Image(bytes).metadata()
  assert.equal(meta.width,1024)
  assert.equal(meta.height,1024)
  assert.equal((await tasks.start(project,taskId,'image',payload,attachment,owner)).state,'succeeded')
  await assert.rejects(tasks.wait(project,taskId,{role:'user',id:randomUUID()}))
  assert.ok(checked.includes('input:text')&&checked.includes('output:image'))
  console.log('PASS',model.modelId,'original media catalog, price, rejection without approval, active approval, review hooks, disk output 1024x1024, replay, owner isolation')
}

const video={modelId:'MiniMax-H3',providerId:'multiTenant',prompt:'Local silent test pattern',
  ratio:'16:9',duration:4,resolution:'768P',mode:'text'}
const videoPrice=await getMediaPrice(project,'video',video)
const videoId=randomUUID()
await tasks.start(project,videoId,'video',video,{creditLimit:{maximum:Number(videoPrice.amount),revision:videoPrice.revision}},owner)
const [movie]=await tasks.wait(project,videoId,owner,AbortSignal.timeout(15000))
assert.equal(movie.mimeType,'video/mp4')
const {readPriceReference}=await import('../../.local/runtime/apps/server/src/utils/media/priceReference.ts')
const measured=await readPriceReference(project,movie,'video',AbortSignal.timeout(5000))
assert.equal(measured.duration,4)
assert.ok(checked.includes('output:video'))
console.log('PASS MiniMax-H3 original video task, per-second quote, local hold and capture, signed review hook, silent MP4 and duration',measured.duration)
for (const extra of [
  {mode:'singleImage',images:[stills[0]]},
  {mode:'startEndRequired',firstFrame:stills[0],lastFrame:stills[1]},
  {mode:'endFrameOptional',firstFrame:stills[0]},
  {mode:'startFrameOptional',firstFrame:stills[1]},
  {mode:['imageReference:9','videoReference:3','audioReference:3'],images:stills}
]){
  const request={...video,...extra}
  const price=await getMediaPrice(project,'video',request)
  const taskId=randomUUID()
  await tasks.start(project,taskId,'video',request,{creditLimit:{maximum:Number(price.amount),revision:price.revision}},owner)
  const [out]=await tasks.wait(project,taskId,owner,AbortSignal.timeout(15000))
  assert.equal(out.mimeType,'video/mp4')
  const meta=await readPriceReference(project,out,'video',AbortSignal.timeout(5000))
  assert.equal(meta.duration,4)
  assert.equal(price.amount,videoPrice.amount)
  assert.ok(checked.includes('input:image'))
  console.log('PASS H3',String(extra.mode),'original quote, reviewed reference, approved dispatch, 4-second output and identical per-second reservation')
}
// Exercise the real project preference and card approval HTTP handlers. The
// worker supplies only their already-authenticated Express request locals.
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
const second=makeProject('second')
const other={role:'user',id:randomUUID()}
const {runWithIdentity}=await import('../../.local/runtime/apps/server/src/utils/multiTenant/context.ts')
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
const call=async(path,method='GET',body,foreign=false,expected=200,expectedError)=>{
  const response=await http('http://127.0.0.1:'+server.address().port+'/api/faristudio'+path,
    {method,redirect:'error',body:body && JSON.stringify(body),
      headers:{'content-type':'application/json',...(foreign&&{'x-other':'true'})}})
  const answer=await response.json()
  assert.equal(response.status,expected,answer.message)
  if(expectedError){
    assert.equal(answer.message,expectedError)
    assert.equal(answer.data?.id,undefined)
  }
  return answer.data
}
const settings=(p,foreign=false,expected=200)=>call('/autoPreferences?projectId='+p.id,'GET',undefined,foreign,expected)
assert.equal((await settings(first)).settings.profile,'balanced')
for(const profile of ['economy','speed','balanced','economy']) {
  const changed={profile,additionalMedia:false}
  assert.deepEqual(await call('/autoPreferences','PUT',{projectId:first.id,settings:changed}),changed)
  assert.deepEqual((await settings(first)).settings,changed)
  assert.equal((await settings(second)).settings.profile,'balanced')
}
await settings(first,true,404)
console.log('PASS original autoPreferences GET/PUT, balanced/economy/speed, project and owner isolation')
const parameters={modelId:models[0].modelId,providerId:'multiTenant',prompt:'Local card',size:'1024x1024',ratio:'1:1'}
const body={projectId:first.id,mediaType:'image',parameters}
const preview=await call('/quote','POST',{...body,preview:true})
assert.ok(preview.credits>0 && !preview.id)
const offer=await call('/quote','POST',body)
assert.equal(offer.credits,preview.credits)
assert.equal(offer.revision,preview.revision)
const approval={projectId:first.id,quoteId:offer.id}
await call('/run','POST',approval,true,404)
const result=await call('/run','POST',approval)
const [output]=await tasks.wait(first.directory,result.taskId,owner,AbortSignal.timeout(10000))
assert.equal(output.mimeType,'image/png')
assert.equal((await call('/run','POST',approval)).taskId,result.taskId)
console.log('PASS original Studio /quote preview, firm quote, foreign /run denied, approval, generated PNG and identical /run replay')
// Native quote origin resolution must read the verified turn metadata. These
// minimal v3 journals contain neither model completions nor any credentials.
const journals=join(first.directory,'.agent/sessions')
mkdirSync(journals,{recursive:true,mode:0o700})
// T100 only allows video. T548 can edit a reviewed product reference, here
// the first approved local PNG belonging to this same project and owner.
const reference={path:output.path,mimeType:output.mimeType}
for (const [name,meta] of [
  ['chat',{}],
  ['videoOnly',{turn:{activeSkills:[{id:'motion.stick-a1',params:{source:'gallery'}}]}}],
  ['template',{turn:{activeSkills:[{id:'motion.ecom-pilot-pack',params:{source:'gallery'}}]}}],
  ['automation',{automation:{taskId:randomUUID(),runId:randomUUID(),name:'local schedule'}}],
  ['market',{turn:{activeSkills:[{id:'mkt.'+'1'.repeat(24),params:{source:'composer'}}]}}]
]){
  const id=randomUUID(),turn='u'+id.slice(0,7),session=id+'.jsonl',timestamp=new Date().toISOString()
  const text='Local test card'
  const rows=[
    {type:'session',version:3,id,timestamp,cwd:first.directory},
    {type:'message',id:turn,parentId:null,timestamp,message:{role:'user',content:[{type:'text',text}],timestamp:Date.now()}},
    {type:'custom',customType:'toonflowUserMessage',id:'r'+turn.slice(1),parentId:turn,timestamp,
      data:{messageId:turn,content:text,attachments:[],...meta}}
  ]
  writeFileSync(join(journals,session),rows.map(row=>JSON.stringify(row)).join('\n')+'\n',{mode:0o600})
  const request={...body,anchor:{session,turn}}
  if(name==='videoOnly'||name==='template'){
    const reason=name==='videoOnly'?'TEMPLATE_MODEL_UNAVAILABLE':'TEMPLATE_REFERENCE_REQUIRED'
    for(const preview of [true,false])await call('/quote','POST',{...request,preview},false,422,reason)
    console.log('PASS template preview and firm quotes refused without approval',reason)
    if(name==='videoOnly')continue
    request.parameters={...parameters,images:[reference]}
  }
  const reviewStart=checked.length
  const pre=await call('/quote','POST',{...request,preview:true})
  const firm=await call('/quote','POST',request)
  assert.ok(!pre.id&&firm.id)
  assert.equal(pre.credits,offer.credits)
  assert.equal(firm.credits,offer.credits)
  const confirm={projectId:first.id,quoteId:firm.id}
  await call('/run','POST',confirm,true,404)
  const started=await call('/run','POST',confirm)
  const [output]=await tasks.wait(first.directory,started.taskId,owner,AbortSignal.timeout(10000))
  assert.equal(output.mimeType,'image/png')
  if(name==='template'){
    const reviewed=checked.slice(reviewStart)
    assert.ok(reviewed.includes('input:image')&&reviewed.includes('output:image'))
  }
  assert.equal((await call('/run','POST',confirm)).taskId,started.taskId)
  const payment=await call('/receipt?projectId='+first.id+'&taskId='+started.taskId)
  assert.deepEqual(payment,{status:'settled',reserved:firm.credits,charged:firm.credits})
  console.log('PASS native /quote and /run',name,'verified turn, foreign admission rejected, owner settled once and output reopened')
}
const receiptPath='/receipt?projectId='+first.id+'&taskId='+result.taskId
const paid={status:'settled',reserved:offer.credits,charged:offer.credits}
assert.deepEqual(await call(receiptPath),paid)
await call(receiptPath,'GET',undefined,true,404)
assert.equal(await billing.readRunReceipt(result.taskId,other.id),null)
bridge.uninstall()
bridge=installProduction({gateway,request,getUserId:async()=>2})
assert.equal(await billing.readRunReceipt(result.taskId,owner.id),null)
bridge.uninstall()
bridge=installProduction({gateway,request,getUserId:async()=>1})
assert.deepEqual(await call(receiptPath),paid)
assert.deepEqual(await billing.readRunReceipt(videoId,owner.id),
  {status:'settled',reserved:Number(videoPrice.amount),charged:Number(videoPrice.amount)})
console.log('PASS original Studio GET /receipt, foreign owner and session denied, reopened SQLite maps original image and H3 IDs to settled amounts')
const {exerciseVariants}=await import('./variant-worker.mjs')
await exerciseVariants({owner,runWithIdentity,project:first,call,tasks,http,server})
bridge.uninstall()
server.close()
process.exit(0)
