"""Non-billable source/target selector exercises. No sending or rendering."""
from playwright.async_api import async_playwright
from pathlib import Path
import asyncio,csv,io,json,os
from PIL import Image,ImageChops

root=Path(__file__).resolve().parents[2]/'test-results/studio'
out=root/'picker'
out.mkdir(exist_ok=True)
with (root/'templates.csv').open(encoding='utf-8-sig') as fp: items=list(csv.reader(fp))[1:]
assert len(items)==578
sides=('fari','cheapbuddy')
async def start(browser,auth,side,width,lang,port=4780):
    ctx=await browser.new_context(locale='zh-CN' if lang=='zh' else 'en-US',viewport={'width':width,'height':900 if width>400 else 844},service_workers='block',reduced_motion='reduce')
    ctx.set_default_timeout(14000)
    await ctx.route('**/*',lambda r:r.continue_() if r.request.url.startswith('http://127.0.0.1:') else r.abort())
    for entry in (auth['app'] if side else [auth['raw']]):
        n,v=entry.split('=',1)
        await ctx.add_cookies([dict(name=n,value=v,domain='127.0.0.1',path='/chat/' if n=='cb_chat' else '/',httpOnly=True)])
    if side:
        resp=await ctx.request.get('http://127.0.0.1:'+str(port)+'/chat/studio/?lang='+lang,max_redirects=0)
        assert resp.status==303
    p=await ctx.new_page()
    origin='http://127.0.0.1:'+str(port+(2 if side else 1))+'/'
    dest=resp.headers['location'] if side else origin
    assert dest.startswith(origin)
    await p.goto(dest+'#/home',wait_until='domcontentloaded')
    await p.locator('.promptCard textarea:visible').first.wait_for()
    await p.wait_for_timeout(750)
    await p.locator('button.composerTools:visible').first.click()
    await p.locator('.composerPanel [data-action=skills]:visible').first.click()
    await p.locator('.chatToolsPanel:visible .toolTabs button').first.click()
    await p.locator('.chatToolsPanel:visible .toolRows .toolRow').first.wait_for()
    await p.wait_for_timeout(450)
    await p.evaluate('document.fonts.ready.then(()=>true)')
    return p
async def select(p,ident,item,side,destination=out):
    data=await p.evaluate("""async id=>{
      const input=document.querySelector('.chatToolsPanel input[type=search]')
      if(!input)throw Error('picker closed')
      input.value=id
      input.dispatchEvent(new Event('input',{bubbles:true}))
      await new Promise(requestAnimationFrame)
      const buttons=[...document.querySelectorAll('.chatToolsPanel .toolItem button.toolRow')]
      const visible=buttons.filter(b=>b.offsetWidth)
      if(!visible.length)throw Error('template not found')
      // Use only the label of the matching public catalog entry where the
      // full ID also happens to be the prefix of another search result.
      const b=visible.length===1?visible[0]:visible.find(b=>b.innerText.trim()===window.labels[id])
      if(!b||b.disabled)throw Error('selection ambiguous or disabled')
      const name=b.innerText.trim()
      b.click()
      await new Promise(requestAnimationFrame)
      if(b.getAttribute('aria-pressed')!=='true')throw Error('not selected')
      const bounds=b.getBoundingClientRect()
      if(bounds.y<0||bounds.bottom>innerHeight)b.scrollIntoView({block:'center',behavior:'instant'})
      const box=b.getBoundingClientRect(),hit=document.elementFromPoint(box.x+box.width/2,box.y+box.height/2)
      return {name,matched:visible.length,covered:!b.contains(hit),overflow:Math.max(0,document.documentElement.scrollWidth-innerWidth)}
    }""",item)
    shot=await p.screenshot(type='jpeg',quality=79,timeout=7000)
    await p.evaluate("""async()=>{const b=document.querySelector('.chatToolsPanel .toolItem button[aria-pressed=true]')
        if(!b)throw Error('selection disappeared')
        b.click();await Promise.resolve()
        if(b.getAttribute('aria-pressed')!=='false')throw Error('not cleared')}""")
    (destination/(ident+'-'+sides[side]+'.jpg')).write_bytes(shot)
    return data,shot

async def exercise(browser,auth,width,lang,maximum):
    suffix=lang+'-'+str(width)
    index=out/(suffix+'.json')
    done=json.loads(index.read_text()) if index.exists() else {}
    pages=await asyncio.gather(*(start(browser,auth,i,width,lang) for i in range(2)))
    for p in pages:
        await p.evaluate("""async()=>{const r=await fetch('/api/faristudio/chatTools',{headers:{'x-toonflow-workspace':'1'}})
          window.labels=Object.fromEntries((await r.json()).data.items.filter(v=>v.kind==='template').map(x=>[x.id,x.label]))}""")
    for n,(code,item,family,*_) in enumerate(items[:maximum],1):
        ident=code+'-'+suffix
        if done.get(ident,{}).get('ok'):continue
        try:
            pair=await asyncio.gather(*(select(p,ident,item,i) for i,p in enumerate(pages)))
            states=[x[0] for x in pair]
            shots=[Image.open(io.BytesIO(x[1])).convert('RGB') for x in pair]
            assert shots[0].size==shots[1].size
            diff=ImageChops.difference(*shots).convert('L')
            diff.save(out/(ident+'-diff.jpg'),quality=78)
            same=states[0]['name']==states[1]['name']
            done[ident]=dict(id=ident,key=item,family=family,ok=same and not states[1]['covered'] and not states[1]['overflow'],states=states)
        except Exception as e:
            done[ident]=dict(id=ident,key=item,family=family,ok=False,reason=str(e).splitlines()[0][:115])
            print('picker issue',ident,done[ident]['reason'],flush=True)
            if sum(not v['ok'] for v in list(done.values())[-5:])>=4:break
        if n%20==0:
            print('picker',suffix,n,flush=True)
            index.write_text(json.dumps(done,ensure_ascii=False))
    index.write_text(json.dumps(done,ensure_ascii=False))
    print('picker finished',suffix,len(done),sum(v['ok'] for v in done.values()),flush=True)
    for p in pages:await p.context.close()
async def review(auth,maximum):
    async with async_playwright() as pw:
        browser=await pw.chromium.launch(channel='chrome',headless=True)
        try:
            for lang in ['zh','en']:
                await asyncio.gather(*(exercise(browser,auth,width,lang,maximum) for width in [1366,390]))
        finally:await browser.close()
