"""Run only against the disposable, role-gated local operator proxy."""
import os,json,re
from pathlib import Path
from visual_audit import audit,measure
from urllib.parse import urlsplit
from PIL import Image
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[2]
work=root/'.local/market'
out=root/'test-results/market'/('operations-pretheme' if os.getenv('MARKET_PRETHEME')=='1' else 'operations')
recheck=os.getenv('MARKET_RETEST')=='1'
if recheck:out=root/'test-results/market'/'recheck'/'operations'
out.mkdir(parents=True,exist_ok=True)
base=os.environ['MKT_TEST_SERVER']
assert urlsplit(base).hostname=='127.0.0.1'
secret=os.environ['MKT_TEST_SECRET']
items=[]
errors=[]
def run(browser,side,lang,w,h):
    reference=side=='reference'
    context=browser.new_context(viewport={'width':w,'height':h},locale=lang,timezone_id='Asia/Shanghai',device_scale_factor=1,service_workers='block',reduced_motion='reduce')
    page=context.new_page()
    page.set_default_timeout(6000)
    def intercept(r):
        req=r.request
        if not req.url.startswith(base+'/'):return r.abort()
        clean=urlsplit(req.url).path.removeprefix('/chat/api/market')
        if reference and clean in ('/admin/operations','/assets/operations.css','/assets/operations.js'):
            return r.fulfill(path=work/'reference'/('operations.html' if clean.endswith('operations') else Path(clean).name))
        response=r.fetch(url=base+'/chat/api/market'+clean+'?'+urlsplit(req.url).query,headers={**req.headers,'Authorization':'Bearer '+secret,'X-Fixture-User':'103'},max_redirects=0)
        if response.status>=400:errors.append((side,clean,response.status))
        return r.fulfill(response=response)
    page.route('**/*',intercept)
    page.on('pageerror',lambda e:errors.append((side,str(e)[:180])))
    def visit(view,tab=''):
        addr=base+('' if reference else '/chat/api/market')+'/admin/operations?view='+view+'&lang='+lang
        if tab:addr+='&tab='+tab
        page.goto(addr,wait_until='networkidle')
        page.locator('#app').wait_for()
        page.evaluate("document.fonts.ready")
        assert not errors,errors
    def snap(i,title,dialog=False,new=False):
        label=f'V12-{i:02}-{lang}-{w}'
        folder=out/label
        folder.mkdir(exist_ok=True)
        page.mouse.move(0,0)
        page.wait_for_timeout(90)
        assert len(page.locator('#app').inner_text())>50,(title,page.locator('body').inner_text()[:110])
        if measure(page,'operations',label,reference,dialog):return
        page.screenshot(path=folder/(side+'.png'),full_page=not dialog,animations='disabled',caret='hide')
        if not reference:
            a,b=[Image.open(folder/(part+'.png')).convert('RGB') for part in ('reference','target')]
            pair=Image.new('RGB',(a.width+b.width+2,max(a.height,b.height)),'grey')
            pair.paste(a);pair.paste(b,(a.width+2,0));pair.save(folder/'pair.png')
            items.append(dict(id=label,case='A13–A15',role='operator',locale=lang,viewport=[w,h],step=title,source=label+'/reference.png',target=label+'/target.png',pair=label+'/pair.png',new=new))
            (out/'index.json').write_text(json.dumps(dict(items=items,errors=errors,notes=notes),ensure_ascii=False,indent=2))
            print('paired',label,flush=True)
    try:
        if os.getenv('MARKET_LABEL_CHECK')=='1':
            for i,tab in [(1,'registry'),(3,'pricing'),(4,'tiers'),(5,'routing'),(6,'revisions')]:
                visit('model-center',tab)
                snap(i,'模型中心')
            visit('model-center')
            page.get_by_role('button',name='Register model',exact=True).click()
            page.get_by_role('dialog').first.wait_for()
            snap(2,'注册模型抽屉',True)
            visit('providers')
            snap(7,'供应商健康')
            visit('studio-analytics')
            snap(11,'Studio 用量总览')
            for i,label in enumerate(['Chat mode','Quick mode','Canvas mode','Previsualization'],12):
                page.get_by_role('button',name=re.compile(label)).first.click()
                snap(i,label)
            visit('audit')
            snap(17,'统一审计')
            page.locator('tbody tr.cursor-pointer').first.click()
            snap(18,'审计详情')
            return
        if audit and os.getenv('MARKET_A16_DETAIL'):
            visit('tasks')
            page.get_by_role('button',name=re.compile('模板任务运维|Template Job Ops')).click()
            page.wait_for_load_state('networkidle');snap(10,'模板任务')
            visit('image-safety')
            assert '本机测试服务已就绪' in page.locator('body').inner_text() or 'Local fixture ready' in page.locator('body').inner_text()
            snap(16,'审核日志与本地策略')
            return
        if recheck:
            visit('image-safety');snap(16,'审核日志与本地策略')
            visit('tasks' if reference else 'exceptions')
            if not reference:
                assert 'mock-receipt' in page.locator('body').inner_text()
                assert page.locator('.cb-review button').count()==2
            snap(20,'异常与恢复',new=True)
            assert not errors,errors
            return
        visit('model-center')
        snap(1,'模型中心 · 注册表')
        page.get_by_role('button',name=re.compile('注册新模型|Register model')).click()
        page.get_by_role('dialog').first.wait_for();snap(2,'注册模型抽屉',True)
        for i,tab,title in [(3,'pricing','计价矩阵'),(4,'tiers','档位开放'),(5,'routing','路由'),(6,'revisions','价格版本与回退入口')]:
            visit('model-center',tab);snap(i,title)
        visit('providers');snap(7,'供应商健康')
        visit('tasks');snap(8,'全链路任务日志')
        page.locator('tbody tr.cursor-pointer').first.click()
        page.get_by_role('dialog').first.wait_for()
        snap(9,'任务详情',True)
        visit('tasks')
        page.get_by_role('button',name=re.compile('模板任务运维|Template Job Ops')).click()
        page.wait_for_load_state('networkidle');snap(10,'模板任务')
        visit('studio-analytics');snap(11,'Studio 用量总览')
        for i,label in enumerate(['对话模式','快速模式','画布模式','白模预演'],12):
            english={12:'Chat mode',13:'Quick mode',14:'Canvas mode',15:'Previsualization'}[i]
            page.get_by_role('button',name=re.compile(label+'|'+english)).first.click()
            snap(i,label+'用量')
        visit('image-safety');snap(16,'审核日志与本地策略')
        visit('audit');snap(17,'统一审计')
        page.locator('tbody tr.cursor-pointer').first.click();snap(18,'审计详情')
        for i,path,title in [(19,'receipts','制作回执'),(20,'exceptions','异常与恢复'),(21,'reconcile','技能市场核对')]:
            visit(('audit' if i==21 else 'tasks') if reference else path)
            if not reference and i!=21:assert 'mock-receipt' in page.locator('body').inner_text()
            snap(i,title,new=True)
        assert not errors,errors
    except Exception:
        print('failed',lang,w,side,errors,page.url,page.locator('body').inner_text()[:230],flush=True)
        raise
    finally:context.close()
with sync_playwright() as pw:
    b=pw.chromium.launch(executable_path='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless=True,args=['--disable-background-networking'])
    notes=dict(browser=b.version,source='b6094a6c5fb87e6472a0ae2e2e6e549ed54c2692',context='原控制台组件与隔离 Go 管理接口。19 至 21 为本站新增，左侧为源任务或审计入口上下文。')
    try:
        for lang in (['en'] if os.getenv('MARKET_LABEL_CHECK')=='1' else ['zh-CN','en']):
            for w,h in [(1440,1000),(390,844)]:
                for side in (['target'] if audit and (os.getenv('MARKET_A16_RETAKE')=='1' or os.getenv('MARKET_LABEL_CHECK')=='1') else ['reference','target']):run(b,side,lang,w,h)
    finally:b.close()
