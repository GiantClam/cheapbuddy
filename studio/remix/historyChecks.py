"""Verify restored task states using the retained fixture owner, never a real order."""
from screens import *
from matrix import profiles
from concurrent.futures import ThreadPoolExecutor

def check(i):
    profile=profiles[i//2]
    ref=i%2==0
    tag=profile+('-fari' if ref else '-cb')
    output=OUT/'flows'/tag
    lang=profile.rsplit('-',1)[0]
    with sync_playwright() as p:
        browser=launch(p)
        pg=page_for(browser,profile.endswith('mobile'),1)
        pg.set_default_timeout(14000)
        changes=[]
        pg.on('request',lambda req:changes.append(req.method) if req.method not in ['GET','HEAD'] else None)
        rows=pg.context.request.get(ROOT+'api/tasks').json()['data']
        assert [row['status'] for row in rows]==['failed','cancelled','processing','completed']
        for item,label in zip(rows,['23-failed','24-cancelled','25-processing','26-again']):
            visit(pg,'create/'+str(item['template_id'])+'?history_task='+str(item['id']),lang,ref)
            state=item['status']
            if state=='completed':
                pg.locator('[data-fari-regenerate]').click()
                pg.locator('[data-fari-upload-slot]').first.wait_for()
                if not ref:
                    pg.locator('#cb-reason').wait_for()
                    assert 'history_task' not in pg.url and pg.locator('.quick-remix-generate').first.is_disabled()
            elif state=='processing':
                pg.locator('.reference-start-note[data-generating=true]').wait_for(state='attached')
            else:
                retry=pg.locator('.create-error-retry')
                retry.wait_for()
                if not ref:
                    assert retry.is_disabled()
                    if state=='cancelled':
                        assert ('已取消' if lang=='zh-CN' else 'cancelled') in pg.locator('.create-error-copy').inner_text()
            pg.evaluate('document.fonts.ready')
            pg.wait_for_timeout(350)
            assert pg.evaluate('document.documentElement.scrollWidth<=innerWidth+2')
            pg.screenshot(path=str(output/(label+'.jpg')),quality=86,animations='disabled',full_page=True,timeout=13500)
            if state=='failed' and not ref:
                pg.locator('.create-error-alternate').click()
                pg.locator('#cb-reason').wait_for()
                assert 'history_task' not in pg.url
            print(tag+' '+label,flush=True)
        assert not changes,changes
        browser.close()
    print(tag+' VERIFIED',flush=True)

if __name__=='__main__':
    with ThreadPoolExecutor(max_workers=3) as pool:
        list(pool.map(check,list(map(int,sys.argv[1:])) or range(8)))
