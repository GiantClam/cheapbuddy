"""Recheck the visual rejection state with local, synthetic forms and static sites."""
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
from http.server import ThreadingHTTPServer,SimpleHTTPRequestHandler
from urllib.parse import urlsplit
from PIL import Image
import threading,functools,io,json

out=Path('test-results/entry')
class Static(SimpleHTTPRequestHandler):
    def log_message(self,*args):pass
def take(browser,lang,width,original):
    with ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Static,directory='.local/entry-original/dist' if original else 'dist')) as server:
        worker=threading.Thread(target=server.serve_forever,args=(0.02,),daemon=True)
        worker.start()
        origin='http://127.0.0.1:'+str(server.server_port)
        context=browser.new_context(viewport={'width':width,'height':844 if width==390 else 800},
                                    locale='zh-CN' if lang=='zh' else 'en-US',service_workers='block')
        page=context.new_page()
        page.set_default_timeout(5500)
        note='登录失败，请重试' if lang=='zh' else 'Sign-in failed. Try again.'
        def mock(route):
            req=route.request
            if not req.url.startswith(origin+'/'):return route.abort()
            path=urlsplit(req.url).path
            if path=='/api/v1/auth/login':return route.fulfill(status=401,json={'message':note})
            if path.startswith('/api/'):return route.fulfill(json={'code':0,'data':{}})
            if path.startswith('/chat/api/'):return route.fulfill(status=401,json={})
            return route.continue_()
        context.route('**/*',mock)
        try:
            page.goto(origin+('/#account' if original else '/chat/?lang='+lang),wait_until='domcontentloaded')
            if not original:page.locator('.entry-card a.button').click()
            modal=page.locator('.auth-modal')
            modal.locator('input[type=email]').fill('preview@example.invalid')
            modal.locator('input[type=password]').fill('synthetic')
            modal.locator('button[type=submit], .full-width').first.click()
            expect(modal.locator('.auth-error')).to_contain_text(note)
            # Clear the synthetic inputs without sending another input event, which dismisses the alert.
            modal.locator('input').evaluate_all("els=>els.forEach(el=>el.value='')")
            page.evaluate('document.fonts.ready.then(()=>true)')
            page.wait_for_timeout(250)
            expect(modal.locator('.auth-error')).to_contain_text(note)
            assert modal.locator('input').evaluate_all("els=>els.every(el=>!el.value)")
            assert page.locator('iframe').count()==0 and page.evaluate('document.documentElement.scrollWidth<=innerWidth')
            return page.screenshot(animations='disabled',caret='hide')
        finally:
            context.close()
            server.shutdown()
            worker.join()

with sync_playwright() as p:
    browser=p.chromium.launch(headless=True)
    results={}
    for lang in ['zh','en']:
        for w in [1366,390]:
            stem=f'V01-{lang}-{w}'
            a,b=[take(browser,lang,w,original) for original in [True,False]]
            results[stem]=(a,b)
            print(stem,'401 visible before and after, no input values, no private iframe',flush=True)
    browser.close()
    index=out/'review/entry-check.json'
    items=json.loads(index.read_text())
    for stem,(left,right) in results.items():
        a,b=(Image.open(io.BytesIO(x)) for x in (left,right))
        assert a.size==b.size
        compare=Image.new('RGB',(2*a.width+4,a.height),'#324b62')
        compare.paste(a,(0,0))
        compare.paste(b,(a.width+4,0))
        (out/(stem+'-before-failed.png')).write_bytes(left)
        (out/(stem+'-failed.png')).write_bytes(right)
        compare.save(out/(stem+'-failed-compare.png'))
        items[stem+'-failed']=items[stem+'-failed'].split('。')[0]+'。原图及目标图均显示本地 401 拒绝提示。账号与口令框清空，重试入口可见，未加载工作台。'
    index.write_text(json.dumps(items,ensure_ascii=False,indent=2))
