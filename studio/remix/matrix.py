"""Real rendered editor screens from the two pinned React builds."""
from screens import *
import traceback
from PIL import Image,ImageChops,ImageStat
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
data=json.load(open('.local/remix/catalog.json'))
audit={r['id']:r['reason'] or 'eligible' for r in json.load(open('test-results/remix/recipes/recipes.json'))['records']}
profiles=['zh-CN-wide','en-wide','zh-CN-mobile','en-mobile']
def capture(page,row,profile,ref):
    route='create/'+str(row['id'])+'?entry=remix'
    visit(page,route,profile.rsplit('-',1)[0],ref)
    page.wait_for_function('''()=>document.querySelector('[data-fari-upload-slot]')&&document.querySelector('video')?.readyState>=2''',timeout=7000)
    if not ref:page.locator('#cb-reason:not([data-state=loading])').wait_for()
    info=page.evaluate('''async ()=>{
        const v=document.querySelector('video'); v.pause();v.currentTime=.4
        await document.fonts.ready
        if(v.seeking)await Promise.race([new Promise(r=>v.addEventListener('seeked',r,{once:true})),new Promise(r=>setTimeout(r,1000))])
        await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))
        const slots=Array.from(document.querySelectorAll('[data-fari-upload-slot]'))
        const button=document.querySelector('.quick-remix-generate')
        return {slots:slots.map(b=>Number(b.dataset.fariUploadSlot)),visible:slots.every(b=>b.offsetWidth>36),
          media:v.currentSrc.split('/').pop(),time:v.currentTime,title:document.querySelector('h1')?.innerText,
          overflow:document.documentElement.scrollWidth>innerWidth+2,disabled:button?.disabled,reason:document.querySelector('#cb-reason')?.dataset.state,
          errors:Array.from(document.images).filter(i=>i.complete&&!i.naturalWidth).length}
    }''')
    assert info['media']==row['slug']+'.mp4' and info['visible'] and info['title'] and not info['overflow'],info
    assert info['slots']==[x['slot_index'] for x in row['structure']['character_slots']],info
    assert ref or (info['disabled'] and info['reason']==audit[row['id']]),info
    assert abs(info['time']-.4)<.07 and not info['errors'],info
    name=profile+'/'+str(row['id'])+('-fari' if ref else '-cb')+'.jpg'
    img=page.screenshot(type='jpeg',quality=76,animations='disabled',full_page=True,timeout=7500)
    (OUT/name).write_bytes(img)
    return dict(**info,file=name)
def run(profile):
    with sync_playwright() as p:
        browser=launch(p)
        pg=page_for(browser,profile.endswith('mobile'),2)
        pg.context.unroute_all()
        def offline(route):
            if urlsplit(route.request.url).hostname=='127.0.0.1':route.continue_()
            else:route.abort()
        pg.context.route('https://**',offline)
        pg.context.route('http://**',offline)
        (OUT/profile).mkdir(exist_ok=True)
        log=OUT/(profile+'.jsonl')
        ok=set()
        if log.exists():
            for l in log.read_text().splitlines():
                item=json.loads(l)
                if item.get('match'):ok.add(item['id'])
        for n,row in enumerate(data):
            if row['id'] in ok:continue
            try:
                a,b=[capture(pg,row,profile,ref) for ref in [True,False]]
                left=Image.open(OUT/a['file']);right=Image.open(OUT/b['file'])
                score=round(sum(ImageStat.Stat(ImageChops.difference(left,right)).mean)/3,2)
                assert score>0 and a['title']==b['title'] and a['slots']==b['slots'],(a,b)
                result=dict(id=row['id'],ref=a,cb=b,change=score,match=True)
            except Exception as exc:
                result=dict(id=row['id'],error=str(exc)[:450],match=False)
                print(profile,result,flush=True)
            with log.open('a') as f:f.write(json.dumps(result,ensure_ascii=False)+'\n')
            if n%10==0:print(profile,n+1,flush=True)
        browser.close()
if __name__=='__main__':
    with ThreadPoolExecutor(max_workers=4) as pool:list(pool.map(run,profiles))
