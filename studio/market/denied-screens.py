"""Permission denied in HTML and JSON, through the same proxy being reviewed."""
import os
from pathlib import Path
from urllib.parse import urlsplit
from visual_audit import measure
from playwright.sync_api import sync_playwright
base=os.environ['MKT_TEST_SERVER']
assert urlsplit(base).hostname=='127.0.0.1'
with sync_playwright() as pw:
    browser=pw.chromium.launch(channel='chrome',headless=True)
    try:
        for lang in ['zh-CN','en']:
            for dev,w,h in [('desktop',1440,1000),('mobile',390,844)]:
                ctx=browser.new_context(locale=lang,viewport=dict(width=w,height=h),timezone_id='Asia/Shanghai',service_workers='block')
                page=ctx.new_page()
                headers={'Authorization':'Bearer '+os.environ['MKT_TEST_SECRET'],'X-Fixture-User':'102','accept-language':lang}
                def intercept(route):
                    if not route.request.url.startswith(base+'/'):return route.abort()
                    return route.continue_(headers={**route.request.headers,**headers,**({'accept':'application/json'} if route.request.url.endswith('?format=json') else {})})
                ctx.route('**/*',intercept)
                for path,code,screen in [('skill-market','MARKET_ADMIN_REQUIRED','V11-15'),('operations','OPERATOR_REQUIRED','V12-43')]:
                    url=base+'/chat/api/market/admin/'+path
                    fallback=ctx.request.get(url,headers={**headers,'accept':'application/json'})
                    assert fallback.status==403 and fallback.json()['error']['code']==code
                    initial=page.goto(url+'?format=json')
                    assert initial.status==403 and code in page.locator('body').inner_text()
                    path=Path(__file__).resolve().parents[2]/'test-results/market/review/before'
                    if os.getenv('MARKET_SEGMENTS')=='1':
                        path=Path(__file__).resolve().parents[2]/'test-results/market/segments/denial/before'
                    path.mkdir(exist_ok=True,parents=True)
                    page.screenshot(path=path/(screen+'-'+lang+'-'+dev+'-403.png'))
                    result=page.goto(url)
                    assert result.status==403 and code in page.locator('code').inner_text()
                    assert ('required' if lang=='en' else '权限') in page.locator('h1').inner_text()
                    assert page.locator('a').get_attribute('href')=='/chat/'
                    measure(page,'screens' if screen=='V11-15' else 'additional',screen+'-'+lang+'-'+dev,False)
                ctx.close()
    finally:browser.close()
