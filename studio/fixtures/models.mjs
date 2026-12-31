// Only the native local-model entry point, with a new offline sandbox for every call.
import {spawn} from 'node:child_process'
import {mkdtemp,realpath,rm,access} from 'node:fs/promises'
import {join,dirname} from 'node:path'
import {once} from 'node:events'
import {Readable} from 'node:stream'
import {pipeline} from 'node:stream/promises'
import {accountModelIds,defaultModelTimeoutMs,modelWorkerTimeoutExitCode,readAccountModelBytes,tensorResponseLimit,
  validateModelMediaTimeout} from '../fari/services/web/toonflow/account-model-protocol.mjs'
import {ffmpegFrameLimit,unpackFfmpegFrame} from '../fari/services/web/toonflow/account-ffmpeg-protocol.mjs'
const profile=`(version 1)
(allow default)
(deny network*)
(deny file-read-data)
(allow file-read-data (literal "/") (subpath (param "TMP")) (subpath (param "APP")) (subpath (param "ASSETS"))
  (subpath (param "BIN")) (subpath (param "MEDIA")) (subpath (param "FARI")) (literal (param "BUN"))
  (subpath "/System") (subpath "/usr/lib") (subpath "/usr/share") (subpath "/Library/Fonts") (subpath "/dev")
  (subpath "/private/var/db/timezone") (literal "/private/etc/localtime"))
(deny file-write*)
(allow file-write* (subpath (param "TMP")) (literal "/dev/null"))
`
export async function modelRunner(runtime,scratch) {
  if(process.env.CB_TEST_FIXTURES!=='local-only'||process.platform!=='darwin')throw Error('Local macOS fixtures only')
  const root=dirname(runtime)
  const assets=join(root,'models/model-assets'), bin=join(root,'bin')
  try{await access(assets)}catch{return}
  const bun=await realpath(join(bin,'bun'))
  const files={APP:runtime,BIN:bin,ASSETS:assets,MEDIA:join(root,'media'),BUN:bun,
    FARI:join(dirname(root),'studio/fari/services/web/toonflow')}
  async function execute(kind,body,signal,limit,timeout=defaultModelTimeoutMs) {
    const tmp=await mkdtemp(join(scratch,'model-'))
    const params=Object.entries({...files,TMP:tmp}).flatMap(([k,v])=>['-D',k+'='+v])
    const server=join(runtime,'apps/server')
    const args=[...params,'-p',profile,bun,'--no-env-file',join(server,'src/fariModelWorker.ts'),kind,assets,String(timeout)]
    const child=spawn('/usr/bin/sandbox-exec',args,{cwd:server,detached:true,
      env:{PATH:bin+':/usr/bin:/bin',LANG:'C.UTF-8',HOME:tmp,TMPDIR:tmp},stdio:['pipe','pipe','pipe']})
    const cleanup=()=>{if(child.pid)try{process.kill(-child.pid,'SIGKILL')}catch{}}
    const done=once(child,'exit')
    signal.addEventListener('abort',cleanup,{once:true})
    const timer=setTimeout(cleanup,timeout)
    let error=''
    child.stderr.on('data',b=>{error=(error+b).slice(-1600)})
    try{
      signal.throwIfAborted()
      const [bytes,,[code]]=await Promise.all([
        readAccountModelBytes(child.stdout,limit),pipeline(Readable.from(body?[body]:[]),child.stdin),done])
      signal.throwIfAborted()
      if(code!==0)throw Object.assign(Error('Model worker failed'),{status:code===modelWorkerTimeoutExitCode?504:422})
      return bytes
    }catch(e){
      if(process.env.CB_MODEL_DIAGNOSTICS==='1')console.error('Model diagnostic:',error)
      throw e
    }finally{
      clearTimeout(timer)
      signal.removeEventListener('abort',cleanup)
      cleanup()
      await done.catch(()=>{})
      await rm(tmp,{recursive:true,force:true})
    }
  }
  const list=JSON.parse((await execute('catalog',null,AbortSignal.timeout(60000),16384,60000)).toString())
  if(!Array.isArray(list)||list.some(id=>!accountModelIds.has(id))||new Set(list).size!==list.length)throw Error('Invalid isolated model inventory')
  if(!list.length)return
  return {ids:new Set(list),async run(kind,body,signal,timeoutMs){
    if(!['inference','media','subtitlePreview'].includes(kind))throw Error('Unsupported model operation')
    const timeout=kind==='media'?validateModelMediaTimeout(timeoutMs):defaultModelTimeoutMs
    const reply=await execute(kind,body,signal,kind==='inference'?tensorResponseLimit:ffmpegFrameLimit,timeout)
    if(kind!=='inference')unpackFfmpegFrame(reply)
    return reply
  }}
}
