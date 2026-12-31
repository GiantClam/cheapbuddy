"""Record the unauthenticated Fari entry and confirm the six pinned cover/loop resources."""
from datetime import datetime, timezone
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright
from reference_catalog import *
from reference_grid import fetch
import struct
public=report/'site-public'
public.mkdir(exist_ok=True)
codes=['T001','T004','T005','T042','T056','T057']
def address(raw):
    u=urlsplit(raw)
    return u.netloc+u.path
def online():
    records=[]
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel='chrome',headless=True)
        try:
            for label,url in [('requested','https://studio.farivideo.com/#/home'),('web','https://web.farivideo.com/')]:
                ctx=browser.new_context(locale='zh-CN',viewport={'width':1366,'height':900},service_workers='block')
                p=ctx.new_page()
                def restrict(r):
                    req=r.request
                    u=urlsplit(req.url)
                    if (u.scheme=='https' and u.hostname in ['studio.farivideo.com','web.farivideo.com','www.farivideo.com']
                        and req.method=='GET' and req.resource_type in ['document','script','image','font','stylesheet']
                        and not re.search(r'\.(mp4|mp3|ogg|wav|m4a|mov|webm)($|/)',u.path,re.I)):
                        return r.continue_()
                    r.abort()
                ctx.route('**/*',restrict)
                docs=[]
                def observe(res):
                    if res.request.resource_type=='document':
                        docs.append(dict(path=address(res.url),status=res.status))
                p.on('response',observe)
                try:
                    p.goto(url,wait_until='domcontentloaded',timeout=35000)
                except Exception as exc:
                    if 'ERR_HTTP_RESPONSE_CODE_FAILURE' not in str(exc):raise
                    print('HTTP navigation rejected',docs)
                p.wait_for_timeout(1500)
                print(label,docs,address(p.url),p.locator('body').inner_text()[:75])
                p.screenshot(path=public/(label+'.jpg'),quality=80)
                records.append(dict(label=label,url=url,documents=docs,final=address(p.url),file=label+'.jpg'))
                ctx.close()
        finally:browser.close()
    save(public/'entry.json',dict(observed=datetime.now(timezone.utc).isoformat(),signedIn=False,entries=records))

def confirm(code):
    row=load(report/'catalog.json')['rows'][code]
    url=row['urls']['g']
    grid=cache/'grid'/row['source']['g']
    poster=cache/'artwork'/row['source']['p']
    head=fetch(url,40,'0-39')
    assert head==grid.read_bytes()[:40] and head[36:40]==b'moov'
    length=struct.unpack('>I',head[32:36])[0]
    assert 0<length<524288
    meta=fetch(url,length,'32-'+str(31+length))
    assert meta==grid.read_bytes()[32:32+length] and meta.count(b'vide')==1 and b'soun' not in meta and b'mp4a' not in meta
    data=fetch(url,grid.stat().st_size)
    assert data==grid.read_bytes()
    assert row['urls']['p']=='https://media.farivideo.com/previews/studio-inspiration/'+poster.name
    pp=subprocess.check_output(['curl','-qfsS','--proto','=https','--max-filesize',str(poster.stat().st_size),'--max-time','25','--retry','2',row['urls']['p']])
    assert pp==poster.read_bytes()
    result=dict(code=code,checked=datetime.now(timezone.utc).isoformat(),grid=url,poster=row['urls']['p'],gridSHA256=sha(data),posterSHA256=sha(pp),silent=True)
    save(public/(code+'.json'),result)
    print(code,'poster and 5s clip match')
if __name__=='__main__':
    online()
    for c in codes:confirm(c)
