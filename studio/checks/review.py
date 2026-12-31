"""Paired review of action states. Launched by isolated-host.py --context --review only."""
from pathlib import Path
from urllib.parse import urlsplit
import os,pwd,sys
sys.path.insert(0,str(Path(pwd.getpwuid(os.getuid()).pw_dir)/'Library/Python'/f'{sys.version_info.major}.{sys.version_info.minor}'/'lib/python/site-packages'))
from playwright.sync_api import sync_playwright,expect
from PIL import Image,ImageChops
import io,json,re

root=Path(__file__).resolve().parents[2]
tmp=Path.cwd().resolve()
assert tmp.parent==root/'test-results/entry/live' and tmp.name.startswith('run-')
auth=json.load(sys.stdin)
director='--director' in sys.argv
extra='--extra' in sys.argv
if extra and (tmp/'review-focus.json').is_file():
    chosen=json.loads((tmp/'review-focus.json').read_text())
    if chosen and all(actions==['damaged'] for actions in chosen.values()):extra=False
out=root/'test-results/entry'/('delegation' if director else 'extra' if extra else 'review')
scroll=(tmp/'capture-scroll').is_file()
if scroll:
    from scroll_review import generate
    out=out/'layout'
out.mkdir(exist_ok=True)
origins=['http://127.0.0.1:4871/','http://127.0.0.1:4872/']
sides=['fari','cheapbuddy']
rows=[]
blocked=[]
focus={}
if not director and (tmp/'review-focus.json').is_file():
    focus=json.loads((tmp/'review-focus.json').read_text())
    saved=json.loads((out/'index.json').read_text()) if (out/'index.json').exists() else dict(pairs=[],blocked=[])
    rows=saved['pairs']
    blocked=saved['blocked']
buf=io.BytesIO()
Image.new('RGB',(128,96),'#0c9273').save(buf,'PNG')
editor='.messageInput:visible [contenteditable=true]'
home='.promptCard textarea:visible'
reply='.messageList:visible .messageRow:not(.userMessage)'
user='.messageList:visible .messageRow.userMessage'

def publish():
    doc=dict(baseline="MedrixAI/farivideo b6094a6 + Toonflow 2112d7c",session='isolated local fixtures',pairs=rows,blocked=blocked)
    (out/'index.json').write_text(json.dumps(doc,ensure_ascii=False,indent=2))

def script(**opts):
    (tmp/'scripted').write_text(json.dumps(dict(name='review',**opts)))

def together(fn):
    for p in pages:fn(p)

def wait(selector,ms=4500):
    together(lambda p:p.locator(selector).first.wait_for(timeout=ms))

def click(selector):
    together(lambda p:p.locator(selector).first.click())

def capture(key,title,selector,proof,path='#/home',wait_ms=190):
    wait(selector)
    pages[1].wait_for_timeout(wait_ms)
    ident=key+'-'+case
    images=[]
    checks=[]
    for p,side in zip(pages,sides):
        p.evaluate('document.fonts.ready.then(()=>true)')
        checks.append(p.evaluate("""() => ({overflow:Math.max(0,document.documentElement.scrollWidth-innerWidth),
                lang:document.documentElement.lang,broken:[...document.images].filter(i=>i.offsetWidth&&i.complete&&!i.naturalWidth).length})"""))
        snap=p.screenshot(path=out/(ident+'-'+side+'.png'),animations='disabled',caret='hide',timeout=5200)
        images.append(Image.open(io.BytesIO(snap)).convert('RGB'))
    r,g,b=ImageChops.difference(*images).split()
    delta=ImageChops.lighter(r,ImageChops.lighter(g,b))
    delta.save(out/(ident+'-diff.png'))
    hist=delta.histogram()
    rows[:]=[row for row in rows if row['id']!=ident]
    rows.append(dict(id=ident,name=title,different=1-hist[0]/sum(hist),over32=sum(hist[33:])/sum(hist),
                     checks=checks,role='user',path=path,proof=proof))
    if scroll:rows[-1]['segments']=generate(pages,ident,out)
    print('paired',ident,flush=True)
    publish()

def message(key,title,selector,proof):
    capture(key,title,selector,proof,'#/p/:project/chat')

def submit(text):
    for p in pages:
        elem=p.locator(editor).first
        elem.click()
        p.keyboard.insert_text(text)
        elem.press('Enter')

def home_reset():
    for p,origin in zip(pages,origins):
        if not p.locator(home).count():p.goto(origin+'#/home',wait_until='domcontentloaded')
    wait(home,22500)
    for p in pages:
        buttons=p.locator('.promptCard .removeAttachment')
        for i in range(buttons.count()):
            buttons.first.evaluate('el=>el.click()')
            p.wait_for_timeout(95)
        expect(buttons).to_have_count(0)
        p.locator(home).first.fill('')

def voice():
    home_reset()
    for p in pages:
        el=p.locator(home).first
        el.fill('前文 后文' if lang=='zh' else 'Prefix suffix')
        el.evaluate('el=>el.setSelectionRange(2,2)')
    click('.promptCard .voiceButton')
    capture('V03-05','语音输入 · 听写预览','.voiceTranscript:visible','浏览器合成识别结果，未访问麦克风')
    click('.promptCard .voiceButton')
    for p in pages:expect(p.locator(home).first).to_have_value(re.compile('测试听写'),timeout=2000)
    capture('V03-06','语音输入 · 回填未发送',home,'核对输入框内的光标位置和文字')

def roles():
    home_reset()
    for p in pages:
        p.locator('.promptCard input[type=file]').first.set_input_files([
            dict(name='harbor.png',mimeType='image/png',buffer=buf.getvalue()),
            dict(name='shots.txt',mimeType='text/plain',buffer=b'Harbor, wide shot')])
        toggle=p.locator('.roleToggle[aria-expanded=false]:visible').first
        p.locator('.studioAssetRolesBar').first.wait_for()
        if toggle.count():toggle.click()
        select=p.locator('.assetRoleSelect:visible').first
        select.select_option('scene')
        assert select.input_value()=='scene'
    capture('V03-07','图片与文件 · 标注场景用途','.assetRoleSelect:visible','真实文件选择器设置 scene，显示选择结果')

def damaged():
    home_reset()
    for p in pages:
        p.locator(home).first.fill('保留草稿 · Keep draft')
        p.locator('.promptCard input[type=file]').first.set_input_files(
            dict(name='broken.txt',mimeType='text/plain',buffer=b'\x80\xff'))
        p.locator('.promptCard .restoreAttachment').first.evaluate('el=>el.click()')
    capture('V03-08','解析失败 · 无效文本编码','.el-message:visible','保留草稿，拒绝无效字节。目标按界面语言说明 UTF-8 与带 BOM 的 UTF-16。',wait_ms=470)
    assert pages[1].locator(home).first.input_value()=='保留草稿 · Keep draft'
    error=pages[1].locator('.el-message:visible').first.inner_text()
    assert ('Unable to read this text file' if case.startswith('en-') else '请将文件保存为 UTF-8') in error, error[:72]

def conversation():
    home_reset()
    script(reply='# Harbor plan\n\n| Shot | Lens |\n| --- | --- |\n| 01 | Wide |\n\n~~~js\nconst shots = 2\n~~~')
    together(lambda p:p.locator(home).first.fill('镜头计划 · Harbor plan'))
    click('.promptCard .sendButton')
    wait('.messageList pre:visible',15000)
    message('V05-03','Markdown · 表格与代码块','.messageList table:visible','同一合成 Markdown 答复，表格和代码均已渲染')
    together(lambda p:p.locator(user).first.hover())
    message('V02-10','历史消息 · 分支入口',user+' .messageActions','已显示复制、编辑、创建分支与删除操作')
    click(user+' .messageActions button:nth-child(2)')
    message('V05-04','编辑与取消 · 对重发影响的提示','.editingBanner:visible','比较原版编辑横幅与迁移后的重发影响说明')
    click('.editingBanner button')

def branch():
    together(lambda p:p.locator(reply).first.hover())
    click(reply+' .messageActions button:nth-last-child(2)')
    for p in pages:
        expect(p.locator('.chatThreadCount').first).to_have_text('2')
    click('.chatThreadBtn:visible')
    for p in pages:expect(p.locator('.threadList:visible li')).to_have_count(2)
    message('V02-11','已建分支 · 两个会话','.threadList:visible','创建新分支后验证会话数量变为 2')
    together(lambda p:p.locator('.threadList:visible li').first.hover())
    click('.threadList:visible .threadDelete:not(.threadRename)')
    for p in pages:
        expect(p.locator('.el-message-box:visible')).to_contain_text(re.compile('永久删除|Permanently delete',re.I))
    message('V02-12','会话删除 · 确认窗口','.el-message-box:visible','只打开删除预览，取消后保留项目数据')
    together(lambda p:p.keyboard.press('Escape'))
    together(lambda p:p.keyboard.press('Escape'))

def models():
    button='.messageInput:visible .modelButton:visible'
    auto='.agentModels:visible .autoChoice input'
    prefs='.agentModels:visible .autoPreferences'
    click(button)
    for p in pages:
        choice=p.locator(auto).first
        if not choice.is_checked():
            choice.evaluate('el=>el.click()')
            if not p.locator(auto).count():p.locator(button).first.click()
    click(prefs+' summary')
    for mode,key,name in [
        ('balanced','V04-04','自动选择 · 综合推荐'),
        ('economy','V04-05','自动选择 · 费用优先'),
        ('speed','V04-06','自动选择 · 速度优先')]:
        for p in pages:
            el=p.locator(prefs+' select').first
            el.select_option(mode)
            assert el.input_value()==mode
        message(key,name,prefs+' select','同组自动选模设置，对照原版和主站偏好的可选值 '+mode)
    for p in pages:
        picker=p.locator('.agentModels:visible .agentModelList button:visible')
        picker.filter(has=p.get_by_text('Local Test',exact=True)).first.evaluate('btn=>btn.click()')
        p.locator('.atlasSettingsButton:visible').first.wait_for()
    click('.atlasSettingsButton:visible')
    panel='.atlasSettings:visible'
    wait(panel)
    pages[0].wait_for_timeout(800)
    for mode,key,name in [('off','V04-07','手选模型 · 离线与采样参数'),('on','V04-08','手选模型 · 联网与采样参数')]:
        for p in pages:
            form=p.locator(panel).first
            form.locator('select').first.select_option(mode)
            form.locator('.atlasNumbers input').first.fill('0.3')
            p.wait_for_timeout(220)
            assert form.locator('select').first.input_value()==mode
            assert form.locator('.atlasNumbers input').first.input_value()=='0.3'
        message(key,name,panel,'手选 Local Test，核对联网状态 '+mode+' 与采样值 0.3。未发送外部请求')
    for p in pages:
        p.locator(panel).first.get_by_role('button',name=re.compile('应用|Apply',re.I)).first.click()
        p.locator('.atlasSettingsDot:visible').first.wait_for()
    message('V04-09','手选模型 · 已应用自定义参数','.atlasSettingsDot:visible','应用后设置标记可见，未请求供应商')

def question():
    script(steps=[dict(name='askUser',args=dict(title='Harbor',question='选择场景 / Pick a scene',options=['港口 / Harbor','山地 / Hills'],confirmBeforeSubmit=True))])
    submit('先确认场景 · Confirm the scene')
    message('V05-05','交互提问 · 等待选择','label.choice:visible','真实 askUser 工具，选项由本地模型替身提供')
    for p in pages:
        p.locator('label.choice:visible').first.click()
        submit_button=p.locator('button:visible').filter(has_text=re.compile('提交回答|Submit answer',re.I)).first
        if submit_button.is_visible():submit_button.click()
    together(lambda p:p.locator('.stopButton:visible').first.wait_for(state='hidden',timeout=9000))

def html():
    script(steps=[dict(name='write',args=dict(path='island.html',content='<!DOCTYPE html><html><meta charset="utf-8"><h1>Harbor</h1><p>Local harbor plan</p></html>'))])
    submit('制作网页 island.html · Create island.html')
    for p in pages:
        if not p.locator('iframe.htmlPreview:visible').count():
            p.locator('.messageList:visible button').filter(has_text='island.html').last.click(timeout=11000)
    message('V05-06','交付文件 · 独立 HTML 预览','iframe.htmlPreview:visible','本地 write 工具写入，预览位于沙箱 iframe')
    click('.htmlDocument [role=group] button:nth-child(2)')
    message('V05-07','交付文件 · HTML 源码','.htmlSource:visible','核对源码、下载和刷新入口')
    together(lambda p:p.keyboard.press('Escape'))

def queue():
    script(delay=2300)
    submit('描写潮汐 · Describe the tides')
    wait('.studioQueueMode:visible',8000)
    pages[0].wait_for_timeout(3900)
    message('V05-08','流式请求进行中与停止','.stopButton:visible','本地替身分块流运行中，显示思考状态和停止按钮')
    together(lambda p:p.locator('.queueFollowUp').first.evaluate('el=>el.click()'))
    together(lambda p:p.locator('.messageInput:visible input[type=file]').first.set_input_files(
        dict(name='next.txt',mimeType='text/plain',buffer=b'next shot')))
    wait('.messageInput:visible .thumbnailItem')
    submit('排队后取回 · Keep for later')
    message('V05-09','排队消息与附件','.queueFileName:visible','下一轮附带 next.txt，不混入执行中的轮次')
    click('.queueMessage button[aria-label*="编辑"]:visible,.queueMessage button[aria-label*="Edit"]:visible')
    wait('.messageInput:visible .thumbnailItem')
    click('.stopButton:visible')
    together(lambda p:p.locator('.stopButton:visible').first.wait_for(state='hidden'))
    message('V05-10','停止后保留取回的草稿','.messageInput:visible .thumbnailItem','恢复文件到输入框，停止当前轮次')

def exercise():
    for action in [voice,roles,damaged,conversation,branch,question,html,queue,models]:
        if focus and action.__name__ not in focus[case]:continue
        issue='interaction-'+action.__name__+'-'+case
        blocked[:]=[row for row in blocked if row['id']!=issue]
        try:action()
        except Exception as error:
            print('failed',case,action.__name__,str(error)[:280],flush=True)
            reason=(str(error) or type(error).__name__).splitlines()[0][:120]
            blocked.append(dict(id=issue,role='user',path='#/home',proof=reason,reason=reason))
            for p,side in zip(pages,sides):
                p.screenshot(path=out/(action.__name__+'-'+case+'-blocked-'+side+'.png'))
                p.keyboard.press('Escape')
            publish()
            if action==conversation:break

with sync_playwright() as play:
    browser=play.chromium.launch(channel='chrome',headless=True)
    for lang,width,height in [('zh',1366,900),('zh',390,844),('en',1366,900),('en',390,844)]:
        case=lang+'-'+str(width)
        if focus and case not in focus:continue
        pages=[]
        for i in range(2):
            ctx=browser.new_context(viewport=dict(width=width,height=height),locale='zh-CN' if lang=='zh' else 'en-US',service_workers='block')
            ctx.set_default_timeout(4000)
            ctx.route('**/*',lambda route:route.continue_() if urlsplit(route.request.url).netloc in ['127.0.0.1:4870','127.0.0.1:4871','127.0.0.1:4872'] else route.abort())
            ctx.grant_permissions([],origin=origins[i])
            ctx.add_init_script("""window.SpeechRecognition=class {
              start(){setTimeout(()=>{this.onstart?.();this.onresult?.({results:[{0:{transcript:'测试听写'},isFinal:true}]})},20)}
              abort(){this.onend?.()} stop(){setTimeout(()=>this.onend?.(),10)}
            }""")
            for cookie in (auth['app'] if i else [auth['raw']]):
                n,v=cookie.split('=',1)
                ctx.add_cookies([dict(name=n,value=v,domain='127.0.0.1',path='/chat/' if n=='cb_chat' else '/',httpOnly=True)])
            if i:assert ctx.request.get('http://127.0.0.1:4870/chat/studio/?lang='+lang,max_redirects=0).status==303
            pages.append(ctx.new_page())
        if director:
            from delegation_pair import exercise_delegate
            exercise_delegate(pages,origins,capture,case,rows,blocked,out,tmp,publish)
        elif extra:
            from extra_pairs import extra_states
            extra_states(globals())
        else:exercise()
        for p in pages:p.context.close()
        if (tmp/'one-layout').exists():break
    browser.close()
publish()
sys.exit(1 if blocked else 0)
