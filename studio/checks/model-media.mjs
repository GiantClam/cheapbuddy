// Use the upstream input schema over the private socket. No user media.
import {startFixtureWorker} from '../fixture-worker.mjs'
import {accountModelPlan,accountModelMedia,modelArtifactValid} from '../fari/services/web/toonflow/account-model-protocol.mjs'
import {resolve,join,basename} from 'node:path'
import {execFileSync} from 'node:child_process'
import {writeFile,readFile,mkdir} from 'node:fs/promises'
import {randomUUID,createHash} from 'node:crypto'
import assert from 'node:assert/strict'
const root=resolve('.local'),dest=resolve('test-results/studio/model-media')
await mkdir(dest,{recursive:true})
const w=await startFixtureWorker(join(root,'runtime'))
const owner=randomUUID()
const upstream=await readFile('studio/fari/services/web/toonflow/account-model-media.smoke.mjs','utf8')
const keys=[...upstream.matchAll(/^\s{4}(\w+): \['([\w.]+)',/gm)]
const area={x:10,y:35,width:80,height:50}
const settings={upscale:{scale:2},normalMap:{convention:'openGl',strength:1},lineArt:{ink:'black'},animeMask:{part:0},
  portraitMatting:{outputMode:'transparent'},restoreSubtitles:area,readSubtitles:area,trackTarget:area,repairBadFrame:{time:0.5},
  interpolate:{factor:2},reframe:{aspect:'square',smooth:50},blurBackground:{radius:6},tightenSpeech:{pauseMs:250},transcribe:{language:'en'}}
const ff=(...args)=>execFileSync(join(root,'bin/ffmpeg'),['-nostdin','-y','-v','error',...args])
const choose=process.argv.slice(2)
try{
  const clip=join(root,'model-test.mp4'),speech=join(root,'model-test.aiff')
  execFileSync('/usr/bin/say',['-v','Samantha','-o',speech,'Here is a short test. Check the timing of each sentence.'])
  ff('-f','lavfi','-i','testsrc2=size=320x240:rate=8','-t','1.5','-vf','drawbox=x=0:y=88:w=320:h=60:color=black:t=fill,drawtext=fontfile=/System/Library/Fonts/Helvetica.ttc:text=STUDIO TEST:fontsize=29:fontcolor=white:x=55:y=105','-c:v','libx264',clip)
  const inputs={image:{path:'sample.png',bytes:ff('-i',clip,'-frames:v','1','-c:v','png','-f','image2pipe','-')},
    video:{path:'sample.mp4',bytes:await readFile(clip)},
    audio:{path:'sample.ogg',bytes:ff('-i',speech,'-c:a','libopus','-f','ogg','-')}}
  let report={}
  if(choose.length)try{report=JSON.parse(await readFile(join(dest,'results.json'),'utf8'))}catch{}
  for(const [kind,items] of Object.entries(accountModelMedia)){
    for(const operation of Object.keys(items)){
      const name=kind+'.'+operation
      if(choose.length&&!choose.includes(name))continue
      const filename=keys.filter(k=>k[1]===operation).at(kind==='video'?-1:0)[2]
      let source=inputs[kind]
      if(kind==='video'&&operation==='upscale'){
        // Keep the CPU smoke test inside the same deadline as a real request.
        const small=join(root,'model-small.mp4')
        ff('-i',clip,'-vf','scale=96:72,fps=4','-t','1','-c:v','libx264',small)
        source={path:'small.mp4',bytes:await readFile(small)}
      }
      if(operation==='handPose'){
        const bytes=await readFile(join(root,'models/pointing_up.jpg'))
        assert.equal(createHash('sha256').update(bytes).digest('hex'),'ecf8ca2611d08fa25948a4fc10710af9120e88243a54da6356bacea17ff3e36e')
        source={path:'hand.jpg',bytes}
      }
      const output='assets/'+randomUUID()+'/'+filename
      const request={kind,source:source.path,output,options:{operation,...settings[operation]}}
      const plan=accountModelPlan(request)
      const row=report[name]={models:plan.models,outputs:[],passed:false}
      try{
        const files=await w.bridge.runModel(owner,'media',request,[source],AbortSignal.timeout(140000))
        assert.deepEqual(files.map(f=>f.path),plan.outputs)
        for(const f of files){
          assert.ok(modelArtifactValid(f.path,f.bytes))
          const local=name+'-'+basename(f.path),where=join(dest,local)
          await writeFile(where,f.bytes)
          const record={local,bytes:f.bytes.length,sha256:createHash('sha256').update(f.bytes).digest('hex')}
          if(/\.(vtt|srt)$/.test(local))assert.match(f.bytes.toString(),/-->/)
          else {
            record.streams=JSON.parse(execFileSync(join(root,'bin/ffprobe'),['-v','error','-show_entries','stream=codec_name,width,height,duration','-of','json',where])).streams
            assert.ok(record.streams.length>0)
          }
          row.outputs.push(record)
        }
        row.passed=true
        console.log('PASS',name)
      }catch(e){row.reason=e.message.slice(0,150);console.log('FAIL',name,row.reason)}
      await writeFile(join(dest,'results.json'),JSON.stringify(report,null,2))
    }
  }
  if(Object.values(report).some(r=>!r.passed))process.exitCode=1
}finally{w.release()}
