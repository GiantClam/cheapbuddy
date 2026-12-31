import {fileURLToPath} from 'node:url'
import {join,extname} from 'node:path'
import {readFile} from 'node:fs/promises'
import {check,readJson} from '../bridge/account.mjs'
import {limits} from '../bridge/reference-validation.mjs'
import {assess} from './estimate.mjs'
import {openRemixStore,eligibility} from './store.mjs'

const root=fileURLToPath(new URL('../../.local/remix/',import.meta.url))
const prefix='/chat/remix/'
const types={'.js':'text/javascript','.css':'text/css','.webp':'image/webp','.jpg':'image/jpeg','.png':'image/png','.mp4':'video/mp4','.woff2':'font/woff2','.svg':'image/svg+xml'}
function send(req,res,data,type,cache=false){
  const size=data.length
  const headers={'Content-Type':type,'Accept-Ranges':'bytes','Content-Length':size,
    'Cache-Control':cache?'public,max-age=300':'private,no-store','X-Content-Type-Options':'nosniff'}
  let status=200
  if(req.headers.range){
    const range=/^bytes=(\d*)-(\d*)$/.exec(req.headers.range)
    const start=range?.[1]?Number(range[1]):Math.max(size-Number(range?.[2]),0)
    const end=range?.[1]&&range[2]?Math.min(Number(range[2]),size-1):size-1
    if(!range||!(start<=end))return res.writeHead(416,{'Content-Range':'bytes */'+size}).end()
    status=206;data=data.subarray(start,end+1)
    headers['Content-Length']=data.length
    headers['Content-Range']='bytes '+start+'-'+end+'/'+size
  }
  res.writeHead(status,headers).end(req.method==='HEAD'?undefined:data)
}
const pageWindow=url=>['limit','offset'].map((p,i)=>{
  const n=Number(url.searchParams.get(p)??(i?0:40))
  check(Number.isSafeInteger(n)&&n>=(i?0:1)&&n<=(i?1e7:200),400,'INVALID_PAGE')
  return n
})
const brief=({id,category,category_id,slug,name,localized_names,preview_url,driving_video_url,type,target_duration_ms,sort_order,default_params})=>
  ({id,category,category_id,slug,name,localized_names,preview_url,driving_video_url,type,target_duration_ms,sort_order,default_params})
export function remixRoutes({dir,config,verify,fixture,json,bridge,folder=root}) {
  let store
  const open=()=>store??=openRemixStore(dir,folder)
  async function handle(req,res,session,fromStudio=false){
    const {studioOrigin,webOrigin}=config
    const source=fromStudio?studioOrigin:webOrigin
    const url=new URL(req.url,source),path=url.pathname.slice(prefix.length)
    check(url.origin===source&&req.headers.host===url.host,403,'BAD_HOST')
    const reads=['GET','HEAD'].includes(req.method)
    const origin=req.headers.origin
    const reference=fixture&&url.searchParams.get('reference')==='1'
    const borrowed=reads&&([studioOrigin,...(fixture?[config.adapterOrigin]:[])].includes(origin))
    if(borrowed){
      res.setHeader('Access-Control-Allow-Origin',origin)
      res.setHeader('Vary','Origin')
    }else if(origin||!reads)check(origin===source,403,'BAD_ORIGIN')
    const ok=data=>json(res,200,{success:true,data})
    if(fromStudio){
      check(reads&&session.groupId,403,'SELECT_GROUP')
      if(url.pathname==='/_fari/purchase-owner')return json(res,200,{owner:session.userId})
      return json(res,200,open().history(session.userId,...pageWindow(url)))
    }
    const media=async name=>{
      check(/^[\w.-]+\.(mp4|webp|png|jpg)$/.test(name),404,'MISSING_MEDIA')
      const bytes=await readFile(join(folder,'media',name)).catch(()=>null)
      check(bytes,404,'MISSING_MEDIA')
      send(req,res,bytes,types[extname(name)],true)
    }
    if(reads&&path.startsWith('media/'))return media(path.slice(6))
    if(reads&&/^assets\/(ui|reference)\.(css|js)$/.test(path)){
      check(fixture||!path.includes('reference'),404,'PRIVATE_ROUTE')
      return send(req,res,await readFile(join(folder,path)),types[extname(path)])
    }
    if(reads&&/^(?:templates|history|info|(?:frame|create|share\/template|watch|share)\/[\w-]+)\/?$/.test(path)){
      const build=reference?'reference':'ui'
      res.setHeader('Referrer-Policy','no-referrer')
      res.setHeader('Content-Security-Policy',"default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'self' "+studioOrigin+(fixture?' '+config.adapterOrigin:''))
      const markup='<!doctype html><html lang="en" data-fari-surface="browser" '+(reference?'':'data-fv-theme="navy"')+'><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>CheapBuddy</title><link rel="stylesheet" href="'+prefix+'assets/'+build+'.css"></head><body><div id="app"></div><script defer src="'+prefix+'assets/'+build+'.js"></script></body></html>'
      return send(req,res,Buffer.from(markup),'text/html; charset=utf-8')
    }
    const api=path.slice(4)
    check(path.startsWith('api/'),404,'UNKNOWN_ROUTE')
    const db=open()
    if(reads&&api==='templates'){
      const [limit,offset]=pageWindow(url)
      const rows=db.rows.slice(offset,offset+limit).map(brief)
      return json(res,200,{success:true,total:db.rows.length,data:rows})
    }
    const tpl=/^templates\/(?:slug\/)?([\w-]+)(?:\/(structure|preview-video|share-video))?$/.exec(api)
    if(reads&&tpl){
      const row=db.get(tpl[1])
      if(tpl[2]==='structure')return ok(row.structure)
      if(tpl[2])check(row.driving_video_url,404,'MISSING_MEDIA')
      if(tpl[2])return media(row.driving_video_url.replace(/^\/chat\/remix\/media\//,''))
      return ok({...brief(row),preview_url:row.detail_url||row.preview_url,description:row.description,prompt_template:row.prompt_template,image_prompt:row.image_prompt,last_frame_prompt:row.last_frame_prompt,policy:eligibility(row),models:row.models})
    }
    const auth=async()=>{
      await verify(session)
      check(session.groupId&&session.auth,403,'SELECT_GROUP')
      if(!reads||req.headers['x-cb-owner'])check(req.headers['x-cb-owner']===String(session.userId),409,'ACCOUNT_CHANGED')
      return session.userId
    }
    if(api==='session'&&reads){
      const owner=session?.groupId?await auth():null
      return ok({owner,group:owner?session.groupId:null,studioOrigin:reference?config.adapterOrigin:studioOrigin})
    }
    check(!borrowed,403,'PRIVATE_ROUTE')
    const link=/^share\/([0-9a-f]{32})(?:\/(output|report))?$/.exec(api)
    if(link){
      if(reads&&!link[2])return ok(db.publicWork(link[1]))
      if(reads&&link[2]==='output')return send(req,res,db.publicWork(link[1],true),'video/mp4')
      if(req.method==='POST'&&link[2]==='report')return ok(db.report(link[1],await readJson(req,10000)))
    }
    const owner=await auth()
    const work=/^run\/([1-9]\d*)(?:\/(quote|confirm|pause))?$/.exec(api)
    if(work&&(reads&&!work[2]||req.method==='POST'&&work[2])){
      const row=db.get(Number(work[1]))
      const params=reads?{}:await readJson(req,4096)
      await verify(session)
      let scope
      const context={owner,session,fixture,ensure:()=>verify(session),
        scope:()=>scope??=bridge.mediaScope(session,AbortSignal.timeout(240000),{readReceipt:reads})}
      const result=await db.runs.action(context,row,work[2]||'read',params)
      await verify(session)
      return ok(result)
    }
    const frame=/^frame\/([a-f0-9-]{36})\/(first|last)$/.exec(api)
    if(reads&&frame)return send(req,res,db.runs.frame(owner,frame[1],frame[2]),'image/png')
    const estimate=/^estimate\/([1-9]\d*)$/.exec(api)
    if(estimate&&reads){
      const row=db.get(Number(estimate[1]))
      const rates=await assess(row,folder,()=>bridge.mediaScope(session,AbortSignal.timeout(20000)),db.runs.active(owner,row.id)?.step||0)
      await verify(session)
      return ok({...rates,fixture})
    }
    const access=/^handoff\/([0-9a-f]{32})$/.exec(api)
    if(reads&&access)return ok({author:db.ownsShare(owner,access[1])})
    if(api==='reports'&&req.method==='POST')return ok(db.memberReport(owner,await readJson(req,10000)))
    if(api==='consent'&&reads)return ok(db.consent(owner))
    if(api==='consent'&&req.method==='PUT')return ok(db.accept(owner,await readJson(req,512)))
    const draft=/^draft\/(\d+)(?:\/(\d+))?$/.exec(api)
    if(draft){
      const id=Number(draft[1])
      if(reads)return ok(db.draft(owner,id))
      if(req.method==='DELETE'){db.clear(owner,id);return ok({})}
      if(req.method==='PUT'&&draft[2]){
        const mime=req.headers['content-type']
        check(limits.image.types.includes(mime),415,'IMAGE_REQUIRED')
        const input=[];let size=0
        for await(const chunk of req){
          size+=chunk.length;check(size<=limits.image.bytes,413,'PHOTO_TOO_LARGE')
          input.push(chunk)
        }
        await verify(session)
        return ok(await db.upload(owner,id,Number(draft[2]),Buffer.concat(input),mime))
      }
    }
    if(api.startsWith('photos/')&&reads){
      const {mime,bytes}=db.photo(owner,api.slice(7))
      return send(req,res,bytes,mime)
    }
    if(api==='pipeline/start'&&req.method==='POST'){
      const body=await readJson(req,16384)
      return ok(db.authorizeOrder(owner,body.template_id))
    }
    if(api==='tasks'&&reads)return json(res,200,db.history(owner,...pageWindow(url)))
    const task=/^tasks\/(\d+)(?:\/(output\.mp4|share))?$/.exec(api)
    if(task){
      const id=Number(task[1])
      if(reads&&task[2]==='output.mp4')return send(req,res,db.output(owner,id),'video/mp4')
      if(task[2]==='share'&&req.method==='POST')return ok(db.share(owner,id))
      if(task[2]==='share'&&req.method==='DELETE'){db.revoke(owner,id);return ok({})}
      if(!task[2]&&reads)return ok(db.task(owner,id))
      if(!task[2]&&req.method==='DELETE'){db.remove(owner,id);return ok({})}
    }
    check(false,404,'UNKNOWN_ROUTE')
  }
  return {handle,close:()=>store?.close()}
}
