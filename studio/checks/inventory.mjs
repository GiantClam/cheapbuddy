// Run with Bun after the local target and evidence have been assembled.
import {readFileSync as read,writeFileSync as write} from 'node:fs'
import {join,resolve} from 'node:path'
import {strict as assert} from 'node:assert'
import * as source from '../fari/services/web/toonflow/shared-routes.mjs'
import * as routes from '../../.local/adapter/shared-routes.mjs'
import {studioOfficialSkillItems,isStudioOfficialSkill,isStudioCanvasOfficialSkill} from '../../.local/runtime/apps/server/src/utils/workspace/studioChatTools.ts'
import {intents} from '../../.local/runtime/apps/web/src/components/fariStudio/quickMedia.ts'
import {studioMediaProposalNames} from '../../.local/runtime/apps/server/src/utils/kernel/studioMediaProposalTools.ts'
const root=resolve(import.meta.dirname,'../..')
const dest=join(root,'test-results/studio')
const spec=join(root,'../openspec/changes/add-fari-text-chat')
const get=file=>read(file,'utf8')
const register=get(join(spec,'input/tool-register.md'))
const regs=prefix=>register.split('\n').filter(x=>x.startsWith('| '+prefix)&&/^\| [A-Z]\d+ /.test(x)).map(x=>x.split('|').slice(1,-1).map(t=>t.trim().replaceAll(String.fromCharCode(96),'')))
const records=[]
const methods=r=>new Set([r.projectAgentRoutes,r.personalAssetRoutes,r.adventureRoutes,r.studioModeRoutes,r.workspaceModelRoutes,r.canvasNodeToolRoutes].flat())
const count={}
const compare=(prefix,original,assembled,label)=>{
  const rows=regs(prefix)
  const specSet=new Set(rows.map(row=>row[1]))
  assert.deepEqual(original,specSet)
  assert.deepEqual(assembled,specSet)
  count[prefix]=rows.length
  for(const [id,value] of rows) records.push([id,value,'一致',label(id,value)])
}
compare('R',methods(source),methods(routes),(id)=>/^R14[3456]$/.test(id)?'原路由模拟实测见 market/routes.md':'原白名单保留，游客、未选组、有效会话转发、退出拦截见 grant-boundary.log。内部业务按对应回执另验')
const media=JSON.parse(get(join(dest,'media.json')))
compare('M',new Set(source.workspaceFfmpegTools),new Set(routes.workspaceFfmpegTools),(code,value)=>{
  const sample=media[code.slice(1)]
  assert.ok(sample?.id===value && sample.missing && sample.abort && sample.outputs?.length,code)
  return '工作区实测，文件、错误路径与中断证据见 media.json'
})
const content=get(join(root,'studio/fari/services/web/toonflow/deploy/modes/ui/quickMedia.ts'))
const originalIntents=new Set(Array.from(content.match(/export type Intent = ([^;]+);/)[1].matchAll(/"([^"]+)"/g),m=>m[1]))
const production=new Map(Array.from(get(join(dest,'../bridge/production.md')).matchAll(/^\| (I\d{3}) \| ([^|]+) \| [^|]+ \| ([^|]+) \|/gm),m=>[m[1],[m[2],m[3]]]))
assert.equal(production.size,49)
compare('I',originalIntents,new Set(intents),(id,intent)=>{
  const [label,coverage]=production.get(id)
  assert.equal(label,intent)
  return coverage+'。详见 bridge/production.md'
})
const skills=get(join(root,'studio/fari/services/web/toonflow/deploy/modes/ui/studioChatTools.ts'))
const originalSkills=new Set(Array.from(skills.matchAll(/^\s+"(official\.[^"]+)": \{/gm),m=>m[1]))
const available=studioOfficialSkillItems('zh').map(r=>r.id)
assert.equal(available.length,10)
assert.deepEqual(available,studioOfficialSkillItems('en').map(r=>r.id))
compare('S',originalSkills,new Set([...originalSkills].filter(isStudioOfficialSkill)),(_,skill)=>
  (available.includes(skill)?'当前目录':'历史兼容')+(isStudioCanvasOfficialSkill(skill)?'，画布可选':'，非画布'))
const actions=Object.values(studioMediaProposalNames)
assert.deepEqual(new Set(actions),new Set(Array.from(register.matchAll(/^\| .(studio_plan_\w+). \|/gm),m=>m[1])))
const market=get(join(dest,'../market/routes.md'))
const kRows=Array.from(register.matchAll(/(K\d{2}) .(GET|PUT|PATCH|POST|DELETE) (\/[^\x60]+)\x60/g),m=>m.slice(1))
for(const [id,method,path] of kRows){
  const row=market.split('\n').find(r=>r.startsWith('| '+id+' |'))
  const cells=row?.split('|').map(v=>v.trim())
  assert(cells?.[2]===method&&cells[3].slice(1,-1).endsWith(path)&&cells[5].split(', ').includes('200'),id)
  records.push([id,method+' '+path,'一致','本机成功回执已记录，拒绝及业务覆盖见 market/routes.md'])
}
count.K=kRows.length
const templates=get(join(dest,'templates.csv')).trim().split('\n').slice(1)
count.T=templates.length
assert.deepEqual(count,{R:165,M:54,I:49,S:13,K:31,T:578})
const other={}
for(const file of ['input/source-map.md','production.md']){
  const content=get(join(spec,file))
  for(const [,id,title] of content.matchAll(/^\| (P\d+) ([^|]+) \|/gm)){
    other.P=(other.P||0)+1
    records.push([id,title,'非注册项','工作流证据见 '+ (id==='P11'||id==='P16'?'market/next/acceptance.md':id<='P09'?'bridge/production.md':'studio/baseline.md')])
  }
  for(const [,id,title] of content.matchAll(/^\| ([CFXP]\d+) \| \[?([^\]|]+)(?:\]|\|)/gm)){
    other[id[0]]=(other[id[0]]||0)+1
    records.push([id,title.trim(),'非注册项',id[0]==='X'?'工作台与服务边界见 studio/baseline.md':id[0]==='C'?'登录与授权见 entry/report.md':'操作见 entry/review 与 entry/extra，附件边界见 entry/boundaries/index.md，选模与计费见 bridge/report.md'])
  }
}
const csv=rows=>'\ufeff'+rows.map(row=>row.map(value=>'"'+value.replaceAll('"','""')+'"').join(',')).join('\r\n')+'\r\n'
write(join(dest,'inventory.csv'),csv([['编号','名称或路径','注册状态','验证边界'],...records]))
const summary={registered:count,workflows:other,proposalNames:actions,official:available,canvas:available.filter(isStudioCanvasOfficialSkill),
  liveCatalog:JSON.parse(get(join(dest,'catalog.json'))),worker:JSON.parse(get(join(dest,'worker-capabilities.json'))),
  accepted:false}
write(join(dest,'inventory.json'),JSON.stringify(summary,null,2))
console.log({count,other})
