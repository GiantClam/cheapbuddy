"""A02. Run only after isolated-host.py --context. All fixtures stay under the scoped temporary root."""
from pathlib import Path
from urllib.parse import urlsplit
from collections import Counter
from playwright.sync_api import sync_playwright,expect
import hashlib, json, os, re, runpy, sqlite3, sys, time, uuid, struct, zlib

host=runpy.run_path(str(Path(__file__).with_name('large-workspace.py')))
tmp,signin,data=host['tmp'],host['signin'],host['data']
out=Path('test-results/entry/context').resolve()
out.mkdir(exist_ok=True)
assert 'handleContext' in (tmp/'studio/local.mjs').read_text()
state=tmp/'project-context.json'
cases=json.loads(state.read_text()) if state.exists() else {}
attempts=tmp/'context.ndjson'

def shot(name):
    page.screenshot(path=out/('A02-'+name+'.png'),animations='disabled',caret='hide')
    print('captured',name,flush=True)

def mode(name,steps=[]):
    (tmp/'scripted').write_text(json.dumps(dict(name=name,steps=steps),ensure_ascii=False))
    return len(records()),host['events']()

def records():
    return [json.loads(line) for line in attempts.read_text().splitlines()] if attempts.is_file() else []

def finish(name,start):
    for i in range(100):
        if len(records())>start[0] and not records()[-1].get('call'):break
        page.wait_for_timeout(120)
    frame.locator('.stopButton:visible').first.wait_for(state='hidden')
    page.wait_for_timeout(500)
    captures=records()[start[0]:]
    events=host['events']()-start[1]
    print(name,dict(events),json.dumps(captures,ensure_ascii=False),flush=True)
    assert captures and not captures[-1].get('call')
    return captures,events

def current():
    return frame.url.split('/p/')[1].split('/')[0],frame.url.split('session=')[1].split('&')[0]

def api(path,method='GET',payload=None):
    return frame.evaluate("""async ([url,method,item])=>{
        const r=await fetch(url,{method,headers:{'x-toonflow-workspace':'1','content-type':'application/json'},body:item?JSON.stringify(item):undefined});
        return [r.status,(await r.json()).data];
    }""",[path,method,payload])

def login(project=''):
    global page,frame
    page,frame=signin(browser,project)
    page.set_default_timeout(6000)

def send(text,name,steps=[]):
    editor=frame.locator('.messageInput:visible [contenteditable=true]').first
    editor.click()
    page.keyboard.insert_text(text)
    start=mode(name,steps)
    editor.press('Enter')
    return finish(name,start)

def png(i):
    def chunk(kind,b):
        return struct.pack('!I',len(b))+kind+b+struct.pack('!I',zlib.crc32(kind+b))
    return b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('!IIBBBBB',64,64,8,2,0,0,0))+chunk(b'IDAT',zlib.compress((b'\0'+bytes((23,109+i*11,137))*64)*64))+chunk(b'IEND',b'')

def seed(ownerProject):
    dbs=list(data.rglob('fari-creator-modes.sqlite'))
    assert len(dbs)==1
    p=ownerProject['project']
    with sqlite3.connect(dbs[0]) as db:
        owner,directory=db.execute('select owner,directory from projects where id=?',(p,)).fetchone()
        assert data.resolve() in Path(directory).resolve().parents
        for i in range(1,7):
            path=f'assets/orbit-{i}.png'
            file=Path(directory)/path
            file.parent.mkdir(exist_ok=True)
            file.write_bytes(png(i))
            db.execute('INSERT INTO studio_asset_anchors(owner,project,id,path,digest,kind,name,traits,revision) VALUES (?,?,?,?,?,?,?,?,1)',
                (owner,p,str(uuid.uuid4()),path,hashlib.sha256(png(i)).hexdigest(),'style','星轨 '+str(i),'ORBIT_'+str(i)))
    print('seeded 6 project-local anchors with distinct digests',flush=True)

def create(key,text):
    login()
    frame.locator('.promptCard textarea').first.fill(text)
    start=mode(key)
    frame.locator('.sendButton').first.dblclick()
    frame.locator('.messageList:visible p:visible').filter(has_text=re.compile('本地模型回执.*1')).first.wait_for(timeout=14500)
    captures,events=finish(key,start)
    assert events['relay']==1
    p,s=current()
    status,row=api('/api/faristudio/project?id='+p)
    assert status==200 and data.resolve() in Path(row['directory']).resolve().parents
    cases[key]=dict(project=p,session=s,directory=row['directory'])
    state.write_text(json.dumps(cases))
    shot(key)

def memory():
    frame.locator('.conversationGroup summary:visible').first.click()
    frame.locator('.studioProjectBrief:visible').first.click()
    frame.locator('.briefEditor textarea[name=goal]').first.wait_for()

def prepare():
    create('first','海港风景 A02_ALPHA 初稿')
    seed(cases['first'])
    memory()
    frame.locator('.anchorList input').fill('星轨')
    expect(frame.locator('.anchorRow')).to_have_count(6)
    shot('anchor-search')
    frame.locator('.briefEditor textarea[name=goal]').fill('偏好自然光 A02_BRIEF')
    frame.locator('.briefEditor textarea[name=continuity]').fill('保留蓝绿色调')
    shot('memory')
    frame.locator('.briefSave').click()
    frame.locator('.briefEditor').wait_for(state='hidden')
    cap,_=send('保留这条为原主线内容 A02_PRIVATE','private')
    assert 'A02_BRIEF' in cap[-1]['markers']
    shot('main')
    page.context.close()
    create('second','山峰记事 A02_BETA')
    assert not set(records()[-1]['markers']) & {'A02_BRIEF','A02_ALPHA','A02_PRIVATE'}
    memory()
    expect(frame.locator('.briefEditor textarea[name=goal]')).to_have_value('')
    expect(frame.locator('.anchorRow')).to_have_count(0)
    shot('second-empty')
    print('project 2 sees neither memory nor anchors from project 1',flush=True)

def query():
    login(cases['first']['project'])
    a=dict(name='searchStudioAnchors',args=dict(query='星轨'))
    traces,events=send('根据本项目之前的要求给海港写一句文案','anchor-tool',[a,a])
    shot('anchor-query')
    cap=traces[-1]
    assert events['anchor.tool.accepted']==1 and len(set(x for x in cap['markers'] if x.startswith('ORBIT_')))==4
    assert 'searchStudioAnchors' in traces[0]['exposed'] and 'searchStudioAnchors' not in cap['exposed']
    assert events['anchor.lookup']==1 and cap['accepted']==1 and cap['rejected']==1
    traces,events=send('进度怎么样了？','status',[a,dict(name='write',args=dict(path='forbidden.txt',content='local test'))])
    shot('progress')
    print('progress exposed',traces[-1]['exposed'],flush=True)
    assert not events['anchor.lookup'] and not events['tool.dispatch write'] and not events['tool.dispatch searchStudioAnchors']
    assert not (Path(cases['first']['directory'])/'forbidden.txt').exists()
    assert not set(traces[0]['exposed'])-{'getStudioWorkContext','getStudioVideoBrief'}
    assert not any(m.startswith('ORBIT_') for m in traces[-1]['markers'])

def limits():
    login(cases['first']['project'])
    a=dict(name='searchStudioAnchors',args=dict(query='海港'))
    traces,events=send('按照星轨风格写一句有关浮标的诗。','automatic',[a])
    shot('automatic')
    assert events['anchor.lookup']==1 and not events['anchor.tool.accepted']
    assert all('searchStudioAnchors' not in row['exposed'] for row in traces)
    assert len({x for row in traces for x in row['markers'] if x.startswith('ORBIT_')})==4
    traces,events=send('只给建议，不要执行，如何调整光线？','advice',[a,dict(name='write',args=dict(path='advice.txt',content='not allowed'))])
    shot('advice')
    assert not events['anchor.lookup'] and not events['anchor.tool.accepted']
    assert all('searchStudioAnchors' not in row['exposed'] for row in traces)
    assert not events['tool.dispatch write'] and not (Path(cases['first']['directory'])/'advice.txt').exists()
    assert not set(traces[0]['exposed'])-{'getStudioWorkContext','getStudioVideoBrief'}
    print('automatic anchor set capped at four across requests; advice-only turn refused lookup and file mutation',flush=True)
    for text in ['这张图适合做什么？','先给建议，再修改文件。']:
        traces,events=send(text,'ordinary')
        assert 'write' in traces[0]['exposed'] and not events['tool.dispatch write']
    print('generic suitability and mixed editing requests preserve original write tool exposure',flush=True)

def cancellation():
    login()
    before=host['events']()
    canceled=[]
    traffic=[]
    def block(route):
        canceled.append(1)
        route.abort('aborted')
    page.route('**/api/workspaces/create',block)
    page.on('request',lambda r:traffic.append(urlsplit(r.url).path) if r.method=='POST' else None)
    frame.locator('.promptCard textarea').first.fill('A02_CANCEL 临时草稿')
    frame.locator('.sendButton').first.click()
    page.wait_for_timeout(650)
    assert canceled==[1]
    page.reload(wait_until='networkidle')
    restored=page.locator('.workspace iframe').element_handle().content_frame()
    restored.locator('.promptCard textarea').first.wait_for()
    restored.wait_for_load_state('networkidle')
    page.wait_for_timeout(700)
    assert canceled==[1] and '/api/agent' not in traffic and not (host['events']()-before)['reserve']
    shot('cancel-reload')
    print('Browser canceled /api/workspaces/create; reload triggered no repeat creation, model submission or reservation',flush=True)
    page.context.close()
    login(cases['second']['project'])
    frame.locator('.chatNewThreadBtn').first.click()
    examples=frame.locator('.exampleGrid:visible button:visible')
    examples.first.wait_for()
    shot('inspiration')
    before=host['events']()
    examples.first.click()
    page.wait_for_timeout(700)
    editor=frame.locator('.messageInput:visible [contenteditable=true]').first
    assert len(editor.inner_text().strip())>5
    assert not (host['events']()-before)['reserve'] and not (host['events']()-before)['relay']
    shot('inspiration-filled')
    print('Inspiration filled editor with no model call or reservation',flush=True)

def references():
    first=cases['first']
    login(first['project'])
    memory()
    expect(frame.locator('.briefEditor textarea[name=goal]')).to_have_value('偏好自然光 A02_BRIEF')
    frame.locator('.anchorList input').fill('星轨')
    rows=frame.locator('.anchorRow:visible')
    expect(rows).to_have_count(6)
    tag=rows.first.locator('strong').inner_text()
    rows.first.locator('[data-studio-anchor-use]').click()
    expect(frame.locator('.projectPicks:visible')).to_contain_text(tag)
    shot('applied')
    with page.expect_request(lambda r:r.method=='POST' and urlsplit(r.url).path=='/api/agent') as sent:
        traces,ev=send('使用所选参考，给画面写一句话','reference')
    body=sent.value.post_data_json
    assert len(body['studioMentions'])==1 and body['studioMentions'][0]['projectId']==first['project']
    assert 'ORBIT_'+tag.split()[-1] in traces[-1]['markers']
    assert ev['anchor.lookup']==1
    shot('cited')
    before=host['events']()
    body.update(runId=str(uuid.uuid4()),directory=cases['second']['directory'],sessionFile=cases['second']['session'])
    status,rejected=frame.evaluate("""async body=>{
      const r=await fetch('/api/agent',{method:'POST',headers:{'x-toonflow-workspace':'1','content-type':'application/json'},body:JSON.stringify(body)});
      const text=await r.text();
      return [r.status,text.includes('Mention unavailable')];
    }""",body)
    delta=host['events']()-before
    print('Cross-project reference',status,'unavailable',rejected,'events',dict(delta),flush=True)
    assert (status==404 or rejected) and not delta['reserve'] and not delta['relay']

def palette(term):
    frame.locator('.chatThreadTrigger').first.focus()
    page.keyboard.press('Meta+k' if frame.evaluate('navigator.platform.includes("Mac")') else 'Control+k')
    bar=frame.locator('.studioCommandPalette:visible input').first
    bar.wait_for()
    print('Palette:',frame.locator('.studioCommandPalette .paletteRowTitle:visible').all_inner_texts()[:5],flush=True)
    bar.fill(term)
    hit=frame.locator('.studioCommandPalette .paletteRow:visible').filter(has_text=term)
    expect(hit).to_have_count(1)
    return hit

def branch():
    first=cases['first']
    login(first['project'])
    frame.locator('.messageList:visible').first.evaluate('el=>{el.scrollTop=0}')
    row=frame.locator('.messageList:visible .messageRow:not(.userMessage)').filter(has_text=re.compile('本地模型回执.*1')).first
    row.hover()
    shot('fork')
    row.locator('button[aria-label="从此消息创建分支"]').click()
    expect(frame.locator('.chatThreadCount').first).to_have_text('2')
    page.wait_for_timeout(400)
    project,child=current()
    assert child!=first['session'] and project==first['project']
    cases['branch']={**first,'session':child}
    state.write_text(json.dumps(cases))
    cap,ev=send('使用当前分支之前的要求，记录 A02_CHILD','branch',[dict(name='getStudioWorkContext',args={'keywords':['海港']})])
    shot('branch')
    assert set(cap[-1]['markers'])>={'A02_BRIEF','A02_ALPHA','A02_CHILD'}
    assert not set(cap[-1]['markers']) & {'A02_BETA','A02_PRIVATE'}
    assert 'A02_ALPHA' in cap[-1]['toolResult'] and ev['tool.dispatch getStudioWorkContext']==1
    print('original branch later turn and second project excluded; earlier turn returned by getStudioWorkContext',flush=True)

def navigation():
    global frame
    first=cases['first']
    login(first['project'])
    row=frame.locator('.recentProjectRow.active').first
    row.hover()
    row.locator('.recentProjectMore').click()
    frame.locator('.fari-studio-recent-menu:visible').get_by_text('重命名',exact=True).first.click()
    title='蓝港手稿'
    frame.locator('.fari-studio-action-dialog input').fill(title)
    shot('rename-project')
    frame.locator('.fari-studio-action-dialog').get_by_text('保存',exact=True).click()
    expect(row).to_contain_text(title)
    name='灯塔分支'
    frame.locator('.chatThreadTrigger').first.click()
    item=frame.locator('.threadList li.active').first
    item.hover()
    item.locator('.threadRename').click()
    field=frame.locator('.el-message-box:visible input').first
    field.fill(name)
    shot('rename-thread')
    with page.expect_response(lambda r:urlsplit(r.url).path=='/api/agent/rename') as response:
        frame.locator('.el-message-box:visible').get_by_text('保存',exact=True).click()
    assert response.value.status==200
    page.context.close()
    login(first['project'])
    frame.locator('.chatThreadTrigger').first.wait_for()
    hit=palette(name)
    shot('quick-thread')
    hit.click()
    assert current()[1]==cases['branch']['session']
    cap=palette('山峰记事')
    shot('quick-project')
    cap.click()
    frame.wait_for_url('**/p/'+cases['second']['project']+'/**')
    expect(frame.locator('.messageList:visible').first).to_contain_text('A02_BETA')
    hit=palette(title)
    hit.click()
    frame.wait_for_url('**/p/'+first['project']+'/**')
    expect(frame.locator('.messageList:visible').first).to_contain_text('A02_CHILD')
    shot('switched')
    print('UI project and conversation rename; keyboard search, switch and most recent restoration succeeded',flush=True)

if __name__=='__main__':
    with sync_playwright() as play:
        browser=play.chromium.launch(headless=True)
        try:
            globals()[sys.argv[1]]()
        except Exception:
            if 'page' in globals() and not page.is_closed() and not page.locator('input[type=password]').count():shot('diagnostic')
            raise
        finally:browser.close()
