"""Match reference and target screens via the existing fixture-only launcher."""
from pathlib import Path
from urllib.parse import urlsplit
import os,sys,pwd,re,io,json,time,fcntl
sys.path.insert(0,str(Path(pwd.getpwuid(os.getuid()).pw_dir)/'Library/Python'/f'{sys.version_info.major}.{sys.version_info.minor}'/'lib/python/site-packages'))
from PIL import Image,ImageChops
from playwright.sync_api import sync_playwright,expect
from recovery_flow import ROOT,OUT,host
from production_flow import CASES,fixture

out=OUT/'review'
out.mkdir(exist_ok=True)
layouts=('zh-1366','en-1366','zh-390','en-390')
case=next((s.split('=')[1] for s in sys.argv if s.startswith('--pair-case=')),layouts[0])
lang,dim=case.split('-')
width=int(dim)
lane=layouts.index(case)+1
base=(490+lane)*10
en=lang=='en'
def loc(zh,english):return english if en else zh
baseCases=list(CASES)
CASES['branches']=['previewCanvasActions','画布灯具分支',{'revision':1,'actions':[
       {'op':'add_nodes','nodes':[{'key':'lamp','label':'灯具','text':'窗前的台灯'}]},
       {'op':'fanout_variants','source':{'key':'lamp'},'prompt':'窗前的湖蓝色台灯','models':['gpt-image-2.5','gpt-image-2.6']}]}]
CASES['movie']=['studio_plan_film_sequence','制作一段 16 秒的整片，分三镜，台灯亮起后右移，再拉远。',{'prompt':'台灯亮起，再向右移动镜头，拉远到全景。','output':{'duration':16},'filmDesign':{'beats':[{'seconds':4,'action':'台灯亮起'},{'seconds':5,'action':'向右移动'},{'seconds':7,'action':'拉远全景'}]}}]
def configure(tmp):
    fixture(tmp)
    if '--stage' in sys.argv:
        s=tmp/'studio/server.mjs'
        s.write_text(s.read_text().replace('build/cheapbuddy/', 'build/cheapbuddy-previs/'))
    # Transfer each ephemeral fixture session on stdin exactly as compare.py does.
    local=tmp/'studio/local.mjs'
    if '--pair-film' in sys.argv:
        # Each side receives one explicit supplier failure for a five-second shot.
        source=(ROOT/'studio/bridge/fixtures.mjs').read_text()
        source=source.replace("from './account.mjs'","from './bridge/account.mjs'").replace("../../.local/bin/ffmpeg","../.local/bin/ffmpeg")
        source=source.replace('let pattern','let failCount=0,pattern').replace('      await clip(seconds,ratio)', '''      if(seconds===5&&failCount++<2){await new Promise(done=>setTimeout(done,2200));throw Error('Simulated failure')}
      await clip(seconds,ratio)''')
        (tmp/'studio/alternate-media.mjs').write_text(source)
        local.write_text(local.read_text().replace("from './bridge/fixtures.mjs'","from './alternate-media.mjs'"))
    segment='let active=false'+(ROOT/'studio/local.mjs').read_text().split('let active=false',1)[1].split("process.on('SIGUSR2'")[0]
    opts=['-B','studio/bridge/review_flow.py','--child']+[f for f in sys.argv if f.startswith('--pair-')]
    segment=segment.replace('4780',str(base)).replace("['studio/compare.py']",json.dumps(opts))
    local.write_text(local.read_text()+'\n'+segment+'\nsetTimeout(()=>compare().catch(e=>console.log("fixture error",e.message)),250)\n')
if '--child' not in sys.argv:
    with host(configure,lane) as tmp:
        n=0
        for i in range(1200):
            lines=(tmp/'temp.log').read_text().splitlines()
            for line in lines[n:]:
                if line.startswith(('paired ','check ','fail ','diagnostic ','Screen comparison finished','fixture error','PASS ')):
                    print(line[:230],flush=True)
            n=len(lines)
            if any(x.startswith(('Screen comparison finished','fixture error')) for x in lines):
                if 'Screen comparison finished 0' not in lines:
                    print('failure', [line[:180] for line in lines if re.search(r'Error:|\.py", line',line)][-7:],flush=True)
                    raise SystemExit(1)
                break
            time.sleep(.7)
        else:raise RuntimeError('Timed out')
    raise SystemExit(0)

tmp=Path.cwd().resolve()
assert tmp.parent==OUT/('review-live-'+str(lane)) and tmp.name.startswith('run-')
auth=json.load(sys.stdin)
origins=['http://127.0.0.1:'+str(base+i)+'/' for i in (1,2)]
sides=['fari','cheapbuddy']
doc=out/'index.json'
data=json.loads(doc.read_text()) if doc.exists() else {}
rows=data.get('pairs',[])
blocked=data.get('blocked',[])
def publish():
    with (out/'.pair.lock').open('a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX)
        old=json.loads(doc.read_text()) if doc.exists() else {}
        def merged(key,items):
            current=[r for r in items if r['id'].endswith('-'+case)]
            previous=[r for r in old.get(key,[]) if not r['id'].endswith('-'+case)]
            return sorted(current+previous,key=lambda r:r['id'])
        obj=dict(baseline='MedrixAI/farivideo b6094a6 + Toonflow 2112d7c',session='isolated local fixtures',pairs=merged('pairs',rows),blocked=merged('blocked',blocked))
        target=doc.with_suffix('.part')
        target.write_text(json.dumps(obj,ensure_ascii=False,indent=2))
        target.replace(doc)
def capture(key,name,proof,path='#/home'):
    ident=key+'-'+case
    images=[]
    checks=[]
    for p,side in zip(pages,sides):
        p.evaluate('document.fonts.ready.then(()=>true)')
        checks.append(p.evaluate("""() => ({overflow:Math.max(0,document.documentElement.scrollWidth-innerWidth),
          lang:document.documentElement.lang,broken:[...document.images].filter(i=>i.offsetWidth&&i.complete&&!i.naturalWidth).length})"""))
        snap=p.screenshot(path=out/(ident+'-'+side+'.png'),animations='disabled',caret='hide',timeout=11000)
        images.append(Image.open(io.BytesIO(snap)).convert('RGB'))
    r,g,b=ImageChops.difference(*images).split()
    delta=ImageChops.lighter(r,ImageChops.lighter(g,b))
    delta.save(out/(ident+'-diff.png'))
    hist=delta.histogram()
    rows[:]=[row for row in rows if row['id']!=ident]
    blocked[:]=[row for row in blocked if row['id']!=ident]
    rows.append(dict(id=ident,name=name,different=1-hist[0]/sum(hist),over32=sum(hist[33:])/sum(hist),
                     checks=checks,role='user',path=path,proof=proof))
    print('paired',ident,name,flush=True)
    publish()
def home():
    for p,origin in zip(pages,origins):
        p.goto(origin+'#/home',wait_until='domcontentloaded')
    for p in pages:
        p.locator('.promptCard textarea:visible').first.wait_for(timeout=23000)
    pages[1].wait_for_timeout(580)
def note(key,action):
    try:action()
    except Exception as e:
        reason=re.sub('https?://[^ ]+',r'[local]',(str(e) or type(e).__name__).splitlines()[0])[:140]
        print('fail',key,reason,flush=True)
        ident=key+'-'+case
        blocked[:]=[row for row in blocked if row['id']!=ident]
        blocked.append(dict(id=ident,role='user',path='#/home',reason=reason,proof=reason))
        for p,side in zip(pages,sides):
            print('diagnostic',side,p.locator('body').inner_text()[:157].replace('\n',' '),flush=True)
            p.screenshot(path=out/(ident+'-blocked-'+side+'.png'))
        publish()
        return False
def methods():
    home()
    before=dispatches()
    for p in pages:
        p.get_by_text(loc('快速模式','Quick generate'),exact=True).first.click(timeout=15000)
        p.locator('nav.tools .toolChoices button').nth(1).click()
    p=pages[1]
    methods=json.loads((OUT/'production/methods.json').read_text())
    registry=(ROOT.parent/'openspec/changes/add-fari-text-chat/input/tool-register.md').read_text()
    keys={name:code for code,name in re.findall(r'^\| (I\d+) \| (\w+) \|',registry,re.M)}
    assert len(keys)==49
    index=14
    found=set()
    for category,label in [('image','图片创作'),('video','视频创作'),('audio','音频创作'),('3d','3D 创作')]:
        for page in pages:
            page.locator('nav.tools .toolChoices button').nth(['image','video','audio','3d'].index(category)+1).click()
        panel=p.locator('details.cbMethods:visible').first
        panel.wait_for()
        p.wait_for_timeout(480)
        buttons=panel.locator('button')
        count=buttons.count()
        assert count>0
        for i in range(count):
            if panel.get_attribute('open') is None:panel.locator('summary').click()
            row=buttons.nth(i)
            key=row.get_attribute('data-cb-method')
            active=row.get_attribute('data-available')=='true'
            name=row.locator('span').inner_text()
            assert any(r[0]==category and (en or r[1]==name) and r[3]==active for r in methods[key])
            if active and category=='video':
                picker=pages[0].locator('.inputMethod select:visible').first
                if picker.count() and picker.locator('option[value="'+key+'"]').count():
                    picker.select_option(key)
            row.click()
            p.wait_for_timeout(90)
            assert row.get_attribute('aria-pressed')=='true',key
            form=p.locator('form.input:visible').first
            proof='本组提供匹配模型，已打开输入方式。未提交。'
            if not active:
                preview=form.locator('[data-cb-preview="'+key+'"]:visible')
                preview.wait_for(timeout=2500)
                assert form.locator('button[type=submit]:enabled').count()==0
                fields=form.locator('textarea:visible:enabled:not([readonly]), input[type=text]:visible:enabled')
                detail='原表单不含无模型可编辑的文字栏位'
                if fields.count():
                    field=fields.first
                    value=field.input_value()
                    field.fill('测试')
                    assert field.input_value()=='测试'
                    field.fill(value)
                    detail='已修改并恢复文字栏位'
                proof='同一目录下原版未提供该模式，左图保留同类原版面板。右图打开对应表单，'+detail+'。没有可用的提交按钮。'
            panel.evaluate("el=>el.scrollIntoView({block:'start'})")
            p.wait_for_timeout(90)
            capture(f'V06-{index:02}',keys[key]+' · '+label+' · '+name,proof)
            found.add(key)
            index+=1
    assert len(found)==49 and dispatches()==before
    print('PASS 49 inputs, 54 category positions, native form actions, zero submissions',flush=True)
def dispatches():
    return (tmp/'events').read_text().splitlines().count('dispatch')
def offer(kind,key):
    home()
    tool,prompt,_=CASES[kind]
    initial=dispatches()
    for p in pages:
        p.locator('.promptCard textarea').first.fill(prompt+' CB_CHECK_'+kind+'_42')
        with p.expect_response(lambda r:urlsplit(r.url).path=='/api/agent',timeout=26000) as sent:
            p.locator('.sendButton').first.click()
        assert sent.value.ok
    title=dict(image='生成这张图片',video='生成这段视频',adjust='生成这段视频',film='2 镜',movie='3 镜',audio='生成配音',space='生成 3D 模型',world='生成可交互世界')[kind]
    if en:title=dict(image='Generate this image?',video='Generate this video?',adjust='Generate this video?',film='2 shots',movie='3 shots',audio='Generate narration?',space='Generate this 3D model?',world='Generate this interactive world?')[kind]
    for p in pages:p.get_by_text(title,exact=False).first.wait_for(timeout=16000)
    pages[1].wait_for_timeout(930)
    assert initial==dispatches()
    capture(key,tool+' · '+title,'同一模拟供应商返回提案。报价前仅保留计划，确认前无生成请求。' if kind not in ('audio','space','world') else '提案可见，当前分组没有可以询价的模型。','#/p/:project/chat')

def confirm(kind,key):
    offer(kind,'V06-'+str(68 if kind=='image' else 69))
    initial=dispatches()
    for p in pages:
        with p.expect_response(lambda r:urlsplit(r.url).path=='/api/faristudio/run',timeout=22000) as pending:
            p.get_by_role('button',name=loc('确认生成','Confirm generation'),exact=True).first.click()
        assert pending.value.status==200
    capture('V06-'+str(key),('图片' if kind=='image' else '视频')+' · 确认制作','各侧仅点击一次确认，原工作台派单均返回成功，费用来自模拟计价。','#/p/:project/chat')
    for p in pages:
        p.get_by_text(loc('任务完成','Task complete'),exact=True).first.wait_for(timeout=25000)
        p.locator('.quick summary:visible').filter(has_text=re.compile('参数与|Settings and',re.I)).first.click()
        p.get_by_text(loc('已结算','Settled'),exact=False).first.wait_for()
    assert dispatches()-initial==2
    capture('V06-'+str(key+1),('图片' if kind=='image' else '视频')+' · 核销回执','各侧派单一次，均打开了完成作品的已结算回执。','#/p/:project/chat')
def variants():
    home()
    before=dispatches()
    for p in pages:
        p.locator('.promptCard textarea').first.fill('先起草台灯摄影构图。')
        with p.expect_response(lambda r:urlsplit(r.url).path=='/api/agent',timeout=18000):
            p.locator('.sendButton').first.click()
        p.locator('.messageInput:visible [contenteditable=true]').first.wait_for(timeout=15000)
        p.wait_for_timeout(1200)
        if not p.locator('.chatCanvas:visible').count():
            p.locator('.conversationGroup summary:visible').first.click()
            p.locator('button.compactCanvas:visible').first.click()
        else:p.locator('.chatCanvas:visible').first.click()
        p.wait_for_timeout(2350)
        p.locator('.canvasCommand .commandTrigger:visible').first.click()
        editor=p.locator('.canvasCommand input:visible').first
        editor.fill('用画布预览两个图像模型的台灯变体，暂时不要执行。CB_CHECK_branches_42')
        with p.expect_response(lambda r:urlsplit(r.url).path=='/api/agent',timeout=18000) as sent:
            editor.press('Enter')
        print('check',sent.value.status,'canvasKeys',[k for k in sent.value.request.post_data_json if 'canvas' in k.lower()],flush=True)
        p.wait_for_timeout(1500)
        print('check', (tmp/'events').read_text().splitlines()[-7:],flush=True)
        print('diagnostic',p.locator('body').inner_text()[-195:].replace('\n',' '),flush=True)
    def button(p,label):
        english={'采纳所选':'Apply selected','获取批量报价':'Get batch quote','撤销画布修改':'Undo canvas changes','取消':'Cancel','确认生成':'Confirm generation'}
        return p.locator('.studioCanvasReview:visible').get_by_role('button',name=loc(label,english[label]),exact=label!='确认生成').first
    for p in pages:
        button(p,'采纳所选').wait_for(timeout=13000)
        if width<650 and p.locator('#agentPanel:visible').count():
            p.locator('#agentPanel .agentMenu button:has(svg.tabler-icon-x):visible').first.click()
            p.locator('#agentPanel:visible').wait_for(state='hidden')
    capture('V07-25','画布 · 两个模型的变体预览','代理提供变体建议，尚未采纳和派单。','#/p/:project/chat')
    for p in pages:
        button(p,'采纳所选').click()
        button(p,'获取批量报价').wait_for()
    capture('V07-26','画布 · 采纳变体','已写入画布，尚未派单，可撤销。','#/p/:project/chat')
    for p in pages:
        button(p,'获取批量报价').click()
        button(p,'确认生成').wait_for()
    assert dispatches()==before
    capture('V07-27','画布 · 双模型报价','每个模型单独列示，查看报价不自动派单。','#/p/:project/chat')
    for p in pages:
        cancel=button(p,'取消')
        if cancel.count():cancel.click()
        button(p,'撤销画布修改').click()
        button(p,'撤销画布修改').wait_for(state='hidden')
    assert dispatches()==before
    capture('V07-28','画布 · 批量撤销','取消审批并撤销变体，未派单。','#/p/:project/chat')


def film():
    start=dispatches()
    routes=[]
    reprices=[]
    def watch(r):
        path=urlsplit(r.url).path
        if r.request.method=='POST' and path.endswith(('/filmEstimate','/filmRun')):
            body=r.request.post_data_json
            data=r.json().get('data') or {}
            routes.append((path,r.status))
            if path.endswith('/filmEstimate'):
                if body.get('steps')==[2]:
                    reprices.append((r.request.frame.page==pages[1],r.status,body.get('modelName'),data.get('total')))
                print('check film settings',body.get('steps'),{k:body.get(k) for k in ('withAudio','overrideAudio','modelName','resolution','useKeyframes','includeEndKeyframes','retime')},flush=True)
            print('check',path,r.status,body.get('sourceKind'),body.get('steps'),data.get('total'),[s.get('parameters',{}).get('duration') for s in data.get('shots',[])],flush=True)
    for p in pages:p.on('response',watch)
    offer('movie','V07-29')
    def inspect(stage):
        for p in pages:
            print('diagnostic',stage,p.locator('body').inner_text()[-300:].replace('\n',' '),flush=True)
            print('check',p.locator('.messageList button:visible').all_inner_texts()[-12:],flush=True)
    inspect('references')
    for p in pages:p.locator('[data-film-confirm]:visible').first.click(timeout=18000)
    pages[1].wait_for_timeout(5200)
    inspect('after-review')
    capture('V07-30','整片 · 参考图审批','原版和本地点击参考图批次确认，模拟服务返回图片。','#/p/:project/chat')

    for p in pages:
        p.get_by_role('button',name=loc('确认此风格，查看视频报价','Approve style and see video estimate'),exact=True).first.click(timeout=24000)
    pages[1].wait_for_timeout(3000)
    inspect('quote')
    for p in pages:p.locator('[data-film-confirm]:visible').first.wait_for(timeout=20000)
    capture('V07-31','整片 · 逐镜视频报价','采用角色和场景参考后询价。未确认视频制作。','#/p/:project/chat')
    for p in pages:
        with p.expect_response(lambda r:r.request.method=='POST' and urlsplit(r.url).path.endswith('/filmRun'),timeout=26000) as accepted:
            p.locator('[data-film-confirm]:visible').first.click(timeout=17000)
        assert accepted.value.ok
    pages[1].wait_for_timeout(10500)
    inspect('submitted')
    for p in pages:p.locator('[data-shot-status="failed"]:visible').first.wait_for(timeout=23000)
    capture('V07-32','整片 · 第二镜失败','模拟供应商在第二镜返回失败，已完成的其他镜头保留。','#/p/:project/chat')
    reprices.clear()
    for p in pages:
        p.reload(wait_until='domcontentloaded')
        p.locator('.messageList:visible').first.wait_for(timeout=24000)
        p.wait_for_timeout(3200)
        style=p.get_by_role('button',name=loc('确认此风格，查看视频报价','Approve style and see video estimate'),exact=True).first
        if style.is_visible():
            style.click()
            p.wait_for_timeout(2100)
        if p is pages[0] and not p.locator('[data-film-confirm]:visible').count():
            p.locator('.editSettings:visible').first.click()
            model=p.locator('[data-studio-film-model]:visible').first
            if model.locator('option').count()>1:model.select_option(index=1)
            audio=p.locator('[data-studio-film-audio]:visible').first
            if audio.is_enabled():audio.select_option(index=1)
            p.locator('.settingsEditor button[type=submit]:visible').first.click()
        p.locator('[data-film-confirm]:visible').first.wait_for(timeout=18000)
        assert '5 ' in p.locator('[data-film-total]:visible').first.inner_text()
    pages[1].wait_for_timeout(1900)
    print('check reloaded quotes (CheapBuddy, status, route, total)',reprices,flush=True)
    targets=[x[1:] for x in reprices if x[0]]
    assert targets and all(x==(200,'MiniMax-H3',5) for x in targets),targets
    inspect('recover')
    capture('V07-33','整片 · 重开后查看未完成部分','两侧重新加载原项目。原版手动重选视频模型，本地版根据该片各镜相同的历史型号恢复，仅为失败的第二镜核价。','#/p/:project/chat')
    for p in pages:
        with p.expect_response(lambda r:r.request.method=='POST' and urlsplit(r.url).path.endswith('/filmRun'),timeout=26000) as accepted:
            p.locator('[data-film-confirm]:visible').first.click(timeout=17000)
        assert accepted.value.ok and [s['step'] for s in accepted.value.request.post_data_json['shots']]==[2]
    pages[1].wait_for_timeout(9900)
    inspect('recovered')
    assert sum(1 for path,status in routes if path.endswith('/filmRun') and status==200)==6
    assert dispatches()-start==12
    capture('V07-34','整片 · 仅重做第二镜','重新批准时只提交了第二镜，原回执继续保留。','#/p/:project/chat')

def edit():
    receipts={p:[] for p in pages}
    def note_price(p,res):
        if res.status==200 and urlsplit(res.url).path.endswith(('/quote','/mediaEstimate')):
            r=res.json().get('data') or {}
            price=r.get('price') or r
            receipts[p].append((price.get('credits'),price.get('revision')))
    for p in pages:p.on('response',lambda r,p=p:note_price(p,r))
    previous={}
    before=dispatches()
    home()
    for p in pages:
        p.get_by_text(loc('快速模式','Quick generate'),exact=True).first.click()
        p.locator('nav.tools .toolChoices button').nth(2).click()
        picker=p.locator('.inputMethod select:visible').first
        picker.select_option(value='text')
        assert picker.input_value()=='text'
        p.locator('form.input textarea:visible').first.fill('湖面，固定镜头。')
        duration=p.locator('.duration input[type=range]:visible').first
        duration.press('Home')
        p.locator('.priceLine:visible').first.wait_for(timeout=12000)
        p.wait_for_timeout(700)
        print('check initial price',receipts[p],flush=True)
        previous[p]=receipts[p][-1]
    capture('V06-78','单镜 · 手动报价','在原生视频表单填写提示词，查看 4 秒报价。')
    for p in pages:
        duration=p.locator('.duration input[type=range]:visible').first
        duration.press('ArrowRight')
        p.wait_for_timeout(1300)
        print('check updated price',receipts[p],flush=True)
        values=receipts[p]
        assert previous[p][0]==4 and values[-1][0]==5 and previous[p][1]!=values[-1][1],values
    assert before==dispatches()
    capture('V06-79','单镜 · 调整时长','点击原有规格设置后按秒重新报价。两侧金额及报价版本均变化，未产生生成请求。')

def white():
    home()
    for p in pages:
        if width<650 and not p.locator('#homeSidebar.drawerOpen').count():
            p.locator('button[aria-controls=homeSidebar]:visible:not(.globalRailToggle)').first.click()
            p.wait_for_timeout(270)
        p.locator('.globalRailNav button.sidebarItem').nth(6).click()
        p.locator('.sceneCreate:visible').first.click()
    edit=pages[1].locator('button.closeStudio:visible').first
    edit.wait_for(timeout=33000)
    pages[1].wait_for_timeout(1000)
    capture('V07-21','白模预演 · 新建场景','原版不识别本机节点目录附带的版本后缀。右图已通过同源和精确版本校验，进入原生编辑器。')
    for p in pages:
        control=p.locator('button[title^="一键搭好教室"]:visible,button[title*="classroom" i]:visible')
        if control.count():control.first.click()
        elif p==pages[1]:
            print('check classroom buttons',p.locator('button[title]:visible').evaluate_all('xs=>xs.map(x=>x.title).slice(-20)'),flush=True)
            p.get_by_text(re.compile('^教室$|^Classroom$',re.I)).first.click()
    pages[1].wait_for_timeout(3300)
    capture('V07-22','白模预演 · 教室','原版停在节点加载提示时保留该状态。目标通过原编辑器一键搭建教室。')
    edit.click(timeout=26000)
    edit.wait_for(state='hidden',timeout=32000)
    card=pages[1].locator('.sceneGrid .projectEntry:visible').first
    card.wait_for(timeout=15000)
    capture('V07-23','白模预演 · 保存','右侧关闭编辑器后返回场景项目列表，磁盘存在场景工程。')
    card.click()
    edit.wait_for(timeout=28000)
    pages[1].wait_for_timeout(2600)
    capture('V07-24','白模预演 · 重开','右图重开已保存场景。工程及节点身份另见 previs.log。')

with sync_playwright() as play:
    browser=play.chromium.launch(channel='chrome',headless=True,args=['--enable-unsafe-swiftshader'])
    pages=[]
    for i in range(2):
        ctx=browser.new_context(viewport=dict(width=width,height=900 if width>650 else 844),locale=loc('zh-CN','en-US'),service_workers='block')
        ctx.set_default_timeout(11000)
        ctx.route('**/*',lambda r:r.continue_() if urlsplit(r.request.url).netloc in ['127.0.0.1:'+str(base+k) for k in range(3)] else r.abort())
        for cookie in (auth['app'] if i else [auth['raw']]):
            n,v=cookie.split('=',1)
            ctx.add_cookies([dict(name=n,value=v,domain='127.0.0.1',path='/chat/' if n=='cb_chat' else '/',httpOnly=True)])
        if i:assert ctx.request.get('http://127.0.0.1:'+str(base)+'/chat/studio/?lang='+lang,max_redirects=0).status==303
        pages.append(ctx.new_page())
    if '--pair-methods' in sys.argv:note('V06-14',methods)
    if '--pair-cards' in sys.argv:
        for i,kind in enumerate(baseCases):
            if i<2 and '--pair-confirm' in sys.argv:continue
            note('V06-'+str(68+i),lambda:offer(kind,'V06-'+str(68+i)))
    if '--pair-confirm' in sys.argv:
        note('V06-74',lambda:confirm('image',74))
        note('V06-76',lambda:confirm('video',76))
    if '--pair-variants' in sys.argv:note('V07-25',variants)
    if '--pair-film' in sys.argv:note('V07-29',film)
    if '--pair-edit' in sys.argv:note('V06-78',edit)
    if '--pair-white' in sys.argv:note('V07-21',white)
    browser.close()
publish()
