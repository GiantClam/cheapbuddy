"""Render the pinned React pages and adapted pages on one disposable Go fixture."""
import os, json, re, time, urllib.request
from pathlib import Path
from visual_audit import audit,measure
from urllib.parse import urlsplit
from PIL import Image, ImageChops
from playwright.sync_api import sync_playwright

root=Path(__file__).resolve().parents[2]
work=root/'.local/market'
out=root/'test-results/market/screens'
pretheme=os.getenv('MARKET_PRETHEME')=='1'
if pretheme:out=out.with_name('screens-pretheme')
recheck=os.getenv('MARKET_RETEST')=='1'
if recheck:out=root/'test-results/market'/'recheck'/'screens'
out.mkdir(parents=True,exist_ok=True)
base=os.environ['MKT_TEST_SERVER']
assert urlsplit(base).hostname=='127.0.0.1'
key=os.environ['MKT_TEST_SECRET']
items={}
errors=[]
def compare(name,meta,role,lang,device,step):
    f=out/name
    images=[Image.open(f/(side+'.png')).convert('RGB') for side in ['reference','target']]
    a,b=images
    w,h=max(i.width for i in images),max(i.height for i in images)
    side=Image.new('RGB',(2*w+3,h),'#80919f')
    side.paste(a,(0,0));side.paste(b,(w+3,0))
    side.save(f/'pair.png',optimize=False)
    items[name]=dict(id=name,case=meta,role=role,locale=lang,viewport=device,step=step,
       reference=name+'/reference.png',target=name+'/target.png',pair=name+'/pair.png',
       size=[a.size,b.size],review='待人工复核。目标页增加模拟市场提示、站内链接和品牌适配。管理端补齐按钮、输入框、表格与窄屏横向滚动。')
    (out/'index.json').write_text(json.dumps(dict(notes=notes,items=items,errors=errors),ensure_ascii=False,indent=2))
    print(name, 'paired',flush=True)

def capture(browser,lang,dev,viewport,role,person,path,side):
    with urllib.request.urlopen(urllib.request.Request(base+'/__reset_capture',method='POST',headers={'Authorization':'Bearer '+key})) as reset:
        assert reset.status==204
    admin='admin' in path
    adapted=side=='target'
    context=browser.new_context(viewport=viewport,locale=lang,device_scale_factor=1,timezone_id='Asia/Shanghai',reduced_motion='reduce',service_workers='block')
    page=context.new_page()
    page.set_default_timeout(5000)
    def route(r):
        req=r.request
        if not req.url.startswith(base+'/'):return r.abort()
        addr=req.url.removeprefix(base).removeprefix('/chat/api/market')
        if role!="denied" and not adapted and addr in ('/creator/earnings','/admin/skill-market'):
            return r.fulfill(path=work/'reference'/('admin.html' if admin else 'creator.html'))
        if not adapted and re.fullmatch(r'/assets/(admin|creator)\.(js|css)',addr):
            return r.fulfill(path=work/'reference'/Path(addr).name)
        headers={**req.headers,'Authorization':'Bearer '+key,'X-Cheapbuddy-User-Id':str(person)}
        if req.resource_type=='image':return r.abort()
        response=r.fetch(url=base+addr,headers=headers,max_redirects=0)
        if response.status>=400 and role!="denied":errors.append([role,side,addr,response.status])
        return r.fulfill(response=response)
    page.route('**/*',route)
    page.on('pageerror', lambda e:errors.append([role,side,str(e)[:150]]))
    page.goto(base+('/chat/api/market' if adapted else '')+path,wait_until='networkidle')
    page.evaluate("document.fonts.ready")
    if os.getenv('MARKET_LOCALE_RETEST')=='1' and os.getenv('MARKET_LABEL_CHECK')=='1':
        opposite='zh-CN' if lang=='en' else 'en'
        for language in (lang,opposite):
            page.goto(base+'/chat/api/market'+path+'?lang='+language,wait_until='networkidle')
            page.locator('#market-source nav').first.wait_for()
            title=page.title()
            text=page.locator('#market-source nav').first.inner_text()
            expected=('Market admin' if admin else 'Creator center') if language=='en' else ('市场管理' if admin else '创作者中心')
            assert title==expected+' · CheapBuddy' and expected in text, (title,text)
            anchors=page.locator('#market-source nav a').evaluate_all('(a)=>a.map(e=>e.getAttribute("href"))')
            assert any('/market/' in v for v in anchors)
            assert all(v.endswith('?lang='+language) for v in anchors if '/market/' in v)
            print('LOCALE',role,lang,dev,language,title,len(anchors),flush=True)
        context.close()
        return
    def click(pattern):
        page.get_by_role('button',name=re.compile(pattern,re.I)).first.click()
    def snap(keyname,step,dialog=False):
        name=f'{keyname}-{lang}-{dev}'
        f=out/name;f.mkdir(exist_ok=True)
        if dialog:page.get_by_role('dialog').wait_for()
        page.evaluate('window.scrollTo(0,0)')
        if measure(page,'screens',name,not adapted,dialog):return
        page.screenshot(path=f/(side+'.png'),full_page=not dialog,animations='disabled',caret='hide')
        if adapted:compare(name,'A15',role,lang,viewport,step)
    def outcome(keyname,pat,notice,step):
        click(pat)
        page.get_by_role('status').filter(has_text=re.compile(notice,re.I)).wait_for()
        page.wait_for_load_state('networkidle')
        snap(keyname,step)
    def drawer(keyname,pat,step):
        click(pat);snap(keyname,step,True);page.keyboard.press('Escape')
        page.get_by_role('dialog').wait_for(state='hidden')
    try:
        if role=='denied':
            assert "MARKET_ADMIN_REQUIRED" in page.locator("body").inner_text()
            snap("V11-15","普通用户管理页拒绝")
        elif role=='preparer':
            click(r'^2\. ');snap("V11-14","同人复核禁用")
            assert page.get_by_role('button',name=re.compile('复核并确认|Approve & Settle')).first.is_disabled()
        elif admin:
            page.get_by_role('button',name=re.compile('审阅指令|Inspect & Review')).first.wait_for()
            snap('V11-01','审核列表')
            drawer('V11-02','审阅指令|Inspect & Review','审核列表 → 审阅新版本')
            drawer('V11-03','查看快照|^Inspect$','审核列表 → 已审核快照')
            click(r'^2\. ');snap('V11-04','提现列表')
            drawer('V11-05','制单核对|Prepare','提现列表 → 制单')
            drawer('V11-06','驳回退回余额|^Reject$','提现列表 → 拒绝')
            drawer('V11-13','复核并确认|Approve & Settle','异人复核和外部回执')
            click(r'^3\. ');snap('V11-07','退款与争议')
            drawer('V11-08','批准退分|Approve Refund','争议 → 通过')
            drawer('V11-09','驳回并解冻|Reject & Unfreeze','争议 → 驳回')
            click(r'^4\. ');snap('V11-10','税务核验')
            click(r'^5\. ');snap('V11-11','开关与审计')
            drawer('V11-12','点击关闭|Click to Disable','功能开关确认')
        elif role=='creator':
            snap('V10-01','概览 → 提现预览及历史')
            click('我的 Skill|My Skills');snap('V10-02','作品和版本')
            click('发布新 Skill|Publish New Skill');snap('V10-03','发布新技能')
            click('收起发布器|Close Composer')
            click('发新版本|New Version');snap('V10-04','发新版本和改价')
            click('脱敏流水|Ledger & CSV');snap('V10-05','脱敏分录与导出')
            click('创作者与税务档案|Creator & Tax Profile');snap('V10-06','资料协议、收款与税务')
            click('我购买的 Skill|My Unlocked Skills');snap('V10-07','作者已购库空态')
            page.goto(page.url,wait_until='networkidle')
            outcome('V10-08','申请全额提现|Request Full Payout','已提交并锁定|submitted for','提交提现后的结果和在途余额')
            click('我的 Skill|My Skills');click('发布新 Skill|Publish New Skill')
            page.get_by_label(re.compile('Skill 标题|Skill Title')).fill('分镜发布本地测试')
            page.get_by_label(re.compile('一句话简介|Short Summary')).fill('产品短片分镜')
            page.get_by_role('checkbox').first.check()
            page.locator('textarea').first.fill('确认商品名称，输出三镜头分镜计划。')
            outcome('V10-09','提交上架审核|Submit for Review','快照已提交审核|submitted for review','发布送审成功')
        else:
            click('我购买的 Skill|My Unlocked Skills');snap('V09-01','已购技能、订单、自退及异常操作')
            outcome('V09-21','14天未使用秒退积分|1-Click Unused Refund','自助退分已完成|unused credit refund completed','未交付订单自退、返还和撤权')
            outcome('V09-22','申请异常交付申诉|Report Issue','异常争议已提交|Dispute submitted','已交付争议提交和冻结')
    except Exception:
        print('FAIL',role,lang,side,errors,page.locator('button').all_text_contents()[:18],flush=True)
        raise
    finally:context.close()

with sync_playwright() as p:
    browser=p.chromium.launch(executable_path='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless=True,args=['--disable-background-networking'])
    notes={'source':'b6094a6c5fb87e6472a0ae2e2e6e549ed54c2692','browser':browser.version,'mode':'原 React 页面体与目标适配页面，同一隔离数据库，同一批记录与时间戳，禁用动画，固定设备倍率 1。外层 Next 全站导航与登录由隔离宿主替代。未核验生产。','screens':['/creator/earnings','/admin/skill-market']}
    try:
        for lang in ['zh-CN','en']:
            for dev,w,h in [('desktop',1440,1000),('mobile',390,844)]:
                for role,person,path in [('creator',101,'/creator/earnings'),('reviewer',103,'/admin/skill-market'),('buyer',102,'/creator/earnings'),('preparer',104,'/admin/skill-market'),('denied',102,'/admin/skill-market')]:
                    if os.getenv('MARKET_LOCALE_RETEST')=='1' and os.getenv('MARKET_LABEL_CHECK')=='1':
                        if role in ('creator','reviewer'):capture(browser,lang,dev,{'width':w,'height':h},role,person,path,'target')
                        continue
                    if audit and os.getenv('MARKET_A16_DETAIL') and role not in ('buyer','creator'):continue
                    if audit and os.getenv('MARKET_A16_PROBE') and (role!=('creator' if os.environ['MARKET_A16_PROBE'].startswith('V10') else 'buyer') or not os.environ['MARKET_A16_PROBE'].endswith('-'+lang+'-'+dev)):continue
                    if recheck and not (lang=='zh-CN' and role in ('reviewer','preparer')):continue
                    for side in (['target'] if audit and os.getenv('MARKET_A16_DETAIL') else ['reference','target']):
                        capture(browser,lang,dev,{'width':w,'height':h},role,person,path,side)
    finally:browser.close()
    assert not errors,errors
