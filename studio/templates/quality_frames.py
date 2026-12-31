"""Decode selected frames from the published MP4s without changing a single source file."""
import json,hashlib,subprocess
from pathlib import Path
root=Path(__file__).resolve().parents[2]
out=root/'test-results/studio/films'
proof=out/'quality'
proof.mkdir(exist_ok=True)
selected=[7,115,119,165,341,487,518,526,551,554,144,13,137,14,121,122,393]
for n in selected:
    code=f'T{n:03}'
    item=json.loads((out/code/'film.json').read_text())
    file=out/code/'film.mp4'
    assert hashlib.sha256(file.read_bytes()).hexdigest()==item['sha256']
    length=len(item['cuts'])
    offsets=[.06,.5,.94] if length==1 else [(i+.5)/length for i in range(length)]
    frames=[round(24*item['duration']*x) for x in offsets]
    rule='+'.join('eq(n\\,'+str(frame)+')' for frame in frames)
    vf='select='+rule+',tile='+str(len(frames))+'x1'
    subprocess.run([root/'.local/bin/ffmpeg','-nostdin','-v','error','-y','-i',file,'-vf',vf,'-q:v','2','-frames:v','1',proof/(code+'.jpg')],check=True)
    print(code,frames)
from collections import defaultdict
# Exact bytes only. Repeated frames are counted per sample, not per second.
groups=defaultdict(list)
for frame in sorted(out.glob('T*/*.jpg')):
    groups[hashlib.sha256(frame.read_bytes()).hexdigest()].append(str(frame.relative_to(out)))
collisions=[items for items in groups.values() if len({s[:4] for s in items})>1]
plans=defaultdict(list)
for file in sorted(out.glob('T*/film.json')):
    row=json.loads(file.read_text())
    if row['family']!='science3d':plans[tuple(row['cuts'])].append(row['code'])
evidence=dict(previewFiles=sum(map(len,groups.values())),distinctJpegs=len(groups),
    sharedSets=len(collisions),templateCount=len({e[:4] for s in collisions for e in s}),
    duplicateCutOrders=[dict(sequence=cuts,codes=codes) for cuts,codes in plans.items() if len(codes)>1],
    matchingPreviewFiles=collisions)
(proof/'shared.json').write_text(json.dumps(evidence,indent=1)+'\n')
# Decode aligned frames from complete MP4s. This is a visual comparison, not a duplicate classifier.
def rgb(code):
    return subprocess.check_output([root/'.local/bin/ffmpeg','-nostdin','-v','error','-threads','1',
            '-i',out/code/'film.mp4','-map','0:v','-vf','scale=96:54:flags=area','-pix_fmt','rgb24','-f','rawvideo','-'])
comparisons=[]
for a,b in [('T013','T137'),('T014','T121'),('T122','T393'),('T487','T551'),('T119','T144')]:
    x,y=rgb(a),rgb(b)
    frameSize=96*54*3
    if len(y)==frameSize*288:
        # Compare the 12-second promo against a 6-second reel at equal normalized time.
        y=b''.join(y[i:i+frameSize] for i in range(0,len(y),frameSize*2))
    assert len(x)==len(y)==frameSize*144
    comparisons.append(dict(codes=[a,b],meanAbsoluteRGB=round(sum(abs(i-j) for i,j in zip(x,y))/len(x),4)))
(proof/'comparisons.json').write_text(json.dumps(dict(size=[96,54],frames=144,range=[0,255],pairs=comparisons),indent=1)+'\n')
