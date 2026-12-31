"""Recheck local output ties to the exact Studio video chunks and render two source frames."""
from pathlib import Path
from hashlib import sha256
from html import escape
from subprocess import check_output,run
import json,sys

if not __debug__:raise RuntimeError('Run without Python -O')
ROOT=Path(__file__).resolve().parents[2]
OUT=ROOT/'test-results/studio/reference/site-tracks'
CACHE=ROOT/'.local/fari-reference'
FF=ROOT/'.local/bin'
IDS=('T001','T004','T005','T042','T056','T057')
CAT=json.loads((OUT.parent/'catalog.json').read_bytes())
def sha(b):return sha256(b).hexdigest()
def audit(code):
 assert code in IDS
 row=CAT['rows'][code]
 meta=json.loads((OUT/(code+'.json')).read_bytes())
 assert meta['id']==row['id'] and meta['url']==row['urls']['v']
 assert meta['commit']==CAT['version']
 assert meta['rangeStatus']==206 and not meta['audioBytesRequested']
 original=CACHE/'full'/(code+'.mp4')
 assert ROOT/meta['file']==original
 buf=original.read_bytes()
 assert sha(buf)==meta['sha256']
 probe=json.loads(check_output([FF/'ffprobe','-v','error','-of','json','-show_packets','-show_entries','packet=size,pos','-show_streams','-count_frames',original]))
 track,=probe['streams']
 assert track['codec_type']=='video' and track['codec_name']=='h264'
 assert (track['width'],track['height'])==(1280,720)
 frames=int(track['nb_read_frames']);fps=int(track['avg_frame_rate'].split('/')[0])
 assert track['avg_frame_rate']==str(fps)+'/1'
 assert frames==meta['frames']==len(probe['packets']) and float(track['duration'])==meta['duration']==frames/fps
 ranges=meta['ranges']
 assert len(ranges)==meta['videoChunks']
 payload=b''.join(buf[int(p['pos']):int(p['pos'])+int(p['size'])] for p in probe['packets'])
 idx=end=0
 for span in ranges:
  n=span['length']
  assert n>0 and end<=span['start'] and span['start']+n<=meta['sourceBytes']
  assert sha(payload[idx:idx+n])==span['sha256']
  idx+=n;end=span['start']+n
 assert idx==len(payload)==meta['videoBytes']
 tile=CACHE/'grid'/row['source']['g']
 local=json.loads((OUT.parent/'grid'/(code+'.json')).read_bytes())
 assert sha(tile.read_bytes())==local['sha256'] and row['urls']['g']==local['url']
 assert int(local['nb_frames'])==100 and (local['width'],local['height'])==(640,360)
 offsets=[frames*f//100 for f in (20,65)]
 pattern=OUT/(code+'-seek-%d.png')
 run([FF/'ffmpeg','-v','error','-xerror','-y','-nostdin','-i',original,'-vf',
   'select=eq(n\\,%d)+eq(n\\,%d)'%tuple(offsets),'-fps_mode','vfr','-c:v','png',str(pattern)],check=True)
 shots=[]
 for i,(t,n) in enumerate(zip((20,65),offsets),1):
  target=OUT/f'{code}-{t}.png'
  img=OUT/f'{code}-seek-{i}.png'
  img.replace(target)
  data=target.read_bytes()
  assert data[1:4]==b'PNG' and int.from_bytes(data[16:20],'big')==1280 and int.from_bytes(data[20:24],'big')==720
  shots.append(dict(fraction=t/100,index=n,targetSeconds=frames*t/(100*fps),sampleSeconds=n/fps,sha256=sha(data),file=target.name))
 assert shots[0]['sha256']!=shots[1]['sha256']
 print(code,frames,meta['duration'],fps,len(ranges),offsets,flush=True)
 return {k:v for k,v in meta.items() if k not in ('ranges','metadata')}|dict(name=row['name'],fps=fps,sourcePacketsSha256=sha(payload),gridURL=local['url'],gridSha256=local['sha256'],shots=shots)
def gallery(rows):
 out=['''<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
 <title>Studio 详情 · 六条原站画面轨</title>
 <style>body{background:#081420;color:#ecf3f7;font:16px/1.65 system-ui,sans-serif;max-width:1420px;margin:auto;padding:3vw}
 h1{font-size:clamp(24px,4vw,38px);margin-bottom:0}h2{font-size:20px;margin:2.2em auto .4em}p{color:#bdced8}
 section{display:grid;gap:1.2em;grid-template-columns:repeat(auto-fit,minmax(min(100%,435px),1fr))}figure{margin:0}
 a{color:#6fe7b5;text-decoration:none}img{display:block;border-radius:12px;width:100%;height:auto;margin:.5em auto}
 small{display:block;font-variant-numeric:tabular-nums;color:#b3c5d1}nav{display:flex;flex-wrap:wrap;gap:18px}</style>
 <h1>Fari Studio · 六个演示的原始画面</h1>
 <p>每部展示 20% 和 65% 时点对应的画面，点击可放大。均来自官方详情影片的视频轨，逐帧校验，不含音频。已合成画面不能替代工程所用的原图、视频分层或波形数据。</p>
 <nav><a href="README.md">核验方法</a><a href="summary.json">校验表</a><a href="../inputs-needed.csv">工程缺件</a></nav>''']
 for r in rows:
  code=r['code']
  out.append(f'<h2 id="{code}">{code} · {escape(r["name"])}　<a href="{code}.json">分段明细 ↗</a></h2><small>{r["duration"]} 秒 · {r["width"]} × {r["height"]} · {r["fps"]} fps · {r["frames"]} 帧 · {r["videoChunks"]} 个视频分段</small><section>')
  for s in r['shots']:
   out.append(f'<figure><a href="{s["file"]}"><img width="1280" height="720" alt="{code} {s["fraction"]:.0%}" src="{s["file"]}"></a><figcaption>{s["fraction"]:.0%}　目标 {s["targetSeconds"]:g} 秒 · 第 {s["index"]} 帧 · {s["sampleSeconds"]:.3f} 秒</figcaption></figure>')
  out.append('</section>')
 (OUT/'index.html').write_text(''.join(out)+'</html>')
def verify_browser():
 from playwright.sync_api import sync_playwright
 result=[]
 with sync_playwright() as p:
  browser=p.chromium.launch(channel='chrome',headless=True)
  try:
   for w,h in [(1366,880),(390,844)]:
    pg=browser.new_page(viewport={'width':w,'height':h})
    pg.goto((OUT/'index.html').as_uri(),wait_until='networkidle')
    pg.evaluate('Promise.all(Array.from(document.images,i=>i.decode()))')
    assert pg.evaluate('document.images.length===12 && Array.from(document.images).every(i=>i.naturalWidth===1280&&i.naturalHeight===720)')
    assert pg.evaluate('document.documentElement.scrollWidth<=innerWidth')
    result.append(dict(width=w,height=h,images=12,overflow=0))
    pg.close()
  finally:browser.close()
 return result
if __name__=='__main__':
 rows=[audit(c)for c in sys.argv[1:] or IDS]
 if len(rows)==len(IDS) and [r['code'] for r in rows]==list(IDS):
  gallery(rows)
  data={'rows':rows,'browser':verify_browser(),'totalFrames':sum(r['frames'] for r in rows),
    'totalSeconds':sum(r['duration']for r in rows),'chunks':sum(r['videoChunks']for r in rows)}
  (OUT/'summary.json').write_text(json.dumps(data,indent=1,ensure_ascii=False)+'\n')
  print('Audited',data['totalFrames'],data['totalSeconds'],data['chunks'])
