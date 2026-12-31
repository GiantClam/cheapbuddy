"""Test the separate player controls in fullscreen and on mock clips with no subtitle track."""
from pathlib import Path
import hashlib,json
from playwright.sync_api import sync_playwright
films=Path(__file__).resolve().parents[2]/'test-results/studio/films'
out=films/'quality'
for line in (out/'player-before/stable-hashes.txt').read_text().splitlines():
    expected,name=line.split()
    assert hashlib.sha256((films/name).read_bytes()).hexdigest()==expected
samples=[r for r in json.loads((films/'manifest.json').read_text()) if r['film']]
assert len(samples)==544
for row in samples:
    assert hashlib.sha256((films/row['code']/'film.mp4').read_bytes()).hexdigest()==row['sha256']
checks=[]
with sync_playwright() as pw:
    browser=pw.chromium.launch(channel='chrome',headless=True,args=['--mute-audio'])
    for width,height in [(1366,900),(390,844),(320,700)]:
        for code in ['T552','T551','T100']:
            print(width,code,flush=True)
            page=browser.new_page(offline=True,viewport={'width':width,'height':height})
            page.on('console',lambda m:print(m.text[:80],flush=True) if m.type=='warning' else None)
            page.set_default_timeout(6000)
            page.goto((films/'index.html').as_uri()+'#'+code)
            page.fill('#search',code)
            player=page.locator('.player')
            assert player.count()==1 and player.get_attribute('role')=='group'
            assert player.locator('.cc').count()==(0 if code=='T100' else 1)
            assert player.locator('input[aria-label]').count()==2
            assert not player.locator('video').evaluate('v=>v.controls')
            def clean():
                return player.evaluate("""p=>{
                    const bounds=name=>p.querySelector(name).getBoundingClientRect()
                    const video=bounds('video'),controls=bounds('.actions')
                    return video.bottom<=controls.top+.1&&controls.right<=innerWidth+.1&&
                        p.scrollWidth<=p.clientWidth&&p.scrollHeight<=p.clientHeight&&
                        video.height>0&&controls.height>0&&[...p.querySelectorAll('.actions *')].every(el=>{
                            const r=el.getBoundingClientRect();return r.width===0||r.right<=controls.right+.1})
                }""")
            assert clean(),(width,code,'inline')
            player.locator('.full').press('Enter')
            page.wait_for_function("()=>document.fullscreenElement||document.querySelector('.fill-window')")
            assert clean(),(width,code,'fullscreen')
            native=page.evaluate("()=>!!document.fullscreenElement")
            assert player.evaluate("p=>p.clientWidth>=innerWidth-1&&p.clientHeight>=innerHeight-1")
            if not native:
                assert page.locator('#search').evaluate("s=>s.closest('aside').inert")
            if not native and code=='T552':
                page.keyboard.press('Escape')
            else:
                player.locator('.full').press('Space')
            page.wait_for_function("()=>!document.fullscreenElement&&!document.querySelector('.fill-window')")
            assert not page.locator('#search').evaluate("s=>s.closest('aside').inert")
            player.locator('.play').click()
            page.wait_for_function("()=>document.querySelector('.player video').currentTime>0")
            player.locator('.seek').press('End')
            page.wait_for_function("()=>document.querySelector('.player video').ended")
            assert player.locator('.play').text_content()=='重播'
            player.locator('.play').press('Enter')
            page.wait_for_function("()=>document.querySelector('.player video').currentTime<2")
            player.locator('.play').click()
            assert player.locator('video').evaluate('v=>v.paused')
            checks.append(dict(code=code,width=width,inline=True,fullscreen="native" if native else "maximized-window",replay=True))
            page.close()
    browser.close()
(out/'player.json').write_text(json.dumps(dict(retainedFilms=len(samples),checks=checks),indent=1)+'\n')
print('PASS',len(checks),'fullscreen, keyboard, replay and clipping checks')
