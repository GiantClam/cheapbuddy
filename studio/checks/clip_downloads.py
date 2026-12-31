"""Verify the exact bytes returned to a local, signed-in browser. Keep no auth data."""
from hashlib import sha256
import json
from pathlib import Path
import re

base='http://127.0.0.1:4782/assets/'
films=Path(__file__).resolve().parents[2]/'test-results/studio/films'

def paths():
    rows=json.loads((films/'manifest.json').read_text())
    for entry in rows:
        if not entry['film']:continue
        code=entry['code']
        assert re.fullmatch('T[0-9]{3}',code)
        info=json.loads((films/code/'film.json').read_text())
        assert info['sha256']==entry['sha256'] and info['id']==entry['id']
        path='cb-clip-'+code+'-'+info['sha256'][:16]+'-'+info['captionsSHA256'][:10]
        assert re.fullmatch('cb-clip-T[0-9]{3}-[0-9a-f]{16}-[0-9a-f]{10}',path)
        yield code,base+path,info

def denied(request):
    _,url,_=next(paths())
    for suffix in ('.mp4','.vtt'):
        response=request.get(url+suffix,headers={'range':'bytes=0-15'},max_redirects=0)
        assert response.status==401,response.status
        response.dispose()

def download(request):
    checked={}
    for code,url,info in paths():
        doc={}
        for ext,kind,key in [('mp4','video/mp4','sha256'),('vtt','text/vtt','captionsSHA256')]:
            file=url+'.'+ext
            response=request.get(file,max_redirects=0)
            assert response.status==200,(code,response.status)
            assert response.headers['content-type'].split(';')[0]==kind
            assert 'no-store' in response.headers['cache-control']
            body=response.body()
            assert len(body)==int(response.headers['content-length'])
            digest=sha256(body).hexdigest()
            assert digest==info[key],code
            doc[ext]=digest
            response.dispose()
            if ext=='vtt':continue
            size=len(body)
            for selection,start,end in [('0-15',0,15),('-32',size-32,size-1)]:
                partial=request.get(file,headers={'range':'bytes='+selection},max_redirects=0)
                assert partial.status==206 and partial.body()==body[start:end+1],code
                assert partial.headers['content-range']==f'bytes {start}-{end}/{size}'
                partial.dispose()
            invalid=request.get(file,headers={'range':f'bytes={size}-'},max_redirects=0)
            assert invalid.status==416 and invalid.headers['content-range']==f'bytes */{size}',code
            invalid.dispose()
            doc['ranges']=[206,206,416]
        checked[code]=doc
    assert len(checked)==544
    return checked

def originals(request):
    files=json.loads((films.parent/'original-media/library.json').read_text())['assets']
    checks={}
    for item in files:
        path=item['asset']
        assert re.fullmatch('/assets/fari-(?:showcase|skills|anatomy)/[a-z0-9-]+[.]mp4',path)
        url='http://127.0.0.1:4782'+path
        r=request.get(url,max_redirects=0)
        assert r.status==200 and r.headers['content-type'].split(';')[0]=='video/mp4',(path,r.status,r.headers.get('content-type'))
        raw=r.body()
        r.dispose()
        digest=sha256(raw).hexdigest()
        assert digest==item['sha256'] and len(raw)==item['bytes'],path
        section=request.get(url,headers={'range':'bytes=0-15'},max_redirects=0)
        assert section.status==206 and section.body()==raw[:16],(path,section.status)
        checks[path]=dict(sha256=digest,bytes=len(raw),status=200,range=section.status)
        section.dispose()
    assert len(checks)==49
    return checks
