import {execFile,spawn} from 'node:child_process'
import {lstat,mkdtemp,open,rm,unlink,writeFile} from 'node:fs/promises'
import {Writable} from 'node:stream'
import {fileURLToPath} from 'node:url'
import {isAbsolute,join,resolve} from 'node:path'
import {BridgeError,check} from '../bridge/account.mjs'
import {inspectMedia,limits} from '../bridge/reference-validation.mjs'

const binary=process.env.CHEAPBUDDY_FFMPEG_PATH??fileURLToPath(new URL('../../.local/bin/ffmpeg',import.meta.url))
const probe=process.env.CHEAPBUDDY_FFPROBE_PATH??fileURLToPath(new URL('../../.local/bin/ffprobe',import.meta.url))
function transform(program,bytes,args,maxBuffer){
  check(isAbsolute(program),503,'MEDIA_INSPECTION_UNAVAILABLE')
  return new Promise((resolve,reject)=>{
    const child=execFile(program,['-v','error','-protocol_whitelist','pipe',...args],{
      encoding:'buffer',timeout:60000,env:{LANG:'C'},maxBuffer
    },(error,output)=>error?reject(error):resolve(output))
    child.stdin.on('error',()=>{})
    child.stdin.end(bytes)
  })
}

export async function vertical(bytes,mime){
  const input=await inspectMedia(bytes,mime)
  check(input.width===1024&&input.height===1024,422,'INVALID_FRAME')
  // No stretching. The image edit prompt keeps subjects inside the centre guide.
  const result=await transform(binary,bytes,['-xerror','-threads','1','-f','image2pipe','-i','pipe:0',
    '-vf','crop=576:1024:224:0,scale=720:1280:flags=lanczos,setsar=1','-frames:v','1',
    '-threads','1','-c:v','png','-f','image2pipe','pipe:1'],limits.image.bytes)
  const output=await inspectMedia(result,'image/png')
  check(output.width===720&&output.height===1280,422,'INVALID_FRAME')
  return result
}

// MP4 can place moov after mdat. The demuxer needs a seekable input, but it
// must not be able to open local paths or network URLs in external tracks.
function remux(fd){
  check(isAbsolute(binary),503,'MEDIA_INSPECTION_UNAVAILABLE')
  return new Promise((resolve,reject)=>{
    const child=spawn(binary,['-v','error','-nostdin','-xerror','-protocol_whitelist','fd',
      '-enable_drefs','0','-use_absolute_path','0','-f','mov','-fd','3','-i','fd:','-map','0:v:0',
      '-an','-sn','-dn','-map_metadata','-1','-map_chapters','-1','-c:v','copy','-movflags',
      'frag_keyframe+empty_moov+default_base_moof','-f','mp4','pipe:1'],{
      stdio:['ignore','pipe','pipe',fd],timeout:60000,killSignal:'SIGKILL',env:{LANG:'C'}
    })
    const parts=[]
    let size=0,diagnostic=''
    const unavailable=()=>reject(new BridgeError(503,'MEDIA_INSPECTION_UNAVAILABLE'))
    child.once('error',unavailable)
    child.stderr.on('data',data=>{if(diagnostic.length<1024)diagnostic+=data.toString('utf8',0,1024)})
    child.stdout.on('data',data=>{
      size+=data.length
      if(size>limits.video.bytes)child.kill('SIGKILL')
      else parts.push(data)
    })
    child.once('close',(code,signal)=>{
      if(size>limits.video.bytes)return reject(new BridgeError(422,'INVALID_FILM'))
      if(signal||/Unrecognized option|Protocol not found|Option .* not found/i.test(diagnostic))return unavailable()
      if(code!==0||!size)return reject(new BridgeError(422,'INVALID_FILM'))
      resolve(Buffer.concat(parts,size))
    })
  })
}
const workspace=fileURLToPath(new URL('../../.local/',import.meta.url))
async function seekableMovie(bytes,dir){
  check(isAbsolute(dir),503,'PRIVATE_STORE_REQUIRED')
  const root=await lstat(resolve(dir))
  check(root.isDirectory()&&!(root.mode&0o022)&&(!process.getuid||root.uid===process.getuid()),503,'PRIVATE_STORE_REQUIRED')
  const scratch=await mkdtemp(join(dir,'remix-film-'))
  try{
    const path=join(scratch,'input.mp4')
    await writeFile(path,bytes,{mode:0o600,flag:'wx'})
    const file=await open(path,'r')
    try{
      await unlink(path)
      return await remux(file.fd)
    }finally{await file.close()}
  }finally{await rm(scratch,{force:true,recursive:true})}
}

export async function silentMovie(bytes,seconds,dir=workspace){
  check(Buffer.isBuffer(bytes)&&bytes.length>=12&&bytes.length<=limits.video.bytes&&
    bytes.toString('latin1',4,8)==='ftyp',422,'INVALID_FILM')
  const result=await seekableMovie(bytes,dir)
  const info=JSON.parse(await transform(probe,result,['-f','mov','-enable_drefs','0','-use_absolute_path','0',
    '-max_pixels','1200000','-i','pipe:0','-show_streams','-count_frames','-of','json'],65536))
  const [v]=info.streams
  check(v?.avg_frame_rate,422,'INVALID_FILM')
  const [num,den]=v.avg_frame_rate.split('/').map(Number)
  const fps=num/den
  check(info.streams.length===1&&v.codec_type==='video'&&['h264','hevc'].includes(v.codec_name)&&
    v.width===768&&Math.abs(v.height-1366)<=2&&fps>0&&fps<=60&&
    Math.abs(Number(v.nb_read_frames)/fps-seconds)<=1/fps+0.001&&
    Math.abs(Number(v.duration)-seconds)<=1/fps+0.05,422,'INVALID_FILM')
  return result
}
export async function content(scope,runId,operation){
  let mime,total=0
  const parts=[]
  const stream=new Writable({
    write(chunk,_,done){
      total+=chunk.length
      if(total>limits.video.bytes)return done(new BridgeError(422,'INVALID_FILM'))
      parts.push(chunk)
      done()
    }
  })
  stream.writeHead=(status,headers)=>{
    check(status===200,502,'OUTPUT_MISSING')
    mime=headers['Content-Type']
  }
  await scope.run(runId,'tasks/'+operation+'/content',{},stream)
  check(mime&&total>0,502,'OUTPUT_MISSING')
  return {bytes:Buffer.concat(parts),mime}
}
