"""Read-only browser checks for the offline viewer and isolated fixture server."""
from reference_catalog import *
from playwright.sync_api import sync_playwright
from urllib.parse import urlsplit
def verify(p):
    p.wait_for_function("document.images.length>0 && [...document.images].every(im=>im.complete&&im.naturalWidth>0)")
    assert p.evaluate("document.documentElement.scrollWidth<=innerWidth+1")
    assert p.locator('main .grid').first.locator('img').count()==3
with sync_playwright()as pw:
    browser=pw.chromium.launch(channel='chrome',headless=True)
    results=[]
    for w,h in [(1366,900),(390,844)]:
        p=browser.new_page(viewport=dict(width=w,height=h))
        p.set_default_timeout(6000)
        p.goto((report/'index.html').as_uri())
        assert p.locator('#item option').count()==452
        verify(p)
        p.screenshot(path=report/f'viewer-{w}.jpg',quality=87)
        for selector,number in [('grid',421),('drawing',4),('filmstrip',1),('static',26),('限定镜头',11),('工程双帧',18),('Opuscar',29),('app',10)]:
            p.select_option('#type',selector)
            assert p.locator('#item option').count()==number,selector
            verify(p)
        p.click('[data-part=application]')
        p.click('[data-layout=en-390]')
        p.click('[data-tab="1"]')
        verify(p)
        p.click('[data-tab="2"]')
        verify(p)
        p.select_option('#type','')
        p.fill('#search','T086')
        assert p.locator('#item').input_value()=='T086'
        verify(p)
        p.fill('#search','non-existent-template')
        assert p.locator('#item option').count()==0
        p.fill('#search','')
        p.click('#next')
        assert p.locator('#item').input_value()=='T002'
        p.click('#prev')
        assert p.locator('#item').input_value()=='T001'
        results.append(w)
        p.close()
    browser.close()
    client=pw.request.new_context(max_redirects=0,timeout=10000)
    origin='http://127.0.0.1:4780'
    studio='http://127.0.0.1:4782'
    grid=load(report/'grid/T001.json')
    path=studio+'/assets/cb-ref-'+grid['sha256'][:32]+'.mp4'
    assert client.get(path).status==401
    login=client.post(origin+'/api/v1/auth/login',data={'email':'tester2@example.invalid','password':'local-demo'})
    assert login.ok
    auth={'Origin':origin,'Authorization':'Bearer '+login.json()['data']['access_token']}
    assert client.post(origin+'/chat/api/session',headers=auth,data={}).ok
    assert client.post(origin+'/chat/api/group',headers=auth,data={'groupId':1,'keyId':2}).ok
    assert client.head(path).status==200
    res=client.get(path)
    assert res.ok and sha(res.body())==grid['sha256']
    assert res.headers['content-type']=='video/mp4'and 'private'in res.headers['cache-control']
    partial=client.get(path,headers={'Range':'bytes=24-78'})
    assert partial.status==206 and partial.body()==res.body()[24:79]
    assert client.get(path,headers={'Range':'bytes=999999999-'}).status==416
    assert client.get(path.replace('.mp4','-unknown.mp4')).status==404
    assert client.get(studio+'/assets/cb-ref-'+('0'*32)+'.mp4').status==404
    api=client.get(origin+'/api/v1/templates?limit=25&view=studio&offset=0',headers=auth)
    online=dict(status=api.status,isCatalog=False)
    if api.ok:
        try:online['isCatalog']=bool(api.json().get('data',{}).get('items'))
        except Exception:pass
    client.dispose()
    save(report/'local-regression.json',dict(viewer=results,media=['guest401','head200','hash200','range206','range416','invalid404','unknown404'],onlineFixture=online))
    print('verified',results,online)
