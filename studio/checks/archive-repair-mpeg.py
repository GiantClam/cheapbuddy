"""Extract only the video packs of the original Internet Archive MPEG-PS.
Read each pack header before requesting a payload. Only stream E0 is allowed."""
from pathlib import Path
import runpy
globals().update(runpy.run_path(str(Path(__file__).with_name('archive-repair-mp4.py'))))
s=sources('T005')['univ']
url=s['url']; folder=work/'T005/boxes';folder.mkdir(exist_ok=True,parents=True)
packet=2048;count=70350852//packet
def batch(batch):
    for j in range(5):
        try:return getbytes(url,batch)
        except Exception:
            if j==4:raise
            time.sleep(j+1)
def pack_headers(start):
    f=folder/f'header-{start}'
    req=[(i*packet,20) for i in range(start,min(start+110,count))]
    if not f.exists():f.write_bytes(b''.join(batch(req)))
    d=f.read_bytes();assert len(d)==len(req)*20
    return [d[i:i+20]for i in range(0,len(d),20)]
headers=[]
with ThreadPoolExecutor(max_workers=2) as pool:
    for i,result in enumerate(pool.map(pack_headers,range(0,count,110))):
        headers.extend(result)
        if i%20==0:print(len(headers),count,flush=True)
def videopacks():
    for i,h in enumerate(headers):
        assert h[:4]==b'\x00\x00\x01\xba' and not h[13]&7 and h[14:17]==b'\x00\x00\x01',(i,h.hex())
        typ=h[17];size=uint(h,18,2)
        if typ==187:
            assert i==0 and size==12
            h=(folder/'pack-header')
            if not h.exists():fetch(url,h,40,[0])
            h=h.read_bytes()
            assert h[32:36]==b'\x00\x00\x01\xe0' and 38+uint(h,36,2)==packet
            yield 0,packet
        elif typ==224:
            assert size<=2028 and size>0
            yield i*packet,20+size
        else:assert typ in (192,190),(i,h.hex())
sections=[]
for i,n in videopacks():
    if sections and sum(sections[-1])==i:sections[-1][1]+=n
    else:sections.append([i,n])
print('video ranges',len(sections),flush=True)
def read_video(j):
    f=folder/f'video-{j}'
    req=sections[j:j+22]
    if not f.exists():f.write_bytes(b''.join(batch(req)))
    assert f.stat().st_size==sum(x[1]for x in req)
    return f
dest=work/'T005/raw/univ.mpeg'
with ThreadPoolExecutor(max_workers=2)as pool,dest.open('wb')as stream:
    for j,f in enumerate(pool.map(read_video,range(0,len(sections),22))):
        stream.write(f.read_bytes())
        if j%20==0:print('read',j*22,len(sections),flush=True)
probe=json.loads(subprocess.check_output(['ffprobe','-v','error','-show_entries','stream=codec_type,width,height,r_frame_rate,start_time,duration','-of','json',dest]))
assert len(probe['streams'])==1
v=probe['streams'][0]
assert v['codec_type']=='video' and v['width']==s['w'] and v['height']==s['h'] and abs(float(v['duration'])-s['dur'])<.1
print(probe)
write(out/'T005/sources/univ.json',dict(url=url,license=s['license'],credit=s.get('credit'),videoOnly=True,headerDigest=sha(b''.join(headers)),packetSize=packet,packetCount=count,sourceRanges=sections,sha256=digest(dest),probe=probe))
