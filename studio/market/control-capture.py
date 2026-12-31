"""Exercise the authenticated, loopback-only operator UI and capture every new state."""
from pathlib import Path
from visual_audit import audit,measure
from urllib.parse import urlsplit
import os,json,sys,re
from PIL import Image
from playwright.sync_api import sync_playwright,expect
root=Path(__file__).resolve().parents[2]
work=root/'.local/market'
mode=sys.argv[1]
out=root/'test-results/market/next'/mode
out.mkdir(parents=True,exist_ok=True)
base=os.environ['MKT_TEST_SERVER']
assert urlsplit(base).hostname=='127.0.0.1'
prefix='/chat/api/market'
auth={'Authorization':'Bearer '+os.environ['MKT_TOKEN']}
records=[]
def run(browser,locale,w):
    ctx=browser.new_context(viewport={'width':w,'height':844 if w==390 else 1000},locale=locale,timezone_id='Asia/Shanghai',service_workers='block',device_scale_factor=1,reduced_motion='reduce')
    reference=True
    errors=[]
    def intercept(r):
        url=urlsplit(r.request.url)
        if not r.request.url.startswith(base+'/'):return r.abort()
        path=url.path.removeprefix(prefix)
        if reference and path in ('/admin/operations','/assets/operations.css','/assets/operations.js'):
            return r.fulfill(path=work/'reference'/('operations.html' if path.startswith('/admin/') else Path(path).name))
        resp=r.fetch(url=base+prefix+path+'?'+url.query,headers={**r.request.headers,**auth},max_redirects=0)
        if resp.status>=400 and resp.status!=409:errors.append([path,resp.status])
        return r.fulfill(response=resp)
    ctx.route('**/*',intercept)
    page=ctx.new_page()
    page.set_default_timeout(8000)
    page.on('pageerror',lambda e:errors.append(str(e)[:100]))
    def visit(view):
        page.goto(base+('' if reference else prefix)+'/admin/operations?view='+view+'&lang='+locale,wait_until='networkidle')
        page.evaluate('document.fonts.ready')
        assert len(page.locator('body').inner_text())>50
    def model_shot(code,title,dialog=False):
        name=f'V12-{code}-{locale}-{w}'
        page.mouse.move(0,0)
        page.wait_for_timeout(140)
        assert not errors,errors
        src=out/(name+'-reference.png')
        dest=out/(name+'.png')
        if measure(page,mode,name,reference,dialog):return
        page.screenshot(path=src if reference else dest,animations='disabled',caret='hide',full_page=not dialog)
        if reference:return
        assert not page.evaluate('document.documentElement.scrollWidth > innerWidth'),name
        a,b=[Image.open(f).convert('RGB') for f in (src,dest)]
        pair=Image.new('RGB',(a.width+2+b.width,max(a.height,b.height)),'grey')
        pair.paste(a);pair.paste(b,(a.width+2,0));pair.save(out/(name+'-pair.png'))
        records.append(dict(id=name,step=title,locale=locale,width=w,baseline='model-center',source=src.name,target=dest.name,pair=name+'-pair.png',browser=browser.version))
        (out/'items.json').write_text(json.dumps(records,ensure_ascii=False,indent=2))
    try:
        if mode=='models':
            for original in [True,False]:
                reference=original
                visit('model-center')
                page.locator('input[placeholder*="model_key"]').first.fill('demo')
                row=page.locator('tbody tr').filter(has_text='Demo').first
                row.wait_for()
                model_shot(37,'模型筛选与操作')
                row.get_by_role('button',name=re.compile('^(配置|Configure)$'),exact=True).click()
                page.locator('[role=dialog]').wait_for()
                model_shot(38,'编辑模型与单价',True)
                page.locator('[role=dialog]').get_by_role('button',name=re.compile('^(取消|Cancel)$'),exact=True).click()
                row.get_by_role('button',name=re.compile('^(熔断|Pause)$'),exact=True).click()
                page.locator('#fv-ks-form textarea').fill('local simulation')
                model_shot(39,'异常熔断复核',True)
                with page.expect_response(lambda r:r.request.method=='PATCH' and r.url.endswith('/kill-switch')) as result:
                    page.locator('button[form="fv-ks-form"]').click()
                assert result.value.ok, result.value.status
                row.get_by_role('button',name=re.compile('^(恢复|Restore)$'),exact=True).wait_for()
                model_shot(40,'异常熔断生效')
                row.get_by_role('button',name=re.compile('^(恢复|Restore)$'),exact=True).click()
                page.locator('#fv-ks-form textarea').fill('local recovery')
                model_shot(41,'恢复前权限提醒',True)
                page.locator('[role=dialog]').get_by_role('button',name=re.compile('^(取消|Cancel)$'),exact=True).click()
                visit('model-center&tab=revisions')
                page.get_by_role('button',name=re.compile('^(回滚到此版本|Roll back to this version)$')).first.click()
                page.locator('#fv-rollback-form textarea').fill('local rollback')
                model_shot(42,'回滚价格与路由复核',True)
                with page.expect_response(lambda r:r.request.method=='POST' and r.url.endswith('/rollback')) as result:
                    page.locator('button[form="fv-rollback-form"]').click()
                assert result.value.ok,result.value.status
                visit('model-center')
                page.locator('input[placeholder*="model_key"]').first.fill('demo')
                row.get_by_role('button',name=re.compile('^(熔断|Pause)$'),exact=True).wait_for()
            return
        for view in (['audit','image-safety'] if mode=='access' else ['tasks']):
            visit(view)
            if not audit:page.screenshot(path=out/f'reference-{view}-{locale}-{w}.png',animations='disabled',full_page=True)
        reference=False
        visit('controls' if mode=='access' else 'receipts')
        def shot(code,title,origin='audit',dialog=False):
            name=f'V12-{code}-{locale}-{w}'
            page.mouse.move(0,0)
            page.wait_for_timeout(120)
            assert not errors,errors
            assert not page.evaluate('document.documentElement.scrollWidth > innerWidth'),name
            src=out/f'reference-{origin}-{locale}-{w}.png'
            dest=out/(name+'.png')
            if measure(page,mode,name,False,dialog):return
            page.screenshot(path=dest,animations='disabled',caret='hide',full_page=not dialog)
            a,b=[Image.open(f).convert('RGB') for f in (src,dest)]
            pair=Image.new('RGB',(a.width+2+b.width,max(a.height,b.height)),'grey')
            pair.paste(a);pair.paste(b,(a.width+2,0))
            pair.save(out/(name+'-pair.png'))
            records.append(dict(id=name,step=title,locale=locale,width=w,baseline=origin,source=src.name,target=dest.name,pair=name+'-pair.png',browser=browser.version))
            (out/'items.json').write_text(json.dumps(records,ensure_ascii=False,indent=2))
        if mode=='receipt':
            page.locator('tbody').get_by_text('gpt-image-2.5').first.wait_for()
            assert '#1' in page.locator('tbody').inner_text()
            shot(34,'技能订单与制作流水','tasks')
            return
        def tab(k):page.locator('[data-tab='+k+']').click()
        def ask(k):page.locator('[data-action='+k+']:enabled').first.click()
        def confirm():
            with page.expect_response(lambda r:r.request.method=='POST' and r.url.endswith('/controls')) as resp:
                page.locator('[data-confirm=yes]').click()
            assert resp.value.ok
            page.locator('.cb-controls [role=status]').filter(has_text='v').wait_for()
            page.locator('.finance header button:enabled').first.wait_for()
        fields=page.locator('.cb-controls input')
        fields.first.wait_for()
        shot(22,'账号及分组范围')
        fields.first.fill('102');fields.nth(1).fill('1')
        ask('revoke');shot(23,'撤权复核',dialog=True)
        confirm();shot(24,'已撤销指定分组')
        ask('restore');confirm();shot(25,'已恢复指定分组')
        tab('queue');shot(26,'排空前')
        ask('toggle');shot(27,'暂停复核',dialog=True)
        confirm();shot(28,'拒收新请求')
        ask('toggle');confirm();shot(29,'恢复接收')
        tab('feedback')
        shot(30,'脱敏审核反馈','image-safety')
        # A fresh review status for each locale, regardless of prior actions.
        action='recheck' if page.locator('[data-action=recheck]:enabled').count() else 'confirmed'
        ask(action);shot(31,'反馈裁定复核','image-safety',True)
        confirm();shot(32,'反馈处理结果','image-safety')
        tab('history');shot(33,'操作人和版本')
        tab('access')
        ask('revoke')
        version=int(page.locator('.cb-review header code').inner_text().lstrip('v'))
        other=ctx.request.post(base+prefix+'/api/v1/admin/operations/controls',
             headers={**auth,'Origin':base},data=dict(revision=version,action='restore',subject=102,group_id=1,reason='recovery'))
        assert other.ok,other.status
        with page.expect_response(lambda r:r.request.method=='POST' and r.url.endswith('/controls')) as resp:
            page.locator('[data-confirm=yes]').click()
        assert resp.value.status==409
        alert=page.locator('.cb-controls [role=alert]')
        alert.wait_for()
        assert ('另一位' if locale=='zh-CN' else 'Another operator') in alert.inner_text()
        shot(35,'多人修改版本冲突')
        page.locator('.finance header button:enabled').first.click()
        expect(page.locator('.cb-review header code')).to_have_text('v'+str(other.json()['data']['revision']))
        expect(alert).to_have_count(0)
        shot(36,'冲突后刷新核对')
    except Exception:
        print('failed capture',mode,locale,w,errors,flush=True);raise
    finally:ctx.close()
with sync_playwright() as pw:
    browser=pw.chromium.launch(channel='chrome',headless=True)
    try:
        for lang in ('zh-CN','en'):
            for width in (1440,390):run(browser,lang,width)
    finally:browser.close()
print('CONTROL VIEWS',mode,len(records))
