"""Read-only frame sampling of available upstream demos. Never request internet media or execute demo build scripts."""
import asyncio,json,mimetypes,hashlib,re
from urllib.parse import urlsplit,unquote
from pathlib import Path
from playwright.async_api import async_playwright
from PIL import Image, ImageStat
root=Path(__file__).resolve().parents[2]
data=root/'.local/runtime/apps/server/src/utils/workspace'
fonts=data/'opuscar/fonts/faces'
dest=root/'test-results/studio/frames'
dest.mkdir(exist_ok=True)
import sys
films='--science-films' in sys.argv
manifest=dest/'manifest.json'
result=json.loads(manifest.read_text()) if films else {}
slots=None
async def test(browser,row):
    if films and (row['family']!='science3d' or row['engine']!='code'):return
    name=row['id']
    tag=row['code']
    slug=name.split('.',1)[1]
    if films and (dest/(tag+'.json')).exists():
        cached=json.loads((dest/(tag+'.json')).read_text())
        if cached['id']==name and cached['nativeExport']['sha256']==hashlib.sha256((dest/(tag+'.mp4')).read_bytes()).hexdigest():
            result[tag]=cached
            return
    html=None
    if row['family']=='opuscar':
        folder=data/'opuscar/library/styles'/slug/'demo'
        if not (folder/'index.html').exists():
            result[tag]={'id':name,'error':'No packaged demo/index.html'}
            return
    elif row['family']=='science3d' and row['engine']=='code':
        folder=data/'motion'
        demo='runtime/science3d/examples/'+slug[len('science3d-'):]+'.mjs'
        assert (folder/demo).is_file()
        html='<!doctype html><meta charset=utf-8><body><script type="module">import {runTemplate} from "./'+demo+'";await runTemplate({width:640,height:360})</script>'
    else:return
    async with slots:
        if films:html=html.replace('width:640,height:360','width:360,height:640')
        ctx=await browser.new_context(viewport=dict(width=360,height=640) if films else dict(width=640,height=360),service_workers='block')
        p=await ctx.new_page()
        record=result[tag]={'id':name,'frames':[],'missing':[],'fontFallback':[]}
        async def intercept(route):
            url=urlsplit(route.request.url)
            if url.hostname!='fixture.invalid' or url.scheme!='https':return await route.abort()
            path=unquote(url.path.lstrip('/'))
            if html and path=='index.html':return await route.fulfill(content_type='text/html',body=html)
            shared=data/'opuscar/library/core'
            base=shared if path.startswith('core/') and row['family']=='opuscar' else folder
            file=(shared/path[5:] if base==shared else folder/path).resolve()
            if base not in file.parents or file.suffix.lower() not in ['.html','.js','.mjs','.json','.css','.woff','.woff2','.ttf','.otf','.svg','.jpg','.png','.webp','.glb','.jpeg','.bin','.wasm','.txt']:
                return await route.abort()
            if file.is_file() and file.suffix.lower() in ('.html','.css'):
                def fallback(match):
                    resource=match.group(1)
                    if (folder/resource).exists():return match[0]
                    record['fontFallback'].append(resource)
                    return 'local("PingFang SC")' if re.search('sc|zh|han|chinese',resource,re.I) else 'local("Arial")'
                text=re.sub(r'''url\(\s*["']?([^\s)"']+\.(?:woff2?|ttf|otf))["']?\s*\)(?:\s*format\([^)]*\))?''',fallback,file.read_text())
                return await route.fulfill(content_type='text/html; charset=utf-8' if file.suffix=='.html' else 'text/css',body=text)
            if not file.is_file():
                if file.suffix.lower() in ['.woff','.woff2','.ttf','.otf']:
                    record['fontFallback'].append(path)
                    face='NotoSansSC[wght].ttf' if 'NotoSansSC' in path else 'Caveat[wght].ttf'
                    return await route.fulfill(content_type='font/ttf',path=fonts/face)
                record['missing'].append(path[:120])
                return await route.abort()
            return await route.fulfill(content_type='application/javascript' if file.suffix in ['.js','.mjs'] else mimetypes.guess_type(file)[0] or 'application/octet-stream',path=file)
        await ctx.route('**/*',intercept)
        p.on('pageerror',lambda error:record.update(js=str(error).splitlines()[0][:105]))
        try:
            await p.goto('https://fixture.invalid/index.html',wait_until='domcontentloaded',timeout=12000)
            await p.wait_for_function('window.RENDER_ERROR || typeof window.render==="function" && window.READY===true',timeout=5200)
            duration=await p.evaluate('Number(window.DUR)||3')
            record['duration']=duration
            for frame,portion in enumerate([.2,.65]):
                await p.evaluate("""async t=>{await window.render(t);const element=document.querySelector('canvas');if(element&&!document.getElementById('science3d-webgl')){element.style.width='100vw';element.style.height='100vh';element.style.objectFit='contain'}}""",duration*portion)
                where=dest/(tag+'-'+str(frame)+'.jpg')
                raw=await p.screenshot(path=where,type='jpeg',quality=81,timeout=7000)
                with Image.open(where) as img:deviation=max(ImageStat.Stat(img).stddev)
                record['frames'].append(dict(file=where.name,time=round(duration*portion,3),deviation=round(deviation,2),sha256=hashlib.sha256(raw).hexdigest()))
            a,b=record['frames']
            record['motion']=a['sha256']!=b['sha256'] and min(a['deviation'],b['deviation'])>1
            if films:
                from science_export import render
                await render(root,p,tag,record)
        except Exception as e:record['error']=str(e).splitlines()[0][:140]
        finally:
            await ctx.close()
            print(tag,len(record['frames']),len(record['missing']),len(record['fontFallback']),record.get('error','')[:36],flush=True)
            (dest/'manifest.json').write_text(json.dumps(result,indent=1,ensure_ascii=False))
async def run():
    global slots
    slots=asyncio.Semaphore(2 if films else 3)
    stage=json.loads((dest.parent/'template-stage.json').read_text())
    async with async_playwright() as pw:
        b=await pw.chromium.launch(channel='chrome',headless=True,args=['--mute-audio'])
        await asyncio.gather(*(test(b,r) for r in stage))
        await b.close()
    if films:
        manifest.write_text(json.dumps(result,indent=1,ensure_ascii=False))
        assert sum('nativeExport' in item for item in result.values())==22
asyncio.run(run())
