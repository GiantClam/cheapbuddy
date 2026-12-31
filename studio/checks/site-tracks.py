"""Recover six public Fari published MP4 video tracks. Never request audio payload bytes."""
from pathlib import Path
from urllib.request import getproxies
from datetime import datetime,timezone
from email.utils import parsedate_to_datetime
from hashlib import sha256
import aiohttp,asyncio,json,re,struct,subprocess,sys,time

if not __debug__:raise RuntimeError('Range and track checks require Python without -O')
ROOT=Path(__file__).resolve().parents[2]
MEDIA=ROOT/'.local/fari-reference/full'
REPORT=ROOT/'test-results/studio/reference/site-tracks'
CAT=json.loads((REPORT.parent/'catalog.json').read_bytes())
ROWS=CAT['rows']
INPUT=ROOT/'studio/fari/services/web/toonflow/deploy/modes/ui/studioInspirationMedia.json'
MANIFEST=json.loads(INPUT.read_bytes())
assert sha256(INPUT.read_bytes()).hexdigest()==CAT['sources']['modes/ui/studioInspirationMedia.json']
IDS={f'T{i:03}':n for i,n in [(1,1785),(4,1560),(5,1800),(42,1386),(56,1224),(57,1440)]}
FF=ROOT/'.local/bin'
def digest(b):return sha256(b).hexdigest()
def u(b,i=0,w=4):return int.from_bytes(b[i:i+w],'big')
def children(b):
 i=8
 while i<len(b):
  n=u(b,i)
  assert 8<=n<=len(b)-i
  yield b[i+4:i+8],i,b[i:i+n]
  i+=n
def sub(b,key):
 keys=[v for k,i,v in children(b) if k==key]
 assert len(keys)==1
 return keys[0]
def chunks(track):
 md=sub(track,b'mdia')
 role=sub(md,b'hdlr')[16:20]
 st=sub(sub(md,b'minf'),b'stbl')
 sz=sub(st,b'stsz')
 assert u(sz,12)==0 and len(sz)==20+4*u(sz,16)
 lens=[n for n, in struct.iter_unpack('>I',sz[20:])]
 co=sub(st,b'stco')
 assert len(co)==16+u(co,12)*4
 offsets=[n for n, in struct.iter_unpack('>I',co[16:])]
 sc=sub(st,b'stsc')
 assert len(sc)==16+12*u(sc,12)
 table=list(struct.iter_unpack('>III',sc[16:]))
 assert table[0][0]==1
 result=[];j=0;p=0
 for k,o in enumerate(offsets,1):
  if j+1<len(table) and table[j+1][0]==k:j+=1
  count=table[j][1]
  assert table[j][2]==1 and 0<count<=len(lens)-p
  n=sum(lens[p:p+count]);p+=count
  result.append((o,n,role))
 assert p==len(lens)
 return role,result,lens

class Source:
 def __init__(self,s,url):
  self.s=s;self.url=url;self.until=0;self.etag=None;self.size=None;self.retries=0
 async def get(self,a,n):
  assert a>=0 and 0<n<1048576
  end=a+n-1
  h={'Accept-Encoding':'identity','Range':f'bytes={a}-{end}'}
  if self.etag:h['If-Match']=self.etag
  for retry in range(6):
   while self.until>time.monotonic():await asyncio.sleep(max(0,self.until-time.monotonic()))
   try:
    async with self.s.get(self.url,headers=h,allow_redirects=False,proxy=getproxies().get('https')) as r:
     if r.status in (429,503):
      delay=r.headers.get('Retry-After','')
      if delay.isdecimal():wait=int(delay)
      elif delay:
       try:wait=parsedate_to_datetime(delay).timestamp()-time.time()
       except ValueError:wait=30
      else:wait=30*2**retry
      self.until=max(self.until,time.monotonic()+max(5,wait));self.retries+=1
      print('Throttle',r.status,'pause',wait,flush=True);continue
     if r.status in (502,504,500,408):raise asyncio.TimeoutError()
     assert r.status==206,(r.status,a,n)
     cr=r.headers['Content-Range']
     assert cr.startswith(f'bytes {a}-{end}/'),(a,n,cr)
     assert r.headers.get('Content-Encoding','identity')=='identity'
     length=int(cr.split('/')[-1]);etag=r.headers['ETag']
     assert re.fullmatch(r'"[0-9a-fA-F]{32}"',etag)
     if self.etag is None:self.etag=etag;self.size=length
     assert etag==self.etag and self.size==length and end<length
     assert r.content_length in (None,n)
     b=await r.read()
     assert len(b)==n
     return b
   except (aiohttp.ClientError,asyncio.TimeoutError):
    self.retries+=1
    await asyncio.sleep(1+retry)
  raise ValueError(('request failed',a,n))

async def capture(code,s):
 row=ROWS[code]
 url=row['urls']['v']
 assert url==MANIFEST['base']+MANIFEST['full']+MANIFEST['items'][row['key']]['v']
 assert re.fullmatch(r'https://media\.farivideo\.com/prevideos/studio-inspiration/full/opuscar-[a-z0-9-]+-[0-9a-f]{8}\.mp4',url)
 origin=Source(s,url)
 start=0;meta=[];allparts=[];sound=None;video=None;blocks=[]
 for _ in range(5):
  h=await origin.get(start,8);kind=h[4:];n=u(h)
  assert 8<=n<=origin.size-start
  if kind==b'mdat':
   blocks.append((start,h));break
  assert kind in (b'free',b'ftyp',b'moov')
  body=await origin.get(start,n)
  meta.append(dict(offset=start,length=n,sha256=digest(body),box=kind.decode()))
  if kind==b'moov':
   for k,i,tr in children(body):
    if k!=b'trak':continue
    role,parts,lens=chunks(tr)
    allparts.extend(parts)
    if role==b'vide':
     assert video is None
     video=parts;frames=lens
    else:
     assert role==b'soun' and sound is None
     sound=parts
     body=body[:i+4]+b'free'+bytes(len(tr)-8)+body[i+len(tr):]
  blocks.append((start,body));start+=n
 assert kind==b'mdat' and start+n==origin.size and video and sound and len(frames)==IDS[code]
 # Demand a complete disjoint partition of mdat. No bytes of mdat have
 # been requested yet. Only the validated video ranges enter the queue.
 cursor=start+8
 for pos,length,role in sorted(allparts):
  assert pos==cursor and length>0
  cursor+=length
 assert cursor==origin.size
 print(code,len(video),'video ranges',sum(z[1] for z in video),'bytes',flush=True)
 stem=MEDIA/(code+'-'+origin.etag.strip('"'))
 partial=stem.with_suffix('.part');logfile=stem.with_suffix('.jsonl')
 previous={}
 if partial.exists() and logfile.exists():
  for line in logfile.read_bytes().splitlines():
   try:a,n,sha=json.loads(line)
   except ValueError:continue
   previous[a,n]=sha
 mode='r+b' if partial.exists() else 'w+b'
 with partial.open(mode) as sparse,logfile.open('a') as log:
  sparse.truncate(origin.size)
  for pos,b in blocks:sparse.seek(pos);sparse.write(b)
  verify={};queue=asyncio.Queue()
  for a,n,k in video:
   if (a,n) in previous:
    sparse.seek(a)
    if digest(sparse.read(n))==previous[a,n]:
     verify[a]=previous[a,n];continue
   queue.put_nowait((a,n))
  async def worker():
   while not queue.empty():
    a,n=queue.get_nowait()
    b=await origin.get(a,n)
    sparse.seek(a);sparse.write(b);sparse.flush()
    verify[a]=digest(b)
    print(json.dumps([a,n,verify[a]]),file=log,flush=True)
    if len(verify)%200==0:print(code,len(verify),flush=True)
  await asyncio.gather(*(worker() for _ in range(6)))
  assert len(verify)==len(video)
  # Audio ranges in the sparse file must still be empty after resuming.
  for a,n,k in sound:
   sparse.seek(a);assert sparse.read(n)==bytes(n)
 target=MEDIA/(code+'.mp4')
 tmp=MEDIA/(code+'.new.mp4')
 subprocess.run([FF/'ffmpeg','-v','error','-xerror','-nostdin','-y','-f','mov','-i',partial,'-map','0:v:0','-an','-sn','-dn','-c:v','copy','-map_metadata','-1','-movflags','faststart',tmp],check=True)
 probe=json.loads(subprocess.check_output([FF/'ffprobe','-v','error','-show_streams','-count_frames','-show_packets','-show_entries','packet=size,pos','-of','json',tmp]))
 stream,=probe['streams']
 assert stream['codec_name']=='h264' and stream['codec_type']=='video'
 assert (stream['width'],stream['height'])==(1280,720)
 assert int(stream['nb_read_frames'])==len(frames)
 duration=float(stream['duration']);assert abs(duration-len(frames)/(24 if code=='T056' else 30))<.001
 assert [int(x['size'])for x in probe['packets']]==frames
 b=tmp.read_bytes()
 # Reassemble the encoded H.264 packets by their new container offsets.
 # The digest must match each original video chunk, including multi-packet chunks.
 pieces=b''.join(b[int(p['pos']):int(p['pos'])+int(p['size'])] for p in probe['packets'])
 offset=0
 for a,n,k in video:
  assert digest(pieces[offset:offset+n])==verify[a];offset+=n
 assert offset==len(pieces)
 subprocess.run([FF/'ffmpeg','-v','error','-xerror','-nostdin','-i',tmp,'-f','null','-'],check=True)
 tmp.replace(target)
 report=dict(code=code,id=row['id'],url=url,sha256=digest(b),frames=len(frames),duration=duration,width=1280,height=720,
   commit=CAT['version'],file=str(target.relative_to(ROOT)),timestamp=datetime.now(timezone.utc).isoformat(),etag=origin.etag,sourceBytes=origin.size,
   videoBytes=offset,videoChunks=len(video),audioChunksSkipped=len(sound),audioBytesRequested=0,codec='h264',streams=1,
   retries=origin.retries,metadata=meta,rangeStatus=206,packetVerification=True,decode=True,
   ranges=[dict(start=a,length=n,sha256=verify[a])for a,n,k in video])
 (REPORT/(code+'.json')).write_text(json.dumps(report,indent=1)+'\n')
 print(code,'DONE',duration,flush=True)
async def main():
 assert not MEDIA.is_symlink() and not REPORT.is_symlink()
 for path in [MEDIA,REPORT]:path.mkdir(parents=True,exist_ok=True)
 async with aiohttp.ClientSession(connector=aiohttp.TCPConnector(limit=6),timeout=aiohttp.ClientTimeout(total=15),auto_decompress=False,cookie_jar=aiohttp.DummyCookieJar()) as s:
  for code in sys.argv[1:] or IDS:
   assert code in IDS
   await capture(code,s)
if __name__=='__main__':asyncio.run(main())
