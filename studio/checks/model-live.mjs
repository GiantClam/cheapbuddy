import {startFixtureWorker} from '../fixture-worker.mjs'
import {accountModelIds} from '../fari/services/web/toonflow/account-model-protocol.mjs'
import {resolve,join} from 'node:path'
import {execFileSync} from 'node:child_process'
import {writeFile} from 'node:fs/promises'
import {randomUUID} from 'node:crypto'
import assert from 'node:assert/strict'
const root=resolve('.local')
const w=await startFixtureWorker(join(root,'runtime'))
const owner=randomUUID(),other=randomUUID()
try{
  const ids=await w.bridge.modelCatalog(owner)
  console.log('Model inventory:',ids.length,ids.join(', '))
  assert.ok(ids.includes('teed'))
  const original=execFileSync(join(root,'bin/ffmpeg'),['-loglevel','error','-nostdin','-f','lavfi','-i','testsrc2=s=320x240','-frames:v','1','-c:v','png','-f','image2pipe','-'])
  const output='assets/'+randomUUID()+'/lineArt.png'
  const run=(user,bytes,signal=AbortSignal.timeout(65000))=>w.bridge.runModel(user,'media',{kind:'image',source:'source.png',output,
    options:{operation:'lineArt',ink:'black'}},[{path:'source.png',bytes}],signal)
  await assert.rejects(()=>run(owner,Buffer.from('bad image')))
  const [result]=await run(other,original)
  assert.equal(result.path,output)
  assert.equal(result.bytes.readUInt32BE(0),0x89504e47)
  assert.ok(!result.bytes.equals(original))
  await writeFile('test-results/studio/model-line.png',result.bytes)
  console.log('PASS invalid input rejected, subsequent TEED line art inside worker:',result.bytes.length,'bytes')
  const c=new AbortController()
  c.abort()
  await assert.rejects(()=>run(other,original,c.signal))
  assert.deepEqual(new Set(ids),accountModelIds)
  console.log('PASS all declared model IDs discovered, aborted input rejected')
}finally{w.release()}
