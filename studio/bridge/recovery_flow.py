"""Exercise /chat/ and the real Studio Agent against a private fixture server on loopback."""
import json
import os
import re
import shutil
import signal
import socket
import subprocess
import time
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / 'test-results/bridge'
ORIGIN = 'http://127.0.0.1:4890'
DRAFT = '本地保留文字，重新登录后请勿自动发送。'


@contextmanager
def host(configure=None, lane=0):
    # Reuse the isolated launcher but separate all ports, fixtures, workers and profile state.
    shell = (ROOT/'studio/checks/isolated-host.py').read_text().split('os.chdir(tmp)')[0]
    shell = shell.replace('entry/live', 'bridge/recovery-live').replace('487', '489').replace('1488', '1588')
    shell = shell.replace("preload.mjs').read_text()", "preload.mjs').read_text().replace('entry/live','bridge/recovery-live').replace('1488','1588')")
    if lane:
        assert lane in (1,2,3,4)
        shell=shell.replace('bridge/recovery-live','bridge/review-live-'+str(lane)).replace('489',str(490+lane)).replace('1588',str(1590+lane))
    ns = {}
    assert Path.cwd() == ROOT
    exec(compile(shell, 'bridge-isolated-host', 'exec'), ns)
    tmp = ns['tmp']
    local = tmp/'studio/local.mjs'
    code = local.read_text()
    assert 'setTimeout(r,120)' in code
    # Expire the synthetic account at its profile endpoint, and restore it
    # only on a successful fixture login. No browser credentials are inspected.
    code = code.replace("return ok({access_token:token(id)", "if(expired('expired'))resume('expired');return ok({access_token:token(id)")
    code = code.replace("if(!user)return response", "if(!user||expired('expired'))return response")
    assert "resume('expired')" in code and "if(!user||expired('expired'))" in code
    local.write_text("import {existsSync as expired,unlinkSync as resume} from 'node:fs'\n"+code.replace('setTimeout(r,120)', 'setTimeout(r,650)'))
    # Only break the outgoing NDJSON response after Studio accepted the request.
    # The Agent, its journal and the browser's polling and stop code remain untouched.
    server = tmp/'studio/server.mjs'
    code = server.read_text()
    assert 'await pipeline(answer,res)' in code
    server.write_text("import {existsSync as dropping,appendFileSync as record} from 'node:fs'\n" + code.replace(
        'await pipeline(answer,res)', """if(req.method==='POST' && url.pathname==='/api/agent' && dropping('drop')){
      for await (const data of answer){
        res.write(data)
        if(data.includes('text')){
          record('events','drop\\n')
          res.end()
          return
        }
      }
      res.end()
      return
    }
    await pipeline(answer,res)"""))
    if configure:
        configure(tmp)
    with (tmp/'temp.log').open('w') as log:
        proc = subprocess.Popen(['node','studio/local.mjs','--fixtures'],cwd=tmp,env={
            'PATH':os.environ['PATH'],'TMPDIR':str(tmp),'HOME':str(tmp)},
            stdout=log,stderr=subprocess.STDOUT,start_new_session=True)
    try:
        for _ in range(300):
            with socket.socket() as conn:
                if not conn.connect_ex(('127.0.0.1',(490+lane)*10 if lane else 4890)):
                    break
            if proc.poll() is not None:
                detail = (tmp/'temp.log').read_text()
                print('startup error', [line[:140] for line in detail.splitlines() if 'Error' in line][:3])
                raise RuntimeError('fixture server failed')
            time.sleep(0.1)
        else:
            raise RuntimeError('fixture server timeout')
        yield tmp
    finally:
        if proc.poll() is None:
            os.killpg(proc.pid,signal.SIGTERM)
            proc.wait(8)
        shutil.rmtree(tmp)
        (tmp.parent/'current').unlink(missing_ok=True)
        tmp.parent.rmdir()


def pick_group(page):
    page.locator('.group-picker select').first.select_option(label='Local Studio · 钱包')
    page.locator('.group-picker button[type=submit]').click()
    page.locator('.workspace iframe').wait_for(timeout=25000)
    frame = page.locator('.workspace iframe').element_handle().content_frame()
    frame.wait_for_url('http://127.0.0.1:4892/**')
    frame.wait_for_load_state('networkidle')
    return frame


def login(page):
    page.goto(ORIGIN+'/chat/?lang=zh',wait_until='networkidle')
    return sign_in(page)


def sign_in(page):
    page.locator('.entry-card a.button').click()
    page.locator('input[type=email]').fill('tester42@example.invalid')
    value=re.search(r"login.password!=='([^']+)'",(ROOT/'studio/local.mjs').read_text()).group(1)
    page.locator('input[type=password]').fill(value)
    page.locator('.auth-modal button.full-width').click()
    return pick_group(page)


def verify(page,tmp):
    calls = []
    polls = []
    notices = []
    errors = []
    editor = lambda: frame.locator('.messageInput:visible [contenteditable=true]').first
    stop = lambda: frame.locator('.stopButton:visible').first

    def observe(req):
        url = urlsplit(req.url)
        if req.method=='POST' and url.path in ['/api/agent','/api/agent/stop']:
            data = req.post_data_json
            calls.append((url.path,data.get('runId') or data.get('runIds'), data.get('studioBackground'),data.get('directory')))
        if url.path=='/api/agent/get':
            polls.append(set(parse_qs(url.query)))
    page.on('request',observe)
    page.on('pageerror',lambda err: errors.append(str(err)[:100]))
    page.on('console',lambda msg: notices.append(msg.text) if msg.text.startswith('stage:') else None)
    page.add_init_script("""window.addEventListener('message', e=>{
        if (['cheapbuddy:stage-expired','cheapbuddy:staged','cheapbuddy:recover'].includes(e.data?.type))
            console.log('stage:'+e.data.type+':'+Object.keys(e.data).sort().join(','))
    })""")
    frame = login(page)
    def snapshot(name):
        page.screenshot(path=OUT/('A07-'+name+'.png'),animations='disabled',caret='hide')
    def counts():
        events = (tmp/'events').read_text().splitlines()
        return {event:events.count(event) for event in ('reserve','relay','drop')}
    def send(text):
        editor().click()
        page.keyboard.insert_text(text)
        editor().press('Enter')
        stop().wait_for()
    def report(label):
        print(label,counts(),'agent/stop',len(calls),'GET',len(polls),'cursor',sum('studioAfter' in p for p in polls),notices,errors,flush=True)
    try:
        frame.locator('.promptCard textarea').first.fill('本地流式测试')
        frame.locator('.sendButton').first.click()
        stop().wait_for(timeout=20000)
        page.wait_for_timeout(1600)
        assert calls[-1][2] is True
        expect(stop()).to_be_visible()
        snapshot('streaming')
        stop().wait_for(state='hidden')
        expect(frame.get_by_text(re.compile('本地模型回执.*1')).first).to_be_visible()
        assert counts()=={'reserve':1,'relay':1,'drop':0}
        report('PASS running then final')
        session = parse_qs(urlsplit(frame.url).fragment.partition('?')[2]).get('session')
        assert session
        editor().click()
        page.keyboard.insert_text(DRAFT)
        expect(editor()).to_contain_text(DRAFT)
        expired = page.context.request.delete(ORIGIN+'/chat/api/session',headers={'Origin':ORIGIN})
        assert expired.ok
        page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
        frame.locator('.studioReauthCard .stagedBadge').wait_for()
        page.wait_for_timeout(2700)
        assert 'stage:cheapbuddy:staged:type' in notices
        snapshot('staged')
        frame.locator('.studioReauthCard .primaryAction').click()
        frame = pick_group(page)
        assert 'stage:cheapbuddy:recover:projectId,type' in notices
        expect(editor()).to_contain_text(DRAFT,timeout=12000)
        assert parse_qs(urlsplit(frame.url).fragment.partition('?')[2]).get('session')==session
        assert len(calls)==1 and counts()['relay']==1
        snapshot('restored')
        report('PASS expired iframe, native group selection, same conversation and draft without resend')
        editor().fill('')
        editor().click()
        page.keyboard.insert_text('主站过期后需要手动登录，不可自动发出。')
        (tmp/'expired').touch()
        page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
        frame.locator('.studioReauthCard .stagedBadge').wait_for()
        frame.locator('.studioReauthCard .primaryAction').click()
        frame = sign_in(page)
        expect(editor()).to_contain_text('主站过期后需要手动登录，不可自动发出。',timeout=12000)
        assert parse_qs(urlsplit(frame.url).fragment.partition('?')[2]).get('session')==session
        assert len(calls)==1 and counts()['relay']==1
        assert not (tmp/'expired').exists()
        snapshot('signed-in')
        report('PASS expired main account signs in again, restores original draft without any POST')
        editor().fill('')
        (tmp/'drop').touch()
        before = len(polls)
        send('只发一次，需断线后恢复')
        expect(frame.get_by_text(re.compile('本地模型回执.*2')).first).to_be_visible(timeout=22000)
        stop().wait_for(state='hidden',timeout=16000)
        (tmp/'drop').unlink()
        assert len(calls)==2 and len(polls)>before and any('studioAfter' in p for p in polls[before:])
        assert counts()=={'reserve':2,'relay':2,'drop':1}
        snapshot('recovered')
        report('PASS cut stream, GET recovery, no second send or charge')
        send('停止本轮回复')
        page.wait_for_timeout(1550)
        with page.expect_response(lambda r:urlsplit(r.url).path=='/api/agent/stop') as result:
            stop().click()
        assert result.value.ok and result.value.json()['code']==200
        stop().wait_for(state='hidden')
        page.wait_for_timeout(1500)
        assert calls[3][:2]==('/api/agent/stop',[calls[2][1]]) and len(calls)==4
        assert counts()=={'reserve':3,'relay':3,'drop':1}
        snapshot('stopped')
        report('PASS explicit stop bound to active run only')
        def replay(cursor):
            return page.context.request.get('http://127.0.0.1:4892/api/agent/get',
              params={'directory':calls[0][3],'sessionFile':session[0],'studioReplay':cursor},
              headers={'x-toonflow-workspace':'1','Origin':'http://127.0.0.1:4892'})
        for i,expected in enumerate(['completed','completed','stopped']):
            run=calls[i][1]
            result=replay(run)
            assert result.status==200, result.status
            assert result.headers['x-fari-studio-run-state']==expected, result.headers['x-fari-studio-run-state']
            assert result.headers['x-fari-studio-replay-more']=='false'
            events=[json.loads(row) for row in result.text().splitlines()]
            assert events[0]['type']=='accepted' and events[-1]['type']=='finished' and events[-1]['outcome']==expected
            assert all(item['runId']==run for item in events)
            assert replay(run).body()==result.body()
            assert replay(events[0]['cursor']).body()==b'\n'.join(result.body().split(b'\n')[1:])
            assert replay(run+':1:missing').status==409
        assert replay('75f462da-984c-4dad-848f-3cd87e49648f').status==404
        assert counts()=={'reserve':3,'relay':3,'drop':1}
        report('PASS read-only run replay completed/completed/stopped and duplicate/next/stale/unknown cursors')
        # Drop a submission before admission to force a run without a receipt.
        page.route('**/api/agent',lambda route:route.abort('connectionreset'),times=1)
        editor().click()
        page.keyboard.insert_text('未收到回执，不能自动再发。')
        editor().press('Enter')
        frame.get_by_text(re.compile('没有找到这条消息的接收记录')).first.wait_for(timeout=13500)
        page.wait_for_timeout(2400)
        assert len(calls)==5 and counts()=={'reserve':3,'relay':3,'drop':1}
        snapshot('no-receipt')
        report('PASS missing receipt reported with no automatic POST or reservation')
        frame.locator('.messageInput:visible input[type=file]').first.set_input_files(
          {'name':'local.txt','mimeType':'text/plain','buffer':b'pending'})
        expect(frame.locator('.messageInput:visible .thumbnailItem')).to_have_count(1)
        assert page.context.request.delete(ORIGIN+'/chat/api/session',headers={'Origin':ORIGIN}).ok
        page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
        frame.get_by_text(re.compile('移除待上传文件')).first.wait_for()
        frame.locator('.studioReauthCard .primaryAction').click()
        page.wait_for_timeout(2700)
        expect(frame.locator('.messageInput:visible .thumbnailItem')).to_have_count(1)
        assert notices.count('stage:cheapbuddy:recover:projectId,type')==2
        assert len(calls)==5 and counts()=={'reserve':3,'relay':3,'drop':1}
        assert not errors
        snapshot('pending-file')
        report('PASS unuploaded file keeps page open until it can be reselected')
    except Exception:
        report('FAIL')
        if not frame.is_detached():
            print('path',urlsplit(frame.url).path,'session?', 'session=' in frame.url)
            print(frame.locator('body').inner_text()[-500:])
        print('parent',page.locator('body').inner_text()[:220])
        raise


if __name__=='__main__':
    with host() as tmp,sync_playwright() as p:
        browser=p.chromium.launch(headless=True)
        try:
            ctx=browser.new_context(viewport={'width':1366,'height':860},locale='zh-CN',service_workers='block',reduced_motion='reduce')
            ctx.route('**/*',lambda route:route.continue_() if urlsplit(route.request.url).hostname=='127.0.0.1' and urlsplit(route.request.url).port in (4890,4892) else route.abort())
            page=ctx.new_page()
            page.set_default_timeout(8500)
            verify(page,tmp)
        finally:
            browser.close()
