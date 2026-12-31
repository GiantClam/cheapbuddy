import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {createChatHandler} from './server.mjs'

async function listener(t,handler) {
  const server=createServer(handler)
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>server.close())
  return 'http://127.0.0.1:'+server.address().port
}
async function setup(t) {
  const revoked=[]
  const data={now:1000,owner:1,hasKey:true}
  let handle
  const entry=await listener(t,(req,res)=>handle(req,res))
  const origin=await listener(t,(req,res)=>res.writeHead(404).end())
  const adapter=await listener(t,(req,res)=>{
    assert.equal(req.headers.cookie,'private=server-side')
    assert.equal(req.headers.authorization,undefined)
    assert.equal(req.headers['x-fari-studio-credit-grant'],undefined)
    if(req.url==='/api/full')return res.writeHead(507).end('private storage path')
    res.writeHead(200,{'set-cookie':'private=hidden','content-type':'application/json'}).end('{"ok":true}')
  })
  const tmp=createServer().listen(0,'127.0.0.1')
  await once(tmp,'listening')
  const studio='http://127.0.0.1:'+tmp.address().port
  tmp.close()
  const runtime={
    launch:async userId=>({userId,session:'private=server-side'}),
    revoke:async s=>revoked.push(s.userId),close(){}
  }
  async function profile(url,init){
    if(new Headers(init.headers).get('authorization')!=='Bearer local-grant'||!data.owner)return new Response('{}',{status:401})
    const reply=value=>Response.json({code:0,data:value})
    const path=new URL(url).pathname
    if(path.endsWith('/profile'))return reply({id:data.owner,balance:1,status:'active'})
    if(path.endsWith('/groups/available'))return reply([{id:3,name:'allowed',status:'active',subscription_type:'standard'}])
    if(path.endsWith('/keys'))return reply(data.hasKey?[{id:6,status:'active',group_id:3,key:'test',user_id:data.owner}]:[])
    throw Error('unexpected profile request')
  }
  handle=createChatHandler({runtime,webOrigin:entry,accountBase:origin,relayBase:origin,
    adapterOrigin:adapter,studioOrigin:studio,now:()=>data.now,fetch:profile,routes:[]})
  t.after(()=>handle.close())
  const endpoint=(path,cookie='',body,extra={})=>fetch(entry+'/chat/api/'+path,{
    method:body?'POST':'GET',body:body&&JSON.stringify(body),headers:{origin:entry,
      'content-type':'application/json',cookie,authorization:'Bearer local-grant',...extra}})
  const cookies=r=>r.headers.getSetCookie().map(s=>s.split(';')[0]).join('; ')
  const login=async()=>{
    const r=await endpoint('session','',{})
    assert.equal(r.status,200)
    assert.ok(r.headers.getSetCookie().every(s=>/HttpOnly; SameSite=Strict/.test(s)))
    assert.deepEqual(await r.json(),{userId:data.owner,studioOrigin:studio})
    return cookies(r)
  }
  const group=async(owner=undefined)=>{
    const r=await endpoint('group',owner||await login(),{groupId:3,keyId:6})
    assert.equal(r.status,200)
    assert.deepEqual(await r.json(),{userId:data.owner,studioOrigin:studio,groupId:3,keyId:6})
    return cookies(r)
  }
  return {data,entry,studio,revoked,login,group,endpoint}
}
test('storage diagnostics suppress local paths and keep the selected locale',async t=>{
  const {entry,group,studio}=await setup(t)
  const cookie=await group()
  for(const lang of ['en','zh']){
    const launch=await fetch(entry+'/chat/studio/?lang='+lang,{headers:{cookie},redirect:'manual'})
    assert.equal(launch.status,303)
    const denied=await fetch(studio+'/api/full',{headers:{cookie}})
    assert.equal(denied.status,507)
    const result=await denied.json()
    assert.match(result.message,lang==='zh'?/存储空间不足/:/Storage is full/)
    assert.doesNotMatch(JSON.stringify(result),/private storage path/)
  }
})
test('launch and API errors keep their document language when a second tab switches locales',async t=>{
  const {entry,studio,group}=await setup(t)
  const cookie=await group()
  const launches=await Promise.all(['zh','en'].map(async lang=>{
    const r=await fetch(entry+'/chat/studio/?lang='+lang,{headers:{cookie},redirect:'manual'})
    assert.equal(r.headers.get('location'),studio+'/?lang='+lang)
    return lang
  }))
  for(const lang of launches){
    const denied=await fetch(studio+'/api/full',{headers:{cookie,'x-cb-language':lang}})
    assert.match((await denied.json()).message,lang==='zh'?/存储空间不足/:/Storage is full/)
  }
})
test('rejects visitors, unauthorized origins and missing group membership',async t=>{
  const {data,login,endpoint}=await setup(t)
  assert.equal((await endpoint('session')).status,401)
  assert.equal((await endpoint('session','',{}, {origin:'http://invalid.test'})).status,403)
  assert.equal((await endpoint('session','',{}, {authorization:'Bearer denied'})).status,401)
  const cookie=await login()
  assert.equal((await endpoint('group',cookie,{groupId:2,keyId:6})).status,403)
  assert.equal((await endpoint('group',cookie,{groupId:3,keyId:8})).status,403)
  data.hasKey=false
  assert.equal((await endpoint('group',cookie,{groupId:3,keyId:6})).status,403)
})
test('A16 · all 165 original route methods require a current studio grant at the outer boundary',async t=>{
  const source=await import('./fari/services/web/toonflow/shared-routes.mjs')
  const methods=['projectAgentRoutes','personalAssetRoutes','adventureRoutes','studioModeRoutes','workspaceModelRoutes','canvasNodeToolRoutes']
  const paths=new Set(methods.flatMap(key=>source[key]))
  assert.equal(paths.size,165)
  const {studio,login,group,entry}=await setup(t)
  const request=async(cookie,expected)=>{
    for(const key of paths){
      const [method,path]=key.split(' ')
      assert.ok(path.startsWith('/api/'))
      const res=await fetch(studio+path,{method,headers:{cookie,origin:studio,'x-toonflow-workspace':'1'}})
      assert.equal(res.status,expected,key)
      await res.body?.cancel()
    }
  }
  const pending=await login()
  const active=await group()
  await request('',401)
  await request(pending,401)
  // The in-memory adapter in setup() asserts server-only credentials. No
  // original route implementation or production operation is executed here.
  await request(active,200)
  assert.equal((await fetch(entry+'/chat/api/session',{method:'DELETE',headers:{origin:entry,cookie:active}})).ok,true)
  await request(active,401)
})
test('grant rotation and API allowlist isolate the native runtime',async t=>{
  const {studio,login,group,endpoint,revoked}=await setup(t)
  const first=await login(), cookie=await group(first)
  assert.equal((await endpoint('session',first)).status,401)
  const headers={cookie,authorization:'Bearer spoof','x-fari-studio-credit-grant':'spoof'}
  assert.equal((await fetch(studio+'/_fari/authorize',{headers})).status,404)
  assert.equal((await fetch(studio+'/api/project',{method:'POST',headers})).status,403)
  const proxied=await fetch(studio+'/api/project',{headers})
  assert.equal(proxied.status,200)
  assert.equal(proxied.headers.get('set-cookie'),null)
  await group(cookie)
  assert.deepEqual(revoked,[1])
  assert.equal((await fetch(studio+'/api/project',{headers})).status,401)
})
test('server rejects revoked token or account change before another download',async t=>{
  const {data,studio,group,endpoint,revoked}=await setup(t)
  const cookie=await group()
  data.owner=2
  assert.equal((await fetch(studio+'/api/assets/download',{headers:{cookie}})).status,401)
  data.owner=1
  assert.equal((await endpoint('session',cookie)).status,401)
  const again=await group()
  data.owner=0
  assert.equal((await endpoint('session',again)).status,401)
  assert.deepEqual(revoked,[1,1])
})
test('expiry and explicit logout both revoke the old credentials',async t=>{
  const {data,entry,group,endpoint,revoked}=await setup(t)
  const cookie=await group()
  data.now+=3600000
  assert.equal((await endpoint('session',cookie)).status,401)
  const other=await group()
  const logout=await fetch(entry+'/chat/api/session',{method:'DELETE',headers:{cookie:other,origin:entry}})
  assert.ok(logout.headers.getSetCookie().every(s=>s.includes('Max-Age=0')))
  assert.equal((await endpoint('session',other)).status,401)
  assert.deepEqual(revoked,[1,1])
})
