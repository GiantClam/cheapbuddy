// Local read-only compatibility check. No creation, quote, vendor transport,
// reservation, release, settlement or RTC connection is permitted by this test.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash,randomBytes,randomUUID} from 'node:crypto'
import {mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises'
import {resolve,join} from 'node:path'
import {installProduction} from './runtime.mjs'
import {createAdventureTravel} from '../fari/services/web/toonflow/happyoyster-adventure.mjs'

async function setup(t) {
  const base=resolve(import.meta.dirname,'../../test-results/bridge/round3')
  await mkdir(base,{recursive:true})
  const home=await mkdtemp(join(base,'world-readonly-'))
  const folder=join(home,'happyOysterAdventure')
  await mkdir(folder)
  const key=Symbol.for('fari.studio.adventure')
  const old=globalThis[key]
  const input={userId:randomUUID(),directory:'local-project',worldTaskId:randomUUID(),
    world:{id:'enc_'+randomUUID(),apiKey:'sk-'+randomUUID()},id:randomUUID()}
  const scope=createHash('sha256').update(JSON.stringify([input.userId,input.directory,input.worldTaskId,input.world.id])).digest('hex')
  const file=join(folder,scope+'.json')
  const visit='trvl_'+randomUUID()
  const timeline={operations:[],money:[],clock:10000}
  const billing=new Proxy({},{get:(_target,method)=>()=>{
    timeline.money.push(String(method))
    assert.fail('No money operations allowed in a read-only check')
  }})
  const travel=createAdventureTravel({directory:home,billing,quoteSecret:randomBytes(32).toString('hex'),now:()=>timeline.clock,
    fetch:async(url,init)=>{
      const operation=url.pathname.split('/').pop()
      timeline.operations.push(operation)
      const data={encryptedTravelId:visit}
      if(operation==='status')data.status='running'
      else if(operation==='end'){
        assert.equal(init.method,'POST')
        assert.deepEqual(JSON.parse(init.body),{encryptedTravelId:visit})
        data.status='completed'
      }else if(operation==='artifacts')data.video={original:{status:'ready',durationSec:timeline.seconds}}
      else assert.fail('Unexpected remote operation')
      return Response.json({code:0,data})
    }})
  globalThis[key]=travel
  const bridge=installProduction({gateway:{},base:'http://127.0.0.1:7777',request:async()=>assert.fail('Unexpected Studio request')})
  const write=async(state,fields={})=>writeFile(file,JSON.stringify({sessions:[{
    id:input.id,travelId:visit,userId:input.userId,maximumSeconds:60,state,...fields
  }]}))
  t.after(async()=>{
    bridge.uninstall()
    if(old)globalThis[key]=old
    else delete globalThis[key]
    await rm(home,{recursive:true,force:true})
    assert.deepEqual(timeline.money,[])
  })
  return {svc:globalThis[key],input,file,timeline,write}
}

test('Q15 · local completed world can only replay its recorded duration at service level',async t=>{
  const {svc,input,file,timeline,write}=await setup(t)
  for(const maximumSeconds of [60,90,120]){
    for(const action of ['quote','start']){
      assert.throws(()=>svc[action]({...input,maximumSeconds}),{status:403,code:'MEDIA_BRIDGE_REQUIRED'})
    }
  }
  await write('settled',{seconds:12,status:'completed'})
  const before=await readFile(file)
  for(const end of [false,true,true,false]){
    const answer=await svc.refresh({...input,streamStatus:'PLAYING',durationSeconds:59},end)
    assert.deepEqual(answer,{id:input.id,state:'settled',maximumSeconds:60,travelStatus:'completed',durationSeconds:12})
  }
  for(const patch of [{id:randomUUID()},{worldTaskId:randomUUID()},{userId:randomUUID()},{directory:'other-project'},
    {world:{...input.world,id:'enc_'+randomUUID()}}]){
    for(const end of [false,true])await assert.rejects(svc.refresh({...input,...patch},end),{status:404})
  }
  assert.deepEqual(await readFile(file),before)
  await write('failed',{status:'failed'})
  const failed=await svc.refresh(input,true)
  assert.equal(failed.state,'failed')
  assert.ok(!('durationSeconds' in failed)&&!('credits' in failed)&&!('rtc' in failed))
  assert.deepEqual(timeline.operations,[])
})

test('Q15 · local end rejects an over-limit recording, partial timing stays unconfirmed without charging',async t=>{
  const {svc,input,file,timeline,write}=await setup(t)
  await write('active',{status:'running',streamSeen:true})
  timeline.seconds=61
  await assert.rejects(svc.refresh(input,true),{status:409})
  assert.deepEqual(timeline.operations,['status','end','artifacts'])
  assert.equal(JSON.parse(await readFile(file)).sessions[0].state,'finishing')
  for(const seconds of [-1,0.5,undefined]){
    timeline.seconds=seconds
    const result=await svc.refresh(input,true)
    assert.equal(result.state,'finishing')
    assert.ok(!('durationSeconds' in result)&&!('credits' in result)&&!('rtc' in result))
    const n=timeline.operations.length
    timeline.clock+=1999
    await svc.refresh(input,false)
    assert.equal(timeline.operations.length,n)
    timeline.clock+=1
    await svc.refresh(input,false)
    assert.equal(timeline.operations.length,n+1)
  }
  assert.equal(timeline.operations.filter(op=>op==='end').length,1)
  assert.ok(timeline.operations.slice(2).every(op=>op==='artifacts'))
})
