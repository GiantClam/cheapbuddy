// Rebuild the local Studio gallery from the sanitized public API snapshot and
// the pinned, silent MP4 grid clips. The web server never contacts Fari.
const fs=require('node:fs'), path=require('node:path'), cp=require('node:child_process')
const assert=require('node:assert/strict')
const root=path.resolve(__dirname,'../..'), out=path.join(root,'.local/remix')
const web=path.join(root,'studio/fari/services/web'), media=path.join(out,'media')
const source='b6094a6c5fb87e6472a0ae2e2e6e549ed54c2692'
const prefix='/chat/remix/media/'
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'))
const manifest=read(path.join(web,'src/lib/template-preview-manifest.json'))
const cards=read(path.join(out,'publicCards.json'))
const details=new Map(read(path.join(out,'publicWeb.json')).map(t=>[t.id,t]))
const write=(name,content)=>{
  const tmp=name+'.'+process.pid+'.tmp'
  fs.writeFileSync(tmp,content)
  fs.renameSync(tmp,name)
}
function extractGrid() {
  // Only expose the local packs containing the pinned trees and media.
  // A bare scratch Git repository has no remote and cannot lazy-fetch.
  const packs=path.join(root,'.local/sources/fari/objects/pack')
  const tmp=fs.mkdtempSync(path.join(out,'git-'))
  const git=(args,input)=>cp.execFileSync('git',['-C',tmp,...args],{input,maxBuffer:60*1024*1024})
  try{
    git(['init','--bare','-q','--template='])
    for(const f of fs.readdirSync(packs).filter(f=>f.endsWith('.idx'))){
      if(fs.statSync(path.join(packs,f)).size<=4000)continue
      for(const file of [f,f.replace(/\.idx$/,'.pack')])fs.symlinkSync(path.join(packs,file),path.join(tmp,'objects/pack',file))
    }
    const paths=Object.entries(manifest).map(([slug,m])=>{
      assert(/^\/fari\/preview-lite\/grid-[a-z0-9-]+\.mp4$/.test(m.gridPreview))
      return [slug,source+':services/web/public'+m.gridPreview]
    })
    const packed=git(['cat-file','--batch'],paths.map(a=>a[1]).join('\n')+'\n')
    let start=0
    for(const [slug] of paths){
      const header=packed.indexOf(10,start)
      const [object,type,n]=packed.subarray(start,header).toString().split(' ')
      assert.equal(type,'blob',slug)
      const video=packed.subarray(header+1,header+1+Number(n))
      assert.equal(video.subarray(4,8).toString(),'ftyp')
      assert(!video.includes('soun') && video.includes('vide'),slug)
      write(path.join(media,slug+'.mp4'),video)
      start=header+2+Number(n)
    }
    assert.equal(start,packed.length)
  }finally{fs.rmSync(tmp,{recursive:true,force:true})}
}
function localConfig(x){
  if(typeof x==='string' && /^(?:https?:\/\/|\/?(?:fari|previews|prevideos)\/)/.test(x))return ''
  if(Array.isArray(x))return x.map(localConfig)
  if(x&&typeof x==='object')return Object.fromEntries(Object.entries(x).map(([k,v])=>[k,localConfig(v)]))
  return x
}
function sceneFile(slug,ref,variant,poster,originalPoster){
  if(!ref)return ''
  if('/'+ref===originalPoster)return poster
  // Bare OSS object names are not public scene URLs. Never invent a URL by
  // signing them, or substitute a still from a different part of the film.
  if(!ref.startsWith('/'))return ''
  assert.match(ref,/^\/fari\/templates\/[a-z0-9-]+\/[a-z0-9-]+\.jpg$/)
  const name=slug+'-'+variant+'.jpg'
  write(path.join(media,name),fs.readFileSync(path.join(web,'public',ref)))
  return prefix+name
}
function copyStoryboard(){
  const film='amor-a-primeira-vista'
  const files=['first','last',...Array.from({length:8},(_,i)=>'shot-'+(i+1))]
  for(const name of files){
    const src=path.join(web,'public/fari/remix',film,name+'.webp')
    write(path.join(media,film+'-'+name+'.webp'),fs.readFileSync(src))
  }
}
function localRow(card,index){
  const {id,slug}=card, entry=manifest[slug], t=details.get(id)
  assert.match(slug,/^[a-z0-9-]+$/)
  assert(t && t.slug===slug && t.admission_status==='approved' && t.is_active && t.web_enabled,slug)
  const original=JSON.parse(t.default_params||'{}')
  const params=localConfig(original)
  const recipe=params.replication?.enabled?params.replication:null
  const file=path.join(out,'publicStructures',id+'.json')
  const origin=fs.existsSync(file)?read(file):{}
  const nodes=params.workflow?.nodes?.filter(n=>n.kind==='input')||[]
  const slotSource=recipe?.inputs?.length?'replication':nodes.length?'workflow':
    origin.character_slots?.length?'character_slots':'default'
  const slots=slotSource==='replication'?recipe.inputs:slotSource==='workflow'?
    nodes.map((node,i)=>({slot_index:i+1,label:node.label})):slotSource==='character_slots'?
    origin.character_slots:[{slot_index:1,kind:'photo',label:''}]
  if(entry)assert.equal(entry.uploadSlots,slots.length,slug)
  const character_slots=slots.map(s=>({...s,template_id:id,slot_type:s.slot_type||(s.kind==='pet'?'animal':'human'),required:true,max_count:1}))
  const structure={character_slots,scenes:origin.scenes||[],admission_checks:origin.admission_checks||[]}
  // The fallback for motion transfer in pipeline_service.go:1793–1870 is
  // subject to a separate global override. Never treat it as a pinned model.
  const models={image:recipe?.image_model||null,video:recipe?.video_model||params.model||'wan2.2-animate-move',
    policy:recipe?.model_policy||'global-or-fallback',source:recipe?'replication':params.model?'legacy-default':'gateway-default'}
  const workflow={kind:recipe?'replication':'legacy',mode:recipe?.mode||params.mode||null,
    version:recipe?.version||null,managed_by:recipe?.managed_by||null,slots:character_slots.length,
    fixed_soundtrack:!!recipe?.fixed_soundtrack,hasLastFrame:recipe?.video_model!=='mind/atlascloud-media/kling-video-o3-std-video-edit',
    slotSource,available:false}
  const poster=entry?path.join(web,'public',entry.posterThumbnail):path.join(out,'publicImages',slug+'.jpg')
  const filename=slug+path.extname(poster)
  write(path.join(media,filename),fs.readFileSync(poster))
  const preview_url=prefix+filename
  let detail_url=preview_url
  if(entry){
    assert.equal(new URL(card.preview_url).pathname,entry.posterSource,slug)
    assert([entry.source,entry.preview].includes(new URL(card.driving_video_url).pathname),slug)
    const full=entry.posterSource.startsWith('/fari/')?path.join(web,'public',entry.posterSource):
      path.join(out,'publicImages',slug+'.jpg')
    const large=slug+'-cover'+path.extname(full)
    write(path.join(media,large),fs.readFileSync(full))
    detail_url=prefix+large
  }
  const publicClip=path.join(out,'publicVideos',slug+'.mp4')
  if(!entry&&fs.existsSync(publicClip))write(path.join(media,slug+'.mp4'),fs.readFileSync(publicClip))
  const driving_video_url=entry||fs.existsSync(publicClip)?prefix+slug+'.mp4':''
  if(recipe){
    const originalPoster=new URL(card.preview_url).pathname
    for(const [key,label] of [['scene_image_url','first'],['last_scene_image_url','last']]){
      if(original.replication[key])recipe[key]=sceneFile(slug,original.replication[key],label,preview_url,originalPoster)
    }
    workflow.privateLastFrame=!!(original.replication.last_scene_image_url&&!recipe.last_scene_image_url)
    workflow.sourceVideoRequired=!!original.replication.source_video_url
  }
  return {...t,...card,position:index,default_params:JSON.stringify(params),structure,models,workflow,
    preview_url,detail_url,driving_video_url,blockedReason:'MODEL_RATE_UNAVAILABLE',
    fallback_first_url:'',fallback_last_url:''}
}
fs.mkdirSync(media,{recursive:true})
if(!process.argv.includes('--reuse-media'))extractGrid()
copyStoryboard()
const catalog=cards.map(localRow)
assert.equal(new Set(catalog.map(t=>t.id)).size,details.size)
assert.equal(new Set(catalog.map(t=>t.slug)).size,details.size)
assert.equal(catalog.filter(t=>manifest[t.slug]).length,Object.keys(manifest).length)
const serialized=JSON.stringify(catalog)
assert(!/https?:\/\/|access_token|AccessKeyId|Signature=|\?Expires=/i.test(serialized),'Public source URLs are not runtime media')
write(path.join(out,'catalog.json'),serialized)
console.log({templates:catalog.length,posters:catalog.filter(r=>r.preview_url).length,grids:catalog.filter(r=>r.driving_video_url).length})
