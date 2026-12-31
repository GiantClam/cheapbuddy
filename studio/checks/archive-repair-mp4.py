"""Use only the pinned MP4's metadata and video byte ranges, without audio.
A sparse file keeps the original table, times and seek offsets for ffmpeg.
Any unused byte ranges outside the shot windows stay holes."""
from pathlib import Path
import runpy
imported = __name__!='__main__'
globals().update(runpy.run_path(str(Path(__file__).with_name('archive-repair.py')),run_name='archive_repair'))
def uint(buf,i=0,k=4):return int.from_bytes(buf[i:i+k],'big')
def ranges(code,name):
    folder=work/code/'boxes'/name
    r=sources(code)[name]
    def get(start,n):
        assert n<=20*1024**2
        p=folder/f'{start}-{n}'
        if not p.exists():
            if name=='live4k' and start+n<=14204630:
                with (root/'.local/opus-scenes/T003/header').open('rb')as f:f.seek(start);p.parent.mkdir(exist_ok=True,parents=True);p.write_bytes(f.read(n))
            else:fetch(r['url'],p,n,[start],40)
        return p.read_bytes()
    pieces={};start=0
    for _ in range(9):
        b=get(start,8);n=uint(b);typ=b[4:]
        if n==1:b+=get(start+8,8);n=uint(b,8,8)
        assert n>=len(b),(n,typ)
        pieces[start]=b
        if typ in (b'moov',b'ftyp'):pieces[start]=get(start,n)
        if typ==b'moov':break
        start+=n
    assert typ==b'moov'
    moov=pieces[start]
    def children(data,offset=8):
        while offset<len(data):
            length=uint(data,offset)
            assert length>=8
            yield data[offset+4:offset+8],offset,data[offset:offset+length]
            offset+=length
    def sub(data,key):
        return next((b for k,i,b in children(data) if k==key),None)
    video=None
    for k,i,track in children(moov):
        if k!=b'trak':continue
        mdia=sub(track,b'mdia')
        if sub(mdia,b'hdlr')[16:20]==b'vide':
            assert video is None;video=track
        else:pieces[start]=pieces[start][:i+4]+b'free'+pieces[start][i+8:]
    assert video is not None
    mdia=sub(video,b'mdia'); mdhd=sub(mdia,b'mdhd');rate=uint(mdhd,28 if mdhd[8] else 20)
    stbl=sub(sub(mdia,b'minf'),b'stbl')
    def rows(key,fmt):
        data=sub(stbl,key)
        if not data:return []
        assert len(data)==16+uint(data,12)*struct.calcsize('>'+fmt)
        return list(struct.iter_unpack('>'+fmt,data[16:]))
    stsc=rows(b'stsc','III')
    stco=rows(b'stco','I') or rows(b'co64','Q')
    stsz=sub(stbl,b'stsz')
    assert uint(stsz,12)==0
    lengths=[v[0]for v in struct.iter_unpack('>I',stsz[20:])]
    stts=rows(b'stts','II')
    keys=[v[0]-1 for v in rows(b'stss','I')]
    assert keys and keys[0]==0 and len(stts)<=2000,(len(keys),len(stts))
    assert sum(n for n,delta in stts)==len(lengths)
    fps=rate*len(lengths)/sum(count*step for count,step in stts)
    if code=='T002':
        times=[(x['ss'],x['dur'])for x in json.loads((demo(code)/'timeline.json').read_text())['clips'].values()if x['src']==name+'.mp4']
    elif code=='T006':
        cfg=runpy.run_path(str(work/code/'tools/prep.py'))
        times=[(x[0],x[1])for x in cfg['CLIPS'].values()]+[(float(t),.1) for t in re.findall(r'"st_\w+": ([\d.]+)',(demo(code)/'tools/prep.py').read_text())]
    elif code=='T003':
        times={'live4k':[(20119.3,59.6)],'slscam':[(19.3,42.6)],'orioncam':[(15.75,11)],'uas':[(.9,36.6)],'banana':[(12.5,17)],'osb':[(29.75,13)],'fr1':[(352.4,10.7),(366,7.6)]}[name]
    assert times
    wins=[(max([k for k in keys if k<=max(0,t-0.5)*fps]),(t+d+0.7)*fps)for t,d in times]
    wins.append((0, fps*1.1))  # allow ffmpeg to probe the stream before seeking
    chunks=[];j=0;f=0
    for i,(offset,)in enumerate(stco,1):
        if j+1<len(stsc) and stsc[j+1][0]==i:j+=1
        size=stsc[j][1];b=sum(lengths[f:f+size])
        if any(f+size>l and f<r for l,r in wins):
            if chunks and offset==sum(chunks[-1]) and b+chunks[-1][1]<5000000:chunks[-1][1]+=b
            else:chunks.append([offset,b])
        f+=size
    assert f==len(lengths) and chunks
    print(name,'MB',round(sum(v for i,v in chunks)/1e6,1),'chunks',len(chunks),'fps',fps,'stts',stts[:2],'stsc',stsc[:3],flush=True)
    return pieces,chunks,dict(url=r['url'],credit=r.get('credit'),license=r.get('license'),name=name,code=code,moovSHA256=sha(moov),frames=len(lengths),times=times,videoClock=rate,sttsEntries=len(stts),videoOnly=True)
import requests, threading
sessions=threading.local()
def getbytes(url,batch):
    # Archive.org permits standard multipart byte ranges, NASA serves a single range at a time.
    if not hasattr(sessions,'http'):sessions.http=requests.Session();sessions.dest={}
    target=sessions.dest.get(url,url)
    hdr='bytes='+','.join(f'{i}-{i+n-1}'for i,n in batch)
    with sessions.http.get(target,headers={'Range':hdr,'Accept-Encoding':'identity'},stream=True,timeout=(8,25)) as r:
        assert r.url.startswith('https://') and r.status_code==206,(r.status_code,url)
        sessions.dest[url]=r.url
        data=r.raw.read(sum(n for i,n in batch)+1000*len(batch))
        if len(batch)==1:
            i,n=batch[0]
            assert r.headers['Content-Range'].startswith(f'bytes {i}-{i+n-1}/')
            assert len(data)==n
            return [data]
        assert 'boundary=' in r.headers['Content-Type']
        boundary=b'--'+r.headers['Content-Type'].split('boundary=')[1].encode()
        blocks=data.split(boundary)[1:-1]
        assert len(blocks)==len(batch)
        res=[]
        for block,(i,n) in zip(blocks,batch):
            h,b=block.split(b'\r\n\r\n',1)
            assert f'bytes {i}-{i+n-1}/'.encode() in h
            assert len(b)==n+2 and b[-2:]==b'\r\n'
            res.append(b[:-2])
        return res
def run(arg):
    code,name=arg
    parts,chunks,meta=ranges(code,name)
    r=work/code/'boxes'/name
    dst=r/'visual.mp4';manifest=r/'chunks.json'
    found=json.loads(manifest.read_text())if manifest.exists()else {}
    with dst.open('r+b' if dst.exists()else 'w+b') as f:
        for pos,b in parts.items():f.seek(pos);f.write(b)
        todo=[]
        for i,n in chunks:
            if str(i) in found:
                f.seek(i)
                if sha(f.read(n))==found[str(i)]:continue
            if name=='live4k':
                existing=root/'.local/opus-scenes/T003'/('visual-'+str(i))
                if existing.exists() and existing.stat().st_size==n:
                    b=existing.read_bytes();f.seek(i);f.write(b);found[str(i)]=sha(b);continue
            todo.append([i,n])
        def batchget(batch):
            for trial in range(5):
                try:return list(zip(batch,getbytes(meta['url'],batch)))
                except Exception as e:
                    if trial==4:print(name,'failed',batch[0],repr(e)[:155],flush=True);return []
                    time.sleep(1.4**trial+random.random())
        size=1 if code=='T003' else 30
        with ThreadPoolExecutor(max_workers=4 if code=='T003' else 2)as pool:
            for j,result in enumerate(pool.map(batchget,[todo[i:i+size]for i in range(0,len(todo),size)])):
                for (i,n),b in result:
                    f.seek(i);f.write(b);found[str(i)]=sha(b)
                if j%30==0:
                    f.flush();write(manifest,found)
                    print(name,len(found),len(chunks),flush=True)
        write(manifest,found)
    meta['chunks']=[dict(position=i,bytes=n,sha256=found.get(str(i)))for i,n in chunks]
    meta['missing']=sum(x['sha256'] is None for x in meta['chunks'])
    write(out/code/'sources'/(name+'.json'),meta)
    assert not meta['missing'],(name,meta['missing'])
    print(name,'OK',len(chunks),flush=True)
    if code!='T003':
        path=raw(code,name);path.parent.mkdir(exist_ok=True)
        if not path.exists():os.link(dst,path)
if not imported:
    jobs=[(code,name)for code in ('T002','T006','T003') for name,r in sources(code).items()if r['file'].endswith('.mp4') and (len(sys.argv)<2 or name in sys.argv[1:])]
    for x in jobs:run(x)
