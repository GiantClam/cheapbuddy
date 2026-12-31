import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {installProduction} from './runtime.mjs'

// Bun only. No HTTP allowed, including loopback. Load the pinned overlay's
// real TypeScript media provider loader in an empty temporary Studio home.
const home=mkdtempSync(join(import.meta.dirname,'../../test-results/bridge/provider-'))
process.env.TOONFLOW_DATA_DIR=home
const base='http://127.0.0.1:1'
const models=['gpt-image-2.5','gpt-image-2.6','MiniMax-H3']
const profile={userId:1,groupId:2,keyId:3,projectId:randomUUID(),mediaModels:models}
let action,dispatch=0
const request=async (path,init={})=>{
  if (path==='/identity') return Response.json(profile)
  if (path==='/quotes') {
    const body=JSON.parse(init.body)
    action={id:body.operationId,quoteId:randomUUID(),model:body.model}
    return Response.json({quote:{...body,quoteId:action.quoteId,amount:0.1,quota:100,
      expiresAt:new Date(Date.now()+30000).toISOString()}})
  }
  if (path==='/tasks'&&init.method==='POST') {
    assert.deepEqual(JSON.parse(init.body),{quoteId:action.quoteId,amount:0.1,approved:true})
    dispatch++
    action.billing='settled'
    action.status='succeeded'
    return Response.json({task:action})
  }
  if (path==='/tasks/'+action.id) return action.billing
    ? Response.json({task:{...action,actual:0.09,quotaPerUSD:1000,quota:100}})
    : new Response(null,{status:404})
  if (path==='/tasks/'+action.id+'/content') {
    const mime=action.model===models[2]?'video/mp4':'image/png'
    return new Response(Uint8Array.of(1,2,3),{headers:{'content-type':mime}})
  }
  throw Error('Unexpected request')
}
globalThis.fetch=Object.assign(async(url,init)=>{
  assert.equal(new URL(url).origin,base)
  return request(new URL(url).pathname,init)
},{preconnect(){throw Error('No connections allowed')}})
try {
  const {loadMediaProviderSource}=await import('../../.local/runtime/apps/server/src/utils/media/provider.ts')
  const {imageGenerationSchema,videoGenerationSchema}=await import('../../.local/runtime/apps/server/src/utils/media/schemas.ts')
  const gateway={catalog:async()=>[]}
  const integration=installProduction({gateway,request,getUserId:async()=>profile.userId,base})
  for (const [index,id] of models.entries()) {
    const video=id===models[2], type=video?'video':'image'
    const actor={id:randomUUID(),role:'user'}
    const schema=video?videoGenerationSchema:imageGenerationSchema
    const payload=schema.parse({modelId:id,providerId:'multiTenant',prompt:'线稿',
      ...(video?{duration:6,resolution:'768P',ratio:'16:9',mode:'text'}:{size:'1024x1024',ratio:'1:1'})})
    const args=[type,'multiTenant',id]
    const {amount,revision}=await gateway.quoteRequest(...args,payload)
    const snapshot=await gateway.capture(...args,payload)
    const context={actor,requestId:randomUUID(),payload,creditLimit:{maximum:Number(amount),revision}}
    const charge=await gateway.reserveSnapshot(...args,snapshot,payload,context)
    assert.equal((await gateway.getCharge(charge,actor.id)).status,'reserved')
    assert.equal(dispatch,index)
    const {upstream}=await gateway.resolve(...args,snapshot,payload)
    let checkpoint
    const provider=await loadMediaProviderSource(upstream.source,upstream.config,undefined,undefined,home,
      async data=>{checkpoint=data})
    const generate=video?provider.generateVideo:provider.generateImage
    const files=await generate({model:id,prompt:payload.prompt})
    assert.equal(files[0].mediaType,type)
    assert.equal(files[0].data.byteLength,3)
    assert.equal(checkpoint.operationId,action.id)
    await provider.resumeTask(checkpoint)
    assert.equal(dispatch,index+1)
    assert.equal((await gateway.finalize(charge,actor.id)).amount,'90')
    console.log('PASS',id,'Studio schema -> quote -> approved snapshot -> original Bun VM -> result -> resume -> settled')
  }
  integration.uninstall()
} finally {rmSync(home,{recursive:true,force:true})}
process.exit(0)
