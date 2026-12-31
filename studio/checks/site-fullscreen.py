"""Local Fari and CheapBuddy Vue players in native fullscreen and browser refusal."""
import asyncio
import html
import io
import runpy
import sys
from pathlib import Path
from PIL import Image

if not __debug__:raise RuntimeError('Assertions are required')
sys.dont_write_bytecode=True
sys.path.insert(0,str(Path(__file__).resolve().parent))
only_report='--report' in sys.argv
if only_report:sys.argv.remove('--report')
channels={'native':'chromium','expanded':'chrome'}
requested=sys.argv.pop(1) if len(sys.argv)>1 and sys.argv[1] in channels else None
site=runpy.run_path(str(Path(__file__).with_name('site-player.py')))
out=site['report']/'site-fullscreen'
out.mkdir(exist_ok=True)
load,save,sha=site['load'],site['save'],site['sha']
profiles={'zh-1366':'中文桌面','zh-390':'中文手机','en-1366':'英文桌面','en-390':'英文手机'}
toggle='dialog[open] .cb-watch .cb-bar button:last-child'
sel=site['sel']
measure="""()=>{
 const v=document.querySelector('dialog[open] video'), w=v.closest('.cb-watch'), d=v.closest('dialog')
 const fs=document.fullscreenElement, rect=n=>{const r=n.getBoundingClientRect();return [r.x,r.y,r.width,r.height]}
 const [x,y,width,height]=rect(v), style=getComputedStyle(v)
 const fit=Math.min(width/v.videoWidth,height/v.videoHeight)
 const cw=v.videoWidth*fit,ch=v.videoHeight*fit,left=x+(width-cw)/2,top=y+(height-ch)/2
 const points=[.04,.5,.96], inside=(n,x,y)=>n.contains(document.elementFromPoint(x,y))
 const hit=n=>{const [a,b,c,e]=rect(n);return a>=0&&b>=0&&a+c<=innerWidth+1&&b+e<=innerHeight+1&&inside(n,a+c/2,b+e/2)}
 const panel=w||v
 const close=d.querySelector('.closePreview')
 const [cx,cy,cw2,ch2]=rect(close)
 const overlap=hit(close)&&cx<left+cw&&cx+cw2>left ? Math.max(0,Math.min(top+ch,cy+ch2)-Math.max(top,cy)):0
 const occlusions=[]
 for(const a of points)for(const b of points){
   const px=left+a*cw,py=top+b*ch
   if(!inside(v,px,py))occlusions.push(document.elementFromPoint(px,py)?.closest('.closePreview')?'closePreview':'other')
 }
 return {window:[innerWidth,innerHeight],focused:document.hasFocus(),video:rect(v),panel:rect(panel),dialog:rect(d),
   content:[left,top,cw,ch],fit:style.objectFit,position:style.objectPosition,expanded:!!w?.classList.contains('expanded'),
   fullscreen:fs?.tagName||null,correctElement:fs===panel,allowed:document.fullscreenEnabled,
   coverage:[3,innerWidth-3].every(a=>[3,innerHeight-3].every(b=>inside(panel,a,b))),
   sampled:occlusions.length===0,occlusions,closeOverlapHeight:overlap,close:rect(close),
   visible:style.visibility==='visible'&&style.display!=='none'&&+style.opacity>.99&&hit(v),
   controls:w?w.querySelectorAll('.cb-bar button').length===2&&[...w.querySelectorAll('button,input')].every(hit):v.controls,
   time:v.currentTime,paused:v.paused,ready:v.readyState,error:v.error?.code||0,source:v.currentSrc,
   overflow:Math.max(document.documentElement.scrollWidth-innerWidth,panel.scrollWidth-panel.clientWidth)}
}"""
settle="""async()=>{
 for(const a of document.querySelector('dialog[open]').getAnimations())a.finish()
 await document.fonts.ready
 await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))
}"""

def verify(m,w,h,expected,full,native,side):
    assert m['focused'] and m['window']==[w,h] and m['visible'] and m['controls'],m
    assert m['sampled'],m
    if side or (full and native):assert m['closeOverlapHeight']==0,m
    assert m['ready']>=2 and not m['error'] and m['paused'] and m['source']==expected,m
    assert m['fit']=='contain' and m['position']=='50% 50%' and m['overflow']<=1,m
    a,b,c,d=m['content']
    assert a>=-1 and b>=-1 and a+c<=w+1 and b+d<=h+1 and abs(c/d-16/9)<.0001,m
    if full and (native or side):
        assert m['coverage'] and m['panel']==[0,0,w,h] and abs(c-w)<1,m
        if native:
            assert m['correctElement'] and not m['expanded'] and m['fullscreen']==('DIV' if side else 'VIDEO'),m
        else:
            assert m['expanded'] and m['fullscreen'] is None and m['panel']==m['dialog'],m
    else:
        assert not m['expanded'] and m['fullscreen'] is None,m

async def enter(page,side,native):
    if side:
        await page.locator(toggle).click()
        await page.wait_for_function("document.fullscreenElement || document.querySelector('dialog[open] .cb-watch.expanded')")
        return 'button'
    # Use a trusted pointerdown on the original video, without intercepting
    # any native controls or replacing the browser's fullscreen implementation.
    await page.locator(sel).evaluate("""v=>{
        delete v.dataset.request
        v.addEventListener('pointerdown',e=>{
            if(!e.isTrusted||!navigator.userActivation.isActive||!document.hasFocus())throw Error('No user gesture')
            v.requestFullscreen().then(()=>v.dataset.request='granted',err=>v.dataset.request=err.name+' '+err.message)
        },{once:true})
    }""")
    box=await page.locator(sel).bounding_box()
    await page.mouse.click(box['x']+box['width']*.34,box['y']+box['height']*.36)
    await page.wait_for_function("document.querySelector('dialog[open] video').dataset.request")
    result=await page.locator(sel).get_attribute('data-request')
    assert result==('granted' if native else 'TypeError not granted'),result
    return result

async def check(page,side,mode,entry,layout):
    await page.bring_to_front()
    code=entry['code']
    lang,width=layout.split('-')
    w=int(width)
    h=900 if w==1366 else 844
    meta=site['tracks'][code]
    native=mode=='native'
    expected='http://127.0.0.1:4866'+site['served'][meta['url']] if side else meta['url']
    title=await page.evaluate(site['select'],{**entry[lang],'search':entry[lang]['name']})
    assert title==entry[lang]['name'].strip()
    await page.locator('[data-compare]').click()
    await site['expect_play'](page,side,meta['duration'])
    await page.evaluate(settle)
    index=meta['frames']*65//100
    rate=meta['frames']/meta['duration']
    point=dict(t=(index+.5)/rate,pts=index/rate,selector=sel)
    actual=await page.evaluate(site['pin'],point)
    assert actual['source']==expected and actual['size']==[1280,720]
    before=await page.evaluate(measure)
    verify(before,w,h,expected,False,native,side)
    request=await enter(page,side,native)
    await page.evaluate(settle)
    if not side:
        # A normal click can also start native playback. Hold the same frame
        # again after the actual fullscreen request has settled.
        await page.wait_for_function("t=>document.querySelector('dialog[open] video').currentTime>t+.05",arg=point['t'])
        actual=await page.evaluate(site['pin'],point)
    active=await page.evaluate(measure)
    verify(active,w,h,expected,True,native,side)
    if not native and not side:assert active['panel']==before['panel']
    shots=[await site['frame'](page)]
    if side:await page.locator(toggle).click()
    elif native:await page.evaluate('document.exitFullscreen()')
    await page.wait_for_function("!document.fullscreenElement&&!document.querySelector('.cb-watch.expanded')")
    await page.evaluate(settle)
    after=await page.evaluate(measure)
    verify(after,w,h,expected,False,native,side)
    assert before['panel']==after['panel'] and before['video']==after['video']
    assert max(abs(m['time']-point['t']) for m in (before,active,after))<.001
    detail=await page.evaluate(site['env']['measure'])
    assert detail['title']==title and detail['reachable'] and not detail['failed'] and detail['overflow']<=1
    shots.append(await site['frame'](page))
    if side:await page.locator('dialog[open] .cb-bar button').first.click()
    else:await page.locator(sel).evaluate('v=>v.play()')
    await page.wait_for_function("t=>{const v=document.querySelector('dialog[open] video');return !v.paused&&!v.error&&v.currentTime>t+.1}",arg=point['t'])
    resumed=await page.locator(sel).evaluate('v=>v.currentTime')
    await page.locator('dialog[open] .closePreview').click()
    await page.locator('dialog.studioTemplatePreview[open]').wait_for(state='detached')
    return dict(title=title,locked=actual,request=request,before=before,active=active,after=after,resumed=resumed),shots

async def run(browser,mode,layout):
    folder=out/mode
    folder.mkdir(exist_ok=True)
    site['env']['save'].__globals__['out']=folder
    lang,width=layout.split('-')
    pages=[]
    errors=[]
    try:
        for side in (0,1):
            page=await site['start'](browser,lang,int(width),side)
            page.on('pageerror',lambda exc:errors.append(str(exc)[:200]))
            pages.append(page)
        for c in site['catalog']:
            code=c['code']
            if code not in site['codes']:continue
            key=code+'-'+layout
            # Only one foreground document requests fullscreen at a time.
            info,shots=zip(*[await check(page,side,mode,c,layout) for side,page in enumerate(pages)])
            assert not errors and info[0]['title']==info[1]['title'] and info[0]['locked']['pts']==info[1]['locked']['pts'],errors
            with Image.open(site['report']/'site-tracks'/(code+'-65.png')) as im:
                source=site['slice_image'](im,[0,0,im.width,im.height])
            details={}
            for k,state in enumerate(('active','after')):
                images=[v[k] for v in shots]
                crops=[site['slice_image'](Image.open(io.BytesIO(raw)),side[state]['video']) for raw,side in zip(images,info)]
                change=site['delta'](*crops)
                deltas=[site['delta'](x,source) for x in crops]
                assert max(change,*deltas)<18,(key,state,change,deltas)
                result=site['env']['save'](key+'-'+state,images)
                result['sha256']=[sha((site['project']/'test-results'/f).read_bytes()) for f in result['images']]
                details[state]=dict(delta=change,sourceMAE=deltas,**result)
            save(folder/(key+'.json'),dict(code=code,id=c['id'],layout=layout,mode=mode,browser=browser.version,
                fari=info[0],cheapbuddy=info[1],pairs=details,errors=errors))
            print('PASS',mode,key,[x['delta'] for x in details.values()],flush=True)
    finally:
        for p in pages:await p.context.close()

def index():
    modes={'native':'原生全屏','expanded':'浏览器拒绝全屏'}
    chunks=['''<!doctype html><html lang="zh"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <title>播放器全屏与退出对照</title>
    <style>
    body{max-width:1560px;color:#e9f4fb;background:#07111e;margin:auto;padding:3vw;font:16px/1.6 system-ui}
    p{max-width:85ch;color:#c3ccda}h1{font-size:clamp(24px,4vw,40px);line-height:1.3}
    a{color:#5ce2ac;text-decoration:none}h2{font-size:21px;margin:28px 0 8px}h3{font-size:17px;margin-bottom:4px}
    h2 a,article p{font-size:14px;font-weight:400}article p{margin:4px 0 10px}
    select{background:#102637;border:1px solid #456577;border-radius:8px;color:white;padding:8px 12px;font:inherit}
    nav{display:flex;flex-wrap:wrap;gap:12px;padding:10px 0;background:#07111e}
    section{border-top:1px solid #304659;margin-top:10px;padding-bottom:12px}
    .row{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}
    .row a{display:block;border:1px solid #304659;background:#102339;padding:10px;border-radius:12px}
    img{display:block;width:100%;height:auto;max-height:70vh;object-fit:contain;margin-top:6px;border-radius:6px}
    @media(max-width:820px){.row{grid-template-columns:1fr}body{padding:16px}h2{font-size:18px}}
    </style>
    <h1>播放器全屏与退出对照</h1>
    <p>6 个演示 · 中英文桌面与手机 · 两种浏览器行为 · 96 行对照</p>
    <p>在本机无头浏览器中，Chromium 148 允许原生全屏，Chrome 159 拒绝原生全屏。拒绝时原版保留普通详情，
    CheapBuddy 切换到铺满对话框的播放器。测试使用手机尺寸窗口，所有视频均由本机提供。</p>
    <p>逐组对齐至正片约 65% 的同一帧，检查进入前、请求后和退出后的画面边界及可操作性。
    点图查看原始截图，差异图越亮表示颜色差别越大。<a href="checks.json">核验记录</a></p>
    <nav>''']
    for name,caption,options in [('mode','模式',modes),('profile','页面',profiles),('code','演示',{k:k for k in site['all_codes']})]:
        chunks.append(f'<label>{caption} <select id="{name}"><option value="">全部</option>')
        for k,v in options.items():chunks.append(f'<option value="{k}">{v}</option>')
        chunks.append('</select></label>')
    chunks.append('</nav>')
    result={'modes':{},'gallery':[],'records':[]}
    images=set()
    for mode,mode_name in modes.items():
        native=mode=='native'
        delta=[]
        source=[]
        overlaps=[]
        for code in site['all_codes']:
            for profile,profile_name in profiles.items():
                record=mode+'/'+code+'-'+profile+'.json'
                result['records'].append(record)
                row=load(out/record)
                assert row['mode']==mode and row['layout']==profile and row['code']==code and not row['errors']
                a,b=row['fari'],row['cheapbuddy']
                assert a['title']==b['title'] and a['locked']['pts']==b['locked']['pts']
                assert a['request']==('granted' if native else 'TypeError not granted')
                for side,info in enumerate([a,b]):
                    assert info['before']['video']==info['after']['video']
                    assert info['before']['panel']==info['after']['panel']
                    assert info['resumed']>info['locked']['seconds']+.09
                    for state in ('before','active','after'):
                        m=info[state]
                        verify(m,*m['window'],info['locked']['source'],state=='active',native,side)
                overlaps.append(a['after']['closeOverlapHeight'])
                chunks.append(f'<section data-profile="{profile}" data-mode="{mode}" data-code="{code}">'
                    f'<h2>{code} · {html.escape(a["title"])} · {profile_name} · {mode_name}　<a href="{record}">画面与控制检查</a></h2>')
                captions=(['原版与 CheapBuddy 均进入原生全屏','两侧退出并恢复详情'] if native else
                          ['原版保留详情，CheapBuddy 在对话框内展开','原版仍为普通详情，CheapBuddy 退出展开'])
                for state,caption in zip(('active','after'),captions):
                    pair=row['pairs'][state]
                    assert max(pair['delta'],*pair['sourceMAE'])<18
                    delta.append(pair['delta'])
                    source.extend(pair['sourceMAE'])
                    chunks.append(f'<article><h3>{caption}</h3><p>正片 {a["locked"]["pts"]:.3f} 秒 · 视频中央区域平均绝对差 {pair["delta"]:.2f} / 255</p><div class="row">')
                    for img,digest,name in zip(pair['images'],pair['sha256'],('Fari','CheapBuddy','差异图')):
                        f=site['project']/'test-results'/img
                        link=str(f.relative_to(out))
                        assert sha(f.read_bytes())==digest and link not in images
                        images.add(link)
                        chunks.append(f'<a href="{link}">{name}<img alt="{name} · {code} · {caption}" src="{link}"></a>')
                    chunks.append('</div></article>')
                chunks.append('</section>')
        result['modes'][mode]=dict(version=row['browser'],cases=len(overlaps),comparisons=len(delta),
              maxDelta=max(delta),maxSourceMAE=max(source),fariCloseOverlapHeight=max(overlaps),cheapbuddyCloseOverlapHeight=0)
    assert len(images)==288 and len(result['records'])==48
    result.update(comparisons=96,images=len(images))
    chunks.append("""<script>
    const pick=id=>document.getElementById(id).value
    for(const sel of document.querySelectorAll('select'))sel.onchange=()=>{
      for(const block of document.querySelectorAll('section'))
        block.hidden=['mode','profile','code'].some(k=>pick(k)&&block.dataset[k]!==pick(k))
    }</script></html>""")
    (out/'index.html').write_text(''.join(chunks),encoding='utf8')
    return result

async def gallery(pw):
    result=index()
    browser=await pw.chromium.launch(channel='chrome',headless=True,args=['--disable-background-networking'])
    try:
        for w,h in [(1366,900),(390,844)]:
            page=await browser.new_page(viewport={'width':w,'height':h})
            try:
                await page.goto((out/'index.html').as_uri())
                assert await page.locator('article:visible').count()==96 and await page.locator('img').count()==288
                await page.evaluate('Promise.all(Array.from(document.images,img=>img.decode()))')
                assert await page.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
                for mode in channels:
                    await page.select_option('#mode',mode)
                    assert await page.locator('section:visible').count()==24
                for layout in profiles:
                    await page.select_option('#profile',layout)
                    assert await page.locator('section:visible').count()==6
                for code in site['all_codes']:
                    await page.select_option('#code',code)
                    assert await page.locator('section:visible').count()==1
                result['gallery'].append(dict(width=w,height=h,decoded=288,overflow=False,filters=True))
            finally:await page.close()
    finally:await browser.close()
    save(out/'checks.json',result)
    print('PASS',result['modes'],result['gallery'])

async def main():
    async with site['async_playwright']() as pw:
        if not only_report:
            for mode in ([requested] if requested else channels):
                browser=await pw.chromium.launch(channel=channels[mode],headless=True,args=['--disable-background-networking'])
                try:
                    for layout in site['layouts']:await run(browser,mode,layout)
                finally:await browser.close()
        if not requested and set(site['layouts'])==set(profiles) and set(site['codes'])==set(site['all_codes']):
            await gallery(pw)

if __name__=='__main__':asyncio.run(main())
