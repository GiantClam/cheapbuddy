// Real native setup in an isolated account. Compare every identifier before
// exercising the browser worker. A prepared project is never labelled delivered.
import {startFixtureWorker} from '../fixture-worker.mjs'
import {mkdtemp,rm,readFile,writeFile,stat,realpath,readdir,mkdir} from 'node:fs/promises'
import assert from 'node:assert/strict'
import {resolve,join} from 'node:path'
import {randomUUID,createHash} from 'node:crypto'
const root=resolve(import.meta.dirname,'../..')
const runtime=join(root,'.local/runtime')
const out=join(root,'test-results/studio')
const data=await realpath(await mkdtemp(join(root,'.local/tcheck-')))
process.env.TOONFLOW_DATA_DIR=data
const load=path=>import(join(runtime,'apps/server/src',path))
const {registerStudioProject}=await load('routes/workspaces/fariStudioModes.ts')
const {runWithIdentity}=await load('utils/multiTenant/context.ts')
const {getAccountStorageDirectory}=await load('utils/workspace/index.ts')
const {motionTemplates,motionPrompt}=await load('utils/workspace/motion/catalog.mjs')
const {opuscarStyles,opuscarPrompt}=await load('utils/workspace/opuscar/catalog.mjs')
const {prepareMotionProject,verifyMotionProject,opuscarFilmSetup}=await load('utils/workspace/fariStudioOpuscarFilm.ts')
const spec=await readFile(join(root,'../openspec/changes/add-fari-text-chat/input/templates.md'),'utf8')
const key=new Map([...spec.matchAll(/^\| (T\d{3}) \| `([^`]+)`/gm)].map(m=>[m[2],m[1]]))
assert.equal(key.size,578)
process.env.TOONFLOW_SHARED_INSTANCE_ID='a'.repeat(64)
const actor={id:randomUUID(),role:'user',userName:'template-review'}
const dir=await mkdtemp(join(await getAccountStorageDirectory(actor,'workspaces'),'batch-'))
registerStudioProject(actor.id,dir,{title:'Template setup',mode:'canvas'})
const w=await startFixtureWorker(runtime)
globalThis[Symbol.for('fari.studio.accountMedia')]=w.bridge
const rows=[]
const hash=s=>createHash('sha256').update(s).digest('hex')
try{
  await runWithIdentity(actor,async()=>{
    const all=[...opuscarStyles,...motionTemplates]
    for(const t of all){
      const opus=!!t.slug,id=opus?'opuscar.'+t.slug:'motion.'+t.id,code=key.get(id)
      assert.ok(code,id)
      const row={code,id,family:opus?'opuscar':t.pack,engine:opus?'code':t.engine,prepared:false,delivered:false}
      rows.push(row)
      let project
      try{
        const prompts=['zh-CN','en'].map(lang=>opus?opuscarPrompt(t.slug,lang):motionPrompt(t.id,lang))
        assert.ok(prompts.every(prompt=>typeof prompt==='string'&&prompt.trim()))
        row.prompts=prompts.map(hash)
        project=opus?await opuscarFilmSetup(actor,dir,{style:t.slug,language:'zh'}):await prepareMotionProject(actor,dir,t)
        if(!opus)await verifyMotionProject(dir,{project:project.project,scope:'motion',style:t.id})
        const guides=[...new Set([...project.guides,...(opus?[]:[project.skill,project.brief]),...(project.rendering?[project.rendering]:[])])]
        assert.ok(guides.length)
        row.documents=[]
        for(const name of guides){
          const bytes=await readFile(join(dir,name))
          assert.ok(bytes.length>0)
          row.documents.push({path:name.slice(project.dir.length+1),sha256:hash(bytes)})
        }
        row.prepared=true
        row.issue=t.engine==='model'?'已建工程，须按模板确认实际模型、参考与费用后制作':'已建工程，需针对该风格制作和渲染独立作品并核验声音与交付'
      }catch(e){row.issue=e.message.split('\n')[0].slice(0,135);if(rows.length<5||rows.length===100)console.log(code,row.issue)}
      finally{if(project)await rm(join(dir,project.dir),{recursive:true,force:true})}
      if(rows.length%25===0||rows.length===all.length){
        await writeFile(join(out,'template-stage.json'),JSON.stringify(rows,null,1))
        console.log(rows.length,rows.filter(r=>r.prepared).length)
      }
    }
  })
  assert.equal(new Set(rows.map(r=>r.code)).size,578)
}finally{w.release();await rm(data,{recursive:true,force:true})}
