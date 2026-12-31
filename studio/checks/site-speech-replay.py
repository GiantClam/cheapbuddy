"""Replay all unmodified T005 frames on loopback, check restored waveforms against published frames."""
from reference_catalog import project,base,report,load,save,sha,git,version
import subprocess,runpy,threading,shutil,base64,sys,re
import numpy as np
from PIL import Image,ImageStat,ImageChops
from playwright.sync_api import sync_playwright
if not __debug__:raise RuntimeError('Assertions required')
aligned='--align' in sys.argv
folder=project/'.local/site-speech'/('aligned' if aligned else 'T005')
folder.mkdir(exist_ok=True)
root=report/'site-speech'
out=root/'aligned' if aligned else root
out.mkdir(exist_ok=True)
old=report/'film-inputs/T005'
ref=load(old/'result.json')
wave=load(root/'result.json')
assets=load(report/'archive-repair/T005/assets.json')
pin=base/'opuscar/library/styles/visual-investigation/demo'
checks=runpy.run_path(str(project/'studio/checks/retest-code-frames.py'))
for name in ['index.html','film.json']:
    content=(pin/name).read_bytes()
    assert content==git(str((pin/name).relative_to(base)))
    (folder/name).write_bytes(content)
    assets[name]=sha(content)
for name in ['c1','c2']:
    path='assets/snd/'+name+'.json'
    (folder/path).parent.mkdir(exist_ok=True,parents=True)
    shutil.copyfile(root/(name+'.json'),folder/path)
    assert sha((folder/path).read_bytes())==wave['clips'][name]['sha256']
    assets[path]=wave['clips'][name]['sha256']
if aligned:
    # Independent playback comparison: the published cut is one frame later
    # in the title and five frames later on approach. Recover the lead-in
    # from the archival source, keeping original image cue numbering intact.
    history=load(root/'replay.json')
    vf=re.search(r'VF="([^"]+)"',(pin/'tools/prep.sh').read_text())[1]
    src=project/'.local/archive-repair/T005/raw/univ.mpeg'
    assert sha(src.read_bytes())==load(report/'archive-repair/T005/sources/univ.json')['sha256']
    for key,shift,start,count in [('nyc',1,38.0,108),('app',5,59.4,236)]:
        pre=folder/'preroll'/key
        pre.mkdir(parents=True,exist_ok=True)
        subprocess.run([project/'.local/bin/ffmpeg','-v','error','-nostdin','-y','-ss',str(start-1),
                        '-t','1.75','-i',src,'-an','-vf',vf+',fps=30','-q:v','3',pre/'%03d.jpg'],check=True)
        dest=folder/'assets'/key
        dest.mkdir(parents=True,exist_ok=True)
        oldClip=project/'.local/archive-repair/T005/assets'/key
        def small(f):return np.array(Image.open(f).convert('L').resize((96,54)),dtype=np.int16)
        before=np.stack([small(oldClip/f'{i:03d}.jpg')for i in range(1,17)])
        scores=[np.abs(before-np.stack([small(pre/f'{i+j:03d}.jpg')for i in range(1,17)])).mean()for j in range(25,36)]
        assert np.argmin(scores)==5 and scores[5]<1 and sorted(scores)[1]>3
        for j in range(1,count+1):
            source=pre/f'{30+j-shift:03d}.jpg' if j<=shift else oldClip/f'{j-shift:03d}.jpg'
            name=f'assets/{key}/{j:03d}.jpg'
            if j>shift:assert sha(source.read_bytes())==history['files'][f'assets/{key}/{j-shift:03d}.jpg']
            shutil.copyfile(source,folder/name)
            assets[name]=sha(source.read_bytes())
for name,digest in assets.items():
    target=folder/name
    if not target.exists():
        target.parent.mkdir(parents=True,exist_ok=True)
        shutil.copyfile(project/'.local/archive-repair/T005'/name,target)
    assert sha(target.read_bytes())==digest
assert len(assets)==623 and len(ref['excluded'])==515
track=project/'.local/fari-reference/full/T005.mp4'
assert sha(track.read_bytes())==load(report/'site-tracks/T005.json')['sha256']
sample={x['frame']:x for x in ref['frames']}
times=sorted(set(sample)|{162,550,552,1238,360,1170,727,953,1368,1571,1584,1667})
seq='+'.join('eq(n\\,'+str(i)+')' for i in times)
luma=subprocess.check_output([project/'.local/bin/ffmpeg','-v','error','-i',track,'-vf','scale=64:36','-fps_mode','passthrough',
                              '-pix_fmt','gray','-f','rawvideo','-'])
original=np.frombuffer(luma,dtype=np.uint8).reshape((1800,2304)).astype(np.int16)
filmFlat=np.flatnonzero(np.ptp(original,axis=1)<3).tolist()
assert filmFlat==[558,*range(714,721),1668]
subprocess.run([project/'.local/bin/ffmpeg','-loglevel','error','-nostdin','-y','-i',track,'-an','-vf','select='+seq,
                '-fps_mode','passthrough','-q:v','1','-start_number','0',out/'source-%02d.jpg'],check=True)
rec=dict(code='T005',commit=version,errors=[],blocked=set(),missing=set(),fontMap={},cssMap={},packaged={},
         files=assets,checks=[],screens=[])
with checks['ThreadingHTTPServer'](('127.0.0.1',0),checks['Handler']) as server,sync_playwright() as pw:
    server.folder=folder;server.record=rec
    threading.Thread(target=server.serve_forever,daemon=True).start()
    browser=pw.chromium.launch(channel='chrome',headless=True)
    rec['browser']=browser.version
    prefix='http://127.0.0.1:'+str(server.server_port)+'/'
    p=browser.new_page(viewport=dict(width=960,height=540),service_workers='block')
    p.route('**/*',lambda r:r.continue_() if r.request.url.startswith(prefix) else r.abort())
    p.on('pageerror',lambda e:rec['errors'].append(str(e)[:160]))
    p.on('response',lambda res:rec['errors'].append(res.url[len(prefix):]) if res.status>=400 and not res.url.endswith('favicon.ico') else None)
    p.goto(prefix+'index.html')
    p.wait_for_function("window.READY===true",timeout=20000)
    assert p.evaluate("""async()=>{await document.fonts.ready;
      document.querySelector('canvas').style.cssText='width:100vw;height:100vh;object-fit:contain';
      return [DUR,WAVE.c1.pk.length,WAVE.c2.pk.length,[...NYC,...APP,...FIRE,...Object.values(IM)].filter(i=>i?.naturalWidth).length]}""")==[60,208,261,612]
    for start in range(0,1800,60):
        part=p.evaluate("""async first=>{
          const buf=document.createElement('canvas');buf.width=64;buf.height=36;
          const ctx=buf.getContext('2d',{willReadFrequently:true}),result=[];
          const reduced=document.createElement('canvas');reduced.width=64;reduced.height=36;
          const sharp=reduced.getContext('2d',{willReadFrequently:true});
          sharp.imageSmoothingQuality='high';
          for(let i=first;i<first+60;i++){
            await window.render(i/30);
            ctx.drawImage(document.getElementById('c'),0,0,64,36);
            const bytes=ctx.getImageData(0,0,64,36).data;
            let hash=2166136261,low=255,high=0,luma='';
            sharp.drawImage(document.getElementById('c'),0,0,64,36);
            const filtered=sharp.getImageData(0,0,64,36).data;
            for(let j=0;j<bytes.length;j+=4){
              const v=(bytes[j]+2*bytes[j+1]+bytes[j+2])>>2;luma+=String.fromCharCode((77*filtered[j]+150*filtered[j+1]+29*filtered[j+2]+128)>>8);low=Math.min(low,v);high=Math.max(high,v);
              hash=Math.imul((hash^v)>>>0,16777619)>>>0;
            }
            result.push([i,low,high,hash,btoa(luma)]);
          }
          return result;
        }""",start)
        for row in part:
            arr=np.frombuffer(base64.b64decode(row.pop()),dtype=np.uint8)
            row.append(round(float(np.abs(original[row[0]]-arr).mean()),4))
            rec['checks'].append(row)
    rec['columns']=['index','minLuma','maxLuma','fnv32Luma64x36','sourceMAE']
    rec['sourceFlat']=filmFlat
    rec['maxLumaMAE']=max(x[4] for x in rec['checks'])
    print('max luma MAE',rec['maxLumaMAE'])
    assert [x[0] for x in rec['checks']]==list(range(1800))
    rec['distinct']=len(set(x[3] for x in rec['checks']))
    # This documentary holds stills and title cards. Use the original
    # 1,260 known frame signatures, then independently check all transitions against the official film.
    previous=load(report/'archive-repair/T005/timeline-check.json')['frames']
    if aligned:
        rec['adjustment']={'nyc':1,'app':5}
        previous=[prev for prev in history['checks'] if not (72<=prev[0]<189 or 438<=prev[0]<558)]
        previous=[r[:4]for r in previous]
    rec['unchanged']=sum(prev==rec['checks'][prev[0]][:4] for prev in previous)
    rec['flat']=[x[0] for x in rec['checks'] if x[2]-x[1]<3]
    rec['newDistinct']=len({rec['checks'][i][3]for i in ref['excluded']})
    print('baseline matches',rec['unchanged'],'transitions',rec['flat'][:12],'distinct',rec['distinct'],rec['newDistinct'],flush=True)
    assert len(previous)==(1563 if aligned else 1260) and rec['newDistinct']>100
    for k,i in enumerate(times):
        p.evaluate("async i=>{await window.render(i/30);await new Promise(requestAnimationFrame)}",i)
        path=out/f'{i:04d}.jpg'
        p.screenshot(path=path,type='jpeg',quality=92)
        source=out/f'source-{k:02d}.jpg'
        a=Image.open(path).convert('RGB')
        b=Image.open(source).convert('RGB').resize(a.size)
        assert a.size==(960,540) and max(ImageStat.Stat(a).stddev)>2
        diff=ImageChops.difference(a,b)
        record=dict(frame=i,seconds=i/30,previouslyBlocked=i in ref['excluded'],render=path.name,source=source.name,
                    renderSHA=sha(path.read_bytes()),sourceSHA=sha(source.read_bytes()),
                    mae=round(sum(ImageStat.Stat(diff).mean)/3,4))
        difference=out/f'{i:04d}-diff.png'
        diff.save(difference)
        record['difference']=difference.name
        if i in sample:
            prior=old/sample[i]['filename']
            assert sha(prior.read_bytes())==sample[i]['sha256']
            record['diagnostic']=('../../' if aligned else '../')+'film-inputs/T005/'+prior.name
            record['priorMAE']=round(sum(ImageStat.Stat(ImageChops.difference(a,Image.open(prior))).mean)/3,6)
        rec['screens'].append(record)
    browser.close()
    server.shutdown()
for key in ['blocked','missing','errors','fontMap']:
    assert not rec[key],(key,rec[key])
    if key in ['blocked','missing']:rec[key]=[]
for name in ['c1','c2']:assert rec['packaged']['assets/snd/'+name+'.json']==wave['clips'][name]['sha256']
rec.update(fullTimeline=True,previouslyBlocked=len(ref['excluded']),totalFrames=len(rec['checks']),duration=60)
assert rec['unchanged']==len(previous) and rec['flat']==filmFlat,(rec['unchanged'],rec['flat'][:14])
save(out/'replay.json',rec)
print('T005',rec['totalFrames'],rec['distinct'],len(times),'max source error',max(x['mae']for x in rec['screens']),flush=True)
print([(x['frame'],x.get('priorMAE')) for x in rec['screens']if x.get('diagnostic')])
