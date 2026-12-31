"""Public attribution and embed metadata for the ten missing Commons videos.
No media requests. Save only non-sensitive evidence and never execute player scripts.
"""
from datetime import datetime,timezone
from pathlib import Path
from urllib.request import HTTPRedirectHandler,Request,build_opener
from urllib.parse import urlsplit,parse_qs,urlencode
from urllib.error import HTTPError,URLError
import html,hashlib,json,re,time

if not __debug__:raise RuntimeError('run without -O')
root=Path(__file__).resolve().parents[2]
ref=root/'test-results/studio/reference'
dest=ref/'site-authors'
dest.mkdir(parents=True,exist_ok=True)
wiki=json.loads((ref/'film-inputs/wiki.json').read_text())
prev=json.loads((ref/'archive-repair/T001/source-options.json').read_text())
src=root/'studio/fari/services/web/toonflow/deploy/opuscar/library/styles'
city=(src/'city-symphony/demo/CREDITS').read_text()
sources={}
for style in ('city-symphony','caption-news'):
    for row in map(json.loads,(src/style/'demo/SOURCES.jsonl').read_text().splitlines()):
        if row.get('name') in wiki:sources[row['name']]=row
assert len(sources)==len(wiki)==10 and all(r['audio'] for r in sources.values())
titles={parse_qs(urlsplit(d['source']).query)['titles'][0]:k for k,d in wiki.items()}
assert set(titles)=={r['input'].removeprefix('commons:') for r in sources.values()}

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self,*args):return None

allowed={'commons.wikimedia.org','www.flickr.com','embedr.flickr.com','vimeo.com','player.vimeo.com','www.youtube.com','upload.wikimedia.org'}
def public(url,kind):
    u=urlsplit(url)
    assert u.scheme=='https' and u.hostname in allowed and u.netloc==u.hostname
    assert kind in ('html','json','mpegurl')
    if u.hostname=='upload.wikimedia.org':assert u.path.endswith('.m3u8') and kind=='mpegurl'
    trace={'path':'https://'+u.hostname+u.path}
    try:
        req=Request(url,headers={'Accept':{'html':'text/html','json':'application/json','mpegurl':'application/vnd.apple.mpegurl'}[kind],
            'User-Agent':'LemoOpuscar/1.0 (https://github.com/lemomo-ai/lemo-opuscar)'})
        with build_opener(NoRedirect).open(req,timeout=12) as r:
            trace.update(status=r.status,contentType=r.headers.get_content_type())
            if r.status!=200 or kind not in trace['contentType'].lower():return trace,''
            raw=r.read(3000000)
            if len(raw)>=3000000:raise ValueError('unexpected document size')
            trace.update(bytes=len(raw),sha256=hashlib.sha256(raw).hexdigest())
            return trace,raw.decode('utf8','replace')
    except HTTPError as e:
        if e.code==429:raise SystemExit('HTTP 429, stop')
        return dict(trace,status=e.code),''
    except (URLError,TimeoutError) as e:
        return dict(trace,error=type(e).__name__),''

def inspect(text):
    decoded=html.unescape(text).replace('\\/','/')
    candidates=re.findall(r'https://[^ <>"?]+\.(?:mp4|m4v|mov|webm|m3u8|mpd)(?=[?"<>\s]|$)',decoded,flags=re.I)
    return dict(mediaOrManifestLinks=len(candidates),flickrPlayLinks=decoded.count('/play/'),
                manifestIndicators=[m for m in ('dash_manifest','master.json','.mpd','.m3u8','video/mp4','video/webm') if m in decoded])

def leaves(arr):
    for elem in arr:
        if not isinstance(elem,dict):continue
        k,v=elem.get('name'),elem.get('value')
        if isinstance(v,list):yield from leaves(v)
        elif isinstance(k,str):yield k,v

def commons():
    req={'action':'query','format':'json','prop':'videoinfo','viprop':'size|metadata|extmetadata',
         'viextmetadatafilter':'Credit','titles':'|'.join(titles)}
    log,text=public('https://commons.wikimedia.org/w/api.php?'+urlencode(req),'json')
    assert log.get('status')==200 and text
    store={}
    for page in json.loads(text)['query']['pages'].values():
        name=titles[page['title']]
        entry=page['videoinfo'][0]
        tracks=list(leaves(entry['metadata']))
        codecs=sorted({v for k,v in tracks if k in ('dataformat','type') and
                       v in ('Theora','Vorbis','V_VP9','A_OPUS','V_AV1','vp8','vorbis')})
        assert len(codecs)==2 and set(codecs)&{'A_OPUS','vorbis','Vorbis'},name
        origin=sources[name]
        credit=html.unescape(entry['extmetadata']['Credit']['value'])
        if wiki[name]['code']=='T004':
            if name=='nyim':author='https://vimeo.com/272678388'
            elif name in ('empty','cav','pcm','earth'):author='https://vimeo.com/'+re.search(r'Vimeo (\d+)',origin['note'])[1]
            else:author=re.search('https://[^ ]+',origin['note'])[0]
            assert author in city
        else:
            links=re.findall('href="(https://www\\.(?:flickr|youtube)\\.com/[^"]+)"',credit)
            if name=='v_apiary':
                author=links[0]
                assert author=='https://www.flickr.com/photos/usdagov/9110167709'
            else:
                yt=parse_qs(urlsplit(links[0]).query)['v'][0]
                assert re.fullmatch(r'[\w-]{11}',yt)
                author='https://www.youtube.com/watch?v='+yt
        native=wiki[name]['native']
        variants=wiki[name]['variants']
        assert native==[origin['w'],origin['h']]
        store[name]=dict(code=wiki[name]['code'],page=origin['page'],project=origin['file'],sourceSeconds=origin['used'],
            author=author,sourceResolution=[entry['width'],entry['height']],needed=native,codecs=codecs,
            metadataIndexFields=sorted({s for s,_ in tracks if s in ('stsc','stco','stsz','co64','sample_offsets','packet_offsets')}),
            sameSizeOrHigher=[v['type'] for v in variants if v['width']>=native[0] and v['height']>=native[1]],
            sourceBytes=entry['size'],mediaByteRangesRequested=[])
    assert len(store)==10
    return dict(observed=datetime.now(timezone.utc).isoformat(),request=log,rows=store)

def embeds(item):
    author=item['author']
    host=urlsplit(author).hostname
    if host=='www.dvidshub.net':
        item['pageTrace']=dict(check='see original manual observation, no challenge retry')
        return
    service={'vimeo.com':'https://vimeo.com/api/oembed.json?','www.flickr.com':'https://www.flickr.com/services/oembed/?',
             'www.youtube.com':'https://www.youtube.com/oembed?'}[host]
    params={'url':author,'width':1920} if host=='vimeo.com' else {'url':author,'format':'json'}
    api,content=public(service+urlencode(params),'json')
    item['oEmbed']=api
    if not content:return
    data=json.loads(content)
    api.update({k:data[k] for k in ('type','title','width','height','duration','video_id') if k in data})
    api.update(inspect(content))
    embed=html.unescape(data.get('html',''))
    frame=re.search(r'<iframe[^>]*\bsrc="([^"]+)"',embed)
    if not frame:return
    url=frame[1]
    target=urlsplit(url)
    if host=='www.youtube.com':
        assert target.hostname=='www.youtube.com'
        item['embedPage']=dict(path='https://www.youtube.com'+target.path,check='oEmbed only, no media source in the returned document')
        return
    if host=='vimeo.com':
        assert target.hostname=='player.vimeo.com' and target.path=='/video/'+author.split('/')[-1]
        if target.path.endswith('/272678388'):
            item['embedPage']=dict(path='https://player.vimeo.com'+target.path,check='see original manual observation, no retry')
            return
    else:assert target.hostname=='embedr.flickr.com' and author.split('/')[-1] in target.path
    page,text=public(url,'html')
    item['embedPage']=page
    if text:page.update(inspect(text))

path=dest/'sources.json'
if path.exists():book=json.loads(path.read_text())
else:
    book=commons()
    path.write_text(json.dumps(book,ensure_ascii=False,indent=1)+'\n')
for name,item in book['rows'].items():
    if 'oEmbed' in item or 'pageTrace' in item:continue
    time.sleep(1.5)
    embeds(item)
    path.write_text(json.dumps(book,ensure_ascii=False,indent=1)+'\n')
    print(name,item.get('oEmbed',{}).get('status'),item.get('embedPage',item.get('pageTrace')),flush=True)
if 'hls' not in book:
    variants=prev['v_entrance']['variants']
    stream,=[v for v in variants if 'mpegurl' in v['type']]
    info,text=public(stream['src'],'mpegurl')
    if text:
        assert text.startswith('#EXTM3U')
        info['resolutions']=re.findall(r'RESOLUTION=(\d+x\d+)',text)
        info['manifestLines']=[line for line in text.splitlines() if line.startswith('#EXT-X-STREAM-INF:') and 'URI=' not in line]
    info['dash']=[[[int(v['width']),int(v['height'])] for v in m['videoStreams']] for m in variants if 'videoStreams'in m]
    book['hls']=info
    path.write_text(json.dumps(book,ensure_ascii=False,indent=1)+'\n')
    print('v_entrance',info)
