"""Independent result-state captures. Disposable Go screenshots fixture only."""
from pathlib import Path
import os,json,urllib.request,re,traceback,sys,shutil,tempfile
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright
from visual_audit import js,root
HERE=Path(__file__).resolve().parent
work=root/'.local/market'
out=root/'test-results/market/extra'
base=os.environ['MKT_TEST_SERVER']
secret=os.environ['MKT_TEST_SECRET']
suite=os.environ['MARKET_A16_EXTRA']
assert re.fullmatch(r'http://127\.0\.0\.1:\d+',base)
if suite=='skills' and not os.getenv('MKT_PERSONAL_BASE'):
    with tempfile.TemporaryDirectory(dir=work) as tmp:
        import subprocess
        sub=subprocess.run([shutil.which('bun') or work.parent/'bin/bun',HERE/'verify-routes.mjs'],env=dict(os.environ,CB_MARKET_SECRET=secret,MKT_TEST_SPOOL=tmp))
        sys.exit(sub.returncode)
img=root/'studio/fari/services/web/public/fari/studio/skills'
if not img.is_dir():img=root/'.local/entry-assets/services/web/public/fari/studio/skills'
def rx(p):return re.compile(p,re.I)
def run(browser,lang,w,h,side):
    target=side=='target'
    ops=suite=='operations'
    person={'admin':103,'creator':101,'operations':103,'skills':102}[suite]
    role={'admin':'reviewer','creator':'creator','operations':'operator','skills':'buyer'}[suite]
    path={'admin':'/admin/skill-market','creator':'/creator/earnings','operations':'/admin/operations','skills':'/skills'}[suite]
    ctx=browser.new_context(viewport=dict(width=w,height=h),locale=lang,timezone_id='Asia/Shanghai',service_workers='block',device_scale_factor=1,reduced_motion='reduce')
    p=ctx.new_page()
    p.set_default_timeout(9000)
    errors=[];responses=[]
    p.on('pageerror',lambda error:errors.append(str(error)[:100]))
    personal=user_seed=1100+w*10+int(target)+int(lang=='en')*2
    def reset():
        with urllib.request.urlopen(urllib.request.Request(base+'/__reset_capture',method='POST',headers={'Authorization':'Bearer '+secret})) as r:assert r.status==204
    def serve(r,url,headers):
        req=r.request
        rs=r.fetch(url=url,headers={**req.headers,**headers},max_redirects=0)
        if req.method!='GET' or rs.status>=400:
            responses.append([req.method,urlsplit(url).path,rs.status])
            if rs.status>=400:print('FIXTURE',responses[-1],rs.text()[:155],flush=True)
        return r.fulfill(response=rs)
    def route(r):
        req=r.request
        if not req.url.startswith(base+'/'):return r.abort()
        addr=req.url.removeprefix(base).removeprefix('/chat/api/market')
        clean=urlsplit(addr).path
        if suite=='skills':return skillsRoute(r,clean)
        if not target:
            if clean==path:return r.fulfill(path=work/'reference'/(suite+'.html'))
            if re.fullmatch(r'/assets/(admin|creator|operations)\.(js|css)',clean):return r.fulfill(path=work/'reference'/Path(clean).name)
        if ops:return serve(r,base+'/chat/api/market'+addr,{'Authorization':'Bearer '+secret,'X-Fixture-User':'103'})
        if req.resource_type=='image':return r.abort()
        return serve(r,base+addr,{'Authorization':'Bearer '+secret,'X-Cheapbuddy-User-Id':str(person)})
    p.route('**/*',route)
    def visit(view='',tab=''):
        if not ops:reset()
        addr=base+('/chat/api/market' if target and suite!='skills' else '')+path
        if ops:addr+='?view='+view+'&lang='+lang+('&tab='+tab if tab else '')
        p.goto(addr,wait_until='domcontentloaded')
        p.evaluate('document.fonts.ready')
        if ops:p.locator('#app').wait_for()
    def btn(pat):return p.get_by_role('button',name=rx(pat)).first
    def click(pat):btn(pat).click()
    def wait(pat):p.get_by_text(rx(pat)).first.wait_for()
    def snap(code,title,dialog=False,note=''):
        name=f'{code}-{lang}-{w}'
        if os.getenv('MKT_EXTRA_ONLY') and not re.search(os.environ['MKT_EXTRA_ONLY'],code):return
        f=out/name;f.mkdir(exist_ok=True,parents=True)
        p.mouse.move(0,0)
        if suite=='skills':
            if not dialog:p.locator('.el-dialog:visible').first.wait_for(state='hidden')
            else:p.wait_for_timeout(430)
        if not dialog:p.evaluate('''() => {window.scrollTo(0,0); for (const e of document.querySelectorAll("div:has(>table)")) e.scrollLeft=0}''')
        p.wait_for_timeout(290)
        assert not errors,errors
        if os.getenv('MARKET_SEGMENTS')=='1':
            from segments import capture
            return capture(p,name,not target,suite)
        data=p.evaluate(js)
        assert data['rows']>0,(name,'blank')
        data.update(step=title,role=role,lang=lang,code=code,note=note)
        (f/(side+'.json')).write_text(json.dumps(data,ensure_ascii=False))
        p.screenshot(path=f/(side+'.png'),full_page=not dialog,animations='disabled',caret='hide')
        print('EXTRA',side,name,data['documentWidth'],data['warnings'],data['critical'],flush=True)
    def submit(pat,status=True):
        with p.expect_response(lambda x:x.request.method in ('POST','PUT','PATCH','DELETE')) as r:click(pat)
        assert r.value.ok==status,(pat,r.value.status,r.value.text()[:220])
    def admin():
        for i,v,title in [(16,'approved','批准上架'),(17,'changes_requested','退回修改'),(18,'rejected','拒绝上架')]:
            visit();click('审阅指令|Inspect & Review')
            dialog=p.get_by_role('dialog')
            dialog.locator('select').select_option(v)
            dialog.locator('textarea').fill('审核记录 · Local fixture')
            submit('确认提交审核结论|Submit Review Decision')
            wait('已完成审核|Reviewed #')
            snap('V11-'+str(i),'审阅新版本 → '+title)
        for i,pat,title in [(19,'制单核对|Prepare','核对并制单'),(20,'驳回退回余额|^Reject$','驳回退回余额'),(22,'复核并确认|Approve & Settle','异人复核与本地回执通过')]:
            visit();click(r'^2\. ');click(pat)
            dialog=p.get_by_role('dialog')
            uid=re.search('Creator: #([0-9]+)',dialog.inner_text())[1]
            dialog.locator('input').last.fill('核对记录 · Local fixture')
            confirm='确认执行并记录审计日志|Confirm & Record Audit Log'
            if i==22:
                dialog.locator('input').first.fill('unverified')
                submit(confirm,False)
                if target:dialog.get_by_role('alert').filter(has_text=rx('未找到匹配的本地付款回执|No matching local payout receipt')).wait_for()
                snap('V11-21','异人复核 → 未登记回执拦截',True,'模拟回执校验失败，保持弹窗以便更正。')
                dialog.locator('input').first.fill('ui-fixture-2250')
            submit(confirm)
            wait('已执行 |Payout .* updated')
            snap('V11-'+str(i),'提现单 → '+title)
        for i,pat,title in [(23,'批准退分|Approve Refund','批准退分'),(24,'驳回并解冻|Reject & Unfreeze','驳回并解冻')]:
            visit();click(r'^3\. ');click(pat)
            p.get_by_role('dialog').locator('textarea').fill('复核记录 · Local fixture')
            submit('确认裁决|Confirm Resolution');wait('退分申诉.*已处理|Refund .* resolved')
            snap('V11-'+str(i),'异常交付 → '+title)
        visit();click(r'^4\. ')
        form=p.locator('form').first
        form.locator('input[type=number]').first.fill(uid)
        form.locator('input[type=number]').last.fill('1000')
        form.locator('input').last.fill('合规记录 · Local fixture')
        form.locator('button[type=submit]').click()
        wait('已更新创作者|Updated creator')
        snap('V11-25','税务核验提交 → 预提比例登记')
        visit();click(r'^5\. ');click('点击关闭|Click to Disable')
        p.get_by_role('dialog').locator('input').fill('开关记录 · Local fixture')
        submit('确认切换|Confirm Toggle');wait('开关 .* 已更新|Flag .* updated')
        snap('V11-26','灰度开关关闭 → 操作结果与审计')
    def creator():
        nonlocal person,role
        def composer():
            visit();click('我的 Skill|My Skills');click('发布新 Skill|Publish New Skill')
            p.get_by_label(rx('Skill 标题|Skill Title')).fill('本地样例导演')
            p.get_by_label(rx('一句话简介|Short Summary')).fill('产品短片分镜')
            p.get_by_role('checkbox').first.check()
            p.locator('textarea').first.fill('确认商品名称，输出三镜头分镜计划。')
        composer();submit('仅保存草稿|Save Draft')
        wait('Skill 草稿已保存|Skill draft saved');snap('V10-10','创作者 → 仅保存草稿')
        visit();click('我的 Skill|My Skills');submit('停止新销售|Stop Sales')
        wait('已停止新用户购买|Stopped new sales');snap('V10-11','停售成功 → 已购权益保留')
        visit();click('创作者与税务档案|Creator & Tax Profile');submit('保存创作者资料|Save Creator Profile')
        wait('创作者公开资料与协议签署状态已保存|Creator profile saved');snap('V10-12','资料与协议保存成功')
        p.locator('input[placeholder*="acct_"]').fill('mock_***4689')
        submit('提交收款与税务档案|Save Payout & Tax Profile')
        wait('48 小时提现安全冷静期至|48h security cooldown until');snap('V10-13','模拟收款账户变更 → 48 小时冷静期')
        visit();click('脱敏流水|Ledger & CSV')
        with p.expect_download() as d:click('导出对账 CSV|Export CSV')
        assert d.value.path().stat().st_size>50 and d.value.suggested_filename.endswith('.csv')
        snap('V10-14','导出脱敏 CSV → 浏览器接收文件','', '以下载事件和文件字节为准，原页面无另一个确认弹窗。')
        person=102;role='buyer'
        visit();click('我购买的 Skill|My Unlocked Skills')
        submit('在 @ 中隐藏|Hide in @');btn('恢复显示|Show in @').wait_for()
        snap('V09-23','买家已购 → 从 @ 选择器隐藏')
        submit('恢复显示|Show in @')
        btn('恢复显示|Show in @').wait_for(state='hidden')
        snap('V09-24','买家已购 → 恢复 @ 选择器')
        person=101;role='creator'
        composer()
        p.get_by_label(rx('一句话简介|Short Summary')).fill('contraband_violation')
        submit('提交上架审核|Submit for Review',False)
        snap('V10-15','提交失败 → 本地内容审核拒绝')
    github_attempt=0
    def skillsRoute(r,key):
        nonlocal github_attempt
        req=r.request
        if key=='/assets/cb-manrope.woff2':return r.fulfill(path=root/'src/fonts/manrope-latin.woff2')
        if key=='/assets/cb-dm-mono.woff2':return r.fulfill(path=root/'src/fonts/dm-mono-400.woff2')
        if key=='/market-theme.css':return r.fulfill(path=root/'studio/theme.css')
        if key=='/skills':
            theme='class="fari-tv-managed" theme-mode="dark"' if target else ''
            link='<link rel="stylesheet" href="/market-theme.css">' if target else ''
            return r.fulfill(content_type='text/html; charset=utf-8',body=f'<!doctype html><html lang="{lang}" {theme}><head><meta charset="UTF-8"><link rel="stylesheet" href="/skills.css">{link}</head><body><div id="app"></div><script type="module" src="/skills.js"></script></body></html>')
        if key in ('/skills.css','/skills.js'):return r.fulfill(path=work/('public' if target else 'reference')/key[1:])
        if key.startswith('/fari/studio/skills/'):return r.fulfill(path=img/Path(key).name)
        if key=='/api/faristudio/personalSkills/importGithub':
            github_attempt+=1
            if github_attempt==1:return r.fulfill(status=422,json={'error':{'message':'未找到 SKILL.md' if lang=='zh-CN' else 'No SKILL.md found'}})
            return r.fulfill(json={'data':{'fields':fields,'source':{'kind':'github','repo':'local-fixtures/storyboard','path':'SKILL.md'}}})
        if key.startswith(('/api/faristudio/personalSkills','/api/faristudio/marketSkills')):
            local=os.environ['MKT_PERSONAL_BASE']
            assert re.fullmatch(r'http://127\.0\.0\.1:\d+',local)
            return serve(r,local+key+'?'+urlsplit(req.url).query,{'Authorization':'Bearer '+os.environ['MKT_PERSONAL_TOKEN'],'X-Fixture-User':str(person)})
        return r.abort()
    fields={'name':'本地分镜示例','summary':'三镜头分镜','scenario':'输入品牌名称','tags':['脚本'],'instructions':'根据用户的品牌与受众，逐镜头输出场景和旁白。'}
    def skills():
        nonlocal person,role
        def home(listing=''):
            p.goto(base+'/skills'+('?listingId='+listing if listing else ''),wait_until='networkidle')
            p.locator('.skBackNav' if listing else '.skExploreCard').first.wait_for()
        def new(pat):
            p.locator('.skNewBtn').click()
            p.get_by_role('menuitem',name=rx(pat)).first.click()
        def tab(pat):
            p.locator('.skFilterPill').filter(has_text=rx(pat)).first.click()
        def snap9(i,title,popup=False,note=''):snap('V09-'+str(i),title,popup,note)
        reset()
        request=urllib.request.Request(base+'/api/v1/studio/skills/catalog',headers={'Authorization':'Bearer '+secret,'X-Cheapbuddy-User-Id':'102','X-Cheapbuddy-Caller':'studio'})
        with urllib.request.urlopen(request) as listing:catalog=json.load(listing)['data']['market']
        buy=next(item['listing_id'] for item in catalog if item['title']=='社区配音工作流')
        home('mkt.'+'0'*24)
        p.locator('.skModalError').first.wait_for()
        if target:
            assert not p.locator('.skDetailPage').count()
            assert not p.locator('.skSubCanvas').get_by_text(rx(r'\$0\.00|^分享$|^Share$')).count()
            btn('重新获取报价|Get a fresh quote').wait_for()
        snap9(25,'分享地址失效 → 查询报价失败')
        home(buy);p.locator('.skQuoteStack').wait_for()
        reset() # previously issued quote is no longer in this transaction
        with p.expect_response(lambda r:'/marketSkills/order' in r.url) as response:p.locator('.skQuoteStack button').first.click()
        assert not response.value.ok
        p.locator('.skModalError').first.wait_for()
        if target:assert not p.locator('.skQuoteStack').count()
        snap9(26,'报价已失效 → 拦截下单')
        if target:
            clicks=len([r for r in responses if r[1].endswith('/order')])
            click('重新获取报价|Get a fresh quote')
            p.locator('.skQuoteStack').wait_for()
            assert clicks==len([r for r in responses if r[1].endswith('/order')])
            print('RETRY quote refreshed without automatic order',lang,w,flush=True)
        home()
        p.locator('.skTab').nth(1).click()
        tab('已置顶|Pinned')
        snap9(27,'技能库 → 置顶空态')
        tab('个人|Personal')
        snap9(28,'技能库 → 个人技能空态')
        home();new('从 GitHub 导入|Import from GitHub')
        modal=p.locator('.skGithubModal')
        modal.locator('input').fill('https://github.com/local-fixtures/storyboard')
        modal.locator('button[type=submit]').click()
        modal.locator('.skModalError').wait_for()
        snap9(29,'GitHub 导入 → 未找到技能',True,'仓库响应使用本地 422 模拟，未向 GitHub 发起请求。')
        modal.locator('button[type=submit]').click()
        p.locator('.skEditorCanvas').wait_for()
        snap9(30,'GitHub 模拟导入 → 编辑预览',False,'仓库响应由本地样例提供，未向 GitHub 发起请求。')
        person=101;role='creator'
        home();new('上传技能|Upload skill')
        file=p.locator('.skUploadModal input[type=file]')
        file.set_input_files({'name':'large.txt','mimeType':'text/plain','buffer':b'x'*131080})
        p.locator('.skUploadModal .skModalError').wait_for()
        snap9(31,'上传个人技能 → 文件超限',True)
        file.set_input_files({'name':'storyboard.json','mimeType':'application/json','buffer':json.dumps(fields,ensure_ascii=False).encode()})
        p.locator('.skEditorCanvas').wait_for()
        snap9(32,'JSON 导入 → 原工作台解析与编辑')
        click('预览 SKILL.md|Preview SKILL.md')
        p.locator('.skMarkdownPreview').wait_for()
        snap9(33,'个人技能 → Markdown 预览')
        click('返回分步编辑|Back to steps')
        p.locator('.skEditorAvatarBtn').first.click()
        snap9(34,'个人技能 → 选择封面')
        p.locator('.skEditorAvatarBtn').first.click()
        step=p.locator('.skStepCard').first
        for i,title in [(35,'添加引用'),(36,'插入交付能力')]:
            button=step.locator('.skStepIconBtn').nth(i-35)
            button.click()
            p.locator('.skCapPopover').first.wait_for()
            snap9(i,'分步编辑 → '+title)
            button.click()
        p.locator('.skEditorHeroActions button[type=submit]').click()
        wait('已创建个人技能|Created “')
        snap9(37,'个人技能 → 创建成功')
        p.locator('.skMineCard .skPinBtn').first.click()
        tab('已置顶|Pinned')
        p.locator('.skMineCard').first.wait_for()
        snap9(38,'个人技能 → 已置顶')
        click('^编辑$|^Edit$')
        p.locator('.skStepCard textarea').first.fill('确认受众需求，输出三个镜头和对应旁白。')
        snap9(39,'个人技能 → 修订已保存版本')
        p.locator('.skEditorHeroActions button[type=submit]').click()
        wait('已更新个人技能|Updated “')
        snap9(40,'个人技能 → 更新成功')
        click('^上架$|^Publish$')
        free=p.locator('.skFreeToggle input')
        cover=p.locator('input[placeholder="https://..."]').first
        if target:assert not cover.input_value()
        else:cover.fill('')  # Original fills a local URL. The gateway accepts no URL, or HTTPS only.
        free.uncheck()
        snap9(41,'工作台送审 → 付费样片要求')
        price=p.locator('.skUsdInputWrap input').first
        price.fill('0')
        p.locator('.skPricingBox .skModalError').first.wait_for()
        snap9(42,'付费送审 → 无效售价拦截')
        price.fill('4.99')
        free.check()
        snap9(43,'工作台送审 → 免费授权')
        def market(user,path,payload=None):
            encoded=json.dumps(payload).encode() if payload is not None else None
            req=urllib.request.Request(base+'/api/v1/'+path,data=encoded,headers={'Authorization':'Bearer '+secret,'X-Cheapbuddy-User-Id':str(user),'Content-Type':'application/json'})
            with urllib.request.urlopen(req) as rs:
                assert rs.status==200
                result=json.load(rs)
                assert result['success']
                return result.get('data')
        queue=market(103,'admin/skill-market/overview')['reviews']
        pending=next(x for x in queue if x['title']=='待审核的新版本')
        market(103,'admin/skill-market/reviews/'+str(pending['review_id']),{'decision':'needs_changes','feedback':'补充样片说明 / Clarify the sample'})
        market(101,'creator/listings/'+buy+'/stop-sales',{})
        submit('提交审核并上架|Submit for review')
        wait('已通过阿里云内容安全初检|passed Aliyun safety screening|已通过本地模拟初检|passed the local simulation')
        for state,zh,en in [('pending_review','审核中','In review'),('needs_changes','需修改','Needs changes'),('stopped','已停售','Paused')]:
            tag=p.locator('.skStatusTag.'+state).first
            tag.wait_for()
            if target:assert tag.inner_text()==(zh if lang=='zh-CN' else en), (state,tag.inner_text())
            print('LISTING',side,lang,w,state,tag.inner_text(),flush=True)
        if target:
            changed=p.locator('.skListingCard').filter(has=p.locator('.skStatusTag.needs_changes')).first
            changed.get_by_role('button',name=rx('编辑送审|Edit & submit')).wait_for()
        snap9(44,'免费送审 → 审核中、需修改和停售',False,'本机审核、退改与停售均走隔离网关。修正源组件把待审、退改和停售都显示成草稿的问题。')
        tab('个人|Personal')
        click('^编辑$|^Edit$')
        click('^删除技能$|^Delete skill$')
        btn('确认永久删除|Confirm permanent delete').wait_for()
        snap9(45,'个人技能 → 删除前二次确认')
        submit('确认永久删除|Confirm permanent delete')
        wait('已删除该个人技能|Personal skill deleted')
        snap9(46,'个人技能 → 删除成功')
    def operations():
        upstream=os.environ['MKT_UPSTREAM']
        assert re.fullmatch(r'http://127\.0\.0\.1:\d+',upstream)
        with urllib.request.urlopen(urllib.request.Request(upstream+'/__reset_capture',method='POST',headers={'Authorization':'Bearer '+secret})) as rs:assert rs.status==204
        visit('model-center','routing')
        click('编辑路由策略|Edit routing')
        d=p.get_by_role('dialog').first
        d.locator('select').first.select_option('auto_cost')
        snap('V12-44','模型路由 → 编辑策略抽屉',True)
        submit('发布路由配置|Publish routing')
        wait('已更新 .*路由策略|Updated .*routing policy')
        snap('V12-45','本地模型路由 → 发布后版本')
        visit('tasks');click('仅看失败与异常|Errors Only')
        p.wait_for_load_state('networkidle')
        snap('V12-46','任务日志 → 仅查看失败与异常')
        visit('image-safety')
        hot='参数热调|Tune Parameters'
        strict='严格过审模式|Strict Underwriting'
        balanced='增长平衡模式|Balanced Growth'
        btn(hot).wait_for()
        if btn(balanced).is_enabled():submit(balanced)
        click(hot)
        btn('保存策略配置|Save Parameters').wait_for()
        snap('V12-47','本地审核策略 → 展开运行参数')
        submit('保存策略配置|Save Parameters')
        wait('已保存运行策略参数|Saved runtime safety parameters')
        snap('V12-48','本地策略 → 保存参数反馈')
        submit(strict)
        if btn(hot).count():click(hot)
        wait('当前处于|Strict Underwriting mode|strict underwriting mode')
        snap('V12-49','严格过审 → 参数锁定')
        submit(balanced);btn(strict).wait_for()
        snap('V12-50','恢复增长平衡模式')
        if btn('^开启审核$|^Turn On$').count():submit('^开启审核$|^Turn On$')
        click('^关闭审核$|^Turn Off$')
        btn('^确认关闭$|^Confirm Turn Off$').wait_for()
        snap('V12-51','关闭审核 → 二次确认后取消')
        click('^取消$|^Cancel$')
        account=p.get_by_label(rx('要加入白名单的账号|Account to add to whitelist'))
        account.fill('cb_102')
        p.locator('button.admin-safety-suggestion-item').first.wait_for()
        snap('V12-52','白名单 → 仅查找本地隔离账号')
        p.locator('button.admin-safety-suggestion-item').first.click()
        btn('^移出白名单$|^Remove$').wait_for()
        snap('V12-53','白名单 → 添加隔离账号')
        submit('^移出白名单$|^Remove$')
        btn('^移出白名单$|^Remove$').wait_for(state='hidden')
        snap('V12-54','白名单 → 移除并恢复审核')
        account.fill('missing_user_fixture')
        submit('^加入白名单$|^Add to Whitelist$',False)
        p.locator('.admin-safety-notice.is-error').first.wait_for()
        snap('V12-55','白名单 → 未找到隔离账号')
        visit('image-safety')
        p.locator('summary.admin-moderation-link').first.click()
        snap('V12-56','审核记录 → 展开模拟供应商响应')
        if p.locator('.admin-safety-lib-tab').count():
            p.locator('.admin-safety-lib-tab').last.click()
            snap('V12-57','免审图库 → 本地未连接提示',False,'仅呈现外部云图库隔离提示。')

    try:
        if suite=='admin':admin()
        elif suite=='creator':creator()
        elif suite=='operations':operations()
        else:skills()
    except Exception as cause:
        print('TEST FAILURE',str(cause)[:210],flush=True)
        print('FAILED',suite,lang,w,side,errors,responses[-3:],flush=True)
        print(p.locator('body').inner_text()[-640:],flush=True)
        p.screenshot(path=work/('failed-'+suite+'.png'))
        raise
    finally:ctx.close()
with sync_playwright() as playwright:
    browser=playwright.chromium.launch(channel='chrome',headless=True,args=['--disable-background-networking'])
    try:
        for lang in os.getenv('MKT_EXTRA_LANG','zh-CN en').split():
            for w in [int(v) for v in os.getenv('MKT_EXTRA_WIDTH','1440 390').split()]:
                for side in os.getenv('MKT_EXTRA_SIDE','source target').split():run(browser,lang,w,1000 if w==1440 else 844,side)
    finally:browser.close()
