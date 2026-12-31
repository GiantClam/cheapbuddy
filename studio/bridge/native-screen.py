"""Match reference and target screens via the existing fixture-only launcher."""
from pathlib import Path
from urllib.parse import urlsplit
import os,sys,pwd,re,io,json,time,fcntl
sys.path.insert(0,str(Path(pwd.getpwuid(os.getuid()).pw_dir)/'Library/Python'/f'{sys.version_info.major}.{sys.version_info.minor}'/'lib/python/site-packages'))
from PIL import Image,ImageChops
from playwright.sync_api import sync_playwright,expect
import signal,subprocess,socket,shutil,tempfile
from contextlib import contextmanager
from recovery_flow import ROOT,OUT as OLD
OUT=OLD/'round3'

@contextmanager
def host(configure=None, lane=0):
    # Reuse the isolated launcher but separate all ports, fixtures, workers and profile state.
    shell = (ROOT/'studio/checks/isolated-host.py').read_text().split('os.chdir(tmp)')[0]
    shell = shell.replace('entry/live', 'bridge/round3/recovery').replace('487', '489').replace('1488', '1588')
    shell = shell.replace("preload.mjs').read_text()", "preload.mjs').read_text().replace('entry/live','bridge/round3/recovery').replace('1488','1588')")
    if lane:
        assert lane in (1,2,3,4)
        shell=shell.replace('bridge/round3/recovery','bridge/round3/live-'+str(lane)).replace('489',str(490+lane)).replace('1588',str(1590+lane))
    ns = {}
    assert Path.cwd() == ROOT
    exec(compile(shell, 'bridge-isolated-host', 'exec'), ns)
    tmp = ns['tmp']
    local = tmp/'studio/local.mjs'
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


out=OUT/('space' if '--pair-space' in sys.argv else 'review')
out.mkdir(exist_ok=True)
layouts=('zh-1366','en-1366','zh-390','en-390')
case=next((s.split('=')[1] for s in sys.argv if s.startswith('--pair-case=')),layouts[0])
lang,dim=case.split('-')
width=int(dim)
lane=layouts.index(case)+1
base=(490+lane)*10
en=lang=='en'
def loc(zh,english):return english if en else zh

def configure(tmp):
    if '--pair-stage' in sys.argv:
        server=tmp/'studio/server.mjs'
        text=server.read_text()
        assert text.count('runtime/build/cheapbuddy/')==1
        server.write_text(text.replace('runtime/build/cheapbuddy/', 'runtime/build/cheapbuddy-edit-review/'))
    local=tmp/'studio/local.mjs'
    local.write_text(local.read_text().replace("  if(path.startsWith('/v1/')&&await media(req,res))return",
      "  if(path==='/v1/images/edits'&&req.method==='POST')appendFileSync('events','edit\\n');\n  if(path.startsWith('/v1/')&&await media(req,res))return"))
    segment='let active=false'+(ROOT/'studio/local.mjs').read_text().split('let active=false',1)[1].split("process.on('SIGUSR2'")[0]
    opts=['-B','studio/bridge/native-screen.py','--child']+[f for f in sys.argv if f.startswith('--pair-')]
    segment=segment.replace('4780',str(base)).replace("['studio/compare.py']",json.dumps(opts))
    local.write_text(local.read_text()+'\n'+segment+'\nsetTimeout(()=>compare().catch(e=>console.log("fixture error",e.message)),250)\n')
if '--child' not in sys.argv:
    with host(configure,lane) as tmp:
        n=0
        for i in range(1200):
            lines=(tmp/'temp.log').read_text().splitlines()
            for line in lines[n:]:
                if line.startswith(('paired ','check ','fail ','diagnostic ','Screen comparison finished','fixture error','PASS ')):
                    print(line[:320],flush=True)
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
assert tmp.parent==OUT/('live-'+str(lane)) and tmp.name.startswith('run-')
auth=json.load(sys.stdin)
origins=['http://127.0.0.1:'+str(base+i)+'/' for i in (1,2)]
sides=['fari','cheapbuddy']
segments_only='--pair-scroll' in sys.argv
recapture='--pair-refresh' in sys.argv
if segments_only or recapture:
    sys.path.insert(0,str(ROOT/'studio/checks'))
    from scroll_review import generate,manifest
    scroll_out=out/'segments'/case
    if (scroll_out/'audit.json').exists():manifest.update(json.loads((scroll_out/'audit.json').read_text()))
doc=out/'index.json'
data=json.loads(doc.read_text()) if doc.exists() else {}
rows=data.get('pairs',[])
blocked=data.get('blocked',[])
def publish():
    if segments_only:return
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
    if segments_only:
        assert any(r['id']==ident for r in rows),ident
        if ident not in manifest:
            count=generate(pages,ident,folder=scroll_out)
            print('check scroll',ident,count,flush=True)
        return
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
    if recapture:
        count=generate(pages,ident,folder=scroll_out)
        print('check scroll',ident,count,flush=True)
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
        import traceback
        print('diagnostic stage',[(s.name,s.lineno) for s in traceback.extract_tb(e.__traceback__)][:5],flush=True)
        print('diagnostic status',pages[-1].locator('body').inner_text()[-187:].replace('\n',' '),flush=True)
        if segments_only:raise
        ident=key+'-'+case
        blocked[:]=[row for row in blocked if row['id']!=ident]
        blocked.append(dict(id=ident,role='user',path='#/home',reason=reason,proof=reason))
        for p,side in zip(pages,sides):
            print('diagnostic',side,p.locator('body').inner_text()[:157].replace('\n',' '),flush=True)
            p.screenshot(path=out/(ident+'-blocked-'+side+'.png'))
        publish()
        return False

seen={}
meta=json.loads(subprocess.check_output(['node','--disable-warning=MODULE_TYPELESS_PACKAGE_JSON','--input-type=module','-e',"""
import {nativeCatalog} from './studio/bridge/native-catalog.mjs'
import {quickWorkflows} from './studio/fari/services/web/toonflow/deploy/modes/ui/quickMedia.ts'
// Only the reference browser sees provider metadata. No endpoint or price
// from the original supplier may be used in either browser.
const labels={atlasStudio:'Atlas Cloud',atlasCreativeStudio:'Atlas Cloud',bailianStudio:'Alibaba Bailian',bailianBeijingStudio:'Alibaba Bailian',bailianWorldStudio:'Bailian HappyOyster'}
const entries=(await nativeCatalog()).map(({nativeProviderId,upstreamModelId,costPrice,salePrice,enabled,...row})=>({
 ...row,providerLabel:labels[nativeProviderId],supportsPrice:false,priceLabel:'',detailLoaded:true,requiresDetailFetch:false}))
console.log(JSON.stringify({entries,quickWorkflows}))
"""],cwd=ROOT))
assert len(meta['entries'])==649
def route_local(r):
    target=urlsplit(r.request.url)
    raw=target.port==base+1
    if target.netloc not in ['127.0.0.1:'+str(base+k) for k in range(3)]:return r.abort()
    if raw and target.path=='/api/ai/media/models':
        return r.fulfill(status=200,json={'code':200,'data':meta['entries']})
    if raw and target.path.startswith('/api/faristudio/') and target.path.endswith(('/quote','/run','/filmRun')):
        return r.fulfill(status=422,json={'code':422,'message':'Read-only local reference catalog.'})
    return r.continue_()
def navigate(p,c):
    p.locator('nav.tools .toolChoices button').nth(['image','video','audio','3d'].index(c)+1).click()
    p.locator('form.input:visible').first.wait_for()
    p.wait_for_timeout(280)
def enter():
    home()
    for p in pages:
        p.get_by_text(loc('快速模式','Quick generate'),exact=True).first.click(timeout=17000)
        navigate(p,'image')
def observe(p,r):
    path=urlsplit(r.url).path
    if path=='/api/ai/media/models' and r.ok:
        print('check catalog',pages.index(p),len(r.json()['data']),flush=True)
    if '/faristudio/' in path and path.endswith(('/run','/quote','/models')) or '/world/adventure/' in path:
        item=r.json() if r.headers.get('content-type','').startswith('application/json') else {}
        body=r.request.post_data_json if r.request.method=='POST' else {}
        print('check http',pages.index(p),r.status,path,str(item.get('message',''))[:145],
              (body.get('parameters') or {}).get('modelId'),len(item.get('data') or []) if isinstance(item.get('data'),(list,dict)) else '-',flush=True)
    if r.status>=400:print('check status',r.status,path[:100],flush=True)
def show_options():
    enter()
    panel=pages[1].locator('details.cbMethods:visible').first
    for c in ['image','video','audio','3d']:
        for p in pages:navigate(p,c)
        if panel.get_attribute('open') is None:panel.locator('summary').click()
        rows=panel.locator('button').evaluate_all('els=>els.map(el=>[el.dataset.cbMethod,el.dataset.available])')
        print('diagnostic',c,len(rows),'available',sum(1 for k,v in rows if v=='true'),'missing',[k for k,v in rows if v!='true'],flush=True)
        pages[1].screenshot(path=OUT/('options-'+c+'-'+case+'.png'))
    print('PASS catalog',case,flush=True)
def open_method(p,method,category):
    if p==pages[1]:
        panel=p.locator('details.cbMethods:visible').first
        if panel.get_attribute('open') is None:panel.locator('summary').click()
        btn=panel.locator('button[data-cb-method="'+method+'"]')
        active=btn.get_attribute('data-available')=='true'
        name=btn.locator('span').inner_text()
        btn.click()
        if active:
            assert btn.get_attribute('aria-pressed')=='true',method
        else:
            p.locator('[data-cb-preview="'+method+'"]').wait_for(timeout=2000)
        return active,name
    wf=list(meta['quickWorkflows'][category].values())
    index=next((i for i,values in enumerate(wf) if method in values),None)
    controls=p.locator('form.input:visible .workflows button')
    if index!=None and controls.count()>index:
        if controls.nth(index).get_attribute('aria-pressed')!='true':
            controls.nth(index).click()
            p.wait_for_timeout(100)
    picker=p.locator('.inputMethod select:visible').first
    if picker.count() and picker.locator('option[value="'+method+'"]').count():
        picker.select_option(value=method)
        return True
    return index!=None and len(wf[index])==1 and controls.count()>index
def source_only():
    p=pages[0]
    p.goto(origins[0]+'#/home',wait_until='domcontentloaded')
    p.get_by_text(loc('快速模式','Quick generate'),exact=True).first.click(timeout=17000)
    for c in ['image','video','audio','3d']:
        navigate(p,c)
        for group in meta['quickWorkflows'][c].values():
            for method in group:
                ok=open_method(p,method,c)
                print('check baseline',c,method,ok,flush=True)
    print('PASS baseline',case,flush=True)
def all_methods():
    enter()
    registry=(ROOT.parent/'openspec/changes/add-fari-text-chat/input/tool-register.md').read_text()
    keys={name:code for code,name in re.findall(r'^\| (I\d+) \| (\w+) \|',registry,re.M)}
    idx=80
    disabled=0
    for c in ['image','video','audio','3d']:
        for p in pages:navigate(p,c)
        panel=pages[1].locator('details.cbMethods:visible').first
        if panel.get_attribute('open') is None:panel.locator('summary').click()
        methods=panel.locator('button').evaluate_all('els=>els.map(el=>el.dataset.cbMethod)')
        for m in methods:
            baseline=open_method(pages[0],m,c)
            active,name=open_method(pages[1],m,c)
            pages[1].wait_for_timeout(200)
            print('check active',m,active,flush=True)
            seen[m]=True
            target=pages[1]
            disabled_models=target.locator('form.input:visible .cbUnavailable:visible').first
            if not active:
                disabled+=1
                if disabled_models.count():
                    disabled_models.locator('summary').click()
                    blocked_items=disabled_models.locator('button:disabled').count()
                    assert blocked_items>0
                assert target.locator('form.input:visible button[type=submit]:enabled').count()==0
                target.locator('.cbPreview:visible').first.evaluate("el=>el.scrollIntoView({block:'start'})")
            else:
                target.locator('form.input:visible .modelCard:visible').first.scroll_into_view_if_needed()
            proof=('本站分组已有授权线路，已打开原生表单，未提交。' if active else '无本站适用费率，查看原版选项及原因，禁止提交。')
            proof+='对照版仅加载 649 条原生元数据，禁止计费。'
            if not baseline:proof+='原版没有提供该输入的独立下拉项，保留同分类状态。'
            capture('V06-'+str(idx),keys[m]+' · '+c+' · '+name,proof)
            idx+=1
    assert set(keys)==set(seen),sorted(set(keys)-set(seen))
    print('check disabled',disabled,'available',idx-80-disabled,flush=True)
    assert disabled==45,disabled
    print('PASS',case,len(seen),'native intents,',idx-80,'positions',flush=True)

def edits(key,count,model):
    before=(tmp/'events').read_text().splitlines().count('edit')
    enter()
    p=pages[1]
    method='singleImage' if count==1 else 'multiReference'
    tag='I002 单图' if count==1 else 'I003 多图'
    original=open_method(pages[0],method,'image')
    assert original,method
    assert open_method(p,method,'image')[0]
    p.locator('form.input .modelCard:visible').first.click()
    p.locator('.modelPicker:visible input[type=search]').first.fill(model)
    p.locator('.modelPicker:visible button.quickModelOption:visible').filter(has_text=model).first.click()
    p.wait_for_timeout(520)
    picker=p.locator('.inputMethod select:visible').first
    if picker.count() and picker.input_value()!=method:picker.select_option(method)
    p.locator('form.input textarea:visible').first.fill(loc('将圆形改成蓝色，背景保持简洁。','Make the circle blue and keep the background simple.'))
    for i in range(count):
        slot=p.locator('form.input .quickReferences .referenceUpload').nth(i)
        control=slot.locator('input[type=file]')
        control.set_input_files(str(OLD/'manual-06-image.png' if i==0 else ROOT/'public/fari/opuscar/bauhaus-shapes.png'))
        expect(slot).to_have_attribute('data-filled','true',timeout=14500)
    p.wait_for_timeout(1400)
    print('diagnostic edit',tag,model,p.locator('form.input').first.inner_text()[-284:].replace('\n',' '),flush=True)
    btn=p.locator('form.input button[type=submit][data-quoted]:visible').first
    btn.wait_for(timeout=14000)
    assert (tmp/'events').read_text().splitlines().count('edit')==before
    p.locator('.cbFunding:visible').first.wait_for(timeout=9000)
    assert '$' in p.locator('.cbFunding:visible').first.inner_text()
    terms=p.locator('form.input .submit').first.inner_text()
    assert ('Media wallet' if en else '媒体钱包') in terms
    assert ('quota unit' if en else '制作配额') in btn.inner_text()
    assert not re.search(r'credits|积分|1 quota units',terms,re.I),terms[-150:]
    print('check terms',btn.inner_text().strip(),flush=True)
    capture('V06-'+str(key),tag+' · '+model+' 报价','左侧保留原版只读表单。右侧上传 '+str(count)+' 份素材，查看一张成图的媒体钱包报价，尚未提交。')
    with p.expect_response(lambda r:r.request.method=='POST' and urlsplit(r.url).path=='/api/faristudio/run',timeout=24000) as got:
        btn.click()
    response=got.value
    assert response.ok,response.status
    p.wait_for_timeout(1650)
    print('diagnostic edit submit',tag,p.locator('body').inner_text()[-233:].replace('\n',' '),flush=True)
    capture('V06-'+str(key+1),tag+' · '+model+' 确认制作','按原表单点击确认，工作台接受派单。对照版只读。')
    output=p.locator('.output .detail .resultMedia img, .output .detail .mediaSurface img').first
    output.wait_for(timeout=23000)
    size=output.evaluate('async el=>{await el.decode();return [el.naturalWidth,el.naturalHeight]}')
    assert size==[1024,1024],size
    with p.expect_download(timeout=11000) as downloaded:
        p.locator('.output .detail a[download]').first.click()
    imagePath=(tmp if segments_only else OUT)/(tag[:4]+'-'+model+'-'+case+'.png')
    downloaded.value.save_as(imagePath)
    with Image.open(imagePath) as verified:assert verified.size==(1024,1024)
    assert (tmp/'events').read_text().splitlines().count('edit')==before+1
    print('PASS edit',case,tag,model,'one dispatch',size,flush=True)
    capture('V06-'+str(key+2),tag+' · '+model+' 交付','仅一次本站图片编辑接口请求，收到并下载 1024 × 1024 模拟结果。对照版未下单。')
with sync_playwright() as play:
    browser=play.chromium.launch(channel='chrome',headless=True,args=['--enable-unsafe-swiftshader'])
    pages=[]
    for i in range(2):
        ctx=browser.new_context(viewport=dict(width=width,height=900 if width>650 else 844),locale=loc('zh-CN','en-US'),service_workers='block')
        ctx.set_default_timeout(11000)
        ctx.route('**/*',route_local)
        for cookie in (auth['app'] if i else [auth['raw']]):
            n,v=cookie.split('=',1)
            ctx.add_cookies([dict(name=n,value=v,domain='127.0.0.1',path='/chat/' if n=='cb_chat' else '/',httpOnly=True)])
        if i:assert ctx.request.get('http://127.0.0.1:'+str(base)+'/chat/studio/?lang='+lang,max_redirects=0).status==303
        pages.append(ctx.new_page())

    for p in pages:
        p.on('response',lambda r,p=p:observe(p,r))
        p.on('pageerror',lambda error:print('diagnostic page error',str(error)[:185],flush=True))
    if '--pair-space' in sys.argv:
        from mesh_flow import run
        home()
        note('V07-35',lambda:run(pages[1],origins[1],ROOT,OUT,pages[0],capture))
    if '--pair-mesh' in sys.argv:
        from mesh_flow import run
        run(pages[1],origins[1],ROOT,OUT)
    if '--pair-source' in sys.argv:source_only()
    if '--pair-options' in sys.argv:note('V06-80',show_options)
    if '--pair-methods' in sys.argv:note('V06-80',all_methods)
    if '--pair-edit' in sys.argv:
        note('V06-134',lambda:edits(134,1,'gpt-image-2.5'))
        note('V06-137',lambda:edits(137,2,'gpt-image-2.6'))
    browser.close()
if '--pair-mesh' not in sys.argv:publish()
