"""Record long surfaces at their real viewport. No application selectors or CSS are rewritten."""
from pathlib import Path
import json, math, io
from PIL import Image, ImageChops
from datetime import datetime,timezone
root=Path(__file__).resolve().parents[2]/'test-results/studio/layout'
root.mkdir(exist_ok=True)
manifest={}
# In a one-page shell, fullPage alone misses content in dialogs and split panes.
inspect=r"""() => {
 const all=[document.scrollingElement,...document.querySelectorAll('body *')],unique=new Set(),list=[];
 const modal=[...document.querySelectorAll('dialog[open],[aria-modal=true]')].filter(el=>el.getClientRects().length).at(-1);
 const controls=[...(modal||document).querySelectorAll('button,a,input,select,textarea,[role=button],summary')].filter(e=>e.checkVisibility({opacityProperty:true,visibilityProperty:true}));
 let clipped=[], exposed=0, unnamed=0;
 for (const el of controls) {
   const {left:x,top:y,width:w,height:h}=el.getBoundingClientRect()
   if(w<=1||h<=1||x+w<0||y+h<0||x>=innerWidth||y>=innerHeight)continue
   const on=document.elementFromPoint(x+w/2,y+h/2)
   if(!el.contains(on))continue;
   exposed++;
   if(el.matches('button')&&el.scrollWidth>el.clientWidth+3&&['hidden','clip'].includes(getComputedStyle(el).overflowX)&&!el.title&&!el.ariaLabel)
     clipped.push([el.classList[0]||el.tagName,el.scrollWidth-el.clientWidth])
   if(el.matches('button')&&!el.innerText.trim()&&!el.title&&!el.ariaLabel&&!el.querySelector('[alt],title'))unnamed++
 }
 for(const el of all) {
   if(unique.has(el)||modal&&!modal.contains(el)) continue;
   const b=el.getBoundingClientRect(),css=getComputedStyle(el)
   if(b.width<26||b.height<20||!el.checkVisibility({opacityProperty:true,visibilityProperty:true}))continue;
   const rect=[Math.max(0,b.left),Math.max(0,b.top),Math.min(innerWidth,b.right),Math.min(innerHeight,b.bottom)]
   if(rect[2]-rect[0]<20||rect[3]-rect[1]<15)continue;
   if(![0.18,0.5,0.84].some(t=>[0.15,0.54,0.85].some(u=>el.contains(document.elementFromPoint(rect[0]+(rect[2]-rect[0])*t,rect[1]+(rect[3]-rect[1])*u)))))continue;
   for(const dir of ['y','x']){
     const y=dir==='y', limit=y?el.scrollHeight-el.clientHeight:el.scrollWidth-el.clientWidth;
     if(limit<5||el!==document.scrollingElement&&!['auto','scroll'].includes(y?css.overflowY:css.overflowX))continue;
     const size=y?rect[3]-rect[1]:rect[2]-rect[0],step=Math.max(12,Math.floor(size*.85))
     list.push({el,dir,limit,step,name:(el.classList[0]||el.tagName).slice(0,80),old:y?el.scrollTop:el.scrollLeft})
   }
   unique.add(el)
 }
 return {list,exposed,clipped,unnamed}
}"""
def generate(pages,ident,folder=root):
    folder.mkdir(parents=True,exist_ok=True)
    doc={'measured':datetime.now(timezone.utc).isoformat(),'browser':pages[0].context.browser.version,
         'reference':{},'target':{},'segments':[]}
    schedules=[]
    for page,side in zip(pages,('reference','target')):
        scope=page.evaluate_handle(inspect)
        snap=scope.evaluate('s=>({...s,list:s.list.map(({el,...rest})=>rest)})')
        descriptor=doc[side]=snap
        schedule=[]
        for idx,item in enumerate(snap['list']):
            n=math.ceil(item['limit']/item['step'])
            for j in range(n+1):
                schedule.append((idx,round(j*item['limit']/n)))
        schedules.append((scope,schedule))
    def scroll(scope,idx,value=None):
        return scope.evaluate("""(s,a)=>{const row=s.list[a.idx];if(!row.el.isConnected)return false;
           row.el.scrollTo({[row.dir==='y'?'top':'left']:a.value??row.old,behavior:'instant'});return true}""",
           {'idx':idx,'value':value})
    previous=[None,None]
    try:
        for j in range(max([len(a[1]) for a in schedules])):
            record={'panels':[]}
            for i,(scope,schedule) in enumerate(schedules):
                idx,pos=schedule[j] if j<len(schedule) else (None,None)
                if previous[i]!=idx and previous[i]!=None:scroll(scope,previous[i])
                previous[i]=idx
                if idx!=None and not scroll(scope,idx,pos):record['detached']=True
                record['panels'].append([idx,pos])
            for page in pages:page.evaluate('()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(1))))')
            imgs=[]
            name=ident+'-'+str(j+1)
            for page,side in zip(pages,['fari','cheapbuddy']):
                data=page.screenshot(animations='disabled',caret='hide',type='jpeg',quality=87,path=folder/(name+'-'+side+'.jpg'))
                imgs.append(Image.open(io.BytesIO(data)).convert('RGB'))
            delta=ImageChops.difference(*imgs)
            alpha,beta,gamma=delta.split()
            ImageChops.lighter(alpha,ImageChops.lighter(beta,gamma)).save(folder/(name+'-diff.jpg'),quality=85)
            record['file']=name
            doc['segments'].append(record)
    finally:
        for i,(scope,_) in enumerate(schedules):
            if previous[i]!=None:scroll(scope,previous[i])
            scope.dispose()
    manifest[ident]=doc
    (folder/'audit.json').write_text(json.dumps(manifest,ensure_ascii=False))
    return len(doc['segments'])
