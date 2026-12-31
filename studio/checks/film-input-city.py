"""T004 footage samples only. Use only integer seconds within the source window at the recorded film frame. No motion blending.
Run using .local/opus-repair/venv/bin/python -B studio/checks/film-input-city.py.
"""
from pathlib import Path
import hashlib,json,subprocess,os,sys
from PIL import Image,ImageStat
import numpy as np
root=Path(__file__).resolve().parents[2]
fixed=root/'studio/fari/services/web/toonflow/deploy/opuscar/library/styles/city-symphony/demo'
demo=root/'.local/extended-repair/T004'
out=root/'test-results/studio/reference/film-inputs'
stills=out/'original-stills'
destination=out/'T004'
destination.mkdir(exist_ok=True)
os.environ['PATH']=str(root/'.local/bin')+':'+os.environ['PATH']
sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
for file in ['shots.py','timeline.py','prep.py','render.py']:
    assert sha(fixed/'tools'/file)==sha(demo/'tools'/file)
sys.path.insert(0,str(demo/'tools'))
import render,prep
from shots import SHOTS,CLIPS
from timeline import FPS,DUR
original_reader=render.Reader
source={i['name']:i for i in map(json.loads,(demo/'SOURCES.jsonl').read_text().splitlines())}
needed=[]
meta={'code':'T004','scope':'independent camera samples only','fullOriginal':False,'frames':[],'omitted':[]}
def image(key,cid):
    p=stills/(key+'.jpg')
    ref=json.loads(p.with_suffix('.json').read_text())
    assert sha(p)==ref['sha256']
    filt=[]
    src=CLIPS[cid]['src']
    if src in prep.PRE:filt.append(prep.PRE[src])
    filt.append('scale=1920:1080:flags=lanczos')
    data=subprocess.check_output(['ffmpeg','-v','error','-i',p,'-vf',','.join(filt),'-pix_fmt','rgb24','-frames:v','1','-f','rawvideo','-'])
    return np.frombuffer(data,np.uint8).reshape(1080,1920,3)
def sample(shot):
    cid=shot['id'] if shot['kind']=='clip' else shot['right']
    clip=CLIPS[cid]
    source_id={'fw':'fw16'}.get(clip['src'],clip['src'])
    assert source_id in source
    at=clip['s0']+(100 if source_id=='fw16' else 0)
    boundaries=prep.speed_curve(clip['speed'],clip['n'])+at
    when=int(np.ceil(at))
    if when>=boundaries[-1]-1e-6:
        meta['omitted'].append(shot['id']+' has no integer second in its source interval')
        return
    frame=int(np.searchsorted(boundaries,when+1e-6,side='right')-1)
    times=boundaries[frame:frame+2].tolist()
    assert times[0]-1e-6<=when<times[1]
    key=f'{source_id}-{when}'
    if not (stills/(key+'.jpg')).is_file():needed.append(key)
    if '--plan' in sys.argv:return
    plate=image(key,cid)
    class Reader:
        def __new__(cls,k,skip=0):
            if k!=cid:return original_reader(k,skip)
            assert skip==frame
            return object.__new__(cls)
        def next(self):return plate
        def close(self):pass
    render.Reader=Reader
    render.ST=render.State()
    outframe=round(shot['t0']*FPS)+frame
    assert outframe<round(shot['t1']*FPS)
    t=outframe/FPS
    f=destination/f'{outframe:04d}.jpg'
    sys.argv=['render.py','--still',str(t),str(f)]
    render.main()
    with Image.open(f) as preview:
        assert preview.size==(1920,1080) and max(ImageStat.Stat(preview).stddev)>6
    meta['frames'].append(dict(shot=shot['id'],source=source_id,sourceFiles=[key],sourceWindow=times,sourceSeconds=when,mode="single JPEG, temporal effects excluded",time=t,frame=outframe,filename=f.name,sha256=sha(f)))
    (destination/'result.json').write_text(json.dumps(meta,indent=1,ensure_ascii=False)+'\n')
for shot in SHOTS:
    if shot['kind']=='clip' and shot['src'] in ['nyim','fw','earth','mbn','pcm','empty','cav']:
        if shot.get('fx')=='trails':
            meta['omitted'].append('s08_oculus requires full motion history, only raw source at 88 s is available')
            continue
        sample(shot)

    elif shot['kind']=='split':sample(shot)
print('samples',len(meta['frames']))
print(' '.join(q.replace('-',':') for q in needed))
