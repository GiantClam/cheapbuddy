"""Local fixture Studio. Uses browser paste/drop events and no production endpoints."""
import os
import re
import json
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect

base = 'http://127.0.0.1:4780'
out = Path('test-results/entry/boundaries')
out.mkdir(parents=True, exist_ok=True)
fmt = json.loads((out / 'formats.json').read_text())


def shot(page, name):
    page.screenshot(path=out/(name+'.png'), animations='disabled', caret='hide')
    print('captured', name, flush=True)
    if name!='diagnostic':
        page.frames[-1].locator('.el-message').last.wait_for(state='hidden')


def login(page):
    page.goto(base+'/chat/?lang=zh',wait_until='networkidle')
    page.locator('.entry-card a.button').click()
    page.locator('input[type=email]').fill('tester2@example.invalid')
    page.locator('input[type=password]').fill(os.environ['CB_ENTRY_FIXTURE_PASSWORD'])
    page.locator('.auth-modal button.full-width').click()
    page.locator('.group-picker select').first.select_option(index=1)
    page.locator('.group-picker button[type=submit]').click()
    page.locator('.workspace iframe').wait_for(timeout=25000)
    frame=page.locator('.workspace iframe').element_handle().content_frame()
    frame.wait_for_url('http://127.0.0.1:4782/**')
    frame.wait_for_load_state('networkidle')
    frame.locator('.home textarea').first.wait_for()
    return frame


def check(page, frame, section):
    home=section=='home'
    panel=frame.locator('.promptCard:visible' if home else '.messageInput:visible').first
    editor=panel.locator('textarea' if home else '[contenteditable=true]').first
    picker=panel.locator('input[type=file]').first
    cards=panel.locator('.attachmentList .thumbnailItem')
    prefix='A04-'+section+'-'
    editor.wait_for()
    attrs=picker.get_attribute('accept').split(',')
    assert all('.'+f['ext'] in attrs for f in fmt)
    print(section, len(fmt),'picker extensions present',flush=True)

    def remove():
        panel.locator('.removeAttachment').evaluate_all('buttons => buttons.reverse().forEach(button=>button.click())')
        expect(cards).to_have_count(0)

    def upload(name,size,mime='text/plain',mode='drop'):
        editor.evaluate("""(el,{name,size,mime,mode})=>{
          const dt=new DataTransfer();
          dt.items.add(new File([new Uint8Array(size).fill(97)],name,{type:mime}));
          el.dispatchEvent(mode==='drop'?new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:dt}):
            new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:dt}));
        }""",dict(name=name,size=size,mime=mime,mode=mode))

    def paste(value):
        editor.click()
        return editor.evaluate("""(editor,text)=>{
          const clipboardData=new DataTransfer();
          clipboardData.setData('text/plain',text);
          return !editor.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData}));
        }""",value)

    def toast(pattern):
        frame.locator('.el-message:visible').filter(has_text=re.compile(pattern)).last.wait_for()

    def value():
        return editor.input_value() if home else re.sub('[\u200b\ufeff\u2060]','',editor.text_content())

    def replace(text):
        if home:
            return editor.fill(text)
        editor.click()
        editor.press('ControlOrMeta+a')
        editor.press('Backspace')
        if text:
            page.keyboard.insert_text(text)
        assert value().strip()==text, (len(value()),repr(value()[:8]))

    replace('输入保留')
    upload('keep.txt', 16)
    expect(cards).to_have_count(1)
    upload('paste.txt', 24,mode='paste')
    expect(cards).to_have_count(2)
    upload('empty.txt',0)
    toast('附件不能为空')
    expect(cards).to_have_count(2)
    assert value().strip()=='输入保留'
    shot(page,prefix+'drag-paste')
    remove()
    replace('')
    paste('a'*2000)
    expect(cards).to_have_count(0)
    replace('')
    paste('\n'.join(['word']*30))
    expect(cards).to_have_count(0)
    replace('')
    assert paste('林'*2001)
    expect(cards).to_have_count(1)
    shot(page,prefix+'long-text')
    panel.locator('.restoreAttachment').first.evaluate('el=>el.click()')
    expect(cards).to_have_count(0)
    restored=value().strip()
    assert restored=='林'*2001, (len(restored), restored.count('林'), repr(restored[:8]), repr(restored[-8:]))
    replace('已编辑')
    assert paste('\n'.join(['word']*31))
    expect(cards).to_have_count(1)
    remove()
    assert paste('a'*100000)
    expect(cards).to_have_count(1)
    remove()
    assert paste('a'*100001)
    toast('100000')
    expect(cards).to_have_count(0)
    assert value().strip()=='已编辑'
    shot(page,prefix+'characters')
    upload('bytes.txt',400000)
    expect(cards).to_have_count(1)
    upload('too-many-bytes.txt',400001)
    toast('400000')
    expect(cards).to_have_count(1)
    shot(page,prefix+'bytes')
    remove()
    upload('data.csv',100*1024*1024,'text/csv')
    expect(cards).to_have_count(1)
    upload('too-many.csv',100*1024*1024+1,'text/csv')
    toast('附件不能为空')
    expect(cards).to_have_count(1)
    shot(page,prefix+'100MiB')
    remove()
    rows=[{'name':'part-'+str(i)+'.txt','mimeType':'text/plain','buffer':b'fixture'} for i in range(21)]
    picker.set_input_files(rows[:12])
    expect(cards).to_have_count(12)
    picker.set_input_files(rows[12:])
    toast('20 个附件')
    expect(cards).to_have_count(20)
    shot(page,prefix+'20-of-21')
    remove()
    replace('')
    rows=[{'name':'broken.txt','mimeType':'text/plain','buffer':bytes([0x80,0xff])},
          {'name':'readable.txt','mimeType':'text/plain','buffer':'可读内容'.encode('utf-16')}]
    picker.set_input_files(rows)
    expect(cards).to_have_count(2)
    panel.locator('.restoreAttachment').first.evaluate('el=>el.click()')
    toast('UTF-8')
    expect(cards).to_have_count(2)
    panel.locator('.removeAttachment').first.evaluate('el=>el.click()')
    panel.locator('.restoreAttachment').first.evaluate('el=>el.click()')
    expect(cards).to_have_count(0)
    assert value().strip()=='可读内容'
    shot(page,prefix+'utf16')
    replace('')
    print(section,'boundaries verified',flush=True)


def run(p):
    browser=p.chromium.launch(headless=True)
    ctx=browser.new_context(viewport={'width':1366,'height':800},locale='zh-CN',service_workers='block',reduced_motion='reduce')
    ctx.route('**/*',lambda route:route.continue_() if urlsplit(route.request.url).hostname=='127.0.0.1' else route.abort())
    page=ctx.new_page()
    page.set_default_timeout(7500)
    try:
        frame=login(page)
        check(page,frame,'home')
        frame.locator('.promptCard input[type=file]').first.set_input_files({
            'name':'only.txt','mimeType':'text/plain','buffer':'仅附件发送'.encode()})
        expect(frame.locator('.promptCard textarea').first).to_have_value('')
        shot(page,'A04-file-only')
        frame.locator('.sendButton').first.click()
        frame.get_by_text(re.compile('本地模型回执.*1')).first.wait_for(timeout=16000)
        frame.locator('.stopButton:visible').first.wait_for(state='hidden')
        shot(page,'A04-file-only-received')
        check(page,frame,'conversation')
        page.locator('.entry-header .text-button').click()
        page.locator('.entry-card h1').wait_for()
    except Exception:
        if not page.locator('input[type=password]').count():
            shot(page,'diagnostic')
        raise
    finally:
        browser.close()


if __name__ == '__main__':
    with sync_playwright() as p:
        run(p)
