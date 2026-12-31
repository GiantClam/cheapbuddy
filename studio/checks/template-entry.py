"""Verify the signed-in home and the handoff to the local chat. Fixtures only."""
from pathlib import Path
import asyncio,re,json,hashlib,os,sys,runpy
from playwright.async_api import async_playwright
from reference_catalog import *
helper=runpy.run_path('studio/checks/template-dialogs.py',init_globals={'options':{'helpers':True},'grants':grants})
dest=report/'entry'
dest.mkdir(exist_ok=True)
async def run(browser,layout,code):
    lang,w=layout.split('-')
    p=await helper['start'](browser,lang,int(w),1)
    try:
        url='http://127.0.0.1:4782/api/faristudio/chatTools'
        response=await p.context.request.get(url,headers={'x-toonflow-workspace':'1','x-cb-language':lang})
        assert response.ok,response.status
        ids=[s['id'] for s in (await response.json())['data']['items']if s['kind']=='template']
        assert len(ids)==578 and sorted(ids)==sorted(r['id'] for r in helper['catalog'])
        home=p.locator('.homeTemplates:visible')
        count=home.locator('.catalogCount')
        await count.filter(has_text='578').wait_for()
        groups=home.locator('.catalogControls .templateFilters button:not([data-cb-online])')
        groupNames=await groups.all_text_contents()
        record=dict(code=code,layout=layout,templates=len(ids),declared=await count.inner_text(),categories=groupNames,browser=browser.version)
        await p.screenshot(path=dest/('gallery-'+layout+'.jpg'),animations='disabled',quality=89)
        await groups.nth(1).click()
        await count.filter(has_text='99').wait_for()
        record['opuscar']=await count.inner_text()
        await groups.first.click()
        await count.filter(has_text='578').wait_for()
        await home.locator('input[type=search]').fill('empty-no-such-cb-reference')
        await home.locator('.templateCard').first.wait_for(state='detached')
        await home.locator('input[type=search]').fill('')
        await count.filter(has_text='578').wait_for()
        item=next(r for r in helper['catalog'] if r['code']==code)
        state=await helper['open_card'](p,lang,item)
        assert state['reachable']and state['local']==item['id']
        record.update(title=state['title'],action=state['action'],key=state['key'])
        await p.screenshot(path=dest/(code+'-'+layout+'-open.jpg'),animations='disabled',quality=89)
        req=[]
        def capture(r):
            if r.method=='POST' and r.url.endswith('/api/workspaces/create'):
                studio=r.post_data_json.get('studio',{})
                req.append(dict(draft=studio.get('draft'),mode=studio.get('mode'),keys=sorted(studio.keys())))
        p.on('request',capture)
        await p.locator('dialog[open] .remixTemplate').click()
        editor=p.locator('.messageInput:visible [contenteditable=true]').first
        await editor.wait_for(timeout=19000)
        assert re.search(r'#/p/[^/]+/chat',p.url)
        await p.wait_for_timeout(550)
        await p.screenshot(path=dest/(code+'-'+layout+'-handoff.jpg'),animations='disabled',quality=89)
        record['workspace']=req
        assert len(req)==1,req
        if item['engine']=='model':
            assert req[0]['draft'] is True
            assert (await editor.inner_text()).strip()
            chip=p.locator('.messageInput:visible .studioToolChips li span').first
            record['templateLabel']=(await chip.inner_text()).strip()
            assert record['templateLabel']==state['title']
        else:
            record['remixCount']=await p.locator('.studioRemixPill:visible').count()
            assert req[0]['draft'] is False and record['remixCount']>0,record
        record['ok']=True
        print('entry',layout,code,'ok',flush=True)
        save(dest/(code+'-'+layout+'.json'),record)
    except Exception as e:
        print('entry failed',layout,code,repr(e)[:240],flush=True)
        await p.screenshot(path=dest/(code+'-'+layout+'-error.jpg'),quality=86)
        raise
    finally:await p.context.close()
async def main():
    async with async_playwright()as pw:
        b=await pw.chromium.launch(channel='chrome',headless=True)
        try:
            guest=await b.new_context()
            denied=await guest.request.get('http://127.0.0.1:4782/api/faristudio/chatTools')
            assert denied.status==401
            await guest.close()
            for i,layout in enumerate(options['layouts']):
                await run(b,layout,'T100' if i%2==0 else 'T001')
        finally:await b.close()
asyncio.run(main())
