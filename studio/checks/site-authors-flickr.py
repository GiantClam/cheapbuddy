"""Read the public Flickr embeds from site-authors.py and validate MP4 box ranges."""
import asyncio,aiohttp,html,re,json,runpy,struct,sys
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import getproxies

if not __debug__:raise RuntimeError('checks require Python without -O')
common=runpy.run_path(str(Path(__file__).with_name('site-tracks.py')))
u,children,sub,chunks,digest=[common[k] for k in ('u','children','sub','chunks','digest')]
report=common['REPORT'].parent/'site-authors'
src=json.loads((report/'sources.json').read_text())['rows']
proxy=getproxies().get('https')
work=common['ROOT']/'.local/site-authors'
capture='--capture'in sys.argv or '--probe'in sys.argv
def save(p,data):p.write_text(json.dumps(data,ensure_ascii=False,indent=1)+'\n')
def checked(url):
    u=urlsplit(url)
    assert u.scheme=='https' and u.netloc==u.hostname and u.hostname.endswith(('.flickr.com','.staticflickr.com','.flickr.net','.flickrusercontent.com'))
    return url
def check(r):
    if r.status==429:raise SystemExit('HTTP 429, stop')
    if r.status in (401,403,503):raise SystemExit('blocked, stop')
async def headers(session,url,log):
    for _ in range(5):
        async with session.head(checked(url),allow_redirects=False,proxy=proxy) as r:
            log['head'].append(dict(host=urlsplit(url).hostname,status=r.status,contentType=r.content_type))
            check(r)
            if r.status in (301,302,303,307,308):
                url=r.headers['Location']
                continue
            if r.status!=200 or r.content_type!='video/mp4':return
            assert 0<r.content_length<=256*1024*1024 and 'ETag' in r.headers
            return url,r.content_length,r.headers['ETag']

async def inspect(session,url,log):
    target=await headers(session,url,log)
    if not target:return
    url,length,tag=target
    log.update(size=length,ranges=[],audioBytesRequested=0,videoBytesRequested=0)
    async def read(a,n,purpose):
        assert 0<=a<length and 0<n<=2*1024*1024 and a+n<=length
        span=f'{a}-{a+n-1}'
        h={'Accept-Encoding':'identity','Range':'bytes='+span,'If-Match':tag}
        async with session.get(checked(url),headers=h,allow_redirects=False,proxy=proxy) as r:
            check(r)
            assert r.status==206 and r.headers['Content-Range']==f'bytes {span}/{length}'
            assert r.headers.get('Content-Encoding','identity')=='identity'
            assert r.content_length==n and r.headers['ETag']==tag and r.content_type=='video/mp4'
            data=await r.read()
            assert len(data)==n
            log['ranges'].append(dict(span=span,sha256=digest(data),purpose=purpose))
            return data
    at=0;blocks={};payload=[];moov=None
    while at<length:
        part=await read(at,8,'box header')
        size,kind=struct.unpack('>I4s',part)
        assert kind in (b'ftyp',b'moov',b'free',b'wide',b'mdat',b'skip',b'uuid') and (at!=0 or kind==b'ftyp')
        if size==1:
            part+=await read(at+8,8,'box extent')
            size=u(part,8,8)
        assert len(part)<=size<=length-at
        if kind==b'ftyp':
            assert size<=256
            part+=await read(at+len(part),size-len(part),'ftyp')
        elif kind==b'mdat':payload.append((at+len(part),at+size))
        elif kind==b'moov':
            assert len(part)==8 and moov is None
            part+=await read(at+8,size-8,'moov')
            moov=at
        blocks[at]=part
        at+=size
    assert len(payload)==1 and moov is not None
    roles={};parts=[];movie=blocks[moov]
    for k,i,tr in children(movie):
        if k!=b'trak':continue
        md=sub(tr,b'mdia')
        name=sub(md,b'hdlr')[16:20]
        if name==b'vide':
            st=sub(sub(md,b'minf'),b'stbl')
            desc=sub(st,b'stsd')
            assert u(desc,12)==1
            log.update(resolution=[u(desc,48,2),u(desc,50,2)],codec=desc[20:24].decode())
            hdr=sub(md,b'mdhd')
            assert hdr[8]==0
            log['seconds']=u(hdr,24)/u(hdr,20)
        role,spans,lens=chunks(tr)
        assert role==name and role in (b'vide',b'soun') and role not in roles
        parts.extend(spans)
        roles[role]=spans
        if role==b'soun':blocks[moov]=movie[:i+4]+b'free'+bytes(len(tr)-8)+movie[i+len(tr):]
        else:log['frames']=len(lens)
    pos,end=payload[0]
    for a,n,role in sorted(parts):
        assert a==pos and n>0 and pos+n<=end
        pos+=n
    assert pos==end and b'vide' in roles
    log.update(disjoint=True,videoChunks=len(roles[b'vide']),audioChunks=len(roles.get(b'soun',[])))
    log['eligible']=all(a>=b for a,b in zip(log['resolution'],log['needed']))
    if capture and log['eligible']:
        assert log['name']=='v_apiary' and log['resolution']==[1280,720] and log['frames']==4296
        assert log['seconds']==179 and log['codec']=='avc1'
        work.mkdir(parents=True,exist_ok=True)
        index=dict(metadata=log['ranges'],size=length,video=[[a,n] for a,n,_ in roles[b'vide']],
                   audio=[[a,n] for a,n,_ in roles[b'soun']])
        if (report/'v_apiary-index.json').exists():
            assert json.loads((report/'v_apiary-index.json').read_text())==index
        save(report/'v_apiary-index.json',index)
        first,second=roles[b'vide'][0],roles[b'vide'][70]
        ranges=','.join(f'{a}-{a+n-1}' for a,n,_ in [first,second])
        h={'Accept-Encoding':'identity','Range':'bytes='+ranges,'If-Match':tag}
        async with session.head(checked(url),headers=h,allow_redirects=False,proxy=proxy) as r:
            check(r)
            log['headMulti']=dict(status=r.status,contentType=r.content_type,contentRange=r.headers.get('Content-Range'),segments=ranges)
            print(log['headMulti'])
        if '--probe'in sys.argv:return
        sparse=work/'v_apiary.sparse'
        records=report/'v_apiary-chunks.jsonl'
        assert sparse.exists()==records.exists()
        track=sub(blocks[moov],b'trak')
        md=sub(track,b'mdia')
        table=sub(sub(md,b'minf'),b'stbl')
        assert u(sub(md,b'mdhd'),20)==12288 and sub(table,b'stts')[16:]==struct.pack('>II',4296,512)
        sync=[v-1 for v, in struct.iter_unpack('>I',sub(table,b'stss')[16:])]
        order=[]
        for start,duration in ((88,1.6),(104,3.6),(124,4.1),(156.5,4.6)):
            first=max(j for j in sync if j<=start*24)
            stop=min(j for j in sync if j>(start+duration)*24+8)
            order.extend(range(first,stop))
        count=len(order)
        assert len(set(order))==count
        order.extend(sorted(set(range(4296))-set(order)))
        previous={}
        if records.exists():
            for line in records.read_text().splitlines():
                record=json.loads(line)
                previous[record['span']]=record['sha256']
        queue=asyncio.Queue()
        with sparse.open('r+b' if sparse.exists() else 'x+b') as out,records.open('a') as journal:
            out.truncate(length)
            for a,b in blocks.items():
                out.seek(a);out.write(b)
            verified=0
            for i,j in enumerate(order):
                a,n,kind=roles[b'vide'][j]
                assert kind==b'vide'
                key=f'{a}-{a+n-1}'
                if key in previous:
                    out.seek(a);assert digest(out.read(n))==previous[key]
                    verified+=1;log['videoBytesRequested']+=n
                else:queue.put_nowait((a,n,i==count-1))
            async def worker():
                nonlocal verified
                while not queue.empty():
                    a,n,lastWindow=queue.get_nowait()
                    b=await read(a,n,'vide')
                    out.seek(a);out.write(b)
                    out.flush()
                    log['videoBytesRequested']+=n
                    record=log['ranges'].pop()
                    assert record['span']==f'{a}-{a+n-1}' and record['purpose']=='vide'
                    journal.write(json.dumps(record)+'\n');journal.flush()
                    verified+=1
                    if lastWindow:print('last requested GOP at',verified,flush=True)
                    if verified==1 or verified%100==0:print('verified video packets',verified,flush=True)
            await asyncio.gather(*(worker() for _ in range(3)))
            for a,n,_ in roles[b'soun']:
                out.seek(a)
                assert out.read(n)==bytes(n)
            assert verified==4296
            log.update(verified=verified,zeroAudio=True)
async def main():
    async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=15),cookie_jar=aiohttp.DummyCookieJar(),auto_decompress=False) as session:
        for name in ('v_apiary','mbn'):
            if capture and name!='v_apiary':continue
            if capture:
                done=report/('v_apiary-probe.json' if '--probe' in sys.argv else 'v_apiary-video.json')
                if done.exists():
                    cached=json.loads(done.read_text())
                    if '--capture' in sys.argv:assert cached.get('verified')==4296 and cached.get('zeroAudio')
                    continue
            elif name=='v_apiary' and (report/'v_apiary-720p.json').exists():continue
            elif name=='mbn' and all((report/f'mbn-{label}.json').exists() for label in ('appletv','700','iphone_wifi')):continue
            row=src[name]
            link=row['embedPage']['path']
            assert link=='https://embedr.flickr.com/photos/'+row['author'].split('/')[-1]
            async with session.get(checked(link),allow_redirects=False,proxy=proxy,headers={'Accept-Encoding':'identity'}) as r:
                check(r)
                assert r.status==200 and r.content_type=='text/html'
                raw=await r.read()
                assert len(raw)<500000
            text=html.unescape(raw.decode('utf8')).replace('\\/','/')
            pattern=re.escape(row['author'])+r'/play/([\w_]+)/[a-zA-Z0-9]+/'
            profiles={match[1]:match[0] for match in re.finditer(pattern,text)}
            assert profiles
            print(name,'published profiles',list(profiles))
            for label,url in profiles.items():
                path=report/f'{name}-{label}.json'
                if capture:
                    if label!='720p':continue
                    path=report/('v_apiary-probe.json' if '--probe'in sys.argv else 'v_apiary-video.json')
                if path.exists():continue
                log=dict(name=name,embed=link,embedSHA256=digest(raw),profile=label,needed=row['needed'],head=[])
                try:await inspect(session,url,log)
                except (AssertionError,ValueError,asyncio.TimeoutError,aiohttp.ClientError) as e:
                    log['error']=dict(type=type(e).__name__,line=e.__traceback__.tb_next.tb_lineno)
                    raise
                finally:save(path,log)
                print(label,{k:v for k,v in log.items() if k not in ('ranges','embed','embedSHA256')},flush=True)
                if log.get('eligible'):break
                await asyncio.sleep(1)
if __name__=='__main__':asyncio.run(main())
