"""Opt-in refresh of PUBLIC Fari gallery data. No account, cookies or audio.
The normal offline build only needs catalog.cjs. Never persist signed links.
"""
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urlsplit
import argparse, json, os, re, struct, subprocess, tempfile, time, threading
import requests

root=Path(__file__).resolve().parents[2]
out=root/'.local/remix'
web=root/'studio/fari/services/web'
manifest=json.loads((web/'src/lib/template-preview-manifest.json').read_text())
endpoint='https://web.farivideo.com/api/v1/templates'
local=threading.local()
def request(url,headers=None):
    if not hasattr(local,'session'):
        local.session=requests.Session()
        local.session.auth=lambda request:request
    local.session.cookies.clear()
    return local.session.get(url,headers=headers,stream=True,timeout=(7,24),allow_redirects=False)
def pages(studio):
    data=[]
    while True:
        limit=24 if studio and not data else 100
        query=('view=studio&' if studio else '')+f'limit={limit}&offset={len(data)}'
        with request(endpoint+'?'+query) as r:
            assert r.status_code==200 and r.headers.get('Content-Type','').startswith('application/json')
            page=r.json()
        assert page['success'] and 0<len(page['data'])<=limit and page['total']<=500
        data.extend(page['data'])
        if len(data)>=page['total']:break
    assert len(data)==page['total']==len({i['id'] for i in data})==len({i['slug'] for i in data})
    assert all(re.fullmatch('[a-z0-9-]+',i['slug']) and type(i['id'])==int for i in data)
    return data
def save(name,content):
    path=out/name
    path.parent.mkdir(parents=True,exist_ok=True)
    tmp=path.with_suffix('.tmp')
    tmp.write_bytes(content)
    tmp.replace(path)
def sanitize(v):
    if type(v)==dict:
        return {k:sanitize(i) for k,i in v.items() if k not in ['source_analysis','deleted_at','user_id','owner_id','access_token','creator']}
    if type(v)==list:return [sanitize(i) for i in v]
    if type(v)==str and v.startswith(('https://','http://')):return v.split('?')[0]
    return v
def datafile(name,data):
    content=json.dumps(sanitize(data),ensure_ascii=False).encode()
    assert not re.search(b'AccessKeyId|Signature=|Authorization|AWSAccess|access_token|[?]Expires=|Cookie',content,re.I)
    save(name+'.json',content)
def media_url(url,video=False):
    part=urlsplit(url)
    assert part.scheme=='https' and part.netloc=='farivideo.oss-ap-southeast-1.aliyuncs.com'
    assert re.fullmatch(r'/prevideos/[a-z0-9-]+\.mp4' if video else r'/previews/[a-z0-9-]+\.jpg',part.path)

def refresh():
    cards,full=pages(True),pages(False)
    assert {(x['id'],x['slug']) for x in cards}=={(x['id'],x['slug']) for x in full}
    assert set(manifest).issubset({x['slug'] for x in cards})
    # Never rebind a local, previously verified sample to replacement media.
    if (out/'publicCards.json').is_file():
        previous={x['slug']:x for x in json.loads((out/'publicCards.json').read_text())}
        for row in cards:
            if (out/('publicVideos/'+row['slug']+'.mp4')).is_file():
                assert previous[row['slug']]['driving_video_url']==sanitize(row['driving_video_url'])
    for row in full:
        params=sanitize(json.loads(row.get('default_params') or '{}'))
        if not params.get('replication') or params.get('workflow'):
            with request(endpoint+'/'+str(row['id'])+'/structure') as resp:
                assert resp.status_code==200
                body=resp.json()['data']
            assert body['template']['id']==row['id']
            datafile('publicStructures/'+str(row['id']),{k:body.get(k) or [] for k in ['scenes','character_slots','admission_checks']})
        row['default_params']=json.dumps(params,ensure_ascii=False)
    for card in cards:
        entry=manifest.get(card['slug'])
        if entry and entry['posterSource'].startswith('/fari/'):continue
        url=card['preview_url']
        media_url(url)
        with request(url) as r:
            assert r.status_code==200 and 0<int(r.headers['Content-Length'])<8000000
            image=r.content
        assert image[:2]==b'\xff\xd8'
        save('publicImages/'+card['slug']+'.jpg',image)
    datafile('publicWeb',full)
    datafile('publicCards',cards)

# A single range per response. Reject any response that would include bytes
# outside the explicitly requested metadata or video-only sample boundary.
class Video:
    def __init__(self,url):
        media_url(url,True)
        self.url=url
        self.tag=None
        self.total=0
    def read(self,start,size):
        assert start>=0 and 0<size<=12*1024*1024
        span=f'{start}-{start+size-1}'
        headers={'Range':'bytes='+span,'Accept-Encoding':'identity'}
        if self.tag:headers['If-Match']=self.tag
        for attempt in range(3):
            try:
                with request(self.url,headers) as resp:
                    assert resp.status_code==206,resp.status_code
                    assert not resp.headers.get('Content-Encoding')
                    assert int(resp.headers['Content-Length'])==size
                    bounds,total=resp.headers['Content-Range'].split('/')
                    assert bounds=='bytes '+span
                    if not self.tag:
                        self.tag=resp.headers['ETag']
                        self.total=int(total)
                    assert self.tag==resp.headers['ETag'] and self.total==int(total) and self.total<=80*1024*1024
                    assert len(resp.content)==size
                    return resp.content
            except requests.RequestException:
                if attempt==2:raise RuntimeError('network interrupted') from None
                time.sleep(2)
    def inspect(self):
        at=0
        self.parts={}
        self.mdat=[]
        while at==0 or at<self.total:
            head=self.read(at,8)
            size,box=struct.unpack('>I4s',head)
            if at==0:assert box==b'ftyp'
            if size==1:
                head+=self.read(at+8,8)
                size=struct.unpack('>Q',head[8:])[0]
            assert len(head)<=size<=self.total-at
            self.parts[at]=head
            if box==b'ftyp':
                assert size<=256
                self.parts[at]=self.read(at,size)
            elif box==b'mdat':
                self.mdat.append((at+len(head),at+size))
            elif box==b'moov':
                assert size<=1024*1024
                self.moov=at
                self.parts[at]=self.read(at,size)
            else:assert box in (b'free',b'wide',b'skip',b'uuid')
            at+=size
        assert self.mdat and at==self.total
        self.ranges=self.track()
        return len(self.ranges)
    def track(self):
        m=self.parts[self.moov]
        def u(pos):return struct.unpack_from('>I',m,pos)[0]
        def children(pos,key):
            off=pos+8
            while off<pos+u(pos):
                size=u(off)
                assert 8<=size<=pos+u(pos)-off
                if m[off+4:off+8]==key:yield off
                off+=size
        def one(pos,key):
            child,=children(pos,key)
            return child
        keep=[];others=[]
        for track in children(0,b'trak'):
            mdia=one(track,b'mdia')
            handler=one(mdia,b'hdlr')
            kind=m[handler+16:handler+20]
            if kind!=b'vide':
                others.append(track)
                continue
            table=one(one(mdia,b'minf'),b'stbl')
            stsz=one(table,b'stsz')
            stsc=one(table,b'stsc')
            stco=one(table,b'stco')
            assert u(stsz+16)<20000 and 0<u(stco+12)<=1200 and 0<u(stsc+12)<=1200
            sizes=[u(stsz+12) or u(stsz+20+4*i) for i in range(u(stsz+16))]
            chunks=[u(stco+16+4*i) for i in range(u(stco+12))]
            sc=[(u(stsc+16+12*i),u(stsc+20+12*i)) for i in range(u(stsc+12))]
            spans=[];n=0
            for j,start in enumerate(chunks,1):
                count=next(count for first,count in reversed(sc) if first<=j)
                assert count>0 and n+count<=len(sizes)
                end=start+sum(sizes[n:n+count]);n+=count
                assert start<end and any(a<=start<end<=b for a,b in self.mdat)
                if spans and spans[-1][1]==start:spans[-1]=(spans[-1][0],end)
                else:spans.append((start,end))
            assert n==len(sizes)
            keep.append(spans)
        ranges,=keep
        data=bytearray(m)
        for track in others:
            data[track+4:track+u(track)]=b'free'+bytes(u(track)-8)
        self.parts[self.moov]=data
        return ranges
    def extract(self,slug):
        with tempfile.TemporaryDirectory(dir=out) as temp:
            target=Path(temp)/'video.mp4'
            with target.open('wb') as f:
                f.truncate(self.total)
                for at,part in self.parts.items():
                    f.seek(at); f.write(part)
                for start,end in self.ranges:
                    f.seek(start);f.write(self.read(start,end-start))
            tile=Path(temp)/'tile.mp4'
            subprocess.run([root/'.local/bin/ffmpeg','-v','error','-xerror','-protocol_whitelist','file','-i',target,
              '-map','0:v:0','-map_metadata','-1','-an','-vf','scale=240:-2,setsar=1','-c:v','libx264','-pix_fmt','yuv420p',
              '-crf','25','-movflags','+faststart',tile],check=True)
            save('publicVideos/'+slug+'.mp4',tile.read_bytes())
def videos(download,ids):
    cards=[r for r in pages(True) if r['slug'] not in manifest and (not ids or r['id'] in ids)]
    snapshot={r['slug']:r for r in json.loads((out/'publicCards.json').read_text())}
    for row in cards:
        saved=snapshot[row['slug']]
        assert row['id']==saved['id'] and sanitize(row['driving_video_url'])==saved['driving_video_url']
    if ids:assert set(ids)=={c['id'] for c in cards}
    def get(card):
        slug=card['slug']
        try:
            if download and (out/('publicVideos/'+slug+'.mp4')).is_file():return True
            v=Video(card['driving_video_url'])
            n=v.inspect()
            print(card['id'],n,'video spans',sum(b-a for a,b in v.ranges),'video bytes',flush=True)
            if download:v.extract(slug)
            print(card['id'],'ready',flush=True)
            return True
        except Exception as e:
            print(card['id'],'unavailable',type(e).__name__,flush=True)
            return False
    with ThreadPoolExecutor(3) as pool:
        states=list(pool.map(get,cards))
    if not all(states):raise RuntimeError('Some public clips could not be read safely')
if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('mode',choices=['refresh','inspect','video-only'])
    parser.add_argument('ids',nargs='*',type=int)
    args=parser.parse_args()
    os.umask(0o077)
    out.mkdir(parents=True,exist_ok=True)
    try:
        if args.mode=='refresh':refresh()
        else:videos(args.mode=='video-only',args.ids)
    except Exception as err:
        # Error strings from HTTP clients may include an expiring public URL.
        raise SystemExit('Public catalog unavailable: '+type(err).__name__) from None
