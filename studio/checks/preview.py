"""Reopen the delivered entry and both offline evidence screens."""
from pathlib import Path
import json
import re
import clip_downloads
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[2]
results=root/'test-results'
data=json.loads((results/'review.json').read_text())
base='http://127.0.0.1:4780'
with sync_playwright() as p:
    browser=p.chromium.launch(channel='chrome',headless=True)
    context=browser.new_context(locale='zh-CN',viewport={'width':1440,'height':1000}, service_workers='block')
    context.route('**/*',lambda route:route.continue_() if route.request.url.startswith(('file://',base+'/', 'http://127.0.0.1:4782/')) else route.abort())
    page=context.new_page()
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)[:120]))
    page.set_default_timeout(13000)
    page.goto((results/'index.html').as_uri())
    page.wait_for_function("document.querySelector('#after').naturalWidth>0")
    assert page.locator('#pick option').count()==data['workbench']
    before=page.locator('#after').get_attribute('src')
    page.click('#next')
    page.wait_for_function("document.querySelector('#after').naturalWidth>0")
    assert before!=page.locator('#after').get_attribute('src')
    page.click('#prev')
    page.screenshot(path=str(results/'overview.png'))
    page.goto((results/'screens.html').as_uri())
    assert page.locator('section').count()==data['records']
    page.fill('#q','V02-09')
    assert page.locator('section:visible').count()==4
    page.locator('section:visible button').first.click()
    page.wait_for_function("Array.from(document.querySelectorAll('#pop img')).every(i=>i.complete && i.naturalWidth>0)")
    before=page.locator('#pop img').last.get_attribute('src')
    page.locator('#pop #next').click()
    assert page.locator('#pop img').last.get_attribute('src')!=before
    page.keyboard.press('ArrowLeft')
    assert page.locator('#pop img').last.get_attribute('src')==before
    page.locator('#pop #close').click()
    page.select_option('#lang','en')
    page.select_option('#size','n')
    assert page.locator('section:visible').count()==1
    page.select_option('#lang','')
    page.select_option('#size','')
    for query,expected in [('市场与后台',data['market']),('V07-T',data['templateScreens']),('分支复测',sum(data['batches'].values())-data['market']-data['workbench'])]:
        page.fill('#q',query)
        assert int(page.locator('#count').inner_text().split('/')[0].strip())==expected,query
    for label,count in [('T001',12),('I003',16),('V07-S',2312),('V07-Q',2312),('V07-D',136),('V06-M',32),('V06-E',20),('T106',28)]:
        page.fill('#q',label)
        assert page.locator('section:visible').count()==count,label
    page.goto((results/'context/index.html').as_uri()+'#V07-S545-en-390')
    assert page.locator('#pick option').count()==2555 and page.locator('#pick').input_value()=='V07-S545-en-390'
    for mode in ('本轮对照','复测前','工具弹窗','跨入口核对','旧工具弹窗','滚动 1','打开模板后'):
        page.get_by_role('button',name=mode,exact=True).click()
        page.wait_for_function("Array.from(document.querySelectorAll('#shots img')).every(i=>i.complete&&i.naturalWidth)")
    page.screenshot(path=str(results/'context/report.png'))
    for k,n in [('extension',147),('direct',2408),('draft',136),('blocked',32),('raw',1952)]:
        page.select_option('#kind',k)
        assert page.locator('#pick option').count()==n,k
    page.select_option('#kind','')
    page.fill('#q','T548')
    assert page.locator('#pick option').count()==4
    page.set_viewport_size({'width':390,'height':844})
    page.click('#next')
    assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
    page.set_viewport_size({'width':1440,'height':1000})
    page.goto((results/'scroll.html').as_uri()+'#V06-80-zh-390')
    page.locator('details[open] img').first.wait_for()
    page.wait_for_function("Array.from(document.querySelectorAll('details[open] img')).slice(0,3).every(i=>i.complete&&i.naturalWidth)")
    clip_downloads.denied(context.request)
    page.goto(base+'/chat/',wait_until='networkidle')
    page.screenshot(path=str(results/'guest.png'))
    page.get_by_text('登录后继续',exact=True).first.click()
    page.locator('input[type=email]').fill('tester3@example.invalid')
    value=re.search(r"login.password!=='([^']+)'",(root/'studio/local.mjs').read_text()).group(1)
    page.locator('input[type=password]').fill(value)
    page.locator('input[type=password]').press('Enter')
    page.locator('select').first.select_option(index=1)
    page.get_by_text('进入对话',exact=True).click()
    work=page.frame_locator('iframe').first
    work.locator('.promptCard textarea').first.wait_for(state='visible')
    page.wait_for_timeout(1400)
    page.screenshot(path=str(results/'workspace.png'),animations='disabled')
    page.set_viewport_size({'width':390,'height':844})
    page.wait_for_timeout(620)
    page.screenshot(path=str(results/'workspace-mobile.png'),animations='disabled')
    assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
    source_clips=clip_downloads.originals(context.request)
    checked=clip_downloads.download(context.request)
    assert not errors,errors
    assert context.request.delete(base+'/chat/api/session',headers={'origin':base}).ok
    clip_downloads.denied(context.request)
    (results/'studio/clip-downloads.json').write_text(json.dumps(dict(guest=401,afterLogout=401,originals=source_clips,verified=checked),indent=2))
    browser.close()
print('PASS 49 original previews, 544 video + caption files, first and last byte ranges, 416, guest and logout')
print('PASS guest, login, authorized desktop and mobile workbench, report and filters')
