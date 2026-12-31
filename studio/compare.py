"""Paired screenshots on two loopback origins using the same local account. No login data in output."""
import html, io, json, re, sys
from pathlib import Path
from urllib.parse import urlsplit
from PIL import Image, ImageChops, ImageOps
from playwright.sync_api import sync_playwright

recheck=Path('.local/scroll-review')
layout=recheck.is_file()
if layout:
    recheck.unlink()
    from checks.scroll_review import generate,manifest,root as layout_root
    if (layout_root/'audit.json').is_file():
        manifest.update(json.loads((layout_root/'audit.json').read_text()))
showcase=Path('.local/showcase-review').is_file()
if showcase:
    Path('.local/showcase-review').unlink()
    from checks.scroll_review import generate
out = Path("test-results/studio/showcase" if showcase else ("test-results/studio/layout-main" if layout else "test-results/studio/screens"))
out.mkdir(parents=True, exist_ok=True)
auth = json.load(sys.stdin)
sides = ("fari", "cheapbuddy")
remix_check=Path('.local/test-remix')
if remix_check.is_file():
    import runpy
    remix_check.unlink()
    sys.path.insert(0,str(Path('studio/remix').resolve()))
    runpy.run_path('studio/remix/entry.py',init_globals={'grants':auth})
    sys.exit(0)
reference=Path('.local/test-reference')
if reference.is_file():
    import runpy
    options=json.loads(reference.read_text())
    reference.unlink()
    sys.path.insert(0,str(Path('studio/checks').resolve()))
    script='site-player.py' if options.get('fullExamples') else ('template-entry.py' if options.get('entry') else 'paired-reference.py')
    if options.get('originals39'):script='originals39-player.py'
    runpy.run_path('studio/checks/'+script,run_name='__main__',init_globals={'grants':auth,'options':options})
    sys.exit(0)
catalog=Path('.local/test-catalog')
if catalog.is_file():
    import runpy
    options=json.loads(catalog.read_text())
    catalog.unlink()
    runpy.run_path('studio/checks/template-dialogs.py',init_globals={'grants':auth,'options':options})
    sys.exit(0)
samples=Path('.local/test-samples')
if samples.is_file():
    import runpy
    options=json.loads(samples.read_text() or '{}')
    samples.unlink()
    runpy.run_path('studio/checks/verify-samples.py',init_globals={
        'grants':auth,'launch_port':4780,'languages':options.get('languages',['zh','en']),'fresh':options.get('fresh',False),'changed':options.get('changed',[])})
    sys.exit(0)
dispatch=Path('.local/test-picker')
if dispatch.is_file():
    import asyncio,runpy
    maximum=int(dispatch.read_text().strip() or 578)
    dispatch.unlink()
    asyncio.run(runpy.run_path('studio/checks/template-picker.py')['review'](auth, maximum))
    sys.exit(0)
rows, failures = [], []
# A focused replay uses a fresh project in each language. It retains the other
# tested states. The parent only passes credentials to this script on stdin.
label_marker=Path('.local/retest-labels')
labels_only=label_marker.is_file()
if labels_only:
    label_marker.unlink()
    previous=json.loads((out/'index.json').read_text())
    only=('V02-01-','V07-04-','V02-03-','V09-01-')
    rows=[r for r in previous['pairs'] if not r['id'].startswith(only)]
    failures=[r for r in previous['blocked'] if not r['id'].startswith(only)]
marker = Path('.local/retest-threads')
threads_only = marker.is_file()
focus_marker=Path('.local/retest-tools')
tools_only=focus_marker.is_file()
panels=Path('.local/retest-panels')
panels_only=panels.is_file()
if panels_only:
    panels.unlink()
    previous=json.loads((out/'index.json').read_text())
    only=('V03-03-','V09-01-','V06-')
    if layout:only+=tuple('V08-0'+str(n)+'-' for n in range(1,9))+tuple('V07-'+str(n)+'-' for n in range(10,21))
    rows=[r for r in previous['pairs'] if not r['id'].startswith(only)]
    failures=[r for r in previous['blocked'] if not r['id'].startswith(only)]
if tools_only:
    focus_marker.unlink()
    previous=json.loads((out/'index.json').read_text())
    def included(key):
        return key.startswith(('V08-0','V07-1','V07-20')) and not key.startswith('V08-09')
    rows=[r for r in previous['pairs'] if not included(r['id'])]
    failures=[r for r in previous['blocked'] if not included(r['id'])]
if threads_only:
    marker.unlink()
    previous=json.loads((out/'index.json').read_text())
    rows=[r for r in previous['pairs'] if not r['id'].startswith(('V02-05-','V02-09-'))]
    failures=[r for r in previous['blocked'] if not r['id'].startswith(('V02-05-','V02-09-'))]
origins = ["http://127.0.0.1:4781/", "http://127.0.0.1:4782/"]
home = ".promptCard textarea:visible"
chat = ".studioMessage .actions .el-button"
nav = ".globalRailNav button.sidebarItem"
sample = "写一份两镜头的拍摄计划。 / Plan a two-shot sequence."


def publish():
    report = {"baseline": "MedrixAI/farivideo b6094a6 + Toonflow 2112d7c", "session": "isolated local fixtures", "pairs": rows, "blocked": failures}
    (out/"index.json").write_text(json.dumps(report, indent=2, ensure_ascii=False))
    parts = ['<!doctype html><meta charset=utf-8><title>工作台逐屏对比</title><style>body{background:#f5f5f5;color:#252527;font:16px system-ui;margin:3%}section{display:flex;gap:1%}a{flex:1;text-decoration:none;color:#1160af}img{display:block;max-width:100%;max-height:75vh;margin:1em auto}h2{margin-top:2em;border-top:1px solid #ccc;padding-top:1em;font-size:1.15em}</style><h1>工作台逐屏对比</h1>',
             f'<p>本地编译的 Fari 与 CheapBuddy 同账号、同尺寸。共 {len(rows)} 对，执行受阻 {len(failures)} 项。点击放大。</p>',
             '<p>差异图取 RGB 各通道绝对差的最大值，黑色代表一致。品牌、导航、余额、横幅和动态内容也计入，差异比例不等于通过率。图片仅说明可见状态，功能验证另计。</p>']
    for f in failures:
        parts.append('<p>受阻 '+html.escape(str(f))+'</p>')
    for r in sorted(rows, key=lambda x:x["id"]):
        parts.append(f'<h2 id="{r["id"]}">{r["id"]} · {r["name"]} · 差异 {r["different"]:.2%}</h2><section>')
        for side, name in zip((*sides,"diff"), ("Fari 原界面", "CheapBuddy", "像素差异")):
            path = r["id"]+"-"+side+".png"
            parts.append(f'<a href="{path}">{name}<img loading=lazy src="{path}"></a>')
        parts.append('</section>')
    (out/"index.html").write_text("\n".join(parts))


def capture(key, name):
    ident = key + "-" + case
    shots, checks = [], []
    for p, side in zip(pages, sides):
        p.evaluate("document.fonts.ready.then(()=>true)")
        checks.append(p.evaluate("""() => ({overflow:Math.max(0,document.documentElement.scrollWidth-innerWidth),
                    lang:document.documentElement.lang,
                    broken:[...document.images].filter(i=>i.offsetWidth && i.complete && !i.naturalWidth).length})"""))
        data = p.screenshot(path=str(out/(ident+"-"+side+".png")),animations="disabled",timeout=6500)
        shots.append(Image.open(io.BytesIO(data)).convert("RGB"))
    diff = ImageChops.difference(*shots)
    a,b,c = diff.split()
    d = ImageChops.lighter(a,ImageChops.lighter(b,c))
    d.save(out/(ident+"-diff.png"))
    hist = d.histogram()
    rows.append(dict(id=ident,name=name, different=1-hist[0]/sum(hist),over32=sum(hist[33:])/sum(hist),checks=checks))
    if layout:
        rows[-1]['segments']=generate(pages,ident)
    if showcase:
        rows[-1]['segments']=generate(pages,ident,out)
        rows[-1]['proof']='两侧均从本机固定版本加载同一推荐视频。验证播放进度后定格 1.5 秒。目标端提醒先核对分组和报价。'
        rows[-1]['playback']=played.copy()
    print(ident,round(rows[-1]['different'],3),flush=True)
    publish()


def visit(route, wait_for):
    for p,base in zip(pages,origins):
        p.goto(base+route,wait_until="domcontentloaded")
    for p in pages:
        p.locator(wait_for).first.wait_for(state='visible',timeout=12000)
    pages[1].wait_for_timeout(500)


def step(key, name, action, wait=480):
    try:
        for p in pages:
            action(p)
        pages[1].wait_for_timeout(wait)
        capture(key,name)
    except Exception as e:
        for i,p in enumerate(pages):
            p.screenshot(path=str(out/(key+"-"+case+"-blocked-"+sides[i]+".png")))
        fail(key,e)
        return False
    return True


def fail(key, e):
    why = re.sub(r'https?://\S+', '[local]', str(e).splitlines()[0][:130])
    failures.append(dict(id=key+"-"+case,reason=why))
    print("blocked", failures[-1],flush=True)
    publish()


def click(selector, n=0):
    return lambda p: p.locator(selector).nth(n).click()


def drawer(p):
    if width < 650 and not p.locator("#homeSidebar.drawerOpen").count():
        p.locator('button[aria-controls=homeSidebar]:visible:not(.globalRailToggle)').first.click()
        p.wait_for_timeout(270)


def reset():
    for p in pages:
        p.keyboard.press("Escape")
        p.reload(wait_until='domcontentloaded')
    for p in pages:
        p.locator(home).first.wait_for(timeout=11000)


def rename_dialog():
    # The upstream thread picker lacks the shortcut. Keep it open on the
    # reference side as the context for the target-only rename dialog.
    target=pages[1]
    target.locator('.threadRename').first.click(timeout=4500)
    target.locator('.el-message-box input').first.wait_for(timeout=4500)
    target.wait_for_timeout(500)
    capture('V02-09','新增 · 会话重命名与保存提示')
    target.keyboard.press('Escape')


played={}
def check_clip(p,clip):
    selector='dialog.studioTemplatePreview[open] video'
    p.wait_for_function("""sel=>{
        const v=document.querySelector(sel)
        return v&&v.videoWidth>0&&v.controls&&v.readyState>=2&&v.currentTime>0.06
    }""",arg=selector,timeout=7000)
    video=p.locator(selector).first
    metadata=video.evaluate("""v=>{
        const url=new URL(v.currentSrc)
        const playback={url:url.pathname,local:url.origin===location.origin,progress:v.currentTime,width:v.videoWidth,height:v.videoHeight,duration:v.duration}
        v.pause();v.currentTime=1.5
        return playback
    }""")
    assert metadata['local'] and metadata['url']=='/assets/fari-showcase/'+clip+'.mp4',metadata
    p.wait_for_function("""sel=>{
        const v=document.querySelector(sel)
        return !v.seeking&&v.readyState>=2&&Math.abs(v.currentTime-1.5)<.03
    }""",arg=selector,timeout=6000)
    played[sides[pages.index(p)]]=metadata

def exercise():
    visit("#/home",home)
    if showcase:
        for p in pages:p.locator(".showcaseCard").first.wait_for()
        cards=[[b.get_attribute("data-clip") for b in p.locator(".showcaseCard").all()] for p in pages]
        assert cards[0]==cards[1] and len(cards[1])==8
        for i,clip in enumerate(cards[0]):
            key='V07-'+str(37+i)
            try:
                for p in pages:
                    btn=p.locator(".showcaseCard").nth(i)
                    btn.scroll_into_view_if_needed()
                    btn.click(timeout=3500)
                    p.locator('dialog.studioTemplatePreview[open] .previewContent h2').wait_for(timeout=5200)
                    check_clip(p,clip)
                assert not pages[1].locator('dialog[open] .cb-poster').count()
                assert all(played['fari'][field]==played['cheapbuddy'][field] for field in ('width','height','duration','url'))
                pages[1].wait_for_timeout(350)
                capture(key,'推荐模板播放 · '+clip)
            except Exception as e:fail(key,e)
            finally:
                for p in pages:p.keyboard.press("Escape")
                pages[1].wait_for_timeout(300)
        return
    if panels_only:
        if layout:toolbar()
        for i,key,title in [(4,'V03-03','素材库'),(3,'V09-01','工作台内技能市场')]:
            step(key,title,lambda p:(drawer(p),click(nav,i)(p)),900)
            visit('#/home',home)
        start_chat()
        return
    if threads_only:
        target=pages[1]
        target.locator(home).first.fill(sample)
        target.locator(".promptCard .sendButton").click()
        target.locator(chat).first.wait_for(timeout=18000)
        target.get_by_text("Local Studio",exact=True).last.wait_for(timeout=10000)
        route="#"+urlsplit(target.url).fragment
        if not route.startswith('#/p/') or '/chat' not in route:
            raise RuntimeError('Unexpected project route')
        visit(route,chat)
        if step('V02-05','项目内会话选择',click('.chatThreadBtn:visible'),800):
            rename_dialog()
        return
    if tools_only:
        toolbar()
        return
    capture('V02-01','工作台首页')
    def preview_example(p):
        card=p.locator('.showcaseCard').first
        card.hover()
        card.click()
        p.locator('dialog.studioTemplatePreview[open] .previewContent h2').first.wait_for(timeout=5500)
        check_clip(p,card.get_attribute('data-clip'))
    step('V07-04','示例介绍与本机原片播放',preview_example,980)
    reset()
    if labels_only:
        step('V02-03','全局搜索',lambda p:(drawer(p),click('.globalSearchTrigger')(p)),920)
        reset()
        step('V09-01','工作台内技能市场',lambda p:(drawer(p),click(nav,3)(p)),1090)
        return
    step('V02-06','工作台项目切换',click('.fari-studio-project-picker summary:visible'))
    reset()
    if width < 650:
        step('V02-02','窄屏导航',drawer)
    step('V02-03','全局搜索',lambda p:(drawer(p),click('.globalSearchTrigger')(p)))
    reset()
    toolbar()
    conversation()


def toolbar():
    for key,title,sel in [('V04-01','模型选择与自动推荐','.modelButton.studioModelButton'),
                          ('V08-01','对话工具选择器','button.composerTools'),
                          ('V03-01','添加附件入口','.attachmentButton')]:
        if (tools_only or layout and panels_only) and key!='V08-01':continue
        if key=='V03-01':
            step(key,'图片预览待发送',lambda p:p.locator('.promptCard input[type=file]').first.set_input_files(
                 dict(name='colors.png',mimeType='image/png',buffer=preview)))
        else:
            def popover(p):
                trigger=p.locator(sel+':visible').first
                trigger.evaluate('b=>b.scrollIntoView({block:"center",behavior:"instant"})')
                p.wait_for_timeout(400)
                trigger.click()
                if key=='V08-01':
                    p.locator('.composerPanel [data-action="skills"]:visible').first.wait_for(timeout=2000)
            step(key,title,popover)
            if key=='V08-01':
                def skills(p):
                    click('.composerPanel [data-action="skills"]:visible')(p)
                    p.locator('.chatToolsPanel .toolTabs:visible').first.wait_for()
                    panel=p.locator('.chatToolsPanel:visible').first
                    loading=panel.locator('.toolStatus').filter(has_text=re.compile('正在读取工具|Loading tools'))
                    loading.wait_for(state='hidden',timeout=30000)
                    assert not panel.locator('[role=alert]:visible').count(), 'The tool catalog did not load'
                if step('V08-02','技能与连接器 · 官方技能',skills,720):
                    for idx,label in [(2,'我的购买'),(4,'我的技能'),(3,'扩展与 MCP'),(0,'视频模板')]:
                        step('V08-0'+str(3+idx),'技能与连接器 · '+label,click('.chatToolsPanel .toolTabs:visible button',idx))
                    for index,family in enumerate(('Opuscar','Stick','MG','Anidoodle','OpenMotion','Anatomy','Newsdoc','Vox','Factory','Ecom','Science3D')):
                        def choose_family(p):
                            click('.chatToolsPanel:visible .toolRows button.toolRow',index)(p)
                            p.locator('.chatToolsPanel:visible .familyBack').first.wait_for(timeout=2200)
                        if step('V07-'+str(10+index),'模板选择 · '+family,choose_family,260):
                            for p in pages:click('.chatToolsPanel:visible .familyBack')(p)
                        else:break
                    def absent(p):
                        p.locator('.chatToolsPanel:visible input').first.fill('not-in-this-library')
                        p.locator('.toolStatus:visible').first.wait_for(timeout=2500)
                    step('V08-08','技能检索 · 未找到',absent)
            if key=='V04-01':
                def search(p):
                    click('.moreModels:visible')(p)
                    p.locator('.otherSearch:visible').first.fill('demo2')
                step('V04-03','同组模型搜索',search)
        reset()


def conversation():
    def upload(p):
        p.locator('.promptCard input[type=file]').first.set_input_files(
            dict(name="script.txt", mimeType="text/plain", buffer=sample.encode()))
        p.locator(home).first.fill(sample)
        p.get_by_text('script.txt',exact=False).first.wait_for(timeout=4000)
    step('V03-02','文本与文档组合输入',upload,850)
    reset()
    for i,key,name in [(1,'V02-04','项目列表'),(4,'V03-03','素材库'),(5,'V07-01','创作记录'),(6,'V07-02','白模预演'),(3,'V09-01','工作台内技能市场')]:
        step(key,name,lambda p:(drawer(p),click(nav,i)(p)),740)
        visit("#/home",home)
    start_chat()


def start_chat():
    target=pages[1]
    target.locator(home).first.fill(sample)
    target.locator(".promptCard .sendButton").click()
    target.locator(chat).first.wait_for(timeout=18000)
    target.get_by_text("Local Studio",exact=True).last.wait_for(timeout=10000)
    route="#"+urlsplit(target.url).fragment
    if not route.startswith("#/p/") or '/chat' not in route:
        raise RuntimeError("Unexpected project route")
    visit(route,chat)
    if panels_only:
        actions(route)
        return
    capture("V05-01","已完成消息与操作")
    for k,name,match in [
        ('V07-05','项目分镜','项目分镜|Project storyboard'),
        ('V08-09','项目技能中心','技能中心|Skill Hub'),
        ('V08-10','项目 MCP 连接','MCP'),
        ('V08-11','项目 A2A 入口','A2A'),
        ('V08-12','远端团队配置','项目远端团队|Project remote teams'),
        ('V08-13','账号扩展管理','管理技能与扩展|Manage skills and extensions')]:
        def open_project(p):
            click('.conversationGroup summary:visible')(p)
            p.locator('.conversationGroup .projectActions:visible button').filter(has_text=re.compile(match,re.I)).first.click(timeout=2600)
            p.locator('dialog.studioStoryboard[open] .boardTools:visible' if k=='V07-05' else '[role=dialog]:visible').first.wait_for(timeout=4000)
        step(k,name,open_project,730)
        for p in pages:
            p.keyboard.press('Escape')
            p.wait_for_timeout(350)
            if p.locator('dialog[open]:visible,[role=dialog]:visible,.conversationGroup[open]').count():
                p.reload(wait_until='domcontentloaded')
                p.locator(chat).first.wait_for()
    def schedule(p):
        editor=p.locator('.messageInput:visible [contenteditable=true]').first
        editor.fill('/timer')
        editor.press('Enter')
        p.locator('.automationContent:visible').first.wait_for(timeout=3500)
    step('V08-14','自动化 · 定时任务与费用上限',schedule,740)
    for p in pages:
        p.keyboard.press('Escape')
        p.reload(wait_until='domcontentloaded')
    visit(route,chat)
    def add_file(p):
        p.locator('.messageInput:visible input[type=file][multiple]').first.set_input_files(
            dict(name='note.txt',mimeType='text/plain',buffer=b'Project notes'))
        p.get_by_text('note.txt',exact=False).first.wait_for(timeout=4000)
    step("V03-04","会话编辑器附加文档",add_file,900)
    actions(route)


def actions(route):
    for key,title,selector in [('V04-02','会话内模型与参数','.studioModelButton:visible'),
                               ('V02-05','项目内会话选择','.chatThreadBtn:visible'),
                               ('V05-02','作品与进度','.worksTrigger'),
                               ('V06-01','回复内手动制作',chat)]:
        if panels_only and key!='V06-01':continue
        done=step(key,title,click(selector),800)
        if done and key=='V02-05':
            rename_dialog()
            for p in pages:
                p.keyboard.press('Escape')
                p.reload(wait_until='domcontentloaded')
            visit(route,chat)
            step('V02-07','会话操作菜单',click('.conversationGroup summary:visible'))
            step('V02-08','项目记忆与锚点',click('.conversationGroup .studioProjectBrief:visible'),760)
        if done and key=='V06-01':
            for idx,label in [(1,'视频创作'),(2,'音频创作'),(3,'3D 创作'),(0,'图片创作')]:
                if step('V06-0'+str(idx+2),label,click('.quick.inline .types button',idx),800):
                    def methods(p):
                        if p is pages[1]:
                            box=p.locator('.quick.inline .cbMethods summary:visible').first
                            box.click(timeout=2800)
                            box.scroll_into_view_if_needed()
                            box.evaluate("el=>el.scrollIntoView({block:'start'})")
                    if step('V06-'+str(10+idx),'新增 · '+label+'输入方式及本组开通状态',methods):
                        pages[1].locator('.quick.inline .cbMethods summary:visible').first.click()
            def quote(p):
                # Never click an approval button. Request a preview only when no quote exists.
                btn=p.locator('.quick.inline .submit button[type=submit]').first
                if not btn.get_attribute('data-quoted') and re.search('查看.*报价|Get .*quote',btn.inner_text()):
                    btn.click()
                p.locator('.quick.inline .priceLine').first.wait_for(timeout=4500)
            step('V06-06','图片制作报价',quote)
        for p in pages:
            p.keyboard.press("Escape")
            p.reload(wait_until='domcontentloaded')
        visit(route,chat)
    if panels_only:return
    def canvas(p):
        if not p.locator(".chatCanvas:visible").count():
            click(".conversationGroup summary:visible")(p)
            click("button.compactCanvas:visible")(p)
        else:
            click(".chatCanvas:visible")(p)
    step("V07-03","项目画布",canvas,1900)


buf=io.BytesIO()
Image.new('RGB',(180,160),'#00b586').save(buf,'PNG')
preview=buf.getvalue()

with sync_playwright() as engine:
    browser=engine.chromium.launch(channel="chrome",headless=True)
    for lang in ('zh','en'):
        for width,height in ((1366,900),(390,844)):
            case=f'{lang}-{width}'
            pages=[]
            try:
                for i in range(2):
                    ctx=browser.new_context(locale='zh-CN' if lang=='zh' else 'en-US',
                        viewport=dict(width=width,height=height), service_workers="block")
                    ctx.set_default_timeout(3000)
                    ctx.route('**/*',lambda r:r.continue_() if r.request.url.startswith('http://127.0.0.1:') else r.abort())
                    for entry in (auth['app'] if i else [auth['raw']]):
                        n,v=entry.split('=',1)
                        ctx.add_cookies([dict(name=n,value=v,domain='127.0.0.1',path='/chat/' if n=='cb_chat' else '/',httpOnly=True)])
                    if i:
                        resp=ctx.request.get('http://127.0.0.1:4780/chat/studio/?lang='+lang,max_redirects=0)
                        if resp.status != 303: raise ValueError("Launch rejected")
                    p=ctx.new_page()
                    pages.append(p)
                exercise()
            except Exception as e:
                fail('exercise',e)
                for i,p in enumerate(pages):
                    print(case,i,p.locator('body').inner_text()[:100],flush=True)
            finally:
                for p in pages:
                    p.context.close()
    browser.close()
publish()
sys.exit(1 if failures else 0)
