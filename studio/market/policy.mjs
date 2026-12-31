// Private Node and Bun entry, never imported into the client. A published
// policy can only subtract from the caller's server-verified model list.
import {BridgeError} from '../bridge/account.mjs'
import {textReviewSegments} from '../fari/services/web/toonflow/studio-safety.mjs'
const origin='http://127.0.0.1:4726'
const root=origin+'/api/v1/internal/studio/'
function upstream(userId,signal,timeout){
  const secret=process.env.CB_MARKET_SECRET
  if(!secret)throw new BridgeError(503,'STUDIO_POLICY_UNAVAILABLE')
  if(!/^[1-9]\d{0,17}$/.test(String(userId))||!Number.isSafeInteger(Number(userId)))throw new BridgeError(401,'LOGIN_REQUIRED')
  const limit=AbortSignal.timeout(timeout)
  return {method:'POST',redirect:'error',signal:signal?AbortSignal.any([signal,limit]):limit,
    headers:{Authorization:'Bearer '+secret,'X-Cheapbuddy-User-Id':String(userId),'X-Cheapbuddy-Caller':'studio'}}
}
const safety='X-Fari-Studio-Safety-'
async function inspect(userId,body,headers,signal){
  const init=upstream(userId,signal,10000)
  for(const key of ['Content-Type',safety+'Stage',safety+'Document-Text']){
    const value=headers.get(key)
    if(value)init.headers[key]=value
  }
  if(!body||headers.get(safety+'Source'))throw new BridgeError(503,'STUDIO_SAFETY_UNAVAILABLE')
  const r=await fetch(root+'review',{...init,body})
  const exposed=new Headers()
  for(const name of ['Policy-Version','Streaming','Window-Chars','Overlap-Chars']){
    if(r.headers.has(safety+name))exposed.set(safety+name,r.headers.get(safety+name))
  }
  if(r.status===204)return new Response(null,{status:204,headers:exposed})
  const info=await r.json().catch(()=>null)
  if(r.status===422&&/^STUDIO_(?:CONTENT_BLOCKED|SAFETY_(?:IMAGE|PDF|MEDIA|DOCUMENT)_INVALID)$/.test(info?.code)){
    return Response.json({code:info.code,stage:headers.get(safety+'Stage'),categories:info.categories??[],
      rewritable:!!info.rewritable,feedback_id:info.feedback_id,modality:info.modality},{status:422})
  }
  return Response.json({code:'STUDIO_SAFETY_UNAVAILABLE'},{status:r.status===401?401:503})
}
export async function studioPolicy({userId,models,groupId,stage,kind,value,signal,skill}){
  if (skill!==undefined) {
    if(typeof skill!=='string'||!/^mkt\.[a-f0-9]{24}$/.test(skill))throw new BridgeError(403,'MARKET_SKILL_REQUIRED')
    const init=upstream(userId,signal,5000)
    init.headers['Content-Type']='application/json'
    const response=await fetch(origin+'/api/v1/studio/skills/resolve',{...init,body:JSON.stringify({listing_id:skill})})
    if(!response.ok)throw new BridgeError(response.status>=500?503:403,'MARKET_ACCESS_DENIED')
    const {data}=await response.json()
    if(data?.listing_id!==skill||!/^\d{1,18}$/.test(data.receipt_order))throw new BridgeError(403,'MARKET_ORDER_UNKNOWN')
    return {ok:true,record:String(data.receipt_order)}
  }
  try{
    if(Array.isArray(models)){
      const init=upstream(userId,signal,5000)
      init.headers['Content-Type']='application/json'
      const reply=await fetch(root+'models',{...init,body:JSON.stringify({models,group:Number(groupId)})})
      if(reply.status===403)throw new BridgeError(403,'MODEL_ACCESS_REVOKED')
      const result=await reply.json()
      if(reply.status!==200||!Array.isArray(result.allowed)||!Number.isSafeInteger(result.revision))throw Error()
      const active=new Set(result.allowed)
      return {allowed:models.filter(x=>active.has(x)),revision:result.revision}
    }
    if(!['input','output'].includes(stage)||kind!=='text'||typeof value!=='string')throw new BridgeError(400,'INVALID_POLICY_INPUT')
    for(const part of textReviewSegments(value)){
      const h=new Headers({'content-type':'text/plain; charset=utf-8',[safety+'Stage']:stage})
      const reply=await inspect(userId,part,h,signal)
      if(reply.status===422){
        const data=await reply.json()
        throw Object.assign(new BridgeError(422,'STUDIO_CONTENT_BLOCKED'),{feedbackId:data.feedback_id})
      }
      if(reply.status!==204)throw new BridgeError(503,'STUDIO_SAFETY_UNAVAILABLE')
    }
    return {ok:true}
  }catch(e){
    signal?.throwIfAborted()
    if(e instanceof BridgeError)throw e
    throw new BridgeError(503,'STUDIO_POLICY_UNAVAILABLE')
  }
}
export async function reviewStudioRequest(userId,input,init={}){
  const url=new URL(input?.url??input)
  const base='https://web.farivideo.com/api/v1/studio/safety/'
  try{
    if(url.href===base+'reference')return Response.json({code:'LOCAL_REFERENCE_REQUIRED'},{status:403})
    if(init.method!=='POST')return new Response(null,{status:405})
    if(url.href===base+'rewrite'){
      const request=JSON.parse(init.body)
      if(typeof request.prompt!=='string'||!request.prompt.trim()||request.prompt.length>16000)return new Response(null,{status:400})
      // The caller cannot opt into rewrite by claiming a milder category.
      let eligible=false
      for(const part of textReviewSegments(request.prompt)){
        const h=new Headers({'content-type':'text/plain; charset=utf-8',[safety+'Stage']:'input'})
        const review=await inspect(userId,part,h,init.signal)
        if(review.status===204)continue
        if(review.status!==422)return review
        if(!(await review.json()).rewritable)return Response.json({error:{code:'NO_SAFE_REWRITE'}},{status:422})
        eligible=true
      }
      if(!eligible)return Response.json({data:{suggestions:[]}})
      const prompt=String(request.locale??'').startsWith('en')
        ?'Describe the topic in neutral terms, using fictional examples without private details.'
        :'请用中性的语言概括主题，使用虚构示例，省略敏感信息和个人资料。'
      await studioPolicy({userId,stage:'input',kind:'text',value:prompt,signal:init.signal})
      return Response.json({data:{suggestions:[{prompt}]}})
    }
    if(url.href!==base+'review')return new Response(null,{status:404})
    return await inspect(userId,init.body,new Headers(init.headers),init.signal)
  }catch(e){
    init.signal?.throwIfAborted()
    return Response.json({code:'STUDIO_SAFETY_UNAVAILABLE'},{status:e?.status===401?401:503})
  }
}
