"""Hash H.264 elementary streams independently from speech, container tags and subtitles."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from collections import defaultdict
import hashlib,subprocess,json
root=Path(__file__).resolve().parents[2]
out=root/'test-results/studio/films'
manifest=out/'video-streams.json'
old=json.loads(manifest.read_text()) if manifest.exists() else {}
def verify(video):
    code=video.parent.name
    full=hashlib.sha256(video.read_bytes()).hexdigest()
    if old.get(code,{}).get('sha256')==full:return code,old[code]
    raw=subprocess.check_output([root/'.local/bin/ffmpeg','-nostdin','-v','error','-i',video,'-map','0:v:0','-c:v','copy','-f','h264','-'])
    assert len(raw)>1000
    return code,dict(sha256=full,h264=hashlib.sha256(raw).hexdigest())
with ThreadPoolExecutor(max_workers=2) as pool:items=dict(pool.map(verify,sorted(out.glob('T*/film.mp4'))))
byVideo=defaultdict(list)
for code,item in items.items():byVideo[item['h264']].append(code)
manifest.write_text(json.dumps(items,indent=1)+'\n')
print(len(items),'MP4',len(byVideo),'distinct picture streams')
for duplicates in byVideo.values():
    if len(duplicates)>1:print('duplicates',duplicates)
assert len(byVideo)==len(items)
