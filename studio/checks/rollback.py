"""Offline rehearsal on isolated-host.py --context --worker. No access to a live installation."""
from details import c,first,file,script,expect,sync_playwright,Path,re,json,uuid,digest
import http.client,subprocess,sys,sqlite3,time,os
from urllib.parse import urlencode

root=c.tmp
assert root.name.startswith('run-') and root.resolve().parent==Path('test-results/entry/live').resolve()
journal=root/'.local/fixture-journal'
out=Path('test-results/entry/drill')
out.mkdir(exist_ok=True)
c.out=out
payload='A06_BODY 演练专用资料'
case='Drill'
record=root/'drill.json'

def cmd(*args):
    return subprocess.check_output(args,text=True).strip()

def switch(action):
    return json.loads(cmd('node','studio/checks/admissions.mjs',action,str(journal)))

def worker(action):
    conn=http.client.HTTPConnection('127.0.0.1',14889,timeout=4)
    conn.request('GET' if action=='drain-status' else 'POST','/fari-studio-'+action)
    resp=conn.getresponse()
    data=json.loads(resp.read())
    conn.close()
    assert resp.status in [200,409]
    return data

def bridge(path,data=None):
    return c.page.evaluate("""async ([path,data])=>{
      let r=await fetch('/chat/api/bridge/'+path,data?{method:'POST',body:JSON.stringify(data),headers:{'content-type':'application/json'}}:{})
      return [r.status,await r.json()]
    }""",[path,data])

def verify_image():
    state=json.loads(record.read_text())
    rc,receipt=bridge('tasks/'+state['operation'])
    assert rc==200 and receipt['task']['billing']=='settled' and receipt['task']['status']=='succeeded'
    task=receipt['task']
    with sqlite3.connect('file:'+str(journal/'bridge/receipts.sqlite')+'?mode=ro',uri=True) as db:
        row=db.execute('select owner,data from operations where id=?',(state['operation'],)).fetchall()
        images=db.execute('select bytes from images where id=?',(state['operation'],)).fetchall()
        assert db.execute('pragma integrity_check').fetchone()[0]=='ok'
    with sqlite3.connect('file:'+str(journal/'fixture-receipts.sqlite')+'?mode=ro',uri=True) as db:
        rows=db.execute('select payload from mock_receipts where id=?',(task['requestId'],)).fetchall()
        assert db.execute('pragma integrity_check').fetchone()[0]=='ok'
    assert len(row)==len(rows)==len(images)==1 and images[0][0].startswith(b'\x89PNG')
    native,provider=json.loads(row[0][1]),json.loads(rows[0][0])
    for key in ['model','requestId','keyId','reservationId','transactionId']:
        assert native[key]==task[key]==provider[key]
    assert row[0][0]==provider['userId']==1 and task['groupId']==1
    assert native['billing']==provider['status']=='settled'
    assert native['actual']==provider['finalQuota']/task['quotaPerUSD']==task['amount']==state['amount']
    summary=dict(receipt=digest(task['transactionId'].encode()),png=digest(images[0][0]),amount=state['amount'],units=provider['finalQuota'])
    if 'summary' in state:assert summary==state['summary']
    else:record.write_text(json.dumps(dict(state,summary=summary)))
    print('one operation, one image, one settled provider receipt, IDs and totals match',summary,flush=True)

def assert_ui(previous=False):
    data=c.cases[case]
    c.login(data['project'])
    expect(c.frame.locator('.messageList:visible')).to_contain_text('A06_RECEIPT')
    entry=c.frame.evaluate("""()=>[...document.scripts].map(s=>s.getAttribute('src')).find(s=>s?.startsWith('/assets/index-'))""")
    expected='cheapbuddy-pre-recovery' if previous else 'cheapbuddy'
    assert entry and entry in Path('.local/runtime/build',expected,'index.html').read_text()
    print('loaded',expected,entry,flush=True)
    text=next((Path(data['directory'])/'assets/chat').glob('*.txt'))
    assert text.read_bytes()==payload.encode()
    c.shot('drill-'+sys.argv[1])

def purchase():
    assert switch('status')==dict(paused=False,inFlight=0)
    assert not record.exists()
    first('保存本次核对资料 A06_RECEIPT',case,[file('核对.txt','text/plain',payload.encode())])
    operation=str(uuid.uuid4())
    q=dict(model='gpt-image-2.5',groupId=1,keyId=1,source='chat',operationId=operation,prompt='内部演练用色卡')
    status,result=bridge('quotes',q)
    print('quote',status,result.get('code'),flush=True)
    assert status==200
    quote=result['quote']
    order=dict(quoteId=quote['quoteId'],amount=quote['amount'],approved=True)
    record.write_text(json.dumps(dict(operation=operation,amount=quote['amount'],order=order)))
    status,resp=bridge('tasks',order)
    print('submit',status,resp.get('code'),flush=True)
    assert status==200
    verify_image()

def paused():
    assert switch('status')==dict(paused=True,inFlight=0)
    status=worker('feature-drain')
    assert status['ok']
    status=worker('drain-status')
    print('private executor counters',status,flush=True)
    assert status['draining'] and status['ok'] and status['total']==0
    data=c.cases[case]
    before=c.host['events']()
    status,reason=bridge('tasks',json.loads(record.read_text())['order'])
    assert status==503 and reason['code']=='STUDIO_DRAINING'
    response=c.frame.evaluate("""async p=>{
        const r=await fetch('/api/agent',{method:'POST',headers:{'x-toonflow-workspace':'1','content-type':'application/json'},body:JSON.stringify(p)})
        return [r.status,(await r.json()).code]
    }""",dict(directory=data['directory'],sessionFile=data['session'],modelId='demo',providerId='multiTenant',prompt='保持只读'))
    assert response==[503,'STUDIO_DRAINING'] and c.host['events']()==before
    code,history=c.api('/api/agent/get?'+urlencode(dict(directory=data['directory'],sessionFile=data['session'])))
    assert code==200 and any('A06_RECEIPT' in (m.get('content') or '') for m in history['messages'])
    print('paused: Studio prompt + production submit 503, history 200, no new reservation or provider calls',flush=True)
    verify_image()

def drain():
    assert_ui()
    verify_image()
    assert switch('status')==dict(paused=False,inFlight=0)
    script('drain')
    c.page.evaluate("""()=>{
      window.drillResponse=fetch('/chat/api/bridge/chat',{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({model:'demo',groupId:1,keyId:1,messages:[{role:'user',content:'演练中正在执行的请求'}]})})
      .then(async r=>[r.status,(await r.text()).includes('"done"')])
    }""")
    c.page.wait_for_timeout(75)
    state=switch('pause')
    print('paused new admissions with pending request',state,flush=True)
    assert state['inFlight']>=1 and state['paused']
    result=c.page.evaluate('window.drillResponse')
    assert result==[200,True],result
    print('pre-existing stream completed once, counters',switch('status'),flush=True)
    paused()

def old():
    assert_ui(True)
    paused()

def resume():
    assert_ui()
    paused()
    assert worker('feature-resume')['ok']
    assert worker('drain-status')==dict(ok=True,draining=False,total=0,graphRuns=0,a2a=0)
    assert switch('resume')==dict(paused=False,inFlight=0)
    traces,events=c.send('继续核对同一附件','resumed')
    assert events['reserve']==1 and 'A06_BODY' in traces[-1]['markers']
    c.shot('drill-restored')
    replay()

def replay():
    order=json.loads(record.read_text())['order']
    if not hasattr(c,'page'):assert_ui()
    status,response=bridge('tasks',order)
    print('project-bound session replay of home order',status,response.get('code'),flush=True)
    assert status==403 and response.get('code')=='PROJECT_CHANGED'
    c.page.context.close()
    c.login()
    status,response=bridge('tasks',order)
    print('original session scope replay',status,response.get('code'),flush=True)
    assert status==200 and response['task']['billing']=='settled'
    verify_image()
    print('one original order, idempotent replay in permitted scope',flush=True)

if __name__=='__main__':
    command=sys.argv[1]
    assert command in ['purchase','drain','old','resume','replay']
    pid=cmd('lsof','-t','-iTCP:4870','-sTCP:LISTEN')
    assert pid==(root.parent/'owner.pid').read_text()
    assert 'n'+str(root) in cmd('lsof','-a','-p',pid,'-d','cwd','-Fn').splitlines()
    worker_pid=cmd('lsof','-t','-iTCP:14889','-sTCP:LISTEN')
    assert cmd('ps','-p',worker_pid,'-o','ppid=')==pid
    assert str(root/'studio/runtimeEntry.mjs') in cmd('ps','-p',worker_pid,'-o','command=')
    with sync_playwright() as p:
        c.browser=p.chromium.launch(headless=True)
        try:globals()[command]()
        finally:c.browser.close()
