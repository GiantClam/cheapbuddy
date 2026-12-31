from playwright.sync_api import sync_playwright
from pathlib import Path
import json,os,sys,time
from urllib.parse import urlsplit
BASE='http://127.0.0.1:4790'
ROOT=BASE+'/chat/remix/'
OUT=Path('test-results/studio/remix')
OUT.mkdir(exist_ok=True,parents=True)
def login(ctx,user=1,origin=BASE):
    h={'Origin':origin,'Authorization':'Bearer fixture-'+str(user)}
    if origin!=BASE:
        r=ctx.request.post(origin+'/api/v1/auth/login',data={'email':f'tester{user}@example.invalid','password':'local-demo'})
        h['Authorization']='Bearer '+r.json()['data']['access_token']
    for p,d in [('session',{}),('group',{'groupId':1,'keyId':user})]:
        r=ctx.request.post(origin+'/chat/api/'+p,headers=h,data=d,timeout=25000)
        assert r.ok,(r.status,r.text())
def page_for(browser,mobile=False,user=1,origin=BASE,language='zh-CN'):
    ctx=browser.new_context(viewport={'width':390,'height':844} if mobile else {'width':1366,'height':880},locale=language,reduced_motion='reduce')
    if user:login(ctx,user,origin)
    ctx.route("**/*",lambda route:route.continue_() if urlsplit(route.request.url).hostname=='127.0.0.1' else route.abort())
    page=ctx.new_page()
    page.set_default_timeout(6500)
    page.on('pageerror',lambda e:print('PAGE',str(e)[:260],flush=True))
    page.on('response',lambda r:print('HTTP',r.status,urlsplit(r.url).path.split('/share/')[0][:64],flush=True) if r.status>=400 else None)
    page.on('console',lambda c:print(c.type,c.text[:160],flush=True) if c.type=='error' else None)
    return page
def launch(p):
    return p.chromium.launch(channel='chrome',headless=True,args=['--autoplay-policy=no-user-gesture-required','--disable-background-networking'])
def visit(page,route,lang='zh-CN',ref=False):
    url=ROOT+route+('&' if '?' in route else '?')+'lang='+lang+('&reference=1' if ref else '')
    page.goto(url,wait_until='domcontentloaded',timeout=16000)
def shot(page,name):
    page.screenshot(path=str(OUT/(name+'.jpg')),type='jpeg',quality=82,animations='disabled',timeout=9500)
def probe():
    with sync_playwright() as p:
        browser=launch(p)
        page=page_for(browser)
        for i,route in enumerate(sys.argv[1:] or ['templates','create/177?entry=remix','history','create/177?entry=remix&share=template']):
            visit(page,route)
            page.wait_for_timeout(850)
            print(i,route,page.locator('body').inner_text()[:205].replace('\n',' '),page.locator('input[type=file]').count(),flush=True)
            shot(page,'probe'+str(i))
        browser.close()
if __name__=='__main__':probe()
