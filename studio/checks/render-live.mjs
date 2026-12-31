// Exercise the actual socket worker, browser and codec, independent of template labels.
import {startFixtureWorker} from '../fixture-worker.mjs'
import {resolve,join} from 'node:path'
import {execFileSync} from 'node:child_process'
import {writeFile} from 'node:fs/promises'
import {randomUUID} from 'node:crypto'
import assert from 'node:assert/strict'
const root=resolve('.local')
const w=await startFixtureWorker(join(root,'runtime'))
const owner=randomUUID(),projectDir=randomUUID()
const index={path:'index.html',bytes:Buffer.from(`<!doctype html><style>
html,body{margin:0;overflow:hidden}body{background:#07111f;color:#61e6ad;font:600 19px system-ui}main{padding:36px}i{position:absolute;width:18px;height:18px;border-radius:100%;background:#61e6ad;box-shadow:0 1px 12px #42f39b55}
</style><main>CheapBuddy · 03</main><i></i><script>
window.DUR=3;window.render=t=>{let s=t/3;let el=document.querySelector("i");el.style.left=(10+78*s)+"%";el.style.top=80-30*Math.abs(Math.sin(s*Math.PI*2))+"%"};window.READY=true
</script>`)}
async function run(step,args,files=[index]){
  const r=await w.bridge.runOpuscarStep(owner,{step,projectDir,args,files},AbortSignal.timeout(90000))
  assert.equal(r.exitCode,0,step+' '+r.outputTail.slice(-450))
  console.log('PASS',step,r.files.map(f=>f.path).join(', '))
  return r.files
}
try{
  await run('setup-deps',[],[])
  await run('animation-check',[],[])
  const stills=await run('animation-still',['0.4','1.2','0.4','--size','480x270'])
  const samples=stills.filter(f=>f.path.startsWith('stills/')).sort((a,b)=>a.path.localeCompare(b.path))
  assert.equal(samples.length,3)
  assert.ok(!samples[0].bytes.equals(samples[1].bytes)&&samples[0].bytes.equals(samples[2].bytes))
  const files=await run('animation-video',['--fps','24','--workers','2','--size','480x270'])
  const clip=files.find(f=>f.path==='out/video.mp4')
  const request={options:{source:clip.path},calls:[{method:'videoCodec',args:['libx264']},{method:'output',args:['film.mp4']}],operation:{method:'run',args:[]}}
  const [film]=await run('animation-encode',{request},[clip])
  const path=resolve('test-results/studio/worker-film.mp4')
  await writeFile(path,film.bytes)
  const actual=JSON.parse(execFileSync(join(root,'bin/ffprobe'),['-v','error','-show_streams','-of','json',path])).streams[0]
  assert.deepEqual([actual.codec_name,actual.width,actual.height,actual.nb_frames],['h264',480,270,'72'])
  console.log('PASS real 3s H264 at 24 fps with deterministic backward-seek samples')
}finally{w.release()}
