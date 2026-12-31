import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {readFileSync,readdirSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
import {uploadSlots,eligibility} from './store.mjs'
const root=fileURLToPath(new URL('../../',import.meta.url))
const work=join(root,'.local/remix')
const src=join(root,'studio/fari/services')
const sql=join(src,'gateway/migrations')
const lib=join(src,'web/src/lib')
const read=path=>readFileSync(path,'utf8')
const json=file=>JSON.parse(read(join(work,file+'.json')))
const catalog=json('catalog')
const manifest=JSON.parse(read(join(lib,'template-preview-manifest.json')))
const cards=json('publicCards')
const web=json('publicWeb')
const allowed='/chat/remix/media/'
function file(url){
  assert(url.startsWith(allowed))
  const name=url.slice(allowed.length)
  assert.match(name,/^[a-z0-9-]+\.(mp4|webp|jpg|png)$/)
  return readFileSync(join(work,'media',name))
}
const esbuild=createRequire(join(root,'.local/market/package.json'))('esbuild')
const bundle=esbuild.buildSync({bundle:true,write:false,platform:'node',format:'esm',tsconfigRaw:{compilerOptions:{}},
  alias:{'@':join(src,'web/src')},
  stdin:{resolveDir:lib,loader:'ts',contents:[
    'export * from "./template-replication"',
    'export * from "./template-upload-slots"',
    'export * from "./template-upload-copy"'
  ].join('\n')}})
const original=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'))
function by(rows,pick) {
  const counts={}
  for(const row of rows)counts[pick(row)]=(counts[pick(row)]||0)+1
  return counts
}
test('Studio and Web API snapshots retain all published IDs, languages, raw category assignments and ordering',()=>{
  assert.equal(catalog.length,161)
  assert.equal(new Set(catalog.map(t=>t.id)).size,catalog.length)
  assert.equal(new Set(catalog.map(t=>t.slug)).size,catalog.length)
  assert(!/https?:\/\/|OSSAccessKey|access_token|Signature=|[?]Expires=/i.test(JSON.stringify(catalog)))
  for(const source of [cards,web]) {
    assert.equal(source.length,catalog.length)
    catalog.forEach((t,i)=>{
      assert.equal(t.position,i)
      for(const key of ['id','slug','category','type','localized_names','name','target_duration_ms'])assert.deepEqual(t[key],source[i][key],t.slug)
      for(const locale of ['zh-CN','en']){
        assert(t.localized_names[locale])
        if(t.category)assert(t.category.localized_names[locale])
      }
    })
  }
  assert.equal(new Set(catalog.map(t=>t.category?.slug).filter(Boolean)).size,13)
  assert.equal(catalog.filter(t=>!t.category).length,4)
})
test('Frozen gateway migration payloads minus the ten suspended templates equal the native manifest',()=>{
  const seeds=new Map()
  for(const filename of readdirSync(sql).filter(f=>f.endsWith('.up.sql')).sort()){
    const content=read(join(sql,filename))
    for(const match of content.matchAll(/\$(catalog|replication|payload)\$([\s\S]*?)\$\1\$/g)){
      const data=JSON.parse(match[2])
      for(const record of [data].flat()){
        assert(!seeds.has(record.slug))
        seeds.set(record.slug,record.default_params?.replication??record)
      }
    }
  }
  const suspend=read(join(sql,'000048_media_consent_and_template_suspension.up.sql'))
  const held=[...suspend.split('WHERE slug IN (')[1].split(')')[0].matchAll(/'([a-z0-9-]+)'/g)].map(m=>m[1])
  assert.equal(held.length,10)
  assert.equal(seeds.size,158)
  for(const slug of held){
    assert(!catalog.some(t=>t.slug===slug))
    assert(seeds.delete(slug))
  }
  assert.deepEqual([...seeds.keys()].sort(),Object.keys(manifest).sort())
  for(const [slug,recipe] of seeds){
    const row=catalog.find(t=>t.slug===slug), actual=JSON.parse(row.default_params).replication
    assert.deepEqual(actual.inputs.map(s=>[s.slot_index,s.kind]),recipe.inputs.map(s=>[s.slot_index,s.kind]),slug)
    assert.equal(manifest[slug].uploadSlots,uploadSlots(row).length,slug)
  }
})
test('Both languages match original recipe precedence, slot numbers, prompt editing and model configuration',()=>{
  assert.deepEqual(by(catalog,t=>uploadSlots(t).length),{1:149,2:11,3:1})
  assert.deepEqual(by(catalog,t=>t.workflow.slotSource),{replication:157,character_slots:2,default:2})
  assert.equal(catalog.filter(t=>t.workflow.fixed_soundtrack).length,4)
  assert.equal(catalog.filter(t=>t.workflow.sourceVideoRequired).length,1)
  for(const [index,t] of catalog.entries()){
    const submitted=uploadSlots(t),raw=web[index],p=JSON.parse(raw.default_params)
    const replicationSlots=original.replicationPhotoInputs(raw.default_params)
    const config=original.replicationEditorConfig(raw)
    assert.deepEqual(original.replicationEditorConfig(t)?.prompts,config?.prompts,t.slug)
    if(config){
      assert.equal(config.hasLastFrame,t.workflow.hasLastFrame)
      assert.equal(t.models.image,p.replication.image_model)
      assert.equal(t.models.video,p.replication.video_model)
      assert.equal(t.models.policy,p.replication.model_policy)
      const local=original.replicationEditorConfig(t)
      for(const ref of [local.firstSource,local.lastSource])if(ref)assert(file(ref).length>100)
    }else assert.equal(t.models.policy,'global-or-fallback')
    for(const locale of ['zh-CN','en']){
      const workflowSlots=p.workflow?.nodes.filter(t=>t.kind==='input').map((n,i)=>({slot_index:i+1}))
      const characterSlots=replicationSlots?[]:json('publicStructures/'+t.id).character_slots||[]
      const copy=original.uploadCopyForTemplate(raw.name,t.slug,locale)
      const out=original.resolveTemplateUploadSlots({replicationSlots,workflowSlots,characterSlots,copy,fallbackSlot:{slot_index:1}})
      assert.deepEqual(out.map(s=>s.slot_index),submitted,t.slug)
      const photos=Object.fromEntries(submitted.map(i=>[i,'photo-'+i]))
      assert.equal(original.photosForUploadSlots(out,photos).length,submitted.length)
      delete photos[submitted[0]]
      assert.throws(()=>original.photosForUploadSlots(out,photos),/Missing photo/)
    }
    const permission=eligibility(t)
    assert.equal(permission.enabled,false,t.slug)
    assert.equal(permission.reason,'RATE_UNAVAILABLE',t.slug)
    assert(!!t.models.video&&permission.missing.includes(t.models.video))
  }
})
test('Grid MP4s and thumbnails match the frozen Git objects byte-for-byte, static sources are intact',()=>{
  // The path suffix identifies a derivative revision. It is not a content digest.
  const listing=execFileSync('git',['-C',join(root,'.local/sources/fari'),'ls-files','--stage','services/web/public/fari/'],{
    env:{...process.env,GIT_INDEX_FILE:join(root,'.local/findex')},maxBuffer:8*1024*1024,encoding:'utf8'})
  const index=new Map(listing.trim().split('\n').map(line=>[line.split('\t')[1],line.split(' ')[1]]))
  for(const row of catalog){
    const entry=manifest[row.slug]
    const cover=entry?.posterSource.startsWith('/fari/')?
      join(src,'web/public',entry.posterSource):join(work,'publicImages',row.slug+'.jpg')
    assert(file(row.detail_url).equals(readFileSync(cover)),row.slug)
    if(entry){
      for(const [name,url] of [[entry.gridPreview,row.driving_video_url],[entry.posterThumbnail,row.preview_url]]){
        const bytes=file(url)
        const object=createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex')
        assert.equal(object,index.get('services/web/public'+name),name)
      }
    } else {
      assert(file(row.preview_url).equals(readFileSync(join(work,'publicImages',row.slug+'.jpg'))))
      assert(file(row.driving_video_url).equals(readFileSync(join(work,'publicVideos',row.slug+'.mp4'))))
    }
  }
  const special='amor-a-primeira-vista'
  for(const name of ['first','last',...Array.from({length:8},(_,i)=>'shot-'+(i+1))]){
    assert(file(allowed+special+'-'+name+'.webp').equals(readFileSync(join(src,'web/public/fari/remix',special,name+'.webp'))))
  }
})
