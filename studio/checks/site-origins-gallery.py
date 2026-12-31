"""Read only the linked author's six public gallery documents. No subresources."""
import hashlib,json
from datetime import datetime,timezone
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urljoin,urlsplit
from urllib.request import HTTPRedirectHandler,build_opener

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self,*args): return None

class Links(HTMLParser):
    def __init__(self,page):
        super().__init__()
        self.urls=set()
        self.page=page
    def handle_starttag(self,tag,attrs):
        for k,v in attrs:
            if k not in ('href','src','poster','data-src','srcset','data-download','data-video','data-sprite') or not v:continue
            for part in (v.split(',') if k=='srcset' else [v]):
                if not part.strip():continue
                u=urlsplit(urljoin(self.page,part.strip().split(' ')[0]))
                if u.scheme!='https' or u.hostname not in {'github.com','lemomo-ai.github.io'}:continue
                self.urls.add('https://'+u.hostname+u.path)

if not __debug__:raise RuntimeError('Checks require Python without -O')
base=Path(__file__).resolve().parents[2]/'test-results/studio/reference'
source=json.loads((base/'opus-official/manifest.json').read_bytes())['rows']
rows={}
for code in ['T001','T004','T005','T042','T056','T057']:
    item=source[code]
    slug=item['slug']
    page=item['gallery']
    assert page=='https://lemomo-ai.github.io/lemo-opuscar/styles/'+slug+'/'
    with build_opener(NoRedirect).open(page,timeout=20) as res:
        assert res.status==200 and res.headers.get_content_type()=='text/html'
        raw=res.read(1500000)
        assert len(raw)<1500000
    parser=Links(page)
    parser.feed(raw.decode('utf-8'))
    urls=sorted(u for u in parser.urls if '/'+slug+'/' in u or u.endswith('/'+slug+'.mp4'))
    assert item['filmUrl'] in urls and any(u.endswith('/demo/CREDITS') for u in urls)
    rows[code]=dict(page=page,sha256=hashlib.sha256(raw).hexdigest(),bytes=len(raw),status=200,urls=urls,
                    allPublicPaths=sorted(parser.urls))
    print(code,'public style links',len(urls),'total',len(parser.urls))
out=base/'site-origins'
out.mkdir(parents=True,exist_ok=True)
(out/'gallery.json').write_text(json.dumps(dict(observed=datetime.now(timezone.utc).isoformat(),rows=rows),ensure_ascii=False,indent=2)+'\n')
