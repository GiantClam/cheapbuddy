import {startFixtureWorker} from '../fixture-worker.mjs'
import {planAccountFfmpeg,ffmpegSequence} from '../fari/services/web/toonflow/account-ffmpeg-protocol.mjs'
import {execFileSync} from 'node:child_process'
import {readFileSync,mkdirSync,writeFileSync} from 'node:fs'
import {resolve,join} from 'node:path'
import {randomUUID,createHash} from 'node:crypto'
const root=resolve('.local'),owner=randomUUID(),prefix=randomUUID()
const output=resolve('test-results/studio/media')
mkdirSync(output,{recursive:true})
const result=await Bun.build({entrypoints:['studio/checks/media-browser.ts'],target:'browser',
  plugins:[{name:'presentation-only',setup(build){
    build.onLoad({filter:/\.vue$/},()=>({contents:'export default {}',loader:'js'}))
    build.onLoad({filter:/\/nodes\/.*\.ts$/},({path})=>({loader:'ts',contents:readFileSync(path,'utf8')
      .replace(/import \{([^}]+)\} from "@tabler\/icons-vue";/g,(_,names)=>'const '+names.split(',').map(name=>name.trim()+'=null').join(',')+';')
      .replace(/import \{ markMessages \} from "@toonflow\/i18n\/vue";/g,'const markMessages=x=>x;')}))
  }}]})
if(!result.success){console.log(result.logs.slice(0,5));process.exit(1)}
const script=await result.outputs[0].text()
const workspace=new Map()
const bin=name=>join(root,'bin',name)
function make(name,...args){
  const data=execFileSync(bin('ffmpeg'),['-v','error','-nostdin',...args,'pipe:1'],{maxBuffer:10<<20})
  workspace.set('assets/'+name,data)
}
for(const [i,color] of ['red','blue'].entries()){
  make(color+'.png','-f','lavfi','-i','color='+color+':s=320x180','-frames:v','1','-c:v','png','-f','image2pipe')
  const sound='sine=frequency='+(440+220*i)+':sample_rate=48000:duration=4'
  make(i?'b.wav':'a.wav','-f','lavfi','-i',sound,'-f','wav')
  make(i?'v2.mp4':'v.mp4','-f','lavfi','-i','testsrc2=s=320x180:r=25','-f','lavfi','-i',sound,'-t','4','-c:v','libx264','-threads','1','-c:a','aac','-movflags','frag_keyframe+empty_moov','-f','mp4')
}
workspace.set('assets/text.srt',Buffer.from('1\n00:00:00,100 --> 00:00:01,500\nShot one\n\n2\n00:00:01,600 --> 00:00:03,000\nShot two\n'))
const w=await startFixtureWorker(join(root,'runtime'))
const server=Bun.serve({hostname:'127.0.0.1',port:0,async fetch(req){
  const url=new URL(req.url)
  if(req.headers.get('host')!=='127.0.0.1:'+server.port||!req.headers.get('x-check')||req.headers.get('x-check')!==prefix)return new Response(null,{status:403})
  if(url.pathname==='/')return new Response('<!DOCTYPE html><html data-fari-shared-studio="1"><meta charset="utf-8"><script type="module" src="/test.js"></script></html>',{headers:{'content-type':'text/html'}})
  if(url.pathname==='/test.js')return new Response(script,{headers:{'content-type':'text/javascript; charset=utf-8'}})
  if(url.pathname==='/files'){
    const key=url.searchParams.get('key')
    if(req.method==='GET')return new Response(workspace.get(key),{status:workspace.has(key)?200:404})
    if(!/^assets\/m[0-9]+\//.test(key))return new Response(null,{status:403})
    if(req.method==='PUT')workspace.set(key,Buffer.from(await req.arrayBuffer()))
    if(req.method==='DELETE')workspace.delete(key)
    return new Response(null,{status:204})
  }
  if(url.pathname==='/verify'){
    const results=[]
    for(const {path} of await req.json()){
      const data=workspace.get(path)
      if(!data?.length)return new Response(null,{status:422})
      const file=join(output,path.replaceAll('/','-'))
      if(!/^assets\/m[0-9]+\/[\w.-]+$/.test(path))return new Response(null,{status:403})
      writeFileSync(file,data)
      const probe=JSON.parse(execFileSync(bin('ffprobe'),['-v','error','-of','json','-show_entries','stream=codec_name,width,height:format=duration',file],{encoding:'utf8'}))
      if(!probe.streams?.length)return new Response(null,{status:422})
      results.push({path,bytes:data.length,sha256:createHash('sha256').update(data).digest('hex'),...probe})
    }
    return Response.json(results)
  }
  if(url.pathname!=='/api/ffmpeg/execute')return new Response(null,{status:404})
  const body=await req.json()
  if(['prepare','cancel'].includes(body.operation.method))return Response.json({code:200})
  try{
    const {command,inputs}=planAccountFfmpeg(body)
    const files=inputs.flatMap(path=>ffmpegSequence(path)?.filter(name=>workspace.has(name))??[path]).map(path=>{
      if(!workspace.has(path))throw Error('No input in workspace')
      return {path,bytes:workspace.get(path)}
    })
    const {fields,files:created}=await w.bridge.runFfmpeg(owner,command,files,req.signal)
    for(const file of created)workspace.set(file.path,file.bytes)
    const events=[...(fields.analysis??[]).map(line=>({event:'stderr',args:[line]})),fields.event]
    return new Response(events.map(event=>'data: '+JSON.stringify(event)+'\n\n').join(''),{headers:{'content-type':'text/event-stream'}})
  }catch(e){return Response.json({message:e.message},{status:422})}
}})
console.log('READY',server.port,prefix)
process.on('SIGTERM',()=>{server.stop(true);w.release();process.exit()})
