import React,{forwardRef} from 'react'
import {create} from 'zustand'
import {useLocaleStore} from '@/stores/locale-store'

export const base='/chat/remix'
export const path=location.pathname.slice(base.length)
const params=new URLSearchParams(location.search)
// CheapBuddy never resumes an external checkout or opens a work's share dialog from a URL.
params.delete('payment')
if(params.has('history_task'))params.delete('entry')
if(params.has('history_task')||params.has('remix_task'))params.delete('share')
export const language=()=>useLocaleStore.getState().locale
export const zh=()=>language().startsWith('zh')
export function navigate(value:string){
  const target=new URL(value,location.origin)
  if(target.origin!==location.origin)return '/chat/'
  if(target.pathname===base||target.pathname.startsWith(base+'/'))return target.href
  if(target.pathname==='/studio/inspiration')target.pathname='/templates'
  if(/^\/(create\/|templates|history|watch\/|share\/)/.test(target.pathname)){
    if(target.pathname.startsWith('/create/')&&!target.searchParams.has('history_task'))target.searchParams.set('entry','remix')
    target.pathname=base+target.pathname
    target.searchParams.set('lang',language())
    if(__REFERENCE__)target.searchParams.set('reference','1')
    return target.href
  }
  if(['/terms','/privacy','/contact'].includes(target.pathname))return base+'/info?lang='+language()+'#'+target.pathname.slice(1)
  return '/chat/?lang='+(zh()?'zh':'en')
}
const HostLink=forwardRef(function HostLink({href,prefetch,replace,scroll,fill,priority,unoptimized,loader,children,...props}:any,ref:any){
  return props.src?<img {...props} ref={ref} style={{...(fill&&{width:'100%',height:'100%'}),...props.style}}/>:
    <a {...props} ref={ref} href={navigate(href||'/')}>{children}</a>
})
export default HostLink
export const usePathname=()=>path
export const useParams=()=>({id:path.split('/').pop()})
export const useSearchParams=()=>params
const router={push:(href:string)=>location.assign(navigate(href)),replace:(href:string)=>location.replace(navigate(href)),prefetch:()=>{},refresh:()=>location.reload(),back:()=>history.back()}
export const useRouter=()=>router
export const useAuthStore=create(()=>({user:null,accessToken:null,isAuthenticated:false,loadFromStorage(){}}))
export function currentAccountSession(){
  const {user}=useAuthStore.getState()
  return user?{user}:null
}
let initial=0
export async function request(route:string,method='GET',body?:any){
  const file=body instanceof Blob
  if(__REFERENCE__&&route==='session')route+='?reference=1'
  const response=await fetch(base+'/api/'+route,{method,credentials:'same-origin',cache:'no-store',redirect:'error',
    headers:{...(initial?{'X-CB-Owner':String(initial)}:{}),...(body?{'Content-Type':file?body.type:'application/json'}:{})},
    body:body?(file?body:JSON.stringify(body)):undefined})
  const result=await response.json()
  if(!response.ok)throw Object.assign(Error(result.code),{code:result.code,status:response.status})
  return result
}
export async function ensureSession(){
  const {data}=await request('session')
  if(!data.owner||data.owner!==initial)throw Error('ACCOUNT_CHANGED')
  return currentAccountSession()
}
export async function init(publicView=false){
  useLocaleStore.setState({locale:params.get('lang')?.startsWith('en')?'en':'zh-CN'})
  document.documentElement.lang=language()
  useLocaleStore.subscribe(state=>{document.documentElement.lang=state.locale})
  const {data}=await request('session').catch(error=>{
    if(publicView)return {data:{}}
    throw error
  })
  if(data.owner){
    initial=data.owner
    // No credential crosses the HttpOnly session boundary.
    useAuthStore.setState({user:{id:initial,username:'CheapBuddy'},accessToken:'same-origin',isAuthenticated:true})
    const refresh=()=>{if(!document.hidden)ensureSession().catch(()=>location.reload())}
    document.addEventListener('visibilitychange',refresh)
    window.addEventListener('pageshow',e=>{if(e.persisted)refresh()})
    setInterval(refresh,60000)
  }
  return data
}
export async function accountRequest(route:string,body:any){
  if(route==='/reports')return (await request('reports','POST',body)).data
  if(route==='/me/connections')return {user:useAuthStore.getState().user,identity_verified:true}
  if(route.startsWith('/me/ai-consent'))return (await request('consent',body?'PUT':'GET',body)).data
  if(route.startsWith('/ai/disclosure'))return {
    version:'local-photo-v1',recipients:[{name:'CheapBuddy',role:zh()?'本机处理':'Local processing',privacy_url:location.origin+navigate('/privacy')}],
    data_types:[zh()?'你选中的照片':'Selected photos'],purpose:zh()?'预览不会向模型发送照片。只有逐步确认制作后，才将本步所需素材交给所选模型。':'Previews stay private. Each confirmed step sends the required inputs to the selected model.',
    retention:zh()?'按账号保存，替换或清空即可删除。':'Stored per account until replaced or cleared.',
    withdrawal:zh()?'可在编辑器中清空照片。':'You can clear photos in the editor.'}
  throw Error('UNAVAILABLE')
}
export async function creditAccountRequest(route:string){
  if(route.includes('share-reward'))return {status:'disabled',credits:0}
  throw Error('UNAVAILABLE')
}
export function publicUrl(url:string){return url?new URL(url,location.origin).href:''}
export const publicMediaUrl=publicUrl
const template=(id:string|number)=>request('templates/'+encodeURIComponent(id))
async function video(url:string,options:any={}){
  const response=await fetch(url,{signal:options.signal,cache:'no-store',redirect:'error'})
  if(!response.ok)throw Error('VIDEO_MISSING')
  return {blob:await response.blob(),contentType:'video/mp4'}
}
export const api={
  listTemplates:({limit=40,offset=0}={})=>request('templates?limit='+limit+'&offset='+offset),
  getTemplate:template,getWorkflowTemplate:template,
  getTemplateStructure:(id:number)=>request('templates/'+id+'/structure'),
  uploadPhoto:(file:File,{templateId,slotIndex}:any)=>request('draft/'+templateId+'/'+slotIndex,'PUT',file),
  getTask:(id:number)=>request('tasks/'+id),
  getPipelineStatus:(id:number)=>request('tasks/'+id),
  async getPipelinePaymentStatus(id:number){
    // Only the owner's delivered, previously funded result can be exported.
    const {data}=await request('tasks/'+id)
    if(data.status!=='completed'||!data.output_url)throw Error('NOT_FINISHED')
    return {data:{payment_required:false}}
  },
  async shareTask(id:number){
    const r=await request('tasks/'+id+'/share','POST')
    return {data:{params:JSON.stringify({share_token:r.data.token})}}
  },
  async listTasks(limit=40,offset=0){
    const result=await request('tasks?limit='+limit+'&offset='+offset)
    while(result.data.length<result.total){
      const page=await request('tasks?limit='+limit+'&offset='+result.data.length)
      if(!page.data.length)break
      result.data.push(...page.data)
    }
    return result
  },
  async listProjects(){return {data:[]}},
  async getGenerationPolicy(){return {real_payment_enabled:false}},
  async getCredits(){throw Error('RATE_UNAVAILABLE')},
  async startPipeline(id:number){return request('pipeline/start','POST',{template_id:id})},
  shareOutputUrl:(token:string)=>base+'/api/share/'+token+'/output',
  templatePreviewUrl:(id:number)=>base+'/api/templates/'+id+'/preview-video',
  fetchSharedOutputBlob:(token:string,options:any)=>video(api.shareOutputUrl(token),options),
  fetchTaskOutputBlob:(id:number,options:any)=>video(base+'/api/tasks/'+id+'/output.mp4',options),
  fetchTemplatePreviewBlob:(id:number,options:any)=>video(api.templatePreviewUrl(id),options)
}
export function useWebShareReward(){return {result:null,claim:async()=>{}}}
export function ShareRewardBanner(){return null}
export function Paywall(){return null}
export function GenerationWalletStatus(){return null}
export function useGenerationWallet(){return null}
export function useBrowserGenerationWallet(){return null}
