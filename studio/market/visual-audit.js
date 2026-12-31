// Browser-side audit of the active surface. Never serialize raw input or fetched credentials.
() => {
 const dialogs=[...document.querySelectorAll('[role=dialog], .el-dialog, [aria-modal=true]')].filter(e=>e.offsetWidth && e.offsetHeight)
 const scope=dialogs.at(-1) || document.body
 let wrappedCurrency=0
 const rows=[], issues=[], obstructions=[], amounts=[], labels=[], controls=[], active=[], alerts=[]
 const esc=v=>String(v??'').replace(/\s+/g,' ').trim().slice(0,50)
 const rgb=color=>{const v=color.match(/[\d.]+/g)?.map(Number) || [];return v.length===4?v:[...v,1]}
 const on=(fg,bg)=>fg.slice(0,3).map((c,i)=>fg[3]*c+(1-fg[3])*bg[i])
 function lum(rgb){return rgb.reduce((sum,c,i)=>sum+[.2126,.7152,.0722][i]*(c<=10.31475?c/3294.6:((c/255+.055)/1.055)**2.4),0)}
 const styles=new WeakMap()
 function info(e){
  if(styles.has(e))return styles.get(e)
  if(!e)return {bg:[255,255,255],opacity:1,gradient:false,scroll:false,visible:true}
  const s=getComputedStyle(e),base=info(e.parentElement),rgba=rgb(s.backgroundColor)
  const output={s,bg:on(rgba,base.bg),opacity:base.opacity*Number(s.opacity),gradient:s.backgroundImage!=='none'||(rgba[3]<1&&base.gradient),
    scroll:base.scroll||(['auto','scroll'].includes(s.overflowX)&&e.scrollWidth>e.clientWidth+1),visible:base.visible&&s.visibility==='visible'&&s.display!=='none'}
  styles.set(e,output);return output
 }
 const money=/(?:[$￥¥]\s*[\d,.]+|\d[\d,]*(?:\.\d+)?\s*(?:积分|credits?|美元|USD|%))/gi
 for(const e of [scope,...scope.querySelectorAll('*')]){
   if(!e.getBoundingClientRect||e instanceof SVGElement||/^(STYLE|LINK|SCRIPT|OPTION|NOSCRIPT)$/.test(e.tagName))continue
   const r=e.getBoundingClientRect()
   if(r.width<=1||r.height<=1)continue
   const {s,bg,opacity,gradient,scroll,visible}=info(e)
   if(!visible||opacity<.1)continue
   const name=e.tagName.toLowerCase()+'.'+esc(e.className)
   const isInput=/^(INPUT|TEXTAREA|SELECT)$/.test(e.tagName)
   const button=e.closest('button,a,[role=tab],[role=menuitem],[role=button]')
   const disabled=!!e.closest(':disabled,[aria-disabled=true]')
   if(isInput||button===e){
     controls.push({kind:e.tagName,name:esc(e.textContent||e.placeholder||e.ariaLabel||e.type),enabled:!disabled})
   }
   if(e.matches('[aria-selected=true],[aria-current=page],[aria-pressed=true],.active'))active.push(esc(e.textContent))
   if(e.matches('[role=alert],[role=status],.skModalError')&&e.innerText)alerts.push(esc(e.innerText))
   if(!scroll&&(r.right>innerWidth+3||r.left<-3)&&obstructions.length<8)obstructions.push({name,x:Math.round(r.left),w:Math.round(r.width)})
   const text=[...e.childNodes].filter(n=>n.nodeType===3).map(n=>n.textContent.trim()).join(' ').trim()
   if(!text)continue
   const amount=text.match(money)||[]
   if(amount.length){
     amounts.push(...amount)
     if(e.closest('table'))for(const node of e.childNodes){
       if(node.nodeType!==3)continue
       for(const found of node.textContent.matchAll(/\$[\d,]+\.\d+/g)){
           const region=document.createRange()
           region.setStart(node,found.index);region.setEnd(node,found.index+found[0].length)
           if(region.getClientRects().length>1)wrappedCurrency++
       }
     }
   }
   let fg=rgb(s.color)
   if(fg[3]===0||disabled)continue
   fg[3]*=opacity
   const a=lum(on(fg,bg)),b=lum(bg),contrast=+( (Math.max(a,b)+.05)/(Math.min(a,b)+.05) ).toFixed(2)
   const size=parseFloat(s.fontSize)
   const clipped=!!(e.clientWidth&&e.scrollWidth>e.clientWidth+4&&['hidden','clip'].includes(s.overflowX)&&s.textOverflow!=='ellipsis')
   const critical=!!(amount.length||button||e.matches('label,[role=status],[role=alert],h1,h2,h3,th,td'))
   const limit=size>=24||size>=18.66&&+s.fontWeight>=700?3:4.5
   const row={tag:name,text:esc(text),size,contrast,bg:bg.map(Math.round),fg:fg.map(Math.round),gradient,clipped,critical}
   if(contrast<limit||size<10||clipped)issues.push(row)
   rows.push(row)
   if(amount.length)labels.push(row)
 }
 const counts=[...new Set(issues.map(r=>r.tag+':'+r.contrast))].length
 const min=arr=>arr.length?Math.min(...arr.map(row=>row.contrast)):null
 return {wrappedCurrency,width:innerWidth,height:innerHeight,documentWidth:document.documentElement.scrollWidth,dialog:!!dialogs.length,
  rows:rows.length,controls:controls.length,disabled:controls.filter(c=>!c.enabled).length,inputs:controls.filter(c=>/^(INPUT|TEXTAREA|SELECT)$/.test(c.kind)).length,
  buttons:controls.filter(c=>c.kind==='BUTTON').slice(0,15),active:[...new Set(active)].slice(0,10),alerts,
  minContrast:min(rows),minAmountContrast:min(labels),amounts:[...new Set(amounts)].slice(0,60),overflow:obstructions,
  suspectStyles:counts,warnings:issues.length,critical:issues.filter(r=>r.critical).length,clipped:issues.filter(r=>r.clipped).length,
  issues:[...new Map(issues.sort((a,b)=>a.contrast-b.contrast).map(r=>[r.tag+':'+r.contrast,r])).values()].slice(0,16)}
}
