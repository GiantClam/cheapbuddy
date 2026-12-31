"""Check the running market pages through the local public entrance and the real API proxy."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import json
import re
import sys

origin='http://127.0.0.1:4780'
base=origin+'/chat/api/market/'
out=Path('test-results/studio/live')
out.mkdir(parents=True,exist_ok=True)
rows=[]
with sync_playwright() as pw:
    br=pw.chromium.launch(channel='chrome',headless=True)
    for owner in [1,42,43]:
        ctx=br.new_context(locale='zh-CN',viewport={'width':1366,'height':900})
        ctx.route('**/*',lambda r:r.continue_() if r.request.url.startswith(origin+'/') else r.abort())
        login=ctx.request.post(origin+'/api/v1/auth/login',data={'email':f'tester{owner}@example.invalid','password':'local-demo'})
        hdr={'origin':origin,'authorization':'Bearer '+login.json()['data']['access_token']}
        assert ctx.request.post(origin+'/chat/api/session',headers=hdr,data={}).ok
        for path in ['creator/earnings','admin/skill-market','admin/operations']:
            expected=200 if path.startswith("creator") or owner==42 or owner==43 and path.endswith("skill-market") else 403
            page=ctx.new_page()
            errors=[]
            page.on('pageerror',lambda e:errors.append('page'))
            page.on('response',lambda r:errors.append(str(r.status)) if r.status>=400 else None)
            try:
                resp=page.goto(base+path,wait_until='domcontentloaded')
                page.wait_for_timeout(1300 if resp.status==200 else 100)
                title=page.locator('body').inner_text()
                state={'role':owner,'path':path,'http':resp.status,'expected':expected,'textLength':len(title),
                    'problems':errors if expected==200 else [],'image':str(owner)+'-'+path.replace('/','-')+'.png'}
                state['ok']=resp.status==expected and not state['problems'] and (expected==403 or len(title)>40)
                rows.append(state)
                print(owner,path,resp.status,len(title),state['ok'],state['problems'],flush=True)
                page.screenshot(path=str(out/state['image']))
            finally:
                page.close()
        ctx.request.delete(origin+'/chat/api/session',headers=hdr)
        assert ctx.request.get(base+'creator/earnings').status==401
        ctx.close()
    br.close()
(out/'market.json').write_text(json.dumps(rows,indent=2))
sys.exit(0 if all(item['ok'] for item in rows) else 1)
