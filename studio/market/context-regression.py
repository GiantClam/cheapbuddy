"""Repeat the same inputs against preserved and corrected local operations bundles."""
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright
import json
base=Path(__file__).resolve().parents[2]/'test-results/context/ops'
out=base/'fixes'
out.mkdir(exist_ok=True)
def compare(browser,phase,width,locale):
    bundle=base/('before' if phase=='before' else 'build/public')
    folder=out/(phase+'-'+locale+'-'+str(width))
    folder.mkdir(exist_ok=True)
    context=browser.new_context(locale=locale,device_scale_factor=1,viewport={'width':width,'height':844 if width==390 else 1000},service_workers='block')
    p=context.new_page()
    p.set_default_timeout(5000)
    forbidden=False
    def handle(route):
        u=urlsplit(route.request.url)
        assert u.netloc=='127.0.0.1' and route.request.method=='GET'
        if u.path.endswith('/operations'):return route.fulfill(path=bundle/'operations.html')
        if u.path.endswith(('/operations.css','/operations.js')):return route.fulfill(path=bundle/u.path.split('/')[-1])
        if u.path.endswith('/session'):return route.fulfill(json={'user':{'id':103,'role':'admin'},'operator':True})
        if u.path.endswith('/controls'):return route.fulfill(json={'success':True,'data':{'revision':1,'changes':[]}})
        if u.path.endswith('/reconciliation'):
            if forbidden:return route.fulfill(status=403,json={'success':False})
            row=dict(owner=102,group=1,request='micro-test',model='sample-model',status='completed',billing='settled',check='recorded',hold=0.000001,actual=0.000001)
            return route.fulfill(json={'success':True,'data':{'bridge':{'state':'available','receipts':[row]}}})
        return route.abort()
    p.route('**/*',handle)
    url='http://127.0.0.1/chat/api/market/admin/operations?lang='+locale+'&view='
    p.goto(url+'receipts')
    cell=p.locator('.tablewrap tbody td').nth(2)
    cell.wait_for()
    amount=cell.inner_text()
    cell.evaluate('e=>e.scrollIntoView({block:"nearest",inline:"center"})')
    p.screenshot(path=folder/'amount.png',animations='disabled')
    forbidden=True
    with p.expect_response(lambda r:r.status==403):
        p.locator('.finance header button').click()
    p.wait_for_timeout(200)
    stale=p.locator('.finance tbody').count()>0
    hidden=p.locator('.finance [role=alert]').count()==0
    p.screenshot(path=folder/'refresh.png',animations='disabled')
    p.goto(url+'controls')
    fields=p.locator('.cb-controls input')
    fields.nth(0).fill('102');fields.nth(1).fill('1')
    p.locator('[data-action=revoke]').click()
    dialog=p.get_by_role('dialog')
    dialog.wait_for()
    modal=dialog.evaluate("e=>e.matches(':modal')&&e.contains(document.activeElement)")
    p.screenshot(path=folder/'dialog.png',animations='disabled')
    p.keyboard.press('Escape')
    p.wait_for_timeout(180)
    closed=not dialog.count()
    p.screenshot(path=folder/'escape.png',animations='disabled')
    context.close()
    record=dict(amount=amount,staleTableAfter403=stale,missingAlert=hidden,nativeModalFocused=modal,escapeClosed=closed)
    (folder/'checks.json').write_text(json.dumps(record,indent=1))
    print(folder.name,record,flush=True)
    if phase=='after':assert amount=='$0.000001' and not stale and not hidden and modal and closed
with sync_playwright() as pw:
    browser=pw.chromium.launch(channel='chrome',headless=True)
    try:
        for phase in ('before','after'):
            for locale in ('zh-CN','en'):
                for width in (1440,390):compare(browser,phase,width,locale)
    finally:browser.close()
