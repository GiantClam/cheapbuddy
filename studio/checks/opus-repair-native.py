"""Render real non-HTML samples and adapt the original bilingual subtitle cues, without generating speech."""
from pathlib import Path
import hashlib
import json
import re
import shutil
import subprocess
import sys
from PIL import Image, ImageStat

root=Path(__file__).resolve().parents[2]
work=root/'.local/opus-repair'
styles=work/'library/styles'
out=root/'test-results/studio/reference/opus-repair'

def stamp(t):
    h,m,s,ms=map(int,re.split('[:,]',t))
    return h*3600+m*60+s+ms/1000

def cues(slug):
    srt=styles/slug/(slug+'.srt')
    values=[]
    for block in re.split(r'\n\s*\n',srt.read_text().strip()):
        i,t,zh,en=block.splitlines()
        t0,t1=map(stamp,t.split(' --> '))
        assert int(i)==len(values)+1 and t1>t0
        values.append(dict(t0=t0,t1=t1,zh=zh,en=en))
    return values

def captions(slug):
    demo=styles/slug/'demo'
    values=cues(slug)
    key='SUBS' if slug=='archive-lighttable' else 'VO'
    items=json.loads(subprocess.check_output(['node','--input-type=module','-e',
           "import {"+key+"} from './timeline.js'; console.log(JSON.stringify("+key+"))"],cwd=demo))
    assert len(items)==len(values)
    for row,sub in zip(items,values):
        assert row['zh']==sub['zh'] and row.get('en',row.get('text'))==sub['en']
        sub['id']=row['id']
        if key=='SUBS':
            sub['line']=row['line']
        else:
            # Original srt.mjs applies max(t0 + 1.8, t1 + 0.6).
            # Every duration is strictly above that floor, so this is invertible.
            assert sub['t1']-sub['t0']>1.8 and abs(row['t']-sub['t0'])<.001
            sub['t1']=round(sub['t1']-.6,3)
    (demo/'out').mkdir(exist_ok=True)
    (demo/'out/cues.json').write_text(json.dumps(values,ensure_ascii=False,indent=1))

def store(code,slug,entries,duration,method):
    frames=[]
    for i,(t,src) in enumerate(entries):
        dest=out/f'{code}-{i}{src.suffix}'
        shutil.copyfile(src,dest)
        with Image.open(dest) as im:
            deviation=max(ImageStat.Stat(im.convert('RGB')).stddev)
            assert deviation>1 and im.size==(1920,1080)
        frames.append(dict(file=dest.name,time=round(t,5),deviation=round(deviation,3),sha256=hashlib.sha256(dest.read_bytes()).hexdigest()))
    assert len(frames)==2 and frames[0]['sha256']!=frames[1]['sha256']
    data=dict(id='opuscar.'+slug,code=code,frames=frames,duration=duration,motion=True,completed=True,category=method,sourceOnly=True)
    (out/(code+'.json')).write_text(json.dumps(data,ensure_ascii=False,indent=1)+'\n')
    print(code,method,flush=True)

def city():
    slug='city-symphony'
    demo=styles/slug/'demo'
    # Select actual still-photo shots from tools/shots.py. The 20/65% positions
    # use separate raw films, which are intentionally not downloaded here.
    subprocess.run([sys.executable,'tools/render.py','--still','1.60','frame1.jpg','31.50','frame2.jpg'],cwd=demo,check=True)
    store('T004',slug,[(1.6,demo/'frame1.jpg'),(31.5,demo/'frame2.jpg')],52,'原构图脚本实拍素材双帧，非 20% / 65%')

def firefly():
    slug='firefly-pointillism'
    demo=styles/slug/'demo'
    subprocess.run([sys.executable,'film.py','still','10.12','32.89'],cwd=demo,check=True)
    store('T074',slug,[(t,demo/'out/stills'/f's_{t}.jpg') for t in (10.12,32.89)],50.6,'原粒子渲染器')

def scope():
    slug='oscilloscope-math'
    demo=styles/slug/'demo'
    sys.path.insert(0,str(demo))
    import film
    import post
    subs=cues(slug)
    source=json.loads((demo/'voice/subs.json').read_text())
    assert [(s['zh'],s['en']) for s in source]==[(s['zh'],s['en']) for s in subs]
    # Reuse the official final cues. Only the voice-alignment reader changes.
    # frame(), render() and the phosphor pass are all unmodified.
    film.cues=lambda:subs
    rawdir=demo/'out/raw'
    entries=[]
    for fraction in (.2,.65):
        k=round(fraction*film.DUR*film.FPS)
        t=k/film.FPS
        dest=demo/'out'/f'frame{k}.png'
        film.render((k-12)/film.FPS,(k+1)/film.FPS,rawdir)
        post.still(t,rawdir,str(dest))
        entries.append((t,dest))
    store('T076',slug,entries,film.DUR,'原 Manim 和磷光渲染，采用随片 SRT 字幕时间')

if __name__=='__main__':
    for code in sys.argv[1:] or ['T004','T074','T076','T090','T096']:
        {'T004':city,'T074':firefly,'T076':scope,'T090':lambda:captions('archive-lighttable'),
         'T096':lambda:captions('data-physical')}[code]()
