"""Offline Vue gallery and real detail components. No online media or billing."""
import sys,io,asyncio,base64,runpy,mimetypes,math
from urllib.parse import urlsplit
from PIL import Image,ImageStat,ImageChops
from playwright.async_api import async_playwright
from reference_catalog import *
sys.dont_write_bytecode=True
os.chdir(project)
integrated='grants' in globals()
out=report/('application' if integrated else 'screens')
out.mkdir(exist_ok=True)
rows=load(report/'catalog.json')['rows']
art=load(report/'artwork/index.json')
env=runpy.run_path('studio/checks/template-dialogs.py',init_globals={'options':{'helpers':True}})
catalog=env['catalog']
env['save'].__globals__['out']=out
assets={}
served={}
fonts={'/assets/cb-manrope.woff2':'src/fonts/manrope-latin.woff2','/assets/cb-dm-mono.woff2':'src/fonts/dm-mono-400.woff2'}
for row in rows.values():
    for k,name in row['source'].items():
        if k=='v':continue
        f=cache/('grid' if k=='g' else 'artwork')/name
        digest=sha(f.read_bytes())
        assert digest.startswith(f.stem[-8:])
        assets[row['urls'][k]]=f
        served[row['urls'][k]]='/assets/cb-ref-'+digest[:32]+f.suffix
local={served[u]:v for u,v in assets.items()}
for row in rows.values():
    v=row['catalog'].get('video','')
    if v.startswith('/assets/fari-'):local[v]=project/'.local/runtime/apps/web/public'/v[1:]
sideNames=['fari','cheapbuddy']
fullCodes=['T001','T004','T005','T042','T056','T057']
async def start(browser,lang,width,side):
    ctx=await browser.new_context(viewport=dict(width=width,height=900 if width==1366 else 844),locale='zh-CN' if lang=='zh' else 'en-US',device_scale_factor=1,reduced_motion='no-preference',service_workers='block')
    source=project/'.local/reference-ui'/sideNames[side]
    async def route(r):
        url=r.request.url
        path=urlsplit(url).path
        if not url.startswith('http://127.0.0.1:4866/'):
            f=assets.get(url) if side==0 or integrated else None
            if not f:return await r.abort()
        elif path in fonts:f=project/fonts[path]
        elif path in local and (side or path.startswith('/assets/fari-')):f=local[path]
        else:
            f=source/(path[1:] or 'index.html')
            if not f.resolve().is_relative_to(source) or not f.is_file():
                return await r.abort()
        mime={'.mjs':'text/javascript','.vue':'text/javascript','':'text/javascript','.woff2':'font/woff2'}.get(f.suffix) or mimetypes.guess_type(f.name)[0]
        headers={'Access-Control-Allow-Origin':'*','Cache-Control':'private, max-age=3600'}
        if f.suffix=='.mp4':
            m=re.fullmatch('bytes=([0-9]+)-([0-9]*)',r.request.headers.get('range',''))
            if m:
                length=f.stat().st_size
                a,b=int(m[1]),min(int(m[2] or length-1),length-1)
                if a>b:return await r.fulfill(status=416,headers={'Content-Range':f'bytes */{length}'})
                if f.parent.name=='full':b=min(b,a+2**20-1)
                headers.update({'Accept-Ranges':'bytes','Content-Range':f'bytes {a}-{b}/{length}'})
                with f.open('rb') as clip:
                    clip.seek(a)
                    chunk=clip.read(b-a+1)
                return await r.fulfill(body=chunk,status=206,content_type=mime,headers=headers)
        return await r.fulfill(path=f,content_type=mime,headers=headers)
    if integrated:
        await ctx.close()
        env['start'].__globals__['grants']=grants
        if not side:env['start'].__globals__['options']['reference']=route
        return await env['start'](browser,lang,width,side)
    await ctx.route('**/*',route)
    p=await ctx.new_page()
    p.on('pageerror',lambda e:print(sideNames[side],'page error',str(e)[:180],flush=True))
    p.set_default_timeout(10000)
    await p.goto('http://127.0.0.1:4866/?'+lang,wait_until='domcontentloaded')
    await p.locator('.templateCard').first.wait_for()
    assert await p.locator('html').get_attribute('theme-mode')==('dark' if side else 'light')
    await p.evaluate("document.fonts.ready.then(()=>true)")
    return p

select=env['selector'].split('trigger.click()')[0].replace('q.value=item.search',"""
q.value='__skip_to_next_reference__'
q.dispatchEvent(new Event('input',{bubbles:true}))
await new Promise(requestAnimationFrame)
q.value=item.search""")+"""
trigger.dispatchEvent(new PointerEvent('pointerenter'))
document.querySelector('[data-compare]')?.removeAttribute('data-compare')
trigger.setAttribute('data-compare','')
for(const a of trigger.closest('.templateCard').getAnimations())a.finish()
await new Promise(requestAnimationFrame)
return trigger.querySelector('strong').textContent.trim()
}"""
pin="""async ({t,pts,selector})=>{
const end=performance.now()+5000
let v
while(performance.now()<end){
 v=document.querySelector(selector)
 if(v?.readyState>=2 && (selector.startsWith('dialog')||v.classList.contains('ready')))break
 await new Promise(requestAnimationFrame)
}
if(!v||v.readyState<2)throw Error([selector,v?.src,v?.error?.message,v?.readyState].join(','))
// Fari restarts playback on every canplay. Hold the decoded frame for capture.
if(!v.dataset.fixed){
  v.dataset.fixed='true'
  v.addEventListener('canplay',e=>e.stopImmediatePropagation(),{capture:true})
  await new Promise(resolve=>setTimeout(resolve,130))
}
for(const a of v.getAnimations())a.finish()
v.pause()
v.muted=true
let actual=-1
let callback=v.requestVideoFrameCallback(function hit(_,m){
 actual=m.mediaTime
 if(Math.abs(actual-pts)>.00011)callback=v.requestVideoFrameCallback(hit)
})
for(let attempt=0;attempt<2;attempt++){
  const ready=new Promise((resolve,reject)=>{v.addEventListener('seeked',resolve,{once:true});setTimeout(()=>reject(Error('seek timeout')),4000)})
  v.currentTime=t
  await ready
  const limit=performance.now()+450
  while(Math.abs(actual-pts)>.00011 && performance.now()<limit)await new Promise(requestAnimationFrame)
  if(Math.abs(actual-pts)<=.00011)break
}
v.cancelVideoFrameCallback(callback)
if(!v.paused)throw Error('not paused')
if(Math.abs(actual-pts)>.00011)throw Error('presentation time '+actual+' vs '+pts)
await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))
const s=getComputedStyle(v)
if(v.seeking||Math.abs(t-v.currentTime)>.001||s.visibility==='hidden'||s.display==='none'||+s.opacity<.99)throw Error('frame visibility '+s.opacity+' '+v.currentTime+' '+t)
return {seconds:v.currentTime,pts:actual,source:v.currentSrc,size:[v.videoWidth,v.videoHeight]}
}"""
artSeek=Path('studio/checks/motion-art-seek.js').read_text()
async def seek(p,r,t,side,detail=False):
    kind=r['kind']
    prefix='dialog.studioTemplatePreview[open] ' if detail else '[data-compare] '
    key={'grid':'g','drawing':'d','filmstrip':'f','static':'s'}[kind]
    url=r['urls'][key]
    expected=('http://127.0.0.1:4782' if integrated else 'http://127.0.0.1:4866')+served[url] if side else url
    if kind=='grid':
        pts=next(x['pts'] for x in load(report/'frames'/(r['code']+'.json'))['frames'] if x['seconds']==t)
        info=await p.evaluate(pin,dict(t=t,pts=pts,selector=prefix+'video'))
    else:
        info=await p.evaluate(artSeek,dict(kind=kind,seconds=t,selector=prefix+'.motionArtwork',gif64=base64.b64encode(assets[url].read_bytes()).decode() if kind=='drawing' else None))
    assert info['source']==expected,(info['source'],expected)
    await p.evaluate("new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))")
    return info
async def frame(p):
    return await p.screenshot(type='jpeg',quality=85,caret='hide')
async def openDialog(p):
    await p.evaluate("""async()=>{
      document.querySelector('[data-compare]').click()
      await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))
      const d=document.querySelector('dialog[open]')
      for(const a of d.getAnimations())a.finish()
      if(+getComputedStyle(d).opacity<.99)throw Error('dialog is not fully visible')
      d.querySelector('.previewContent').scrollTop=0
      await Promise.allSettled([...d.querySelectorAll('img')].map(i=>i.decode()))
    }""")
async def both(fn):return await asyncio.gather(*(fn(i)for i in (0,1)))
async def check(pages,c,lang,key):
    r=rows[c['code']]
    code=c['code']
    meta=load(report/'frames'/(code+'.json')) if r['kind']=='grid' else art[code]
    times=[f['seconds']for f in meta['frames']]
    names=await both(lambda i:pages[i].evaluate(select,{**c[lang],'search':c[lang]['name']}))
    for i,p in enumerate(pages):
        assert not await p.evaluate("document.querySelector('.homeTemplates').innerText.includes('{0}')")
    assert names==[c[lang]['name'].strip()]*2 and c['id']==r['id']
    doc=dict(code=code,id=r['id'],name=names[0],kind=r['kind'],frames=[],detail=[],alerts=[])
    tiles=[[],[]]
    for j,t in enumerate(times):
        states=await both(lambda i:seek(pages[i],r,t,i))
        assert states[0]['size']==states[1]['size']
        if r['kind']!='grid':assert states[0]['position']==states[1]['position'] and states[0]['index']==states[1]['index']
        rect=await both(lambda i:pages[i].evaluate("""()=>{const b=document.querySelector('[data-compare] .templateArt'),r=b.getBoundingClientRect()
        return {box:[r.left,r.top,r.right,r.bottom].map(Math.round),size:[innerWidth,innerHeight],overflow:document.documentElement.scrollWidth-innerWidth,hit:b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}}"""))
        imgs=await both(lambda i:frame(pages[i]))
        for i,image in enumerate(imgs):
            box=rect[i]['box']
            assert rect[i]['hit'] and rect[i]['overflow']<=1 and box[0]>=0 and box[1]>=0 and box[2]<=rect[i]['size'][0] and box[3]<=rect[i]['size'][1],rect
            tile=Image.open(io.BytesIO(image)).crop(box).convert('RGB').resize((160,90))
            assert max(ImageStat.Stat(tile).stddev)>1
            tiles[i].append(tile)
        doc['frames'].append(dict(seconds=t,media=states,rect=rect,tileDelta=delta(*[a[j]for a in tiles]),**env['save'](key+'-'+str(j+1),imgs)))
    doc['movement']=[delta(*a)for a in tiles]
    await both(lambda i:openDialog(pages[i]))
    original=r['catalog'].get('video','').startswith('/assets/fari-')
    if r['kind']!='grid':await both(lambda i:seek(pages[i],r,times[0],i,True))
    elif not original:
        assert not await pages[1].locator('[data-preview-kind="full"]').count(), 'unexpected full detail'
        await seek(pages[1],r,times[0],1,True)
    else:
        await pages[1].wait_for_function("document.querySelector('dialog[open] video')?.readyState>=2")
        assert await pages[1].eval_on_selector('dialog[open] video','v=>v.getAttribute("src")')==r['catalog']['video']
    a,b=await both(lambda i:pages[i].evaluate(env['measure']))
    checks=dict(id=b['key']==b['local']==c['id'],title=a['title']==b['title']==names[0],actions=a['reachable'] and b['reachable'] and b['controls'],
        layout=not b['overflow'],description=a['originalText']==b['originalText'],display=not(b['broken'] or b['failed']) and (r['kind']!='grid' or b['video']>0 and b['visualHeight']>70),
        label=original or r['kind']!='grid' or ('silent' if lang=='en' else '无声') in b['media'],
        twoFrames=r['kind']=='static' or min(doc['movement'])>0,
        alignment=max(f['tileDelta']for f in doc['frames'])<=6)
    doc['alerts']=[k for k,v in checks.items() if not v]
    doc['checks']=checks
    doc['states']=[a,b]
    doc['detailMode']='bundled' if original else r['kind']
    stops=max(math.ceil(s['max']/max(60,s['panel'][3]*.86))for s in [a,b])
    for j in range(stops+1):
        if j:await both(lambda i:pages[i].evaluate("""async pos=>{const e=document.querySelector('dialog[open] .previewContent');e.scrollTo({top:pos,behavior:'instant'});await new Promise(requestAnimationFrame);if(Math.abs(e.scrollTop-pos)>1)throw Error('scroll')}""",round([a,b][i]['max']*j/stops)))
        doc['detail'].append(env['save'](key+'-details-'+str(j),await both(lambda i:frame(pages[i]))))
    return doc
def delta(a,b):
    return round(sum(ImageStat.Stat(ImageChops.difference(a,b)).mean)/3,6)
async def run(browser,layout,only,films):
    lang,width=layout.split('-')
    pages=await both(lambda i:start(browser,lang,int(width),i))
    fail=0;n=0
    for c in catalog:
        code=c['code']
        if code in films or code not in rows or only and code not in only:continue
        key=code+'-'+layout
        path=out/(key+'.json')
        if not only and path.exists() and load(path).get('alerts')==[]:continue
        try:
            doc=await check(pages,c,lang,key)
            doc['browser']=browser.version
            save(path,doc)
            if doc['alerts']:print('review',key,doc['alerts'],doc['movement'],[f['tileDelta']for f in doc['frames']],flush=True)
        except Exception as e:
            import traceback
            fail+=1
            print('failed',key,repr(e)[:270],traceback.format_exc()[-475:],flush=True)
            for i,p in enumerate(pages):await p.screenshot(path=out/(key+f'-error{i}.jpg'))
            if fail>=10:break
        finally:
            await both(lambda i:pages[i].evaluate("document.querySelector('dialog[open] .closePreview')?.click()"))
        n+=1
        if n%20==0:print(layout,n,fail,flush=True)
    for p in pages:await p.context.close()
    print('done',layout,n,fail,flush=True)
    return fail
async def main():
    layouts=options['layouts'] if integrated else sys.argv[1].split(',')
    only=options.get('only') if integrated else sys.argv[2:]
    films=[code for code in fullCodes if (not only or code in only) and
           (cache/'full'/(code+'.mp4')).is_file() and (report/'site-tracks'/(code+'.json')).is_file()]
    if films:
        # These details have a separate timeline. Preserve the old grid-only
        # records and write current comparisons under site-player instead.
        context={'grants':grants,'options':options} if integrated else {}
        player=runpy.run_path('studio/checks/site-player.py',init_globals={**context,'requestedCodes':films})
        await player['main']()
        if only and set(only)<=set(films):return
    async with async_playwright() as pw:
        browser=await pw.chromium.launch(channel='chrome',headless=True,args=['--disable-background-timer-throttling','--disable-renderer-backgrounding'])
        try:
            errors=await asyncio.gather(*(run(browser,v,only,films)for v in layouts))
            if any(errors):raise SystemExit(1)
        finally:await browser.close()
if __name__=='__main__':asyncio.run(main())
