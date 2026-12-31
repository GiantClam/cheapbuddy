import assert from 'node:assert/strict'
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {installProduction} from '../bridge/runtime.mjs'
assert.equal(process.env.CB_TEST_FIXTURES,'local-only')
const out=join(import.meta.dirname,'../../test-results/studio/films')
const report=process.argv.includes('--verify')?join(out,'../models34'):join(out,'mock')
mkdirSync(report,{recursive:true})
const rows=JSON.parse(readFileSync(join(out,'../template-stage.json'))).filter(r=>r.engine==='model')
const ids=['gpt-image-2.5','gpt-image-2.6','MiniMax-H3'],gateway={},sent=[]
const bridge=installProduction({gateway,base:'http://127.0.0.1:1',request:async path=>{
  if(path==='/identity')return Response.json({userId:1,groupId:1,keyId:1,mediaModels:ids})
  sent.push(path)
  throw Error('Unexpected request')
}})
const summary=[]
try{
  for(const r of rows){
    const n=Number(r.code.slice(1)),blocked=[]
    const tools={directory:'local',cbOrigin:{project:'p',session:'x',user:{role:'user',entryId:'u',
      turn:{activeSkills:[{id:r.id,params:{source:'gallery'}}]}}}}
    async function expectBlocked(type,modelId,options,reason){
      const payload={modelId,providerId:'multiTenant',prompt:r.id,...options}
      await assert.rejects(gateway.quoteRequest(type,'multiTenant',modelId,payload,tools),new RegExp(reason))
      blocked.push({type,modelId,...options,reason})
    }
    if(r.family==='science3d'||[545,546,547].includes(n)){
      for(const id of ids.slice(0,2))await expectBlocked('image',id,{size:'2K',ratio:n<550?'9:16':'16:9'},'MEDIA_OPTION_UNAVAILABLE')
    }else if(r.family!=='stick'){
      for(const id of ids.slice(0,2))await expectBlocked('image',id,{ratio:r.family==='ecom'?'9:16':'16:9'},'MEDIA_OPTION_UNAVAILABLE')
    }
    if(r.family==='ecom'||[541,542,544].includes(n))
      await expectBlocked('video',ids[2],{mode:'text',ratio:'9:16',resolution:'768P',duration:15,generateAudio:true},'MEDIA_OPTION_UNAVAILABLE')
    if(r.family==='science3d')
      for(const id of ['Seedance 2.6','Veo','Kling'])await expectBlocked('video',id,{duration:6},'MEDIA_MODEL_UNAVAILABLE')
    if(r.family==='stick'||r.family==='factory'||r.family==='vox')
      await expectBlocked('audio',n===105?'Gemini Puck':'studio_plan_audio',{},'MEDIA_MODEL_UNAVAILABLE')
    summary.push({code:r.code,id:r.id,blocked})
  }
  assert.equal(rows.length,34)
  assert.equal(sent.length,0)
  writeFileSync(join(report,'blocked.json'),JSON.stringify(summary,null,1)+'\n')
  console.log('PASS',rows.length,'model templates',summary.reduce((n,r)=>n+r.blocked.length,0),'negative quotes, 0 requests beyond identity')
}finally{bridge.uninstall()}
