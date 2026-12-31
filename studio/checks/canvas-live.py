"""Call the real Vue canvas provider in a private Playwright tab. No hooks in the served application."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import re,json,time,sys
out=Path('test-results/studio')
with sync_playwright() as pw:
    browser=pw.chromium.launch(channel='chrome',headless=True)
    ctx=browser.new_context(viewport={'width':1366,'height':900})
    c=ctx.request
    base='http://127.0.0.1:4780'
    account=c.post(base+'/api/v1/auth/login',data={'email':'tester1@example.invalid','password':'local-demo'})
    headers={'origin':base,'authorization':'Bearer '+account.json()['data']['access_token']}
    assert c.post(base+'/chat/api/session',data={},headers=headers).ok
    assert c.post(base+'/chat/api/group',data={'groupId':1,'keyId':1},headers=headers).ok
    app='http://127.0.0.1:4782/'
    def route(req):
        url=req.request.url
        if not url.startswith('http://127.0.0.1:'):return req.abort()
        if '/assets/workspace-' in url and url.endswith('.js'):
            r=req.fetch()
            data=r.text()
            if 'Save the current canvas before capturing' in data:
                code,n=re.subn(r'(\w+\(`canvas`,(\w+)\),)(\w+\(`nodePersistence`,)',r'\1window.cbCheckContext=\2,\3',data)
                assert n==1
                return req.fulfill(response=r,body=code)
            return req.fulfill(response=r)
        req.continue_()
    ctx.route('**/*',route)
    p=ctx.new_page()
    p.set_default_timeout(10000)
    p.goto(app+'#/home',wait_until='domcontentloaded')
    p.locator('.promptCard textarea:visible').first.fill('放置两个文本节点，测试画布编辑。')
    p.locator('.promptCard .sendButton').click()
    p.locator('.studioMessage .actions .el-button').first.wait_for(timeout=20000)
    p.get_by_text('Local Studio',exact=True).last.wait_for()
    if p.locator('.chatCanvas:visible').count():p.locator('.chatCanvas:visible').first.click()
    else:
        p.locator('.conversationGroup summary:visible').first.click()
        p.locator('button.compactCanvas:visible').first.click()
    p.wait_for_function('!!window.cbCheckContext?.()')
    p.wait_for_timeout(950)
    checks=[]
    def call(name,/,**args):
        result=p.evaluate('async request=>await window.cbCheckContext().call(request)',dict(name=name,args=args))
        print(name,str(result)[:125],flush=True)
        checks.append(name)
        return result
    def shot(name):p.screenshot(path=out/('canvas-'+name+'.png'),animations='disabled')
    first=call('getCanvas',include=['canvases','nodeTypes'])
    second=call('addCanvas',name='Local layout')
    call('renameCanvas',name='Local edit')
    def add(i):
        return call('addNode',type='remote-textNode',position={'x':100+430*i,'y':120},text='Shot '+str(i+1),label='Scene '+str(i+1))['node']['id']
    a,b=add(0),add(1)
    p.wait_for_timeout(900)
    call('findCanvasNodes',query='Scene')
    nodes=call('getCanvasNodes',nodeIds=[a,b],fields=['ports','label','data'])
    tools=call('getNodeTools',nodeIds=[a])['nodeTools']
    print('ports',str(nodes['nodes'][0].get('ports'))[:350])
    text=next(t for t in tools if t['name']=='node:setText')
    call('nodeTools',nodeId=a,name=text['name'],args={'text':'First shot'})
    call('moveNodes',moves=[{'nodeId':a,'position':{'x':50,'y':90}}])
    call('renameNodes',renames=[{'nodeId':b,'label':'Reverse angle'}])
    call('selectNodes',nodeIds=[a,b])
    call('connectNodes',connections=[dict(source=a,target=b,sourceHandle='text',targetHandle='in')])
    edge=call('getCanvasEdges',nodeIds=[b])['edges'][0]['id']
    call('arrangeCanvas')
    call('fitCanvas',nodeIds=[a,b])
    p.wait_for_timeout(550)
    shot('linked')
    call('deleteEdges',edgeIds=[edge])
    call('deleteNodes',nodeIds=[a,b])
    print('keys',list(first))
    call('switchCanvas',canvasId=first['canvasId'])
    assert len(set(checks))==18
    (out/'canvas-live.json').write_text(json.dumps(checks,indent=2))
    browser.close()
