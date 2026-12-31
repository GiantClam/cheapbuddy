// Isolated, deterministic HTTP fixtures for studio/local.mjs. Never loaded by
// the bridge, the runtime adapter or a real account/relay integration.
import {crc32,deflateSync} from 'node:zlib'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {join} from 'node:path'
import {imageModel,videoModel,readJson} from './account.mjs'

export const mediaModels=['gpt-image-2.5','gpt-image-2.6'].map(id=>({id,type:'image',capabilities:['text_to_image','image_edit'],parameter_schema:{images:{maxItems:4}}}))
mediaModels.push({id:'MiniMax-H3',type:'video'})
const clips=new Map()
let receipts=new Map()
// Persist only synthetic provider receipts. Do not infer missing provider
// records from the execution journal, even when the latter says "settled".
export async function openFixtureReceipts(directory) {
  const {DatabaseSync}=await import('node:sqlite')
  const {mkdirSync,chmodSync}=await import('node:fs')
  mkdirSync(directory,{mode:0o700,recursive:true})
  const file=join(directory,'fixture-receipts.sqlite')
  const db=new DatabaseSync(file)
  chmodSync(file,0o600)
  db.exec('PRAGMA busy_timeout=1000; CREATE TABLE IF NOT EXISTS mock_receipts(id TEXT PRIMARY KEY, payload TEXT NOT NULL)')
  const read=db.prepare('SELECT payload FROM mock_receipts WHERE id=?')
  const create=db.prepare('INSERT INTO mock_receipts VALUES (?,?)')
  const update=db.prepare('UPDATE mock_receipts SET payload=? WHERE id=?')
  receipts={
    has:key=>Boolean(read.get(key)),
    get:key=>JSON.parse(read.get(key)?.payload??'null'),
    set:(key,record)=>create.run(key,JSON.stringify(record)),
    save:(key,record)=>update.run(JSON.stringify(record),key)
  }
  return ()=>db.close()
}
const sizes=new Map(Object.entries({'21:9':'1792x768','16:9':'1366x768','4:3':'1024x768','1:1':'768x768',
  '3:4':'768x1024','9:16':'768x1366'}))
const run=promisify(execFile)
async function clip(seconds,ratio) {
  const key=seconds+'/'+ratio
  if(!clips.has(key)) {
    const source='color=c=0x1f918c:s='+sizes.get(ratio)+':r=12:d='+seconds
    const result=await run(join(import.meta.dirname,'../../.local/bin/ffmpeg'),
      ['-hide_banner','-nostdin','-v','error','-f','lavfi','-i',source,'-an','-c:v','libx264','-preset','ultrafast',
        '-pix_fmt','yuv420p','-movflags','frag_keyframe+empty_moov+default_base_moof','-f','mp4','pipe:1'],
      {encoding:'buffer',timeout:15000,maxBuffer:1024*1024})
    clips.set(key,result.stdout)
  }
  return clips.get(key)
}
const scale=1000, units=1 // Synthetic test units only.
function chunk(name,data) {
  const full=Buffer.alloc(data.length+12)
  full.writeUInt32BE(data.length)
  full.write(name,4)
  data.copy(full,8)
  full.writeUInt32BE(crc32(full.subarray(4,-4)),full.length-4)
  return full
}
// A generated PNG test pattern, suitable for the original output validator.
export function testPattern(last=false) {
  const dimension=1024
  const raster=Buffer.alloc((dimension*3+1)*dimension)
  const palette=last ? [0x45234d,0xbe6485,0xfce9d4,0x93c5ff,0x71355d,0xf6a879]
    : [0x163034,0x47b7a9,0xf5f1df,0xf9ad58,0x39605f,0x85d8bf]
  for (let y=0;y<dimension;y++) {
    for (let x=0;x<dimension;x++) {
      const row=y*(dimension*3+1)+x*3+1
      const index=(x-512)**2+(y-512)**2<240**2?3:((x>>7)+2*(y>>7))%6
      raster.writeUIntBE(palette[index],row,3)
    }
  }
  const header=Buffer.alloc(13)
  header.writeUInt32BE(dimension)
  header.writeUInt32BE(dimension,4)
  header[8]=8;header[9]=2
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),
    chunk('IDAT',deflateSync(raster)),chunk('IEND',Buffer.alloc(0))]).toString('base64')
}
export function fixturePrice(searchParams){
  const model=searchParams.get('model'), n=Number(searchParams.get('n'))
  if(videoModel(model)){
    const seconds=Number(searchParams.get('seconds'))
    if(!Number.isInteger(seconds)||seconds<4||seconds>15)return {code:'BAD_DURATION'}
    return {model,cheapbuddy:{billing_mode:'paid',media_multiplier:1,quota_per_usd:scale,
      reservation:{basis:'requested_seconds',estimated_seconds:seconds,estimated_quota:seconds*units,
        estimated_amount_usd:seconds*units/scale}}}
  }
  if(!imageModel(model)||!Number.isInteger(n)||n<1||n>128)return {code:'BAD_QUOTE'}
  return {model,cheapbuddy:{billing_mode:'paid',media_multiplier:1,quota_per_usd:scale,
    reservation:{basis:'requested_images',estimated_images:n,estimated_quota:n*units,estimated_amount_usd:n*units/scale}}}
}
let pattern,lastPattern
export async function media(req,res) {
  const {pathname,searchParams}=new URL(req.url,'http://127.0.0.1')
  const send=(status,data)=>{
    res.writeHead(status,{'content-type':'application/json','cache-control':'no-store'})
    res.end(JSON.stringify(data))
    return true
  }
  const video=/^\/v1\/videos\/([a-f0-9-]{36})(\/content)?$/.exec(pathname)
  if (!video && !['/v1/pricing','/v1/images/generations','/v1/images/edits','/v1/videos'].includes(pathname))return false
  const owner=Number(req.headers.authorization?.match(/^Bearer local-only-user-(1|2|3|42|43)$/)?.[1])
  if (!owner || req.socket.remoteAddress!=='127.0.0.1')return send(403,{code:'LOCAL_FIXTURES_ONLY'})
  if (pathname==='/v1/pricing' && req.method==='GET') {
    const price=fixturePrice(searchParams)
    return send(price.code?400:200,price)
  }
  if (pathname==='/v1/videos' && req.method==='POST') {
    const id=req.headers['x-request-id']
    const {model,prompt,seconds,ratio,resolution}=await readJson(req)
    if(!/^[a-f0-9-]{36}$/.test(id)||id!==req.headers['idempotency-key']||!videoModel(model)||
      !prompt?.trim()||!Number.isInteger(seconds)||seconds<4||seconds>15||!sizes.has(ratio)||resolution!=='768P')
      return send(400,{code:'BAD_VIDEO'})
    if(receipts.has(id))return send(409,{code:'DUPLICATE'})
    const entry={userId:owner,keyId:owner,requestId:id,reservationId:id,model,seconds,ratio,
      quota:seconds*units,status:'reserved',upstream:id}
    receipts.set(id,entry)
    try {
      await clip(seconds,ratio)
      entry.status='submitted'
      receipts.save?.(id,entry)
    } catch {
      entry.status='released'
      entry.finalQuota=0
      receipts.save?.(id,entry)
      return send(422,{code:'CLIP_FAILED'})
    }
    return send(200,{id,status:'queued'})
  }
  if(video && req.method==='GET') {
    const [,id,resource]=video
    const record=receipts.get(id)
    if(!record||record.userId!==owner||!videoModel(record.model))return send(404,{code:'NOT_FOUND'})
    if(resource) {
      if(record.status!=='settled')return send(409,{code:'NOT_READY'})
      res.writeHead(200,{'content-type':'video/mp4','cache-control':'no-store'})
      res.end(await clip(record.seconds,record.ratio))
      return true
    }
    if(record.status==='submitted'){
      Object.assign(record,{status:'settled',finalQuota:record.quota,transactionId:'batch_image_capture:'+id})
      receipts.save?.(id,record)
    }
    return send(200,{id,status:record.status==='settled'?'completed':record.status==='released'?'failed':'queued'})
  }
  if(['/v1/images/generations','/v1/images/edits'].includes(pathname) && req.method==='POST') {
    const requestId=req.headers['x-request-id']
    let input
    if(pathname.endsWith('/edits')){
      const form=await new Request('http://127.0.0.1/',{method:'POST',headers:req.headers,body:req,duplex:'half'}).formData()
      const files=form.getAll('image[]')
      if(!files.length||files.length>4||files.some(f=>!f.size||!['image/png','image/jpeg','image/webp'].includes(f.type)))
        return send(400,{code:'BAD_ASSET'})
      input={model:form.get('model'),n:Number(form.get('n')),prompt:form.get('prompt')}
    }else input=await readJson(req)
    const {model,n,prompt}=input
    if(!/^[a-f0-9-]{36}$/.test(requestId) || requestId!==req.headers['idempotency-key'] || !imageModel(model) ||
      !Number.isInteger(n) || n<1 || n>128 || !prompt?.trim())return send(400,{code:'BAD_ORDER'})
    if(receipts.has(requestId))return send(409,{code:'DUPLICATE'})
    // Recipe steps may run in either order. Use the last-frame instruction
    // rather than a request counter, keeping all other test outputs stable.
    const last=pathname.endsWith('/edits')&&prompt.startsWith('Create a single last frame.')
    const image=last ? (lastPattern??=testPattern(true)) : (pattern??=testPattern())
    receipts.set(requestId,{userId:owner,keyId:owner,requestId,model,reservationId:requestId,transactionId:'batch_image_capture:'+requestId,finalQuota:n*units,status:'settled'})
    return send(200,{data:Array.from({length:n},()=>({b64_json:image}))})
  }
  return send(405,{code:'BAD_METHOD'})
}
export async function billingReceipt({userId,keyId,model,requestId}) {
  const row=receipts.get(requestId)
  if(row && row.userId===userId && row.keyId===keyId && row.model===model)return {...row}
}

// Explicit test utterances exercise the real tool parser and its inline card.
// Ordinary traffic, hidden tools and subsequent turns stay on the text fixture.
export function proposal(body,res) {
  if(body.web_search_options)return false
  const last=body.messages?.findLastIndex(m=>m.role==='user')
  if(!(last>=0)||body.messages.slice(last+1).some(m=>m.role==='tool'||m.tool_calls?.length))return false
  const input=JSON.stringify(body.messages[last].content)
  const kind=input.includes('CB_LOCAL_IMAGE_42')?'image':input.includes('CB_LOCAL_VIDEO_42')?'video':null
  const delegate=input.includes('CB_LOCAL_DIRECTOR_42')
  const search=input.includes('月球公转周期')&&input.includes('联网')
  if(!kind&&!delegate&&!search)return false
  const name=delegate?'delegateStudioWork':search?'searchStudioWeb':'studio_plan_'+kind
  if(!body.tools?.some(tool=>tool.function?.name===name))return false
  const args=delegate?{tasks:[{role:'director',task:'Check the continuity of a two-shot introduction.'}]}:search?{query:'月球公转周期'}:kind==='video'
    ? {prompt:'固定镜头，湖蓝色画面，无声，单一连续镜头。',output:{duration:4,ratio:'16:9',generateAudio:false}}
    : {prompt:'本地测试图案，方形构图，暖色圆形和蓝绿色色块。',output:{ratio:'1:1'}}
  const call={type:'function',id:'call_'+crypto.randomUUID().replaceAll('-',''),
    function:{name,arguments:JSON.stringify(args)}}
  const meta={id:'chatcmpl-'+crypto.randomUUID(),model:body.model,created:Math.floor(Date.now()/1000)}
  const usage={prompt_tokens:32,completion_tokens:17,total_tokens:49}
  if(!body.stream) {
    res.writeHead(200,{'content-type':'application/json','cache-control':'no-store'})
    res.end(JSON.stringify({...meta,object:'chat.completion',usage,
      choices:[{index:0,message:{role:'assistant',content:null,tool_calls:[call]},finish_reason:'tool_calls'}]}))
  }else{
    res.writeHead(200,{'content-type':'text/event-stream','cache-control':'no-store'})
    for(const delta of [{role:'assistant'},{tool_calls:[{index:0,...call}]},null]){
      const chunk={...meta,object:'chat.completion.chunk',
        choices:[{index:0,delta:delta??{},finish_reason:delta?null:'tool_calls'}],...(!delta&&{usage})}
      res.write('data: '+JSON.stringify(chunk)+'\n\n')
    }
    res.end('data: [DONE]\n\n')
  }
  return true
}
