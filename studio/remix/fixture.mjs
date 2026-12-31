// Standalone visual checks with the actual /chat session and group handlers.
import {createServer} from 'node:http'
import {randomUUID} from 'node:crypto'
import {readFileSync,mkdtempSync,rmSync} from 'node:fs'
import {resolve} from 'node:path'
import {billingReceipt,fixturePrice,media,mediaModels,openFixtureReceipts} from '../bridge/fixtures.mjs'
import {fixtureInput} from '../bridge/reference-fixture.mjs'
import {createChatHandler} from '../server.mjs'
import {openRemixStore} from './store.mjs'
if(process.argv[2]!=='--local-check')throw Error('Explicit isolated fixture required')
export async function startFixture(){
  const dir=resolve(mkdtempSync('.local/remix/qa-')),store=openRemixStore(dir,'.local/remix')
  const rows=store.rows.filter(row=>row.driving_video_url)
  if(import.meta.main)for(const owner of [1,10,11,12,13,14,15,16,17])for(const [i,status] of ['completed','processing','cancelled','failed'].entries()){
    const row=rows[i]
    store.deliver(owner,row.id,status==='completed'?readFileSync('.local/remix/media/'+row.slug+'.mp4'):null,status,true)
  }
  store.close()
  const closeReceipts=await openFixtureReceipts(dir)
  const server=createServer()
  await new Promise((ok,fail)=>server.once('error',fail).listen(import.meta.main?4790:0,'127.0.0.1',ok))
  const address='127.0.0.1:'+server.address().port
  const host='http://'+address
  const channel=randomUUID()
  const allowed=new Set([1,2,3])
  const handler=createChatHandler({webOrigin:host,studioOrigin:'http://127.0.0.1:'+(import.meta.main?4792:0),
   adapterOrigin:'http://127.0.0.1:'+(import.meta.main?4791:0),
   accountBase:host,relayBase:host,dir,runtime:{async launch(userId){return {userId,session:'fixture'}},async revoke(){},close(){}},
   runtimeEnv:{CB_TEST_FIXTURES:'local-only'},routes:[],onError:e=>console.error(e.message),
   billingReceipt,
   // Only the isolated production test accounts can submit simulated jobs.
   reviewRemixMedia:(owner,bytes,mime,stage)=>allowed.has(owner)&&bytes?.length>0&&
    ['input','output'].includes(stage)&&['image/jpeg','image/png','image/webp','video/mp4'].includes(mime),
   fetch:async(url,init)=>{
    const {origin,pathname,searchParams}=new URL(url)
    if(origin!==host)throw Error('Unexpected upstream origin')
    const headers=new Headers(init.headers),auth=headers.get('authorization')
    if(pathname.startsWith('/v1/')){
      const owner=Number(auth?.match(/^Bearer local-only-user-(1|2|3|1[0-7])$/)?.[1])
      if(!owner)return new Response('',{status:401})
      if(pathname==='/v1/models')return Response.json({data:mediaModels})
      // Screenshot accounts can read the same quote but cannot dispatch media.
      if(pathname==='/v1/pricing'){
        const price=fixturePrice(searchParams)
        return Response.json(price,{status:price.code?400:200})
      }
      if(!allowed.has(owner))return new Response('',{status:403})
      headers.set('x-local-remix',channel)
      return fetch(url,{...init,headers,redirect:'error'})
    }
    const user=Number(auth?.match(/^Bearer fixture-(1|2|3|1[0-7])$/)?.[1])
    if(!user)return new Response('',{status:401})
    const reply=data=>Response.json({code:0,data})
    if(pathname==='/api/v1/user/profile')return reply({id:user,status:'active',balance:10})
    if(pathname==='/api/v1/groups/available')return reply([{id:1,name:'Test',status:'active',subscription_type:'standard'}])
    if(pathname==='/api/v1/keys')return reply([{id:user,status:'active',group_id:1,user_id:user,key:'local-only-user-'+user}])
    throw Error('Unexpected upstream request')
   }})
  server.on('request',async(req,res)=>{
   if(req.socket.remoteAddress!=='127.0.0.1'||req.headers.host!==address)return res.writeHead(403).end()
   if(req.url.startsWith('/v1/')){
     if(req.headers['x-local-remix']!==channel)return res.writeHead(403).end()
     try{
       if(await fixtureInput(req,res)||await media(req,res))return
       return res.writeHead(404).end()
     }catch{return res.writeHead(500).end()}
   }
   if(await handler(req,res))return
   if(['/cheapbuddy-mark.svg','/fari/logo-symbol.png'].includes(req.url))return res.writeHead(200,{'Content-Type':req.url.endsWith('svg')?'image/svg+xml':'image/png'}).end(readFileSync((req.url.endsWith('svg')?'dist':'public')+req.url))
   res.writeHead(404).end()
  })
  return {host,dir,async close(){
    await new Promise(resolve=>server.close(resolve))
    await handler.close()
    closeReceipts()
    if(!import.meta.main)rmSync(dir,{recursive:true,force:true})
  }}
}
if(import.meta.main){
  const app=await startFixture()
  console.log(app.host)
  const stop=()=>app.close().then(()=>process.exit())
  process.once('SIGINT',stop)
  process.once('SIGTERM',stop)
}
