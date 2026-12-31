// Project-specific delivery through the original isolated Toonflow account worker.
// Never connect to an existing workspace, an external model or an asset registry.
import { startFixtureWorker } from '../fixture-worker.mjs'
import { mkdir, mkdtemp, rm, readFile, writeFile, realpath, readdir } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { resolve, join } from 'node:path'
import { randomUUID, createHash } from 'node:crypto'
assert.equal(process.env.CB_TEST_FIXTURES,'local-only')
const root=resolve(import.meta.dirname,'../..')
const runtime=join(root,'.local/runtime')
const out=join(root,'test-results/studio/films')
const data=await realpath(await mkdtemp(join(out,'.delivery-')))
process.env.TOONFLOW_DATA_DIR=data
const load=path=>import(join(runtime,'apps/server/src',path))
const {registerStudioProject}=await load('routes/workspaces/fariStudioModes.ts')
const {runWithIdentity}=await load('utils/multiTenant/context.ts')
const {getAccountStorageDirectory}=await load('utils/workspace/index.ts')
const {motionTemplates}=await load('utils/workspace/motion/catalog.mjs')
const {prepareMotionProject,verifyMotionProject,opuscarFilmSetup,deliverMotionFilm,deliverOpuscarFilm}=await load('utils/workspace/fariStudioOpuscarFilm.ts')
const stage=JSON.parse(await readFile(join(out,'../template-stage.json'),'utf8'))
process.env.TOONFLOW_SHARED_INSTANCE_ID='a'.repeat(64)
const actor={id:randomUUID(),role:'user',userName:'template-review'}
const dir=await mkdtemp(join(await getAccountStorageDirectory(actor,'workspaces'),'batch-'))
registerStudioProject(actor.id,dir,{title:'Local film QA',mode:'canvas'})
const worker=await startFixtureWorker(runtime)
globalThis[Symbol.for('fari.studio.accountMedia')]=worker.bridge
const hash=async path=>createHash('sha256').update(await readFile(path)).digest('hex')
const json=async path=>JSON.parse(await readFile(path,'utf8'))
const repeat=process.argv.includes('--recheck')
const target=join(out,'../code-delivery/deliveries')
if(repeat)await mkdir(target,{recursive:true})
const [start=1,end=578]=process.argv.slice(2).filter(v=>v!=='--recheck').map(Number)
const codes=(await readdir(out)).filter(name=>/^T\d{3}$/.test(name)&&+name.slice(1)>=start&&+name.slice(1)<=end).sort()
let ok=0,errors=0
try{
  await runWithIdentity(actor,async()=>{
    for(const code of codes) {
      let project
      try {
        const base=join(out,code)
        const proof=repeat?join(target,code+'.json'):join(base,'receipt.json')
        const m=await json(join(base,'film.json'))
        const item=stage.find(r=>r.code===code)
        assert.ok(item.prepared && item.id===m.id && m.code===code && item.engine===m.engine)
        assert.equal(await hash(join(base,'index.html')),m.sourceSHA256)
        assert.equal(await hash(join(base,'film.mp4')),m.sha256)
        assert.equal(await hash(join(base,'captions.vtt')),m.captionsSHA256)
        assert.equal(await hash(join(base,'TIMELINE.md')),m.timelineSHA256)
        const previous=repeat?undefined:await json(proof).catch(()=>null)
        if(previous?.sha256===m.sha256 && previous?.sourceSHA256===m.sourceSHA256) {ok++;continue}
        const opus=m.family==='opuscar',style=m.id.split('.')[1]
        const t=motionTemplates.find(t=>t.id===style)
        project=opus?await opuscarFilmSetup(actor,dir,{style,language:'zh'}):await prepareMotionProject(actor,dir,t)
        if(!opus)await verifyMotionProject(dir,{project:project.project,scope:'motion',style})
        const path=join(dir,project.dir)
        const guides=[]
        if(repeat){
          for(const entry of [...new Set([...project.guides,...(opus?[]:[project.skill,project.brief]),...(project.rendering?[project.rendering]:[])])]){
            guides.push({path:entry.slice(project.dir.length+1),sha256:await hash(join(dir,entry))})
          }
          assert.deepEqual(guides,item.documents)
        }
        for(const name of ['index.html','TIMELINE.md','captions.vtt','film.mp4']){
          await writeFile(join(path,name==='film.mp4'?'output.mp4':name),await readFile(join(base,name)))
        }
        const opts={project:project.project,style,title:m.title,filmPath:'output.mp4',captionsPath:'captions.vtt',
          duration:m.duration,width:m.width,height:m.height,fps:24,hasAudio:true}
        const send=options=>opus?deliverOpuscarFilm(actor,dir,options):deliverMotionFilm(actor,dir,options,t,'motion')
        const checks=[]
        if(['T001','T109','T166','T553'].includes(code)){
          await assert.rejects(()=>send({...opts,hasAudio:false}));checks.push('wrong-audio-rejected')
          await assert.rejects(()=>send({...opts,duration:m.duration+1}));checks.push('wrong-duration-rejected')
        }
        // Local safety transport only accepts the exact two already-verified fixture files.
        // Missing transport must fail closed and remove a rejected output.
        if(['T001','T553'].includes(code)){
          delete globalThis[Symbol.for('fari.studio.contentSafety')]
          await assert.rejects(()=>send(opts),e=>e.studioSafety===true)
          await assert.rejects(()=>readFile(join(path,'output.mp4')),e=>e.code==='ENOENT')
          await writeFile(join(path,'output.mp4'),await readFile(join(base,'film.mp4')))
          checks.push('missing-safety-rejected-and-removed')
        }
        const reviewed=[]
        globalThis[Symbol.for('fari.studio.contentSafety')]=async (phase,kind,bytes)=>{
          const expected=kind==='video'?m.sha256:kind==='text'?m.captionsSHA256:null
          if(phase!=='output'||!expected||expected!==createHash('sha256').update(bytes).digest('hex'))
            throw Error('STUDIO_CONTENT_BLOCKED')
          reviewed.push(kind)
        }
        let receipt
        for(let retry=0;;retry++){
          reviewed.length=0
          try {receipt=await send(opts);break}
          catch(e){
            // APFS metadata updates can invalidate an in-flight delivery. Reopen
            // and retry only after rechecking the entire file and current source.
            if(!e.message.includes('成片文件在校验期间更新') || retry===2)throw e
            await Bun.sleep(250)
            assert.equal(await hash(join(path,'output.mp4')),m.sha256)
            assert.equal(await hash(join(path,'index.html')),m.sourceSHA256)
            checks.push('revalidated-after-modification')
          }
        }
        assert.deepEqual(reviewed,['video','text'])
        assert.equal(receipt.style,style)
        assert.equal(receipt.withAudio,true)
        assert.equal(await hash(join(dir,receipt.video)),m.sha256)
        assert.equal(await hash(join(dir,receipt.captions)),m.captionsSHA256)
        assert.equal(receipt.video,project.dir+'/film.mp4')
        await writeFile(proof,JSON.stringify({code,id:m.id,sha256:m.sha256,sourceSHA256:m.sourceSHA256,checks,
          ...(repeat?{guides}:{}),reviewed,reviewTransport:"local-hash-allowlist",localOnly:true,providerRun:false,workspaceRemoved:true,receipt},null,1)+'\n')
        console.log(code,'verified')
        ok++
      }catch(e){
        errors++;console.error(code,e.message.slice(0,200))
        if(errors>3&&ok===0)break
      }finally{if(project)await rm(join(dir,project.dir),{recursive:true,force:true})}
    }
  })
}finally{worker.release();await rm(data,{recursive:true,force:true})}
console.log({ok,errors,total:codes.length})
if(errors || !codes.length)process.exitCode=1
