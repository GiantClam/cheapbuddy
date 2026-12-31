"""Read-only comparison of original web entry points and documented adapters.
No placeholders or test pictures are supplied when a resource is missing."""
from pathlib import Path
import runpy
globals().update(runpy.run_path(str(Path(__file__).with_name('archive-repair.py'))))
import threading
from PIL import ImageStat,ImageChops
from playwright.sync_api import sync_playwright
cfg=runpy.run_path(str(Path(__file__).with_name('retest-code-frames.py')))
version=runpy.run_path(str(Path(__file__).with_name('reference_catalog.py')))['version']
def read(p):return json.loads(p.read_bytes())
times={'T001':[3.55,10.85,16.8,31.4,42.7,45.85,51.8],
       'T002':[.75,5.6,11.6,19.1,21.7,22.45,23.25,25.8,28.4,30,33.5,34.9,36.3,37.5,39.9,42.9,45.4,48.8,53.4],
       'T003':[1.2,3.9,6,8.6,14.7,18.4,20.4,22.8,23.6,24.6,28.1,32.6,34.1,38,40.9,48.5,52.5,58.8],
       'T005':[.45,1.65,2.3,4.1,7.2,12.4,19.9,22.5,33.4,35.7,37.8,40.5,44.7,57],
       'T006':[1.15,5.7,8.35,9.8,12.7,15.45,17.3,20.3,24.6,28.5,30.3,32.7,40.1,46.7,48.35,52.1,57.2]}
def adapt(c):
    d=work/c;srcdir=demo(c);reason=[]
    if c=='T001':
        original=(srcdir/'main.js').read_text()
        current=original
        if not (d/'assets/img/doc1.jpg').exists():
            current=current.replace("['doc1', 'sem', 'almond', 'package', 'queen']","['sem', 'almond', 'package', 'queen']")
            reason.append('缺 USDA 报告，跳过该页预加载。')
        if not (d/'assets/fr/h1_001.jpg').exists():
            current=current.replace('await render(0); window.READY = true;','await render(3.55); window.READY = true;')
            reason.append('原片第零帧缺素材，初始化移到 3.55 秒。')
        (d/'main.js').write_text(current)
    if c=='T002':
        assert (d/'voice/out/dur.json').is_file()
        entry=(srcdir/'index.html').read_text()
        assert all((d/f'assets/pp{i}.jpg').exists()for i in range(1,10))
        times[c].extend([14.2,16.6])
        (d/'index.html').write_text(entry)
    if c=='T005':
        entry=(srcdir/'index.html').read_text()
        line=next(line for line in entry.splitlines()if "WAVE[c] = await" in line)
        entry=entry.replace(line,'')
        reason.append('未取外部音轨，跳过两段波形预加载，未运行需要波形的场景。')
        if not (d/'assets/nara.jpg').exists():
            entry=entry.replace(", nara:'assets/nara.jpg'",'')
            reason.append('缺 NARA 照片，跳过该图预加载及对应镜头。')
        else:times[c].extend([14.4,16.8,18.5])
        (d/'index.html').write_text(entry)
    files=['index.html']+(['main.js']if c=='T001'else [])
    return dict(notes=reason,files={f:dict(original=digest(srcdir/f),served=digest(d/f))for f in files})
def probe(browser,server,c):
    d=server.folder=work/c
    folder=out/c;folder.mkdir(exist_ok=True,parents=True)
    adapter=adapt(c)
    record=server.record=dict(code=c,id='opuscar.'+styles[c],sourceCommit=version,entry=adapter,browser=browser.version,errors=[],blocked=set(),missing=set(),fontMap={},cssMap={},packaged={},frames=[],fullExport=False)
    prefix=f'http://127.0.0.1:{server.server_port}/'
    context=browser.new_context(viewport={'width':960,'height':540},device_scale_factor=1,service_workers='block',locale='zh-CN')
    def intercept(r):
        if r.request.url.startswith(prefix):return r.continue_()
        record['blocked'].add(r.request.url[:100]);r.abort()
    context.route('**/*',intercept)
    p=context.new_page()
    p.on('pageerror',lambda e:record['errors'].append(str(e)[:200]))
    p.on('console',lambda m:record['errors'].append(m.text[:180]) if m.type in ('error','warning') and ('missing ' in m.text.lower() or 'font' in m.text.lower()) else None)
    p.set_default_timeout(60000)
    try:
        p.goto(prefix+'index.html',wait_until='domcontentloaded')
        p.wait_for_function('window.READY===true')
        duration=record['duration']=p.evaluate('window.DUR')
        assert duration>0
        idx=[round(duration*f,6) for f in (.2,.65)]
        imgs=[]
        for i,t in enumerate(idx+times[c]):
            p.evaluate("""async t=>{
              await window.render(t);await document.fonts.ready;
              const c=document.querySelector('canvas');c.style.cssText='width:100vw;height:100vh;object-fit:contain';
              await new Promise(requestAnimationFrame)
            }""",t)
            f=folder/f'{i:02}.jpg';raw=p.screenshot(type='jpeg',quality=90,path=f)
            with Image.open(io.BytesIO(raw))as im:im=im.convert('RGB')
            if i<2:imgs.append(im)
            record['frames'].append(dict(time=t,file=f.name,sha256=sha(raw),std=round(max(ImageStat.Stat(im).stddev),3)))
        record['delta']=round(sum(ImageStat.Stat(ImageChops.difference(*imgs)).mean)/3,3)
        if '--all' in sys.argv:
            fps=30 if c in ('T003','T001','T005')else 24
            stats=[];count=round(fps*duration)
            intervals=[(0,duration)]
            if c=='T001':intervals=[(3,5),(10.5,13),(16,19),(30,46.5),(50,54.5)]
            if c=='T005':intervals=[(0,23.8),(31.8,45.6),(55.6,60)] if (d/'assets/nara.jpg').exists()else [(0,13),(18.6,23.8),(31.8,45.6),(55.6,60)]
            if c=='T002':assert all((d/f'assets/pp{i}.jpg').exists()for i in range(1,10))
            windows=[(round(lo*fps),round(hi*fps)) for lo,hi in intervals]
            for start,stop in [(start,min(start+40,hi)) for lo,hi in windows for start in range(lo,hi,40)]:
                stats.extend(p.evaluate("""async ([lo,hi,fps])=>{
                    const src=document.querySelector('canvas'),check=document.createElement('canvas');
                    check.width=64;check.height=36;const g=check.getContext('2d',{willReadFrequently:true});
                    const result=[];
                    for(let i=lo;i<hi;i++) {
                      await window.render(i/fps);g.drawImage(src,0,0,64,36);
                      const px=g.getImageData(0,0,64,36).data;let min=255,max=0,h=2166136261;
                      for(let j=0;j<px.length;j+=4) {
                        let y=(px[j]+2*px[j+1]+px[j+2])>>2;min=Math.min(min,y);max=Math.max(max,y);
                        h=Math.imul(h^y,16777619)>>>0;
                      }
                      result.push([i,min,max,h]);
                    }
                    return result;
                }""",[start,stop,fps]))
                if start%200==0:print(c,start,len(stats),flush=True)
            assert [r[0]for r in stats]==[i for lo,hi in windows for i in range(lo,hi)]
            write(folder/'timeline-check.json',dict(fps=fps,columns=['frame','minLuma','maxLuma','fnv32Luma64x36'],frames=stats))
            record['timeline']=dict(fps=fps,intervals=intervals,frames=len(stats),fullTimeline=len(stats)==count,distinct=len(set(x[3]for x in stats)),flat=[x[0]for x in stats if x[2]-x[1]<3])
        p.wait_for_load_state('networkidle',timeout=10000)
    except Exception as err:record['errors'].append(str(err)[:250])
    finally:
        context.close()
        for k in ('missing','blocked'):record[k]=sorted(record[k])
        record['standardPair']=record.get('delta',0)>1 and min([x['std']for x in record['frames'][:2]]+[100])>2 and not any(record[k]for k in ('missing','blocked','errors','fontMap'))
        assets={str(p.relative_to(d)):digest(p)for dirname in ('assets','frames','fonts')for p in sorted((d/dirname).rglob('*'))if p.is_file() and p.suffix not in ['.txt']}
        write(folder/'assets.json',assets)
        record['assetCount']=len(assets)
        write(folder/'result.json',record)
        print(c,record['standardPair'],record.get('delta'),record['errors'][:3],record['missing'][:5],record.get('timeline'),flush=True)
    return record['standardPair']
def main():
    with cfg['ThreadingHTTPServer'](('127.0.0.1',0),cfg['Handler'])as server,sync_playwright()as pw:
        threading.Thread(target=server.serve_forever,daemon=True).start()
        browser=pw.chromium.launch(channel='chrome',headless=True,args=['--mute-audio','--disable-background-networking','--disable-sync','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'])
        try:results=[probe(browser,server,c)for c in sys.argv[1:] if c in styles]
        finally:browser.close();server.shutdown()
        if not results or not all(results):raise SystemExit(1)

main()
