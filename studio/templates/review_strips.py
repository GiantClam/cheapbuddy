"""Collect contact sheets from rendered films for a local visual review."""
from pathlib import Path
import hashlib,json,subprocess
from concurrent.futures import ThreadPoolExecutor
root=Path(__file__).resolve().parents[2]
films=root/'test-results/studio/films'
proof=films/'quality/third'
before={k['code']:k['sha256'] for k in json.loads((proof/'before/manifest.json').read_text()) if k['film']}
def shot(code):
    file=films/code/'film.mp4'
    item=json.loads((file.parent/'film.json').read_text())
    if item['sha256']==before[code]:return
    assert item['sha256']==hashlib.sha256(file.read_bytes()).hexdigest()
    n=item['duration']*24
    frames=[round(n*t) for t in [.125,.375,.625,.875]]
    rule='+'.join('eq(n\\,'+str(f)+')' for f in frames)
    vf='select='+rule+',scale=202:114:force_original_aspect_ratio=decrease,pad=202:114:(ow-iw)/2:(oh-ih)/2,tile=4x1'
    return subprocess.check_output([root/'.local/bin/ffmpeg','-nostdin','-threads','1','-v','error','-i',file,
      '-vf',vf,'-frames:v','1','-pix_fmt','rgb24','-f','rawvideo','-'])
with ThreadPoolExecutor(2) as pool:
    collect={k:v for k,v in zip(before,pool.map(shot,before)) if v}
items=sorted(collect)
for i in range(0,len(items),8):
    group=items[i:i+8]
    dest=proof/f'strips-{1+i//8}.jpg'
    subprocess.run([root/'.local/bin/ffmpeg','-nostdin','-threads','1','-v','error','-y','-f','rawvideo',
        '-pix_fmt','rgb24','-s',f'808x{len(group)*114}','-i','-','-q:v','2','-frames:v','1',dest],
        input=b''.join(collect[g] for g in group),check=True)
    print(dest.name,*group)
