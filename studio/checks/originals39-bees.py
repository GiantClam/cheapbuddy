"""Read only selected VP9 packets of the two T001 Commons originals.
Never request Opus payload bytes. All reads, including metadata, are cached.
The two file layouts are pinned; this is not a general Matroska parser.
"""
from pathlib import Path
import json, hashlib, sys, time, struct, subprocess
from urllib.parse import urlsplit
import requests

if not __debug__:raise RuntimeError('Run with assertions enabled')
project=Path(__file__).resolve().parents[2]
home=project/'.local/originals39/bees'
report=project/'test-results/studio/reference/originals39/bees'
sources=project/'studio/fari/services/web/toonflow/deploy/opuscar/library/styles/caption-news/demo/SOURCES.jsonl'
rows={r['name']:r for r in map(json.loads,sources.read_text().splitlines())}
fixed={
 'v_rows':('84cf60a4be1382f4e6d29d4a64940820',21651560,346,528,21651313,25,[(14600,19280),(28000,29680)]),
 'v_entrance':('6f6298048788e9feaf3d5927e585dd90',201762570,340,539,201757863,30,[(400000,404000),(420000,425400)])}
source_sha1={'v_rows':'240cfc88ac327cb17fd553346d8c77c10b0e9d6f','v_entrance':'248e13888142a14a5c9bf9f324bea0456f1f001b'}
def sha(b):return hashlib.sha256(b).hexdigest()
def store(path,b):
    if path.exists():assert path.read_bytes()==b,path
    else:
        with path.open('xb') as f:f.write(b)
def save(path,obj):store(path,(json.dumps(obj,indent=1,ensure_ascii=False)+'\n').encode())

def intb(b):return int.from_bytes(b,'big')
def vsize(b):return 9-b.bit_length()
def vint(data,offset):
    n=vsize(data[offset])
    assert 0<n<=8 and offset+n<=len(data)
    return intb(data[offset:offset+n])&((1<<(7*n))-1),offset+n
def elements(b):
    pos=0
    while pos<len(b):
        size=vsize(b[pos])
        assert 0<size<=4
        typ=intb(b[pos:pos+size])
        length,s=vint(b,pos+size)
        pos=s+length
        assert pos<=len(b)
        yield typ,b[s:pos]
    assert pos==len(b)
def content(b,kind):
    (value,)= [v for k,v in elements(b) if k==kind]
    return value
def field(b,kind):return intb(content(b,kind))

class Reader:
    def __init__(self,name,session):
        self.name=name
        self.etag,self.size,self.start,self.end,self.cues,self.fps,self.spans=fixed[name]
        self.row=rows[name]
        self.url=self.row['url']
        self.session=session
        self.local=None
        if '--local' in sys.argv:
            assert '--online' not in sys.argv
            # Only independently supplied, complete, pinned Commons originals.
            path=home/'supplied'/(name+'.webm')
            assert path.stat().st_size==self.size
            self.local=path.read_bytes()
            assert hashlib.sha1(self.local).hexdigest()==source_sha1[name]
            assert hashlib.md5(self.local).hexdigest()==self.etag
        self.count=0
        self.index=[]
        self.folder=home/name/'ranges'
        self.folder.mkdir(parents=True,exist_ok=True)
        report.mkdir(parents=True,exist_ok=True)
        assert self.row['license']=='CC BY 3.0'
        assert self.row['fps']==str(self.fps)+'/1'
        assert urlsplit(self.url).netloc=='upload.wikimedia.org'
        assert self.url.startswith('https://upload.wikimedia.org/wikipedia/commons/')
    def get(self,start,end,kind):
        assert 0<=start<end<=self.size and end-start<1500000
        p=self.folder/f'{start}_{end}.bin'
        if self.local is not None:
            b=self.local[start:end]
            if p.exists():assert b==p.read_bytes()
        elif p.is_file():b=p.read_bytes()
        else:
            if '--online' not in sys.argv:raise RuntimeError(f'Uncached {self.name} {start}-{end-1}')
            if self.count>=22:raise RuntimeError('Per-run safety budget exhausted, already cached ranges retained')
            self.count+=1
            h={'Range':f'bytes={start}-{end-1}','Accept-Encoding':'identity','User-Agent':'CheapBuddy/1.0 (https://cheapbuddy.com; public VP9 archival excerpts only)'}
            t=time.monotonic()
            with self.session.get(self.url,stream=True,headers=h,timeout=20,allow_redirects=False) as resp:
                if resp.status_code!=206:raise RuntimeError(('stopped',resp.status_code,resp.headers.get('Retry-After'),self.name,start,end))
                assert resp.headers['Content-Range']==f'bytes {start}-{end-1}/{self.size}'
                assert resp.headers['ETag'].strip('"')==self.etag
                assert resp.headers['Content-Type']=='video/webm'
                assert resp.headers.get('Content-Encoding','identity')=='identity'
                b=resp.raw.read(end-start+1)
                assert len(b)==end-start
            store(p,b)
            # One transfer at a time. Restrict this verification to small samples.
            time.sleep(max(0,10-(time.monotonic()-t)))
        assert len(b)==end-start
        self.index.append(dict(start=start,end=end-1,kind=kind,sha256=sha(b)))
        return b
    def parse(self):
        seg=self.get(0,61,'ebml-segment')
        assert seg[43:47]==bytes.fromhex('18538067') and vint(seg,47)==(self.size-55,55)
        assert seg[55:59]==bytes.fromhex('114d9b74') and vint(seg,59)[1]==61
        heads=self.get(61,61+vint(seg,59)[0],'seekhead')
        seek={field(b,0x53ab):55+field(b,0x53ac) for tag,b in elements(heads) if tag==0x4dbb}
        assert seek[0x1654ae6b]==self.start and seek[0x1c53bb6b]==self.cues
        meta=self.get(seek[0x1549a966],self.end,'metadata')
        assert field(content(meta,0x1549a966),0x2ad7b1)==1000000
        v,a=[b for typ,b in elements(content(meta,0x1654ae6b)) if typ==0xae]
        assert field(v,0xd7)==1 and field(v,0x83)==1 and content(v,0x86)==b'V_VP9'
        assert field(a,0xd7)==2 and field(a,0x83)==2 and content(a,0x86)==b'A_OPUS'
        assert field(v,0x9c)==field(a,0x9c)==0
        assert (field(content(v,0xe0),0xb0),field(content(v,0xe0),0xba))==(self.row['w'],self.row['h'])
        idx=content(self.get(self.cues,self.size,'cue-index'),0x1c53bb6b)
        points=[]
        for typ,b in elements(idx):
            assert typ==0xbb
            desc=content(b,0xb7)
            assert field(desc,0xf7)==1
            points.append((field(b,0xb3),field(desc,0xf1)+55,field(desc,0xf0)))
        assert points==sorted(points)
        return points
    def window(self,key,end):
        start,cluster,rel=key
        frame=[]
        skipped=[]
        d=self.get(cluster,cluster+12,'cluster-info')
        assert d[:4]==bytes.fromhex('1f43b675')
        size,header=vint(d,4)
        assert header==12 and size>rel
        stop=cluster+header+size
        pos=cluster+header
        clk=self.get(pos,pos+6,'cluster-clock')
        assert clk[0]==0xe7 and (clk[1]&128) and (clk[1]&127) in range(1,5)
        timestamp=intb(clk[2:2+(clk[1]&127)])
        pos+=rel
        head=b''
        print('extract',self.name,key,'end',end,'clusterBase',timestamp,flush=True)
        while True:
            if pos==stop:
                # FFmpeg may split a cluster before the next keyframe.
                # Continue only if the indexed time window really needs it.
                assert frame and frame[-1]['ms']+1000/self.fps<end
                cluster=stop
                assert cluster+12<self.cues
                d=self.get(cluster,cluster+12,'cluster-info')
                assert d[:4]==bytes.fromhex('1f43b675')
                size,header=vint(d,4)
                assert header==12 and size>6
                pos=cluster+header
                stop=pos+size
                clk=self.get(pos,pos+6,'cluster-clock')
                assert clk[0]==0xe7 and (clk[1]&128) and (clk[1]&127) in range(1,5)
                timestamp=intb(clk[2:2+(clk[1]&127)])
                pos+=2+(clk[1]&127)
                head=b''
            assert pos+6<=stop,(pos,stop)
            # Six bytes never exceed a SimpleBlock's structural header:
            # ID + size + TrackNumber + signed timecode + flags.
            if not head:head=self.get(pos,pos+6,'block-id')
            assert len(head)==6 and head[0]==0xa3,(pos,head.hex())
            count,off=vint(head,1)
            assert 4<=count and off<=5 and head[off] in (129,130)
            nxt=pos+off+count
            assert nxt<=stop
            if head[off]==130:
                skipped.append((pos+off+4,nxt))
                head=b''
            else:
                # VP9 block followed by up to six structural bytes at next block.
                suffix=6 if nxt+6<=stop else 0
                raw=head+self.get(pos+6,nxt+suffix,'vp9+header' if suffix else 'vp9')
                assert not raw[off+3]&6
                t=timestamp+int.from_bytes(raw[off+1:off+3],'big',signed=True)
                assert t==start and raw[off+3]&128 if not frame else t>frame[-1]['ms']
                sample=raw[off+4:nxt-pos]
                frame.append(dict(ms=t,offset=pos+off+4,size=len(sample),sha256=sha(sample)))
                store(self.folder.parent/f'{t:07d}.vp9',sample)
                head=raw[nxt-pos:]
                if len(frame)%20==0:print('VP9',self.name,t,len(frame),'skips',len(skipped),flush=True)
                if t+1000/self.fps+.7>=end:break
            pos=nxt
        return frame,skipped
    def decode(self,frames,kind):
        row=self.row
        buf=bytearray(struct.pack('<4sHH4sHHIIII',b'DKIF',0,32,b'VP90',row['w'],row['h'],1000,1,len(frames),0))
        for frame in frames:
            sample=(self.folder.parent/f"{frame['ms']:07d}.vp9").read_bytes()
            assert sha(sample)==frame['sha256'] and len(sample)==frame['size']
            buf.extend(struct.pack('<IQ',len(sample),frame['ms']))
            buf.extend(sample)
        data=subprocess.check_output([project/'.local/bin/ffmpeg','-nostdin','-v','error','-xerror','-f','ivf','-i','pipe:0',
           '-map','0:v:0','-an','-fps_mode','passthrough','-enc_time_base','1:1000','-f','framehash','-'],input=buf).decode()
        assert '#tb 0: 1/1000' in data
        assert '#dimensions 0: '+str(row['w'])+'x'+str(row['h']) in data
        decoded=[line.split(',')for line in data.splitlines()if not line.startswith('#')]
        assert len(decoded)==len(frames)
        for packet,decoded_row in zip(frames,decoded):
            assert int(decoded_row[2])==packet['ms']-frames[0]['ms']
            packet['decodedSHA256']=decoded_row[5].strip()
        store(self.folder.parent/(kind+'.ivf'),bytes(buf))
        return sha(buf)
    def run(self):
        cues=self.parse()
        allframes=[]
        skipped=[]
        targets=[]
        for lo,hi in self.spans:
            i=max(i for i,t in enumerate(cues) if t[0]<=lo)
            while cues[i][0]<hi:
                targets.append((cues[i],min(hi,cues[i+1][0])))
                i+=1
        print(self.name,'targets',targets,flush=True)
        kind='local' if self.local is not None else 'ranges'
        if '--probe' in sys.argv:
            assert self.name=='v_rows'
            targets=[(targets[0][0],13760)]
            kind='preroll'
        if '--keyframes' in sys.argv:
            targets=[(key,key[0]+1) for key,_ in targets if any(a<=key[0]<b for a,b in self.spans)]
            kind='keyframes'
            assert targets
        if '--tail' in sys.argv:
            assert self.name=='v_rows'
            targets=[(key,19120) for key,_ in targets if key[0]==18800]
            assert len(targets)==1
            kind='tail'
        for key,end in targets:
            frames,skip=self.window(key,end)
            assert abs(frames[-1]['ms']+1000/self.fps-end)<=1000/self.fps+1,(frames[-1],end)
            allframes+=frames;skipped+=skip
        for a,b in skipped:assert all(r['end']<a or r['start']>=b for r in self.index)
        digest=self.decode(allframes,kind)
        result=dict(name=self.name,source=self.url,author=self.row['credit'],license=self.row['license'],width=self.row['w'],height=self.row['h'],fps=self.fps,
            etag=self.etag,totalSize=self.size,track='V_VP9',metadataSourceSHA256=sha(sources.read_bytes()),status=None if self.local else 206,
            input='supplied' if self.local else 'range-cache',ivfSHA256=digest,sourceSHA1=source_sha1[self.name],
            audioPayloadBytesRequested=0,skippedOpusRangesExclusive=skipped,ranges=self.index,frames=allframes,windows=self.spans,
            completeRequestedWindows=kind in ('ranges','local'),actualWindows=targets)
        save(report/(self.name+'-'+kind+'.json'),result)
        print('complete',self.name,len(allframes),len(skipped),flush=True)
if __name__=='__main__':
    with requests.Session() as s:
        for name in (x for x in sys.argv[1:] if x in fixed):Reader(name,s).run()
