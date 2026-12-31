// Opt-in local builds only. Resolve filenames from the pinned gallery, never
// from a remote URL, test-provided path or runtime request.
import {closeSync,existsSync,openSync,readFileSync,realpathSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {join,sep} from 'node:path'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'

const fullExamples=new Set(['T001','T004','T005','T042','T056','T057'])
const hash=bytes=>createHash('sha256').update(bytes).digest('hex')
const read=path=>JSON.parse(readFileSync(path,'utf8'))

// A complete gallery video can replace a short preview in the detail player
// only. It cannot supply any of the source layers of the original project.
export function verifiedFullExample(root,r,manifest){
  if(!fullExamples.has(r.code))return
  const dir=join(root,'.local/fari-reference/full')
  const path=join(dir,r.code+'.mp4')
  const evidence=join(root,'test-results/studio/reference/site-tracks',r.code+'.json')
  if(!existsSync(path)||!existsSync(evidence))return
  assert.equal(realpathSync(path),join(realpathSync(join(root,'.local/fari-reference')),'full',r.code+'.mp4'))
  const proof=read(evidence)
  const expected=read(join(root,'studio/fari/services/web/toonflow/deploy/opuscar/official-catalog.json'))[Number(r.code.slice(1))-1]
  assert.equal(r.id,'opuscar.'+expected.slug)
  assert.equal(proof.id,r.id)
  assert.equal(proof.code,r.code)
  assert.equal(proof.commit,'b6094a6c5fb87e6472a0ae2e2e6e549ed54c2692')
  assert.equal(proof.audioBytesRequested,0)
  assert.equal(proof.streams,1)
  assert.equal(proof.rangeStatus,206)
  assert.equal(proof.decode,true)
  assert.equal(proof.packetVerification,true)
  assert.equal(proof.codec,'h264')
  assert.equal(proof.width,1280)
  assert.equal(proof.height,720)
  assert.equal(proof.frames,Math.round(expected.dur*(r.code==='T056'?24:30)))
  assert.equal(proof.url,manifest.base+manifest.full+manifest.items['opuscar:'+expected.slug].v)
  assert.equal(proof.sha256,hash(readFileSync(path)))
  // Use the existing local probe. Never let the container open another
  // input, and do not copy any track except an independently verified video.
  const fd=openSync(path,'r')
  let probe
  try{
    probe=JSON.parse(execFileSync(join(root,'.local/bin/ffprobe'),[
      '-v','error','-protocol_whitelist','fd','-enable_drefs','0','-use_absolute_path','0',
      '-f','mov','-fd','3','-i','fd:','-count_packets','-show_entries',
      'stream=codec_type,codec_name,width,height,nb_read_packets,duration','-of','json'
    ],{stdio:['ignore','pipe','pipe',fd],timeout:30000,env:{LANG:'C'}}))
  }finally{closeSync(fd)}
  const [track]=probe.streams
  assert.equal(probe.streams.length,1)
  assert.equal(track.codec_type,'video')
  assert.equal(track.codec_name,'h264')
  assert.equal(track.width,proof.width)
  assert.equal(track.height,proof.height)
  assert.equal(Number(track.nb_read_packets),proof.frames)
  assert(proof.frames>1 && Math.abs(Number(track.duration)-Number(proof.duration))<0.1)
  assert(Math.abs(Number(track.duration)-expected.dur)<0.1)
  return {path,digest:proof.sha256}
}

export function stageReferences(root,previews,files,source,local){
  const report=join(root,'test-results/studio/reference')
  const {rows,sources,version}=read(join(report,'catalog.json'))
  const manifest='modes/ui/studioInspirationMedia.json'
  const file=join(root,'studio/fari/services/web/toonflow/deploy',manifest)
  const library=read(file),native=library.items
  assert.equal(version,'b6094a6c5fb87e6472a0ae2e2e6e549ed54c2692')
  assert.equal(sources[manifest],hash(readFileSync(file)))
  const resolved={},copied=new Map()
  const cache=join(root,'.local/fari-reference')
  function resolve(name,kind,expected){
    const grid=kind==='grid'
    const match=/^[\w.-]+-([a-f0-9]{8})\.(mp4|webp|gif)$/.exec(name)
    assert(match&&grid===(match[2]==='mp4')&&(kind==='drawing')===(match[2]==='gif'))
    const path=join(cache,grid?'grid':'artwork',name)
    assert(realpathSync(path).startsWith(realpathSync(cache)+sep))
    const bytes=readFileSync(path),digest=hash(bytes)
    assert(digest.startsWith(match[1]),name)
    if(grid)assert(expected===digest&&bytes.subarray(4,8).toString()==='ftyp',name)
    const target='cb-ref-'+digest.slice(0,32)+'.'+match[2]
    if(!copied.has(target))files.push([path,target])
    copied.set(target,true)
    return '/assets/'+target
  }
  for(const [code,r] of Object.entries(rows)){
    const key=r.id.replace('.',':')
    assert(/^T\d{3}$/.test(code)&&code===r.code&&key===r.key&&Object.hasOwn(native,key)&&!Object.hasOwn(resolved,key))
    assert.deepEqual(native[key],r.source)
    const item=resolved[key]={}
    const {g,p,s,d,f}=native[key]
    if(p)item.poster=resolve(p,'poster')
    if(g){
      const info=read(join(report,'grid',code+'.json'))
      assert(info.code===code&&info.id===r.id&&info.codec_type==='video'&&info.codec_name==='h264'&&info.nb_frames>1)
      item.grid=resolve(g,'grid',info.sha256)
      // Keep the bundled full-length example in the detail view if present.
      const original=r.id.startsWith('motion.')?local(source[r.id.slice(7)]?.video):undefined
      const full=verifiedFullExample(root,r,library)
      if(full){
        const name='cb-ref-'+full.digest.slice(0,32)+'.mp4'
        if(!copied.has(name))files.push([full.path,name])
        copied.set(name,true)
        item.video='/assets/'+name
        previews[r.id]={reference:true,poster:item.poster,src:item.video,silent:true,shortSrc:item.grid}
      }else previews[r.id]={reference:true,poster:item.poster,src:original||item.grid,silent:!original}
    }else{
      if(s)item.sheet=resolve(s,'sheet')
      if(d)item.drawing=resolve(d,'drawing')
      if(f)item.filmstrip=resolve(f,'filmstrip')
      assert(item.sheet||item.filmstrip)
      previews[r.id]={reference:true,artwork:r.kind}
    }
  }
  assert.equal(Object.keys(resolved).length,452)
  return resolved
}
