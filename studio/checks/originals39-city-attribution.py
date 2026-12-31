"""Check public author metadata and archive search records, never player media."""
from pathlib import Path
import runpy,json,html,re,time
from urllib.parse import urlencode,urlsplit
from urllib.request import Request,build_opener
from urllib.error import HTTPError,URLError
from html.parser import HTMLParser
cfg=runpy.run_path(str(Path(__file__).with_name('originals39-city.py')))
OUT,R,manifest,read,write,digest,stamp,UA,NoRedirect=[cfg[k] for k in ('OUT','R','manifest','read','write','digest','stamp','UA','NoRedirect')]
if not __debug__:raise RuntimeError('run without -O')
out=OUT/'author-pages.json'
data=read(out) if out.exists() else dict(observed=stamp(),records={})
original=read(OUT/'commons.json')['rows']
prior=read(R/'site-authors/sources.json')['rows']
def doc(key,url,kind,grab):
    if key in data['records']:return
    assert url.startswith('https://') and urlsplit(url).hostname in ('www.youtube.com','www.flickr.com','archive.org','forum.lrtimelapse.com')
    assert kind in ('html','json')
    record=dict(page=url)
    req=Request(url,headers={'User-Agent':UA,'Accept':'text/html' if kind=='html' else 'application/json'})
    try:
        with build_opener(NoRedirect).open(req,timeout=18)as r:
            assert kind in r.headers.get_content_type()
            raw=r.read(2000000);assert len(raw)<2000000
            record.update(status=r.status,contentType=r.headers.get_content_type(),bytes=len(raw),sha256=digest(raw))
            record.update(grab(raw.decode('utf8','replace')))
    except HTTPError as e:
        record['status']=e.code
        if e.code==429:raise SystemExit('rate limit, stop')
    except (TimeoutError,URLError) as e:record['error']=type(e).__name__
    print(key,record.get('status'),list(record.keys()))
    data['records'][key]=record
    write(out,data)
    time.sleep(1)
class Titles(HTMLParser):
    def __init__(self):
        super().__init__()
        self.meta={}
    def handle_starttag(self,tag,attrs):
        attrs=dict(attrs)
        if tag!='meta':return
        key=attrs.get('property') or attrs.get('name')
        if key in ('og:title','og:description','description','og:type'):
            self.meta[key]=attrs.get('content','')[:130]
def flickr(text):
    t=Titles();t.feed(text)
    return dict(meta=t.meta)
doc('mbn',original['mbn']['authorPage'],'html',flickr)
doc('nyim','https://forum.lrtimelapse.com/Thread-new-york-city-in-motion-flowmotion?pid=37720','html',
    lambda body:dict(author='Scott Herder' if 'Scott Herder' in body else '',clips=['https://youtu.be/E0dE0kWkSok'] if 'E0dE0kWkSok' in body else []))
def youtube(text):
    r=json.loads(text)
    return {k:r[k] for k in ('type','provider_name','title','author_name') if k in r}
if data['records']['nyim'].get('clips'):
    doc('nyim-oembed','https://www.youtube.com/oembed?'+urlencode(dict(url=data['records']['nyim']['clips'][0],format='json')),'json',youtube)
for key in ('titles','identifiers'):
    saved=read(OUT/f'archive-{key}.json')
    data['records']['archive-'+key]=saved
for key in original:
    assert original[key]['authorPage']==prior[key]['author']
    data.setdefault('provenance',{})[key]=dict(creator=original[key]['credit'],page=original[key]['authorPage'],licence=original[key]['license'],
        source=original[key]['commons'],note=manifest[key].get('note',''),priorOEmbed=prior[key].get('oEmbed',{}).get('status'),
        priorPlayer=prior[key].get('embedPage',prior[key].get('pageTrace',{})).get('status'))
write(out,data)
