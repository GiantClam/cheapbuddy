"""Check the authenticated, locally built gallery with a loopback-only fixture."""
from reference_catalog import project,report,load,save,sha
from playwright.sync_api import sync_playwright
import runpy,subprocess

if not __debug__:raise RuntimeError('Assertions required')
pid=subprocess.check_output(['lsof','-t','-iTCP:4780','-sTCP:LISTEN'],text=True).split()
assert len(pid)==1
assert subprocess.check_output(['ps','-p',pid[0],'-o','command='],text=True).strip().endswith('node studio/local.mjs --fixtures')
origin='http://127.0.0.1:4780'
host='http://127.0.0.1:4782'
codes=['T001','T004','T005','T042','T056','T057']
catalog=load(report/'site-tracks'/'summary.json')['rows']
login=runpy.run_path(str(project/'studio/remix/screens.py'))['login']
checks=[]
with sync_playwright() as pw:
    browser=pw.chromium.launch(channel='chrome',headless=True)
    ctx=browser.new_context(service_workers='block')
    client=ctx.request
    try:
        files=[]
        for code in codes:
            r=next(i for i in catalog if i['code']==code)
            for kind,digest in [('full',r['sha256']),('grid',r['gridSha256'])]:
                path='/assets/cb-ref-'+digest[:32]+'.mp4'
                url=host+path
                for method in (client.get,client.head):
                    assert method(url,max_redirects=0).status==401
                files.append((code,kind,digest,url,path))
        login(ctx,2,origin)
        for code,kind,digest,url,path in files:
            head=client.head(url,max_redirects=0)
            assert head.status==200 and head.headers['accept-ranges']=='bytes'
            assert head.headers['cache-control']=='private, no-store'
            assert head.headers['content-type']=='video/mp4'
            res=client.get(url,max_redirects=0)
            assert res.status==200 and sha(res.body())==digest
            body=res.body()
            size=len(body)
            assert size==int(head.headers['content-length'])
            ranges={}
            for span,start,stop in [('0-0',0,1),('24-78',24,79),('-128',size-128,size),(str(size-80)+'-',size-80,size)]:
                a=client.get(url,headers={'Range':'bytes='+span},max_redirects=0)
                assert a.status==206 and a.body()==body[start:stop]
                assert a.headers['content-range']==f'bytes {start}-{stop-1}/{size}'
                ranges[span]=a.status
            for invalid in [str(size)+'-','50-10','0-1,3-4']:
                a=client.get(url,headers={'Range':'bytes='+invalid},max_redirects=0)
                assert a.status==416 and a.headers['content-range']==f'bytes */{size}'
                ranges[invalid]=a.status
            checks.append(dict(code=code,kind=kind,path=path,sha256=digest,size=size,guestGET=401,guestHEAD=401,
                               signedInGET=res.status,signedInHEAD=head.status,cache=head.headers['cache-control'],ranges=ranges))
        assert client.get(host+'/assets/cb-ref-'+('0'*32)+'.mp4',max_redirects=0).status==404
    finally:
        ctx.close()
        browser.close()
assert len(checks)==12
save(report/'site-player/access.json',{'unknown':404,'files':checks})
print('PASS',len(checks),'videos, guest / signed in / hash / private / 4 valid and 3 invalid range tests per video')
