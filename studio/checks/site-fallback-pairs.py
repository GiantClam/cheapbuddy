"""Replay the unmodified Fari preview in local Chrome. Pair with preserved CB fault screenshots."""
import asyncio
import html
import io
import runpy
import sys
from pathlib import Path
from PIL import Image,ImageChops

if not __debug__:raise RuntimeError('Assertions are required')
sys.dont_write_bytecode=True
sys.path.insert(0,str(Path(__file__).resolve().parent))
only_report=sys.argv[1:]==['--report']
if only_report:del sys.argv[1:]
site=runpy.run_path(str(Path(__file__).with_name('site-player.py')))
load,save,sha=site['load'],site['save'],site['sha']
root=site['report']/'site-fallback'
profiles={'zh-1366':'中文桌面','zh-390':'中文手机','en-1366':'英文桌面','en-390':'英文手机'}
errors={'zh':('暂时无法播放示例视频。','重试'),'en':('The example video could not play.','Retry')}
states=('short','unavailable','restored')

def image_data(name,data):
    (root/name).write_bytes(data)
    return {'image':name,'sha256':sha(data)}

def image_read(item):
    data=(root/item['image']).read_bytes()
    assert sha(data)==item['sha256']
    with Image.open(io.BytesIO(data)) as im:return im.convert('RGB')

def compare(key,source,target,state):
    a,b=image_read(source),image_read(target)
    assert a.size==b.size
    red,green,blue=ImageChops.difference(a,b).split()
    diff=ImageChops.lighter(ImageChops.lighter(red,green),blue)
    data=io.BytesIO()
    diff.save(data,format='JPEG',quality=84)
    return dict(state=state,fari=source['image'],cheapbuddy=target['image'],cheapbuddySHA256=target['sha256'],
                over32=sum(diff.histogram()[33:])/(a.width*a.height),
                **image_data(key+'-'+state+'-diff.jpg',data.getvalue()))

async def settle(page,title):
    await page.evaluate("""async()=>{
        const d=document.querySelector('dialog[open]')
        for(const a of d.getAnimations())a.finish()
        await document.fonts.ready
        await Promise.allSettled([...d.querySelectorAll('img')].map(i=>i.decode()))
        await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))
    }""")
    result=await page.evaluate(site['env']['measure'])
    assert result['title']==title and result['reachable'] and result['overflow']<=1,result
    return result

async def close(page):
    await page.locator('dialog[open] .closePreview').click()
    await page.locator('dialog.studioTemplatePreview[open]').wait_for(state='detached')

async def visit(page,entry,layout):
    code=entry['code']
    lang=layout.split('-')[0]
    key=code+'-'+layout
    row=site['rows'][code]
    main,backup=row['urls']['v'],row['catalog']['video']
    expected=[main,backup]
    assert len(set([main,backup,row['urls']['g']]))==3
    cb=load(root/(key+'.json'))
    title=await page.evaluate(site['select'],{**entry[lang],'search':entry[lang]['name']})
    assert title==cb['title']==entry[lang]['name'].strip()
    assert cb['code']==code and cb['id']==row['id']==entry['id'] and cb['layout']==layout
    assert not cb['external'] and not cb['errors']
    await page.wait_for_function("()=>document.querySelector('[data-compare] video')?.readyState>=2")
    requests=[]
    rejected=[]
    exceptions=[]
    def error(exc):exceptions.append(str(exc)[:200])
    stage='failure'
    async def network(route):
        url=route.request.url
        if url in expected:
            fail=stage=='failure'
            requests.append({'stage':stage,'url':url,'response':503 if fail else 'local'})
            if fail:
                return await route.fulfill(status=503,body='Unavailable',content_type='text/plain',
                    headers={'Cache-Control':'no-store','Access-Control-Allow-Origin':'*'})
        if not url.startswith('http://127.0.0.1:4866/') and url not in site['assets']:
            rejected.append(url)
            return await route.abort()
        # The context handler in paired-reference.py fulfills known assets from
        # disk and aborts everything else. No route ever continues to a server.
        await route.fallback()
    page.on('pageerror',error)
    await page.route('**/*',network)
    try:
        await page.locator('[data-compare]').click()
        status=page.locator('dialog[open] .mediaStatus[role=status]')
        await status.wait_for()
        measured=await settle(page,title)
        assert measured['failed'] and measured['video']==0
        msg,retry=errors[lang]
        assert msg in await status.inner_text()
        button=status.locator('button')
        assert (await button.inner_text()).strip()==retry
        await button.click(trial=True)
        assert await status.evaluate("""el=>{
            const r=el.getBoundingClientRect()
            return r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight&&
                el.scrollWidth<=el.clientWidth+1&&el.scrollHeight<=el.clientHeight+1
        }""")
        src=await page.locator(site['sel']).evaluate("""v=>({
            src:v.currentSrc,error:v.error?.code,hidden:getComputedStyle(v).display==='none',controls:v.controls
        })""")
        assert src['src']==backup and src['error'] and src['hidden'] and not src['controls'],src
        assert [x['url'] for x in requests]==expected,requests
        fail=dict(message=msg,retry=retry,player=src,**image_data(key+'-failure-fari.jpg',await site['frame'](page)))
        await close(page)
        stage='restored'
        await page.locator('[data-compare]').click()
        meta=site['tracks'][code]
        await site['expect_play'](page,0,meta['duration'])
        assert await status.count()==0
        measured=await settle(page,title)
        assert not measured['failed'] and measured['video']==1280
        target=cb['states']['restored']
        assert target['duration']==meta['duration'] and target['autoplay'] and target['muted']
        point={'pts':target['pts'],'t':target['seconds'],'selector':site['sel']}
        actual=await page.evaluate(site['pin'],point)
        assert actual['source']==main and actual['size']==target['size']==[1280,720]
        assert abs(actual['pts']-target['pts'])<.00011
        assert target['source']=='http://127.0.0.1:4866'+site['served'][main]
        box=await page.locator(site['sel']).evaluate("v=>{const r=v.getBoundingClientRect();return [r.x,r.y,r.width,r.height]}")
        restored=dict(**actual,**image_data(key+'-restored-fari.jpg',await site['frame'](page)))
        await close(page)
        # The prior same-layout check recorded the CB video bounds at exactly
        # this time. Use those bounds on the preserved CB recovery screenshot.
        reference=load(site['output']/(key+'.json'))['detail'][0]
        assert reference['actual'][1]['source']==target['source'] and reference['actual'][1]['pts']==target['pts']
        assert reference['percent']==20
        views=[site['slice_image'](image_read(item),rect) for item,rect in zip([restored,target],[box,reference['rects'][1]])]
        with Image.open(site['report']/'site-tracks'/(code+'-20.png')) as im:
            source=site['slice_image'](im,[0,0,im.width,im.height])
        differences=[site['delta'](item,source) for item in views]
        restored.update(sourceMAE=differences,delta=site['delta'](*views),rects=[box,reference['rects'][1]])
        assert max(differences)<18 and restored['delta']<18,restored
        assert not rejected and not exceptions,(rejected,exceptions)
        assert [r['url'] for r in requests if r['stage']=='failure']==expected
        assert {r['url'] for r in requests if r['stage']=='restored'}=={main}
        pairs=[compare(key,restored if state=='restored' else fail,cb['states'][state],state) for state in states]
        return dict(code=code,layout=layout,title=title,id=entry['id'],requests=requests,rejected=rejected,
                    pageErrors=exceptions,failure=fail,restored=restored,pairs=pairs,
                    sharedFailure=['short','unavailable'],localOnly=True)
    finally:
        await page.unroute('**/*',network)
        page.remove_listener('pageerror',error)

async def run(browser,layout):
    lang,width=layout.split('-')
    page=await site['start'](browser,lang,int(width),0)
    page.set_default_timeout(13000)
    try:
        await page.wait_for_load_state('networkidle')
        for entry in site['catalog']:
            if entry['code'] not in site['codes']:continue
            result=await visit(page,entry,layout)
            result['browser']=browser.version
            key=entry['code']+'-'+layout
            save(root/(key+'-pairs.json'),result)
            print('PASS',key,result['restored']['delta'],flush=True)
    finally:
        await page.context.close()

def build_index():
    chunks=['''<!doctype html><html lang="zh"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <title>播放异常与恢复 · 原版对照</title>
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
    <h1>播放异常与恢复 · 原版对照</h1>
    <p>6 个模板，24 组中英文桌面和手机页面，共 72 行对照。所有素材来自本机，故障由 Chrome 拦截请求后模拟。</p>
    <p>原版先请求镜像正片，再请求目录备用正片。两者都失败时，原版保留封面并提示重试。
    原版详情不会切换到卡片短片，因此前两行共用同一张原版失败图。第三行按同一正片时间戳对齐。</p>
    <p>点击图片可看原图。差异图越亮，颜色差别越大。两侧主题、布局和控件不同，全屏差异比例仅供定位。
    <a href="index.html">单看 CheapBuddy</a> · <a href="pairs.json">检查记录</a></p>
    <nav><label>页面 <select id="profile"><option value="">全部页面</option>''']
    for profile,name in profiles.items():
        chunks.append(f'<option value="{profile}">{name}</option>')
    chunks.append('</select></label><label>模板 <select id="code"><option value="">全部模板</option>')
    for code in site['all_codes']:chunks.append(f'<option>{code}</option>')
    chunks.append('''</select></label><label>状态 <select id="state"><option value="">全部状态</option>
        <option value="short">短片回退</option><option value="unavailable">均不能播放</option>
        <option value="restored">恢复正片</option></select></label></nav>''')
    files=[]
    image_sets={'fari':set(),'cheapbuddy':set(),'diff':set()}
    deltas=[]
    for code in site['all_codes']:
        row=site['rows'][code]
        for profile,label in profiles.items():
            key=code+'-'+profile
            file=key+'-pairs.json'
            d=load(root/file)
            cb=load(root/(key+'.json'))
            assert d['id']==row['id']==cb['id'] and d['title']==cb['title']
            assert d['layout']==cb['layout']==profile and d['code']==cb['code']==code
            assert d['localOnly'] and not d['pageErrors'] and not d['rejected']
            assert d['sharedFailure']==['short','unavailable']
            assert [x['url'] for x in d['requests'] if x['response']==503]==[row['urls']['v'],row['catalog']['video']]
            assert d['failure']['player']['hidden'] and d['failure']['player']['error']
            restored=d['restored']
            assert abs(restored['pts']-cb['states']['restored']['pts'])<.00011
            assert restored['delta']<18 and max(restored['sourceMAE'])<18
            deltas.append(restored['delta'])
            files.append(file)
            chunks.append(f'<section data-profile="{profile}" data-code="{code}"><h2>{code} · {html.escape(d["title"])} · {label}　'
                f'<a href="{file}">原版加载顺序与对照记录</a> · <a href="{key}.json">CheapBuddy 记录</a></h2>')
            notes=[
                ('正片不可用，短片可用','原版没有短片替代。CheapBuddy 自动播放 5 秒无声短片。'),
                ('所有可播放来源失效','复用上一行原版失败图。CheapBuddy 正片和短片均失败，显示封面和重试提示。'),
                ('关闭重开，正片恢复',f'两侧对齐到 {restored["pts"]:.3f} 秒。视频中央画面的 RGB 平均绝对差为 {restored["delta"]:.2f}，满量程 255。')]
            assert len(d['pairs'])==3
            for state,pair,(heading,note) in zip(states,d['pairs'],notes):
                ref=restored if state=='restored' else d['failure']
                target=cb['states'][state]
                assert pair['state']==state and pair['fari']==ref['image'] and pair['cheapbuddy']==target['image']
                assert pair['cheapbuddySHA256']==target['sha256']
                chunks.append(f'<article data-state="{state}"><h3>{heading}</h3><p>{note}</p><div class="row">')
                original='Fari · 恢复正片' if state=='restored' else 'Fari · 失败'+('（复用）' if state=='unavailable' else '')
                for role,caption,item in [('fari',original,ref),('cheapbuddy','CheapBuddy',target),
                                          ('diff',f'差异 · 超过 32 色阶的像素占 {pair["over32"]:.1%}',pair)]:
                    img=item['image']
                    assert Path(img).name==img and sha((root/img).read_bytes())==item['sha256']
                    image_sets[role].add(img)
                    chunks.append(f'<a href="{img}">{caption}<img alt="{key} · {heading} · {caption}" src="{img}"></a>')
                chunks.append('</div></article>')
            chunks.append('</section>')
    chunks.append("""<script>
    const pick=id=>document.getElementById(id).value
    for(const sel of document.querySelectorAll('select'))sel.onchange=()=>{
      for(const block of document.querySelectorAll('section'))
        block.hidden=['profile','code'].some(k=>pick(k)&&block.dataset[k]!==pick(k))
      for(const a of document.querySelectorAll('article'))a.hidden=!!pick('state')&&a.dataset.state!==pick('state')
    }</script></html>""")
    counts={label:len(items) for label,items in image_sets.items()}
    assert counts=={'fari':48,'cheapbuddy':72,'diff':72}
    (root/'pairs.html').write_text(''.join(chunks),encoding='utf8')
    return dict(scope='local original Vue component, simulated failures only',records=files,
                cases=len(files),comparisons=len(files)*3,uniqueImages=counts,restoredMaxMAE=max(deltas),
                sharedFariFailure=['short','unavailable'],separateFariShortPlayback=False,gallery=[])

async def gallery(browser):
    summary=build_index()
    for w,h in [(1366,900),(390,844)]:
        page=await browser.new_page(viewport={'width':w,'height':h})
        try:
            await page.goto((root/'pairs.html').as_uri())
            assert await page.locator('article:visible').count()==72
            assert await page.locator('img').count()==216
            await page.evaluate("Promise.all(Array.from(document.images,img=>img.decode()))")
            assert await page.evaluate("document.documentElement.scrollWidth<=innerWidth+1")
            for profile in profiles:
                await page.select_option('#profile',profile)
                assert await page.locator('section:visible').count()==6
            await page.select_option('#code','T057')
            for state in states:
                await page.select_option('#state',state)
                assert await page.locator('article:visible').count()==1
                assert await page.locator('article:visible').get_attribute('data-state')==state
            summary['gallery'].append(dict(width=w,height=h,decoded=216,unique=192,overflow=False,filters=True))
        finally:
            await page.close()
    save(root/'pairs.json',summary)
    print('PASS',summary['comparisons'],summary['uniqueImages'],summary['gallery'])

async def main():
    async with site['async_playwright']() as pw:
        browser=await pw.chromium.launch(channel='chrome',headless=True,
            args=['--disable-background-timer-throttling','--disable-renderer-backgrounding','--disable-background-networking'])
        try:
            layouts=site['layouts']
            if not only_report:
                for offset in range(0,len(layouts),2):
                    await asyncio.gather(*(run(browser,layout) for layout in layouts[offset:offset+2]))
            if set(layouts)==set(profiles) and set(site['codes'])==set(site['all_codes']):await gallery(browser)
        finally:
            await browser.close()

if __name__=='__main__':asyncio.run(main())
