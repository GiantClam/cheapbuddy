"""Build the missing timeline glyphs locally. Keep the fixed entry and comparison separate."""
import re,sys,shutil,subprocess,os
from pathlib import Path
from reference_catalog import project, report, load, save, sha, cache
from PIL import Image,ImageChops,ImageStat
if not __debug__:raise RuntimeError('Use assertions')
area=project/'.local/originals39'
stage=area/'T001'
fixed=area/'caption-fixed'
out=report/'originals39/captions'
out.mkdir(exist_ok=True,parents=True)
def build():
    from fontTools.ttLib import TTFont
    from fontTools import subset
    from fontTools.varLib.instancer import instantiateVariableFont
    source=project/'.local/extended-repair/T004/fonts/NotoSansSC-VF.ttf'
    fonts=fixed/'fonts'
    fonts.mkdir(parents=True,exist_ok=True)
    chars=set(ord(c) for c in re.findall('[一-龥]',(stage/'timeline.json').read_text()))
    drawn=set(ord(c) for c in re.findall('[一-龥]',(stage/'main.js').read_text()))
    assert len(chars-drawn)==42
    receipts=[]
    for w in (500,900):
        name=f'sc{w}.woff2'
        orig=TTFont(stage/'fonts'/name)
        base=TTFont(source,recalcTimestamp=False)
        assert orig['name'].getDebugName(5)==base['name'].getDebugName(5)
        assert orig['head'].unitsPerEm==base['head'].unitsPerEm
        known=set(orig.getBestCmap())
        assert chars-known==chars-drawn and not drawn-known
        assert not (known|chars)-set(base.getBestCmap())
        cutter=subset.Subsetter()
        cutter.populate(unicodes=known|chars)
        cutter.subset(base)
        instantiateVariableFont(base,{'wght':w},inplace=True)
        base.flavor='woff2'
        base.save(fonts/name)
        check=TTFont(fonts/name)
        assert known|chars<=set(check.getBestCmap())
        receipts.append(dict(file=name,weight=w,version=orig['name'].getDebugName(5),before=len(known),after=len(check.getBestCmap()),
            source=sha(source.read_bytes()),beforeHash=sha((stage/'fonts'/name).read_bytes()),afterHash=sha((fonts/name).read_bytes())))
    for f in (stage/'fonts').iterdir():
        if not f.name.startswith('sc'):shutil.copyfile(f,fonts/f.name)
    for f in ('index.html','main.js','timeline.json'):shutil.copyfile(stage/f,fixed/f)
    if not (fixed/'assets').exists():shutil.copytree(stage/'assets',fixed/'assets')
    save(out/'fonts.json',receipts)
    print(receipts[0],flush=True)
def check():
    from playwright.sync_api import sync_playwright
    import mimetypes
    fonts=load(out/'fonts.json')
    log=load(out.parent/'ledger/audit.json')
    times=load(stage/'timeline.json')['caps']
    frames=[]
    for i,t in enumerate(times):
        good=[n for n,err,*_ in log if not err and t['t0']+.45<=n/30<t['t1']-.05]
        if good:frames.extend(sorted({good[len(good)//3],good[2*len(good)//3]}))
    frames=sorted(set(frames+[432,696,1675]))
    result={n:{} for n in frames}
    origin='http://127.0.0.1:48195/'
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel='chrome',headless=True,args=['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND'])
        for name,directory in [('before',stage),('after',fixed)]:
            for f in ('index.html','main.js','timeline.json'):
                assert (stage/f).read_bytes()==(fixed/f).read_bytes()
            for q in fonts:assert sha((directory/'fonts'/q['file']).read_bytes())==q[name+'Hash']
            pg=browser.new_page(viewport={'width':1280,'height':720},offline=True,service_workers='block',locale='zh-CN')
            errors=[]
            pg.on('pageerror',lambda e:errors.append(str(e)[:120]))
            def serve(route):
                path=route.request.url.removeprefix(origin)
                f=(directory/path).resolve()
                if not route.request.url.startswith(origin) or directory not in f.parents:return route.abort()
                if not f.is_file():return route.fulfill(status=404,body='')
                route.fulfill(path=f,content_type=mimetypes.guess_type(path)[0] or 'application/octet-stream')
            pg.route('**/*',serve)
            pg.goto(origin+'index.html')
            pg.wait_for_function("typeof window.render==='function' && performance.getEntriesByType('resource').some(x=>x.name.endsWith('h1_001.jpg'))")
            pg.evaluate("document.querySelector('canvas').style.cssText='width:100vw;height:100vh;object-fit:contain'")
            for n in frames:
                pg.evaluate('async n=>{await window.render(n/30);await document.fonts.ready;await new Promise(requestAnimationFrame)}',n)
                path=out/f'{n}-{name}.png'
                pg.screenshot(path=path)
                site=out/f'{n}-site.png'
                if name=='before':
                    subprocess.run([project/'.local/bin/ffmpeg','-v','error','-nostdin','-y','-ss',str(n/30),'-i',cache/'full/T001.mp4','-an','-frames:v','1',site],check=True)
                with Image.open(site) as a,Image.open(path) as b:
                    delta=ImageChops.difference(a.convert('RGB'),b.convert('RGB'))
                    delta.save(out/f'{n}-{name}-diff.png')
                    band=delta.crop((0,480,1280,720))
                    result[n][name]=round(sum(ImageStat.Stat(band).mean)/3,5)
            assert errors==['missing assets/fr/h1_001.jpg'],errors
            pg.context.close()
        browser.close()
    save(out/'metrics.json',result)
    print('samples',len(result),'improved',sum(r['before']>r['after'] for r in result.values()),
        'unchanged',sum(r['before']==r['after'] for r in result.values()))
    print('means',*[round(sum(r[k] for r in result.values())/len(result),5) for k in ['before','after']])
if __name__=='__main__':
    if '--fonts' in sys.argv:build()
    else:check()
