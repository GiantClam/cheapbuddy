"""Run with isolated-host.py --samples, accepting its ephemeral login on stdin."""
import json, sys, os, asyncio, runpy, pwd, io, hashlib, re
from pathlib import Path
sys.path.insert(0,str(Path(pwd.getpwuid(os.getuid()).pw_dir)/'Library/Python'/f'{sys.version_info.major}.{sys.version_info.minor}'/'lib/python/site-packages'))
from playwright.async_api import async_playwright
from PIL import Image, ImageChops
picker=runpy.run_path(str(Path(__file__).resolve().with_name('template-picker.py')))
root=picker['root']
out=root/('locale-recheck' if (root/'locale-recheck'/'smoke').exists() else 'sample-view')
out.mkdir(exist_ok=True)
auth=globals().get('grants') or json.load(sys.stdin)
port=globals().get('launch_port',4870)
smoke=(out/'smoke').is_file()
rows=json.loads((root/'template-stage.json').read_text())
async def exercise(browser,lang,width):
    case=lang+'-'+str(width)
    path=out/(case+'.json')
    prior=json.loads(path.read_text()) if path.exists() and not globals().get('fresh') else {}
    async def create(side):
        p=await picker['start'](browser,auth,side,width,lang,port)
        assert (await p.locator('html').get_attribute('lang')).split('-')[0]==lang
        await p.evaluate("""async()=>{const r=await fetch('/api/faristudio/chatTools',{headers:{'x-toonflow-workspace':'1','x-cb-language':document.documentElement.lang.split('-')[0]}})
          window.labels=Object.fromEntries((await r.json()).data.items.filter(v=>v.kind==='template').map(x=>[x.id,x.label]))}""")
        return p
    pair=await asyncio.gather(create(0),create(1))
    a,b=pair
    issues=0
    for n,row in enumerate(rows,1):
        if smoke and n not in [1,100,109,543,578]:continue
        code,key=row['code'],row['id']
        ident=code+'-'+case
        updated=code in globals().get('changed',[])
        if not updated and not smoke and prior.get(ident,{}).get('ok'):continue
        try:
            selected=await asyncio.gather(*(picker['select'](page,ident,key,side,out) for side,page in enumerate(pair)))
            states=[x[0] for x in selected]
            assert states[0]['name']==states[1]['name'] and not states[1]['covered'] and not states[1]['overflow'],states
            btn=b.locator('.chatToolsPanel:visible button[data-template="'+key+'"]')
            await btn.click(timeout=2500)
            popup=b.locator('.cb-clip[open]')
            await popup.wait_for(timeout=1500)
            assert (await popup.locator('.cb-clip-head strong').inner_text()).strip()==states[1]['name']
            video=popup.locator('video')
            info={}
            if row['engine']=='code':
                result=await b.wait_for_function("""()=>{const v=document.querySelector('.cb-clip[open] video')
                  if(!v||v.readyState<1||!v.textTracks[0]?.cues?.length)return false
                  return {seconds:v.duration,width:v.videoWidth,height:v.videoHeight,subs:v.textTracks[0].cues.length}
                }""",timeout=3600)
                info=await result.json_value()
                if code in ('T001','T552'):
                    buttons=popup.locator('.cb-bar button')
                    assert await buttons.count()==4
                    await buttons.nth(1).click()
                    assert await video.evaluate('v=>v.muted')
                    await buttons.first.click()
                    await b.wait_for_function("()=>document.querySelector('.cb-clip[open] video').currentTime>.12",timeout=5000)
                    await buttons.first.click()
                    assert await video.evaluate('v=>v.paused')
                    await buttons.nth(2).click()
                    assert not await popup.locator('.cb-cues').count()
                    await buttons.nth(2).click()
                    await popup.locator('input[type=range]').focus()
                    await popup.locator('input[type=range]').press('End')
                    await b.wait_for_function("()=>{const v=document.querySelector('.cb-clip[open] video');return v.currentTime>v.duration-.06}")
                    await buttons.last.click()
                    await b.wait_for_function("()=>document.fullscreenElement||document.querySelector('.cb-watch.expanded')",timeout=2500)
                    assert await video.evaluate("v=>!v.controls&&v.getBoundingClientRect().width>=innerWidth*.85")
                    await buttons.last.click()
                    await b.wait_for_function("()=>!document.fullscreenElement&&!document.querySelector('.cb-watch.expanded')",timeout=2500)
                    info['controls']=True
                await video.evaluate("v=>{v.muted=true;v.currentTime=1.5}")
                await b.wait_for_function("()=>{const v=document.querySelector('.cb-clip[open] video');return v&&!v.seeking&&v.readyState>=2&&v.currentTime>=1.49}",timeout=3600)
                await b.wait_for_function("""()=>{const v=document.querySelector('.cb-clip[open] video')
                  const c=document.querySelector('.cb-clip[open] .cb-cues')
                  return c&&c.textContent.trim()&&v.textTracks[0].mode==='hidden'&&c.textContent===v.textTracks[0].activeCues[0]?.text
                    &&v.getBoundingClientRect().bottom<=c.getBoundingClientRect().top+1
                    &&c.getBoundingClientRect().bottom<=document.querySelector('.cb-clip[open] .cb-time').getBoundingClientRect().top+1}""",timeout=2400)
                info['captionsBelow']=True
                meta=json.loads((root/'films'/code/'film.json').read_text())
                assert abs(info['seconds']-meta['duration'])<.1 and info['width']==meta['width']
                info['sha256']=meta['sha256']
                url=await popup.locator('a').get_attribute('href')
                assert url.startswith('/assets/cb-clip-'+code+'-'+meta['sha256'][:16]+'-')
                sample=await b.context.request.get('http://127.0.0.1:'+str(port+2)+url)
                assert sample.status==200 and hashlib.sha256(await sample.body()).hexdigest()==meta['sha256']
                partial=await b.context.request.get('http://127.0.0.1:'+str(port+2)+url,headers={'range':'bytes=0-15'})
                assert partial.status==206 and len(await partial.body())==16
                bad=await b.context.request.get('http://127.0.0.1:'+str(port+2)+url,headers={'range':'bytes=999999999-'})
                assert bad.status==416
                info['checkedDownload']=True
            else:
                assert not await popup.locator('a').count()
                info['stage']=await popup.locator('.cb-guide').get_attribute('data-template-step')
                assert info['stage'] in ('visual','product-image','disabled')
                info['requirement']=await popup.locator('.cb-requirement').inner_text()
                assert ('报价' if lang=='zh' else 'quote') in info['requirement']
                if code in ('T530','T538','T539','T575','T576','T577','T578'):
                    await b.wait_for_function("()=>document.querySelector('.cb-clip[open] video')?.videoWidth>0",timeout=3600)
                    await video.evaluate("v=>{v.muted=true;v.currentTime=1.5}")
                    await b.wait_for_function("()=>{const v=document.querySelector('.cb-clip[open] video');return !v.seeking&&v.readyState>=2}",timeout=5000)
                    info['reference']=await video.get_attribute('src')
                    assert info['reference'].startswith('/assets/fari-')
                else:assert not await video.count()
            assert await popup.evaluate("d=>d.scrollWidth<=d.clientWidth+1&&d.getBoundingClientRect().bottom<=innerHeight+1&&d.getBoundingClientRect().left>=0")
            target=await b.screenshot(type='jpeg',quality=85,animations='disabled',caret='hide')
            (out/(ident+'-detail.jpg')).write_bytes(target)
            inputs=[Image.open(io.BytesIO(i)).convert('RGB') for i in [selected[0][1],target]]
            ImageChops.difference(*inputs).convert('L').save(out/(ident+'-diff.jpg'),quality=82)
            await popup.locator('.cb-clip-head button').click(timeout=1700)
            assert not await popup.count()
            prior[ident]=dict(key=key,name=states[1]['name'],engine=row['engine'],ok=True,**info)
        except Exception as e:
            issues+=1
            prior[ident]=dict(ok=False,reason=repr(e)[:220])
            print(ident,'issue',prior[ident],flush=True)
            await b.screenshot(path=out/(ident+'-problem.png'))
            await b.evaluate("document.querySelector('.cb-clip[open]')?.close()")
            if issues>=3:break
        if n%20==0:
            path.write_text(json.dumps(prior,ensure_ascii=False))
            print(case,n,flush=True)
    path.write_text(json.dumps(prior,ensure_ascii=False))
    for p in pair:await p.context.close()
    print('done',case,len(prior),issues,flush=True)
    return issues
async def main():
    async with async_playwright() as pw:
        browser=await pw.chromium.launch(channel='chrome',headless=True)
        try:
            failures=await asyncio.gather(*(exercise(browser,lang,w) for lang in globals().get('languages',['zh','en']) for w in [1366,390]))
            assert not any(failures),failures
        finally:await browser.close()
asyncio.run(main())
