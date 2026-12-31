"""Compare the original gallery handoff to the verified no-send draft, using isolated fixture responses."""
import json, sys, os, asyncio, runpy, pwd, hashlib, re
from pathlib import Path
sys.path.insert(0,str(Path(pwd.getpwuid(os.getuid()).pw_dir)/'Library/Python'/f'{sys.version_info.major}.{sys.version_info.minor}'/'lib/python/site-packages'))
from playwright.async_api import async_playwright
from PIL import Image,ImageChops
env=runpy.run_path(str(Path(__file__).resolve().with_name('template-dialogs.py')),init_globals={'options':{'helpers':True,'base':4870},'grants':json.load(sys.stdin)})
out=env['root'].parent/'drafts'
assert Path.cwd().parent==env['root'].parent/'draft-host'
models=[r for r in env['catalog'] if r['engine']=='model']
async def run(browser,layout):
    lang,width=layout.split('-')
    path=out/('original-'+layout+'.json')
    targets=json.loads((out/(layout+'.json')).read_text())
    rows=json.loads(path.read_text()) if path.exists() else {}
    for row in models:
        code=row['code']
        if rows.get(code,{}).get('ok'):continue
        p=await env['start'](browser,lang,int(width),0)
        try:
            state=await env['open_card'](p,lang,row)
            target=targets[code]
            assert state['title']==target['label'] and target['requests']==0 and target['draft']==[True]
            req=[]
            p.on('request',lambda r:req.append(r.post_data_json.get('studio',{}).get('draft')) if r.method=='POST' and r.url.endswith('/api/workspaces/create') else None)
            await p.locator('.studioTemplatePreview[open] .remixTemplate').click()
            await p.locator('.messageInput:visible [contenteditable=true]').first.wait_for(timeout=12000)
            await p.locator('.studioRemixPill:visible').first.wait_for(timeout=5800)
            assert req==[False] and re.search(r'#/p/[^/]+/chat',p.url),req
            await p.wait_for_timeout(390)
            assert await p.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
            assert 'production' not in Path('events').read_text()
            assert await p.locator('.studioRemixPill:visible').first.inner_text()
            key=code+'-'+layout
            await p.screenshot(path=out/(key+'-fari.jpg'),quality=84,animations='disabled')
            with Image.open(out/(key+'-fari.jpg')) as a, Image.open(out/(key+'.jpg')) as b:
                assert a.size==b.size
                ImageChops.difference(a,b).convert('L').save(out/(key+'-diff.jpg'),quality=84)
            rows[code]=dict(ok=True,key=row['id'],label=state['title'],draft=req,images=['context/drafts/'+key+suffix+'.jpg' for suffix in ['-fari','','-diff']])
            path.write_text(json.dumps(rows,ensure_ascii=False))
            if len(rows)%5==1:print('original',layout,len(rows),flush=True)
        except Exception:
            await p.screenshot(path=out/(layout+'-original-issue.png'))
            print('issue',code,layout,req,flush=True)
            raise
        finally:await p.context.close()
    assert len(rows)==34
async def main():
    async with async_playwright() as pw:
        b=await pw.chromium.launch(channel='chrome',headless=True)
        try:await asyncio.gather(*(run(b,layout)for layout in env['variants']))
        finally:await b.close()
    events=Path('events').read_text().splitlines()
    assert 'production' not in events
    print('Raw gallery simulated chat holds',events.count('text'),'and relay responses',events.count('relay'),flush=True)
    print('136 paired handoffs. No production reservations.',flush=True)
asyncio.run(main())
