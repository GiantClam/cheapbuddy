import {startFixtureWorker} from '../fixture-worker.mjs'
import {resolve,join} from 'node:path'
import {execFileSync} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {Readable} from 'node:stream'
import assert from 'node:assert/strict'
const root=resolve('.local')
const w=await startFixtureWorker(join(root,'runtime'))
const owner=randomUUID()
try{
  const bytes=execFileSync(join(root,'bin/ffmpeg'),['-nostdin','-v','error','-f','lavfi','-i','color=red:s=160x120:r=25','-t','2','-c:v','libx264','-movflags','empty_moov+frag_keyframe','-an','-f','mp4','-'])
  const source='assets/test.mp4'
  const file={path:source,bytes}
  const run=(calls,method='run')=>w.bridge.runFfmpeg(owner,{options:{source},calls,operation:{method,args:[]}},[file],AbortSignal.timeout(15000))
  const probe=await run([],'ffprobe')
  assert.equal(probe.fields.event.event,'result')
  const video=probe.fields.event.args[0].streams[0]
  assert.deepEqual([video.codec_name,video.width,video.height],['h264',160,120])
  console.log('PASS: restricted FFprobe reads a silent 160 × 120 H264 clip')
  const result=await run([{method:'videoCodec',args:['libx264']},{method:'output',args:['assets/result.mp4']}])
  assert.equal(result.fields.event.event,'end',JSON.stringify(result.fields.event))
  assert.ok(result.files[0].bytes.length>30)
  console.log('PASS: shared Unix socket worker returns a new MP4 file')
  const clip=await w.bridge.runVideo(owner,'trim',{source:Readable.from([bytes]),size:bytes.length,mimeType:'video/mp4',startMs:0,durationMs:1000})
  assert.ok(clip)
  console.log('PASS: one-second trim')
  const {loadAccountExtensionCatalog}=await import(join(root,'runtime/apps/server/src/utils/plugins/fariAccountExtensionCatalog.mjs'))
  const catalog=await loadAccountExtensionCatalog(w.catalog.path,w.catalog.trust)
  assert.equal(catalog.size,4)
  const tool=catalog.get('shotTimer@1.0.0')
  const job={kind:'tool',digest:tool.manifest.digest,source:await tool.read(),method:'describe',input:{},config:{},files:[]}
  const invoke=job=>w.bridge.runExtension(owner,job,AbortSignal.timeout(10000))
  const described=await invoke(job)
  assert.equal(described.value[0].name,'shotFrames')
  assert.equal((await invoke({...job,method:'call',input:{name:'shotFrames',arguments:{seconds:4,fps:25}}})).value.content[0].text,'100 frames')
  await assert.rejects(()=>invoke({...job,source:job.source+' '}))
  const skill=catalog.get('frame-counter@1.0.0')
  for(const {path:script,runtime} of skill.manifest.scripts){
    const test={kind:'skill',digest:skill.manifest.digest,bundle:(await skill.readBytes()).toString('base64'),method:'call',skill:{id:'frame-counter',format:'tar'},config:{},files:[],
      input:{runtime,script,args:['4','25'],outputs:['frames.txt']}}
    const run=await invoke(test)
    assert.equal(Buffer.from(run.value.outputs[0].base64,'base64').toString().trim(),'100')
    assert.equal((await invoke({...test,input:{...test.input,args:['4',';']}})).ok,false)
    console.log('PASS: '+runtime+' signed script, verified report and rejected invalid argument')
  }
  console.log('PASS: declarative extension catalog and signature')
}finally{w.release()}
