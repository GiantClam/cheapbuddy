"""Wikimedia's declared streams, display resolution, authors and public source status.
No media requests. Retain only fields needed to identify original, attribution, and streams.
"""
from pathlib import Path
import json,hashlib
from urllib.parse import urlencode,urlsplit
from urllib.request import Request,build_opener,HTTPRedirectHandler
from datetime import datetime,timezone

if not __debug__:raise RuntimeError("Run without -O")
ROOT=Path(__file__).resolve().parents[2]
R=ROOT/'test-results/studio/reference'
OUT=R/'originals39/city'
W=ROOT/'.local/originals39/city'
for p in [OUT,W]:p.mkdir(parents=True,exist_ok=True)
DEMO=ROOT/'studio/fari/services/web/toonflow/deploy/opuscar/library/styles/city-symphony/demo'
UA='CheapBuddy/1.0 (https://github.com/MedrixAI/farivideo; public video provenance audit)'
def read(p):return json.loads(p.read_text())
def write(p,v):p.write_text(json.dumps(v,ensure_ascii=False,indent=1)+'\n')
def digest(raw):return hashlib.sha256(raw).hexdigest()
def stamp():return datetime.now(timezone.utc).isoformat()
class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self,*a):return None

keys=('nyim','cav','earth','empty','pcm','mbn','fw16')
manifest={r['name']:r for r in map(json.loads,(DEMO/'SOURCES.jsonl').read_text().splitlines()) if r['name'] in keys}
assert set(keys)==set(manifest)
old=read(R/'site-authors/sources.json')['rows']
def fields(arr):
    return {str(r['name']):fields(r['value']) if isinstance(r['value'],list) else r['value'] for r in arr}
def inspect():
    titles={row['input'].removeprefix('commons:'):name for name,row in manifest.items()}
    params={'action':'query','format':'json','prop':'videoinfo','viprop':'metadata|size|sha1|derivatives|timestamp','titles':'|'.join(titles)}
    url='https://commons.wikimedia.org/w/api.php?'+urlencode(params)
    with build_opener(NoRedirect).open(Request(url,headers={'User-Agent':UA}),timeout=18) as r:
        assert r.status==200 and 'json' in r.headers.get_content_type()
        raw=r.read(1000000); assert len(raw)<1000000
    result=dict(observed=stamp(),url=url,sha256=digest(raw),rows={})
    for p in json.loads(raw)['query']['pages'].values():
        key=titles[p['title']]
        info=p['videoinfo'][0]
        obj=manifest[key]
        meta=fields(info['metadata'])
        row=dict(authorPage=old[key]['author'],commons=obj['page'],original=obj['url'].split('?')[0],
            alias=obj['file'],credit=obj['credit'],license=obj['license'],shots=obj['used'],
            published=info['timestamp'],size=info['size'],sourceSHA1=info['sha1'],resolution=[info['width'],info['height']],
            required=[obj['w'],obj['h']],requiredFPS=obj['fps'],neededSeconds=obj['dur'],
            variants=[{k:v.get(k) for k in ('transcodekey','type','width','height')} for v in info['derivatives']])
        assert row['size']==old[key]['sourceBytes']
        assert urlsplit(row['original']).hostname=='upload.wikimedia.org'
        if key=='mbn':
            row['streams']=[{k:v[k] for k in ('type','serial','size','length')} for v in meta['streams'].values()]
            video,=[v for v in meta['streams'].values() if v['type']=='Theora']
            row['image']={k:video['header'][k] for k in ('PICW','PICH','FRN','FRD','KFGSHIFT')}
            assert video['serial']==1233001924 and video['size']==61332712
        else:
            row['streams']=[meta[x]['dataformat'] for x in ('video','audio')]
            row['duration']=meta['playtime_seconds']
            row['indexKeys']=sorted(k for k in meta.get('matroska',{}) if k.lower() in ('cues','seekhead','tracks','cluster','clusters','packet_offsets'))
        result['rows'][key]=row
    assert len(result['rows'])==7
    return result
if __name__=='__main__':
    path=OUT/'commons.json'
    if not path.exists():write(path,inspect())
    obj=read(path)
    for k,v in obj['rows'].items():print(k,v['resolution'],v['streams'],v.get('indexKeys'))
