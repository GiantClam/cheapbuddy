"""Local end-to-end checks against studio/local.mjs --fixtures. Never accept third-party URLs."""
import io
import os
import re
import json
from collections import Counter
from pathlib import Path
from urllib.parse import urlsplit, parse_qs, urlencode

from PIL import Image
from playwright.sync_api import sync_playwright, expect

web = 'http://127.0.0.1:4780'
studio = 'http://127.0.0.1:4782'
out = Path('test-results/entry/conversation')
out.mkdir(parents=True, exist_ok=True)
traffic = Counter()
failures = Counter()
denied = set()
attachments = set()


def response(record):
    parsed = urlsplit(record.url)
    path = parsed.path
    if path == '/api/workspaces/files/read':
        params = parse_qs(parsed.query)
        if params.get('path', [''])[0].startswith('assets/chat/'):
            attachments.add(record.url)
    if path.startswith(('/api/', '/chat/api/')):
        traffic[(record.status, path)] += 1
    if record.status >= 400:
        failures[(record.status, path)] += 1


def local(route):
    url = urlsplit(route.request.url)
    if url.hostname == '127.0.0.1':
        return route.continue_()
    denied.add(url.hostname)
    return route.abort()


def shot(page, label):
    page.screenshot(path=out / (label + '.png'), animations='disabled', caret='hide')
    print('captured', label, flush=True)


def attach(page):
    page.locator('.workspace iframe').wait_for(timeout=25000)
    target = page.locator('.workspace iframe').element_handle().content_frame()
    target.wait_for_url(studio + '/**')
    target.wait_for_load_state('networkidle')
    return target


def open_session(browser, n, project=''):
    context = browser.new_context(viewport={'width': 1366, 'height': 800}, locale='zh-CN', service_workers='block')
    context.route('**/*', local)
    context.grant_permissions([], origin=studio)
    # Browser ASR is vendor-operated. Inject only its not-allowed event, never an audio source.
    context.add_init_script("""
      if (location.port === '4782') {
        window.SpeechRecognition = class {
          start() { setTimeout(() => { this.onerror?.({error:'not-allowed'}); this.onend?.() }, 25) }
          stop() { this.onend?.() }
          abort() { this.onend?.() }
        }
      }
    """)
    page = context.new_page()
    page.on('response', response)
    page.set_default_timeout(8500)
    page.goto(web + '/chat/?lang=zh' + ('&project=' + project if project else ''), wait_until='networkidle')
    page.locator('.entry-card a.button').click()
    page.locator('input[type=email]').fill('tester' + str(n) + '@example.invalid')
    page.locator('input[type=password]').fill(os.environ['CB_ENTRY_FIXTURE_PASSWORD'])
    page.locator('.auth-modal button.full-width').click()
    page.locator('.group-picker select').first.select_option(index=1)
    with page.expect_response(lambda x: x.url == web + '/chat/api/group') as selected:
        page.locator('.group-picker button[type=submit]').click()
    assert selected.value.ok
    assert selected.value.json()['keyId'] == n
    return page, attach(page)


def send(page, frame, message):
    editor = frame.locator('[contenteditable=true]:visible').first
    editor.click()
    page.keyboard.insert_text(message)
    editor.press('Enter')


def complete(frame, number):
    frame.locator('.messageList:visible p:visible').filter(
        has_text=re.compile('本地模型回执.*' + str(number))
    ).first.wait_for()
    frame.locator('.stopButton:visible').first.wait_for(state='hidden')


def first_message(frame):
    # The original message list virtualizes rows outside the viewport.
    viewport = frame.locator('.messageList:visible').first
    viewport.wait_for()
    viewport.evaluate('list => list.scrollTo({top:0,behavior:"instant"})')


def probe(frame, url):
    assert url.startswith(studio + '/api/')
    return frame.evaluate("""async target => (await fetch(target, {
        headers:{'x-toonflow-workspace':'1'}, cache:'no-store'})).status""", url)


def remove_own_test_thread(page, frame, project, session):
    # Only delete the synthetic thread just created by this run. Never select a different one by position.
    assert 'session=' + session in frame.url
    directory = frame.evaluate("""async project => (await (await fetch('/api/faristudio/project?id=' + project,
        {headers:{'x-toonflow-workspace':'1'}})).json()).data.directory""", project)
    own = {link for link in attachments if parse_qs(urlsplit(link).query)['directory'][0] == directory}
    assert {'.txt', '.png'} <= {Path(parse_qs(urlsplit(link).query)['path'][0]).suffix for link in own}
    file_url = next(url for url in own if '.txt' in url)
    session_url = studio + '/api/agent/get?' + urlencode({'directory': directory, 'sessionFile': session})
    assert probe(frame, session_url) == 200
    assert probe(frame, file_url) == 200

    def preview():
        if not frame.locator('.chatThreadPopover').is_visible():
            frame.locator('.chatThreadTrigger').first.click()
        row = frame.locator('.threadList li').filter(has=frame.locator('.threadRow[aria-current=page]'))
        assert '松林记录' in row.inner_text()
        row.hover()
        row.get_by_role('button', name='删除对话', exact=True).click()
        dialog = frame.locator('.el-message-box:visible')
        dialog.get_by_text('删除对话？', exact=True).wait_for()
        return dialog

    confirmation = preview()
    shot(page, 'A03-delete-preview')
    confirmation.get_by_role('button', name='取消', exact=True).click()
    confirmation.wait_for(state='hidden')
    assert probe(frame, session_url) == 200 and probe(frame, file_url) == 200
    assert not traffic[(200, '/api/faristudio/sessionDelete')]
    shot(page, 'A03-delete-cancelled')
    confirmation = preview()
    with page.expect_response(lambda x: x.url == studio + '/api/faristudio/sessionDelete') as removed:
        confirmation.get_by_role('button', name='删除对话', exact=True).click()
    assert removed.value.ok, removed.value.status
    frame.get_by_text('对话及其作品已删除。').wait_for()
    shot(page, 'A03-deleted')
    statuses = sorted(probe(frame, link) for link in own)
    history_status = probe(frame, session_url)
    print('After removal, old history and attachment status:', history_status, statuses, flush=True)
    assert history_status == 404 and all(status == 404 for status in statuses)


def check(browser):
    page, frame = open_session(browser, 1)
    editor = frame.locator('.home textarea').first
    greeting = '松林记录 · 归纳附件中的三个主题'
    editor.fill(greeting)
    frame.locator('.voiceButton').first.click()
    frame.get_by_text(re.compile('麦克风权限未获允许')).first.wait_for()
    expect(editor).to_have_value(greeting)
    shot(page, 'A04-voice-denied')
    frame.locator('.el-message').last.wait_for(state='hidden')
    upload = frame.locator('input[type=file]').first
    upload.set_input_files({'name':'empty.txt','buffer':b'', 'mimeType':'text/plain'})
    frame.get_by_text(re.compile('附件不能为空')).first.wait_for()
    expect(editor).to_have_value(greeting)
    assert 'empty.txt' not in frame.locator('.home').inner_text()
    shot(page, 'A04-empty-rejected')
    png = io.BytesIO()
    Image.new('RGB', (150, 90), (41, 182, 135)).save(png, 'PNG')
    document = '森林记录：薄荷绿、浅蓝和米色三种配色。'
    img = {'name':'mint.png','mimeType':'image/png','buffer':png.getvalue()}
    txt = {'name':'memo.txt','mimeType':'text/plain','buffer':document.encode()}
    upload.set_input_files([txt, img])
    frame.get_by_text(re.compile('1 张图.*1 份文档')).first.wait_for()
    expect(frame.locator('.sendButton').first).to_be_enabled()
    frame.locator('.el-message').last.wait_for(state='hidden')
    shot(page, 'A04-mixed')
    frame.locator('.sendButton').first.dblclick()
    complete(frame, 1)
    project = frame.url.split('/p/')[1].split('/')[0]
    session = frame.url.split('session=')[1]
    assert traffic[(200, '/api/workspaces/create')] == 1
    assert traffic[(200, '/api/workspaces/files/write')] == 2
    assert traffic[(200, '/api/agent')] == 1
    shot(page, 'A04-mixed-sent')
    send(page, frame, '同一项目内的第二轮')
    complete(frame, 2)
    shot(page, 'A02-follow-up')
    with page.expect_response(lambda r: r.url.split('?')[0] == studio + '/api/agent'
                              and r.request.method == 'POST') as streaming:
        send(page, frame, '这一轮主动停止')
    assert streaming.value.ok, streaming.value.status
    frame.locator('.messageList:visible').get_by_text('这一轮主动停止', exact=True).first.wait_for()
    with page.expect_response(lambda r: r.url.split('?')[0] == studio + '/api/agent/stop'
                              and r.request.method == 'POST') as stopped:
        frame.locator('.stopButton:visible').first.click()
    assert stopped.value.status == 200, stopped.value.status
    frame.get_by_text('已停止生成').first.wait_for()
    assert traffic[(200, '/api/agent/stop')] == 1
    shot(page, 'A07-stop')
    send(page, frame, '队列前一轮')
    frame.locator('.stopButton:visible').first.wait_for()
    send(page, frame, '排到下一轮的测试消息')
    frame.locator('.messageList:visible').get_by_text('排到下一轮的测试消息', exact=True).first.wait_for()
    frame.locator('.messageList:visible').get_by_text('排到下一轮的测试消息', exact=True).first.scroll_into_view_if_needed()
    complete(frame, 5)
    shot(page, 'A07-next-turn')
    page.reload(wait_until='networkidle')
    frame = attach(page)
    frame.locator('.recentProjectRow button').filter(has_text='松林记录').first.click()
    first_message(frame)
    frame.locator('.messageList').get_by_text(greeting, exact=True).first.wait_for()
    assert session in frame.url
    frame.locator('.chatThreadTrigger').first.click()
    frame.locator('.chatThreadPopover input').first.fill('松林记录')
    result = frame.locator('.threadRow').filter(has_text=greeting).first
    result.wait_for()
    expect(result.locator('.threadName')).to_have_text(greeting)
    expect(result).to_have_attribute('title', greeting)
    shot(page, 'A02-search')
    page.keyboard.press('Escape')
    frame.locator('.chatNewThreadBtn').click()
    send(page, frame, '另一条会话中的独立内容')
    complete(frame, 1)
    assert project in frame.url and session not in frame.url
    assert 'memo.txt' not in frame.locator('.messageList').first.inner_text()
    frame.locator('.chatThreadTrigger').first.click()
    frame.locator('.threadRow').filter(has_text='松林记录').first.click()
    frame.wait_for_url('**/*session=' + session)
    first_message(frame)
    frame.locator('.textAttachmentButton:visible').first.wait_for()
    shot(page, 'A02-restored')
    second, other_frame = open_session(browser, 1, project)
    assert project in other_frame.url
    if session not in other_frame.url:
        other_frame.locator('.chatThreadTrigger').first.click()
        other_frame.locator('.threadRow').filter(has_text='松林记录').first.click()
    other_frame.wait_for_url('**/*session=' + session)
    first_message(other_frame)
    other_frame.locator('.textAttachmentButton:visible').first.click()
    other_frame.get_by_text(document, exact=True).first.wait_for()
    shot(second, 'A03-other-browser')
    guest, isolated = open_session(browser, 2, project)
    assert project not in isolated.url and '/home' in isolated.url
    assert '松林记录' not in isolated.locator('body').inner_text()
    denied_status = isolated.evaluate("""async id => (await fetch('/api/faristudio/project?id=' + id,
        {headers:{'x-toonflow-workspace':'1'}})).status""", project)
    assert denied_status in [403, 404]
    assert {'.txt', '.png'} <= {Path(parse_qs(urlsplit(link).query)['path'][0]).suffix for link in attachments}
    assert all(probe(isolated, link) in [403, 404] for link in attachments.copy())
    shot(guest, 'A02-other-account')
    print('Foreign project request refused:', denied_status, flush=True)
    remove_own_test_thread(page, frame, project, session)
    for window in [guest, second, page]:
        window.locator('.entry-header .text-button').click()
        window.locator('.entry-card h1').wait_for()
        window.context.close()


with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    try:
        check(browser)
    except Exception:
        for idx, ctx in enumerate(browser.contexts):
            for tab in ctx.pages:
                if not tab.locator('input[type=password]').count():
                    shot(tab, 'troubleshoot-' + str(idx))
        raise
    finally:
        browser.close()
        (out / 'requests.json').write_text(json.dumps({
            'responses': {str(code) + ' ' + path:n for (code,path),n in sorted(traffic.items())},
            'errors': {str(code) + ' ' + path:n for (code,path),n in sorted(failures.items())},
            'outsideHostsBlocked':len(denied),
        }, indent=2) + '\n')
