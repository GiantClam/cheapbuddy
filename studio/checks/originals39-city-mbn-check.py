"""Verify the first actual Theora shot and the previous Commons sample independently."""
from pathlib import Path
import runpy,subprocess
from PIL import Image,ImageChops,ImageStat
if not __debug__:raise RuntimeError('run without -O')
cfg=runpy.run_path(str(Path(__file__).with_name('originals39-city.py')))
OUT,W,ROOT,R,read,write,digest=[cfg[k] for k in ('OUT','W','ROOT','R','read','write','digest')]
source=W/'raw/mbn.ogv'
known=read(OUT/'mbn-track.json')
assert digest(source.read_bytes())==known['sha256']
ff=ROOT/'.local/bin/ffmpeg'
prior=R/'film-inputs/original-stills/mbn-1.jpg'
assert digest(prior.read_bytes())==read(prior.with_suffix('.json'))['sha256']
raw=OUT/'mbn-at-1.png'
subprocess.run([ff,'-v','error','-nostdin','-xerror','-y','-ss','1.0','-i',source,'-an','-frames:v','1',raw],check=True)
with Image.open(raw) as r,Image.open(prior) as p:
    assert r.size==p.size==(1920,1080)
    diff=round(sum(ImageStat.Stat(ImageChops.difference(r.convert('RGB'),p.convert('RGB'))).mean)/3,4)
frames=read(OUT/'mbn-frames.json')
assert [f['frame'] for f in frames]==list(range(405,420))
report=dict(track=known,requestedSeconds=[1,2.5],renderedFilmFrames=[405,419],sourceSample=raw.name,
            exactSampleSHA256=digest(raw.read_bytes()),priorSample=prior.name,priorSHA256=digest(prior.read_bytes()),
            sampleRGBMeanAbsoluteDelta=diff,comparisonMean=round(sum(r['mae'] for r in frames)/len(frames),4),
            maximumDelta=max(r['mae'] for r in frames),minimumDelta=min(r['mae'] for r in frames))
write(OUT/'mbn-check.json',report)
print(report)
