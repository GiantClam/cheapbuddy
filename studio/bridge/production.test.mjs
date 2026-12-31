import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {intents,quickCategory,quickWorkflows,supports} from '../fari/services/web/toonflow/deploy/modes/ui/quickMedia.ts'
import {legacyStudioMediaProposal,studioMediaProposalNames,studioMediaProposalRecord,
  studioAdvertisedMediaTools,studioMediaProposalReplay} from '../fari/services/web/toonflow/deploy/modes/kernel/studioMediaProposalTools.ts'
import {installProduction} from './runtime.mjs'
import {inputSlots,approvedContent,referenceModes} from './references.mjs'
import {research,sourceEvidence,canResearch,publicQuery,textControls} from './search.mjs'

test('A10 · all original split proposals preserve matched receipts and reject orphaned or mismatched deliveries',()=>{
  const names=Object.values(studioMediaProposalNames),legacy=legacyStudioMediaProposal
  const original={name:legacy,args:{kind:'video'}}
  assert.equal(studioMediaProposalRecord(original),original)
  assert.equal(names.length,5)
  const tools=[original,...names.map(name=>({name}))]
  assert.deepEqual(studioAdvertisedMediaTools(tools).map(t=>t.name),names)
  for(const [index,name] of names.entries()){
    const args={kind:['image','video','video','audio','world'][index]}
    const record=studioMediaProposalRecord({name,args})
    assert.equal(record.name,legacy)
    assert.equal(record.args.kind,args.kind)
    assert.equal(!!record.studioSingleShot,index===1)
    const turn={role:'assistant',content:[{type:'toolCall',id:'1',name}]}
    const receipt={role:'toolResult',toolName:name,toolCallId:'1',isError:false,details:{kind:args.kind}}
    const matches=studioMediaProposalReplay([turn,receipt])
    assert.deepEqual(matches,[turn,receipt])
    for(const invalid of [[receipt],[turn,{...receipt,toolName:legacy}]]){
      const result=studioMediaProposalReplay(invalid).at(-1)
      assert.ok(result.isError&&!result.details)
    }
  }
})
const allowed=new Set(['text','singleImage','startEndRequired','endFrameOptional','startFrameOptional','references'])
for(const [i,mode] of intents.entries()){
  const number='I'+String(i+1).padStart(3,'0')
  test('A10 · '+number+' '+mode+' · native support set and missing provider rejected before price',async()=>{
    const gateway={},calls=[]
    const ids=['gpt-image-2.5','gpt-image-2.6','MiniMax-H3']
    const bridge=installProduction({gateway,base:'http://127.0.0.1:7777',request:async path=>{
      calls.push(path)
      assert.equal(path,'/identity')
      return Response.json({userId:1,keyId:11,groupId:1,mediaModels:[...ids,'legacy-unpriced']})
    }})
    try{
      const models=await gateway.catalog(['image','video','imageTool','audio','3d','world','transcription','lyrics'])
      assert.deepEqual(models.map(m=>m.modelId),ids)
      const categories=Object.keys(quickWorkflows).filter(key=>Object.values(quickWorkflows[key]).flat().includes(mode))
      assert.ok(categories.length>0)
      const selected=models.filter(m=>categories.includes(quickCategory(m.type))&&supports(m,mode)).map(m=>m.modelId)
      assert.deepEqual(selected,mode==='text'?ids:allowed.has(mode)?['MiniMax-H3']:[])
      for(const category of categories){
        const kind=({world:'world',imageTool:'imageTool',transcribe:'transcription',lyrics:'lyrics'})[mode]??category
        const unpriced=[kind,'multiTenant','legacy-unpriced',{mode,modelId:'legacy-unpriced',providerId:'multiTenant',prompt:'local'}]
        await assert.rejects(gateway.quoteRequest(...unpriced),/MEDIA_MODEL_UNAVAILABLE/)
        await assert.rejects(gateway.capture(...unpriced),/MEDIA_MODEL_UNAVAILABLE/)
      }
      assert.ok(calls.every(p=>p==='/identity'))
    }finally{bridge.uninstall()}
  })
}
test('A10 · H3 unsafe paths, missing frames, mixed references and excessive slots fail before reading project data',()=>{
  const image={path:'assets/lamp.png',mimeType:'image/png'}
  const mode=referenceModes.find(Array.isArray)
  for(const item of [{mode:'startEndRequired',firstFrame:image},{mode:'singleImage',images:[]},
    {mode:'text',firstFrame:image},{mode,firstFrame:image,images:[image]},{mode,images:Array(10).fill(image)},
    ...['../lamp.png','assets/../lamp.png','/etc/example','https://example.org/a.png','data:image/png;base64,'].map(path=>({mode,images:[{...image,path}]}))]){
    assert.throws(()=>inputSlots(item),/MEDIA_OPTION_UNAVAILABLE/)
  }
})
test('A10 · changed reference after quotation, no upload and no dispatch',async()=>{
  const pin={version:createHash('sha256').update('A').digest('hex'),mimeType:'image/png',size:1,kind:'image',role:'first_frame'}
  const files=[{mimeType:'image/png',data:Buffer.from('B').toString('base64')}]
  const fetch=()=>assert.fail('Unexpected media upload')
  await assert.rejects(approvedContent({internal:true,fetch},{},[pin],files),/ASSET_CHANGED/)
  await assert.rejects(approvedContent({internal:false,fetch},{},[pin],files),/REVIEWED_INPUT_REQUIRED/)
})
const publicText='月球公转周期'
const base={webSearch:true,tools:true,protocol:'chat',inputPerMillion:1,outputPerMillion:1,label:'local',id:'web'}
test('A06 · only plain public phrases on the current turn and declared parameters',()=>{
  assert.equal(publicQuery(publicText,'联网查询'+publicText),publicText)
  for(const prompt of ['不要联网','不联网','请离线处理','no web search','禁止检索','offline'])
    assert.throws(()=>publicQuery(publicText,prompt+' '+publicText,'on'))
  for(const q of ['密钥 123123','内部资料','个人文件.pdf','a@example.org','file:///etc/hosts','https://localhost','密码','私有项目'])
    assert.throws(()=>publicQuery(q,'联网查询 '+q))
  assert.throws(()=>publicQuery('往期项目代号','联网查询'+publicText))
  assert.throws(()=>publicQuery(publicText,'联网查询'+publicText,'off'))
  assert.equal(canResearch({...base,allowedTools:[]}),false)
  assert.equal(canResearch({...base,outputPerMillion:undefined}),false)
  const controls=textControls({...base,parameters:['temperature','tool_choice','max_tokens'],maxOutputTokens:1024},2048)
  assert.equal(controls.studioAtlas.maxOutputTokens,1024)
  assert.deepEqual(controls.studioAtlas.sampling,['temperature'])
  assert.deepEqual(controls.studioAtlas.outputModes,[])
})
for(const protocol of ['chat','responses','messages'])test('A06 · '+protocol+' supplier evidence, model permission, missing sources, private content',async()=>{
  const raw={url:'https://sources.example.org/lunar',title:'Lunar'}
  const note={type:'url_citation',...raw}
  const body=protocol==='chat'?{choices:[{message:{content:'verified',annotations:[{type:'url_citation',url_citation:raw}]}}]}:
    protocol==='responses'?{output:[{type:'message',content:[{type:'output_text',text:'verified',annotations:[note]}]}]}:
    {content:[{type:'text',text:'verified',citations:[{type:'web_search_result_location',...raw}]}]}
  const calls=[],checks=[]
  const ctx={signal:AbortSignal.timeout(4000),owner:1,relayBase:'https://relay.test',internal:true,
    studioPolicy:async ({stage})=>{checks.push(stage);return {ok:true}},fetch:async(url,options)=>{
      calls.push(JSON.parse(options.body))
      assert.equal(options.redirect,'error')
      return Response.json(body)
    }}
  const auth={secret:'local-secret',routes:[{...base,protocol}]},terms={model:'web',query:publicText}
  assert.deepEqual(await research(ctx,auth,terms),{searched:true,model:'local',sources:[raw],summary:'verified'})
  assert.deepEqual(checks,['input','output'])
  assert.deepEqual((calls[0].messages??calls[0].input).filter(m=>m.role==='user'),[{role:'user',content:publicText}])
  assert.ok(!JSON.stringify(calls).includes(auth.secret))
  await assert.rejects(research(ctx,auth,{...terms,file:'secret'}))
  await assert.rejects(research({...ctx,internal:false},auth,terms))
  await assert.rejects(research(ctx,{...auth,routes:[]},terms))
  assert.equal(calls.length,1)
  const plain=JSON.parse(JSON.stringify(body).replace(raw.url,'http://localhost/private'))
  assert.equal(sourceEvidence(plain,{...base,protocol}).searched,false)
})

import {directorVoiceSlots} from '../fari/services/web/toonflow/deploy/modes/kernel/studioDirectorReview.ts'
test('P06 · inspect authorized dry voice metadata only, never a synthesis request',()=>{
  const now=Date.now(),projectId='project',fileId='recording',characterId='speaker',trackId='track:0'
  const consent={consentId:'local',consentRevision:1,fileId,fileVersion:1,subjectEntityId:characterId,
    scopeType:'project',scopeId:projectId,permittedPurposes:['voice_reference'],permittedRegionOrTrack:trackId,
    grantedAt:new Date(now-500).toISOString(),expiresAt:new Date(now+500).toISOString()}
  const voice={characterId,fileId,fileVersion:1,trackId,sourceKind:'authorized_clean_dry_voice',ready:true,consent}
  const slots=(...voices)=>directorVoiceSlots({projectId,voices},now)
  assert.equal(slots(voice).length,1)
  for(const bad of [{fileVersion:2},{subjectEntityId:'other'},{scopeId:'other'},{revokedAt:new Date(now).toISOString()},
    {permittedPurposes:['other']},{expiresAt:new Date(now).toISOString()},{scopeType:'account_explicit'}])
    assert.equal(slots({...voice,consent:{...consent,...bad}}),undefined)
  for(const bad of [{consent:null},{ready:false},{trackId:'track:1'},{sourceKind:'mixed_video_audio'},{sourceKind:'unverified_extract'}])
    assert.equal(slots({...voice,...bad}),undefined)
  assert.equal(slots(voice,voice),undefined)
})
test('P06 · unpriced world cannot start RTC or issue a quote, prior status and end remain available',()=>{
  const id=Symbol.for('fari.studio.adventure')
  const old=globalThis[id]
  const fixture=Object.freeze({quote:assert.fail,start:assert.fail,refresh:(_,end)=>end?'ended':'status'})
  globalThis[id]=fixture
  const bridge=installProduction({gateway:{},base:'http://127.0.0.1:7777',request:assert.fail})
  try{
    const world=globalThis[id]
    assert.throws(()=>world.quote({}),/MEDIA_BRIDGE_REQUIRED/)
    assert.throws(()=>world.start({}),/MEDIA_BRIDGE_REQUIRED/)
    assert.equal(world.refresh({}),'status')
    assert.equal(world.refresh({},true),'ended')
  }finally{bridge.uninstall();assert.equal(globalThis[id],fixture);if(old)globalThis[id]=old;else delete globalThis[id]}
})

import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import {stripTypeScriptTypes} from 'node:module'
import {adaptFilmResume} from './production-ui.mjs'
test('P07 · restore only the matching film route after reload and preserve explicit selections',()=>{
  const source=readFileSync(new URL('../fari/services/web/toonflow/deploy/modes/ui/FariStudioVideoSteps.vue',import.meta.url),'utf8')
  const patched=adaptFilmResume(source)
  assert.throws(()=>adaptFilmResume(''),/Unsupported/)
  assert.equal(patched.split('?? cbPriorFilmModel').length,2)
  assert.equal(patched.split(':requested-model="layoutModel ?? plan.requestedModel"').length,2)
  const snippet=patched.slice(patched.indexOf('const cbPriorFilmModel='),patched.indexOf('const activeLayout=computed('))
  const run={mediaType:'video',continuationOf:'source',session:'s1',turn:'t1',parameters:{modelId:'MiniMax-H3'}}
  function prior(...relatedRuns) {
    return runInNewContext(snippet+'\ncbPriorFilmModel',{computed:fn=>fn(),sourceId:{value:'source'},
      props:{session:'s1',turn:'t1',relatedRuns}})
  }
  assert.equal(prior(run,{...run,continuationStep:3}),'MiniMax-H3')
  assert.equal(prior(),undefined)
  for(const entry of [{session:'s2'},{turn:'t2'},{mediaType:'image'},{continuationOf:'other'},{parameters:{}}])
    assert.equal(prior({...run,...entry}),undefined)
  assert.equal(prior(run,{...run,parameters:{modelId:'other'}}),undefined)
  // The original message list receives an already session-scoped server
  // list and passes only rows for one turn and deliverable to the card.
  const brand=readFileSync(new URL('../fari/services/web/toonflow/deploy/brand-web.mjs',import.meta.url),'utf8')
  const select=stripTypeScriptTypes(brand.slice(brand.indexOf('const studioRunsByTurn ='),brand.indexOf('const studioScriptsByTurn ='))+
    brand.slice(brand.indexOf('function studioCardRuns('),brand.indexOf('function studioCardHasRuns(')))
  function restored(...rows){
    const matching=runInNewContext(select+'\nstudioCardRuns({turn:"t1"})',{
      computed:fn=>({value:fn()}),relatedStudioRuns:{value:rows},noRelatedRuns:[]})
    return prior(...matching)
  }
  assert.equal(restored({...run,session:undefined}),'MiniMax-H3')
  for(const entry of [{turn:null},{turn:undefined},{turn:''},{turn:'t2'},{proposalKey:'other'},{session:'s2'}])
    assert.equal(restored({...run,...entry}),undefined)
  assert.equal(restored({...run,session:undefined,continuationOf:'other'}),undefined)

})
