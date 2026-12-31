import {readFileSync,existsSync} from 'node:fs'
import {join} from 'node:path'
import {modelTemplates} from './bridge/model-templates.mjs'

// Explain the missing production prerequisites. This table never grants a
// model, selects a price or authorizes a job. The server rechecks each step.
function requirement({id,pack}) {
  switch(pack){
    case 'stick':return ['先拆分动作镜头，单独核对配音和音效。当前无法为整片音轨报价。','Plan the action shot by shot. A quote for the voice and effects track is unavailable.']
    case 'vox':return ['按目标画幅准备获准使用的海报、旁白和配乐。海报生成与独立音轨暂时无法一并报价。','Prepare a licensed poster at the chosen aspect ratio, narration and music. Poster generation and audio have no combined quote.']
    case 'factory':return ['按目标画幅准备关键帧，确认对白或配音需求。当前无法为全部画面和声音步骤报价。','Prepare keyframes at the final aspect ratio and plan the dialogue or narration. A quote for all video and audio steps is unavailable.']
    case 'science3d':return ['需要指定画幅的 2K 参考图和兼容的写实视频模型。当前组合没有本站报价。','This requires 2K reference images in the specified aspect ratio and a compatible photorealistic video model. No quote is available for this combination.']
    case 'ecom':
      if(id==='ecom-pilot-pack')return ['可先准备正方形商品首图。竖版关键帧和带原声的视频暂时无法报价。','Start with a square product image. Portrait keyframes and video with native sound have no quote.']
      if(id==='ecom-hero-tvc')return ['准备商品多角度照片、微距参考和品牌落版。完整音画流程暂时无法报价。','Prepare product angles, macro references and a brand end card. The full video and sound workflow has no quote.']
      if(id==='ecom-ugc-pitch')return ['需要通过脚本审核，准备竖版人物与商品同框图。原声口播视频暂时无法报价。','Prepare a reviewed script and a portrait image showing both presenter and product. Video with native speech has no quote.']
      if(id==='ecom-drama-remake')return ['先准备获准使用的参考片和商品原件。分镜评审及原声视频暂时无法报价。','Provide a licensed reference clip and original product assets. Storyboard review and video with native sound have no quote.']
      return ['先核对剧本，准备 9∶16 的 2K 参考图。评审与原声分段制作暂时无法报价。','Review the script and prepare 9∶16 reference images at 2K. Review and production with native sound have no quote.']
    default: throw Error('Missing model template guidance '+id)
  }
}

export function requirements(root) {
  const source=join(root,'studio/fari/services/web/toonflow/deploy/motion')
  const catalog=JSON.parse(readFileSync(join(source,'templates.json'),'utf8'))
  const previews=JSON.parse(readFileSync(join(source,'previews.json'),'utf8'))
  const index={}
  for(const row of catalog){
    if(row.engine!=='model')continue
    const [zh,en]=requirement(row)
    const path=previews[row.id]?.video
    const original=/^\/assets\/fari-(?:anatomy|skills|showcase)\/[a-z0-9-]+\.mp4$/.test(path)
      &&existsSync(join(root,'.local/runtime/apps/web/public',path))?path:null
    const id='motion.'+row.id
    const policy=modelTemplates[id]
    if(!policy||policy.family!==row.pack||policy.guide!==row.guide)throw Error('Template policy mismatch '+id)
    const {code,step,reference,reason,minSeconds,maxSeconds,models}=policy
    index[id]={zh,en,original,code,step,reference,reason,minSeconds,maxSeconds,models}
  }
  return index
}
