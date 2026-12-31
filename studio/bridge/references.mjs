// The Studio application owns project access, approval and safety review.
// The Relay accepts only the reviewed bytes, never a client-supplied URL.
import {createHash} from 'node:crypto'
import {check,readJson} from './account.mjs'
import {limits,inspectMedia} from './reference-validation.mjs'

const version=bytes=>createHash('sha256').update(bytes).digest('hex')
const modes=['imageReference:9','videoReference:3','audioReference:3']
export const referenceModes=['text','singleImage','startEndRequired','endFrameOptional','startFrameOptional',modes]
const validate=ok=>check(ok,422,'MEDIA_OPTION_UNAVAILABLE')
export function inputSlots(value) {
  const mode=value.mode??'text'
  const {images=[],videos=[],audios=[],firstFrame,lastFrame}=value
  validate([images,videos,audios].every(Array.isArray))
  const list=[]
  function add(ref,role) {
    const kind=role.startsWith('reference_')?role.slice(10):'image'
    validate(typeof ref?.path==='string' && ref.path.length>0 && ref.path.length<=2048 &&
      !/[\\:\x00-\x1f]/.test(ref.path) && !ref.path.split('/').some(c=>!c||c==='.'||c==='..') &&
      limits[kind].types.includes(ref.mimeType))
    list.push({role,path:ref.path,mimeType:ref.mimeType,kind})
  }
  if(Array.isArray(mode)){
    validate(JSON.stringify(mode)===JSON.stringify(modes) && !firstFrame && !lastFrame &&
      images.length<=9 && videos.length<=3 && audios.length<=3 && images.length+videos.length+audios.length)
    for(const ref of images)add(ref,'reference_image')
    for(const ref of videos)add(ref,'reference_video')
    for(const ref of audios)add(ref,'reference_audio')
  } else {
    validate(referenceModes.includes(mode)&&!videos.length&&!audios.length)
    if(mode==='singleImage') {
      validate(images.length===1 && !firstFrame && !lastFrame)
      add(images[0],'first_frame')
    } else {
      validate(!images.length)
      if(mode==='text')validate(!firstFrame&&!lastFrame)
      if(mode==='startEndRequired')validate(firstFrame&&lastFrame)
      if(mode==='endFrameOptional')validate(firstFrame)
      if(mode==='startFrameOptional')validate(!lastFrame)
      if(firstFrame)add(firstFrame,'first_frame')
      if(lastFrame)add(lastFrame,'last_frame')
    }
  }
  return list
}
const fileLimit=100*1024*1024 // The bridge's 140 MiB JSON transport includes base64 overhead.
function validateTotals(items) {
  let bytes=0
  const times={audio:0,video:0}
  for(const {kind,mimeType,size,seconds} of items){
    validate(limits[kind]?.types.includes(mimeType)&&Number.isSafeInteger(size)&&size>0&&size<=limits[kind].bytes)
    bytes+=size
    check(bytes<=fileLimit,413,'PAYLOAD_TOO_LARGE')
    if(kind!=='image'){
      validate(Number.isFinite(seconds)&&seconds>=2)
      times[kind]+=seconds
      validate(times[kind]<=15)
    }
  }
}
// Scope and file readers are passed directly by the pinned server, never
// deserialized from a user-supplied workspace path or media URL.
export async function pinInputs(slots,tools) {
  if(!slots.length)return []
  check(tools?.directory && tools?.readReference && tools?.readPriceReference,422,'REFERENCE_SCOPE_REQUIRED')
  const items=[]
  for(const ref of slots){
    const {role,kind,path,mimeType}=ref
    const meta=await tools.readPriceReference(tools.directory,{path,mimeType},kind,tools.signal)
    validate(meta.mimeType===mimeType && meta.sizeBytes<=limits[kind].bytes)
    const input=await tools.readReference(tools.directory,{path,mimeType},kind,tools.signal)
    const bytes=Buffer.from(input.data,'base64')
    validate(input.type==='base64' && input.mimeType===mimeType && meta.sizeBytes===bytes.length)
    let seconds
    if(kind==='image')await inspectMedia(bytes,mimeType)
    else seconds=Math.max(meta.duration??0,meta.containerDuration??0)
    items.push({role,id:version(JSON.stringify([role,path,mimeType])),version:version(bytes),mimeType,kind,size:bytes.length,seconds})
    validateTotals(items)
  }
  return items
}
export function validatePins(inputs,assets) {
  check(Array.isArray(inputs)&&assets.length&&inputs.length===assets.length,400,'INVALID_ASSET')
  validateTotals(inputs)
  return inputs.map(({role,id,version,mimeType,kind,size,seconds},index)=>{
    const item=assets[index]
    check(item.role===role&&item.id===id&&item.version===version&&/^[a-f0-9]{64}$/.test(version)&&
      /^[a-f0-9]{64}$/.test(id)&&kind===(role.startsWith('reference_')?role.slice(10):'image'),400,'INVALID_ASSET')
    return {role,id,version,mimeType,kind,size,seconds}
  })
}
async function verifiedInputs(ctx,pins,files) {
  check(ctx.internal && Array.isArray(files) && pins.length===files.length,403,'REVIEWED_INPUT_REQUIRED')
  const verified=[]
  for(const [i,pin] of pins.entries()){
    const file=files[i]
    check(file?.mimeType===pin.mimeType&&typeof file.data==='string'&&file.data.length===4*Math.ceil(pin.size/3),
      409,'ASSET_CHANGED')
    const bytes=Buffer.from(file.data,'base64')
    check(pin.version===version(bytes) && pin.size===bytes.length,409,'ASSET_CHANGED')
    const meta=await inspectMedia(bytes,pin.mimeType)
    verified.push({...pin,bytes,...(meta.durationUs&&{seconds:meta.durationUs/1e6})})
  }
  validateTotals(verified)
  return verified
}
export async function approvedImageEdit(ctx,payload,pins,files) {
  const images=await verifiedInputs(ctx,pins,files)
  const form=new FormData()
  for (const [key,value] of Object.entries(payload)) form.set(key,String(value))
  for (const [i,{role,kind,bytes,mimeType}] of images.entries()) {
    check(role==='reference_image'&&kind==='image',422,'MEDIA_OPTION_UNAVAILABLE')
    form.append('image[]',new Blob([bytes],{type:mimeType}),'input-'+(i+1)+'.'+mimeType.slice(6))
  }
  return form
}
export async function approvedContent(ctx,auth,pins,files) {
  const verified=await verifiedInputs(ctx,pins,files)
  const content=[]
  for(const {role,mimeType,bytes,kind} of verified){
    ctx.signal.throwIfAborted()
    const response=await ctx.fetch(ctx.relayBase+'/v1/media',{method:'POST',redirect:'error',
      headers:{Authorization:'Bearer '+auth.secret,'Content-Type':mimeType},body:bytes,
      signal:AbortSignal.any([ctx.signal,AbortSignal.timeout(60000)])})
    if(!response.ok){
      await response.body?.cancel()
      check(false,502,'MEDIA_UPLOAD_FAILED')
    }
    const result=await readJson(response.body,16384)
    check(typeof result.id==='string'&&/^[a-f0-9]{64}$/.test(result.id)&&result.url===ctx.relayBase+'/v1/media/'+result.id&&
      result.content_type===mimeType&&Date.parse(result.expires_at)>ctx.now(),502,'MEDIA_UPLOAD_FAILED')
    const type=kind+'_url'
    content.push({role,type,[type]:{url:result.url}})
  }
  return content
}
