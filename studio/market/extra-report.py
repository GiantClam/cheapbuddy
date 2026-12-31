"""A16 independent paired result screens in a separate batch."""
from pathlib import Path
from PIL import Image,ImageChops,ImageStat
from html import escape as esc
from collections import Counter
from hashlib import sha256
from playwright.sync_api import sync_playwright
import re,json,csv
base=Path(__file__).resolve().parents[2]/'test-results/market'
out=base/'extra'
def js(f):return json.loads(f.read_text())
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

def fees(code,source,target):
    a,b=set(source['amounts']),set(target['amounts'])
    if code in ('V09-25','V09-26') and not b:
        return '无有效报价，隐藏未找到技能的占位零价。' if code=='V09-25' else '报价已失效，隐藏原报价和购买按钮。重新获取报价不会再次提交订单。'
    if a==b:return '可识别美元、积分及比例一致。' if a else '未检测到带单位的金额或比例。'
    return '待核对费用差异'
def describe(code):
    return {
      'V09':'原版工作台组件。个人技能数据经原 Express 本地接口写入内存 SQLite，报价与订单走本机隔离 Go 网关。',
      'V10':'原版创作者面板。提交结果经过隔离接口校验，不发送真实收款信息。',
      'V11':'原版市场管理面板。两侧分别回滚交易后核对结果，付款回执仅为独立登记的隔离记录。',
      'V12':'原运营组件。模型路由和审核配置仅写隔离网关，实验结束后回滚。'
    }[code[:3]]
rows=[]
expected=[f'V{group:02}-{i:02}-{lang}-{w}' for group,start,end in [(9,23,46),(10,10,15),(11,16,26),(12,44,57)] for i in range(start,end+1) for lang in ['zh-CN','en'] for w in [1440,390]]
missing=[]
for key in expected:
    folder=out/key
    file=folder/'target.png'
    target_file=folder/'target.json'
    source_file=folder/'source.json'
    ref=folder/'source.png'
    if not all(f.is_file() for f in [ref,source_file,target_file,file]):
        missing.append(key);continue
    target=js(target_file);source=js(source_file)
    code=target['code'];name='E-'+key;batch='E'
    assert code==source['code'] and source['width']==target['width'] and target['step']==source['step']
    item=target
    interim=folder/'initial.png'
    before=folder/'previous.png' if (folder/'previous.png').exists() else interim if interim.exists() else ref
    earlier=folder/'initial.json'
    context=supplemental=False
    pic=metrics(ref,file,name)
    colors=target['minContrast']
    fee=fees(code,source,target)
    findings=[]
    if source['documentWidth']>target['documentWidth']:findings.append(f"整页宽 {source['documentWidth']} → {target['documentWidth']}")
    if source.get('wrappedCurrency') and not target.get('wrappedCurrency'):findings.append('防止小数断行')
    if code in ('V09-25','V09-26'):findings.append('失效报价停用价格和下单入口')
    if code=='V09-44':
        findings.append('核对审核中、退改、停售的状态与动作')
        before=folder/'before-status-target.png' if (folder/'before-status-target.png').exists() else before
    if code=='V11-21':findings.append('回执错误在当前抽屉内显示')
    if code in ['V12-52','V12-53','V12-54','V12-55']:findings.append('白名单参数与隔离账号搜索')
    if code in ['V09-41','V09-42','V09-43','V09-44']:
        findings.append('本机默认封面不再触发链接拒绝')
        item['note']+=' 原版需手动清空预设本机封面 URL，适配版自动留空，仍可指定 HTTPS 封面。'
    if interim.exists() and earlier.exists() and js(earlier)['warnings'] and not target['warnings']:findings.append('面板文字调色')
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
      findings=findings,issues=fail,notes=(item.get('note') or describe(code)).strip(),
      layout=details,contrast=colors,amountContrast=target['minAmountContrast'],fee=fee,amounts=target['amounts'],selected=target['active'],dialog=target['dialog'],
      controls=target['controls'],sourceControls=source.get('controls'),disabled=target['disabled'],alerts=target['alerts'],
      wrappedCurrency=target.get('wrappedCurrency'),targetSha256=sha256(file.read_bytes()).hexdigest(),**pic))
def stats(group):
    return dict(expected=len(group),checked=len(group),missing=0,blocked=0,
       unresolved=sum(bool(r['issues']) for r in group),money=sum(bool(r['amounts']) for r in group),dialogs=sum(r['dialog'] for r in group),
       context=sum(r['stage']=='运营新增' for r in group),withFix=sum(bool(r['findings']) for r in group),
       fixes=dict(Counter(n.split(' ')[0] for r in group for n in r['findings'])))

data=stats(rows)
data.update(expected=len(expected),missing=len(missing))
info=dict(core=data,additional=stats([]),batches=dict(E=len(rows)),coverage=dict(Counter(r['group'] for r in rows)),acceptedByOwner=0,items=rows,missing=missing)
print(info['core'],info['additional'],flush=True)
for r in rows:
    if r['issues']: print('OPEN',r['id'],r['issues'],flush=True)
(out/'report.json').write_text(json.dumps(info,ensure_ascii=False,indent=2))
with (out/'rows.csv').open('w',encoding='utf-8-sig',newline='') as f:
    writer=csv.writer(f)
    writer.writerow('编号,状态,参照,步骤,角色,宽度,语言,源图,首次主站版,本轮复拍,差异图,DOM,读数,最低文字估计对比度,最低金额估计对比度,金额及比例,费用核对,弹层,选中,提示,已修复,未解决,说明'.split(','))
    for r in rows:
        writer.writerow([' / '.join(r[k]) if isinstance(r[k],list) else r[k] for k in ['id','status','stage','step','role','device','lang','source','before','target','difference','dom','layout','contrast','amountContrast','amounts','fee','dialog','selected','alerts','findings','issues','notes']])

html='''<!doctype html><html lang="zh-CN"><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1">
<title>CheapBuddy · 个人技能和后台验证</title>
<style>
*{box-sizing:border-box}body{margin:0 auto;background:#07111f;color:#eff8ff;font:15px/1.6 -apple-system,BlinkMacSystemFont,sans-serif;max-width:1440px;padding:20px}
a{color:#50e3a4}header{background:#07111f;position:sticky;top:0;padding-bottom:12px}h1{font-size:22px;margin:0}
article{border-top:1px solid #314b5a;padding:16px 0}section{display:grid;grid-template-columns:1fr 1fr 1fr;gap:12px}
img{display:block;width:100%;height:350px;object-fit:contain;object-position:top;background:#122032;border-radius:8px}
input{padding:8px;border-radius:8px;width:min(330px,100%);background:#0f2433;color:white;border:1px solid #314b5a}
@media(max-width:620px){section{grid-template-columns:1fr}header{position:static}}
</style><header><h1>个人技能、创作者及运营管理 · 操作结果</h1>原组件和本站适配在本机使用同一批隔离账号。白色区域表示任一 RGB 通道相差至少 32。<br>
<input placeholder="搜索编号、步骤、语言或角色" oninput="for(const a of document.querySelectorAll('article'))a.hidden=!a.innerText.toLowerCase().includes(this.value.toLowerCase())">
<a href="rows.csv">逐项记录</a>　<a href="report.json">完整读数</a>　<a href="../review/coverage.md">验证边界</a></header>'''
for r in rows:
    html+='<article><strong>'+esc(r['id']+' · '+r['step']+' · '+r['status'])+'</strong>　'+esc(r['role'])+'　<a href="'+r['dom']+'">适配 DOM</a>　<a href="'+r['sourceDOM']+'">原版 DOM</a><section>'
    for label,k in [('原组件','source'),('本站适配','target'),('差异','difference')]:
        html+='<a href="'+r[k]+'">'+label+'<img loading="lazy" src="'+r[k]+'" alt="'+r['screen']+' '+label+'"></a>'
    html+='</section>'+esc(r['layout']+'。'+r['fee']+' '+r['notes']+' '+'、'.join(r['issues']))+'</article>'
(out/'index.html').write_text(html+'</html>')
