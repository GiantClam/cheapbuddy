"""Read T004 source container headers and extract only the original Sunfox video chunks."""
from pathlib import Path
import hashlib,json,subprocess,sys,time
from urllib.parse import urlsplit
import requests
root=Path(__file__).resolve().parents[2]
sys.path.insert(0,str(root/'studio/remix'))
from publicCatalog import Video
work=root/'.local/extended-repair/T004'
out=root/'test-results/studio/reference/extended-repair'
sources={i['name']:i for i in map(json.loads,(work/'SOURCES.jsonl').read_text().splitlines()) if i['audio']}
assert len(sources)==8
sha=lambda b:hashlib.sha256(b).hexdigest()
class FlickrMovie(Video):
    def __init__(self,url):
        assert url==sources['sunfox']['url'] and url.startswith('https://www.flickr.com/photos/sunfox/')
        self.url=url
        self.total=0
        self.tag=None
        self.http=requests.Session()
        self.http.auth=lambda request:request
        self.pieces=[]
    def read(self,start,size):
        assert start>=0 and 0<size<=2097152
        span=f'{start}-{start+size-1}'
        self.http.cookies.clear()
        with self.http.get(self.url,headers={'Range':'bytes='+span,'Accept-Encoding':'identity'},stream=True,timeout=(7,18)) as r:
            addr=urlsplit(r.url)
            print(span,r.status_code,addr.hostname,flush=True)
            assert addr.scheme=='https' and addr.hostname.endswith(('.flickr.com','.staticflickr.com','.flickr.net','.flickrusercontent.com'))
            assert r.status_code==206 and not r.headers.get('Content-Encoding')
            assert int(r.headers['Content-Length'])==size
            bounds,total=r.headers['Content-Range'].split('/')
            assert bounds=='bytes '+span and int(total)<=2097152
            if not self.tag:
                self.tag=r.headers['ETag']
                self.total=int(total)
            assert self.tag==r.headers['ETag'] and self.total==int(total)
            self.url=r.url
            piece=r.raw.read(size)
            assert len(piece)==size
            self.pieces.append(dict(bytes=span,sha256=sha(piece)))
            return piece

def flickr():
    i=sources['sunfox']
    v=FlickrMovie(i['url'])
    n=v.inspect()
    print('video ranges',n,'bytes',sum(b-a for a,b in v.ranges),flush=True)
    assert n<250
    header_count=len(v.pieces)
    target=work/'raw/sunfox.mp4'
    sparse=work/'sunfox-sparse.mp4'
    with sparse.open('wb') as f:
        f.truncate(v.total)
        for a,data in v.parts.items():
            f.seek(a)
            f.write(data)
        for a,b in v.ranges:
            f.seek(a)
            f.write(v.read(a,b-a))
    subprocess.run([root/'.local/bin/ffmpeg','-y','-v','error','-xerror','-protocol_whitelist','file','-i',sparse,
        '-map','0:v:0','-map_metadata','-1','-an','-c:v','copy',target],check=True)
    subprocess.run([root/'.local/bin/ffmpeg','-v','error','-xerror','-i',target,'-f','null','-'],check=True)
    stream,=json.loads(subprocess.check_output([root/'.local/bin/ffprobe','-v','error','-count_frames','-show_streams','-of','json',target]))['streams']
    assert stream['codec_type']=='video' and int(stream['nb_frames'])==int(stream['nb_read_frames'])
    assert (stream['width'],stream['height'],stream['r_frame_rate'])==(i['w'],i['h'],i['fps'])
    sparse.unlink()
    return dict(source=i['input'],file=i['file'],videoOnly=True,sourceBytes=v.total,videoBytes=sum(b-a for a,b in v.ranges),
        sha256=sha(target.read_bytes()),headerRanges=v.pieces[:header_count],videoRanges=v.pieces[header_count:],videoStream=stream,windows=i['used'])

def wiki():
    result={}
    http=requests.Session()
    http.mount('https://', requests.adapters.HTTPAdapter(max_retries=2))
    for name,i in sources.items():
        if name=='sunfox':continue
        url=i['url'].split('?')[0]
        assert url.startswith('https://upload.wikimedia.org/')
        with http.get(url,headers={'Range':'bytes=0-7','Accept-Encoding':'identity','User-Agent':'LemoOpuscar/1.0 (https://github.com/lemomo-ai/lemo-opuscar)'},stream=True,timeout=(7,18)) as r:
            print(name,r.status_code,flush=True)
            row=result[name]=dict(status=r.status_code,file=i['file'],timeline=i['used'])
            if r.status_code==429:break
            if r.status_code==206 and r.headers['Content-Range'].startswith('bytes 0-7/'):
                magic=r.raw.read(8)
                assert magic[:4] in (b'OggS',bytes.fromhex('1a45dfa3'))
                row.update(magic=magic.hex(),contentRange=r.headers['Content-Range'])
        time.sleep(2)
    return result
if __name__=='__main__':
    for mode,reader in [('sunfox',flickr),('wiki',wiki)]:
        path=out/f'T004-range-{mode}.json'
        if mode in sys.argv[1:]:path.write_text(json.dumps(reader(),ensure_ascii=False,indent=1)+'\n')
