"""Open the actual template detail dialog on each side. Only the fixture process supplies session grants."""
import io,os,json,subprocess,asyncio,math,hashlib
from pathlib import Path
from PIL import Image,ImageChops
from playwright.async_api import async_playwright
project=Path(__file__).resolve().parents[2]
root=project/'test-results/context/catalog'
base=options.get('base',4780)
variants=options.get('layouts',['zh-1366','zh-390','en-1366','en-390'])
catalog=json.loads(subprocess.check_output(['node','studio/checks/dialog-catalog.mjs'],cwd=project))
out=root/('before' if options.get('before') else 'current')
out.mkdir(parents=True,exist_ok=True)
async def start(browser,lang,width,side):
    ctx=await browser.new_context(viewport={'width':width,'height':900 if width==1366 else 844},locale='zh-CN' if lang=='zh' else 'en-US',device_scale_factor=1,reduced_motion='no-preference' if options.get('reference') else 'reduce',service_workers='block')
    ctx.set_default_timeout(8000)
    async def redirect(r):
        if r.request.url.startswith('http://127.0.0.1:'):return await r.continue_()
        if not side and options.get('reference'):return await options['reference'](r)
        return await r.abort()
    await ctx.route('**/*',redirect)
    for entry in (grants['app'] if side else [grants['raw']]):
        n,v=entry.split('=',1)
        await ctx.add_cookies([dict(name=n,value=v,domain='127.0.0.1',path='/chat/' if n=='cb_chat' else '/',httpOnly=True)])
    url='http://127.0.0.1:'+str(base+1)+'/'
    if side:
        res=await ctx.request.get('http://127.0.0.1:'+str(base)+'/chat/studio/?lang='+lang,max_redirects=0)
        assert res.status==303
        url=res.headers['location']
        assert url.startswith('http://127.0.0.1:'+str(base+2)+'/')
    p=await ctx.new_page()
    await p.goto(url+'#/home',wait_until='domcontentloaded')
    await p.locator('#studio-tab-inspiration').click(timeout=16000)
    await p.locator('.exploreViews:visible button').first.click()
    await p.locator('.homeTemplates:visible .templateFilters button').first.click()
    await p.locator('.homeTemplates:visible .templateCard').first.wait_for()
    await p.evaluate('document.fonts.ready.then(()=>true)')
    assert (await p.locator("html").get_attribute("lang")).split('-')[0]==lang
    return p

selector="""async item=>{
const parent=document.querySelector('.homeTemplates')
const q=parent.querySelector('input[type=search]')
q.value=item.search
q.dispatchEvent(new Event('input',{bubbles:true}))
await new Promise(requestAnimationFrame)
const matches=Array.from(parent.querySelectorAll('.templateCard button')).filter(b=>b.querySelector('strong').textContent.trim()===item.name.trim())
const trigger=matches[item.rank]
if(!trigger)throw Error(JSON.stringify([item,matches.length,parent.innerText.slice(-160)]))
trigger.scrollIntoView({behavior:'instant',block:'center'})
trigger.click()
await new Promise(requestAnimationFrame)
const d=document.querySelector('dialog.studioTemplatePreview[open]')
if(!d)throw Error('dialog not open')
d.querySelector('.previewContent').scrollTop=0
return d.querySelector('h2').textContent
}"""
measure="""()=>{
const d=document.querySelector('dialog.studioTemplatePreview[open]'), c=d.querySelector('.previewContent'), f=d.querySelector('.previewFooter'), b=f.querySelector('.remixTemplate')
const rect=e=>{const r=e.getBoundingClientRect();return [r.x,r.y,r.width,r.height].map(Math.round)}
const hit=e=>{const r=e.getBoundingClientRect();return e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}
const v=d.querySelector('video'),im=d.querySelector('img')
return {title:d.querySelector('h2').textContent.trim(),panel:rect(c),footer:rect(f),button:rect(b),action:b.textContent.trim(),
  type:b.hasAttribute('data-motion-remix')?'motion':'opuscar',reachable:hit(b)&&hit(d.querySelector('.closePreview'))&&!b.disabled,
  heading:rect(d.querySelector('h2')),category:d.querySelector('.previewCategory')?.textContent.trim(),text:c.innerText,
  offset:c.scrollTop,max:c.scrollHeight-c.clientHeight,overflow:Math.max(d.scrollWidth-d.clientWidth,c.scrollWidth-c.clientWidth,f.scrollWidth-f.clientWidth,document.documentElement.scrollWidth-innerWidth),
  key:d.querySelector('.previewPanel')?.dataset.cbTemplate,stage:d.querySelector('.cb-guide')?.dataset.templateStep,
  local:d.querySelector('.cb-native-media')?.dataset.currentTemplate,media:d.querySelector('.cb-media-label')?.innerText||'',
  position:v?.currentTime,visualWidth:v?.clientWidth,visualHeight:v?.clientHeight,
  poster:d.querySelector('.cb-native-media img')?.naturalWidth,
  controls:[...d.querySelectorAll('.cb-bar button')].every(hit),cue:d.querySelector('.cb-cues')?.textContent,
  originalText:Array.from(c.children).filter(el=>!el.matches('.cb-guide')).map(el=>el.innerText.trim()).join('|'),
  note:d.querySelector('.cb-guide')?.innerText,
  failed:!!d.querySelector('.mediaStatus'),broken:!!(im&&im.offsetWidth&&!im.naturalWidth&&im.complete),
  video:v?.videoWidth||0,artwork:!!d.querySelector('canvas,.cb-artwork .motionArtwork i'),state:d.className,
  fee:d.querySelector('.previewFacts')?.innerText||'',notice:f.querySelector('p')?.innerText||''}
}"""
async def open_card(p,l,r):
    title=await p.evaluate(selector,{**r[l],'search':r[l]['name']})
    assert title.strip()==r[l]['name'].strip(),[r['code'],title]
    await p.wait_for_timeout(85)
    await p.evaluate("""async()=>{
      const v=document.querySelector('dialog.studioTemplatePreview[open] video')
      if(!v||!v.currentSrc&&!v.src)return
      if(v.readyState<2&&!v.error)await new Promise(done=>{
        v.addEventListener('loadeddata',done,{once:true});v.addEventListener('error',done,{once:true});setTimeout(done,800)
      })
      if(v.readyState>=2){
        v.muted=true;v.pause()
        await new Promise(done=>{v.addEventListener('seeked',done,{once:true});v.currentTime=Math.min(v.duration/2,1.5);setTimeout(done,750)})
      }
    }""")
    return await p.evaluate(measure)
async def screen(p):
    return await p.screenshot(type='jpeg',quality=83,animations='disabled',caret='hide')
def save(key,imgs):
    paths=[]
    a,b=[Image.open(io.BytesIO(v)).convert('RGB') for v in imgs]
    assert a.size==b.size
    diff=ImageChops.difference(a,b)
    red,green,blue=diff.split()
    delta=ImageChops.lighter(ImageChops.lighter(red,green),blue)
    data=io.BytesIO()
    delta.save(data,format='JPEG',quality=84)
    for side,img in zip(['fari','cheapbuddy','diff'],[*imgs,data.getvalue()]):
        path=out/(key+'-'+side+'.jpg')
        path.write_bytes(img)
        paths.append(str(path.relative_to(project/'test-results')))
    return dict(images=paths,over32=sum(delta.histogram()[33:])/(a.width*a.height))
async def run(browser,layout):
    l,w=layout.split('-')
    pages=await asyncio.gather(*(start(browser,l,int(w),side) for side in [0,1]))
    path=out/(layout+'.json')
    results=json.loads(path.read_text()) if path.exists() else {}
    errs=0
    for n,r in enumerate(catalog):
        code=r['code']
        key='V07-S'+code[1:]+'-'+layout
        if options.get('only') and code not in options['only']:continue
        if not options.get('only') and results.get(key,{}).get('ok') and (options.get('before') or results[key].get('checked')):continue
        try:
            states=await asyncio.gather(*(open_card(p,l,r)for p in pages))
            doc=dict(code=code,template=r['id'],rawId=r['rawId'],states=states,ok=True,segments=[],browser=browser.version)
            doc.update(save(key,await asyncio.gather(*(screen(p) for p in pages))))
            if not options.get('before'):
                a,b=states
                checks=dict(identifier=b.get('key')==b.get('local')==r['id'],
                    label=a['title']==b['title'],preserved=a['originalText']==b['originalText'],
                    controls=a['reachable'] and b['reachable'] and b['controls'],
                    type=a['type']==b['type']==r['id'].split('.')[0],
                    artwork=bool(b['video'] or b.get('artwork') or b.get('poster') or (b.get('stage') and r['family']=='stick')),
                    available=not (b['broken'] or b['failed'] or b['overflow']),
                    policy=bool(b.get('stage'))==(r['engine']=='model'),
                    caption=not b['video'] or (b['visualHeight']>=70 and (b.get('cue') is None or len(b['cue'])>0)))
                doc['checks']=checks
                doc['checked']=True
                doc['alerts']=[k for k,v in checks.items() if not v]
                if doc['alerts']:print('review',key,doc['alerts'],flush=True)
                stops=max(math.ceil(s['max']/max(60,s['panel'][3]*.86))for s in states)
                for j in range(1,stops+1):
                    # Overlap adjacent viewports. A shorter column stays at its end.
                    coords=await asyncio.gather(*(page.evaluate("""async pos=>{
                      const el=document.querySelector('dialog.studioTemplatePreview[open] .previewContent')
                      el.scrollTo({top:pos,behavior:'instant'})
                      await new Promise(requestAnimationFrame)
                      return el.scrollTop
                    }""",round(state['max']*j/stops))for page,state in zip(pages,states)))
                    section=save(key+'-scroll-'+str(j),await asyncio.gather(*(screen(p)for p in pages)))
                    section['scroll']=coords
                    doc['segments'].append(section)
                if stops:assert all(abs(x-y['max'])<=1 for x,y in zip(coords,states)),coords
            results[key]=doc
        except Exception as error:
            errs+=1
            print('detail failed',key,repr(error)[:275],flush=True)
            results[key]=dict(ok=False,error=str(error)[:200])
            for i,p in enumerate(pages):await p.screenshot(path=out/(key+'-'+str(i)+'-failed.png'))
            if errs>=10:break
        finally:
            await asyncio.gather(*(p.evaluate("document.querySelector('.studioTemplatePreview[open] .closePreview')?.click()")for p in pages))
        if n%25==0:
            path.write_text(json.dumps(results,ensure_ascii=False))
            print('detail',layout,n+1,flush=True)
    path.write_text(json.dumps(results,ensure_ascii=False))
    for p in pages:await p.context.close()
    print('catalog done',layout,len(results),errs,flush=True)
    return errs+sum(bool(row.get('alerts')) for row in results.values())
async def main():
    async with async_playwright() as pw:
        b=await pw.chromium.launch(channel='chrome',headless=True)
        try:
            issues=await asyncio.gather(*(run(b,v)for v in variants))
            assert not any(issues),issues
        finally:await b.close()
if not options.get('helpers'):asyncio.run(main())
