// Loopback test worker for macOS. No external endpoints, project mounts, shell tools or production keys.
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {randomBytes} from 'node:crypto'
import {modelRunner} from './fixtures/models.mjs'
import {filmRunner} from './fixtures/film.mjs'
import {signedExtensions} from './fixtures/extensions.mjs'
import {mkdtemp,realpath,rm,writeFile,mkdir} from 'node:fs/promises'
import {rmSync} from 'node:fs'
import {join,dirname} from 'node:path'
import {once} from 'node:events'
import {createAccountMediaBridge} from './fari/services/web/toonflow/account-media-bridge.mjs'
import {createAccountMediaPool} from './fari/services/web/toonflow/account-media-pool.mjs'
import {createAccountMediaWorker,videoOperationArguments} from './fari/services/web/toonflow/account-media-worker.mjs'
import {prepareRetakeClip,spliceRetake} from './fari/services/web/toonflow/account-media-retake.mjs'
import {runAccountFfmpegProgram} from './fari/services/web/toonflow/account-ffmpeg-program.mjs'

const exec=promisify(execFile)
const limited=`(version 1)
(allow default)
(deny network*)
(deny file-read-data)
(allow file-read-data (literal "/") (subpath (param "JOB")) (literal (param "TOOL")) (subpath "/System") (subpath "/usr/lib") (subpath "/usr/share") (subpath "/Library/Fonts") (subpath "/dev") (subpath "/private/var/db/timezone"))
(deny file-write*)
(allow file-write* (subpath (param "JOB")) (literal "/dev/null"))
`
const quoted=s=>"'"+s.replaceAll("'","'\\''")+"'"
async function binaries(local,job) {
  const files={scratch:job}
  for(const tool of ['ffmpeg','ffprobe']){
    const exe=await realpath(join(local,'bin',tool))
    files[tool]=join(job,tool)
    const command=['/usr/bin/sandbox-exec','-D','JOB='+job,'-D','TOOL='+exe,'-p',limited,exe].map(quoted).join(' ')
    await writeFile(files[tool],'#!/bin/sh\nexec '+command+' "$@"\n',{flag:'wx',mode:0o500})
  }
  return files
}
export async function startFixtureWorker(runtime) {
  if(process.env.CB_TEST_FIXTURES!=='local-only'||process.platform!=='darwin')throw Error('Only local macOS fixtures are supported')
  const local=dirname(runtime)
  const scratch=await mkdtemp(join(local,'jobs-'))
  const socketRoot=await realpath(await mkdtemp('/tmp/cb-media-'))
  const token=randomBytes(32).toString('hex')
  const packages=join(runtime,'packages/ffmpeg/src')
  const {createFfmpeg}=await import(join(packages,'runtime.ts'))
  const {executeRemoteFfmpeg}=await import(join(packages,'remote.ts'))
  const catalog=await signedExtensions(runtime,scratch)
  const runOpuscar=await filmRunner(runtime,scratch,{ffmpeg:join(local,'bin/ffmpeg'),ffprobe:join(local,'bin/ffprobe')})
  const modelWorker=await modelRunner(runtime,scratch)
  const worker=createAccountMediaWorker({modelWorker,runOpuscar,runExtension:catalog.runner,mode:'shared-pool',token,scratch,ffmpeg:join(local,'bin/ffmpeg'),
    pool:createAccountMediaPool({maxRunning:2,maxModelRunning:1,maxWaiting:8}),
    async runSandbox({lease,...task}){
      const cwd=dirname(task.input)
      const {ffmpeg}=await binaries(local,cwd)
      if(task.operation==='splice')return spliceRetake({...task,ffmpeg})
      if(task.operation==='retake-trim')return prepareRetakeClip({...task,ffmpeg})
      await exec(ffmpeg,videoOperationArguments(task),{cwd,signal:task.signal,killSignal:'SIGKILL',env:{LANG:'C'},maxBuffer:16384})
    },
    async runFfmpeg(frame,signal){
      const job=await mkdtemp(join(scratch,'task-'))
      try{
        const tools=await binaries(local,job)
        return await runAccountFfmpegProgram(frame,{...tools,createFfmpeg,executeRemoteFfmpeg,signal})
      }finally{await rm(job,{recursive:true,force:true})}
    }
  })
  const release=()=>{
    worker.close()
    for(const folder of [socketRoot,scratch])rmSync(folder,{recursive:true,force:true})
  }
  process.once('exit',release)
  const ready=once(worker,'listening')
  worker.listen(join(socketRoot,'media-pool.sock'))
  await ready
  const bridge=createAccountMediaBridge({mode:'shared-pool',socketRoot,token})
  return {bridge,catalog,release}
}
