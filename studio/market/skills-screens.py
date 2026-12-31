"""Visual checks of the pinned Vue marketplace using real isolated catalog & quotes."""
import os
import re
import json
import urllib.request
from urllib.parse import urlsplit
from pathlib import Path
from visual_audit import audit,measure
from PIL import Image
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[2]
work=root/'.local/market'
img=root/'.local/entry-assets/services/web/public/fari/studio/skills'
if not img.exists(): img=root/'studio/fari/services/web/public/fari/studio/skills'
out=root/'test-results/market/catalog'
pretheme=os.getenv('MARKET_PRETHEME')=='1'
if pretheme:out=out.with_name('catalog-pretheme')
recheck=os.getenv('MARKET_RETEST')=='1'
if recheck:out=root/'test-results/market'/'recheck'/'catalog'
quote_check=os.getenv('MARKET_CHECK_QUOTES')=='1'
if quote_check:out=root/'test-results/market/next/quotes'
base=os.environ['MKT_TEST_SERVER']
secret=os.environ['MKT_TEST_SECRET']
assert urlsplit(base).hostname=='127.0.0.1'
profiles=[]
def auth(user):return {'Authorization':'Bearer '+secret,'X-Cheapbuddy-User-Id':str(user),'X-Cheapbuddy-Caller':'studio'}
catalog=json.load(urllib.request.urlopen(urllib.request.Request(base+'/api/v1/studio/skills/catalog',headers=auth(102))))['data']
offers={row['title']:row['listing_id'] for row in catalog['market']}
def capture(browser,side,lang,w,h):
    with urllib.request.urlopen(urllib.request.Request(base+'/__reset_capture',method='POST',headers=auth(102))) as reset:
        assert reset.status==204
    errors=[]
    ctx=browser.new_context(viewport=dict(width=w,height=h),device_scale_factor=1,timezone_id='Asia/Shanghai',locale=lang,reduced_motion='reduce',service_workers="block")
    p=ctx.new_page()
    p.set_default_timeout(6000)
    p.on("pageerror",lambda e: errors.append(str(e)))
    user=102
    def router(route):
        url=urlsplit(route.request.url)
        key=url.path
        if url.netloc!=urlsplit(base).netloc:return route.abort()
        if key=='/assets/cb-manrope.woff2':return route.fulfill(path=root/'src/fonts/manrope-latin.woff2')
        if key=='/assets/cb-dm-mono.woff2':return route.fulfill(path=root/'src/fonts/dm-mono-400.woff2')
        if key=='/market-theme.css':return route.fulfill(path=root/'studio/theme.css')
        if key=='/skills':
            theme='class="fari-tv-managed" theme-mode="dark"' if side=='public' and not pretheme else ''
            link='<link rel="stylesheet" href="/market-theme.css">' if side=='public' and not pretheme else ''
            return route.fulfill(content_type='text/html; charset=utf-8',body=f'<!doctype html><html lang="{lang}" {theme}><head><meta charset="UTF-8"><link rel="stylesheet" href="/skills.css">{link}</head><body><div id="app"></div><script type="module" src="/skills.js"></script></body></html>')
        if key in ('/skills.css','/skills.js'):
            return route.fulfill(path=work/side/key[1:])
        if key.startswith('/fari/studio/skills/'):
            path=img/Path(key).name
            if not path.exists():errors.append('missing '+key);return route.abort()
            return route.fulfill(path=path)
        if key=='/api/faristudio/personalSkills':
            return route.fulfill(json={'data':[]})
        if key.startswith('/api/faristudio/marketSkills'):
            verb=key.split('/')[-1]
            if verb=='marketSkills':suffix='catalog?'+url.query
            elif verb=='order':suffix='orders'
            elif verb=='quote':
                listing=route.request.post_data_json['listing_id']
                assert re.fullmatch(r'mkt\.[a-f0-9]{24}',listing)
                suffix=listing+'/quotes'
            else:raise AssertionError(verb)
            response=route.fetch(url=base+'/api/v1/studio/skills/'+suffix,headers={**auth(user),'content-type':'application/json'},max_redirects=0)
            if response.status!=200:errors.append((key,response.status))
            return route.fulfill(response=response)
        return route.abort()
    p.route("**/*",router)
    def snap(n,title):
        if recheck and n!=16 and (lang!='zh-CN' or n not in (2,3,5,6,20)):return
        name=f'V09-{n:02}-{lang}-{w}';folder=out/name;folder.mkdir(parents=True,exist_ok=True)
        p.mouse.move(0,0)
        if n not in (10,15,16):assert not p.locator('.el-dialog:visible').count()
        p.wait_for_timeout(250)
        if measure(p,'quotes' if quote_check else 'catalog',name,side=='reference'):return
        p.screenshot(path=folder/(side+'.png'),full_page=True,animations='disabled',caret='hide')
        if side=='public':
            a,b=[Image.open(folder/(f+'.png')).convert('RGB') for f in ('reference','public')]
            if not a.getbbox() or not b.getbbox():raise ValueError(name+' is blank')
            pair=Image.new('RGB',(a.width+b.width+2,max(a.height,b.height)),'grey')
            pair.paste(a);pair.paste(b,(a.width+2,0));pair.save(folder/'pair.png')
            profiles.append(dict(id=name,step=title,actor=user,viewport=[w,h],locale=lang,source=name+'/reference.png',target=name+'/public.png',pair=name+'/pair.png',browser=browser.version,status='原组件隔离宿主，待核查主站集成'))
            (out/'index.json').write_text(json.dumps(dict(items=profiles,notes=notes),ensure_ascii=False,indent=2))
            print(name,'paired',flush=True)
    def visit(title=None):
        p.goto(base+'/skills'+('?listingId='+offers[title] if title else ''),wait_until='networkidle')
        p.locator('.skBackNav' if title else '.skExploreCard').first.wait_for()
    try:
        if quote_check:
            for n,title,label in [(11,'绿色创作指南','免费技能'),(12,'社区配音工作流','技能解锁和制作报价分离'),(14,'社区配音工作流','来源未接通和解锁缺口')]:
                user=104 if n==14 else 102
                visit(title)
                p.locator('.skQuoteStack').wait_for()
                if side=='public':
                    text=p.locator('.skQuoteStack').inner_text()
                    assert ('尚未接通' if lang=='zh-CN' else 'not connected') in text
                    assert ('制作费用和缺口' if lang=='zh-CN' else 'production costs and any shortfall') in text
                    if n==11:assert ('不扣积分' if lang=='zh-CN' else 'uses no credits') in text
                snap(n,label)
            assert not errors,errors
            return
        visit();snap(2,'探索目录')
        p.locator('.skNewBtn').click();snap(3,'新技能菜单')
        p.get_by_role('menuitem',name=re.compile('编写技能|Write skill')).click();snap(4,'编写个人技能')
        visit()
        p.locator('.skTab').nth(1).click();snap(5,'我的技能库')
        visit()
        p.locator('.skFilterPill.paidTab').click()
        p.locator('.skHoverUnlockBtn').first.wait_for(state='attached');snap(6,'付费目录')
        p.locator('.skExploreCard').filter(has=p.locator('.skHoverUnlockBtn')).first.click()
        p.locator('.skShowcaseSideStack').wait_for();snap(7,'社区展示详情')
        p.locator('.skShowcaseSideStack button').first.click();snap(8,'展示条目提醒弹层')
        p.locator('.skUnlockActions button').first.click()
        p.locator('.skUnlockHead').get_by_text(re.compile('已开启上线提醒|Launch reminder enabled')).first.wait_for()
        snap(9,'已开启提醒，无交易')
        p.locator('.skUnlockActions .skUnlockGhostBtn').click();p.locator('.skGithubModal').wait_for();snap(10,'认领转 GitHub 导入')
        for number,title,label in [(11,'绿色创作指南','免费获取'),(12,'社区配音工作流','付费解锁报价'),(13,'产品口播草案','已购技能调用')]:
            visit(title);snap(number,label)
        user=104
        visit('社区配音工作流');snap(14,'可购额度不足')
        assert p.locator('.skShortfallBox').is_visible()
        if side=='public':
            assert '查看市场订单' in p.locator('.skShortfallBox').inner_text() or 'View market orders' in p.locator('.skShortfallBox').inner_text()
            assert p.locator('.skDetailTitleBlock h1').bounding_box()['height'] < 95
        user=102
        visit();p.locator('.skNewBtn').click()
        p.get_by_role('menuitem',name=re.compile('上传技能|Upload skill')).click()
        p.locator('.skUploadModal').wait_for();snap(15,'文件导入弹层')
        visit();p.locator('.skArticleCard').first.click()
        p.locator('.el-dialog').wait_for();snap(16,'创作与分成指南')
        p.locator('.el-dialog .skDarkCta').click()
        p.locator('.el-dialog').wait_for(state='hidden')
        p.locator('.skBackNav').first.wait_for();snap(17,'发布技能前置条件')
        for n,title,label in [(18,'绿色创作指南','免费添加完成'),(19,'社区配音工作流','付费解锁完成')]:
            visit(title)
            p.locator('.skQuoteStack button').first.click()
            p.get_by_role('button', name=re.compile('立即使用|Use now')).first.wait_for()
            snap(n,label)
        visit();p.locator('.skTab').nth(1).click();snap(20,'解锁后的技能库')
        assert not errors,errors
    except Exception:
        print('failed',side,lang,w,errors,p.locator('body').inner_text()[:220],flush=True);raise
    finally:ctx.close()
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless=True,args=['--disable-background-networking'])
    notes=dict(browser=browser.version,source='b6094a6c5fb87e6472a0ae2e2e6e549ed54c2692',clock='同一固定批次的用户与订单，禁动画，1 倍',path='独立 FariStudioSkills.vue 原组件与挂接副本，个人库空态，市场数据来自本地 Go 服务。')
    try:
        for lang in ['zh-CN','en']:
            for w,h in [(1440,1000),(390,844)]:
                if audit and os.getenv('MARKET_A16_PROBE') and not os.environ['MARKET_A16_PROBE'].endswith('-'+lang+'-'+str(w)):continue
                for side in (['public'] if audit and os.getenv('MARKET_A16_RETAKE')=='1' else ['reference','public']): capture(browser,side,lang,w,h)
    finally:browser.close()
