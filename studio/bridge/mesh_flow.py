"""Non-generative GLB upload and project download through an isolated local workbench."""
from urllib.parse import parse_qs,urlsplit
import hashlib,uuid,zipfile,io,re
from playwright.sync_api import expect

def run(p,origin,root,out,reference=None,capture=None):
    assert urlsplit(origin).hostname=='127.0.0.1'
    mesh=root/'studio/fari/services/web/toonflow/deploy/motion/runtime/science3d/models/disc-brake-caliper.glb'
    raw=mesh.read_bytes()
    assert raw[:4]==b'glTF'
    calls=[]
    files=[]
    def observed(r):
        url=urlsplit(r.url)
        calls.append((url.path,r.status))
        if url.path.startswith('/api/workspaces/files/') and r.status==200:
            q=parse_qs(url.query)
            if q.get('path',[''])[0].endswith('.glb'):
                files.append((url.path,q['directory'][0],q['path'][0]))
                print('check GLB',url.path,r.status,flush=True)
    p.on('response',observed)
    if not reference:
        p.goto(origin+'#/home',wait_until='domcontentloaded')
        p.locator('.promptCard textarea:visible').first.wait_for(timeout=25000)
    for side in ([reference,p] if reference else [p]):
        if side.viewport_size['width']<650 and not side.locator('#homeSidebar.drawerOpen').count():
            side.locator('button[aria-controls=homeSidebar]:visible:not(.globalRailToggle)').first.click()
            side.wait_for_timeout(310)
        side.locator('.globalRailNav button.sidebarItem').nth(6).click()
        side.locator('.sceneCreate:visible').first.click(timeout=23000)
    close=p.locator('button.closeStudio:visible').first
    close.wait_for(timeout=30000)
    def inspect_dock():
        labels=p.locator('.sceneStudio .worldDock > button > span:visible').evaluate_all("""els => els.map(el=>{
          const rect=el.getBoundingClientRect(), button=el.parentElement.getBoundingClientRect(), bar=el.closest('.worldDock');
          return {label:el.textContent,fit:rect.left>=button.left-1&&rect.right<=button.right+1&&
            rect.bottom<=button.bottom+1&&rect.top>=button.top-1&&el.scrollWidth<=el.clientWidth+1&&bar.scrollWidth<=bar.clientWidth+1}
        })""")
        print('check dock',labels,flush=True)
        assert len(labels)==4 and all(row['fit'] for row in labels),labels
    opener=p.locator('button[title="素材库"]:visible,button[title*="Asset" i]:visible').first
    panel=p.locator('.assetShelf:visible').first
    if not panel.is_visible():opener.click()
    panel.wait_for(timeout=13000)
    upload=panel.locator('input[type=file]').first
    expect(upload).to_be_enabled(timeout=18000)
    upload.set_input_files(dict(name='not-a-model.glb',mimeType='model/gltf-binary',buffer=b'not glTF'))
    p.wait_for_timeout(1200)
    error=p.locator('.studioNotice:visible').first
    assert not files
    if error.count():
        print('check invalid model alert',error.inner_text().strip()[:93],flush=True)
        error.locator('button').first.click()
    print('check GLB invalid binary did not reach workspace',flush=True)
    with p.expect_response(lambda r:urlsplit(r.url).path.endswith('/files/write') and '.glb' in r.url,timeout=25000) as res:
        upload.set_input_files(str(mesh))
    assert res.value.status==200
    directory,path=files[0][1:]
    p.wait_for_timeout(2200)
    if capture:
        state='对照端按原代码校验节点地址，版本后缀不匹配，保留场景列表。' if not reference.locator('button.closeStudio:visible').count() else '对照端保留原场景编辑器。'
        if p.viewport_size['width']<650:
            p.locator('.closeAssets:visible').first.click()
            p.wait_for_timeout(420)
        inspect_dock()
        capture('V07-35','白模 · 导入本地 GLB',state+'本站通过素材库导入 15020 字节自包含模型，无模型生成。')
    else:p.screenshot(path=out/'glb-import.jpg',type='jpeg',quality=84)
    close.click(timeout=30000)
    close.wait_for(state='hidden',timeout=30000)
    card=p.locator('.sceneGrid .projectEntry:visible').first
    card.wait_for(timeout=20000)
    assert any(i[0].endswith('/write') for i in files)
    prior=len(files)
    card.click()
    close.wait_for(timeout=30000)
    for _ in range(60):
        p.wait_for_timeout(250)
        if any(i[0].endswith('/read') and i[1:]==(directory,path) for i in files[prior:]):break
    assert any(i[0].endswith('/read') and i[1:]==(directory,path) for i in files[prior:]),len(files)
    p.wait_for_timeout(1750)
    if not capture:p.screenshot(path=out/'glb-reopen.jpg',type='jpeg',quality=84)
    print('check GLB saved, closed and reopened same project model',flush=True)
    headers={'x-toonflow-workspace':'1','Origin':origin.rstrip('/'),'Referer':origin}
    get=lambda ctx,action,query:ctx.request.get(origin+'api/workspaces/files/'+action,params=query,headers=headers,max_redirects=0)
    ref={'directory':directory,'path':path}
    read=get(p.context,'read',ref)
    print('check GLB file download',read.status,read.headers.get('content-type'),len(read.body()),flush=True)
    assert read.status==200 and read.body()==raw
    export=get(p.context,'export',{'directory':directory})
    print('check GLB project download',export.status,export.headers.get('content-type'),flush=True)
    assert export.status==200
    with zipfile.ZipFile(io.BytesIO(export.body())) as z:
        assert z.read(path)==raw and '白模预演.json' in z.namelist()
    ghost=p.context.browser.new_context(service_workers='block')
    for action,query in [('read',ref),('export',{'directory':directory})]:
        blocked=get(ghost,action,query)
        print('check guest',action,blocked.status,flush=True)
        assert blocked.status in (401,403,404) and raw not in blocked.body()
    world={'directory':directory,'worldTaskId':str(uuid.uuid4())}
    visit={'id':str(uuid.uuid4())}
    for ctx,name in [(p.context,'owner'),(ghost,'guest')]:
        for action,params in [('quote',{'maximumSeconds':60}),('start',{**visit,'maximumSeconds':60}),('status',visit),('end',visit)]:
            r=ctx.request.post(origin+'api/world/adventure/'+action,headers=headers,data={**world,**params},max_redirects=0)
            print('check world',name,action,r.status,flush=True)
            assert r.status in (401,403,404),r.status
            assert not re.search(rb'"(rtc|quoteToken|durationSeconds|credits)"\s*:',r.body(),re.I),r.status
            print('check world failure fields',r.headers.get('content-type'),len(r.body()),'bytes',flush=True)
    ghost.close()
    assert not any(i.startswith('/api/faristudio/') and i.endswith(('/run','/quote','/filmRun')) for i,s in calls)
    if capture:inspect_dock()
    if capture:capture('V07-36','白模 · 重开和取回 GLB',state+'本站重开同项目后加载原文件，项目下载和单文件读取均逐字节相同。无授权访客被拒。')
    print('PASS GLB',len(raw),'bytes sha256',hashlib.sha256(raw).hexdigest(),'no media quote or dispatch',flush=True)
