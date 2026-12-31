"""Replay every directly available silent source in T004.
Run .local/opus-repair/venv/bin/python -B studio/checks/extended-repair-city.py [--fetch].
Original still photos, silent films and isolated video ranges. No combined inputs, voice or music.
"""
from pathlib import Path
import hashlib, json, os, shutil, subprocess, sys, time, urllib.request
from PIL import Image, ImageStat
root = Path(__file__).resolve().parents[2]
work = root/'.local/extended-repair'
demo = work/'T004'
old = root/'.local/opus-repair/library/styles/city-symphony/demo'
fixed = root/'studio/fari/services/web/toonflow/deploy/opuscar/library/styles/city-symphony/demo'
out = root/'test-results/studio/reference/extended-repair'
fetch = '--fetch' in sys.argv
os.environ.update(PATH=str(root/'.local/bin')+':'+os.environ['PATH'],PYTHONDONTWRITEBYTECODE='1')
ua = 'LemoOpuscar/1.0 (https://github.com/lemomo-ai/lemo-opuscar)'
sha = lambda path: hashlib.sha256(path.read_bytes()).hexdigest()
out.mkdir(parents=True,exist_ok=True)
if not demo.exists(): shutil.copytree(old,demo,ignore=shutil.ignore_patterns('__pycache__','frame*.jpg'))
for rel in ['SOURCES.jsonl','tools/shots.py','tools/timeline.py','tools/prep.py','tools/render.py','tools/fetch_sources.py']:
    assert sha(demo/rel)==sha(fixed/rel)
sources = {s['name']:s for s in map(json.loads,(demo/'SOURCES.jsonl').read_text().splitlines())}
sys.path.insert(0,str(demo/'tools'))
from shots import SHOTS,CLIPS
from timeline import DUR,FPS
report = dict(code='T004',id='opuscar.city-symphony',attribution='Lemo-Opuscar by Lemomo (LemoLab)',
              duration=DUR,fps=FPS,scope='silent-sources-only',audio=False,fullProject=False,frames=[],assets={},errors={})
def save():
    (out/'T004.json').write_text(json.dumps(report,ensure_ascii=False,indent=1)+'\n')

def verify(i,dest):
    if dest.suffix=='.jpg':
        with Image.open(dest) as im:
            assert im.size==(i['w'],i['h']) and im.format=='JPEG',str(im.size)
            im.verify()
    else:
        meta=json.loads(subprocess.check_output(['ffprobe','-v','error','-show_streams','-show_format','-of','json',str(dest)]))
        stream, = meta['streams']
        assert stream['codec_type']=='video' and (i['w'],i['h'])==(stream['width'],stream['height'])
        assert i['fps']==stream['r_frame_rate'] and abs(float(meta['format']['duration'])-i['dur'])<.1

def acquire(name):
    i=sources[name]
    assert i['audio'] is False
    dest=demo/i['file']
    assert dest.parent==demo/'raw'
    url=i['url'].split('?')[0]
    assert url.startswith(('https://www.flickr.com/','https://thumb.wikimedia.org/','https://upload.wikimedia.org/','https://archive.org/'))
    if not dest.exists() and fetch:
        print('source',name,flush=True)
        if name=='br1899':
            # The official 1899 silent film, same excerpt and encoding as tools/fetch_sources.py.
            original=demo/'raw/1899-original.webm'
            if not original.is_file():
                with urllib.request.urlopen(urllib.request.Request(url,headers={'User-Agent':ua}),timeout=60) as res:
                    assert res.status==200 and res.url.startswith('https://')
                    with original.with_suffix('.tmp').open('wb') as f:
                        shutil.copyfileobj(res,f)
                tmp=original.with_suffix('.tmp')
                assert tmp.stat().st_size==264764129
                tmp.replace(original)
            tracks=json.loads(subprocess.check_output(['ffprobe','-v','error','-show_streams','-of','json',str(original)]))['streams']
            assert len(tracks)==1 and tracks[0]['codec_type']=='video'
            subprocess.run(['ffmpeg','-v','error','-y','-ss','20.0','-i',str(original),'-t','30.0',
                            '-vf',"scale='min(1920,iw)':-2:flags=lanczos",'-c:v','libx264','-crf','14','-preset','fast',
                            '-pix_fmt','yuv420p','-an',str(dest)],check=True,timeout=180)
            verify(i,dest)
            (demo/'raw/1899-original.sha256').write_text(sha(original)+'\n')
            original.unlink()
        else:
            temp=dest.with_suffix('.part'+dest.suffix)
            with urllib.request.urlopen(urllib.request.Request(url,headers={'User-Agent':ua}),timeout=55) as res:
                assert res.status==200 and res.url.startswith('https://')
                with temp.open('wb') as f:
                    while True:
                        data=res.read(1024*1024)
                        if not data:break
                        f.write(data)
                        assert f.tell()<320*1024*1024
            verify(i,temp)
            temp.replace(dest)
    verify(i,dest)
    report['assets'][name]=dict(source=i,sha256=sha(dest),size=dest.stat().st_size)
    print(name,'ok',flush=True)

for n in ('ph_clock','ph_gct','iss47','kel','lg380','ph_ts1','ph_ts2','sky23','br1899'):
    try: acquire(n)
    except Exception as e:
        report['errors'][n]=str(e)[:220]
        print('missing',n,str(e)[:170],flush=True)
        if getattr(e,'code',None)==429:break
    save()
proof=out/'T004-range-sunfox.json'
if proof.exists():
    evidence=json.loads(proof.read_text())
    item=sources['sunfox']
    path=demo/item['file']
    assert evidence['videoOnly'] and evidence['sha256']==sha(path) and evidence['source']==item['input']
    assert evidence['windows']==item['used']
    verify(item,path)
    report['assets']['sunfox']=dict(source=item,sha256=sha(path),size=path.stat().st_size,videoOnly=True,proof=proof.name)
report['missing']=[n for n in sources if n not in report['assets']]
report['fullSourceCount']=len(sources)
if '--assets-only' in sys.argv:
    save()
    raise SystemExit()
times={'s01_orbit':[1.60], 's05_ph_clock':[7.7],'s21_ph_gct':[31.5], 's27_ph_ts':[35.60,35.67],
       's28_tsq':[36.6,37.2],'s30_top':[38.5], 's35_page':[42.67], 's02_sky_dawn':[5.4],
       's17_sky_noon':[17.7], 's25_sky_dusk':[34.5], 's26_flicker':[35.0,35.1], 's36_dawn':[45.4,48.2]}
if 'sunfox' in report['assets']: times.update(s29_tsq2=[37.7],s32_tsq3=[39.7])
src={'kel':'kel','sky':'sky23','sun':'sunfox'}
report['preparedClips']={}
def prep(cid):
    clip=demo/f'work/clips/{cid}.mp4'
    if not clip.is_file():
        msg=subprocess.check_output([sys.executable,'-B','tools/prep.py','-j','1',cid],cwd=demo,text=True)
        assert 'repeats the last one' not in msg and cid in msg
    count=int(subprocess.check_output(['ffprobe','-v','error','-count_frames','-select_streams','v','-show_entries','stream=nb_read_frames','-of','csv=p=0',clip]))
    assert count==CLIPS[cid]['n']
    report['preparedClips'][cid]=dict(sha256=sha(clip),count=count,size=CLIPS[cid]['size'])
if 'br1899' in report['assets']:
    prep('b_1899')
    record=demo/'raw/1899-original.sha256'
    if record.exists(): report['assets']['br1899']['originalSHA256']=record.read_text().strip()
    report['preparedClips']['b_1899']['scope']='left-half-only'
for shot in SHOTS:
    sid=shot['id']
    if sid not in times:continue
    inputs=shot.get('names') or (['lg380'] if shot['kind']=='page' else ['sky23'] if shot['kind']=='flicker' else [src[shot['src']]])
    if not set(inputs)<=report['assets'].keys():continue
    if shot['kind']=='clip': prep(sid)
    if shot['kind']=='flicker':
        prep(shot['a'])
        prep(shot['b'])
    for t in times[sid]:
        assert shot['t0']<=t<shot['t1']
        frame=round(t*FPS)
        dest=out/f'T004-{frame}.jpg'
        rendered=subprocess.run([sys.executable,'-B','tools/render.py','--still',str(t),str(dest)],cwd=demo,check=True,capture_output=True,text=True)
        if rendered.stderr:
            assert 'Broken pipe' in rendered.stderr,rendered.stderr
            report.setdefault('stillReaderEarlyClose',[]).append(frame)
        print(sid,frame,flush=True)
        with Image.open(dest) as im:
            std=max(ImageStat.Stat(im).stddev)
            assert im.size==(1920,1080) and std>2
        report['frames'].append(dict(shot=sid,frame=frame,time=frame/FPS,file=dest.name,sha256=sha(dest),deviation=round(std,3)))
        save()
report['passed']=len(set(f['sha256'] for f in report['frames']))==len(report['frames']) and {f['shot'] for f in report['frames']}==set(times) and len(report['assets'])==9+int(proof.exists())
save()
