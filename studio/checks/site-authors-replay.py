"""Render T001 with the pre-existing missing-document adapter and only the newly recovered shots."""
import json,hashlib,shutil,subprocess,threading,runpy,re
from pathlib import Path
from PIL import Image,ImageStat,ImageChops
from playwright.sync_api import sync_playwright

if not __debug__:raise RuntimeError('run without -O')
root=Path(__file__).resolve().parents[2]
work=root/'.local/site-authors'
ff=root/'.local/bin/ffmpeg'
ref=root/'test-results/studio/reference'
report=ref/'site-authors'
read=lambda p:json.loads(p.read_text())
sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
def write(name,data):(report/name).write_text(json.dumps(data,ensure_ascii=False,indent=1)+'\n')
source=work/'v_apiary.mp4' if (report/'v_apiary-verified.json').exists() else work/'v_apiary.sparse'
verified=read(report/('v_apiary-verified.json' if source.suffix=='.mp4' else 'v_apiary-windows.json'))
assert len(verified['windows'])==4
if verified['full']:assert sha(source)==verified['sha256']
cfg=runpy.run_path(str(root/'studio/checks/retest-code-frames.py'))
base=root/'.local/archive-repair/T001'
d=work/'T001'
d.mkdir(exist_ok=True)
archive=read(ref/'archive-repair/T001/result.json')
track=read(ref/'site-tracks/T001.json')
movie=root/track['file']
assert sha(movie)==track['sha256'] and track['streams']==1 and track['audioBytesRequested']==0
pinned=root/'studio/fari/services/web/toonflow/deploy/opuscar/library/styles/caption-news/demo'
assert track['commit']==archive['sourceCommit']
for name in ['index.html','main.js','timeline.json']:
    if name!='timeline.json':
        assert sha(base/name)==archive['entry']['files'][name]['served']
        assert sha(pinned/name)==archive['entry']['files'][name]['original']
    else:assert sha(base/name)==archive['packaged'][name]
    shutil.copyfile(base/name,d/name)
for name in ['assets','fonts']:
    if not (d/name).exists():shutil.copytree(base/name,d/name)
for row in verified['windows']:
    label=row['label']
    assert label in ('h2','sr','g1','rb')
    src=(pinned/'tools/prep.sh').read_text()
    assert 'fps=30,crop=$5,scale=$6:$7:flags=lanczos,$SH' in src
    assert 'SH="unsharp=5:5:0.45:5:5:0"' in src
    vf=f"fps=30,crop={row['crop']},scale={row['width']}:{row['height']}:flags=lanczos,unsharp=5:5:0.45:5:5:0"
    pattern=d/'assets/fr'/(label+'_%03d.jpg')
    subprocess.run([ff,'-nostdin','-v','error','-xerror','-y','-threads','1','-ss',row['start'],'-t',row['duration'],
        '-f','mov','-i',source,'-an','-vf',vf,'-q:v','3',pattern],check=True)
    files=sorted((d/'assets/fr').glob(label+'_*.jpg'))
    assert len(files)>=row['frames']-1
    row['jpegCount']=len(files)
    for file in files:
        with Image.open(file) as im:
            assert im.size==(int(row['width']),int(row['height']))
            im.verify()
    print(label,len(files))
    if label=='sr':
        for i in (1,68,135):
            shutil.copyfile(files[i-1],report/f'sr-{i:03d}.jpg')
record=dict(code='T001',sourceCommit=track['commit'],entry=archive['entry'],source=source.name,
    shots=verified['windows'],fullOriginal=False,errors=[],missing=set(),blocked=set(),fontMap={},cssMap={},packaged={},
    frames=[],sourceFilmSHA256=track['sha256'])
pairs=[45,67,89,705,765,824,1395,1447,1499]
sr=[570,637,704]
for i in pairs+sr:
    subprocess.run([ff,'-nostdin','-v','error','-xerror','-y','-ss',str(i/30),'-i',movie,
                    '-an','-frames:v','1',report/f'fari-{i:04}.png'],check=True)
with cfg['ThreadingHTTPServer'](('127.0.0.1',0),cfg['Handler']) as server,sync_playwright() as pw:
    server.record=record;server.folder=d
    threading.Thread(target=server.serve_forever,daemon=True).start()
    browser=pw.chromium.launch(channel='chrome',headless=True,args=['--disable-background-networking','--disable-sync','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'])
    record['browser']=browser.version
    prefix='http://127.0.0.1:'+str(server.server_port)+'/'
    pg=browser.new_page(viewport={'width':1280,'height':720},service_workers='block',locale='zh-CN')
    pg.route('**/*',lambda r:r.continue_() if r.request.url.startswith(prefix) else r.abort())
    pg.on('pageerror',lambda e:record['errors'].append(str(e)[:150]))
    pg.goto(prefix+'index.html')
    pg.wait_for_function('window.READY===true')
    assert pg.evaluate('window.DUR')==59.5
    pg.evaluate("document.querySelector('canvas').style.cssText='width:100vw;height:100vh;object-fit:contain'")
    pg.evaluate("""async()=>{for(let i=1;i<=135;i++){
       const im=new Image();im.src='assets/fr/sr_'+String(i).padStart(3,'0')+'.jpg';await im.decode()
       if(im.naturalWidth!==960||im.naturalHeight!==1080)throw Error('bad split layer')
    }}""")
    record['srDecoded']=135
    for i in pairs:
        pg.evaluate('async i=>{await window.render(i/30);await document.fonts.ready;await new Promise(requestAnimationFrame)}',i)
        name=f'local-{i:04}.png';original=f'fari-{i:04}.png'
        pg.screenshot(type='png',path=report/name)
        with Image.open(report/name) as im,Image.open(report/original) as first:
            assert im.size==first.size==(1280,720)
            diff=ImageChops.difference(first.convert('RGB'),im.convert('RGB'))
            mae=round(sum(ImageStat.Stat(diff).mean)/3,4)
        record['frames'].append(dict(frame=i,t=i/30,file=name,sha256=sha(report/name),
            original=original,originalSHA256=sha(report/original),rgbMae=mae))
    assert not record['missing'] and not record['errors'] and not record['blocked']
    full=[]
    for start in range(0,1785,45):
        full.extend(pg.evaluate("""async ([a,b])=>{
          const src=document.querySelector('canvas'),copy=document.createElement('canvas');
          copy.width=64;copy.height=36;const ctx=copy.getContext('2d',{willReadFrequently:true})
          let out=[];
          for(let i=a;i<b;i++){
            try{await window.render(i/30)}
            catch(e){if(!e.message.startsWith('missing assets/'))throw e;
                out.push([i,e.message.slice(8)]);continue}
            ctx.drawImage(src,0,0,64,36);
            const data=ctx.getImageData(0,0,64,36).data;let lo=255,hi=0,h=2166136261;
            for(let j=0;j<data.length;j+=4){const y=(data[j]+2*data[j+1]+data[j+2])>>2;
                lo=Math.min(lo,y);hi=Math.max(hi,y);h=Math.imul(h^y,16777619)>>>0}
            out.push([i,null,lo,hi,h])
          }
          return out
        }""",[start,min(1785,start+45)]))
        if start%225==0:print('scanned',len(full),flush=True)
    browser.close();server.shutdown()
assert not record['blocked'] and not record['errors']
record['blocked']=sorted(record['blocked']);record['missing']=sorted(record['missing'])
write('T001-audit.json',full)
ok={row[0] for row in full if row[1] is None}
old={i for a,b in [(3,5),(10.5,13),(16,19),(30,46.5),(50,54.5)] for i in range(round(30*a),round(30*b))}
more={i for a,b in [(45,90),(705,825),(1395,1500)] for i in range(a,b)}
assert old|more==ok and len(ok)==1125,(len(ok),sorted((old|more)^ok)[:8])
assert len(full)==1785
# At the end of the title wipe, shotSting also requests the next shot's first
# frame. Promise.all reports only whichever missing image rejected first.
missing={r[1] for r in full if r[1]}
for i in range(216,225):
    still=f'assets/fr/st_{i-149:03}.jpg'
    assert full[i][1] in (still,'assets/fr/hf_001.jpg')
    missing.update([still,'assets/fr/hf_001.jpg'])
assert set(record['missing'])==missing,(set(record['missing'])^missing)
assert not any(r[2]==r[3] for r in full if r[1] is None)
def intervals(indices):
    result=[]
    for i in sorted(indices):
        if not result or result[-1][1]!=i:result.append([i,i+1])
        else:result[-1][1]+=1
    return result
counts={}
for row in full:
    if row[1]:
        key='assets/fr/st.jpg' if 216<=row[0]<225 else re.sub(r'_\d+\.jpg$','.jpg',row[1])
        counts[key]=counts.get(key,0)+1
assert counts['assets/fr/sl.jpg']==135
record.update(tested=len(full),passed=len(ok),prior=len(old),added=len(more),intervals=intervals(ok),
              missingByScene=counts,extra=intervals(more))
write('T001.json',record)
print(record['passed'],record['missingByScene'],[(r['frame'],r['rgbMae']) for r in record['frames']])
