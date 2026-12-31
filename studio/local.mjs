import {media,mediaModels,billingReceipt,proposal,openFixtureReceipts} from './bridge/fixtures.mjs'
import {spawn} from 'node:child_process'
import {createHash} from 'node:crypto'
import {createServer,request} from 'node:http'
import {resolve} from 'node:path'
import {writeFileSync as writeToolSample} from 'node:fs'
import {studioPolicy} from './market/policy.mjs'
import {createChatHandler} from './server.mjs'
import {root,fresh} from './runtime.mjs'
import {fixtureInput as receiveReference} from './bridge/reference-fixture.mjs'
import {readJson} from './bridge/account.mjs'

if(process.argv[2]!=='--fixtures')throw Error('Use --fixtures for isolated local testing')
process.chdir(root)
process.env.CB_MARKET_SECRET=fresh()
process.once('exit',await openFixtureReceipts(resolve('.local/fixture-journal')))
const routes=[{groupId:1,id:'demo',label:'Local Test',protocol:'chat',tools:true,webSearch:true,parameters:['temperature','top_p','max_tokens','tool_choice','response_format'],modalities:['text','image','pdf','audio','video'],inputPerMillion:1,outputPerMillion:2,contextWindow:128000,maxOutputTokens:8192}]
routes.push({...routes[0],modalities:['text','image'],id:'demo2',webSearch:false,label:'Local Test 2',inputPerMillion:2,outputPerMillion:3})
const children=[]
function child(bin,args,extra){
  const proc=spawn(bin,args,{stdio:'inherit',env:{PATH:process.env.PATH,HOME:process.env.HOME,TMPDIR:process.env.TMPDIR,...extra}})
  children.push(proc)
  return proc
}
const quit=()=>{for(const proc of children)proc.kill('SIGTERM')}
process.once('exit',quit)
process.once('SIGTERM',()=>process.exit())
process.once('SIGINT',()=>process.exit())
child('bash',['studio/market/start.sh'],{CB_MARKET_SECRET:process.env.CB_MARKET_SECRET,CB_MARKET_ADMINS:'42,43',CB_OPERATIONS_ADMINS:'42'})
child(process.execPath,['scripts/start.mjs'],{HOST:'127.0.0.1',PORT:'4784'})
const profile=id=>({id,email:'tester'+id+'@example.invalid',username:'Local '+id,status:'active',balance:20,role:'user'})
const listen=(port,fn)=>new Promise((ok,fail)=>{
  const app=createServer((req,res)=>void Promise.resolve(fn(req,res)).catch(e=>{console.error('local request:',e.message);if(!res.headersSent)res.writeHead(500);res.end()}))
  app.once('error',fail).listen(port,'127.0.0.1',ok)
})
function response(res,obj,status=200){
  res.writeHead(status,{'content-type':'application/json','cache-control':'no-store'})
  res.end(JSON.stringify(obj))
}
const token=id=>'local-only-user-'+id
async function substitute(req,res){
  const path=new URL(req.url,'http://127.0.0.1').pathname
  const user=Number(req.headers.authorization?.match(/^Bearer local-only-user-(1|2|3|42|43)$/)?.[1])
  const ok=data=>response(res,{code:0,data})
  if(path==='/api/v1/auth/login'&&req.method==='POST'){
    const login=await readJson(req,2048)
    const id=Number(login.email?.match(/^tester(1|2|3|42|43)@example\.invalid$/)?.[1])
    if(!id||login.password!=='local-demo')return response(res,{code:401,message:'Use a local fixture account'},401)
    return ok({access_token:token(id),user:profile(id)})
  }
  if(path==='/api/v1/settings/public')return ok({registration_enabled:false,turnstile_enabled:false})
  if(['/api/v1/credits/policy','/api/v1/advent/campaign'].includes(path)&&req.method==='GET'){
    if(['http://127.0.0.1:4781','http://127.0.0.1:4782'].includes(req.headers.origin)){
      res.setHeader('Access-Control-Allow-Origin', req.headers.origin)
      res.setHeader('Vary','Origin')
    }
    return response(res,{success:true,data:{enabled:false}})
  }
  if(!user)return response(res,{code:401},401)
  if(path==='/api/v1/user/profile')return ok(profile(user))
  if(path==='/api/v1/groups/available')return ok([{id:1,name:'Local Studio',subscription_type:'standard',status:'active'}])
  if(path==='/api/v1/keys')return ok([{id:user,user_id:user,group_id:1,key:token(user),status:'active'}])
  if(path==='/v1/models')return response(res,{data:[...routes.map(({id})=>({id,type:'text'})),...mediaModels]})
  if(path==='/v1/media'&&await receiveReference(req,res))return
  if(path.startsWith('/v1/')&&await media(req,res))return
  if(path==='/v1/chat/completions'){
    const body=await readJson(req,140*1024*1024)
    // Fixture diagnostics record built-in names only. Never record customer prompts, argument values or IDs of personal tools.
    if(Array.isArray(body.tools)){
      const names=body.tools.map(t=>t.function?.name).filter(n=>typeof n==='string'&&/^[a-zA-Z][a-zA-Z0-9_]{0,70}$/.test(n)&&!/^mcp_|^ext_/.test(n)).sort()
      writeToolSample(resolve('.local/fixture-journal','builtin-tools-'+user+'.json'),JSON.stringify([...new Set(names)]),{mode:0o600})
    }
    if(proposal(body,res))return
    if(body.web_search_options){
      const allowed=body.model==='demo'&&body.messages?.length===2&&body.messages[0].role==='system'&&body.messages[1].content==='月球公转周期'&&!body.tools
      const annotations=allowed?[{type:'url_citation',url_citation:{url:'https://sources.example.org/lunar-period',title:'月球轨道资料（模拟）'}}]:[]
      const message={role:'assistant',content:allowed?'本地模拟检索。':'没有可核验的模拟来源。',annotations}
      return response(res,{model:body.model,choices:[{message,finish_reason:'stop'}]})
    }
    console.log('fixture: completion, turns',body.messages.length)
    const source=JSON.stringify(body.messages.findLast(m=>m.role==='tool')??{}).includes('sources.example.org/lunar-period')
    const message={role:'assistant',content:'本地模型回执 · '+body.messages.filter(m=>m.role==='user').length+'\n\n**Local Studio**'}
    if(body.messages.some(m=>m.role==='system'&&JSON.stringify(m.content).includes('Return only JSON with')&&JSON.stringify(m.content).includes('findings')))
      message.content=JSON.stringify({summary:'Two-shot continuity reviewed.',findings:['Match the eyeline before the cut.']})
    if(source)message.content='[月球轨道资料（模拟）](https://sources.example.org/lunar-period)'
    const meta={id:'chatcmpl-'+fresh().slice(0,8),model:body.model,created:Math.floor(Date.now()/1000)}
    if(!body.stream)return response(res,{...meta,object:'chat.completion',choices:[{index:0,message,finish_reason:'stop'}]})
    res.writeHead(200,{'content-type':'text/event-stream','cache-control':'no-store'})
    for(const delta of [{role:'assistant'},...message.content.split(' ').map(content=>({content:content+' '})),null]){
      if(res.destroyed)break
      const chunk={...meta,object:'chat.completion.chunk',choices:[{index:0,delta:delta||{},finish_reason:delta?null:'stop'}]}
      if(!delta)chunk.usage={prompt_tokens:32,completion_tokens:9,total_tokens:41}
      res.write('data: '+JSON.stringify(chunk)+'\n\n')
      await new Promise(r=>setTimeout(r,120))
    }
    res.end('data: [DONE]\n\n')
    return
  }
  return response(res,{code:404},404)
}
await listen(4783,substitute)
// Stable test identities only. Separate from real accounts and from other worktrees.
const fixtureId=label=>createHash('sha256').update('fixture-only:'+root+':'+label).digest('hex')
let comparison
const handle=createChatHandler({
  studioPolicy,
  onFixtureSession:s=>comparison?.(s),
  billingReceipt,routes,accountBase:'http://127.0.0.1:4783',relayBase:'http://127.0.0.1:4783',
  instance:fixtureId('instance'),accountSecret:fixtureId('mapping'),
  data:resolve('.local/fixture-data','local-demo'),
  dir:resolve('.local/fixture-journal'),runtimeEnv:{CB_TEST_FIXTURES:'local-only',FARI_STUDIO_AUTOMATIONS:'1'},
  onError:e=>console.error('studio request:',e.message)
})
const runtime=await handle.start()
await listen(4780,async(req,res)=>{
  if(req.headers.host!=='127.0.0.1:4780')return response(res,{},403)
  if(/^\/api\/v1\/templates(?:\/|\?|$)/.test(req.url))req.url=req.url.replace('/api/v1/templates','/chat/remix/api/templates')
  if(req.url.startsWith('/api/'))return substitute(req,res)
  if(await handle(req,res))return
  const upstream=request({port:4784,host:'127.0.0.1',method:req.method,path:req.url,headers:{accept:req.headers.accept||'*/*'}},r=>{
    res.writeHead(r.statusCode,r.headers);r.pipe(res)
  })
  upstream.on('error',()=>res.writeHead(502).end())
  req.pipe(upstream)
})
console.log('Local fixtures ready at http://127.0.0.1:4780/chat/')
let active=false
async function compare(){
  if(active)return
  active=true
  const origin='http://127.0.0.1:4780'
  let state
  try {
    const headers={origin,'content-type':'application/json',authorization:'Bearer '+token(43)}
    const initial=await fetch(origin+'/chat/api/session',{method:'POST',headers,body:'{}'})
    headers.cookie=initial.headers.getSetCookie().map(x=>x.split(';')[0]).join('; ')
    comparison=s=>{if(s.userId===43)state=s}
    const group=await fetch(origin+'/chat/api/group',{method:'POST',headers,body:JSON.stringify({groupId:1,keyId:43})})
    comparison=null
    if(!group.ok||!state)throw Error('Could not create isolated test account')
    // A fresh browser visits the raw Fari adapter and the adapted origin separately.
    const test=spawn('/usr/bin/python3',['studio/compare.py'],{stdio:['pipe','inherit','inherit']})
    test.stdin.end(JSON.stringify({raw:state.auth.session,app:group.headers.getSetCookie().map(x=>x.split(';')[0])}))
    await new Promise(resolve=>test.on('close',code=>{console.log('Screen comparison finished',code);resolve()}))
  }finally{active=false;comparison=null}
}
process.on('SIGUSR2',()=>void compare().catch(e=>console.error(e.message)))
