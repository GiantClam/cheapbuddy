import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {closeSync,mkdtempSync,openSync,readFileSync,readdirSync,rmSync,symlinkSync,unlinkSync} from 'node:fs'
import {join} from 'node:path'
import test from 'node:test'
import {silentMovie} from './render.mjs'

const local=join(import.meta.dirname,'../../.local')
const ffmpeg=process.env.CHEAPBUDDY_FFMPEG_PATH??join(local,'bin/ffmpeg')
const ffprobe=process.env.CHEAPBUDDY_FFPROBE_PATH??join(local,'bin/ffprobe')
function scratch(t){
  const path=mkdtempSync(join(local,'test-remix-film-'))
  t.after(()=>rmSync(path,{recursive:true,force:true}))
  return path
}
function sample(dir,{audioOnly=false}={}){
  const path=join(dir,'sample.mp4')
  const fd=openSync(path,'wx',0o600)
  // A regular seekable output produces a trailing moov, unlike the
  // pipe-based fragmented MP4 used in the end-to-end workflow fixture.
  try{
    execFileSync(ffmpeg,['-v','error','-nostdin',
      ...(!audioOnly?['-f','lavfi','-i','testsrc2=size=768x1366:rate=12']:[]),
      '-f','lavfi','-i','anullsrc=r=48000:cl=mono','-t','5','-threads','1',
      ...(!audioOnly?['-c:v','libx264','-preset','ultrafast']:[]),
      '-c:a','aac','-metadata','comment=private test marker','-f','mp4','-fd','3','fd:'],
    {stdio:['ignore','ignore','pipe',fd],timeout:15000,env:{LANG:'C'}})
  }finally{closeSync(fd)}
  const data=readFileSync(path)
  unlinkSync(path)
  return data
}
test('seekable remux preserves tail-indexed movie frames and removes sound and source tags',async t=>{
  const dir=scratch(t)
  const input=sample(dir)
  assert(input.indexOf('mdat')>0&&input.indexOf('moov')-input.indexOf('mdat')>1024*1024)
  assert(input.includes('private test marker'))
  const result=await silentMovie(input,5,dir)
  assert(!result.includes('private test marker'))
  assert(result.indexOf('moov')<result.indexOf('mdat'))
  const info=JSON.parse(execFileSync(ffprobe,['-v','error','-protocol_whitelist','pipe','-f','mov',
    '-i','pipe:0','-show_streams','-count_frames','-of','json'],{input:result,timeout:15000,env:{LANG:'C'}}))
  const [v]=info.streams
  assert.deepEqual([info.streams.length,v.codec_name,v.width,v.height,Number(v.nb_read_frames),Number(v.duration)],
    [1,'h264',768,1366,60,5])
  assert.deepEqual(readdirSync(dir),[])
  await assert.rejects(silentMovie(input,6,dir),{code:'INVALID_FILM'})
  assert.deepEqual(readdirSync(dir),[])
})
test('non-movies, truncated MP4, playlists and audio-only input fail closed and leave no files',async t=>{
  const dir=scratch(t)
  const audio=sample(dir,{audioOnly:true})
  for(const bytes of [Buffer.from('#EXTM3U\n#EXTINF:5,\nhttps://example.invalid/clip.ts'),
    Buffer.from('not a movie'),Buffer.from('0000ftypisom invalid movie'),audio.subarray(0,36),audio]){
    await assert.rejects(silentMovie(bytes,5,dir),{code:'INVALID_FILM',status:422})
    assert.deepEqual(readdirSync(dir),[])
  }
  const link=join(dir,'alias')
  symlinkSync(dir,link,'dir')
  try{await assert.rejects(silentMovie(audio,5,link+'/'),{code:'PRIVATE_STORE_REQUIRED'})}
  finally{unlinkSync(link)}
  assert.deepEqual(readdirSync(dir),[])
})
