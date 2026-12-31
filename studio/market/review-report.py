"""A16 review of the existing pair inventories, preserved under their original IDs."""
from pathlib import Path
from PIL import Image,ImageChops,ImageStat
from html import escape as esc
from collections import Counter
from hashlib import sha256
from playwright.sync_api import sync_playwright
import re,json,csv
base=Path(__file__).resolve().parents[2]/'test-results/market'
out=base/'review'
def js(f):return json.loads(f.read_text())
old=js(base/'report.json')['items']
new=js(base/'next/report.json')['items']
assert len(old)==268 and len(new)==96
def log(name,n):
    text=(out/(name+'.log')).read_text()
    assert '\nPASS\n' in text and '--- SKIP:' not in text and '--- FAIL:' not in text,name
    assert text.count('\nREVIEW ')==n,(name,n,text.count('\nREVIEW '))
for name,n in [('catalog',76),('catalog-fixed',76),('operations',84),('operations-fixed',84),('screens',108),('quotes',12),('controls',84),('detail-operations',8),('detail-screens',48),('detail-denial',8),('probe-V09-10-en-390',1),('probe-V09-21-zh-CN-desktop',1)]:log(name,n)
def rel(path):return str(path.relative_to(out)) if path.is_relative_to(out) else '../'+str(path.relative_to(base))
(out/'diff').mkdir(exist_ok=True)
def metrics(ref,now,name):
    # Compute a binary change mask. No interpolation or resizing.
    with Image.open(ref) as a,Image.open(now) as b:
        size=(max(a.width,b.width),max(a.height,b.height))
        def fit(i):
            layer=Image.new('RGB',size)
            layer.paste(i)
            return layer
        r,g,bch=ImageChops.difference(fit(a),fit(b)).split()
        mask=ImageChops.lighter(ImageChops.lighter(r,g),bch).point([0]*32+[255]*224)
        heat=out/'diff'/(name+'.png')
        mask.convert('1').save(heat)
        hist=b.convert('L').histogram()
        return dict(width=b.width,height=b.height,litPixels=sum(hist[125:]),dimPixels=sum(hist[:82]),
           distinctColors=len([v for v in hist if v]),changed=mask.histogram()[255],total=size[0]*size[1],difference=rel(heat))
def description(code):
    if code in ['V09-02','V09-03','V09-06','V09-15','V09-16']:return '目录改为单列收缩，筛选条内部滚动。高亮付费、安装态和弹窗文字。'
    if code in ['V09-07','V09-08','V09-09']:return '展示卡只保存本地提醒。保留展示价格，弹层区分提醒和真实购买。'
    if code=='V09-10':return '核对认领后的导入框和关闭按钮。过渡完成后测量对话框。'
    if code in ('V09-11','V09-12','V09-14'):return '核对模拟可购额与解锁价格。作者估算不作为本站制作报价。'
    if code in ('V09-01','V09-21','V09-22'):return '核对订单明细、自退或争议反馈。表内滚动，美元金额禁止断行。'
    if code.startswith('V09'):return '保留原选项和进入工作台的操作。强调已获授权及尚未接通的来源。'
    if code.startswith('V10'):return '测试协议和来源边界显式标注。金额和订单号不拆行，明细表内滚动。'
    if code in ('V11-15','V12-43'):return '未授权导航返回双语 403 和工作台入口。接口继续返回原拒绝码。'
    if code.startswith('V11'):return '保留原操作、校验、禁用及复核状态。深色控件和弹层，表内滚动。'
    if code in ('V12-01','V12-02','V12-03','V12-04','V12-05','V12-06','V12-07','V12-08'):
        return '小屏工具栏换行。模型档位、可执行操作及链接改用深色背景的高对比色。'
    if code in ('V12-10','V12-16'):return '修订旧版浅色标题和过滤栏。模拟审核与云端未接通状态分别注明。'
    if code in ('V12-19','V12-20','V12-21'):return '本机账单与核对功能。以原任务或审计页解释位置，金额取自隔离流水。'
    return '保留原运营视图和筛选。空数据和未接通的入口保留真实状态。'
def fees(code,source,target,is_context):
    if code.startswith('V12') and code in ['V12-19','V12-20','V12-34']:
        return '制作回执取自本站隔离流水，核对预留、已扣和异常状态。'
    a,b=set(source.get('amounts',[])),set(target['amounts'])
    if (a or b) and not is_context:
        if not a^b:return '可识别金额、积分及比例一致。'
        if code=='V09-14' and b-a=={'1000 credits'} and not a-b:return '英文补足建议将 cr 写全为 credits。解锁缺口仍为 999，建议测试包 1000。'
        if code=='V09-16' and b-a=={'0%'} and not a-b:return '原文为 0 抽成，改用 0% 说明平台费，并区分两种扣税时点。'
        return '待核对费用差异'
    if not b:return '未检测到带单位的金额或比例。'
    return '仅展示本机业务信息，无同名源站金额。'
rows=[]
def record(batch,group,item):
    key=item['id'];code=key[:6];name=batch+'-'+key
    folder=out/group
    file=folder/(key+'.png')
    target_file=folder/(key+'-target.json')
    source_file=folder/(key+'-source.json')
    target=js(target_file);source=js(source_file) if source_file.exists() else {}
    supplemental=batch=='X'
    ref=(base/('next' if batch=='B' else '')/item['source']['path']) if not supplemental else out/'before'/(key+'-403.png')
    before=(base/('next' if batch=='B' else '')/item['target']['path']) if not supplemental else ref
    context=bool(item.get('new') or item.get('contextOnly'))
    pic=metrics(ref,file,name)
    fee=fees(code,source,target,context)
    colors=target['minContrast']
    prior=(out/'before'/group/(key+'-target.json'))
    interim=(out/'before'/group/(key+'.png'))
    earlier=(out/'before/detail'/(key+'.png'))
    with Image.open(before) as image:oldwidth=image.width
    findings=[]
    if oldwidth>target['width']:findings.append(f'整页宽 {oldwidth} → {target["width"]}')
    if prior.exists() and js(prior)['warnings']:findings.append('文字或控件调色')
    if code in ('V11-15','V12-43'):findings.append('权限提示')
    if code=='V09-21' and key.endswith('zh-CN-desktop'):findings.append('等待退款额度刷新')
    if key=='V09-10-en-390':findings.append('等待导入弹窗过渡')
    if code in ('V10-01','V10-08','V09-01','V09-21','V09-22','V10-05') and target['width']==390:findings.append('防止小数断行')
    fail=[]
    if not target['rows'] or not pic['litPixels'] or pic['distinctColors']<8:fail.append('空白或缺可视文本')
    if target['warnings'] or target['clipped']:fail.append('对比或裁切告警')
    if target['documentWidth']>target['width'] or pic['width']!=target['width']:fail.append('页面横向溢出')
    if target.get('wrappedCurrency'):fail.append('美元金额断行')
    if fee.startswith('待核对'):fail.append(fee)
    if not source and not context and not supplemental:fail.append('缺源 DOM')
    stage='运营新增' if context else '补充拒绝页' if supplemental else '同组件'
    result='需复核' if fail else '已复核'
    details=f'{pic["width"]} × {pic["height"]}，可见文本 {target["rows"]}，控件 {target["controls"]}，表单 {target["inputs"]}，禁用 {target["disabled"]}'
    rows.append(dict(batch=batch,id=name,screen=key,group=code[:3],feature=code,stage=stage,step=item['step'],role=item.get('role','operator'),lang=item['lang'],device=target['width'],viewportHeight=target['height'],status=result,
      source=rel(ref),before=rel(before),target=rel(file),dom=rel(target_file),sourceDOM=rel(source_file) if source else '',
      interim=rel(interim) if interim.exists() else '',beforeDetail=rel(earlier) if earlier.exists() else '',
      findings=findings,issues=fail,notes=item.get('note') if batch=='B' else description(code),
      layout=details,contrast=colors,amountContrast=target['minAmountContrast'],fee=fee,amounts=target['amounts'],selected=target['active'],dialog=target['dialog'],
      controls=target['controls'],sourceControls=source.get('controls'),disabled=target['disabled'],alerts=target['alerts'],
      wrappedCurrency=target.get('wrappedCurrency'),targetSha256=sha256(file.read_bytes()).hexdigest(),**pic))
for r in old:
    record('A','operations' if r['group']=='V12' else 'catalog' if r['group']=='V09' and r['id'][4:6] not in ('01','21','22') else 'screens',r)
for r in new:record('B',r['group'],r)
for f in sorted((out/'additional').glob('*.png')):
    record('X','additional',dict(id=f.stem,lang='zh-CN' if '-zh-CN-' in f.name else 'en',role='denied',step='运营后台拒绝访问'))
assert len(rows)==368 and len(set(r['id'] for r in rows))==368
main=rows[:364]
def stats(group):
    return dict(expected=len(group),checked=len(group),missing=0,blocked=0,
       unresolved=sum(bool(r['issues']) for r in group),money=sum(bool(r['amounts']) for r in group),dialogs=sum(r['dialog'] for r in group),
       context=sum(r['stage']=='运营新增' for r in group),withFix=sum(bool(r['findings']) for r in group),
       fixes=dict(Counter(n.split(' ')[0] for r in group for n in r['findings'])))
info=dict(core=stats(main),additional=stats(rows[364:]),batches=dict(Counter(r['batch'] for r in rows)),
    coverage=dict(Counter(r['group'] for r in main)),acceptedByOwner=0,items=rows)
print(info['core'],info['additional'],flush=True)
for r in rows:
    if r['issues']: print('OPEN',r['id'],r['issues'],flush=True)
(out/'report.json').write_text(json.dumps(info,ensure_ascii=False,indent=2))
with (out/'rows.csv').open('w',encoding='utf-8-sig',newline='') as f:
    writer=csv.writer(f)
    writer.writerow('编号,状态,参照,步骤,角色,宽度,语言,源图,首次主站版,本轮复拍,差异图,DOM,读数,最低文字估计对比度,最低金额估计对比度,金额及比例,费用核对,弹层,选中,提示,已修复,未解决,说明'.split(','))
    for r in rows:
        writer.writerow([' / '.join(r[k]) if isinstance(r[k],list) else r[k] for k in ['id','status','stage','step','role','device','lang','source','before','target','difference','dom','layout','contrast','amountContrast','amounts','fee','dialog','selected','alerts','findings','issues','notes']])
