// The id, engine and guide are from the shipped Fari catalog, not UI labels.
// These are operation constraints, never a claim about a customer's access,
// quote, or the suitability of the result for final editorial delivery.
import templates from '../fari/services/web/toonflow/deploy/motion/templates.json' with {type:'json'}
import {check} from './account.mjs'

const known = new Set(templates.map(t=>'motion.'+t.id))
const visualModels=Object.freeze(['MiniMax-H3'])
const editModels=Object.freeze(['gpt-image-2.5','gpt-image-2.6'])
const filmRatios=Object.freeze(['16:9','9:16'])
const none=Object.freeze([])
const editRatios=Object.freeze(['1:1'])
const visual=(reference,reason)=>({step:'visual',models:visualModels,reference,reason,
  ratios:filmRatios,minSeconds:4,maxSeconds:15})
const disabled=reason=>({step:'disabled',models:none,reference:'none',reason,
  ratios:none,minSeconds:null,maxSeconds:null})
function policy({id,pack}) {
  // The A6 story-specific opening still is different from an A7 style reference.
  if(id==='stick-a6')return visual('first-frame','OPENING_FRAME_REQUIRED')
  if(id==='stick-a7')return visual('image','STYLE_REFERENCE_REQUIRED')
  if(pack==='stick')return visual('optional','SEPARATE_AUDIO_UNPRICED')
  if(pack==='vox')return visual('image','APPROVED_POSTER_REQUIRED')
  if(pack==='factory')return visual('image','APPROVED_KEYFRAME_REQUIRED')
  if(id==='ecom-pilot-pack')return {step:'product-image',models:editModels,reference:'product',
    ratios:editRatios,minSeconds:null,maxSeconds:null,reason:'M1_ONLY'}
  if(id==='ecom-hero-tvc')return visual('image','PRODUCT_KEYFRAME_REQUIRED')
  if(id==='ecom-drama-remake')return disabled('SOURCE_CLIP_AND_REVIEW_REQUIRED')
  if(id==='ecom-ugc-pitch')return disabled('PORTRAIT_SPEECH_UNAVAILABLE')
  if(['ecom-story-drama','ecom-immersive-drama'].includes(id))return disabled('PORTRAIT_REVIEW_UNAVAILABLE')
  if(pack==='science3d')return disabled('STRUCTURAL_2K_UNAVAILABLE')
  return disabled('TEMPLATE_NOT_REVIEWED')
}
export const modelTemplates=Object.freeze(Object.fromEntries(templates.flatMap((item,index)=>{
  if(item.engine!=='model')return []
  // T001–T099 are Opuscar. The pinned Motion catalog begins at T100.
  const rule=Object.freeze({code:'T'+(100+index),family:item.pack,guide:item.guide,...policy(item)})
  return [['motion.'+item.id,rule]]
})))

export function checkTemplateStep({source,context,payload,assets=[]},internal) {
  const tool=context?.tool
  if(typeof tool!=='string'||!tool.startsWith('motion.'))return
  check(known.has(tool),422,'TEMPLATE_UNKNOWN')
  if(!Object.hasOwn(modelTemplates,tool))return
  const rule=modelTemplates[tool]
  check(internal&&source==='template'&&context.project&&context.turn&&/^[a-f0-9]{64}$/.test(context.session),
    403,'TEMPLATE_CONTEXT_REQUIRED')
  check(rule.step!=='disabled',422,'TEMPLATE_STEP_DISABLED')
  check(rule.models.includes(payload.model),422,'TEMPLATE_MODEL_UNAVAILABLE')
  const image=assets.some(r=>r.role==='first_frame'||r.role==='reference_image')
  if(rule.step==='product-image'){
    check(payload.n===1&&payload.size==='1024x1024',422,'TEMPLATE_FORMAT_UNAVAILABLE')
    check(image&&assets.every(r=>r.role==='reference_image'),422,'TEMPLATE_REFERENCE_REQUIRED')
    return rule
  }
  check(rule.ratios.includes(payload.ratio)&&payload.resolution==='768P'&&
    Number.isSafeInteger(payload.seconds)&&payload.seconds>=rule.minSeconds&&payload.seconds<=rule.maxSeconds,
    422,'TEMPLATE_FORMAT_UNAVAILABLE')
  if(rule.reference==='first-frame')check(assets.some(r=>r.role==='first_frame'),422,'TEMPLATE_OPENING_FRAME_REQUIRED')
  if(rule.reason==='STYLE_REFERENCE_REQUIRED')check(assets.some(r=>r.role==='reference_image'),422,'TEMPLATE_STYLE_REFERENCE_REQUIRED')
  if(rule.reference==='image')check(image,422,'TEMPLATE_REFERENCE_REQUIRED')
  return rule
}
