import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {mkdirSync,mkdtempSync,readFileSync,rmSync,symlinkSync,unlinkSync,writeFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import {dirname,join} from 'node:path'
import test from 'node:test'
import {verifiedFullExample} from '../gallery-references.mjs'
import {stageSamples} from '../sample-player.mjs'
import {adaptTemplateGallery} from '../template-gallery.mjs'

const project=join(import.meta.dirname,'../..')
const deploy='studio/fari/services/web/toonflow/deploy'
const media=JSON.parse(readFileSync(join(project,deploy,'modes/ui/studioInspirationMedia.json')))
const row={code:'T001',id:'opuscar.caption-news'}
const checksum=path=>createHash('sha256').update(readFileSync(path)).digest('hex')
function sample(t,extraTrack=false){
  const root=mkdtempSync(join(project,'.local/test-gallery-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const movie=join(root,'.local/fari-reference/full/T001.mp4')
  const record=join(root,'test-results/studio/reference/site-tracks/T001.json')
  const probe=join(root,'.local/bin/ffprobe')
  const catalog=join(root,deploy,'opuscar/official-catalog.json')
  for(const file of [record,movie,probe,catalog])mkdirSync(dirname(file),{recursive:true})
  symlinkSync(join(project,'.local/bin/ffprobe'),probe)
  symlinkSync(join(project,deploy,'opuscar/official-catalog.json'),catalog)
  // Synthetic black test pattern and optionally a track of silence.
  execFileSync(join(project,'.local/bin/ffmpeg'),['-v','error','-nostdin','-f','lavfi',
    '-i','color=size=1280x720:rate=30:duration=59.5',
    ...(extraTrack?['-f','lavfi','-i','anullsrc=r=8000:cl=mono:d=59.5','-c:a','aac']:[]),
    '-threads','1','-c:v','libx264','-preset','ultrafast',movie],{timeout:20000})
  const data={...row,url:media.base+media.full+media.items['opuscar:caption-news'].v,
    commit:'b6094a6c5fb87e6472a0ae2e2e6e549ed54c2692',audioBytesRequested:0,streams:1,rangeStatus:206,
    decode:true,packetVerification:true,codec:'h264',frames:1785,duration:59.5,width:1280,height:720,sha256:checksum(movie)}
  const save=overrides=>writeFileSync(record,JSON.stringify({...data,...overrides}))
  return {movie,record,data,save,read:(r=row)=>verifiedFullExample(root,r,media)}
}

test('A gallery full preview requires a matching file and proof for the selected local entry',t=>{
  const {movie,data,save,read}=sample(t)
  assert.equal(read(),undefined)
  save()
  assert.deepEqual(read(),{path:movie,digest:data.sha256})
  assert.equal(read({code:'T002',id:'opuscar.newsreel'}),undefined)
  for(const change of [{code:'T004'},{id:'opuscar.city-symphony'},{url:media.base+media.grid+media.items['opuscar:caption-news'].g},
    {audioBytesRequested:1},{packetVerification:false},{decode:false},{rangeStatus:200},{commit:''},{sha256:'0'.repeat(64)},{width:128},{height:35},{frames:600},{duration:5}]){
    save(change)
    assert.throws(()=>read(),assert.AssertionError)
  }
  save()
  unlinkSync(movie)
  assert.equal(read(),undefined)
})

test('An extra sound stream cannot qualify even if the file hash matches',t=>{
  const {save,read}=sample(t,true)
  save()
  assert.throws(()=>read(),assert.AssertionError)
})

test('Default gallery exposes only the posters and clips present in this build',t=>{
  const root=mkdtempSync(join(project,'.local/test-gallery-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const motion=join(root,deploy,'motion')
  mkdirSync(motion,{recursive:true})
  symlinkSync(join(project,deploy,'motion/templates.json'),join(motion,'templates.json'))
  const poster='/assets/fari-skills/example.webp'
  const video='/assets/fari-skills/example.mp4'
  writeFileSync(join(motion,'previews.json'),JSON.stringify({
    welcome:{poster,video},
    remote:{poster:'https://example.invalid/poster.webp',video:'https://example.invalid/video.mp4'}
  }))
  function previewIndex(){
    let code
    stageSamples(root,()=>{},false,value=>{code=value})
    return JSON.parse(code.match(/^export const previews:Record<string,Preview>=(.*)$/m)[1])
  }
  const assets=join(root,'.local/runtime/apps/web/public')
  mkdirSync(dirname(join(assets,poster)),{recursive:true})
  assert.deepEqual(previewIndex(),{})
  writeFileSync(join(assets,poster),'')
  assert.deepEqual(previewIndex(),{'motion.welcome':{poster}})
  writeFileSync(join(assets,video),'')
  assert.deepEqual(previewIndex(),{'motion.welcome':{poster,src:video}})
  const still='/fari/opuscar/styles/caption-news.jpg'
  mkdirSync(dirname(join(assets,still)),{recursive:true})
  writeFileSync(join(assets,still),'')
  assert.deepEqual(previewIndex()['opuscar.caption-news'],{poster:still})
})

test('The adapted Vue dialog selects the full preview, falls back only once and resets on the next open',()=>{
  const {parse,compileScript}=createRequire(join(project,'.local/runtime/apps/web/package.json'))('vue/compiler-sfc')
  const files={FariStudioTemplatePreview:readFileSync(join(project,deploy,'modes/ui/FariStudioTemplatePreview.vue'),'utf8'),
    SamplePlayer:readFileSync(join(project,'studio/SamplePlayer.vue'),'utf8')}
  adaptTemplateGallery((name,fn)=>{if(name in files)files[name]=fn(files[name])},'const bundledExamples=new Set<string>();\n')
  const compiled={}
  for(const [key,body] of Object.entries(files)){
    const {descriptor,errors}=parse(body,{filename:key+'.vue'})
    assert.deepEqual(errors,[])
    compiled[key]=compileScript(descriptor,{id:'test',inlineTemplate:true}).content
  }
  assert.match(compiled.FariStudioTemplatePreview,/cbFallback\.value=false; cbOpen\.value = true/)
  assert.match(compiled.FariStudioTemplatePreview,/onMediaFailed: .*cbPreviewKind\.value==='full' && \(cbFallback\.value=true\)/)
  assert.match(compiled.FariStudioTemplatePreview,/cbFallback\.value && cbView\.value\.shortSrc \|\| cbView\.value\.src/)
  assert.match(compiled.FariStudioTemplatePreview,/Original full preview · Silent/)
  assert.match(compiled.SamplePlayer,/autoplay: __props\.autoPlay && __props\.silent/)
  assert.match(compiled.SamplePlayer,/onError: mediaError/)
})
