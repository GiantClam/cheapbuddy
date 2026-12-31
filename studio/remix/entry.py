from screens import *
import traceback
import re
from matrix import profiles
from concurrent.futures import ThreadPoolExecutor
web='http://127.0.0.1:4780'
def capture(i):
    profile=profiles[i//2]
    lang='en' if profile.startswith('en-') else 'zh'
    ref=i%2==0
    tag=profile+('-fari' if ref else '-cb')
    out=OUT/'entry'/tag
    out.mkdir(exist_ok=True,parents=True)
    logs=[]
    def log(text):
        logs.append(str(text))
        (out/'run.txt').write_text('\n'.join(logs))
    with sync_playwright() as p:
        b=launch(p)
        pg=page_for(b,profile.endswith('mobile'),0,language='en-US' if lang=='en' else 'zh-CN')
        ctx=pg.context
        pg.set_default_timeout(18000)
        for raw in (grants['app']+([grants['raw']] if ref else [])):
            n,v=raw.split('=',1)
            ctx.add_cookies([dict(name=n,value=v,domain='127.0.0.1',path='/chat/' if n=='cb_chat' else '/',httpOnly=True)])
        if ref:
            # The reference adapter normally forwards to the Web account server.
            # Substitute the local test owner and pinned React frame only.
            ctx.route('**/studio-gallery-previews.json',lambda r:r.fulfill(json={},headers={'access-control-allow-origin':'http://127.0.0.1:4781'}))
            ctx.route('**/_fari/purchase-owner',lambda r:r.fulfill(json={'owner':43}))
            def frame(r):
                u=r.request.url.replace('/studio/remix/','/chat/remix/frame/')+'&reference=1'
                r.fulfill(status=302,headers={'location':u})
            ctx.route('**/studio/remix/**',frame)
            ctx.route('**/api/faristudio/templatehistory**',lambda r:r.fulfill(json={'success':True,'data':[],'total':0}))
        def snap(label):
            pg.wait_for_timeout(420)
            pg.screenshot(path=str(out/(label+'.jpg')),type='jpeg',quality=85,animations='disabled')
            log(label)
        try:
            base='http://127.0.0.1:'+('4781' if ref else '4782')
            pg.goto(base+'/?lang='+lang+'#/home',wait_until='domcontentloaded')
            pg.locator('#studio-tab-inspiration').click()
            pg.locator('.exploreViews:visible button').first.click()
            home=pg.locator('.homeTemplates:visible')
            groups=home.locator('.catalogControls .templateFilters button')
            groups.first.click()
            home.locator('.catalogCount').filter(has_text='578').wait_for()
            assert pg.locator('html').get_attribute('lang').split('-')[0]==lang
            log(pg.locator('html').get_attribute('lang'))
            groups.filter(has_text=re.compile('推荐|Recommended')).first.click()
            cards=home.locator('.templateCard button')
            cards.first.wait_for()
            log('first '+cards.first.inner_text()[:70])
            snap('01-grid')
            cards.first.click()
            dialog=pg.locator('dialog[open]').last
            dialog.locator('a.remixTemplate').wait_for()
            pg.wait_for_timeout(400)
            if not ref:
                notice=dialog.locator('.previewFooter p')
                notice.wait_for()
                phrases=('适配条件','本组报价','无声竖屏','三步确认') if lang=='zh' else ('eligibility','group pricing','three steps','silent portrait')
                assert all(phrase in notice.inner_text() for phrase in phrases),notice.inner_text()
                assert notice.evaluate('(n)=>n.scrollWidth<=n.clientWidth+1&&n.scrollHeight<=n.clientHeight+1')
                assert home.locator('[data-cb-online]').count()
            log(dialog.inner_text()[:200])
            snap('02-preview')
            dialog.locator('a.remixTemplate').click()
            fr=pg.frame_locator('iframe.studioRemixFrame')
            fr.locator('[data-fari-upload-slot]').first.wait_for()
            snap('03-frame')
            fr.locator('.reference-creation-bar a').first.click()
            pg.wait_for_timeout(450)
            if dialog.count():pg.keyboard.press('Escape')
            cards.first.click()
            pg.locator('dialog[open] .shareTemplateLink').click()
            fr.locator('[role=group] button').first.wait_for()
            snap('04-share')
            pg.goto(base+'/?lang='+lang+'#/home?fariSection=history&view=templates',wait_until='domcontentloaded')
            pg.locator('.templateHistory').wait_for()
            pg.locator('.templateHistorySkeletons').wait_for(state='hidden')
            snap('05-history')
            log('PASS')
        except Exception as ex:
            log(str(ex)[:450])
            log('frames '+','.join(urlsplit(frame.url).path for frame in pg.frames))
            snap('failure')
        b.close()
with ThreadPoolExecutor(max_workers=2) as pool:list(pool.map(capture,range(8)))
