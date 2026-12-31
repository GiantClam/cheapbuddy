"""Two independent browser processes against isolated-host.py. No paid model or real storage pressure."""
from collections import Counter
from pathlib import Path
from urllib.parse import urlsplit,parse_qs
from playwright.sync_api import sync_playwright,expect
import os,re,json,sys,uuid,datetime,time

out=Path('test-results/entry/live').resolve()
tmp=Path((out/'current').read_text())
assert tmp.resolve().parent==out and tmp.name.startswith('run-')
data=tmp/'.local/fixture-data/local-demo'
state=tmp/'cases.json'
cases=json.loads(state.read_text()) if state.exists() else {}
base='http://127.0.0.1:4870'
work='http://127.0.0.1:4872'
readings={}
events=lambda:Counter((tmp/'events').read_text().splitlines())

def seed():
    for key,case in cases.items():
        count=int(key)
        directory=data / case['dir'] / '.agent/sessions'
        assert data.resolve() in directory.resolve().parents
        oldest=directory/case['session']
        template=json.loads(oldest.read_text().splitlines()[0])
        stamp=time.time() - 60*86400
        os.utime(oldest,(stamp,stamp))
        for i in range(1,count):
            unique=str(uuid.uuid4())
            timestamp=datetime.datetime.fromtimestamp(stamp+i,datetime.timezone.utc).isoformat()
            rows=[{**template,'timestamp':timestamp,'id':unique},
                {'type':'message','id':'00000001','parentId':None,'timestamp':timestamp,
                'message':{'role':'user','content':[{'type':'text','text':'合成历史 '+str(i)}],'timestamp':round((stamp+i)*1000)}},
                {'type':'session_info','id':'00000002','parentId':'00000001','timestamp':timestamp,'name':'合成历史 '+str(i)}]
            path=directory/('studio-'+unique+'.jsonl')
            with path.open('x') as stream:
                for row in rows:stream.write(json.dumps(row,ensure_ascii=False)+'\n')
            os.utime(path,(stamp+i,stamp+i))
        assert len(list(directory.glob('*.jsonl')))==count
        print('Seeded',count,'entries, browser-created oldest 60 days ago',flush=True)

def shot(page,name):
    page.screenshot(path=out/(name+'.png'),animations='disabled',caret='hide')
    print('captured',name,flush=True)

def signin(browser,project=''):
    ctx=browser.new_context(viewport={'width':1366,'height':800},locale='zh-CN',service_workers='block')
    ctx.route('**/*',lambda route:route.continue_() if urlsplit(route.request.url).netloc in ('127.0.0.1:4870','127.0.0.1:4872') else route.abort())
    page=ctx.new_page()
    page.set_default_timeout(11000)
    def track(res):
        parsed=urlsplit(res.url)
        if 'model' in parsed.path.lower() and parsed.path.startswith('/api/'):
            print('model response',res.status,parsed.path,flush=True)
        if parsed.path=='/api/workspaces/files/read' and res.status==200:
            readings[parse_qs(parsed.query).get('path',[''])[0]]=res.url
        if res.status>=400 and parsed.path.startswith('/api/'):
            print('status',res.status,parsed.path,flush=True)
    page.on('response',track)
    page.goto(base+'/chat/?lang=zh'+('&project='+project if project else ''),wait_until='networkidle')
    page.locator('.entry-card a.button').click()
    page.locator('input[type=email]').fill('tester1@example.invalid')
    page.locator('input[type=password]').fill(os.environ['CB_ENTRY_FIXTURE_PASSWORD'])
    page.locator('.auth-modal button.full-width').click()
    page.locator('.group-picker select').first.select_option(index=1)
    page.locator('.group-picker button[type=submit]').click()
    page.locator('.workspace iframe').wait_for(timeout=24000)
    frame=page.locator('.workspace iframe').element_handle().content_frame()
    frame.wait_for_url(work+'/**')
    frame.wait_for_load_state('networkidle')
    return page,frame

def created(browser,key):
    page,frame=signin(browser)
    prompt='海燕笔记 '+key+' · 查阅原附件'
    memo='原件 '+key+'：蓝绿色档案'
    frame.locator('.promptCard textarea').first.fill(prompt)
    frame.locator('.promptCard input[type=file]').first.set_input_files({'name':'notes-'+key+'.txt','mimeType':'text/plain','buffer':memo.encode()})
    frame.locator('.sendButton').first.click()
    frame.get_by_text(re.compile('本地模型回执.*1')).first.wait_for(timeout=16000)
    frame.locator('.stopButton:visible').first.wait_for(state='hidden')
    project=frame.url.split('/p/')[1].split('/')[0]
    session=frame.url.split('session=')[1].split('&')[0]
    directory=Path(frame.evaluate("""async id=>(await (await fetch('/api/faristudio/project?id='+id,{headers:{'x-toonflow-workspace':'1'}})).json()).data.directory""",project))
    assert data.resolve() in directory.resolve().parents
    assert len(list((directory/'.agent/sessions').glob('*.jsonl')))==1
    paths=list((directory/'assets/chat').glob('*.txt'))
    assert len(paths)==1 and paths[0].read_bytes()==memo.encode()
    cases[key]=dict(project=project,session=session,prompt=prompt,memo=memo,dir=str(directory.relative_to(data)),file=str(paths[0].relative_to(directory)))
    state.write_text(json.dumps(cases,ensure_ascii=False))
    shot(page,'A03-'+key+'-A-first')
    page.context.close()

def restored(browser,key):
    c=cases[key]
    page,frame=signin(browser,c['project'])
    frame.locator('.chatThreadTrigger').first.wait_for()
    expect(frame.locator('.chatThreadCount').first).to_have_text(key,timeout=22000)
    frame.locator('.chatThreadTrigger').first.click()
    search=frame.locator('.chatThreadPopover input').first
    search.fill('海燕笔记 '+key)
    hit=frame.locator('.threadRow:visible').filter(has_text='海燕笔记')
    expect(hit).to_have_count(1)
    shot(page,'A03-'+key+'-B-search')
    hit.click()
    frame.wait_for_url('**/*session='+c['session'])
    frame.locator('.textAttachmentButton:visible').first.click()
    frame.get_by_text(c['memo'],exact=True).first.wait_for()
    shot(page,'A03-'+key+'-B-original')
    assert c['file'] in readings
    downloaded=page.context.request.get(readings[c['file']],headers={'x-toonflow-workspace':'1'})
    assert downloaded.status==200 and downloaded.body()==c['memo'].encode()
    print('Browser B restored oldest',key,'download 200, bytes identical',flush=True)
    page.keyboard.press('Escape')
    frame.locator('.el-dialog:visible').first.wait_for(state='hidden')
    editor=frame.locator('.messageInput:visible [contenteditable=true]').first
    editor.click()
    page.keyboard.insert_text('跨日后继续原会话')
    editor.press('Enter')
    frame.locator('.messageList:visible p:visible').filter(has_text=re.compile('本地模型回执.*2')).first.wait_for(timeout=16500)
    frame.locator('.stopButton:visible').first.wait_for(state='hidden')
    assert c['session'] in frame.url
    listing=frame.evaluate("""async directory=>(await(await fetch('/api/agent/list?'+new URLSearchParams({directory}),{headers:{'x-toonflow-workspace':'1'}})).json()).data.map(x=>x.file)""",str(data/c['dir']))
    assert len(listing)==int(key) and listing[0]==c['session']
    shot(page,'A03-'+key+'-B-resumed')
    print('Original session received turn 2, now first of',len(listing),flush=True)
    page.context.close()

def capacity(browser):
    c=cases['2050']
    page,frame=signin(browser,c['project'])
    before=events()
    assert before['relay']>0 and before['reserve']>0
    directory=data/c['dir']
    old=directory/'.agent/sessions'/c['session']
    attachment=directory/c['file']
    original=old.read_bytes(),attachment.read_bytes()
    for kind in ['attachment','session']:
        before=events()
        count=len(list((directory/'.agent/sessions').glob('*.jsonl')))
        assert count==2050
        editor=frame.locator('.messageInput:visible [contenteditable=true]').first
        editor.click()
        text='保留草稿-'+kind
        page.keyboard.insert_text(text)
        if kind=='attachment':
            frame.locator('.messageInput:visible input[type=file]').first.set_input_files(
                {'name':'capacity.txt','mimeType':'text/plain','buffer':b'isolated test'})
        (tmp/'capacity').write_text(kind)
        try:
            if kind=='session':frame.locator('.chatNewThreadBtn').first.click()
            else:editor.press('Enter')
            page.wait_for_timeout(950)
            if frame.locator('.messageList:visible').count():
                frame.locator('.messageList:visible').first.evaluate('el=>{el.scrollTop=el.scrollHeight}',timeout=2200)
            page.wait_for_timeout(300)
            shot(page,'A03-capacity-'+kind)
            assert 'ENOSPC' in frame.locator('body').inner_text()
            delta=events()-before
            print('Fault',kind,'events since baseline',dict(delta),'draft retained',text in editor.inner_text(),flush=True)
            assert delta['ENOSPC '+kind]>=1
            assert not delta['relay'] and not delta['reserve']
            assert original==(old.read_bytes(),attachment.read_bytes())
            assert count==len(list((directory/'.agent/sessions').glob('*.jsonl')))
            if kind=='attachment':
                frame.get_by_text(text,exact=True).first.hover()
                edit=frame.locator('button[aria-label="编辑消息"]:visible')
                print('editor buttons',edit.count(),flush=True)
                edit.last.click(timeout=2500)
                expect(editor).to_contain_text(text)
                expect(frame.locator('.messageInput:visible').first).to_contain_text('capacity.txt')
                print('editing recovered prompt and capacity.txt',flush=True)
                shot(page,'A03-capacity-recover')
            else:
                expect(editor).to_contain_text(text)
            print('ENOSPC visible; no reserve or relay,',count,'sessions, previous transcript and original attachment bytes unchanged',flush=True)
        finally:
            (tmp/'capacity').unlink(missing_ok=True)
        if kind=='attachment':
            page.context.close()
            page,frame=signin(browser,c['project'])
    page.context.close()

if __name__!='__main__':
    pass
elif sys.argv[1]=='seed':
    seed()
else:
    with sync_playwright() as play:
        browser=play.chromium.launch(headless=True)
        try:
            if sys.argv[1]=='capacity':capacity(browser)
            else:
                for key in sys.argv[2:] or ['51','2050']:
                    (created if sys.argv[1]=='create' else restored)(browser,key)
        except Exception:
            for ctx in browser.contexts:
                for tab in ctx.pages:
                    if not tab.locator('input[type=password]').count():shot(tab,'diagnostic')
            raise
        finally:browser.close()
