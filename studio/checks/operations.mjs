// Run from the staged server with Bun. Exercise native policies and graph compiler, not just labels.
import {mkdtemp,rm,mkdir,writeFile,readFile,copyFile,realpath} from 'node:fs/promises'
import {resolve,join} from 'node:path'
import {randomUUID} from 'node:crypto'
import assert from 'node:assert/strict'
import {Database} from 'bun:sqlite'
import {backgroundLedger} from '../bridge/background.mjs'
const root=resolve(import.meta.dirname,'../..')
const dir=await realpath(await mkdtemp(join(root,'.local/ops-')))
process.env.TOONFLOW_DATA_DIR=dir
const load=name=>import(join(root,'.local/runtime/apps/server/src/utils',name+'.ts'))
const ok=name=>console.log('PASS',name)
try{
  const {createStudioToolDiscovery,registerStudioConnector}=await load('kernel/studioToolDiscovery')
  const {studioChatToolChoices,studioSkillTurnSchema}=await load('workspace/studioChatToolCatalog')
  let turn='first',access=true
  const all=Array.from({length:16},(_,i)=>registerStudioConnector({name:'mcp_'+String(i).padStart(2,'0'),label:i<8?'audition':'framing',description:''},()=>i!==2||access))
  assert.equal(createStudioToolDiscovery(all.slice(1),()=>turn),undefined)
  const engine=createStudioToolDiscovery(all,()=>turn)
  const query=async query=>JSON.parse((await engine.tool.execute('id',{query})).content[0].text).tools
  assert.deepEqual(await query('audition'),all.slice(0,5).map(t=>t.name))
  assert.equal((await query('framing')).length,5)
  assert.deepEqual(all.filter(t=>engine.visible(t.name)).map(t=>t.name),[2,3,4,8,9,10,11,12].map(n=>all[n].name))
  access=false
  assert.equal(engine.required(),false)
  await assert.rejects(()=>query('framing'))
  turn='second'
  assert.equal(all.filter(t=>engine.visible(t.name)).length,0)
  const choices=Array.from({length:7},()=>({kind:'mcp',id:randomUUID()}))
  assert.ok(studioChatToolChoices.safeParse(choices.slice(0,6)).success)
  assert.ok(!studioChatToolChoices.safeParse(choices).success)
  const settings=id=>({id,params:{source:'composer'}})
  const personal=settings('personal.'+'a'.repeat(48)),purchased=settings('mkt.'+'b'.repeat(24))
  for(const single of [personal,purchased])assert.ok(studioSkillTurnSchema.safeParse({activeSkills:[single]}).success)
  assert.equal(studioSkillTurnSchema.safeParse({activeSkills:[personal,purchased]}).success,false)
  ok('15 / 16 connectors, 5 results, 8 retained, revocation, next turn, 6 / 7 choices and exclusive skill')
  const {studioWholeShotLayouts,validStudioFilmLayout,studioClipLayouts}=await load('workspace/studioFilmLayout')
  const layout=[...Array(12).fill(7),...Array(12).fill(8)]
  function timeline(seconds,shots=layout){
    return {seconds,scenes:shots.map((seconds,i)=>({seconds,action:'Scene '+(i+1)+' landscape shot.'}))}
  }
  assert.ok(validStudioFilmLayout(timeline(180),layout))
  assert.ok(!validStudioFilmLayout(timeline(175),Array(25).fill(7)))
  assert.ok(studioWholeShotLayouts(timeline(180),0))
  assert.ok(!studioWholeShotLayouts(timeline(181,layout.map((v,i)=>i?v:8)),0))
  assert.ok(!studioWholeShotLayouts(timeline(175,Array(25).fill(7)),0))
  assert.equal(studioClipLayouts(timeline(181),[4,5,6]).length,0)
  ok('24 scenes at 180 seconds accepted. 25 scenes or 181 seconds rejected before assembly')
  const {registerStudioProject}=await import(join(root,'.local/runtime/apps/server/src/routes/workspaces/fariStudioModes.ts'))
  const {runWithIdentity}=await load('multiTenant/context')
  const {getAccountStorageDirectory}=await load('workspace/index')
  const {compileCanvasActions,actionPreviewInput}=await load('workspace/studioCanvasActions')
  const {applyWorkspaceCanvasFields}=await load('workspace/studioUnifiedGraph')
  process.env.TOONFLOW_SHARED_INSTANCE_ID='d'.repeat(64)
  const actor={id:randomUUID(),role:'user',userName:'preview-test'}
  const directory=await mkdtemp(join(await getAccountStorageDirectory(actor,'workspaces'),'graph-'))
  const pid=registerStudioProject(actor.id,directory,{title:'Preview actions',mode:'canvas'}).id
  const context={owner:actor.id,project:pid,directory,resolveFile:path=>({directory,path:join(directory,path)})}
  await mkdir(join(directory,'assets'),{recursive:true})
  await copyFile(join(root,'test-results/studio/deterministic/stamp.png'),join(directory,'assets/stamp.png'))
  const samples=Array.from({length:4},()=>randomUUID())
  const labels=new Map(samples.map((id,i)=>[id,'Test '+i]))
  let revision=1,canvas={toonflowCanvas:true,viewport:{x:0,y:0,zoom:1},nodes:[],edges:[],zones:[]}
  const completed=new Set()
  await runWithIdentity(actor,async()=>{
    async function compile(...actions){
      const snapshot=structuredClone(canvas)
      const input=actionPreviewInput.parse({revision,actions})
      const plan=await compileCanvasActions(context,canvas,revision,randomUUID(),input,labels,()=>{})
      assert.deepEqual(canvas,snapshot)
      assert.ok(plan.fields.length)
      canvas=applyWorkspaceCanvasFields(canvas,plan.fields)
      revision++
      actions.forEach(a=>completed.add(a.op))
      return plan
    }
    await compile({op:'add_nodes',nodes:[{key:'first',text:'A',label:'Scene 1'},{key:'second',text:'B',label:'Scene 2'}]},
      {op:'connect_edges',links:[{from:{key:'first'},to:{key:'second'}}]},
      {op:'create_zone',key:'part',title:'Act I',members:[{key:'first'},{key:'second'}]})
    assert.equal(canvas.nodes.length,2)
    const [source,other]=canvas.nodes.map(n=>({id:n.id}))
    await compile({op:'update_zone',id:canvas.zones[0].id,title:'Act II',members:[source]},
      {op:'rename',node:other,label:'Close shot'},{op:'layout',nodes:[source,other],strategy:'row'})
    await compile({op:'pin_reference',key:'photo',path:'assets/stamp.png',label:'Stamp',role:'product'})
    const locked=canvas.nodes.find(n=>n.readOnly)
    await assert.rejects(()=>compile({op:'remove_nodes',nodes:[{id:locked.id}]}))
    await compile({op:'remove_nodes',nodes:[other]})
    const variants=await compile({op:'fanout_variants',models:samples,source,prompt:'Four views of the same box.'})
    assert.equal(variants.branches.length,4)
    assert.equal(completed.size,9)
    ok('9 native previews, original immutable, protected reference, four quoted candidates '+[...completed].join(', '))
  })
  const db=()=>new Database(join(dir,'budget.sqlite'),{create:true})
  const params={identity:async()=>({userId:1,groupId:4,keyId:22}),resume:async()=>true,enter:(_,fn)=>fn()}
  let storage=db(),gateway=backgroundLedger(storage,params)
  const grant={projectId:pid,taskId:randomUUID(),userId:actor.id,authorizationId:randomUUID()}
  await gateway.methods.authorizeAutomation(grant,{runLimit:1,totalLimit:2})
  function reserve(n){
    const requestId=randomUUID()
    gateway.reserve({userId:actor.id,requestId,route:{type:'text',salePrice:{currency:'USD',input:1,output:2}},maximumUsage:{input:n,output:0}})
    return requestId
  }
  const run=fn=>gateway.methods.withAutomation(grant,randomUUID(),fn)
  await run(async()=>{
    gateway.release(reserve(500000))
    const id=reserve(900000)
    assert.throws(()=>reserve(100001),{status:402})
    gateway.settle(id,{input:800000,output:0})
  })
  storage.close()
  storage=db();gateway=backgroundLedger(storage,params)
  await run(async()=>reserve(950000))
  await run(async()=>assert.throws(()=>reserve(250001),{status:402}))
  await gateway.methods.revokeAutomation(grant)
  await assert.rejects(()=>run(async()=>reserve(1)),{status:403})
  storage.close()
  ok('per-run and total USD thresholds, release, settlement, restart, unresolved reservation retained, revocation')
}finally{await rm(dir,{recursive:true,force:true})}
