"""Measure same-position motion around identical JPEG samples, independently of stream hash."""
import hashlib, json, subprocess, shutil, sys
from pathlib import Path
from itertools import combinations
from concurrent.futures import ThreadPoolExecutor
import numpy as np
root=Path(__file__).resolve().parents[2]
films=root/'test-results/studio/films'
third='--third' in sys.argv
out=films/'quality'/('third' if third else 'second')
before=out/'before'
targets=[18,22,40,156,209,225,268,287,291,321,341,342,370,380,421,470,487,527,551]
if third:
    targets=sorted([15,169,38,26,126,174,36,39,61,66,122,77,96,139,155,148,151,147,195,386,405,411,
        408,442,466,469,475,482,483,486,490,501,505,512,552,
        199,239,243,245,248,263,282,314,319,344,351,359,363,365,367,375,376,378])
selected=[f'T{i:03}' for i in targets]
def read(p): return json.loads(p.read_text())
def write(p,data): p.write_text(json.dumps(data,ensure_ascii=False,indent=1)+'\n')
previous={r['code']:r for r in read(before/'manifest.json') if r['film']}
# Always use the 62 groups recorded between the first round and the second.
matches=read(films/'quality/second/before/shared.json')['matchingPreviewFiles']
initial='--before' in sys.argv
dest=before if initial else out
current={r['code']:r for r in read(films/'manifest.json') if r['film']}
changed={c:dict(before=previous[c]['sha256'],after=v['sha256']) for c,v in current.items() if previous[c]['sha256']!=v['sha256']}
assert set(changed)==(set() if initial else set(selected)),sorted(changed)
if initial:
    unresolved=[(i+1,row) for i,row in enumerate(read(before/'shared.json')['matchingPreviewFiles']) if len({s[:4] for s in row if s[:4] not in selected})>1]
    print('unresolved',unresolved)
if not initial:write(dest/'changed.json',changed)
def decode(code):
    m=current[code]
    file=films/code/'film.mp4'
    assert hashlib.sha256(file.read_bytes()).hexdigest()==m['sha256']
    n=int(m['frames'])
    if code in selected:
        count=len(m['cuts'])
        positions=[round(n*(i+.5)/count) for i in range(count)] if count>1 else [round(n*p) for p in [.06,.5,.94]]
        rule='+'.join('eq(n\\,'+str(f)+')' for f in positions)
        vf='select='+rule+',tile='+str(len(positions))+'x1'
        subprocess.run([root/'.local/bin/ffmpeg','-nostdin','-v','error','-threads','1','-y','-i',file,'-vf',vf,'-q:v','2','-frames:v','1',dest/(code+'.jpg')],check=True)
        if initial:
            for name in ['film.json','receipt.json','TIMELINE.md','film.mp4','index.html']:
                (before/code).mkdir(exist_ok=True)
                if not (before/code/name).exists():shutil.copy(file.parent/name,before/code/name)
    buf=subprocess.check_output([root/'.local/bin/ffmpeg','-nostdin','-v','error','-threads','1','-i',file,'-map','0:v',
        '-vf','scale=96:54:flags=area','-pix_fmt','rgb24','-f','rawvideo','-'])
    return code,np.frombuffer(buf,np.uint8).reshape(n,54,96,3)
codes=sorted({name[:4] for groups in matches for name in groups}|set(selected))
with ThreadPoolExecutor(2) as pool:raw=dict(pool.map(decode,codes))
# Use equal in-shot phases for each clip. Exclude the outer 15 percent of the shot, which may have transitions.
phases=np.arange(.15,.86,.05)
def describe(name):
    code=name[:4]
    r=current[code]
    sample=(int(name[5])+.5)/3
    count=len(r['cuts'])
    at=sample*count
    idx=int(at)
    frames=np.rint((idx+phases)*r['frames']/count).astype(int)
    return dict(file=name,code=code,shot=r['cuts'][idx],phase=round(at-idx,4),sampleFrames=frames.tolist())
def compare(a,b):
    x=raw[a['code']][a['sampleFrames']].astype(np.int16)
    y=raw[b['code']][b['sampleFrames']].astype(np.int16)
    diff=np.abs(x-y)
    return dict(pair=[a['file'],b['file']],rgbDifference=round(float(diff.mean()),3),
        sameArea=round(float((diff.max(axis=3)<=8).mean()),5),
        similarFrames=int((diff.mean(axis=(1,2,3))<4).sum()))
rows=[]
for i,names in enumerate(matches):
    inputs=[describe(n) for n in names]
    pairs=[compare(a,b) for a,b in combinations(inputs,2) if a['code']!=b['code']]
    large=any(r['similarFrames']>=12 and r['sameArea']>=.9 for r in pairs)
    # Group 1 and 62 are animated sale bands. 16 is a cut boundary, while 47, 49, 58 repeat beyond the transition.
    category=('重复主镜头' if large else '未见持续大面积重复')
    if inputs[0]['shot']=='bands' and large:category='重复促销条带'
    elif all(e['phase']==0 for e in inputs) and not large:category='共用切换起帧'
    rows.append(dict(group=i+1,category=category,large=large,inputs=inputs,pairs=pairs))
write(dest/'overlap.json',rows)
for r in rows:
    print(r['group'],r['category'],' '.join(f"{a['code']}/{a['shot']}" for a in r['inputs']),[(p['rgbDifference'],p['sameArea'],p['similarFrames']) for p in r['pairs']])
