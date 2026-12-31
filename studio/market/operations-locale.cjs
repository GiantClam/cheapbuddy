// Localize literal UI copy at build time. Do not walk the rendered DOM or
// change model IDs, audit fields, user data, amounts or handler arguments.
const {createRequire}=require('node:module')
const path=require('node:path')
const labels=require('./operations.en.json')
const root=path.resolve(__dirname,'../..')
const market=createRequire(root+'/.local/market/package.json')
const server=createRequire(root+'/.local/runtime/apps/server/package.json')
const {parse}=(()=>{try{return market('@babel/parser')}catch{return server('@babel/parser')}})()
const views=/\/(?:model-center|studio-analytics|providers|audit)\/page\.tsx$/
const primitives=/\/Primitives\.tsx$/
const printedFields=new Set(['label','title','description','subtitle','hint','name','value','suffix','unit','sub','detail','chat','quick','canvas','previs','errorLabel'])
function render(source,file){
  if(!views.test(file)&&!primitives.test(file))return source
  const ast=parse(source,{sourceType:'module',plugins:['typescript','jsx']})
  const edits=[]
  function walk(node,parent){
    if(!node||typeof node!=='object')return
    const kind=node.type
    // A localized control must continue to send the original protocol payload.
    if(kind==='ObjectProperty'&&['notes','reason','surface_key','model_key'].includes(node.key.name))return
    if(kind==='StringLiteral'||kind==='JSXText'||kind==='TemplateElement'){
      const value=kind==='TemplateElement'?node.value.cooked:node.value
      const key=value?.trim().replace(/\s+/g,' ')
      if(!Object.hasOwn(labels,key))return
      if(parent.type==='ObjectProperty'&&(parent.key===node||!printedFields.has(parent.key.name)))return
      if(kind==='StringLiteral'&&parent.type==='CallExpression'&&!['setToast','setError'].includes(parent.callee.name))return
      if(kind==='StringLiteral'&&parent.type==='JSXAttribute'&&['id','key','value','href','type','className'].includes(parent.name.name))return
      const english=labels[key]
      const spaced=kind==='TemplateElement'?(value.startsWith(' ')?' ':'')+english+(value.endsWith(' ')?' ':''):english
      const output=key==='积分'&&parent.expressions?.some(x=>x.name==='drawerAutoCredits')
        ? '(drawerAutoCredits===1?" credit":" credits")':JSON.stringify(spaced)
      const choice='(__siteEnglish?'+output+':'+JSON.stringify(value)+')'
      let a=node.start,b=node.end,insert=choice
      if(kind==='JSXText'){
        const raw=source.slice(a,b)
        a+=raw.length-raw.trimStart().length
        b-=raw.length-raw.trimEnd().length
        insert='{__siteEnglish?'+JSON.stringify(english)+':'+JSON.stringify(key)+'}'
      }else if(kind==='TemplateElement')insert='${'+choice+'}'
      else if(parent.type==='JSXAttribute')insert='{'+choice+'}'
      edits.push({a,b,insert})
      return
    }
    // Skip non-rendering literal values in callback and API arguments.
    for(const [field,item] of Object.entries(node)){
      if(['loc','extra','leadingComments','trailingComments','comments'].includes(field))continue
      if(Array.isArray(item))for(const child of item)walk(child,node)
      else if(item&&typeof item==='object')walk(item,node)
    }
  }
  walk(ast,null)
  for(const {a,b,insert} of edits.sort((x,y)=>y.a-x.a))source=source.slice(0,a)+insert+source.slice(b)
  const locale='const __siteEnglish=/^en/i.test(new URLSearchParams(location.search).get("lang")||navigator.language);\n'
  if(file.endsWith('/studio-analytics/page.tsx')){
    // The pinned Go analytics endpoint returns Chinese captions even in
    // English sessions. Translate the eleven known steps by protocol ID.
    const steps={shown:'Proposal shown',confirmed:'Confirmed',changed:'Model changed',rejected:'Rejected',
      quote:'Quote requested',submitted:'Generation submitted',succeeded:'Succeeded',downloaded:'Downloaded',
      opened:'Previsualization opened',to_gen:'Generation requested','3d':'3D model generated'}
    const funnel='const __steps='+JSON.stringify(steps)+';\n'
    return locale+funnel+source.replaceAll('label: s.label,','label: __siteEnglish&&Object.hasOwn(__steps,s.step)?__steps[s.step]:s.label,')
  }
  if(!file.endsWith('/model-center/page.tsx'))return locale+source
  const surfaces=Object.fromEntries(Object.entries(labels).filter(([k])=>/^(画布模式|对话模式|白模预演|快速模式|模板|Studio|模板\/App) · |^(按秒|按张|按 1K Token|按次|策略库|策略库 · 模板\/Studio)$/.test(k)))
  const helper='const __surfaceLabels='+JSON.stringify(surfaces)+'; const __surface=v=>__siteEnglish&&Object.hasOwn(__surfaceLabels,v)?__surfaceLabels[v]:v;\n'
  const price='const __price=v=>!__siteEnglish||!v?v:v.replace(/^入 /,"Input ").replace(" / 出 "," / output ").replace(/ 秒$/," sec").replace(/ 张$/," image").replace(/ 次$/," request");\n'
  return locale+helper+price+source.replaceAll('{m.provider_badge}', '{__surface(m.provider_badge)}')
    .replace('{m.price_detail}</div>', '{__price(m.price_detail)}</div>')
    .replace('{editingModel.price_detail ||', '{__price(editingModel.price_detail) ||')
    .replace(/{formatCostUnitLabel\((m.cost_unit|mCostUnit)\)}/g, '{__surface(formatCostUnitLabel($1))}')
    .replace('{r.label}</h3>','{__surface(r.label)}</h3>')
    .replace('${editRouting?.label ?? ""}','${__surface(editRouting?.label ?? "")}')
    .replace('${editRouting.label}','${__surface(editRouting.label)}')
}
module.exports={render}
