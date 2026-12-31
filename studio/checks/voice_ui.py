"""Exercise Studio dictation without capturing audio or invoking an ASR service."""
import re
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect
from composer import login, shot

def verify(page):
    frame=login(page)
    turns=[]
    page.on('request',lambda req:turns.append(1) if urlsplit(req.url).path=='/api/agent' else None)
    prompt=frame.locator('.promptCard textarea').first
    button=frame.locator('.promptCard .voiceButton').first
    prompt.fill('前文后文')
    prompt.evaluate('el=>el.setSelectionRange(2,2)')
    button.click()
    frame.locator('.voiceTranscript:visible').first.wait_for()
    assert frame.evaluate('window.mockLanguage')=='zh-CN'
    shot(page,'A04-home-dictation')
    button.click()
    expect(prompt).to_have_value('前文测试听写后文')
    button.click()
    frame.locator('.voiceTranscript:visible').first.wait_for()
    page.keyboard.press('Escape')
    expect(button).to_have_attribute('aria-pressed','false')
    expect(prompt).to_have_value('前文测试听写后文')
    assert not turns
    shot(page,'A04-home-cancel')
    frame.locator('.sendButton').first.click()
    frame.get_by_text(re.compile('本地模型回执.*1')).first.wait_for(timeout=15500)
    frame.locator('.stopButton:visible').first.wait_for(state='hidden')
    panel=frame.locator('.messageInput:visible').first
    editor=panel.locator('[contenteditable=true]').first
    editor.click()
    page.keyboard.insert_text('草稿')
    voice=panel.locator('.voiceButton')
    voice.click()
    panel.locator('.voiceTranscript').wait_for()
    voice.click()
    expect(voice).to_have_attribute('aria-pressed','false')
    expect(editor).not_to_contain_text('测试听写')
    editor.hover()
    page.mouse.down()
    try:
        panel.locator('.voiceTranscript').wait_for()
        shot(page,'A04-conversation-dictation')
    finally:
        page.mouse.up()
    expect(editor).to_contain_text('测试听写')
    expect(editor).to_contain_text('草稿')
    assert turns==[1]
    shot(page,'A04-conversation-return')
    print('Synthetic transcript preview, cancel, caret insertion and long press passed. One explicit send only.', flush=True)
    page.locator('.entry-header .text-button').click()


with sync_playwright() as p:
    browser=p.chromium.launch(headless=True)
    ctx=browser.new_context(viewport={'width':1366,'height':800},locale='zh-CN',service_workers='block')
    ctx.route('**/*',lambda route:route.continue_() if urlsplit(route.request.url).hostname=='127.0.0.1' else route.abort())
    ctx.grant_permissions([],origin='http://127.0.0.1:4782')
    ctx.add_init_script("""
    if (location.port==='4782') {
      if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia=async()=>{throw new DOMException('Test denied','NotAllowedError')};
      window.SpeechRecognition = class {
        start(){
          window.mockLanguage=this.lang;
          setTimeout(()=>{
            this.onstart?.();
            this.onresult?.({results:[{0:{transcript:'测试听写'},isFinal:true}]});
          },20)
        }
        abort(){this.onend?.()}
        stop(){setTimeout(()=>this.onend?.(),20)}
      }
    }""")
    page=ctx.new_page()
    page.set_default_timeout(6000)
    try:
        verify(page)
    except Exception:
        if not page.locator('input[type=password]').count():
            shot(page,'voice-diagnostic')
        raise
    finally:
        browser.close()
