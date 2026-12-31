"""Test mixed review, queue modes and recovery using local simulated accounts."""
import io
import re
from urllib.parse import urlsplit, parse_qs
from PIL import Image
from playwright.sync_api import sync_playwright, expect
from composer import login, shot


def verify(page):
    frame=login(page)
    requests=[]

    def review(route):
        params=parse_qs(urlsplit(route.request.url).query)
        if params.get('reviewOnly')!=['true']:
            return route.continue_()
        requests.append(params['path'][0])
        route.fulfill(status=422,json={'code':422,'message':'本地模拟审核拒绝，请换一件文件。','data':{'code':'STUDIO_SAFETY_REVIEW'}})

    page.route('**/api/assets/save?**',review)
    prompt=frame.locator('.promptCard textarea').first
    prompt.fill('预检后保留的草稿')
    png=io.BytesIO()
    Image.new('RGB',(120,90),'green').save(png,'PNG')
    frame.locator('.promptCard input[type=file]').first.set_input_files([
        {'name':'stay.txt','mimeType':'text/plain','buffer':b'visible'},
        {'name':'blocked.png','mimeType':'image/png','buffer':png.getvalue()},
    ])
    frame.get_by_text('本地模拟审核拒绝，请换一件文件。').first.wait_for()
    expect(frame.locator('.promptCard .thumbnailItem')).to_have_count(1)
    expect(prompt).to_have_value('预检后保留的草稿')
    assert requests==['blocked.png']
    shot(page,'A04-review-rejection')
    frame.locator('.el-message-box__headerbtn:visible').first.click()
    frame.locator('.el-message-box:visible').first.wait_for(state='hidden')
    frame.locator('.promptCard .removeAttachment').first.evaluate('el=>el.click()')
    prompt.fill('独立排队验证')
    frame.locator('.sendButton').first.click()
    frame.get_by_text(re.compile('本地模型回执.*1')).first.wait_for(timeout=15500)
    frame.locator('.stopButton:visible').first.wait_for(state='hidden')

    editor=frame.locator('.messageInput:visible [contenteditable=true]').first
    def prepare(text):
        editor.click()
        page.keyboard.insert_text(text)

    def send(text):
        prepare(text)
        editor.press('Enter')

    send('显示运行中的队列选项')
    frame.locator('.studioQueueMode:visible').first.wait_for()
    frame.locator('.queueSteerNow').first.evaluate('radio=>radio.click()')
    expect(frame.locator('.messageInput:visible input[type=file]').first).to_be_disabled()
    shot(page,'A07-steer-mode')
    frame.locator('.queueFollowUp').first.evaluate('radio=>radio.click()')
    frame.locator('.messageInput:visible input[type=file]').first.evaluate("""picker=>{
        const dt=new DataTransfer();
        for(let i=0;i<5;i++)dt.items.add(new File(['hello'],'note-'+i+'.txt',{type:'text/plain'}));
        picker.files=dt.files;
        picker.dispatchEvent(new Event('change',{bubbles:true}));
    }""")
    frame.get_by_text('排队时最多添加 4 个附件。').first.wait_for()
    expect(frame.locator('.messageInput:visible .thumbnailItem')).to_have_count(0)
    shot(page,'A07-reject-five')
    frame.locator('.stopButton:visible').first.wait_for(state='hidden')
    send('继续本地队列文件验证')
    frame.locator('.studioQueueMode:visible').first.wait_for()
    frame.locator('.queueFollowUp').first.evaluate('radio=>radio.click()')
    frame.locator('.messageInput:visible input[type=file]').first.set_input_files([
        {'name':'input-'+str(i)+'.txt','mimeType':'text/plain','buffer':('note '+str(i)).encode()} for i in range(4)
    ])
    expect(frame.locator('.messageInput:visible .thumbnailItem')).to_have_count(4)
    send('排队后取回文件')
    row=frame.locator('.queueMessage').filter(has_text='排队后取回文件')
    row.wait_for()
    expect(row.locator('.queueFileName')).to_have_count(4)
    expect(row.locator('.queueSteer')).to_have_count(0)
    shot(page,'A07-four-queued')
    row.locator('[aria-label="编辑排队消息"]').click()
    row.wait_for(state='hidden')
    expect(frame.locator('.messageInput:visible .thumbnailItem')).to_have_count(4)
    expect(editor).to_contain_text('排队后取回文件')
    frame.locator('.stopButton:visible').first.wait_for(state='hidden')
    shot(page,'A07-restored-to-draft')
    page.locator('.entry-header .text-button').click()
    page.locator('.entry-card h1').wait_for()


with sync_playwright() as p:
    browser=p.chromium.launch(headless=True)
    ctx=browser.new_context(viewport={'width':1366,'height':800},locale='zh-CN',service_workers='block',reduced_motion='reduce')
    ctx.route('**/*',lambda route:route.continue_() if urlsplit(route.request.url).hostname=='127.0.0.1' else route.abort())
    page=ctx.new_page()
    page.set_default_timeout(6000)
    try:
        verify(page)
    except Exception:
        if not page.locator('input[type=password]').count():
            shot(page,'queue-diagnostic')
        raise
    finally:
        browser.close()
