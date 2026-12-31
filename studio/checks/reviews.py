"""Exercise the authenticated operator workflow with the local fixture ledger."""
from pathlib import Path
import json
from playwright.sync_api import sync_playwright

base='http://127.0.0.1:4780'
origin=base+'/chat/api/market'
reviews=origin+'/api/v1/admin/operations/production-reviews'
out=Path('test-results/studio/live')
out.mkdir(parents=True,exist_ok=True)
report={}
with sync_playwright() as pw:
    browser=pw.chromium.launch(channel='chrome',headless=True)
    for owner in [1,43,42]:
        ctx=browser.new_context(locale='zh-CN',viewport={'width':1366,'height':900})
        ctx.route('**/*',lambda r:r.continue_() if r.request.url.startswith(base+'/') else r.abort())
        request=ctx.request
        session=request.post(base+'/api/v1/auth/login',data={'email':f'tester{owner}@example.invalid','password':'local-demo'})
        assert session.ok
        token=session.json()['data']['access_token']
        assert request.post(base+'/chat/api/session',headers={'origin':base,'authorization':'Bearer '+token},data={}).ok
        user=request.get(origin+'/api/v1/session').json()
        ownerheader='x-cheapbuddy-screen-owner'
        hdr={ownerheader:str(user['user']['id']),'origin':base}
        read=request.get(reviews+'?status=all',headers=hdr)
        report[owner]=read.status
        if owner!=42:
            assert read.status==403
            assert request.post(reviews,headers=hdr,data={}).status==403
        else:
            assert read.ok,read.status
            assert request.get(reviews,headers={ownerheader:'9999999999'}).status==403
            assert request.post(reviews,headers=hdr,data={'amount':1}).status==400
            assert request.get(reviews+'?status=missing',headers=hdr).status==400
            items=read.json()['data']['items']
            report['displayed']=len(items)
            assert items and not any(k in row for row in items for k in ['prompt','payload','headers','token','key','apiKey','inputs'])
            page=ctx.new_page()
            page.set_default_timeout(6500)
            for lang,width,height in [('zh-CN',1366,900),('en',390,844)]:
                page.set_viewport_size({'width':width,'height':height})
                page.goto(origin+'/admin/operations?view=exceptions&lang='+lang)
                page.locator('.cb-review .controls button').nth(1).click()
                review=page.locator('.cb-review article').first
                review.wait_for()
                if lang=='zh-CN':
                    with page.expect_response(lambda r:r.url==reviews and r.request.method=='POST') as action:
                        review.locator('button').click()
                    assert action.value.ok,action.value.status
                    body=action.value.json()['data']
                    report['outcome']=body['outcome']
                    duplicate=request.post(reviews,headers=hdr,data=action.value.request.post_data_json)
                    assert duplicate.ok and duplicate.json()['data']['duplicate']
                    report['idempotent']=True
                    assert request.post(reviews,headers={**hdr,'origin':'http://localhost:9999'},data=action.value.request.post_data_json).status==403
                    page.wait_for_function("document.querySelector('.cb-review').getAttribute('aria-busy')==='false'")
                page.wait_for_timeout(150)
                assert page.evaluate('document.documentElement.scrollWidth<=window.innerWidth')
                page.screenshot(path=str(out/('review-'+lang+'.png')),full_page=True)
        assert request.delete(base+'/chat/api/session',headers=hdr).ok
        assert request.get(reviews,headers=hdr).status==401
        ctx.close()
    browser.close()
(out/'review.json').write_text(json.dumps(report,indent=2))
print(report)
