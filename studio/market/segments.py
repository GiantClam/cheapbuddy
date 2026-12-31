"""Capture real scroll positions while the exact two fixture states are still open."""
import json,os
from pathlib import Path
from visual_audit import root,js
out=root/'test-results/market/segments'
localized=os.getenv('MARKET_LOCALE_RETEST')=='1'
if localized:out=out/('labels' if os.getenv('MARKET_LABEL_CHECK')=='1' else 'english')
if os.getenv('MARKET_FULL_BUILD')=='1':out=out/'full'
# Preserve and restore the page, table and drawer positions so the next user action
# behaves identically in the original tests. Never collect input values.
scan="""() => {
 const dialogs=[...document.querySelectorAll('[role="dialog"],.el-dialog,[aria-modal=true]')].filter(e=>e.offsetWidth&&e.offsetHeight)
 const scope=dialogs.at(-1)||document.body, doc=document.scrollingElement
 const scroll=[...new Set([doc,...dialogs,...scope.querySelectorAll('*')])].filter(e=>{
  if(e===doc)return !dialogs.length
  if(!e.clientWidth||!e.clientHeight||e.clientWidth<80||e.clientHeight<30)return false
  const s=getComputedStyle(e)
  return s.visibility==='visible'&&((/auto|scroll/.test(s.overflowY)&&e.scrollHeight-e.clientHeight>4)||(/auto|scroll/.test(s.overflowX)&&e.scrollWidth-e.clientWidth>4))
 })
 const old=[...new Set([doc,...scroll])].map(e=>[e,e.scrollLeft,e.scrollTop])
 const areas=scroll.map((e,i)=>({i,tag:e===doc?'page':e.querySelector('table')?'table':'panel',
  maxX:e.scrollWidth-e.clientWidth,maxY:e.scrollHeight-e.clientHeight,width:e.clientWidth,height:e.clientHeight}))
 const restore=()=>old.forEach(([e,x,y])=>e.scrollTo({left:x,top:y,behavior:'instant'}))
 window.__marketSegment=({i,axis,fraction})=>{
   restore()
   if(i==null){delete window.__marketSegment;return}
   const el=scroll[i],a=areas[i]
   if(el!==doc)el.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'})
   el.scrollTo({left:axis==='x'?a.maxX*fraction:0,top:axis==='y'?a.maxY*fraction:0,behavior:'instant'})
   return {i,axis,fraction,x:el.scrollLeft,y:el.scrollTop,pageY:scrollY,pageX:scrollX}
 }
 const controls=[...scope.querySelectorAll('button,th,label,h1,h2,h3,[role=tab]')].filter(e=>e.offsetHeight&&e.offsetWidth)
 const zh=controls.map(e=>e.innerText?.trim().slice(0,90)).filter(t=>/[一-龥]/.test(t))
 return {areas,lang:document.documentElement.lang,locale:navigator.language,zhControls:[...new Set(zh)].slice(0,64)}
}"""
def capture(page,name,origin,group):
    if os.getenv('MARKET_SEGMENTS')!='1':return False
    side='source' if origin else 'target'
    base=out/'quotes' if group=='quotes' else out/'denial' if os.getenv('MARKET_A16_DENIED') else out
    folder=base/name
    folder.mkdir(exist_ok=True,parents=True)
    page.evaluate('document.fonts.ready')
    d=page.evaluate(js)
    d.update(page.evaluate(scan))
    d.update(browser=page.context.browser.version,group=group,frames={},path=page.evaluate('location.pathname'))
    if localized:
        d.update(title=page.title(),nav=page.locator('#market-source nav a').evaluate_all('(links)=>links.map(a=>a.getAttribute("href"))'))
        if not origin:
            assert all('lang='+d['lang'] in href for href in d['nav'] if '/market/' in href)
            assert d['title']==('Operations' if d['lang']=='en' else '运营后台')+' · CheapBuddy', d['title']
        if not origin and '-en-' in name and os.getenv('MARKET_LABEL_CHECK')=='1':
            d['zhFragments']=page.evaluate('''() => [...new Set([...document.querySelectorAll('main *,#app *')].filter(e=>e.offsetWidth&&e.offsetHeight).flatMap(e=>[...e.childNodes].filter(n=>n.nodeType===3&&/[一-龥]/.test(n.textContent)).map(n=>n.textContent.trim().slice(0,120))))].slice(0,40)''')
        if '-en-' in name:
            page.screenshot(path=folder/f'{side}-full.png',full_page=not d['dialog'],animations='disabled',caret='hide')
    assert d['locale']==('en' if '-en-' in name else 'zh-CN')
    try:
        for a in d['areas']:
            for axis,k,span in [('x','maxX','width'),('y','maxY','height')]:
                if a[k]<=4:continue
                if a['tag']=='page' and axis=='x': continue
                # Full-page views already cover the non-scrolled document. Add
                # a middle and end viewport, plus overlapping native table panels.
                steps=1+int(a[k]/(.85*a[span]))
                if a['tag']=='page':steps=min(2,steps)
                for j in range(1,steps+1):
                    pos=page.evaluate('p=>window.__marketSegment(p)',dict(i=a['i'],axis=axis,fraction=j/steps))
                    pos['extent']=a[k]
                    pos['kind']=a['tag']
                    key=f"{a['i']}-{axis}-"+('end' if j==steps else f'{j}-{steps}')
                    page.screenshot(path=folder/f'{side}-{key}.png',full_page=False,animations='disabled',caret='hide')
                    d['frames'][key]=pos
    finally:
        page.evaluate('window.__marketSegment({})')
    (folder/(side+'.json')).write_text(json.dumps(d,ensure_ascii=False))
    print('SEGMENT',name,side,len(d['frames']),flush=True)
    return True
