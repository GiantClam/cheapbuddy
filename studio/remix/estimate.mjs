import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {check} from '../bridge/account.mjs'
import {inspectMedia,limits} from '../bridge/reference-validation.mjs'
import {pricing} from '../bridge/production.mjs'
import {planFor} from './recipe.mjs'

export const images=['gpt-image-2.5','gpt-image-2.6']
export const video='MiniMax-H3'
export async function scene(folder,ref) {
  const name=/^\/chat\/remix\/media\/([a-zA-Z0-9_-]+\.(jpg|png|webp))$/.exec(ref)
  check(name,422,'ASSETS_MISSING')
  const mime='image/'+(name[2]==='jpg'?'jpeg':name[2])
  const bytes=await readFile(join(folder,'media',name[1])).catch(()=>null)
  check(bytes?.length&&bytes.length<=limits.image.bytes,422,'ASSETS_MISSING')
  await inspectMedia(bytes,mime)
  return {bytes,mime}
}

// Public list data is not a quote. Do not infer pricing or editing support
// from the source vendor alias, a marketing page, or the preview duration.
export async function assess(row,folder,scope,completed=0){
  const plan=planFor(row)
  const blocked=reason=>({candidate:false,reason,options:[]})
  if(!plan.candidate)return blocked(plan.reason)
  const {seconds,steps}=plan
  const refs=new Set(steps.flatMap(s=>s.inputs).filter(s=>s.startsWith('/')))
  try{await Promise.all([...refs].map(ref=>scene(folder,ref)))}catch{return blocked('ASSETS_MISSING')}
  const required=Math.max(...steps.slice(0,2).map(s=>s.inputs.length))
  const metadata={candidate:true,seconds,order:steps.map(s=>s.kind),required,options:[]}
  try{
    const {auth,balance}=await scope()
    metadata.group=auth.groupId
    metadata.keyId=auth.keyId
    const models=images.filter(id=>auth.productionModels.has(id)&&auth.imageEditLimits[id]>=required)
    if(!models.length)return {...metadata,reason:'IMAGE_EDIT_UNAVAILABLE'}
    if(!auth.productionModels.has(video))return {...metadata,reason:'VIDEO_UNAVAILABLE'}
    const film=await pricing(auth,{payload:{model:video,seconds}},balance,false)
    const quotes=await Promise.allSettled(models.map(async model=>{
      const frame=await pricing(auth,{payload:{model,n:1}},balance,false)
      check(frame.quotaPerUSD===film.quotaPerUSD,503,'QUOTE_UNAVAILABLE')
      const quota=frame.quota*2+film.quota
      check(Number.isSafeInteger(quota),503,'QUOTE_UNAVAILABLE')
      const remaining=(frame.quota*(2-completed)+film.quota)/film.quotaPerUSD
      return {model,video,frame:frame.amount,film:film.amount,total:quota/film.quotaPerUSD,
        remaining,affordable:remaining<=balance&&remaining<=auth.remaining}
    }))
    const options=quotes.flatMap(q=>q.status==='fulfilled'?[q.value]:[])
    return {...metadata,options,reason:!options.length?'QUOTE_UNAVAILABLE':options.some(x=>x.affordable)?null:'INSUFFICIENT_BALANCE'}
  }catch(error){
    const reason=['MEDIA_AUTH_REQUIRED','NO_KEY','GROUP_UNAVAILABLE','INSUFFICIENT_QUOTA','MODEL_ACCESS_REVOKED'].includes(error.code)?'GROUP_UNAVAILABLE':'QUOTE_UNAVAILABLE'
    return {...metadata,reason}
  }
}
