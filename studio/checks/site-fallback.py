"""Verify local full-film failure, short preview failure and a fresh reopen in Chrome."""
import asyncio
import html
import io
import runpy
import sys
import traceback
from pathlib import Path
from urllib.parse import urlsplit

from PIL import Image,ImageStat

sys.dont_write_bytecode=True
sys.path.insert(0,str(Path(__file__).resolve().parent))
if not __debug__:raise RuntimeError('Assertions are required')
report_only=sys.argv[1:]==['--report']
if report_only:del sys.argv[1:]
# Same positional arguments as site-player.py. Keep its main routine disabled.
site=runpy.run_path(str(Path(__file__).with_name('site-player.py')))
report=site['report']
out=report/'site-fallback'
out.mkdir(exist_ok=True)
origin='http://127.0.0.1:4866'
video='dialog[open] .cb-watch video'
labels={
  'zh':('正片暂不可用 · 原版无声短预览','播放失败，点击播放重试。','原版完整示例 · 无声'),
  'en':('Full preview unavailable · Original silent preview','Playback failed. Press play to retry.','Original full preview · Silent')
}
states=('short','unavailable','restored')
required_calls=[['short','full','503'],['short','grid','local'],['unavailable','full','503'],
                ['unavailable','grid','503'],['restored','full','local']]

async def frame(page,key):
    data=await site['frame'](page)
    with Image.open(io.BytesIO(data)) as im:
        assert im.size==(page.viewport_size['width'],page.viewport_size['height'])
        assert max(ImageStat.Stat(im.resize((80,80))).stddev)>2
    (out/(key+'.jpg')).write_bytes(data)
    return {'image':key+'.jpg','sha256':site['sha'](data)}

async def check(page,entry,layout):
    lang=layout.split('-')[0]
    code=entry['code']
    row=site['rows'][code]
    full=site['tracks'][code]
    key=code+'-'+layout
    title=await page.evaluate(site['select'],{**entry[lang],'search':entry[lang]['name']})
    assert title==entry[lang]['name'].strip()
    paths={role:site['served'][row['urls'][kind]] for role,kind in [('full','v'),('grid','g')]}
    assert paths['full']!=paths['grid']
    await page.wait_for_function("()=>document.querySelector('[data-compare] video')?.readyState>=2")
    calls=[]
    external=[]
    errors=[]
    outcome={'code':code,'id':row['id'],'title':title,'layout':layout,'paths':paths,'states':{},
             'requests':calls,'external':external,'errors':errors}
    def error(exc):
        errors.append(str(exc)[:160])
    async def network(route):
        url=route.request.url
        parsed=urlsplit(url)
        if not url.startswith(origin+'/'):
            external.append([parsed.hostname,parsed.path])
            return await route.abort()
        role=next((k for k,v in paths.items() if v==parsed.path),None)
        if role:
            blocked=mode=='unavailable' or (mode=='short' and role=='full')
            calls.append([mode,role,'503' if blocked else 'local'])
            if blocked:
                return await route.fulfill(status=503,content_type='text/plain',body='Unavailable',
                                           headers={'cache-control':'no-store'})
        await route.fallback()
    page.on('pageerror',error)
    mode='closed'
    await page.route('**/*',network)
    try:
        for state in states:
            mode=state
            await page.locator('[data-compare]').click()
            current=page.locator('dialog[open] .cb-native-media')
            kind='full' if state=='restored' else 'fallback'
            await page.locator('dialog[open] [data-preview-kind="'+kind+'"]').wait_for()
            assert await current.get_attribute('data-current-template')==entry['id']
            heading=current.locator('.cb-media-label')
            await heading.wait_for()
            message=await heading.inner_text()
            assert message==labels[lang][2 if kind=='full' else 0],message
            panel=current.locator('.cb-watch [role=status]')
            expected=origin+paths['full' if kind=='full' else 'grid']
            details={'kind':kind,'label':message}
            if state=='unavailable':
                await panel.wait_for()
                failure=await panel.inner_text()
                assert failure==labels[lang][1],failure
                await page.wait_for_function("s=>!!document.querySelector(s)?.error",arg=video)
                assert await page.locator(video).evaluate("v=>v.currentSrc")==expected
                assert await current.locator('.cb-bar button').first.is_enabled()
                details.update(error=failure,source=expected)
            else:
                duration=full['duration'] if kind=='full' else 5
                await page.wait_for_function("""([s,path,d])=>{
                  const v=document.querySelector(s)
                  return v&&v.currentSrc===path&&v.muted&&!v.error&&v.readyState>=2&&!v.paused&&
                    v.currentTime>.08&&Math.abs(v.duration-d)<.01
                }""",arg=[video,expected,duration])
                position=await page.locator(video).evaluate('v=>v.currentTime')
                await page.wait_for_function("([s,t])=>document.querySelector(s)?.currentTime>t+.08",arg=[video,position])
                assert not await panel.count()
                assert await current.locator('.cb-bar button').count()==2
                slider=await current.locator('input[type=range]').get_attribute('max')
                assert abs(float(slider)-duration)<.01
                if kind=='full':
                    index=full['frames']*20//100
                    step=duration/full['frames']
                    stamp={'pts':index*step,'t':(index+.5)*step}
                else:
                    first=site['load'](report/'frames'/(code+'.json'))['frames'][0]
                    stamp={'pts':first['pts'],'t':first['seconds']}
                actual=await page.evaluate(site['pin'],{**stamp,'selector':video})
                assert actual['source']==expected and actual['size']==([1280,720] if kind=='full' else [640,360])
                details.update(autoplay=True,muted=True,duration=duration,**actual)
            await page.evaluate("""async()=>{
                const d=document.querySelector('dialog[open]')
                for(const a of d.getAnimations())a.finish()
                await document.fonts.ready
                await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))
            }""")
            measure=await page.evaluate(site['env']['measure'])
            assert measure['controls'] and measure['reachable'] and measure['overflow']<=1 and measure['title']==title
            assert await current.evaluate("""n=>[...n.querySelectorAll('.cb-media-label,[role=status]')].every(e=>{
                const r=e.getBoundingClientRect()
                return r.left>=0&&r.top>=0&&r.bottom<=innerHeight&&r.right<=innerWidth&&
                    e.scrollWidth<=e.clientWidth+1&&e.scrollHeight<=e.clientHeight+1&&
                    e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))
            })"""),('message not visible',state)
            if layout.endswith('-390'):
                gap=await current.evaluate("""n=>n.querySelector('video').getBoundingClientRect().top-
                    n.closest('dialog').querySelector('.closePreview').getBoundingClientRect().bottom""")
                assert gap>=0,(state,gap)
                details['closeClearance']=gap
            details.update(await frame(page,key+'-'+state))
            outcome['states'][state]=details
            mode='closed'
            await page.locator('dialog[open] .closePreview').click()
            await page.locator('dialog.studioTemplatePreview[open]').wait_for(state='detached')
            assert not await page.locator('.cb-native-media').count()
        for request in required_calls:
            assert request in calls,(request,calls)
        assert not errors and not external,(errors,external)
        return outcome
    finally:
        await page.unroute('**/*',network)
        page.remove_listener('pageerror',error)

async def run(browser,layout):
    lang,width=layout.split('-')
    page=await site['start'](browser,lang,int(width),1)
    page.set_default_timeout(12000)
    try:
        await page.wait_for_load_state('networkidle')
        for entry in site['catalog']:
            code=entry['code']
            if code not in site['codes']:continue
            try:
                result=await check(page,entry,layout)
                site['save'](out/(code+'-'+layout+'.json'),result)
                print(code,layout,'PASS',flush=True)
            except Exception as ex:
                print(code,layout,'FAIL',str(ex)[:320],traceback.format_exc()[-425:],flush=True)
                await page.screenshot(path=str(out/(code+'-'+layout+'-error.jpg')))
                raise
    finally:
        await page.context.close()

async def gallery(browser):
    profiles={'zh-1366':'中文桌面','zh-390':'中文手机','en-1366':'英文桌面','en-390':'英文手机'}
    names=['正片失效，短片自动播放','两路失效，提示重试','关闭后重开，正片恢复']
    records=[]
    markup=['''<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>详情播放异常与恢复 · CheapBuddy</title>
    <style>
    body{margin:auto;max-width:1500px;padding:3vw;background:#07111e;color:#e7f3f7;font:16px/1.65 system-ui}
    h1{font-size:clamp(24px,4vw,38px);line-height:1.35}h2{font-size:19px;margin:32px 0 12px}
    h2 a{font-size:14px}p{color:#bbcad8;max-width:85ch}a{color:#5ce2ac;text-decoration:none}
    nav{display:flex;gap:8px;flex-wrap:wrap}button{border:1px solid #456577;border-radius:10px;padding:10px 16px;background:#102637;color:white;font:inherit}
    button[aria-pressed=true]{background:#5ce2ac;color:#072128}button:hover{cursor:pointer}
    article{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px}
    article a{display:block;border:1px solid #304659;border-radius:14px;background:#102339;padding:10px}
    img{display:block;width:100%;height:auto;max-height:72vh;object-fit:contain;margin-top:8px;border-radius:8px}
    @media(max-width:840px){article{grid-template-columns:1fr}h2{font-size:17px}body{padding:16px}}
    </style>
    <h1>详情播放异常与恢复</h1>
    <p>6 个模板 · 中英文桌面和手机 · 24 次检查 · 72 张截图</p>
    <p>本机 Chrome 挂载 CheapBuddy 详情组件，分别模拟完整视频、完整视频与短片同时返回 503，再恢复文件并重开。核对真实播放时间、来源、提示和可点击性。故障为本机注入，未访问站外视频。失败时展示的静图为封面。</p>
    <p>点击图片查看原图。<a href="checks.json">核验结果 ↗</a></p><nav>
    <button data-filter="all" aria-pressed="true">全部</button>''']
    for profile,label in profiles.items():
        markup.append(f'<button data-filter="{profile}" aria-pressed="false">{label}</button>')
    markup.append('</nav>')
    for code in site['all_codes']:
        for profile,label in profiles.items():
            filename=code+'-'+profile+'.json'
            row=site['load'](out/filename)
            assert row['layout']==profile and row['code']==code and not row['external'] and not row['errors']
            assert all(item in row['requests'] for item in required_calls)
            assert row['states']['unavailable']['error']==labels[profile.split('-')[0]][1]
            assert row['states']['restored']['duration']==site['tracks'][code]['duration']
            assert row['states']['short']['duration']==5
            for state,role in [('short','grid'),('restored','full')]:
                item=row['states'][state]
                assert item['autoplay'] and item['muted'] and item['source']==origin+row['paths'][role]
                assert row['paths'][role]==site['served'][site['rows'][code]['urls']['v' if role=='full' else 'g']]
            records.append(filename)
            markup.append(f'<section data-profile="{profile}"><h2>{code} · {html.escape(row["title"])} · {label}　<a href="{filename}">请求与时点 ↗</a></h2><article>')
            for state,title in zip(states,names):
                item=row['states'][state]
                img=code+'-'+profile+'-'+state+'.jpg'
                assert item['image']==img and item['sha256']==site['sha']((out/img).read_bytes())
                markup.append(f'<a href="{img}">{title}<img alt="{code} · {label} · {title}" src="{img}"></a>')
            markup.append('</article></section>')
    markup.append("""<script>
    for(const b of document.querySelectorAll('button'))b.onclick=()=>{
      for(const btn of document.querySelectorAll('button'))btn.setAttribute('aria-pressed',btn===b?'true':'false')
      for(const block of document.querySelectorAll('section'))block.hidden=b.dataset.filter!=='all'&&block.dataset.profile!==b.dataset.filter
    }</script></html>""")
    (out/'index.html').write_text(''.join(markup),encoding='utf8')
    checks={'scope':'local component fault injection','browser':browser.version,'cases':len(records),
            'images':len(records)*3,'externalRequests':0,'records':records,'gallery':[],
            'states':{state:len(records) for state in states},'requiredCalls':required_calls}
    for w,h in [(1366,900),(390,844)]:
        viewer=await browser.new_page(viewport={'width':w,'height':h})
        try:
            await viewer.goto((out/'index.html').as_uri())
            assert await viewer.locator('img').count()==72
            await viewer.evaluate('Promise.all(Array.from(document.images,i=>i.decode()))')
            assert await viewer.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
            for layout in profiles:
                await viewer.locator(f'[data-filter="{layout}"]').click()
                assert await viewer.locator('section:visible').count()==6
            await viewer.locator('[data-filter=all]').click()
            assert await viewer.locator('section:visible').count()==24
            checks['gallery'].append({'width':w,'height':h,'decoded':72,'profiles':len(profiles),'overflow':False})
        finally:
            await viewer.close()
    site['save'](out/'checks.json',checks)
    print('PASS',len(records),'cases',checks['images'],'images',checks['gallery'],flush=True)

async def main():
    async with site['async_playwright']() as pw:
        browser=await pw.chromium.launch(channel='chrome',headless=True,
            args=['--disable-background-timer-throttling','--disable-renderer-backgrounding','--disable-background-networking'])
        try:
            layouts=site['layouts']
            if not report_only:
                for offset in range(0,len(layouts),2):
                    await asyncio.gather(*(run(browser,layout) for layout in layouts[offset:offset+2]))
            if len(layouts)==4 and len(site['codes'])==6:await gallery(browser)
        finally:
            await browser.close()

if __name__=='__main__':asyncio.run(main())
