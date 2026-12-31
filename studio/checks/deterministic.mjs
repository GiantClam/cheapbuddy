import {startFixtureWorker} from '../fixture-worker.mjs'
import {planDeterministicMedia} from '../fari/services/web/toonflow/account-ffmpeg-protocol.mjs'
import {execFileSync} from 'node:child_process'
import {mkdirSync,writeFileSync,readFileSync} from 'node:fs'
import {resolve,join} from 'node:path'
import {randomUUID,createHash} from 'node:crypto'
import assert from 'node:assert/strict'
const root=resolve('.local'),owner=randomUUID()
const out=resolve('test-results/studio/deterministic')
mkdirSync(out,{recursive:true})
const files=new Map()
function load(key,...args){
  const path=join(out,key)
  execFileSync(join(root,'bin/ffmpeg'),['-nostdin','-v','error','-y',...args,path])
  files.set(key,readFileSync(path))
}
for(const [key,pat] of [['v.mp4','testsrc2'],['u.mp4','color=red'],['z.mp4','color=blue']]){
  load(key,'-f','lavfi','-i',pat+(pat==='testsrc2'?'=':':')+'s=320x180:r=24','-f','lavfi','-i','sine=frequency=440:sample_rate=48000','-t','2','-c:v','libx264','-c:a','aac')
}
load('a.wav','-f','lavfi','-i','sine=frequency=330:duration=2')
load('still.png','-f','lavfi','-i','testsrc2=s=800x1600','-frames:v','1')
load('stamp.png','-f','lavfi','-i','color=blue:s=60x30','-frames:v','1')
files.set('subs.srt',Buffer.from('1\n00:00:00,100 --> 00:00:01,500\nAct 1\n'))
const jobs={trim:{startMs:100,endMs:1500},reframe:{aspect:'1:1',size:'720p'},mp4:{mode:'transcode'},
  mix:{audio:'a.wav',mode:'mix'},volume:{gainDb:-6},audio:{format:'wav'},subtitles:{captions:'subs.srt'},
  ecomImageQc:{input:'still.png',preset:'amazon_main'},pdpSlice:{input:'still.png',width:800,sliceHeight:800},
  hookMux:{body:'u.mp4',size:'720p'},hookMuxBatch:{hooks:['u.mp4','z.mp4'],size:'720p'},
  videoOverlay:{overlay:'stamp.png'},scienceHudOverlay:{hud:{title:'Frame',callouts:[{label:'A',targetX:.4,targetY:.6}]}}}
const w=await startFixtureWorker(join(root,'runtime')),report=[]
try{
  for(const [operation,args] of Object.entries(jobs)){
    const row={operation}
    report.push(row)
    try{
      assert.throws(()=>planDeterministicMedia({operation,...args,input:'../outside.mp4'}))
      row.badPathRejected=true
      const {command,inputs}=planDeterministicMedia({operation,input:'v.mp4',...args})
      const data=inputs.map(file=>({path:file.attachment,bytes:files.get(file.path)}))
      await assert.rejects(()=>w.bridge.runFfmpeg(owner,command,data,AbortSignal.abort()))
      row.cancelled=true
      const result=await w.bridge.runFfmpeg(owner,command,data,AbortSignal.timeout(60000))
      row.outputs=[]
      for(const file of result.files){
        const path=join(out,operation+'-'+file.path.split('/').at(-1))
        writeFileSync(path,file.bytes)
        const info=JSON.parse(execFileSync(join(root,'bin/ffprobe'),['-v','error','-of','json','-show_entries','stream=codec_name,codec_type,width,height:format=duration',path],{encoding:'utf8'}))
        assert.ok(info.streams.length)
        if(operation==='subtitles')assert.ok(info.streams.some(t=>t.codec_type==='subtitle'))
        row.outputs.push({path:path.split('/').at(-1),bytes:file.bytes.length,sha256:createHash('sha256').update(file.bytes).digest('hex'),...info})
      }
      assert.ok(row.outputs.length>0,JSON.stringify(result.fields).slice(0,200))
      if(['pdpSlice','hookMuxBatch'].includes(operation))assert.equal(row.outputs.length,2)
      row.ok=true
    }catch(e){row.issue=e.message.slice(0,170)}
    console.log(operation,row.issue??'OK')
    writeFileSync(out+'.json',JSON.stringify(report,null,2))
  }
}finally{w.release()}
if(report.some(r=>!r.ok))process.exitCode=1
