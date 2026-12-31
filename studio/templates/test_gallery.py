"""Offline browser smoke for both viewports. Verify every local evidence link on disk."""
from playwright.sync_api import sync_playwright
from pathlib import Path
import json
out=Path(__file__).resolve().parents[2]/'test-results/studio/films'
records=json.loads((out/'manifest.json').read_text())
assert len(records)==578
assert sum(r['film'] for r in records)==544
assert all(r['prepared'] and (r['film'] and r['receipt'] if r['engine']=='code' else not r['film'] and not r['receipt']) for r in records)
for row in records:
    for lang in ['zh','en']:
        for width in [1366,390]:
            for side in ['fari','cheapbuddy','diff']:
                assert (out.parent/'picker'/f"{row['code']}-{lang}-{width}-{side}.jpg").stat().st_size>0
results=[]
with sync_playwright() as pw:
    browser=pw.chromium.launch(channel='chrome',headless=True,args=['--mute-audio'])
    for width,height in [(1366,900),(390,844)]:
        page=browser.new_page(viewport=dict(width=width,height=height),offline=True)
        errors=[]
        page.on('pageerror',lambda e:errors.append(str(e)))
        page.set_default_timeout(8000)
        page.goto((out/'index.html').as_uri()+'#T553')
        assert page.locator('#tag').text_content().startswith('T553')
        assert page.locator('#list button').count()==578
        for code in ['T553','T341','T144','T001','T548','T516','T530','T575']:
            page.fill('#search',code)
            assert page.locator('#list button').count()==1
            assert page.locator('#tag').text_content().startswith(code)
            assert page.locator('table a').count()==12
            assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),(width,code)
            if code in ('T548','T575'):
                assert page.locator('video').count()==0
                assert '无真实派单' in page.locator('.stop').text_content()
            else:
                page.wait_for_function("document.querySelector('video')?.duration>=6")
                page.locator('video').evaluate("v=>{v.muted=true;return v.play()}")
                page.wait_for_function("document.querySelector('video').currentTime>.12")
                page.locator('video').evaluate("v=>v.pause()")
                if code=='T144':
                    page.fill('#search','')
                    page.screenshot(path=out/f'gallery-{width}.jpg',quality=87)
            results.append(dict(width=width,code=code,video=code not in ('T548','T575'),links=12))
        page.fill('#search','')
        for state,count in [('model',34),('mock',25),('blocked',8),('reference',59),('video',544)]:
            page.select_option('#filter',state)
            assert page.locator('#list button').count()==count
        page.select_option('#family','science3d')
        assert page.locator('#list button').count()==22
        page.click('#next');page.click('#prev')
        assert not errors,errors
        page.close()
    browser.close()
(out/'browser.json').write_text(json.dumps(dict(screenshotsChecked=578*12,cases=results),indent=2)+'\n')
print('PASS',len(results),'Chrome cases, 6936 source, target and diff links')
