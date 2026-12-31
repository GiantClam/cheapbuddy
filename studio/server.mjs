import {createServer,request} from 'node:http'
import {pipeline} from 'node:stream/promises'
import {readFile,stat} from 'node:fs/promises'
import {createReadStream} from 'node:fs'
import {extname} from 'node:path'
import {renderStudioShell} from './fari/services/web/toonflow/studio-shell.mjs'
const bundle=new URL('../.local/runtime/build/cheapbuddy/',import.meta.url)
const mime={'.js':'text/javascript','.css':'text/css','.woff2':'font/woff2','.svg':'image/svg+xml','.webp':'image/webp','.gif':'image/gif','.png':'image/png','.jpg':'image/jpeg','.json':'application/json','.wasm':'application/wasm'}
import {boot,fresh} from './runtime.mjs'
import {account,authorize,origin,readJson,id,check,BridgeError} from './bridge/account.mjs'
import {createBridge} from './bridge/index.mjs'
import {remixRoutes} from './remix/routes.mjs'
import {createAdmissions} from './checks/admissions.mjs'

const staticResources=new Map([
  ['/assets/cb-studio.css','./theme.css'],
  ['/assets/cb-manrope.woff2','../src/fonts/manrope-latin.woff2'],
  ['/assets/cb-dm-mono.woff2','../src/fonts/dm-mono-400.woff2']
])
const browserCookie='cb_chat'
const studioCookie='cb_workbench'
const tokenFrom=(req,name)=>req.headers.cookie?.split(/;\s*/).find(s=>s.startsWith(name+'='))?.slice(name.length+1)
const json=(res,status,value)=>{
  res.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'private, no-store'})
  res.end(JSON.stringify(value))
}
const localUrl=value=>{
  const url=new URL(origin(value))
  check(url.protocol==='http:'&&url.hostname==='127.0.0.1'&&url.port,503,'LOCAL_ORIGIN_REQUIRED')
  return url
}
function setCookies(res,s,age=3600) {
  const flags='; HttpOnly; SameSite=Strict; Max-Age='+age
  res.setHeader('set-cookie',[
    browserCookie+'='+(s?.id||'')+'; Path=/chat/'+flags,
    studioCookie+'='+(s?.view||'')+'; Path=/'+flags
  ])
}
const respondError=(res,e)=>{
  if(res.headersSent)return res.destroy()
  const error=e instanceof BridgeError
  json(res,error?e.status:503,{code:error?e.code:'CHAT_SERVICE_UNAVAILABLE'})
}
async function readSelection(req) {
  check(/^application\/json\b/i.test(req.headers['content-type']||''),415,'JSON_REQUIRED')
  try{return await readJson(req,4096)}catch{throw new BridgeError(400,'BAD_INPUT')}
}

// The public Studio origin accepts only an application session. Fari cookies and the
// handoff grant stay in memory inside this process, never in the embedded document.
async function forward(req,res,session,config) {
  const {studioOrigin,webOrigin,adapterOrigin}=config
  check(req.headers.host===new URL(studioOrigin).host,403,'BAD_HOST')
  check(/^\/(?!\/)/.test(req.url)&&!req.url.includes('\\'),400,'INVALID_PATH')
  const url=new URL(req.url,studioOrigin)
  const index=url.pathname==='/'||url.pathname==='/index.html'
  const resource=staticResources.get(url.pathname)
  if(req.method==='GET'&&resource){
    const body=await readFile(new URL(resource,import.meta.url))
    return res.writeHead(200,{'content-type':resource.endsWith('.css')?'text/css; charset=utf-8':'font/woff2',
      'cache-control':'no-cache','x-content-type-options':'nosniff'}).end(body)
  }
  check(index||/^\/(assets|fari|api)\//.test(url.pathname)||url.pathname==='/favicon.ico'||['/_fari/studio-shell.css','/_fari/studio-copy.json','/_fari/navigation.js'].includes(url.pathname),404,'PRIVATE_ROUTE')
  if(req.headers.origin||!['GET','HEAD'].includes(req.method))check(req.headers.origin===studioOrigin,403,'BAD_ORIGIN')
  if(index&&req.method==='GET'){
    // A second tab may open the same session in another locale while the
    // first redirect is in flight. The launch URL pins each document.
    const en=(url.searchParams.get('lang')??session.lang)==='en'
    const original=await readFile(new URL('index.html',bundle),'utf8')
    const locale=en?'en':'zh-CN'
    const head=renderStudioShell(new URL(webOrigin),locale,original,false,true)
      .replaceAll('/api/v1/templates?', '/chat/remix/api/templates?')
      // Local catalog cards already carry their final poster and preview URLs.
      .replace(/<script>window\.fariStudioGalleryMedia = fetch\([^<]*<\/script>/g,'')
      .replace(/<link rel="preconnect" href="https:\/\/[^"]+" crossorigin>/g,'')
      .replace('<html class="fari-tv-managed"', '<html data-fari-preferred-locale="'+locale+'" class="fari-tv-managed fari-studio-banner-dismissed"')
      .replace('theme-mode="light" data-theme="light"','theme-mode="dark" data-theme="dark"')
      .replace('</head>','<link rel="stylesheet" href="/assets/cb-studio.css"></head>')
      .replace('<title>FariVideo TV</title>',en?'<title>CheapBuddy · AI Chat</title>':'<title>CheapBuddy · AI 对话</title>')
      .replace(/<div class="fari-studio-credit-banner"[\s\S]*?data-banner-close[^>]*>[^<]*<\/button>\s*<\/div>/,'')
      .replaceAll(webOrigin+'/fari/logo-symbol.png',webOrigin+'/cheapbuddy-mark.svg')
    res.writeHead(200,{'content-type':'text/html; charset=utf-8','cache-control':'no-store',
      'content-security-policy':"frame-ancestors "+webOrigin+"; connect-src 'self' blob: "+webOrigin+"; form-action 'self'; object-src 'none'; base-uri 'self'; img-src 'self' data: blob: "+webOrigin+"; media-src 'self' data: blob: "+webOrigin+"; font-src 'self' data: "+webOrigin,
      'referrer-policy':'no-referrer'})
    return res.end(head)
  }
  if(['GET','HEAD'].includes(req.method)&&/^\/assets\/cb-(?:clip-T\d{3}-[a-f0-9]{16}-[a-f0-9]{10}\.(?:mp4|vtt)|ref-[a-f0-9]{32}\.mp4)$/.test(url.pathname)){
    const file=new URL(url.pathname.slice(1),bundle)
    const info=await stat(file).catch(()=>null)
    check(info?.isFile(),404,'NOT_FOUND')
    const type=url.pathname.endsWith('.mp4')?'video/mp4':'text/vtt; charset=utf-8'
    const {size}=info
    const headers={'content-type':type,'accept-ranges':'bytes','cache-control':'private, no-store','x-content-type-options':'nosniff'}
    const range=req.headers.range
    let start=0,end=size-1
    if(range){
      const m=/^bytes=(\d*)-(\d*)$/.exec(range)
      if(!m||!m[1]&&!m[2])return res.writeHead(416,{'content-range':'bytes */'+size}).end()
      start=m[1]?Number(m[1]):Math.max(0,size-Number(m[2]))
      if(m[1]&&m[2])end=Math.min(end,Number(m[2]))
      if(start>end)return res.writeHead(416,{'content-range':'bytes */'+size}).end()
      headers['content-range']='bytes '+start+'-'+end+'/'+size
    }
    res.writeHead(range?206:200,{...headers,'content-length':end-start+1})
    if(req.method==='HEAD')return res.end()
    return pipeline(createReadStream(file,{start,end}),res)
  }
  const cover=/^\/fari\/opuscar\/styles\/[a-z0-9-]+\.jpg$/.test(url.pathname)
  if(req.method==='GET'&&(cover||/^\/assets\/[\w.@~-]+$/.test(url.pathname))){
    const path=new URL(url.pathname.slice(1),bundle)
    const type=mime[extname(url.pathname)]
    if(type&&(await stat(path).catch(()=>null))?.isFile()){
      res.writeHead(200,{'content-type':type,'cache-control':cover?'private, no-cache':'private, max-age=31536000, immutable','x-content-type-options':'nosniff'})
      return pipeline(createReadStream(path),res)
    }
  }
  const headers={cookie:session.auth.session,origin:adapterOrigin}
  for (const name of ['content-type','content-length','accept','accept-language','range','if-none-match','user-agent','x-toonflow-workspace','x-studio-film-progress','if-range','sec-fetch-site']) {
    if(req.headers[name])headers[name]=req.headers[name]
  }
  if(!req.headers.origin)delete headers.origin
  const requested=req.headers['x-cb-language']
  const lang=['zh','en'].includes(requested)?requested:session.lang
  headers['accept-language']=lang==='en'?'en-US,en;q=0.9':'zh-CN,zh;q=0.9'
  const destination=adapterOrigin+url.pathname+url.search
  const proxy=request(destination,{method:req.method,headers})
  session.active.add(proxy)
  res.once('close',()=>{session.active.delete(proxy);proxy.destroy()})
  const response=new Promise((ok,fail)=>{proxy.once('response',ok);proxy.once('error',fail)})
  req.once('aborted',()=>proxy.destroy())
  req.pipe(proxy)
  const answer=await response
  if(answer.statusCode===507){
    answer.resume()
    const message=lang==='en'
      ? 'Storage is full. Check available space and retry. (ENOSPC)'
      : '存储空间不足，请检查可用空间后重试。（ENOSPC）'
    return json(res,507,{code:507,message,msg:message,error:message})
  }
  const outgoing={'cache-control':'private, no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer'}
  for(const name of ['content-type','content-range','accept-ranges','content-disposition','etag','content-security-policy',
    'x-fari-studio-run-state','x-fari-studio-replay-more','x-fari-studio-session-expires','x-accel-buffering','x-toonflow-settings-revision']) {
    if(answer.headers[name])outgoing[name]=answer.headers[name]
  }
  if(answer.statusCode>=300&&answer.statusCode<400&&answer.statusCode!==304){
    answer.resume()
    throw new BridgeError(401,'SESSION_EXPIRED')
  }
  res.writeHead(answer.statusCode,outgoing)
  await pipeline(answer,res)
}

export function createChatHandler(options={}) {
  const accountBase=origin(options.accountBase??process.env.SUB2API_URL)
  const relayBase=origin(options.relayBase??process.env.CHEAPBUDDY_RELAY_URL)
  const web=localUrl(options.webOrigin??process.env.CB_WEB_ORIGIN??'http://127.0.0.1:4780')
  const studio=localUrl(options.studioOrigin??'http://127.0.0.1:4782')
  const adapter=localUrl(options.adapterOrigin??'http://127.0.0.1:4781')
  const config={webOrigin:web.origin,studioOrigin:studio.origin,adapterOrigin:adapter.origin}
  const memberships=new Set((options.membershipGroupIds??[process.env.VITE_CHEAPBUDDY_MEMBER_STANDARD_GROUP_ID,process.env.VITE_CHEAPBUDDY_MEMBER_PRO_GROUP_ID]).filter(Boolean).map(id))
  const authorizeProductionReview=async(actor,action,screenOwner)=>{
    const {canReviewProduction}=await import('./market/bridge.mjs')
    return canReviewProduction(actor,action,screenOwner)
  }
  const bridge=createBridge({...options,accountBase,relayBase,authorizeProductionReview})
  const admissions=createAdmissions(options.dir??process.env.CHEAPBUDDY_STUDIO_DIR??options.data??(options.runtime?':memory:':'.local/workspace'))
  const sessions=new Map(), viewers=new Map(), grants=new Map()
  const fetcher=options.fetch??fetch
  const now=options.now??Date.now
  let workbench, service, starting, internal
  async function invalidate(s){
    if(!s)return
    sessions.delete(s.id);viewers.delete(s.view);grants.delete(s.grant)
    for(const p of s.active)p.destroy()
    if(s.auth)await workbench?.revoke(s.auth).catch(()=>{})
  }
  const timer=setInterval(()=>{for(const s of sessions.values())if(s.expires<=now())void invalidate(s)},30000)
  timer.unref()
  async function validate(token) {
    check(accountBase&&token&&/^[!-~]+$/.test(token)&&token.length<=8192,401,'LOGIN_REQUIRED')
    const result=await fetcher(accountBase+'/api/v1/user/profile',{headers:{authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(8000)})
    check(result.ok,result.status===401||result.status===403?401:503,'LOGIN_REQUIRED')
    const profile=await result.json()
    const user=profile?.data??profile
    check((profile.code==null||profile.code===0)&&Number.isSafeInteger(user?.id)&&user.id>0&&(!user.status||user.status==='active'),401,'LOGIN_REQUIRED')
    return user.id
  }
  async function verify(s,recheck=true){
    check(s&&sessions.get(s.id)===s,401,'SESSION_EXPIRED')
    if(s.expires<=now()){
      await invalidate(s)
      throw new BridgeError(401,'SESSION_EXPIRED')
    }
    if(!recheck)return
    try{check(await validate(s.token)===s.userId&&sessions.get(s.id)===s,401,'SESSION_EXPIRED')}
    catch(e){if(e.status===401)await invalidate(s);throw e}
  }
  const remix=remixRoutes({dir:options.dir??process.env.CHEAPBUDDY_STUDIO_DIR??options.data??(options.runtime?':memory:':'.local/workspace'),
    config,verify,json,bridge,fixture:options.runtimeEnv?.CB_TEST_FIXTURES==='local-only'})
  const describe=s=>({userId:s.userId,groupId:s.groupId,keyId:s.keyId,projectId:s.projectId,studioOrigin:studio.origin})
  async function start(){
    if(workbench)return workbench
    if(starting)return starting
    starting=(async()=>{
      if(!options.runtime && options.runtimeEnv?.CB_TEST_FIXTURES!=='local-only'){
        check([options.instance??process.env.CB_STUDIO_INSTANCE,
          options.accountSecret??process.env.CB_STUDIO_ACCOUNT_SECRET,
          options.password??process.env.CB_STUDIO_OPERATOR_SECRET].every(v=>typeof v==='string'&&v.length>=32),
          503,'STABLE_STUDIO_CONFIGURATION_REQUIRED')
      }
      const routes=options.routes??JSON.parse(process.env.CHEAPBUDDY_CHAT_ROUTES||'[]')
      const actorSecret=fresh()
      internal=createServer(async(req,res)=>{
        try {
          if(req.url==='/resume-run'&&req.method==='POST'){
            check(req.headers.authorization==='Bearer '+actorSecret,403,'BACKGROUND_DENIED')
            const {owner,grp,key_id}=await readJson(req,4096)
            const selected=Array.from(grants.values()).reverse().find(v=>v.userId===owner&&v.groupId===grp&&v.keyId===key_id&&v.expires>now())
            await verify(selected)
            return json(res,200,{grant:selected.grant})
          }
          const s=grants.get(req.headers.authorization?.match(/^Bearer ([\da-f]{64})$/)?.[1])
          await verify(s)
          if(req.url==='/identity'){
            const info=await account({owner:s.userId,token:s.token,accountBase,relayBase,fetch:fetcher,now,
              signal:AbortSignal.timeout(10000),memberships})
            check(info.groups.some(g=>g.id===s.groupId&&g.keys.some(k=>k.id===s.keyId)),403,'NO_KEY')
            const scope=await authorize({account:info,owner:s.userId,groupId:s.groupId,keyId:s.keyId,accountBase,relayBase,fetch:fetcher,
              now,signal:AbortSignal.timeout(10000),routes,studioPolicy:options.studioPolicy},s)
            return json(res,200,{userId:s.userId,balance:info.balance,groupId:s.groupId,keyId:s.keyId,projectId:s.projectId,
              imageEditModels:Object.keys(scope.imageEditLimits),imageEditLimits:scope.imageEditLimits,
              mediaModels:info.groups.find(g=>g.id===s.groupId).media?[...scope.productionModels]:[],models:scope.routes.map(m=>m.id)})
          }
          req.url='/chat/api/bridge'+req.url
          await bridge.internal(req,res,s)
        }catch(e){respondError(res,e)}
      })
      await new Promise((ok,fail)=>internal.once('error',fail).listen(0,'127.0.0.1',ok))
      const env={CB_TASK_AUTHORITY:actorSecret,CB_LOCAL_ADAPTER:adapter.origin,CB_MARKET_SECRET:process.env.CB_MARKET_SECRET||'',CB_BRIDGE_ORIGIN:'http://127.0.0.1:'+internal.address().port,
        CB_STUDIO_ROUTES:JSON.stringify(routes),...options.runtimeEnv}
      const live=options.runtime??await boot({
        webOrigin:web.origin,studioOrigin:adapter.origin,data:options.data??'.local/workspace',
        instance:options.instance??process.env.CB_STUDIO_INSTANCE,accountSecret:options.accountSecret??process.env.CB_STUDIO_ACCOUNT_SECRET,
        password:options.password??process.env.CB_STUDIO_OPERATOR_SECRET,env})
      try {
        service=createServer(async(req,res)=>{
          try{
            const s=viewers.get(tokenFrom(req,studioCookie))
            await verify(s,!req.url.startsWith('/assets/'))
            check(s.auth&&s.groupId&&viewers.get(s.view)===s,401,'SESSION_EXPIRED')
            if(/^\/(?:_fari\/purchase-owner|api\/faristudio\/templatehistory)(?:\?|$)/.test(req.url)){
              return await remix.handle(req,res,s,true)
            }
            if(req.url==='/_fari/session/renew'&&req.method==='POST'){
              check(req.headers.origin===studio.origin&&req.headers.host===studio.host,403,'BAD_ORIGIN')
              return json(res,200,{ok:true,expiresAt:s.expires})
            }
            if(req.url==='/api/cheapbuddy/balance'&&req.method==='GET'){
              check(req.headers.host===studio.host,403,'BAD_HOST')
              const info=await account({owner:s.userId,token:s.token,accountBase,relayBase,fetch:fetcher,
                now,signal:AbortSignal.timeout(10000),memberships})
              return json(res,200,{code:200,data:{credits:info.balance}})
            }
            await admissions.run(req,res,()=>forward(req,res,s,config))
          }catch(e){respondError(res,e)}
        })
        await new Promise((ok,fail)=>service.once('error',fail).listen(+studio.port,'127.0.0.1',ok))
        workbench=live
        return live
      }catch(e){live.close();throw e}
    })()
    try{return await starting}catch(e){internal?.close();throw e}finally{starting=null}
  }
  async function scopeProject(s,projectId){
    if(!s.auth||typeof projectId!=='string'||!/^[\w-]{1,80}$/.test(projectId))return
    const result=await fetch(adapter.origin+'/api/faristudio/project?id='+encodeURIComponent(projectId),
      {headers:{cookie:s.auth.session,'x-toonflow-workspace':'1'},redirect:'error',signal:AbortSignal.timeout(6000)})
    const data=result.ok?await result.json():null
    if(data?.data?.id!=null&&String(data.data.id)===projectId)s.projectId=projectId
  }
  async function serve(req,res){
    const url=new URL(req.url,web.origin)
    const path=url.pathname
    if(path.startsWith('/chat/remix/')){
      const serve=()=>remix.handle(req,res,sessions.get(tokenFrom(req,browserCookie)))
      if(path.startsWith('/chat/remix/api/run/'))await admissions.run(req,res,serve)
      else await serve()
      return true
    }
    if(!path.startsWith('/chat/api/')&&!path.startsWith('/chat/studio/'))return false
    check(req.headers.host===web.host&&url.origin===web.origin,403,'BAD_HOST')
    if(req.headers.origin||!['GET','HEAD'].includes(req.method))check(req.headers.origin===web.origin,403,'BAD_ORIGIN')
    const current=sessions.get(tokenFrom(req,browserCookie))
    if(path==='/chat/api/session'&&req.method==='DELETE'){
      await invalidate(current);setCookies(res,null,0);json(res,200,{ok:true});return true
    }
    if(path==='/chat/api/session'&&req.method==='POST'){
      const body=await readSelection(req)
      const token=/^Bearer ([!-~]+)$/.exec(req.headers.authorization||'')?.[1]
      const userId=await validate(token)
      let s=current
      if(!s||s.expires<=now()||s.userId!==userId||s.token!==token){
        await invalidate(current)
        s={id:fresh(),view:fresh(),expires:now()+3600000,userId,token,active:new Set()}
        sessions.set(s.id,s)
      }
      s.requested=body?.projectId
      s.projectId=undefined
      await scopeProject(s,s.requested)
      setCookies(res,s);json(res,200,describe(s));return true
    }
    await verify(current)
    if(path==='/chat/api/session'&&req.method==='GET'){json(res,200,describe(current));return true}
    if(path==='/chat/api/group'&&req.method==='POST'){
      const {groupId,keyId}=await readSelection(req)
      const {groups}=await account({owner:current.userId,token:current.token,accountBase,relayBase,fetch:fetcher,
        now,signal:AbortSignal.timeout(10000),memberships})
      const group=groups.find(g=>g.id===id(groupId))
      check(group&&group.keys.some(k=>k.id===id(keyId)),403,'GROUP_UNAVAILABLE')
      const runtime=await start()
      const grant=fresh()
      const auth=await runtime.launch(current.userId,grant)
      if(sessions.get(current.id)!==current){await runtime.revoke(auth);throw new BridgeError(401,'EXPIRED')}
      const s={...current,id:fresh(),view:fresh(),grant,auth,groupId:group.id,keyId:id(keyId),active:new Set()}
      sessions.set(s.id,s);viewers.set(s.view,s);grants.set(grant,s)
      options.onFixtureSession?.(s)
      await invalidate(current)
      setCookies(res,s)
      await scopeProject(s,s.requested)
      json(res,200,describe(s));return true
    }
    if(path==='/chat/studio/'&&req.method==='GET'){
      check(current.auth&&current.groupId,403,'SELECT_GROUP')
      current.lang=url.searchParams.get('lang')==='en'?'en':'zh'
      res.writeHead(303,{location:studio.origin+'/?lang='+current.lang, 'cache-control':'no-store','referrer-policy':'no-referrer'});res.end();return true
    }
    if(path==='/chat/api/market/api/v1/admin/operations/production-reviews'){
      const screenOwner=req.headers['x-cheapbuddy-screen-owner']
      check(typeof screenOwner==='string'&&/^[1-9]\d{0,18}$/.test(screenOwner),403,'ACCOUNT_CHANGED')
      check(!req.headers['sec-fetch-site']||req.headers['sec-fetch-site']==='same-origin',403,'BAD_ORIGIN')
      const actor={userId:current.userId}
      // The market UI uses its own internal user id. Verify that mapping independently
      // of the CheapBuddy account id used by the production journal.
      check(await authorizeProductionReview(actor,req.method==='GET'?'list':'reconcile',screenOwner),403,'OPERATOR_REQUIRED')
      let result
      if(req.method==='GET'){
        const before=url.searchParams.get('before')
        const status=url.searchParams.get('status')||'pending'
        check(['pending','all'].includes(status)&&(!before||/^[1-9]\d{0,14}$/.test(before)),400,'INVALID_FILTER')
        result=await bridge.list(actor,{status,limit:20,...(before?{before:Number(before)}:{})})
      }else{
        check(req.method==='POST'&&!url.search,405,'METHOD_NOT_ALLOWED')
        const data=await readSelection(req)
        check(data&&Object.keys(data).length===5&&['userId','operationId','revision','reviewId','reason'].every(field=>Object.hasOwn(data,field)),400,'INVALID_REVIEW')
        result=await bridge.reconcile(actor,data)
      }
      await verify(current,false)
      json(res,200,{success:true,data:result})
      return true
    }
    if(path.startsWith('/chat/api/market/')){
      const {proxyMarket}=await import('./market/bridge.mjs')
      return admissions.run(req,res,()=>proxyMarket(req,res,current.userId,{dir:options.dir,routes:options.routes}))
    }
    if(path!=='/chat/api/bridge/groups')check(current.groupId,403,'SELECT_GROUP')
    return admissions.run(req,res,()=>bridge(req,res,current))
  }
  const handle=async(req,res)=>{try{return await serve(req,res)}catch(e){options.onError?.(e);respondError(res,e);return true}}
  handle.start=start
  handle.close=async()=>{
    clearInterval(timer)
    await Promise.all([...sessions.values()].map(invalidate))
    service?.close();internal?.close();workbench?.close()
    remix.close()
    await bridge.close()
  }
  return handle
}
