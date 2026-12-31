"""Paired local playback for the six original Opuscar films. Use no external media at runtime."""
from pathlib import Path
import runpy,sys,io,asyncio,math,traceback
from PIL import Image,ImageChops,ImageStat

if not __debug__:raise RuntimeError('Assertions are required')
embedded='grants' in globals()
shared=runpy.run_path(str(Path(__file__).with_name('paired-reference.py')),
    init_globals={'grants':grants,'options':options} if embedded else {})
for name in ['report','cache','rows','load','sha','save','assets','served','local','project','env','catalog',
             'start','select','pin','seek','frame','both','delta','async_playwright']:
    globals()[name]=shared[name]
all_codes=shared['fullCodes']
codes=globals().get('requestedCodes') or (options.get('only') if embedded else sys.argv[2:]) or all_codes
layouts=options['layouts'] if embedded else (sys.argv[1].split(',') if len(sys.argv)>1 else ['zh-1366','zh-390','en-1366','en-390'])
assert set(codes)<=set(all_codes) and set(layouts)<={'zh-1366','zh-390','en-1366','en-390'}
output=report/'site-player'/('application' if embedded else 'components')
output.mkdir(exist_ok=True,parents=True)
env['save'].__globals__['out']=output
tracks={}
for code in codes:
    r=rows[code]
    m=load(report/'site-tracks'/(code+'.json'))
    path=cache/'full'/(code+'.mp4')
    assert (m['id'],m['url'],m['sha256'],m['audioBytesRequested'],m['streams'],m['decode'],m['packetVerification'])==(r['id'],r['urls']['v'],sha(path.read_bytes()),0,1,True,True)
    url=m['url']
    served[url]='/assets/cb-ref-'+m['sha256'][:32]+'.mp4'
    assets[url]=path
    local[served[url]]=path
    tracks[code]=m

sel='dialog.studioTemplatePreview[open] video'
async def expect_play(p,side,duration):
    await p.wait_for_function("""([s,d])=>{let v=document.querySelector(s);return v&&v.readyState>=2&&
        !v.paused&&v.currentTime>.07&&Math.abs(v.duration-d)<.01}""",arg=[sel,duration],timeout=13500)
    if side:
        assert await p.locator('.cb-native-media').get_attribute('data-preview-kind')=='full'
        assert await p.locator('.cb-native-media .cb-bar button').count()==2
        assert await p.locator('.cb-watch video').evaluate('v=>v.muted')
        slider=p.locator('.cb-watch input[type=range]')
        assert abs(float(await slider.get_attribute('max'))-duration)<.01
        await p.locator('.cb-watch .cb-bar button').first.click()
        await p.wait_for_function("s=>document.querySelector(s).paused",arg=sel)
        await slider.press('End')
        await p.wait_for_function("s=>{const v=document.querySelector(s);return Math.abs(v.currentTime-v.duration)<.03}",arg=sel)
        await slider.press('Home')
        await p.wait_for_function("s=>document.querySelector(s).currentTime<.03",arg=sel)
        await p.locator('.cb-watch .cb-bar button').first.click()
        await p.wait_for_function("s=>{const v=document.querySelector(s);return !v.paused&&v.currentTime>.02}",arg=sel)
    else:assert await p.locator(sel).evaluate('v=>v.controls')

def slice_image(img,box):
    x,y,w,h=box
    cw=min(w,h*16/9);ch=cw*9/16
    x=x+w/2;y=y+h/2
    bounds=[round(x-cw*.39),round(y-ch*.27),round(x+cw*.39),round(y+ch*.27)]
    assert min(bounds)>=0 and bounds[2]<=img.width and bounds[3]<=img.height, (box,bounds)
    return img.crop(bounds).convert('RGB').resize((144,56))

async def details(pages,key,r,meta,k):
    n=meta['frames']*k//100
    rate=meta['frames']/meta['duration']
    point={'t':(n+.5)/rate,'pts':n/rate,'selector':sel}
    measured=await both(lambda i:pages[i].evaluate(pin,point))
    for i,item in enumerate(measured):
        path=meta['url'] if not i else ('http://127.0.0.1:4782' if embedded else 'http://127.0.0.1:4866')+served[meta['url']]
        assert item['source']==path and item['size']==[1280,720],item
    rects=await both(lambda i:pages[i].locator(sel).evaluate('v=>{let r=v.getBoundingClientRect();return [r.x,r.y,r.width,r.height]}'))
    imgs=await both(lambda i:frame(pages[i]))
    views=[slice_image(Image.open(io.BytesIO(j)),box) for j,box in zip(imgs,rects)]
    file=report/'site-tracks'/(r['code']+'-'+str(k)+'.png')
    with Image.open(file) as im:
        original=slice_image(im,[0,0,im.width,im.height])
    deviations=[delta(a,original) for a in views]
    result=dict(percent=k,index=n,seconds=n/rate,actual=measured,rects=rects,sourceMAE=deviations,delta=delta(*views),
                **env['save'](key+'-film-'+str(k),imgs))
    # Distinguish the decoded frame from the poster or a stalled earlier frame.
    assert max(deviations)<18 and result['delta']<18,('film alignment',result)
    return result,views

async def visit(pages,c,layout):
    lang=layout.split('-')[0]
    code=c['code'];r=rows[code];meta=tracks[code]
    key=code+'-'+layout
    labels=await both(lambda i:pages[i].evaluate(select,{**c[lang],'search':c[lang]['name']}))
    assert labels[0]==labels[1]==c[lang]['name'].strip()
    paired=dict(code=code,id=r['id'],title=labels[0],layout=layout,source=meta['url'],videoSHA256=meta['sha256'],
                duration=meta['duration'],frames=meta['frames'],grid=[],detail=[],scroll=[])
    tiles=load(report/'frames'/(code+'.json'))['frames']
    for j,sample in enumerate(tiles):
        states=await both(lambda i:seek(pages[i],r,sample['seconds'],i))
        assert all(v['size']==[640,360] for v in states)
        # Round rendered edges before resampling. Rounding a second crop
        # directly in page coordinates can shift one side by a whole pixel.
        boxes=await both(lambda i:pages[i].locator('[data-compare] .templateArt').evaluate("""e=>{
          const r=e.getBoundingClientRect()
          if(!e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)) ||
             document.documentElement.scrollWidth>innerWidth+1)throw Error('obscured card')
          const [x,y,right,bottom]=[r.left,r.top,r.right,r.bottom].map(Math.round)
          // The video is 16:9. The template box may round one pixel taller
          // when translated vertically. Do not stretch that extra row.
          const height=Math.round((right-x)*9/16)
          if(Math.abs(height-(bottom-y))>1)throw Error('unexpected media aspect ratio')
          return [x,y,right,y+height]
        }"""))
        imgs=await both(lambda i:pages[i].screenshot(type='jpeg',quality=98,caret='hide'))
        crops=[]
        for raw,box in zip(imgs,boxes):
            with Image.open(io.BytesIO(raw)) as im:
                assert 0<=box[0]<box[2]<=im.width and 0<=box[1]<box[3]<=im.height
                crops.append(im.crop(box).convert('RGB').resize((160,90)))
        change=delta(*crops)
        assert change<=6,('card',change,boxes)
        paired['grid'].append(dict(percent=[20,65][j],actual=states,boxes=boxes,delta=change,**env['save'](key+'-card-'+str(j+1),imgs)))
    await both(lambda i:pages[i].locator('[data-compare]').click())
    await both(lambda i:expect_play(pages[i],i,meta['duration']))
    await both(lambda i:pages[i].evaluate("""()=>{const d=document.querySelector('dialog[open]');
      for(const a of d.getAnimations())a.finish();d.querySelector('.previewContent').scrollTop=0}"""))
    a,b=await both(lambda i:pages[i].evaluate(env['measure']))
    paired['measurements']=[a,b]
    assert a['title']==b['title']==labels[0] and b['key']==b['local']==r['id']
    assert a['originalText']==b['originalText'] and b['controls'], (a['title'],b['title'],b['controls'])
    for q in [a,b]:
        assert not q['broken'] and q['video']==1280 and not q['failed'] and q['reachable'] and q['overflow']<=1, q
    assert ('silent' in b['media'].lower() if lang=='en' else '无声' in b['media'])
    assert not await pages[1].locator('.cb-watch [role=status]').count()
    if layout.endswith('-390'):
        gap=await pages[1].evaluate("""()=>document.querySelector('dialog[open] .cb-watch video').getBoundingClientRect().top-
            document.querySelector('dialog[open] .closePreview').getBoundingClientRect().bottom""")
        assert gap>=0,('close button overlaps video',gap)
        paired['closeClearance']=gap
    shots=[]
    for k in (20,65):
        record,pair=await details(pages,key,r,meta,k)
        paired['detail'].append(record)
        shots.append(pair)
    paired['motion']=[delta(shots[0][i],shots[1][i]) for i in range(2)]
    assert min(paired['motion'])>1,paired['motion']
    total=max(math.ceil(x['max']/max(60,x['panel'][3]*.86)) for x in [a,b])
    for j in range(1,total+1):
        await both(lambda i:pages[i].evaluate("""async y=>{
            let c=document.querySelector('dialog[open] .previewContent');c.scrollTo({top:y,behavior:'instant'})
            await new Promise(requestAnimationFrame);if(Math.abs(c.scrollTop-y)>1)throw Error('scroll')}""",
            round([a,b][i]['max']*j/total)))
        paired['scroll'].append(env['save'](key+'-scroll-'+str(j),await both(lambda i:frame(pages[i]))))
    await both(lambda i:pages[i].locator('dialog[open] .closePreview').click())
    await both(lambda i:pages[i].wait_for_function("()=>!document.querySelector('dialog.studioTemplatePreview[open]')"))
    paired['checks']=['card','title','dialog','autoplay','pause','seek-end','seek-home','play','source','dimensions','duration','timestamps','movement','scroll','close']
    return paired

async def run(browser,layout):
    lang,width=layout.split('-')
    pages=await both(lambda i:start(browser,lang,int(width),i))
    for p in pages:p.set_default_timeout(16000)
    failures=0
    try:
        for c in catalog:
            code=c['code']
            if code not in codes:continue
            key=code+'-'+layout
            try:
                d=await visit(pages,c,layout)
                d['browser']=browser.version
                save(output/(key+'.json'),d)
                print(key,'PASS',len(d['scroll']),[a['sourceMAE'] for a in d['detail']],flush=True)
            except Exception as err:
                failures+=1
                print('FAIL',key,str(err)[:440],traceback.format_exc()[-480:],flush=True)
                for i,p in enumerate(pages):
                    await p.screenshot(path=output/(key+'-error'+str(i)+'.jpg'))
                    await p.evaluate("document.querySelector('dialog[open] .closePreview')?.click()")
    finally:
        for p in pages:await p.context.close()
    return failures
async def main():
    async with async_playwright() as pw:
        browser=await pw.chromium.launch(channel='chrome',headless=True,args=['--disable-background-timer-throttling','--disable-renderer-backgrounding'])
        try:
            for i in range(0,len(layouts),2):
                errors=await asyncio.gather(*(run(browser,l) for l in layouts[i:i+2]))
                if any(errors):raise SystemExit(1)
        finally:await browser.close()

if __name__=='__main__':asyncio.run(main())
