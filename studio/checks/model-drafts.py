"""Exercise the real gallery to draft handoff on a disposable --drafts host."""
import json, sys, os, asyncio, runpy, pwd, hashlib, re
from pathlib import Path
sys.path.insert(0,str(Path(pwd.getpwuid(os.getuid()).pw_dir)/'Library/Python'/f'{sys.version_info.major}.{sys.version_info.minor}'/'lib/python/site-packages'))
from playwright.async_api import async_playwright
env=runpy.run_path(str(Path(__file__).resolve().with_name('template-dialogs.py')),init_globals={'options':{'helpers':True,'base':4870},'grants':json.load(sys.stdin)})
out=env['root'].parent/'drafts'
out.mkdir(exist_ok=True)
wrap=Path('check-wrap').exists()
if wrap:
    out=out.parent/'draft-wrap'
    out.mkdir(exist_ok=True)
events=Path('events')
assert Path.cwd().parent==env['root'].parent/'draft-host'
models=[r for r in env['catalog'] if r['engine']=='model']
assert len(models)==34
async def run(browser,layout):
    lang,width=layout.split('-')
    path=out/(layout+'.json')
    rows=json.loads(path.read_text()) if path.exists() else {}
    for row in models:
        code=row['code']
        if rows.get(code,{}).get('ok'):continue
        p=await env['start'](browser,lang,int(width),1)
        try:
            state=await env['open_card'](p,lang,row)
            assert state['key']==row['id']
            assert state['action']==('打开草稿' if lang=='zh' else 'Open draft')
            req=[]
            p.on('request',lambda r:req.append(r.post_data_json.get('studio',{}).get('draft')) if r.method=='POST' and r.url.endswith('/api/workspaces/create') else None)
            await p.locator('.studioTemplatePreview[open] .remixTemplate').click()
            editor=p.locator('.messageInput:visible [contenteditable=true]').first
            await editor.wait_for(timeout=15000)
            await p.wait_for_function("""()=>Array.from(document.querySelectorAll('.messageInput [contenteditable=true]')).some(e=>e.offsetWidth&&e.innerText.trim().length>0)""",timeout=4000)
            chip=p.locator('.messageInput:visible .studioToolChips li span').first
            label=(await chip.inner_text(timeout=3200)).strip()
            prompt=(await editor.inner_text()).strip()
            await p.wait_for_timeout(230)
            assert req==[True] and re.search(r'#/p/[^/]+/chat',p.url),req
            assert label==state['title'],(label,state['title'])
            assert prompt in state['originalText'],(prompt[:65],state['originalText'][-90:])
            assert not events.read_text()
            assert await p.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
            await p.screenshot(path=out/(code+'-'+layout+'.jpg'),quality=84,animations='disabled')
            if lang=='en':
                broken=await editor.evaluate(r"""el=>{
                  const tr=document.createTreeWalker(el,NodeFilter.SHOW_TEXT)
                  let n,broken=[]
                  while(n=tr.nextNode())for(const m of n.textContent.matchAll(/[A-Za-z]{2,22}/g)){
                    const rr=new Range()
                    rr.setStart(n,m.index);rr.setEnd(n,m.index+m[0].length)
                    const parts=[...rr.getClientRects()].filter(x=>x.width>0)
                    if(parts.length>1&&parts.at(-1).y-parts[0].y>3)broken.push(m[0])
                  }
                  return broken
                }""")
                assert not broken,broken
            rows[code]=dict(ok=True,key=row['id'],label=label,draft=req,promptHash=hashlib.sha256(prompt.encode()).hexdigest(),requests=0)
            path.write_text(json.dumps(rows,ensure_ascii=False))
            if len(rows)%5==1:print('draft',layout,len(rows),flush=True)
        except Exception:
            await p.screenshot(path=out/(layout+'-issue.png'))
            print('issue',code,layout,await p.evaluate("location.hash.split('/').slice(-1)[0]"),flush=True)
            raise
        finally:await p.context.close()
    assert len(rows)==34
async def main():
    async with async_playwright() as pw:
        b=await pw.chromium.launch(channel='chrome',headless=True)
        try:await asyncio.gather(*(run(b,layout)for layout in env['variants']if not wrap or layout.startswith('en-')))
        finally:await b.close()
    assert not events.read_text()
    print('68 English drafts with intact words, no relay or reserve calls' if wrap else '136 drafts, no relay or reserve calls',flush=True)
asyncio.run(main())
