import {randomBytes} from 'node:crypto'
import {spawn} from 'node:child_process'
import {readFileSync,existsSync,mkdirSync,writeFileSync,symlinkSync,readdirSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {resolve,join} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'


export const root=fileURLToPath(new URL('../', import.meta.url))
export const fresh=()=>randomBytes(32).toString('hex')
const local=join(root,'.local')
const runtime=join(local,'runtime')
const vendor=join(root,'studio/fari/services/web/toonflow')
// Stage the scoped adapter beside links to the pinned assets. Keep the original available for comparison.
async function scopedAdapter(){
  const dest=join(local,'adapter')
  mkdirSync(dest,{recursive:true})
  for(const entry of readdirSync(vendor)){
    if(entry==='adapter.mjs'||existsSync(join(dest,entry)))continue
    symlinkSync(join(vendor,entry),join(dest,entry))
  }
  const original=readFileSync(join(vendor,'adapter.mjs'),'utf8')
  const shared=readFileSync(join(vendor,'shared-server.mjs'),'utf8')
  const staged=shared.replace('let accountWorker;', "let accountWorker = env.CB_TEST_FIXTURES === 'local-only' ? globalThis[Symbol.for('fari.studio.accountMedia')] : undefined;")
    .replaceAll("env.FARI_STUDIO_MANAGED_EGRESS === '1' && env.FARI_STUDIO_", "(env.FARI_STUDIO_MANAGED_EGRESS === '1' || env.CB_TEST_FIXTURES === 'local-only') && env.FARI_STUDIO_")
    .replace("globalThis[Symbol.for('fari.studio.billing')] = billing;", "globalThis[Symbol.for('cheapbuddy.installBackground')]?.(billing); globalThis[Symbol.for('fari.studio.billing')] = billing;")
  if(staged===shared)throw Error('Unknown account worker contract')
  writeFileSync(join(dest,'cb-shared-server.mjs'),staged)
  const source=original.replace("path === '/api/agent/get' || path === '/api/faristudio/entitlements'",
      "path === '/api/agent/get' || path === '/api/ai/models' || path === '/api/ai/media/models' || path === '/api/faristudio/receipt' || path === '/api/faristudio/runs' || path === '/api/faristudio/filmrun' || path === '/api/multitenant/user/balance' || path === '/api/faristudio/entitlements'")
    .replace("['/api/agent', '/api/agent/answer'", "['/api/faristudio/quote', '/api/faristudio/mediaestimate', '/api/faristudio/quotecomparison', '/api/faristudio/filmestimate', '/api/faristudio/canvasvariants/quote', '/api/ai/media/price/comparison', '/api/ai/media/price', '/api/agent', '/api/agent/answer'")
    .replace('const mediaScopeKey = JSON.stringify([','const mediaScopeKey = JSON.stringify([session.state,')
    .replace('const isSharedLanguageModels = sharedId &&','const isSharedLanguageModels = !session.billingGrant && sharedId &&')
  if(source===original)throw Error('Unknown Fari adapter version')
  writeFileSync(join(dest,'adapter.mjs'),source)
  return import(join(dest,'adapter.mjs'))
}
const upstreamOrigin='http://127.0.0.1:10888'

export async function boot({webOrigin,studioOrigin,instance=fresh(),password=fresh(),accountSecret=fresh(),data,env={}}) {
  if (!readFileSync(join(runtime,'apps/server/src/utils/multiTenant/runtime.ts'),'utf8').includes('gateway.listen(creationPort, "127.0.0.1")'))
    throw Error('Run node studio/build.mjs to configure the private listener')
  const {createStudioAdapter}=await scopedAdapter()
  mkdirSync(resolve(data),{recursive:true,mode:0o700})
  const ssoSecret=fresh()
  const bun=join(local,'bin/bun')
  const worker=spawn(existsSync(bun)?bun:'bun', ['--no-env-file','--preload',join(root,'studio/loopback.mjs'),join(root,'studio/runtimeEntry.mjs'),runtime],{
    cwd:runtime,stdio:['ignore','inherit','inherit'],env:{
      ...env,HOME:local,TMPDIR:process.env.TMPDIR || '/tmp',PATH:join(local,'bin')+':'+process.env.PATH,
      TOONFLOW_SHARED_ADMIN_PASSWORD:password,TOONFLOW_SHARED_INSTANCE_ID:instance,
      TOONFLOW_DATA_DIR:resolve(data),NODE_ENV:'production'
    }})
  let adapter
  const close=()=>{adapter?.close();if(worker.exitCode===null)worker.kill('SIGTERM')}
  process.once('exit',close)
  try {
    for(let i=0;i<160;i++){
      await wait(250)
      if(worker.exitCode!==null||worker.signalCode)throw Error('Private runtime stopped')
      const id=await fetch(upstreamOrigin+'/fari-studio-shared-instance.json',{signal:AbortSignal.timeout(1000)}).then(r=>r.json()).catch(()=>null)
      if(id?.instanceId===instance) break
      if(i===159)throw Error('Studio startup timed out')
    }
    // Only the local app knows the authentication and mapping secrets. No credentials in URLs.
    adapter=createStudioAdapter({webOrigin,studioOrigin,ssoSecret,upstreamOrigin,accountSecret,sharedInstanceId:instance,
      gatewayFetch:async()=>new Response(null,{status:503})})
    await new Promise((ok,fail)=>adapter.once('error',fail).listen(+new URL(studioOrigin).port,'127.0.0.1',ok))
    const launch=async(userId,grant)=>{
      const request=async(path,init)=>{
        const response=await fetch(studioOrigin+'/_fari/'+path,{redirect:'manual',signal:AbortSignal.timeout(25000),...init})
        if(!response.ok)throw Object.assign(Error('Studio handoff failed: '+response.status+' '+path.split('?')[0]),{status:502})
        return response
      }
      const prep=await request('prepare',{method:'POST',headers:{origin:webOrigin,accept:'application/json'}})
      const {state,expires,ticket}=await prep.json()
      const proof=prep.headers.getSetCookie()[0].split(';')[0]
      const authorization=await request('authorize',{method:'POST',
        headers:{'content-type':'application/json',authorization:'Bearer '+ssoSecret},
        body:JSON.stringify({state,prepare:{ticket,expires},userId:String(userId),billingGrant:grant})})
      await authorization.body?.cancel()
      const done=await request('finish?format=json&state='+state,{headers:{cookie:proof,accept:'application/json'}})
      const session=done.headers.getSetCookie().find(s=>s.startsWith('fari-studio-session='))?.split(';')[0]
      if(!session)throw Error('Studio session not issued')
      const result=await done.json()
      return {state,userId,session,studioId:result.userId}
    }
    async function revoke({userId,state}) {
      const response=await fetch(studioOrigin+'/_fari/revoke',{method:'POST',headers:{authorization:'Bearer '+ssoSecret,'content-type':'application/json'},
        body:JSON.stringify({state,userId:String(userId)}),signal:AbortSignal.timeout(3000)})
      await response.body?.cancel()
    }
    return {worker,close,launch,revoke,adapter,studioOrigin}
  }catch(error){close();throw error}
}
