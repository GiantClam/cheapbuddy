import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {resolve} from 'node:path'
import {createAdmissions} from './admissions.mjs'
const setup=t=>{
  const dir=mkdtempSync(resolve('test-results/entry/drill-test-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  return dir
}
const pending={method:'POST',url:'/api/agent'}
function refusal(){
  return {
    writeHead(status){assert.equal(status,503)},
    end(payload){assert.equal(JSON.parse(payload).code,'STUDIO_DRAINING')}
  }
}
test('pausing outlives the process, protects current work and rejects new dispatch',async t=>{
  const dir=setup(t),producer=createAdmissions(dir),operator=createAdmissions(dir)
  const latch=Promise.withResolvers()
  const task=producer.run(pending,refusal(),()=>latch.promise)
  assert.deepEqual(operator.pause(),{paused:true,inFlight:1})
  assert.throws(()=>operator.resume(),/outstanding/)
  assert.equal(await createAdmissions(dir).run(pending,refusal(),()=>assert.fail('job admitted')),true)
  latch.resolve('receipt')
  assert.equal(await task,'receipt')
  assert.deepEqual(operator.status(),{paused:true,inFlight:0})
  assert.deepEqual(operator.resume(),{paused:false,inFlight:0})
  await assert.rejects(producer.run(pending,refusal(),()=>{throw Error('local fixture error')}))
  assert.deepEqual(operator.status(),{paused:false,inFlight:0})
})
test('existing reconciliation can continue. Purchases, new payouts, generation and edits remain paused',async t=>{
  const gate=createAdmissions(setup(t))
  gate.pause()
  const base='/chat/api/market/api/v1/'
  const blocked=['/api/agent','/api/faristudio/video-trim','/chat/api/bridge/tasks','/chat/api/bridge/chat',
    '/chat/api/bridge/quotes',base+'skill-orders',base+'creator/payouts']
  for(const url of blocked)assert.equal(await gate.run({method:'POST',url},refusal(),()=>assert.fail(url)),true)
  const recovery=['/api/agent/stop','/api/agent/answer','/chat/api/session','/chat/api/group',
    base+'admin/operations/production-reviews',base+'admin/skill-market/payouts/1/advance',
    base+'admin/skill-market/refunds/1/resolve',base+'skill-orders/1/refund-requests']
  for(const url of recovery)assert.equal(await gate.run({method:'POST',url},refusal(),()=>url),url)
  for(const url of ['/api/agent/get','/chat/api/bridge/tasks/1',base+'admin/skill-market/overview'])
    assert.equal(await gate.run({method:'GET',url},refusal(),()=>url),url)
})
