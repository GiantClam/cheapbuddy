// Verify independent Studio orders and returned files. Never call a provider.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {existsSync,readFileSync,writeFileSync} from 'node:fs'
import {basename,join,resolve} from 'node:path'
import {motionProduction} from '../fari/services/web/toonflow/deploy/motion/production.mjs'
import {modelTemplates} from '../bridge/model-templates.mjs'

const root=resolve(import.meta.dirname,'../..')
const base=join(root,'test-results/studio/models34')
const source=join(root,'studio/fari/services/web/toonflow/deploy/motion')
const read=path=>JSON.parse(readFileSync(join(base,path)))
const sha=file=>createHash('sha256').update(readFileSync(file)).digest('hex')
const originals=JSON.parse(readFileSync(join(source,'templates.json')))
const blocked=read('blocked.json'),receipts=read('ledger.json')
const rows=[]
const summary={
  templates:0,reopenedProjects:0,documents:0,localizedPrompts:0,projectInputs:0,visual:0,productImage:0,
  disabled:0,refusals:0,unsupportedOptions:0,revoked:0,missingQuote:0,
  restoredReceipts:0,decodedSteps:0,completedFilms:0,realProviderCalls:0
}
function media(file,kind){
  const filePath=join(base,file)
  const probe=JSON.parse(execFileSync(join(root,'.local/bin/ffprobe'),[
    '-v','error','-count_frames','-show_entries','stream=codec_name,codec_type,width,height,duration,nb_read_frames',
    '-of','json',filePath
  ]))
  assert.equal(probe.streams.length,1)
  const {codec_type,codec_name,width,height,duration,nb_read_frames}=probe.streams[0]
  assert.equal(codec_type,'video')
  const visual=kind==='visual'
  assert.equal(codec_name,visual?'h264':'png')
  assert.deepEqual([width,height],visual?[1366,768]:[1024,1024])
  const seconds=Number(duration??0),frames=Number(nb_read_frames)
  assert.equal(seconds,visual?6:0)
  assert.ok(visual?frames>=144:frames===1)
  execFileSync(join(root,'.local/bin/ffmpeg'),['-v','error','-xerror','-nostdin','-i',filePath,'-f','null','-'])
  return {file,sha256:sha(filePath),codec:codec_name,width,height,frames,seconds,audioTracks:0}
}
for(const [id,rule] of Object.entries(modelTemplates)){
  const {code,step,reason,reference,models}=rule
  const src=originals[Number(code.slice(1))-100]
  assert.equal(id,'motion.'+src.id)
  assert.equal(src.engine,'model')
  const plan=read(code+'/plan.json'),denied=read(code+'/denied.json')
  assert.deepEqual([plan.id,plan.code,plan.engine,plan.phase,plan.step,plan.reason,plan.reference,plan.models],
    [id,code,src.engine,'in_production',step,reason,reference,models])
  assert.ok(plan.otherOwnerDenied&&plan.wrongStyleRejected&&plan.codeRenderDisabled&&!plan.deliveredFilm)
  assert.equal(plan.briefSHA256,sha(join(base,code,'MOTION.md')))
  const production=motionProduction(src)
  assert.equal(production.runtime,undefined)
  const docs=production.references.map(path=>({path:'reference/'+basename(path),sha256:sha(join(source,path))}))
  assert.deepEqual(plan.docs,[...docs,{path:'MOTION.md',sha256:plan.briefSHA256}])
  assert.equal(new Set(plan.localePrompts).size,2)
  assert.deepEqual(plan.stages,['awaiting_topic','ready_to_prepare','in_production'])
  const inputs=['optional','none'].includes(reference)?[]:[code==='T548'?'T551/0.jpg':'mock/'+code+'/0.jpg']
  assert.deepEqual(plan.inputDigests,inputs.map(file=>sha(join(base,'../films',file))))
  const native=blocked.find(b=>b.id===id)
  assert.equal(native?.code,code)
  assert.ok(native.blocked.length&&native.blocked.every(b=>['MEDIA_OPTION_UNAVAILABLE','MEDIA_MODEL_UNAVAILABLE'].includes(b.reason)))
  const expected=step==='disabled'?['TEMPLATE_STEP_DISABLED','TEMPLATE_STEP_DISABLED']:
    ['TEMPLATE_MODEL_UNAVAILABLE',...(reference==='optional'?[]:[
      code==='T105'?'TEMPLATE_OPENING_FRAME_REQUIRED':code==='T106'?'TEMPLATE_STYLE_REFERENCE_REQUIRED':'TEMPLATE_REFERENCE_REQUIRED'
    ])]
  for(const followup of [true,false])for(const preview of [true,false]){
    const checks=denied.filter(r=>r.followup===followup&&r.preview===preview)
    assert.deepEqual(checks.map(r=>r.reason),expected)
    assert.ok(checks.every(r=>r.status===422))
  }
  summary.templates++
  summary.reopenedProjects++
  summary.documents+=plan.docs.length
  summary.localizedPrompts+=plan.localePrompts.length
  summary.projectInputs+=plan.inputDigests.length
  summary.refusals+=denied.length
  summary.unsupportedOptions+=native.blocked.length
  const row={code,id,zh:src.names['zh-CN'],en:src.name,...rule,
    guideSHA256:sha(join(source,src.guide)),brief:code+'/MOTION.md',plan:code+'/plan.json',
    docs:plan.docs.length,projectInputs:plan.inputDigests.length,denied:code+'/denied.json',refusals:denied.length,unsupportedOptions:native.blocked.length,
    localOnly:true,deliveredFilm:false,receipt:null,media:null}
  rows.push(row)
  const operation=receipts.find(r=>r.code===code)
  if(step==='disabled'){
    assert.equal(operation,undefined)
    for(const file of ['ledger.json','result.json','visual.mp4','product.png'])assert.equal(existsSync(join(base,code,file)),false)
    summary.disabled++
    continue
  }
  assert.deepEqual(operation,read(code+'/ledger.json'))
  const result=read(code+'/result.json')
  const visual=step==='visual'
  const units=visual?6:1
  assert.equal(operation.source,'template')
  assert.equal(operation.tool,id)
  assert.equal(operation.endpoint,visual?'/v1/videos':'/v1/images/edits')
  assert.ok(operation.localOnly&&operation.continuedTurn&&operation.bridgeReopened&&operation.unchangedReceipt)
  assert.deepEqual(operation.failures,{revoked:'MEDIA_MODEL_UNAVAILABLE',unpriced:'QUOTE_UNAVAILABLE'})
  assert.deepEqual([operation.quota,operation.deliveredQuota,operation.unitCount],[units,units,units])
  assert.deepEqual([operation.status,operation.billing],['succeeded','settled'])
  assert.equal(operation.model,result.model)
  assert.equal(result.id,id)
  assert.ok(models.includes(result.model)&&result.localFixtureOnly&&result.foreignDenied&&result.replaySameTask)
  assert.ok(result.reviewed.includes('input:text')&&result.reviewed.includes(visual?'output:video':'output:image'))
  assert.equal(result.references,reference==='optional'?0:1)
  if(result.references)assert.ok(result.reviewed.includes('input:image'))
  assert.deepEqual(result.receipt,{status:'settled',reserved:units,charged:units})
  row.media=media(code+(visual?'/visual.mp4':'/product.png'),step)
  for(const digest of [operation.fileDigest,operation.restoredDigest,result.digest])assert.equal(row.media.sha256,digest)
  row.receipt=code+'/ledger.json'
  row.approval=code+'/result.json'
  row.testModel=operation.model
  summary[visual?'visual':'productImage']++
  summary.revoked++
  summary.missingQuote++
  summary.restoredReceipts++
  summary.decodedSteps++
}
assert.equal(blocked.length,34)
assert.equal(receipts.length,26)
assert.equal(summary.projectInputs,19)
assert.deepEqual([summary.templates,summary.visual,summary.productImage,summary.disabled],[34,25,1,8])
assert.deepEqual([summary.refusals,summary.unsupportedOptions],[244,95])
assert.equal(new Set(rows.filter(r=>r.media).map(r=>r.media.sha256)).size,26)
const evidence={summary,catalogSHA256:sha(join(source,'templates.json')),
  dependency:'Local fixtures only. No paid model or complete film was generated.',rows}
writeFileSync(join(base,'matrix.json'),JSON.stringify(evidence,null,2)+'\n')
const columns=['code','id','zh','en','step','reason','reference','models','guide','plan','denied','refusals',
  'unsupportedOptions','testModel','receipt','approval','media','localOnly','deliveredFilm']
const field=value=>'"'+String(value??'').replaceAll('"','""')+'"'
const lines=rows.map(r=>columns.map(k=>field(k==='media'?r.media?.file:r[k])).join(','))
writeFileSync(join(base,'matrix.csv'),[columns.join(','),...lines,''].join('\n'))
console.log('PASS',JSON.stringify(summary))
