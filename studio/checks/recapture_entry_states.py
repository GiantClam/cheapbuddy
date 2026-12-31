"""Recapture V02/06/07/08. Separate browsers and loopback fixtures for every run."""
import sys,os,pwd,subprocess,time,re,json,io,hashlib,traceback
from pathlib import Path
from urllib.parse import urlsplit
sys.path.insert(0,str(Path(pwd.getpwuid(os.getuid()).pw_dir)/'Library/Python'/f'{sys.version_info.major}.{sys.version_info.minor}'/'lib/python/site-packages'))
ROOT=Path(__file__).resolve().parents[2]
sys.path.insert(0,str(ROOT/'studio/bridge'))
from PIL import Image,ImageChops
from playwright.sync_api import sync_playwright,expect
from scroll_review import generate
outdir=ROOT/'test-results/context/entry'
PART=sys.argv[1]
case=sys.argv[2]
assert PART in ['delegate','edit','space','forms','rename']
layouts=('zh-1366','en-1366','zh-390','en-390')
lane=layouts.index(case)+1
lang,dim=case.split('-')
width=int(dim)
en=lang=='en'
def loc(z,e):return e if en else z
offset=550 if PART=='space' else 540
base=(offset+lane)*10
out=outdir/PART/case
out.mkdir(parents=True,exist_ok=True)
if '--child' not in sys.argv:
    if PART=='delegate':sys.argv.append('--worker')
    # The existing fixture helper changes only local ports and profile locations.
    wrapper=(ROOT/'studio/bridge/native-screen.py').read_text().split("out=OUT/('space'")[0]
    wrapper=wrapper.replace('bridge/round3','context/entry').replace('490+lane','540+lane').replace('1590+lane','1690+lane')
    if PART=='space':wrapper=wrapper.replace('540+lane','550+lane').replace('1690+lane','1700+lane').replace('context/entry/live-','context/entry/scene-')
    scope={}
    exec(compile(wrapper,'fixture-controller','exec'),scope)
    def configure(tmp):
        local=tmp/'studio/local.mjs'
        code=local.read_text()
        assert 'let active=false' not in code
        code=code.replace("  if(path.startsWith('/v1/')&&await media(req,res))return",
          "  if(path==='/v1/images/edits'&&req.method==='POST')appendFileSync('events','edit\\n');\n  if(path.startsWith('/v1/')&&await media(req,res))return")
        if PART=='edit':
            # Hold only the local provider response, so both UIs reach the
            # real accepted-but-not-delivered state before either finishes.
            code="import {existsSync as pendingFixture} from 'node:fs'\n"+code.replace(
                "  if(path.startsWith('/v1/')&&await media(req,res))return",
                "  if(path==='/v1/images/edits'&&req.method==='POST'){for(let i=0;i<800&&pendingFixture('pending-edit');i++)await new Promise(r=>setTimeout(r,40))}\n  if(path.startsWith('/v1/')&&await media(req,res))return")
        compare='let active=false'+(ROOT/'studio/local.mjs').read_text().split('let active=false',1)[1].split("process.on('SIGUSR2'")[0]
        if PART=='delegate':
            compare=compare.replace('token(43)','token(42)').replace('keyId:43','keyId:42').replace('userId===43','userId===42')
        args=['-B','studio/checks/recapture_entry_states.py',PART,case,'--child']
        compare=compare.replace('4780',str(base)).replace("['studio/compare.py']",json.dumps(args))
        local.write_text(code+'\n'+compare+'\nsetTimeout(()=>compare().catch(e=>console.log("fixture error",e.message)),350)\n')
    with scope['host'](configure,lane) as tmp:
        n=0
        for i in range(600):
            lines=(tmp/'temp.log').read_text().splitlines()
            for line in lines[n:]:
                if line.startswith(('paired ','check ','fail ','diagnostic ','Screen comparison finished','fixture error','PASS ')):
                    print(line[:330],flush=True)
            n=len(lines)
            if any(x.startswith(('Screen comparison finished','fixture error')) for x in lines):
                if 'Screen comparison finished 0' not in lines:
                    print('failure',[line[:180] for line in lines if re.search(r'Error:|\.py", line',line)][-7:],flush=True)
                    raise SystemExit(1)
                break
            time.sleep(.5)
        else:raise RuntimeError('Timed out')
    raise SystemExit(0)
tmp=Path.cwd().resolve()
assert tmp.parent==outdir/(('scene-' if PART=='space' else 'live-')+str(lane)) and tmp.name.startswith('run-')
auth=json.load(sys.stdin)
origins=['http://127.0.0.1:'+str(base+i)+'/' for i in (1,2)]
sides=['fari','cheapbuddy']
pages=[];rows=[];blocked=[];events=[]
def publish():
    (out/'index.json').write_text(json.dumps(dict(pairs=rows,blocked=blocked,events=events),ensure_ascii=False,indent=2))
def capture(key,title,selector,proof,path='#/home'):
    ident=key+'-'+case
    images=[]
    checks=[]
    for p,side in zip(pages,sides):
        p.locator(selector).first.wait_for(timeout=5000)
        p.evaluate('document.fonts.ready.then(()=>true)')
        p.wait_for_timeout(260)
        checks.append(p.evaluate("""() => ({overflow:Math.max(0,document.documentElement.scrollWidth-innerWidth),
           lang:document.documentElement.lang,broken:[...document.images].filter(i=>i.offsetWidth&&i.complete&&!i.naturalWidth).length})"""))
        snap=p.screenshot(path=out/(ident+'-'+side+'.png'),animations='disabled',caret='hide',timeout=11000)
        images.append(Image.open(io.BytesIO(snap)).convert('RGB'))
    r,g,b=ImageChops.difference(*images).split()
    delta=ImageChops.lighter(r,ImageChops.lighter(g,b))
    delta.save(out/(ident+'-diff.png'))
    hist=delta.histogram()
    rows.append(dict(id=ident,name=title,different=1-hist[0]/sum(hist),over32=sum(hist[33:])/sum(hist),
                     checks=checks,role='user',path=path,proof=proof))
    print('paired',ident,title,flush=True)
    publish()
    rows[-1]['segments']=generate(pages,ident,out)
    publish()
def route_local(r):
    target=urlsplit(r.request.url)
    if target.netloc not in ['127.0.0.1:'+str(base+k) for k in range(3)]:return r.abort()
    if PART=='space' and target.port==base+1 and target.path=='/api/nodes/get' and compatibility:
        # The original API defines a no-hash branch. Replay that response
        # only after verifying the two public plugin URLs serve identical data.
        upstream=r.fetch(max_redirects=0)
        assert upstream.status==200
        payload=upstream.json()
        item,=[x for x in payload['data'] if x['name']=='trumanMap']
        assert item['url']==compatibility['from']
        item['url']=compatibility['to']
        return r.fulfill(response=upstream,json=payload)
    return r.continue_()
def home():
    for p,origin in zip(pages,origins):p.goto(origin+'#/home',wait_until='domcontentloaded')
    for p in pages:p.locator('.promptCard textarea:visible').first.wait_for(timeout=24000)
    pages[1].wait_for_timeout(550)
def delegation():
    # Replay the original fixture, first opening the Fari activity disclosure.
    code=(ROOT/'studio/checks/delegation_pair.py').read_text()
    old='        return original.locator(\'.delegationActions:visible button\').count()'
    assert old in code
    code=code.replace(old,r"""
        disclosure=original.locator('.studioActivity .activityToggle:visible').last
        disclosure.wait_for(timeout=6000)
        before=original.locator('.delegationActions:visible button').count()
        if disclosure.get_attribute('aria-expanded')!='true':disclosure.click()
        original.wait_for_timeout(350)
        card=original.locator('.studioDelegation:visible').last
        if not card.count():
            original.locator('.activityDetail select:visible').last.select_option('detailed')
            original.wait_for_timeout(400)
        print('diagnostic expanded',key,before,original.locator('.delegationActions:visible button').count(),original.locator('.activityPanel:visible').last.inner_text()[:195].replace('\n',' '),flush=True)
        card.wait_for(timeout=4400)
        card.scroll_into_view_if_needed()
        original.wait_for_timeout(250)
        assert disclosure.get_attribute('aria-expanded')=='true'
        after=original.locator('.delegationActions:visible button').count()
        details=dict(key=key,collapsedButtons=before,expandedButtons=after,expanded=True,display=card.inner_text()[:250])
        events.append(details)
        if key=='V08-17':assert 'Two-shot continuity reviewed.' in card.inner_text()
        else:
            assert after==2
            assert all(b.is_enabled() for b in original.locator('.delegationActions:visible button').all())
        return after
""")
    code=code.replace("'原版显示同一会话的上下文，动作在迁移版执行。'","'原版展开制作记录，同一会话呈现相同专项报告。'")
    code=code.replace('sourceContextOnly=unavailable or not approval','sourceContextOnly=unavailable')
    ns={'events':events}
    exec(compile(code,'specialist-ui','exec'),ns)
    ns['exercise_delegate'](pages,origins,capture,case,rows,blocked,out,tmp,publish)
    assert len(rows)==4 and not blocked
def enter_quick():
    home()
    for page in pages:
        page.get_by_text(loc('快速模式','Quick generate'),exact=True).first.click(timeout=14500)
        page.locator('nav.tools .toolChoices button').nth(1).wait_for(timeout=13000)
def navigate(category):
    for page in pages:
        page.locator('nav.tools .toolChoices button').nth(['image','video','audio','3d'].index(category)+1).click()
        page.locator('form.input:visible').first.wait_for()
        page.wait_for_timeout(480)
def picker(page,model):
    page.locator('form.input .modelCard:visible').first.click()
    page.locator('.modelPicker:visible input[type=search]').first.fill(model)
    page.locator('.modelPicker:visible button.quickModelOption:visible').filter(has_text=model).first.click()
    page.wait_for_timeout(420)
def choose(p,method):
    select=p.locator('.inputMethod select:visible').first
    print('diagnostic methods',pages.index(p),method,select.locator('option').evaluate_all('os=>os.map(o=>o.value)') if select.count() else [],flush=True)
    expect(select).to_be_visible(timeout=2800)
    if select.input_value()!=method:select.select_option(method,timeout=3300)
    assert select.input_value()==method
def edit():
    raw,target=pages
    for offset,count,model,method in [(134,1,'gpt-image-2.5','singleImage'),(137,2,'gpt-image-2.6','multiReference')]:
        enter_quick()
        navigate('image')
        submissions=[]
        for i,p in enumerate(pages):
            controls=p.locator('form.input:visible .workflows button')
            print('diagnostic image options',i,controls.all_inner_texts(),flush=True)
            controls.filter(has_text=loc('编辑','Edit')).first.click(timeout=3600)
            picker(p,model)
            choose(p,method)
            p.locator('form.input textarea:visible').first.fill(loc('将圆形改成蓝色，背景保持简洁。','Make the circle blue and keep the background simple.'))
            for j in range(count):
                slot=p.locator('form.input .quickReferences .referenceUpload').nth(j)
                slot.locator('input[type=file]').set_input_files(str(ROOT/('test-results/bridge/manual-06-image.png' if j==0 else 'public/fari/opuscar/bauhaus-shapes.png')))
                expect(slot).to_have_attribute('data-filled','true',timeout=15000)
            btn=p.locator('form.input button[type=submit][data-quoted]:visible').first
            expect(btn).to_be_enabled(timeout=16000)
            terms=p.locator('form.input .submit').first.inner_text()
            assert (loc('媒体钱包','Media wallet') in terms)==bool(i)
            assert (loc('制作配额','quota unit') if i else loc('积分','credits')) in terms
            submissions.append(dict(model=model,files=count,terms=terms,button=btn.inner_text()))
        ledger=lambda:(tmp/'events').read_text().splitlines().count('edit')
        before=ledger()
        assert before==2*(count-1),before
        events.append(dict(id=offset,submissions=submissions,previousEdits=before))
        capture('V06-'+str(offset),model+' · 询价','form.input:visible','原版和目标均使用相同隔离分组、同一模型和输入图，单张报价可见，尚未派单。')
        hold=tmp/'pending-edit'
        hold.touch()
        for i,p in enumerate(pages):
            btn=p.locator('form.input button[type=submit][data-quoted]:visible').first
            with p.expect_response(lambda r:r.request.method=='POST' and urlsplit(r.url).path=='/api/faristudio/run',timeout=24500) as got:btn.click()
            assert got.value.ok,got.value.status
            submissions[i]['response']=got.value.status
        capture('V06-'+str(offset+1),model+' · 确认制作','.output .generationStage:visible','原版和目标分别确认一次，隔离服务均已受理。供应商替身在截图后才返回结果。')
        for p in pages:
            assert p.locator('.output .generationStage:visible').count()
        events.append(dict(id=offset+1,bothGenerating=True))
        hold.unlink()
        for i,p in enumerate(pages):
            output=p.locator('.output .detail .resultMedia img, .output .detail .mediaSurface img').first
            output.wait_for(timeout=20500)
            size=output.evaluate('async el=>{await el.decode();return [el.naturalWidth,el.naturalHeight]}')
            assert size==[1024,1024]
            with p.expect_download(timeout=11000) as downloaded:p.locator('.output .detail a[download]').first.click()
            path=out/(model+'-'+sides[i]+'.png')
            downloaded.value.save_as(path)
            with Image.open(path) as im:assert im.size==(1024,1024)
            submissions[i].update(size=size,sha256=hashlib.sha256(path.read_bytes()).hexdigest())
        assert ledger()==before+2
        assert len({x['sha256'] for x in submissions})==1
        events.append(dict(id=offset+2,edits=ledger()-before,isolated=True))
        capture('V06-'+str(offset+2),model+' · 交付','.output .detail a[download]','两端各派发一次模拟编辑，下载结果分别为 1024 × 1024，摘要相同。')
def forms():
    enter_quick()
    raw,target=pages
    for n,c in enumerate(('image','video','audio','3d'),10):
        navigate(c)
        panel=target.locator('details.cbMethods:visible').first
        if panel.get_attribute('open') is None:panel.locator('summary').click()
        options=panel.locator('button[data-cb-method]')
        options.first.wait_for(timeout=2500)
        methods=options.evaluate_all('els=>els.map(el=>[el.dataset.cbMethod,el.dataset.available==="true",el.innerText])')
        exposed=raw.locator('form.input:visible .workflows button').all_inner_texts()
        print('check',c,exposed,len(methods),len([m for m,a,s in methods if a]),flush=True)
        assert not raw.locator('details.cbMethods').count()
        events.append(dict(category=c,methods=methods,referenceWorkflows=exposed))
        capture('V06-'+str(n),c+' · 输入与授权','form.input:visible','两端进入同一快速制作类别。原始表单按任务切换，本站额外显示授权目录和禁用原因。')
        if c=='video':
            m='startFrameOptional'
            panel.locator('button[data-cb-method="'+m+'"]').click()
            for p in pages:
                choose(p,m)
                assert not p.locator('form.input:visible button[type=submit]:enabled').count()
                assert p.locator('.quickReferences .referenceUpload').count()>=1
            events.append(dict(method=m,promptEmpty=True,submitted=False))
            capture('V06-89','I009 · 可选首帧','.inputMethod select:visible','两端使用同一分组的 MiniMax-H3，通过原版模型的输入选择器切到可选首帧，未提交。')
def rename():
    home()
    raw,target=pages
    target.locator('.promptCard textarea:visible').first.fill('写一份两镜头的拍摄计划。 / Plan a two-shot sequence.')
    target.locator('.promptCard .sendButton').click()
    target.get_by_text('Local Studio',exact=True).last.wait_for(timeout=24000)
    fragment=urlsplit(target.url).fragment
    assert fragment.startswith('/p/') and '/chat' in fragment
    for i,p in enumerate(pages):
        p.goto(origins[i]+'#'+fragment,wait_until='domcontentloaded')
        p.locator('.chatThreadBtn:visible').first.click(timeout=19000)
        p.locator('.threadList .threadRow:visible').first.wait_for(timeout=14000)
    assert not raw.locator('.threadRename').count()
    target.locator('.threadRename').first.click()
    box=target.locator('.el-message-box')
    field=box.locator('input')
    field.wait_for()
    value=loc('复查会话名称','Reviewed conversation')
    field.fill(value)
    capture('V02-09','重命名会话','body','原版仅提供会话列表。本站新增名称输入、长度校验与保存。','#/p/:project/chat')
    field.fill('x'*81)
    box.locator('button.el-button--primary').first.click()
    box.locator('.el-message-box__errormsg:visible').first.wait_for(timeout=2500)
    assert box.is_visible()
    field.fill(value)
    box.locator('button.el-button--primary').first.click()
    box.wait_for(state='hidden')
    target.wait_for_timeout(800)
    target.reload(wait_until='domcontentloaded')
    target.locator('.chatThreadBtn:visible').first.click(timeout=12000)
    target.locator('.threadList .threadName').get_by_text(value,exact=True).or_(target.get_by_text(value,exact=True)).first.wait_for(timeout=6000)
    assert value in target.locator('.threadList').first.inner_text()
    events.append(dict(sourceRename=False,targetRename=True,denied81=True,persistedAfterReload=True))
compatibility={}
def space():
    import zipfile
    from urllib.parse import parse_qs
    home()
    raw,target=pages
    uploads=[[],[]]
    for i,p in enumerate(pages):
        def record(response,i=i):
            parsed=urlsplit(response.url)
            if response.status==200 and parsed.path.startswith('/api/workspaces/files/'):
                q=parse_qs(parsed.query)
                if q.get('path',[''])[0].endswith('.glb'):
                    uploads[i].append((parsed.path.split('/')[-1],q['directory'][0],q['path'][0]))
        p.on('response',record)
    def start(p):
        if width<650 and not p.locator('#homeSidebar.drawerOpen').count():
            p.locator('button[aria-controls=homeSidebar]:visible:not(.globalRailToggle)').first.click()
            p.wait_for_timeout(320)
        p.locator('.globalRailNav button.sidebarItem').nth(6).click()
        p.locator('.sceneCreate:visible').first.click(timeout=23000)
    def wait_for_scene(page):
        page.locator('button.closeStudio:visible').first.wait_for(timeout=26000)
        page.wait_for_timeout(1100)
    headers={'Origin':origins[0].rstrip('/'),'Referer':origins[0],'x-toonflow-workspace':'1'}
    with raw.expect_response(lambda r:urlsplit(r.url).path=='/api/nodes/get',timeout=16500) as upper:start(raw)
    info,=[node for node in upper.value.json()['data'] if node['name']=='trumanMap']
    address=info['url']
    assert re.fullmatch('/api/nodes/files[?]name=trumanMap&v=[0-9a-f]{16}',address)
    raw.wait_for_timeout(900)
    assert not raw.locator('button.closeStudio:visible').count()
    raw.screenshot(path=out/'version-rejected.png',animations='disabled')
    digests=[]
    for link in (address,address.split('&')[0]):
        reply=raw.context.request.get(origins[0].rstrip('/')+link,headers=headers,max_redirects=0)
        assert reply.status==200,(link,reply.status)
        digests.append(hashlib.sha256(reply.body()).hexdigest())
    assert digests[0]==digests[1] and digests[0].startswith(address.split('&v=')[1])
    compatibility.update({'from':address,'to':address.split('&')[0],'pluginSha256':digests[0]})
    events.append(dict(scope='original UI only',originalVersionRejected=True,compatibility=compatibility))
    print('check identical plugin',digests[0],flush=True)
    raw.goto(origins[0]+'#/home',wait_until='domcontentloaded')
    raw.locator('.promptCard textarea:visible').first.wait_for(timeout=22000)
    mesh=ROOT/'studio/fari/services/web/toonflow/deploy/motion/runtime/science3d/models/disc-brake-caliper.glb'
    binary=mesh.read_bytes()
    assert binary.startswith(b'glTF')
    for p in pages:
        start(p)
        wait_for_scene(p)
        panel=p.locator('.assetShelf:visible').first
        if not panel.is_visible():p.locator('button[title="素材库"]:visible,button[title*="Asset" i]:visible').first.click()
        field=panel.locator('input[type=file]').first
        expect(field).to_be_enabled(timeout=12000)
        with p.expect_response(lambda r:urlsplit(r.url).path.endswith('/files/write') and '.glb' in r.url,timeout=25000) as response:
            field.set_input_files(str(mesh))
        assert response.value.ok
        p.wait_for_timeout(2250)
        if width<650:
            p.locator('.closeAssets:visible').first.click()
            p.wait_for_timeout(500)
    note='原版固定服务带版本号，原界面拒绝加载。仅原版通过本机清单的无版本号分支复测，插件字节一致。本站直接加载带版本号插件。'
    capture('V07-35','白模 · 导入同一 GLB','.sceneStudio:visible',note+'两端均上传相同的本地制动盘模型。')
    for i,p in enumerate(pages):
        write=next(t for t in uploads[i] if t[0]=='write')
        _,folder,key=write
        button=p.locator('button.closeStudio:visible').first
        button.click(timeout=24000)
        button.wait_for(state='hidden',timeout=18000)
        prev=len(uploads[i])
        p.locator('.sceneGrid .projectEntry:visible').first.click(timeout=14500)
        wait_for_scene(p)
        for _ in range(65):
            if ('read',folder,key) in uploads[i][prev:]:break
            p.wait_for_timeout(220)
        assert ('read',folder,key) in uploads[i][prev:],(i,len(uploads[i][prev:]))
        prefix=origins[i]+'api/workspaces/files/'
        h=dict(headers,Origin=origins[i].rstrip('/'),Referer=origins[i])
        binary_reply=p.context.request.get(prefix+'read',params={'directory':folder,'path':key},headers=h)
        archive=p.context.request.get(prefix+'export',params={'directory':folder},headers=h)
        assert binary_reply.status==archive.status==200
        assert binary_reply.body()==binary
        with zipfile.ZipFile(io.BytesIO(archive.body())) as z:assert z.read(key)==binary and '白模预演.json' in z.namelist()
        events.append(dict(side=sides[i],readAfterReopen=True,workspaceDownload=True,zip=True,bytes=len(binary),sha256=hashlib.sha256(binary).hexdigest()))
        p.wait_for_timeout(1100)
    capture('V07-36','白模 · 重开归档','.sceneStudio:visible',note+'两端均重新读取同一场景文件，独立下载和项目压缩包中的 GLB 与原始素材一致。')
def execute():
    if PART=='delegate':delegation()
    elif PART=='edit':edit()
    elif PART=='forms':forms()
    elif PART=='rename':rename()
    elif PART=='space':space()
    else:raise RuntimeError('Unknown group')
with sync_playwright() as play:
    browser=play.chromium.launch(channel='chrome',headless=True,args=['--enable-unsafe-swiftshader'])
    try:
        for i in range(2):
            ctx=browser.new_context(viewport=dict(width=width,height=900 if width>650 else 844),locale=loc('zh-CN','en-US'),service_workers='block')
            ctx.set_default_timeout(10000)
            ctx.route('**/*',route_local)
            for cookie in (auth['app'] if i else [auth['raw']]):
                n,v=cookie.split('=',1)
                ctx.add_cookies([dict(name=n,value=v,domain='127.0.0.1',path='/chat/' if n=='cb_chat' else '/',httpOnly=True)])
            if i:assert ctx.request.get('http://127.0.0.1:'+str(base)+'/chat/studio/?lang='+lang,max_redirects=0).status==303
            pages.append(ctx.new_page())
        execute()
        print('PASS',PART,case,browser.version,flush=True)
    except Exception as e:
        print('fail',(str(e)or type(e).__name__).splitlines()[0][:152],flush=True)
        print('diagnostic stage',[(s.name,s.lineno) for s in traceback.extract_tb(e.__traceback__)][:7],flush=True)
        for p,side in zip(pages,sides):
            print('diagnostic',side,p.locator('body').inner_text()[-213:].replace('\n',' '),flush=True)
            p.screenshot(path=out/('diagnostic-'+side+'.png'),animations='disabled')
        raise
    finally:
        publish()
        browser.close()
