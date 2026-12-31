import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {installProduction} from './runtime.mjs'
import {testPattern} from './fixtures.mjs'
import {slotsFor,supports} from '../fari/services/web/toonflow/deploy/modes/ui/quickMedia.ts'

const models=['gpt-image-2.5','gpt-image-2.6']
const image=i=>({path:'assets/source-'+i+'.png',mimeType:'image/png'})
const request=(id,n)=>({providerId:'multiTenant',modelId:id,prompt:'Keep the sky blue.',images:Array.from({length:n},(_,i)=>image(i))})
function setup(t) {
  const info={userId:42,groupId:2,keyId:3,projectId:randomUUID(),mediaModels:[...models]}
  const gateway={},queries=[]
  const bridge=installProduction({gateway,base:'http://127.0.0.1:7777',request:async(path,init)=>{
    if(path==='/identity')return Response.json(info)
    assert.equal(path,'/quotes')
    assert.equal(init.method,'POST')
    queries.push(JSON.parse(init.body))
    // Deliberately decline. This test checks the review boundary without pricing.
    return Response.json({},{status:422})
  }})
  t.after(()=>bridge.uninstall())
  return {gateway,info,queries}
}

test('Q15 · Quick only offers editing for the authorized model and count',async t=>{
  const {gateway,info,queries}=setup(t)
  const [a,b]=models
  const catalog=()=>gateway.catalog(['image'])
  const edit=(id,n)=>gateway.capture('image','multiTenant',id,request(id,n))
  info.imageEditLimits={[a]:4}
  assert.ok((await catalog()).every(m=>supports(m,'text')&&!supports(m,'singleImage')&&!supports(m,'multiReference')))
  assert.match(await edit(a,0),/^cb:/)
  await assert.rejects(edit(a,1),/IMAGE_EDIT_NOT_AUTHORIZED/)
  info.imageEditModels=[b]
  assert.ok(!(await catalog()).some(m=>supports(m,'multiReference')))
  assert.ok(supports((await catalog())[1],'singleImage'))
  await assert.rejects(edit(a,1),/IMAGE_EDIT_NOT_AUTHORIZED/)
  assert.match(await edit(b,1),/^cb:/)
  await assert.rejects(edit(b,2),/IMAGE_EDIT_NOT_AUTHORIZED/)
  info.imageEditModels=[a,b]
  for(const cap of [null,0,-1,'4',1.5]){
    info.imageEditLimits[b]=cap
    assert.ok(!supports((await catalog())[1],'singleImage'))
    await assert.rejects(edit(b,1),/IMAGE_EDIT_NOT_AUTHORIZED/)
  }
  info.imageEditLimits[b]=8
  for(const m of await catalog()){
    assert.ok(supports(m,'singleImage')&&supports(m,'multiReference'))
    const slots=(mode,refs={})=>slotsFor(m,mode,refs,key=>key)
    assert.deepEqual(slots('singleImage').map(r=>r.required),[true])
    assert.deepEqual(slots('multiReference').map(r=>r.required),[true,true])
    const filled=Object.fromEntries([0,1,2,3].map(i=>['image-'+i,image(i)]))
    assert.deepEqual(slots('multiReference',filled).map(r=>r.required),[true,true,false,false])
    assert.match(await edit(m.modelId,4),/^cb:/)
    await assert.rejects(edit(m.modelId,5),/MEDIA_OPTION_UNAVAILABLE/)
  }
  assert.deepEqual(queries,[])
})

for(const id of models) test('Q15 · '+id+' reviewed input pins, order and renewed authorization',async t=>{
  const {gateway,info,queries}=setup(t)
  const args=['image','multiTenant',id], value=request(id,2)
  info.imageEditModels=[id]
  info.imageEditLimits={[id]:4}
  const data=testPattern(), bytes=Buffer.from(data,'base64')
  const tools={directory:'/workspace',cbOrigin:{project:info.projectId},
    readPriceReference:async(directory,file,kind)=>{
      assert.equal(directory,'/workspace')
      assert.equal(kind,'image')
      return {mimeType:file.mimeType,sizeBytes:bytes.length}
    },readReference:async(_dir,file)=>({type:'base64',mimeType:file.mimeType,data})}
  const quote=(payload,scope=tools)=>gateway.quoteRequest(...args,payload,scope)
  for(const path of ['/tmp/leak','../out','https://untrusted.invalid/file.png','assets/../other','assets//file.png']){
    await assert.rejects(quote({...value,images:[{...image(0),path}]}),/MEDIA_OPTION_UNAVAILABLE/)
  }
  await assert.rejects(quote(value,{}),/REFERENCE_SCOPE_REQUIRED/)
  await assert.rejects(quote(value,{...tools,readReference:async()=>({type:'base64',mimeType:'image/png',data:''})}),/MEDIA_OPTION_UNAVAILABLE/)
  assert.equal(queries.length,0)
  await assert.rejects(quote(value),/MEDIA_BRIDGE_UNAVAILABLE/)
  const [body]=queries
  assert.equal(body.model,id)
  assert.equal(body.n,1)
  assert.equal(body.source,'manual')
  assert.deepEqual(body.context,{project:info.projectId})
  assert.equal(body.assets.length,2)
  const digest=x=>createHash('sha256').update(x).digest('hex')
  for(const [i,pin] of body.studioInputs.entries()){
    assert.equal(pin.version,digest(bytes))
    assert.equal(pin.role,'reference_image')
    assert.equal(pin.id,digest(JSON.stringify([pin.role,image(i).path,image(i).mimeType])))
    assert.deepEqual(body.assets[i],{id:pin.id,version:pin.version,role:pin.role})
  }
  assert.ok(!JSON.stringify(body).includes('assets/source-')&&!JSON.stringify(body).includes(data))
  const snapshot=await gateway.capture(...args,value)
  const resolve=payload=>gateway.resolve(...args,snapshot,payload)
  await assert.rejects(resolve({...value,images:value.images.toReversed()}),/MEDIA_REQUEST_CHANGED/)
  await assert.rejects(resolve({...value,images:[]}),/MEDIA_REQUEST_CHANGED/)
  info.imageEditLimits[id]=1
  await assert.rejects(resolve(value),/IMAGE_EDIT_NOT_AUTHORIZED/)
  await assert.rejects(gateway.reserveSnapshot(...args,snapshot,value,{}),/IMAGE_EDIT_NOT_AUTHORIZED/)
  info.imageEditModels=[]
  await assert.rejects(quote(request(id,1)),/IMAGE_EDIT_NOT_AUTHORIZED/)
  info.mediaModels=[]
  await assert.rejects(quote(value),/MEDIA_MODEL_UNAVAILABLE/)
  assert.equal(queries.length,1)
})

test('Q15 · reference catalog has no active models, tariff or runtime secrets',async()=>{
  const {nativeCatalog}=await import('./native-catalog.mjs')
  const rows=await nativeCatalog()
  assert.equal(rows.length,649)
  for(const row of rows) {
    assert.equal(row.enabled,false)
    assert.equal(row.supportsPrice,false)
    assert.equal(row.priceLabel,'')
    assert.ok(row.label&&row.upstreamModelId)
    for(const key of ['source','config','apiKey','costPrice','salePrice'])assert.ok(!(key in row),key)
  }
  rows[0].enabled=true
  assert.equal((await nativeCatalog())[0].enabled,false)
})

test('Q15 · Quick consistently renders localized quota on pricing, approval and receipts',async()=>{
  const {readFileSync}=await import('node:fs')
  const {adaptProduction}=await import('./production-ui.mjs')
  const text=adaptProduction(readFileSync(new URL('../fari/services/web/toonflow/deploy/modes/ui/FariStudioQuick.vue',import.meta.url),'utf8'))
  for(const owner of ['displayedPrice','reviewPrice','active']){
    assert.ok(text.includes(owner+".credits === 1 ? 'quota unit' : 'quota units'"))
  }
  for(const prefix of ['Generate · up to ','Generate · ']){
    assert.ok(text.includes(prefix+'{0} quota unit"')&&text.includes(prefix+'{0} quota units"'))
    assert.ok(!text.includes(prefix+'{0} credits'))
  }
  assert.ok(text.includes('媒体钱包')&&text.includes('Media wallet'))
})
