"""Read-only reconstruction probes of the previously excluded T001/T005 intervals.
T005 uses an unmodified drawing path on every frame where it does not consume WAVE.
An extra diagnostic omits just the two missing waveforms and is never labelled full recovery.
"""
from pathlib import Path
import json,hashlib,os,sys,subprocess,runpy,re,shutil,threading
from playwright.sync_api import sync_playwright
from PIL import Image,ImageStat,ImageChops
root=Path(__file__).resolve().parents[2]
work=root/'.local/film-inputs'
base=root/'.local/archive-repair'
out=root/'test-results/studio/reference/film-inputs'
stills=out/'original-stills'
os.environ['PATH']=str(root/'.local/bin')+':'+os.environ['PATH']
checks=runpy.run_path(str(root/'studio/checks/retest-code-frames.py'))
sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
read=lambda p:json.loads(p.read_bytes())
def write(p,data):p.write_text(json.dumps(data,ensure_ascii=False,indent=1)+'\n')
def replay(code):
    name='caption-news' if code=='T001' else 'visual-investigation'
    pinned=root/'studio/fari/services/web/toonflow/deploy/opuscar/library/styles'/name/'demo'
    src=base/code
    d=work/code;d.mkdir(exist_ok=True)
    final=out/code;final.mkdir(exist_ok=True)
    for name in ['assets','fonts']:
        if not (d/name).exists():shutil.copytree(src/name,d/name,copy_function=os.link)
    for name in ['index.html','main.js','timeline.json','film.json']:
        if (src/name).exists():shutil.copyfile(src/name,d/name)
    rec=dict(code=code,errors=[],blocked=set(),missing=set(),fontMap={},cssMap={},packaged={},frames=[],fullOriginal=False)
    if code=='T001':
        entry=pinned/'main.js'
        current=entry.read_text().replace("['doc1', 'sem', 'almond', 'package', 'queen']","['sem', 'almond', 'package', 'queen']")
        assert current!=entry.read_text() and 'await render(0);' in current
        (d/'main.js').write_text(current)
        rec['inputs']={}
        inputs=[('h1',28,0,0),('h2',88,0,1.5),('st',401,0,5),('hf',15,12,7.9),('hf',16,42,8.9),('g1',124,0,23.5),('rb',104,0,46.5),('ed',420,0,54.5)]
        shots=[]
        for label,t,idx,ts in inputs:
            line=next(l for l in (pinned/'tools/prep.sh').read_text().splitlines() if l.startswith('seg '+label+' '))
            _,cid,srcname,start,dur,crop,w,h,*opts=line.partition('#')[0].split()
            assert abs((t-400 if label in ['st','ed'] else t)-float(start)-idx/30)<.001
            file=stills/(srcname.split('.')[0]+f'-{t:g}.jpg')
            assert file.is_file()
            assert sha(file)==read(file.with_suffix('.json'))['sha256']
            target=d/'assets/fr'/f'{label}_{idx+1:03d}.jpg'
            filters=f'crop={crop},scale={w}:{h}:flags=lanczos,unsharp=5:5:0.45:5:5:0'+(','+''.join(opts).replace('"','') if opts else '')
            if (target.exists() and os.stat(target).st_nlink>1):raise ValueError(target)
            subprocess.run(['ffmpeg','-nostdin','-y','-v','error','-i',file,'-vf',filters,'-q:v','3',target],check=True)
            assert Image.open(target).size==(int(w),int(h))
            rec['inputs'][target.name]=dict(sample=file.name,requestedSourceSeconds=t,filmTime=ts,filter=filters,sha256=sha(target))
            shots.append(ts)
        assert len(shots)==len(inputs)
        shots=sorted(set(shots))
        rec['scope']='official JPEG samples only, original crops and composition, no fabricated intervals'
    else:
        entry=pinned/'index.html'
        assert (d/'index.html').read_text()==re.sub(r'^.*WAVE\[c\] = await.*$','',entry.read_text(),flags=re.M)
        shots=[24.1,24.16667,52.43333,52.76667,24.3,25.8,29.75,31.6,45.7,48.5,50.3,52.3,52.9,54.0,55.4]
        rec['scope']='missing waveforms explicitly skipped only in diagnostic phase'
    rec['entrySHA256']=sha(entry)
    rec['servedSHA256']=sha(d/entry.name)
    rec['browser']='Chrome'
    with checks['ThreadingHTTPServer'](('127.0.0.1',0),checks['Handler']) as server,sync_playwright() as pw:
        server.folder=d;server.record=rec
        threading.Thread(target=server.serve_forever,daemon=True).start()
        browser=pw.chromium.launch(channel='chrome',headless=True,args=['--disable-background-networking','--disable-sync','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'])
        prefix='http://127.0.0.1:'+str(server.server_port)+'/'
        pg=browser.new_page(viewport={'width':960,'height':540},service_workers='block')
        pg.route('**/*',lambda r:r.continue_() if r.request.url.startswith(prefix) else r.abort())
        pg.on('pageerror',lambda e:rec['errors'].append(str(e)[:170]))
        pg.goto(prefix+'index.html')
        pg.wait_for_function('window.READY===true')
        pg.evaluate("document.querySelector('canvas').style.cssText='width:100vw;height:100vh;object-fit:contain'")
        if code=='T005':
            report=[]
            for lo in range(0,1800,90):
                report.extend(pg.evaluate("""async lo=>{
                  const missing=[];
                  for(let f=lo;f<lo+90;f++)try{await window.render(f/30)}catch(e){
                    if(!/undefined/.test(e.message))throw e;missing.push(f)
                  }
                  return missing
                }""",lo))
            predicted=list(range(727,954))+list(range(1368,1572))+list(range(1584,1668))
            assert report==predicted,(len(report),len(predicted),sorted(set(report)^set(predicted))[:20])
            rec.update(strictFrames=1800-len(report),excluded=report)
            pg.evaluate("""()=>{window.waveMisses=[];wave=(id)=>window.waveMisses.push(id);
              WAVE.c1=Object.freeze({dur:3.46});WAVE.c2=Object.freeze({dur:4.34})}""")
            actual=[]
            for lo in range(0,1800,90):
                actual.extend(pg.evaluate("""async lo=>{
                    const visited=[];
                    for(let f=lo;f<lo+90;f++){window.waveMisses=[];await window.render(f/30);if(waveMisses.length)visited.push(f)}
                    return visited
                }""",lo))
            assert actual==report
            rec['supplementalFramesExcludingWave']=len(actual)
        for t in shots:
            t=round(t*30)/30
            pg.evaluate('async t=>{await window.render(t);await document.fonts.ready;await new Promise(requestAnimationFrame)}',t)
            file=final/f'{round(t*30):04d}.jpg'
            pg.screenshot(type='jpeg',quality=92,path=file)
            assert max(ImageStat.Stat(Image.open(file)).stddev)>2
            rec['frames'].append(dict(t=t,frame=round(t*30),filename=file.name,sha256=sha(file),diagnostic=round(t*30) in rec.get('excluded',[])))
        browser.close();server.shutdown()
    for k in ['missing','blocked']:rec[k]=sorted(rec[k])
    write(final/'result.json',rec)
    print(code,len(rec['frames']),rec.get('strictFrames'),rec['missing'],rec['errors'])
    assert not rec['missing'] and not rec['errors'] and not rec['blocked']
for code in sys.argv[1:]:replay(code)
