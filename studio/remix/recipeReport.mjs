// Offline audit only. No credentials, paid requests, images or signed URLs in the report.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync,mkdirSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {imageModel,videoModel} from '../bridge/account.mjs'
import {scene,images,video} from './estimate.mjs'
import {planFor} from './recipe.mjs'

const root=fileURLToPath(new URL('../../',import.meta.url))
const source=join(root,'.local/remix')
const out=join(root,'test-results/remix/recipes')
const raw=readFileSync(join(source,'catalog.json'))
const rows=JSON.parse(raw)
const audit=JSON.parse(readFileSync(join(out,'../catalog.json')))
const digest=data=>createHash('sha256').update(data).digest('hex')
const commit='b6094a6c5fb87e6472a0ae2e2e6e549ed54c2692'
assert.equal(audit.commit,commit)
assert.equal(digest(raw),audit.catalog_sha256)
assert.equal(rows.length,161)
assert.ok(images.every(imageModel)&&videoModel(video))
assert.ok(rows.every(r=>!imageModel(r.models.image)&&!videoModel(r.models.video)))
const media=new Map()
const reason={
  ASSETS_MISSING:'缺少原版专用尾帧底图',
  SOUNDTRACK_REQUIRED:'依赖指定音轨',
  SOURCE_VIDEO_REQUIRED:'需原始动作视频和指定音轨',
  LEGACY_WORKFLOW:'旧版动作迁移需要驱动视频',
  UNSUPPORTED_RECIPE:'配方不受支持',
}
const stage={first:'首帧',last:'尾帧',video:'视频',motion:'动作迁移'}
const stepsText=steps=>steps.map(s=>stage[s.kind]+'（'+s.inputs.join('，')+'）').join(' → ')
const quote=v=>'"'+String(v??'').replaceAll('"','""')+'"'
const records=[]
const csv=[['编号','模板','英文','标识','原版版本','原版图片模型','原版视频模型','模型策略','原版画幅','原版视频分辨率','配方秒数','目录毫秒','槽位及角色','原版执行顺序及有序引用','原版声音来源','原版特殊依赖','本站判断','最大单步图片参考数','本站图片候选','本站视频候选','本站执行顺序及有序引用','本站声音','原版可直接下单','已真实出片']]
for(const r of rows) {
  const p=JSON.parse(r.default_params)
  const c=p.replication
  const plan=planFor(r)
  const slots=c?.inputs??r.structure.character_slots
  const photos=slots.map(s=>s.slot_index).sort((a,b)=>a-b).map(n=>'photo:'+n)
  const roles=slots.map(s=>({slot:s.slot_index,kind:s.kind||s.slot_type,subjects:c?.subjects.filter(t=>t.input_slot===s.slot_index).map(t=>t.id)??[]}))
  const base=c?.scene_image_url||r.detail_url
  const missing=r.workflow.privateLastFrame
  const authored=missing?'private:last':c?.last_scene_image_url
  const reverse=c?.priority_frame==='last'
  const first={kind:'first',inputs:[reverse&&!authored?'last':base,...(c?.independent_first_frame?[]:photos)]}
  const last={kind:'last',inputs:[...(c?.independent_first_frame?[]:[authored||(reverse?base:'first')]),...photos]}
  const steps=!c?[{kind:'motion',inputs:[...photos,'source:driving-video']}]:
    r.workflow.sourceVideoRequired?[first,{kind:'video',inputs:['first','source:original-video']}]:
    [...(reverse?[last,first]:[first,last]),{kind:'video',inputs:['first','last']}]
  const audio=c?.fixed_soundtrack?'指定音轨 '+c.fixed_soundtrack:c?'原模型生成声音':'随旧版上游设置'
  const deps=[missing&&'private:last',r.workflow.sourceVideoRequired&&'source:original-video',!c&&'source:driving-video',
    c?.fixed_soundtrack,c?.last_frame_framing,c?.independent_first_frame&&'independent_first_frame'].filter(Boolean)
  const sourceRecipe={
    policy:r.models.policy,image:r.models.image,video:r.models.video,modelSource:r.models.source,
    version:c?.version??null,mode:c?.mode??p.mode??'gateway-default',slots:roles,
    supportingRoles:c?.subjects.filter(t=>t.input_slot===0).map(t=>t.id)??[],
    ratio:c?.aspect_ratio??null,seconds:c?.duration??p.duration??null,
    imageSize:c?'1152x2048':null,videoResolution:c?.resolution??p.resolution??null,
    audio,dependencies:deps,steps,
  }
  const decision=plan.candidate?'适配候选，需逐步核价确认':'禁用，'+reason[plan.reason]
  const adapted=plan.candidate?{
    images,video,seconds:plan.seconds,ratio:'9:16',imageSize:'1024x1024',videoResolution:'768P',audio:'无声',
    references:Math.max(...plan.steps.slice(0,2).map(s=>s.inputs.length)),
    steps:plan.steps.map(({kind,inputs,prompt})=>({kind,inputs,length:[...prompt].length,promptSHA256:digest(prompt)})),
  }:null
  if(adapted) {
    assert.deepEqual(plan.steps.map(({kind,inputs})=>({kind,inputs})),steps,r.slug)
    for(const path of steps.flatMap(s=>s.inputs).filter(s=>s.startsWith('/'))) {
      const {bytes,mime}=await scene(source,path)
      media.set(path,{path,mime,size:bytes.length,sha256:digest(bytes)})
    }
  } else assert.ok(reason[plan.reason])
  const name=r.localized_names['zh-CN'],english=r.localized_names.en
  records.push({id:r.id,slug:r.slug,name,english,catalogMs:r.target_duration_ms,original:sourceRecipe,
    decision,reason:plan.reason,adapted,directRateMatch:false,authorized:false,rendered:false})
  csv.push([r.id,name,english,r.slug,c?.version??'旧版',r.models.image,r.models.video,r.models.policy,
    sourceRecipe.ratio,sourceRecipe.videoResolution,sourceRecipe.seconds,r.target_duration_ms,
    roles.map(s=>s.slot+' '+s.kind+' '+s.subjects.join('/')).join('，'),stepsText(steps),audio,deps.join('，'),decision,
    adapted?.references,adapted?.images.join(' 或 '),adapted?.video,stepsText(plan.steps),adapted?.audio,'否','否'])
}
const count=values=>Object.fromEntries(Object.entries(Object.groupBy(values,x=>x.reason??'candidate')).map(([k,v])=>[k,v.length]))
const totals=count(records)
assert.deepEqual(totals,{candidate:144,ASSETS_MISSING:9,SOUNDTRACK_REQUIRED:3,SOURCE_VIDEO_REQUIRED:1,LEGACY_WORKFLOW:4})
assert.equal(media.size,202)
const report={commit,catalogSHA256:digest(raw),totals,media:[...media.values()],records}
const git='https://github.com/MedrixAI/farivideo/blob/'+commit+'/services/gateway/internal/'
const service=git+'application/service/'
const readme=[
  '# 161 个在线模板的模型和输入核验',
  '',
  '本机固定目录与[公开目录核验](../catalog.md)使用同一份数据。Fari 源码固定在 '+commit+'。[逐模板 CSV](recipes.csv) 适合筛选，[完整 JSON](recipes.json) 含角色、依赖、两套执行顺序、提示词摘要和 202 份本地场景原图的文件摘要。',
  '',
  '原版模型没有一条能直接按本站已有模型身份下单。144 个模板符合无声适配的输入条件，另有 17 个禁用。本报告只核对代码、目录和素材，没有调用真实模型、创建订单或验证生成质量。任何一份候选都需要当前组、Key、模型编辑权限和有效报价。',
  '',
  '| 类别 | 数量 | 原版依赖与本站处理 |',
  '| --- | ---: | --- |',
  '| 可按输入适配 | 144 | 原版用 Flare Edit 生成首尾帧，再用 Seedance 2.0 Fast I2V 连接。本站保留时长和竖屏，改用允许的图片编辑模型及 MiniMax-H3，输出无声。 |',
  ...Object.keys(reason).filter(k=>totals[k]).map(k=>'| '+reason[k]+' | '+totals[k]+' | 禁用 '+records.filter(r=>r.reason===k).map(r=>r.id).sort((a,b)=>a-b).join('、')+' |'),
  '',
  '## 原版调用依据',
  '',
  '1. [任务入口]('+service+'pipeline_service.go#L147-L157) 先校验模板状态，再优先进入同款配方。[模型策略]('+service+'replication_models.go#L41-L55) 固定图片模型和视频分支。157 个同款配方中有 156 个走首尾帧视频，231 单独走 Kling O3 视频编辑。旧流程 56、57、58 写有 Wan 2.2 Animate Move，62 使用网关默认。四个旧流程都依赖驱动视频，并可能由[全局 R2V 设置]('+service+'pipeline_service.go#L1790-L1874)接管。',
  '2. [场景与槽位]('+service+'template_replication.go#L80-L110) 先选指定场景或原始封面，再按槽号升序绑定身份。[第二张底图]('+service+'pipeline_replication.go#L1215-L1229) 优先使用原版专用参考图，没有独立底图的配方再使用第一步已生成的画面。9 个专用尾帧未公开，不得用封面或预览截帧填补。',
  '3. [图片合成]('+service+'template_replication.go#L371-L505) 逐角色绑定人物、宠物或同一照片中的多名主体，保留配角、衣着、动作时间和终态。原图请求的 720×1280 经 [Flare 编辑尺寸表]('+git+'ai/atlascloud_params.go#L756-L759) 映射到 1152×2048。原版允许[重画及 Seedream 回退]('+service+'pipeline_replication.go#L380-L484)，本站不据此额外扣费或自动改模。',
  '4. [视频请求]('+service+'template_replication.go#L551-L596) 按首帧、尾帧排序，以 9:16、720p 和配方整秒发起。普通模板允许模型生成声音。231 只使用个性化首图及八秒原始视频，关闭原声。231 和 233 至 235 都需要[指定音轨处理]('+service+'pipeline_replication.go#L717-L725)，按禁用优先级 231 只在源视频一类计数。',
  '',
  '## 本站适配条件',
  '',
  '- [适配步骤](../../../studio/remix/recipe.mjs)覆盖 83 份第一版、60 份第二版、1 份第三版。58 份具备单独的尾帧底图，85 份沿用先生成的画面，其中 69 先做尾帧。60 的虚构开场只用场景图，成年结尾只传本人照片。视频一律只接收按时间排序的两帧。76 份的目录毫秒与配方秒数不完全相等，以配方为准。',
  '- 1、2、3、4 张的单步最大编辑参考需求分别涉及 1、131、11、1 个模板。最高档是 225 的场景加三张照片。按[分组与编辑权限](../../../studio/bridge/account.mjs)检查 gpt-image-2.5 或 gpt-image-2.6。方图中央 56% 留给 9:16 主体，两侧仅延展背景供裁剪，可能改变原始构图。MiniMax-H3 使用 768P、4 至 15 秒。动作和角色沿用配方，删除音轨指令。',
  '- [报价核验](../../../studio/remix/estimate.mjs)与[本站制作计费](../../../studio/bridge/production.mjs)分别检查两次单图和一次按秒视频的报价依据。总额只供预览。确认每步时均需复核，缺少授权、参考素材、明确费率或额度时不派单。',
  '',
  '在当前工作区运行 node --test studio/remix/recipe.test.mjs 和 node studio/remix/recipeReport.mjs 可复核分类并重建本报告。图像和视频文件均不写入本报告。',
  '',
].join('\n')
mkdirSync(out,{recursive:true})
writeFileSync(join(out,'recipes.csv'),'\uFEFF'+csv.map(line=>line.map(quote).join(',')).join('\r\n')+'\r\n')
writeFileSync(join(out,'recipes.json'),JSON.stringify(report,null,2)+'\n')
writeFileSync(join(out,'README.md'),readme)
console.log({templates:records.length,assets:media.size,...totals})
