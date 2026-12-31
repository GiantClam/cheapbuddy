"""Run T004's actual renderer for all available contiguous footage at the original frame numbers.
Use .local/opus-repair/venv/bin/python -B. No audio, network, or placeholder images.
"""
from pathlib import Path
import json,runpy,os,sys,subprocess,shutil,hashlib
from PIL import Image
if not __debug__:raise RuntimeError('checks require Python without -O')
c=runpy.run_path(str(Path(__file__).with_name('originals39-city.py')))
OUT,W,ROOT,DEMO,read,write,digest=[c[k] for k in ('OUT','W','ROOT','DEMO','read','write','digest')]
prior=ROOT/'.local/extended-repair/T004'
sha=lambda p:digest(p.read_bytes())
ff=ROOT/'.local/bin'
os.environ['PATH']=str(ff)+':'+os.environ.get('PATH','')
for dirname in ('tools','work/clips','raw','fonts'):(W/dirname).mkdir(exist_ok=True,parents=True)
manifest={}
def copy(src,dst):
    shutil.copyfile(src,dst)
    manifest[str(dst.relative_to(W))]=sha(dst)
for name in ['shots.py','prep.py','timeline.py','render.py']:
    assert sha(prior/'tools'/name)==sha(DEMO/'tools'/name)
    copy(prior/'tools'/name,W/'tools'/name)
for name in ['fonts','raw','work/clips']:
    for p in sorted((prior/name).iterdir()):
        if name=='raw' and p.suffix!='.jpg':continue
        if name=='work/clips' and p.suffix!='.mp4':continue
        if p.is_file():copy(p,W/name/p.name)
sys.path.insert(0,str(W/'tools'))
import render
from shots import SHOTS,CLIPS
assert render.FPS==30 and render.NF==1560
def probe(file,count):
    stream,=json.loads(subprocess.check_output([ff/'ffprobe','-v','error','-count_frames','-show_streams','-of','json',file]))['streams']
    assert stream['codec_type']=='video' and int(stream['nb_read_frames'])==count
    return {k:stream[k] for k in ('codec_name','codec_type','width','height','nb_read_frames','duration')}
mbn='--mbn' in sys.argv
if mbn:
    source=read(OUT/'mbn-track.json')
    assert source['frames']>=76 and source['audioBytesRequested']==0
    assert sha(W/'raw/mbn.ogv')==source['sha256']
    run=subprocess.run([sys.executable,'-B','tools/prep.py','s12_mbridge','--force','-j','1'],cwd=W,
                      check=True,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True)
    assert 'repeats the last one' not in run.stdout and 'ran out of frames' not in run.stdout
    print(run.stdout.strip(),flush=True)
    manifest['work/clips/s12_mbridge.mp4']=sha(W/'work/clips/s12_mbridge.mp4')
usable={p.stem for p in (W/'work/clips').glob('*.mp4') if p.stem in CLIPS and (p.stem!='s12_mbridge' or mbn)}
for key in sorted(usable):
    probe(W/f'work/clips/{key}.mp4',CLIPS[key]['n'])
shots=[]
selection=[]
for shot in SHOTS:
    name=shot['id'];kind=shot['kind']
    a,b=round(shot['t0']*30),round(shot['t1']*30)
    if mbn and name!='s12_mbridge':continue
    if kind=='clip' and name not in usable:continue
    if kind=='photo' and not all((W/f'raw/{key}.jpg').is_file() for key in shot['names']):continue
    if kind=='flicker' and {shot['a'],shot['b']}-usable:continue
    if kind=='flash':
        # Preserve the beginning of this retake sequence only as far as all
        # originally referenced cached frames exist. No fallback specimens.
        n=0
        for sid,num in zip(render.FLASH_SRC,render.FLASH_LEN):
            if sid not in {s['shot'] for s in shots}:break
            n+=num
        b=a+n
        assert n==20
    if kind in ('split','grid'):continue
    assert kind in ('clip','photo','flicker','black','page','flash')
    shots.append(dict(shot=name,kind=kind,first=a,stop=b,position=len(selection)))
    selection.extend(range(a,b))
assert len(selection)==len(set(selection)) and all(0<=i<render.NF for i in selection)
print('Selected',len(selection),len(shots),flush=True)
# The only modified iterator is main's loop over timeline indices. Preserve
# the original shot start, time-dependent grain, font, transitions and grading.
def available(*args):
    if args==(render.NF,) and sys._getframe(1).f_code==render.main.__code__:return selection
    return range(*args)
render.range=available
orig=render.Reader.next
def checked_next(self):
    previous=self.last
    value=orig(self)
    assert value is not None and value is not previous,'unexpected missing source frame'
    return value
render.Reader.next=checked_next
label='mbn' if mbn else 'existing'
destination=W/(label+'-rendered.mp4')
sys.argv=['render.py',str(destination)]
render.main()
meta=probe(destination,len(selection))
(W/'texts.json').replace(W/(label+'-texts.json'))
record=dict(checked=meta,manifest=manifest,originalFrameNumbers=selection,shots=shots,renderSHA256=sha(destination),
       output=destination.name,fullOriginal=False,imagesOnly=True)
write(OUT/(label+'-rendered.json'),record)
print('decoded',len(selection),flush=True)
