// Isolated Bun worker for verify-task.mjs. Loads the original Fari media task
// lifecycle, including its own content-review hooks and private output checks.
import assert from 'node:assert/strict'
import {randomBytes,randomUUID} from 'node:crypto'
import {join} from 'node:path'
import {mkdirSync,readFileSync,writeFileSync,readdirSync,lstatSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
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
const {default:conf}=await import('../../.local/runtime/apps/server/src/utils/conf/index.ts')
conf.set('settings',{multiTenantEnabled:true})
const {modelGateway:gateway}=await import('../../.local/runtime/apps/server/src/utils/multiTenant/gateway.ts')
const request=(path,init)=>fetch(base+path,init)
billing.read=()=>readProductionWallet(request)
assert.deepEqual(await billing.read(),{membershipTier:'free',credits:20000,wallets:[],transactions:[]})
console.log('PASS verified current group quota conversion from local /v1/pricing and wallet')
let bridge=installProduction({gateway,request,getUserId:async()=>1})
const runtime=join(import.meta.dirname,'../../.local/runtime')
const {packFfmpegFrame,unpackFfmpegFrame}=await import('../fari/services/web/toonflow/account-ffmpeg-protocol.mjs')
const {runAccountFfmpegProgram}=await import('../fari/services/web/toonflow/account-ffmpeg-program.mjs')
const {createFfmpeg}=await import(join(runtime,'packages/ffmpeg/src/runtime.ts'))
const {executeRemoteFfmpeg}=await import(join(runtime,'packages/ffmpeg/src/remote.ts'))
const scratch=join(home,'scratch')
mkdirSync(scratch,{recursive:true})
globalThis[Symbol.for('fari.studio.accountMedia')]={
  claimWorkspaceJob(id){assert.equal(id,process.env.CB_FILM_OWNER);return ()=>{}},
  async ffmpegAvailable(){return true},
  async runFfmpeg(id,command,files){
    assert.equal(id,process.env.CB_FILM_OWNER)
    return unpackFfmpegFrame(await runAccountFfmpegProgram(packFfmpegFrame({command},files),{
      createFfmpeg,executeRemoteFfmpeg,ffmpeg:Bun.which('ffmpeg'),ffprobe:Bun.which('ffprobe'),scratch}))
  }
}
const tasks=await import('../../.local/runtime/apps/server/src/utils/media/tasks.ts')
const {getMediaPrice,listMediaModels}=await import('../../.local/runtime/apps/server/src/utils/media/generation.ts')
const owner={role:'user',id:process.env.CB_FILM_OWNER}
const {default:express}=await import('../../.local/runtime/apps/server/node_modules/express/index.js')
const {default:router,registerStudioProject}=await import('../../.local/runtime/apps/server/src/routes/workspaces/fariStudioModes.ts')
const {getAccountStorageDirectory}=await import('../../.local/runtime/apps/server/src/utils/workspace/index.ts')
const root=await getAccountStorageDirectory(owner,'workspaces')
function makeProject(title) {
  const path=join(root,title)
  mkdirSync(path,{mode:0o700})
  return registerStudioProject(owner.id,path,{title,mode:'quick'})
}

const phase=process.argv[2]
const first=phase==='first'?makeProject('feature'):JSON.parse(readFileSync(join(home,'project.json')))
if(phase==='first')writeFileSync(join(home,'project.json'),JSON.stringify(first))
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
app.use('/api/workspaces/files/read',(await import(join(runtime,'apps/server/src/routes/workspaces/files/read.ts'))).default)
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
const projectId=first.id,session='story.jsonl',turn='base-story',directory=first.directory
const key={projectId,session,turn,sourceKind:'storyboard',continuationOf:'storyboard:'+session+'/'+turn}
const stamps=new Map()
const monitor=setInterval(()=>{
  for(const file of readdirSync(directory,{recursive:true})){
    if(!file.endsWith('.mp4'))continue
    const stat=lstatSync(join(directory,file),{bigint:true,throwIfNoEntry:false})
    if(!stat)continue
    const stamp=[stat.dev,stat.ino,stat.size,stat.mtimeNs,stat.ctimeNs].join('-')
    if(stamps.has(file)&&stamps.get(file)!==stamp)console.log('Detected local file metadata change',file.split('/').at(-1),stamps.get(file),stamp)
    stamps.set(file,stamp)
  }
},200)
const file=join(directory,'.agent/sessions',session)
const now=new Date().toISOString()
if(phase==='first'){
  mkdirSync(join(directory,'.agent/sessions'),{recursive:true,mode:0o700})
  const content='# Storyboard\n| Shot | Action | Duration |\n|---|---|---|\n| **01** | Lamp lights up | 4s |\n| **02** | Slow pan right | 5s |\n| **03** | Pull back to the window | 6s |'
  const rows=[
    {type:'session',version:3,id:randomUUID(),cwd:directory,timestamp:now},
    {type:'message',id:turn,parentId:null,timestamp:now,message:{role:'user',content:'Make a 15 second three-shot video of a lamp.',timestamp:Date.now()}},
    {type:'message',id:'tools',parentId:turn,timestamp:now,message:{role:'assistant',stopReason:'toolUse',timestamp:Date.now(),content:[
      {type:'toolCall',id:'script',name:'write',arguments:{path:'shots.md',content}},
      {type:'toolCall',id:'proposal',name:'proposeStudioMedia',arguments:{kind:'video',prompt:'Three shots of a lamp',output:{duration:15}}}
    ]}},
    ...['write','proposeStudioMedia'].map((toolName,index)=>({type:'message',id:'result'+index,parentId:index?'result0':'tools',timestamp:now,
      message:{role:'toolResult',toolCallId:index?'proposal':'script',toolName,isError:false,content:[{type:'text',text:'Done'}],timestamp:Date.now()}}))
  ]
  writeFileSync(file,rows.map(row=>JSON.stringify(row)).join('\n')+'\n')
  writeFileSync(join(directory,'shots.md'),content)
}
const {studioTurnFilmPlan}=await import(join(runtime,'apps/server/src/utils/workspace/studioVideoContinuation.ts'))
const {getAgentSession}=await import(join(runtime,'apps/server/src/agent/runtime/sessions.ts'))
const history=await runWithIdentity(owner,()=>getAgentSession(directory,file))
const plan=studioTurnFilmPlan(history.messages,turn)
assert.deepEqual(plan?.shots.map(shot=>shot.output.duration),[4,5,6])
const previous=()=>call('/filmRun?'+new URLSearchParams(key))
const priorFile=join(home,'failed.json')
if(phase==='resume'){
  const existing=await previous()
  assert.equal(existing.state,'failed')
  assert.deepEqual(existing.shots.map(s=>s.taskId),JSON.parse(readFileSync(priorFile)).shots.map(s=>s.taskId))
  console.log('PASS original approval and all task identifiers reopened after worker restart')
}
const batch=await call('/filmEstimate','POST',{...key,steps:phase==='first'?[1,2,3]:[2],withAudio:false,modelName:'MiniMax-H3',overrideAudio:true,partialVideoEstimate:true})
assert.equal(batch.total,phase==='first'?15:5)
assert.equal(new Set(batch.shots.map(s=>s.estimate.revision)).size,1)
console.log('PASS original multi-line /filmEstimate pricing',batch.shots.length,'shots total',batch.total)
const shots=[]
for(const [i,shot] of plan.shots.entries()){
  if(phase==='resume'&&i!==1)continue
  const parameters={providerId:'multiTenant',modelId:'MiniMax-H3',prompt:shot.prompt,duration:shot.output.duration,mode:'text',resolution:'768P',ratio:'16:9'}
  const body={projectId,mediaType:'video',sourceKind:'storyboard',reviewProposal:true,filmPreview:true,preview:true,
    anchor:{session,turn,continuationOf:key.continuationOf,continuationStep:i+1},parameters}
  const estimate=await call('/quote','POST',body)
  shots.push({step:i+1,parameters,estimate})
}
const approval={...key,shots,approvalId:randomUUID(),totalCredits:shots.reduce((sum,s)=>sum+s.estimate.credits,0)}
console.log('Verified current offers for steps',shots.map(s=>s.step).join(','),'quota',approval.totalCredits)
assert.equal(approval.totalCredits,phase==='first'?15:5)
await call('/filmRun','POST',{...approval,totalCredits:approval.totalCredits+1},false,400)
const accepted=await call('/filmRun','POST',approval)
assert.equal(accepted.id,approval.approvalId)
let result
for(let i=0;i<58;i++){
  await Bun.sleep(1100)
  result=await previous()
  if(['complete','failed'].includes(result.state))break
}
console.log('Result',result.state,result.error??'',result.shots.map(s=>[s.step,s.status,s.credits,s.existing]))
assert.equal(result.state,phase==='first'?'failed':'complete')
assert.equal((await call('/filmRun','POST',approval)).id,accepted.id)
if(phase==='first'){
  writeFileSync(priorFile,JSON.stringify(result))
} else {
  const original=JSON.parse(readFileSync(priorFile))
  for(const i of [0,2]){
    assert.equal(result.shots[i].taskId,original.shots[i].taskId)
    assert.equal(result.shots[i].existing,true)
    assert.equal(result.shots[i].credits,0)
  }
  assert.notEqual(result.shots[1].taskId,original.shots[1].taskId)
  assert.equal(result.totalCredits,5)
  assert.equal(result.result.duration,15)
  console.log('PASS three shots after restart, only middle task changed, total final duration',result.result.duration)
  const movie=result.result
  const pairs=movie.taskIds
  const request={...key,expectedTaskIds:pairs}
  await call('/videoAssembly','POST',{...request,expectedTaskIds:[...pairs].reverse()},false,409)
  const cached=await call('/videoAssembly','POST',request)
  assert.equal(cached.file.path,movie.file.path)
  assert.deepEqual(cached.taskIds,movie.taskIds)
  assert.ok(cached.deliveryAudit.receiptVersion)
  assert.equal(cached.deliveryAudit.receiptVersion,movie.deliveryAudit.receiptVersion)
  console.log('PASS old order rejected, stable review receipt',movie.deliveryAudit.receiptVersion,'QC',movie.deliveryAudit.visualInspectionState,'frames',movie.deliveryAudit.inspectedFrames)
  const {createStudioDeterministicMedia}=await import(join(runtime,'apps/server/src/utils/ffmpeg/fariWorkspaceFfmpeg.ts'))
  const editor=await runWithIdentity(owner,()=>createStudioDeterministicMedia(directory,()=>true))
  const execute=command=>runWithIdentity(owner,()=>editor.execute(randomUUID(),command))
  // A nonmusical calibration track checks actual audio bytes without TTS.
  execFileSync(Bun.which('ffmpeg'),['-nostdin','-v','error','-f','lavfi','-i','anoisesrc=color=pink:amplitude=0.03:sample_rate=48000:duration=15:seed=42',
    '-c:a','pcm_s16le',join(directory,'calibration.wav')])
  const cues='1\n00:00:00,000 --> 00:00:04,000\n第一镜 · 点灯\n\n2\n00:00:04,000 --> 00:00:09,000\n第二镜 · 右移\n\n3\n00:00:09,000 --> 00:00:15,000\n第三镜 · 拉远\n'
  writeFileSync(join(directory,'caption.srt'),cues)
  const mixed=await execute({input:movie.file.path,operation:'mix',audio:'calibration.wav',mode:'replace'})
  const subtitled=await execute({input:mixed.details.asset.path,operation:'subtitles',captions:'caption.srt'})
  const dest=join(import.meta.dirname,'../../test-results/bridge')
  for(const [asset,name] of [[movie.file,'film-silent.mp4'],[subtitled.details.asset,'film-subtitles.mp4']]){
    const url='http://127.0.0.1:'+server.address().port+'/api/workspaces/files/read?'+new URLSearchParams({directory,path:asset.path})
    const response=await http(url)
    assert.equal(response.status,200)
    const bytes=Buffer.from(await response.arrayBuffer())
    assert.deepEqual(bytes,readFileSync(join(directory,asset.path)))
    assert.equal((await http(url,{headers:{'x-other':'true'}})).status,403)
    writeFileSync(join(dest,name),bytes)
  }
  const artifact=join(dest,'film-subtitles.mp4')
  const probe=JSON.parse(execFileSync(Bun.which('ffprobe'),['-v','error','-show_streams','-show_format','-of','json',artifact],{encoding:'utf8'}))
  assert.deepEqual(probe.streams.map(s=>s.codec_name),['h264','aac','mov_text'])
  assert.ok(Math.abs(Number(probe.format.duration)-15)<0.03)
  const readTrack=(stream,format)=>execFileSync(Bun.which('ffmpeg'),['-nostdin','-v','error','-i',artifact,'-map',stream,'-f',format,'pipe:1'],{maxBuffer:8388608})
  const subtitles=readTrack('0:s:0','srt').toString().replaceAll('\r','').trim()
  assert.equal(subtitles,cues.trim())
  assert.ok(readTrack('0:a:0','s16le').some(n=>n!==0))
  writeFileSync(join(dest,'film-cues.srt'),subtitles+'\n')
  console.log('PASS native deterministic mix with calibration noise and subtitles, authorized downloads, foreign 403, AAC samples, H264, 3 mov_text cues, duration',probe.format.duration)
}
clearInterval(monitor)
server.close()
bridge.uninstall()
process.exit(0)
