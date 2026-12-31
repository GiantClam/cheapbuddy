"""Query Wikimedia Commons' public thumbtime function for selected source frames.
These are real timed JPEGs for partial scene checks only. No full streams or audio.
"""
from pathlib import Path
import io,requests,json,time,os,sys,hashlib
from urllib.parse import urlsplit,unquote
from PIL import Image
root=Path(__file__).resolve().parents[2]
work=root/'.local/film-inputs'
out=root/'test-results/studio/reference/film-inputs'
versions=json.loads((out/'wiki.json').read_text())
frames=out/'original-stills'
frames.mkdir(exist_ok=True)
source={}
for code in ['T001','T004']:
    base=root/'.local'/('archive-repair' if code=='T001' else 'extended-repair')/code
    source.update({i['name']:i for i in map(json.loads,(base/'SOURCES.jsonl').read_text().splitlines())})
s=requests.Session()
s.headers['User-Agent']='LemoOpuscar/1.0 (https://github.com/lemomo-ai/lemo-opuscar)'
def sample(name,t):
    if not float(t).is_integer():raise ValueError('fractional thumbtime is unreliable')
    row=source[name]
    w,h=row['w'],row['h']
    if name=='empty':w,h=1920,1080
    param=f'{w}px-seek={t:g}'
    files=f'{name}-{t:g}'
    dest=frames/f'{files}.jpg'
    record=frames/f'{files}.json'
    if record.exists():
        assert hashlib.sha256(dest.read_bytes()).hexdigest()==json.loads(record.read_text())['sha256']
        return
    title=row['input'].split(':',1)[1]
    args={'format':'json','action':'query','titles':title,'prop':'videoinfo','viprop':'url','viurlparam':param}
    s.cookies.clear()
    r=s.get('https://commons.wikimedia.org/w/api.php',params=args,timeout=16)
    if r.status_code==429:raise SystemExit('rate limit')
    r.raise_for_status()
    info=next(iter(r.json()['query']['pages'].values()))['videoinfo'][0]
    url=info['thumburl']
    assert urlsplit(url).hostname in ['thumb.wikimedia.org','upload.wikimedia.org'] and urlsplit(url).path.endswith('.jpg')
    assert param+'-' in unquote(urlsplit(url).path)
    s.cookies.clear()
    with s.get(url,timeout=35,stream=True,allow_redirects=False) as reply:
        if reply.status_code==429:raise SystemExit('rate limit')
        reply.raise_for_status()
        assert reply.headers['Content-Type'].startswith('image/jpeg')
        data=reply.content
    with Image.open(io.BytesIO(data)) as im:
        assert im.format=='JPEG' and im.width>=w and im.height>=h,im.size
        im.verify()
    dest.write_bytes(data)
    evidence=dict(key=name,request=r.url,url=url,source=row['page'],credit=row['credit'],license=row['license'],licenseURL=row.get('license_url'),requestedTime=t,filename=dest.name,width=im.width,height=im.height,sha256=hashlib.sha256(data).hexdigest())
    record.write_text(json.dumps(evidence,indent=1,ensure_ascii=False)+'\n')
    print(name,t,im.size,flush=True)
    time.sleep(2)
if __name__=='__main__':
    requested={'v_rows':[28,15,16],'v_apiary':[88,124,104],'v_entrance':[401,420],
               'nyim':[1,78,88,57,53,100,42,106,109,94],
               'pcm':[61],'mbn':[1],'earth':[85],'cav':[5,13,88,105],'empty':[1,9],'fw16':[131]}
    order=[(name,times[0]) for name,times in requested.items()]+[(name,t) for name,times in requested.items() for t in times[1:]]
    if len(sys.argv)>1:order=[(name,float(t)) for name,t in (arg.split(':') for arg in sys.argv[1:])]
    for name,t in order:
        try:sample(name,t)
        except Exception as e:print(name,t,type(e).__name__,str(e)[:96],flush=True)
