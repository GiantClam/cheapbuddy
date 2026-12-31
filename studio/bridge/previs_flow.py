"""Previsualization in isolated Studio with the local authorized node runtime."""
from urllib.parse import urlsplit
import sys,json
from recovery_flow import host,login
from production_flow import page_for,screen
from playwright.sync_api import sync_playwright

def target(tmp):
    if '--stage' in sys.argv:
        server=tmp/'studio/server.mjs'
        server.write_text(server.read_text().replace('build/cheapbuddy/', 'build/cheapbuddy-previs/'))

def run(page,tmp):
    errors=[]
    page.on('pageerror',lambda err:print('pageerror',str(err)[:125],flush=True))
    page.on('console',lambda msg:print('console',msg.text[:120],flush=True) if msg.type=='error' and not msg.text.startswith('Loading the image') else None)
    changes=[]
    def record(response):
        p=urlsplit(response.url).path
        if p=='/api/workspaces/files/mkdir' and response.status==409:
            path=response.request.post_data_json.get('path')
            tree=tmp/'.local/fixture-data'
            if path and '..' not in path and not path.startswith('/') and any(folder.is_dir() for folder in tree.rglob(path)):
                print('mkdir 409 existing directory confirmed',path,flush=True)
                return
        if response.status>=400 and '/api/' in p:
            errors.append((p[:86],response.status))
        if p.startswith('/api/'):
            changes.append((p[:48],response.status))
    page.on('response',record)
    frame=login(page)
    frame.locator('.globalRailNav button.sidebarItem').nth(6).click()
    new=frame.locator('.sceneCreate:visible')
    new.wait_for()
    screen(page,'previs-create')
    new.click()
    close=frame.locator('button.closeStudio:visible')
    close.first.wait_for(timeout=30000)
    screen(page,'previs-open')
    frame.locator('button[title^="一键搭好教室"]:visible').first.click(timeout=20000)
    page.wait_for_timeout(3500)
    screen(page,'previs-classroom')
    close.first.click(timeout=30000)
    close.first.wait_for(state='hidden',timeout=30000)
    cards=frame.locator('.sceneGrid .projectEntry:visible')
    cards.first.wait_for(timeout=25000)
    screen(page,'previs-saved')
    paths=list((tmp/'.local/fixture-data').rglob('白模预演.json'))
    assert len(paths)==1
    config=json.loads(paths[0].read_text())
    node=config['nodes'][0]
    assert node['type']=='remote-trumanMap'
    print('saved node fields',list(node['data'].keys()),'project entries',cards.count(),flush=True)
    assets=[p for p in (paths[0].parent/'assets').rglob('*') if p.is_file()]
    print('scene files',[(p.suffix,p.stat().st_size) for p in assets[:14]],flush=True)
    assert assets
    reads=changes.count(('/api/workspaces/files/read',200))
    cards.first.click()
    close.first.wait_for(timeout=30000)
    page.wait_for_timeout(4300)
    screen(page,'previs-reopened')
    assert changes.count(('/api/workspaces/files/read',200))>reads
    assert len(list((tmp/'.local/fixture-data').rglob('白模预演.json')))==1
    assert json.loads(paths[0].read_text())['nodes'][0]['id']==node['id']
    print('failures by endpoint', errors,flush=True)
    assert not errors and not any(p=='/api/faristudio/run' for p,_ in changes)
    print('PASS TrumanMap creates classroom, native save and close, reopen same node and original project files, no paid run',flush=True)

if __name__=='__main__':
    with host(target) as tmp,sync_playwright() as p:
        browser=p.chromium.launch(headless=True,args=['--enable-unsafe-swiftshader'])
        page=page_for(browser)
        try:
            run(page,tmp)
        except Exception:
            screen(page,'previs-error')
            print(page.frames[1].locator('body').inner_text()[-160:],flush=True)
            raise
        finally:
            browser.close()
