"""Per-state Fari source, site and scroll captures in the local market fixture."""
import json,os,re,runpy,sys
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright
import visual_audit as va
from segments import scan
root=Path(__file__).resolve().parents[2]
out=(root/'ops').resolve()
assert out.name=='ops' and out.parent.name=='context'
market=root/'.local/market'
assets=out/'build'
site=out.parents[2]
base=os.environ['MKT_TEST_SERVER']
assert re.fullmatch('http://127.0.0.1:[0-9]+',base)
prefix='/chat/api/market'
token=os.environ.get('MKT_TEST_SECRET') or os.environ['MKT_TOKEN']
cases=json.load(open(out/'input.json'))
assert len(cases)==123
goals={r['screen']:r['position'] for r in json.load(open(root/'archives/market/segments/report.json'))['items'] if r['group']=='V12' and r['stage']!='同组件'}
assert len(goals)==47
def binding(page,source=False,denied=False):
    log=[]
    def intercept(route):
        req=route.request
        if not req.url.startswith(base+'/'):return route.abort()
        u=urlsplit(req.url)
        sub=u.path.removeprefix(prefix)
        headers={**req.headers,'Authorization':'Bearer '+token,'X-Fixture-User':'102' if denied else '103'}
        if source:
            if sub=='/farivideo-app-icon.png':
                return route.fulfill(path=site/'studio/fari/services/admin/public/farivideo-app-icon.png')
            files={'/admin/operations':assets/'reference/operations.html','/admin/skill-market':market/'reference/admin.html',
             '/roles':assets/'roles.html','/login':assets/'login.html'}
            for view in ('roles','login'):
                files['/assets/'+view+'.js']=assets/(view+'.js')
            for ext in ('.css','.js'):
                files['/assets/operations'+ext]=assets/('reference/operations'+ext)
                files['/assets/admin'+ext]=market/('reference/admin'+ext)
            if sub in files:return route.fulfill(path=files[sub])
        r=route.fetch(url=base+prefix+sub+('?' +u.query if u.query else ''),headers=headers,max_redirects=0)
        if sub.startswith('/api/v1/') or sub=='/admin/operations':
            log.append([req.method,sub+('?' +u.query if sub.endswith('/image-safety') else ''),r.status])
            if sub.endswith('/image-safety') and 'decision=blocked' in u.query:
                print('original safety filter', sorted(set(e['decision'] for e in r.json()['data']['items'])),flush=True)
        return route.fulfill(response=r)
    page.route('**/*',intercept)
    page.on('pageerror',lambda e:log.append(['error',str(e)[:92],500]))
    return log

def original(src,n,lang):
    route='tasks'
    if n==43:route='login'
    elif n==21:route='skill-market'
    elif n in [22,23,24,25,35,36]:route='roles'
    elif n in [30,31,32]:route='image-safety'
    elif n==33:route='audit'
    dest='/admin/operations?view='+route+'&lang='+lang
    if route=='skill-market':dest='/admin/skill-market'
    elif route in ('login','roles'):dest='/'+route
    src.goto(base+dest,wait_until='networkidle')
    if route=='tasks':
        if n in (19,20,34):
            src.locator('select').filter(has=src.locator('option[value="studio_hold"]')).select_option('studio_hold')
            if n==20:src.get_by_role('button',name=re.compile('仅看失败与异常|Errors Only')).click()
        elif n in (26,27,28,29):
            src.get_by_role('button',name=re.compile('模板任务运维|Template Job Ops')).click()
    elif route=='roles':
        src.get_by_text('operator@example.invalid',exact=True).first.wait_for()
    elif route=='image-safety':
        with src.expect_response(lambda response:'decision=blocked' in response.url) as response:
            src.locator('.admin-moderation-result select').select_option('blocked')
        assert {entry['decision'] for entry in response.value.json()['data']['items']}=={'blocked'}
        src.locator('tbody [data-decision=blocked]').first.wait_for()
    elif route=='audit':
        rows=src.locator('tbody tr.cursor-pointer')
        if rows.count():rows.first.click()
    elif route=='skill-market':
        src.get_by_text(re.compile('五栏双分录|Double-Entry')).first.wait_for()
    elif route=='login':
        src.locator('input[type=email]').fill('visitor@example.invalid')
        src.locator('input[type=password]').fill(os.urandom(8).hex())
        src.locator('button[type=submit]').click()
        src.get_by_role('alert').wait_for()
        src.locator('input[type=password]').fill('')
        assert not src.locator('input[type=password]').input_value()
    src.wait_for_load_state('networkidle')
    src.wait_for_timeout(170)
    assert len(src.locator('body').inner_text().strip())>50,(route,src.locator('body').inner_text()[:100])
    return dest

def take(p,pattern,origin,n,folder,segments):
    p.mouse.move(0,0)
    p.evaluate('document.fonts.ready')
    p.wait_for_timeout(130)
    report=p.evaluate(va.js)
    report.update(p.evaluate(scan))
    report.update(browser=p.context.browser.version,respondent=pattern,path=p.evaluate('location.pathname+location.search'))
    report['text']=p.locator('body').inner_text()[:4500]
    assert not any(x in report['text']for x in [token,'DO_NOT_RETURN_FIXTURE','cb_local_safety_timeout'])
    if not origin:
        assert report['documentWidth']==report['width'],report['path']
        assert not report['clipped'] and not report['wrappedCurrency'],report['issues']
    p.screenshot(path=folder/(pattern+'.png'),animations='disabled',caret='hide',full_page=not report['dialog'])
    frames={}
    for k,pos in segments.items():
        axis=pos['axis']
        candidates=[r for r in report['areas']if r['max'+axis.upper()]>4 and not (axis=='x' and r['tag']=='page')]
        preferred=[r for r in candidates if r['tag']==pos['kind']]
        pick=(preferred or candidates or [None])[0]
        if pick:
            mark=p.evaluate('s=>window.__marketSegment(s)',dict(i=pick['i'],axis=axis,fraction=pos['fraction']))
            mark['extent']=pick['max'+axis.upper()]
            assert abs(mark[axis]-pos['fraction']*mark['extent'])<=1
        else:
            assert origin,(n,pos,report['areas'])
            mark=None
        frames[k]=mark
        p.screenshot(path=folder/(k+'-'+pattern+'.png'),animations='disabled',caret='hide')
    p.evaluate('window.__marketSegment({})')
    report['frames']=frames
    return report

def pair(p,group,name,source,dialog=False):
    if source:return True
    n=int(name.split('-')[1]); lang='en' if '-en-' in name else 'zh-CN'
    probe=p.context.new_page()
    probe.set_default_timeout(7500)
    log=binding(probe,True)
    try:
        route=original(probe,n,lang)
        if n in (23,27,31):
            dlg=p.get_by_role('dialog')
            assert dlg.evaluate("e=>e.matches(':modal')&&e.contains(document.activeElement)")
            for _ in range(3):
                p.keyboard.press('Tab')
                assert dlg.evaluate("e=>e.contains(document.activeElement)||document.activeElement===document.body")
            if n==23:
                p.keyboard.press('Escape')
                dlg.wait_for(state='hidden')
                p.locator('[data-action=revoke]:enabled').click()
                assert dlg.evaluate("e=>e.matches(':modal')")
        folder=out/'evidence'/name
        folder.mkdir(parents=True,exist_ok=True)
        segments={k:pos for k,pos in goals.items() if k.startswith(name+'-')}
        a=take(probe,'source',True,n,folder,segments)
        b=take(p,'target',False,n,folder,segments)
        assert not [v for v in log if v[2]>=400],log
        assert a['width']==b['width'] and a['height']==b['height']
        if n==43:assert 'OPERATOR_REQUIRED' in b['text'] and ('admin privileges' if lang=='en' else '管理员权限') in a['text']
        if n in (19,20,34):assert ('gpt-image-2.5' if n==34 else 'sample-model') in a['text'],a['text'][-400:]
        if n==19:assert 'mock-receipt-4' in b['text'] and '$0.1400' in b['text']
        if n==20:assert 'mock-receipt-2' in b['text'] and 'mock-receipt-1' not in b['text']
        if n==21:assert p.locator('.totals strong').count()==4
        if n==34:assert '#1' in b['text'] and 'gpt-image-2.5' in b['text']
        (folder/'evidence.json').write_text(json.dumps(dict(source=a,target=b,sourceRequests=log),ensure_ascii=False,indent=1))
        print(name,route,len(segments),b['warnings'],flush=True)
    finally:probe.close()
    return True

def regression(p,folder):
    api='**/api/v1/admin/operations/reconciliation'
    def precision(route):
        r=route.fetch(headers={**route.request.headers,'Authorization':'Bearer '+token,'X-Fixture-User':'103'})
        body=r.json()
        body['data']['bridge']['receipts'][0].update(hold=0.000001,actual=0.000001)
        route.fulfill(response=r,json=body)
    p.route(api,precision)
    p.locator('.finance header button').click()
    p.get_by_text('$0.000001',exact=True).first.wait_for()
    assert p.get_by_text('$0.000001',exact=True).count()==2
    p.screenshot(path=folder/'microdollar.png',full_page=True)
    p.unroute(api,precision)
    def deny(route):route.fulfill(status=403,json={'success':False})
    p.route(api,deny)
    p.locator('.finance header button').click()
    p.locator('.finance [role=alert]').wait_for()
    assert p.locator('.finance tbody').count()==0
    p.screenshot(path=folder/'refresh-403.png',full_page=True)
    p.unroute(api,deny)

def operations(browser,lang,w):
    for deny in (False,True):
        ctx=browser.new_context(viewport={'width':w,'height':844 if w==390 else 1000},locale=lang,timezone_id='Asia/Shanghai',service_workers='block',device_scale_factor=1,reduced_motion='reduce')
        p=ctx.new_page()
        p.set_default_timeout(7500)
        log=binding(p,False,deny)
        try:
            for n,view in ([(43,'tasks')] if deny else [(19,'receipts'),(20,'exceptions'),(21,'reconcile')]):
                res=p.goto(base+prefix+'/admin/operations?view='+view+'&lang='+lang,wait_until='networkidle')
                assert res.status==(403 if deny else 200)
                if deny:
                    assert p.locator('main a').get_attribute('href')=='/chat/'
                else:assert not [e for e in log if e[-1]>=400],log
                name='V12-'+str(n)+'-'+lang+'-'+('mobile' if w==390 else 'desktop' if w==1440 else str(w)) if deny else 'V12-'+str(n)+'-'+lang+'-'+str(w)
                pair(p,'operations',name,False)
                if n==19:regression(p,out/'evidence'/name)
        finally:ctx.close()
if len(sys.argv)>1:
    va.measure=pair
    runpy.run_path(str(Path(__file__).with_name('capture-base.py')))
else:
    with sync_playwright() as pw:
        b=pw.chromium.launch(channel='chrome',headless=True)
        try:
            for locale in ('zh-CN','en'):
                for width in (1440,390):operations(b,locale,width)
        finally:b.close()
