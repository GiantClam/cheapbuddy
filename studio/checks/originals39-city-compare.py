"""Decode the original public picture and the local rendering at their actual frame numbers."""
from pathlib import Path
import sys,os,runpy,subprocess,csv
import numpy as np
from PIL import Image
if not __debug__:raise RuntimeError('run without -O')
cfg=runpy.run_path(str(Path(__file__).with_name('originals39-city.py')))
OUT,W,ROOT,R,read,write,digest=[cfg[k] for k in ('OUT','W','ROOT','R','read','write','digest')]
pairs=OUT/'pairs'
pairs.mkdir(exist_ok=True)
site=read(R/'site-tracks/T004.json')
assert site['audioBytesRequested']==0 and site['frames']==1560 and site['decode'] and site['packetVerification']
def decode(path,sha):
    assert digest(path.read_bytes())==sha
    return subprocess.Popen([ROOT/'.local/bin/ffmpeg','-nostdin','-v','error','-xerror','-protocol_whitelist','file',
                        '-i',path,'-an','-vf','scale=1280:720:flags=lanczos','-pix_fmt','rgb24','-f','rawvideo','-'],stdout=subprocess.PIPE)
label='mbn' if '--mbn' in sys.argv else 'existing'
render=read(OUT/f'{label}-rendered.json')
fc=decode(ROOT/site['file'],site['sha256'])
lc=decode(W/render['output'],render['renderSHA256'])
timeline=render['originalFrameNumbers']
frames={n:shot['shot'] for shot in render['shots'] for n in range(shot['first'],shot['stop'])}
assert list(frames)==timeline
result=[]
N=1280*720*3
for frame in range(1560):
    reference=fc.stdout.read(N)
    assert len(reference)==N
    if frame not in frames:continue
    actual=lc.stdout.read(N)
    assert len(actual)==N
    a,b=np.frombuffer(reference,np.uint8),np.frombuffer(actual,np.uint8)
    mae=round(float(np.abs(a.astype(np.int16)-b).mean()),4)
    record=dict(frame=frame,shot=frames[frame],time=round(frame/30,6),mae=mae)
    for kind,blob in [('site',reference),('local',actual)]:
        name=f'{frame:04d}-{kind}.jpg'
        Image.frombytes('RGB',(1280,720),blob).save(pairs/name,quality=90)
        record[kind]='pairs/'+name
        record[kind+'SHA256']=digest((pairs/name).read_bytes())
    result.append(record)
assert not lc.stdout.read(1) and not fc.stdout.read(1) and fc.wait()==0 and lc.wait()==0
assert len(result)==len(timeline)
write(OUT/f'{label}-frames.json',result)
print('pairs',len(result),'MAE',min(r['mae'] for r in result),max(r['mae'] for r in result))
for shot in render['shots']:
    subset=[r for r in result if r['shot']==shot['shot']]
    print(shot['shot'],len(subset),round(float(np.mean([r['mae'] for r in subset])),4),max(r['mae'] for r in subset))
