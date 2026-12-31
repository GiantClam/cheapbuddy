"""Rebuild 123 per-view records, RGB differences and the offline review page."""
from pathlib import Path
from PIL import Image, ImageChops
from collections import Counter
from html import escape
import hashlib,json,re
root=Path(__file__).resolve().parents[2]
results=root/'test-results'
base=results/'context/ops'
def read(name):return json.loads(name.read_text())
def save(p,value):p.write_text(json.dumps(value,ensure_ascii=False,indent=1)+'\n')
def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()
def rel(p):return str(p.relative_to(results))
cases=read(base/'input.json')
assert len(cases)==len(set(row[0] for row in cases))==123
views={
19:('tasks:264','operations.tsx:64','Fari 任务日志按工作台模型调用筛选。以相同模型、用户、预留和实际成本建立三笔隔离流水，核实已扣 $0.0700、处理中和释放。本站另列 $0.1100 预留、$0.1400 实扣异常，原表有实际不超过预留的约束。'),
20:('tasks:264','operations.tsx:50','Fari 仅看失败与异常可看到已释放的失败请求。本站核对的是实际与预留不符、待查证两行，排除已释放和正常结算，原失败筛选不具备这两种异常判据。'),
21:('skill-market:273','operations.go:68','同库账本。原五栏双分录概览和本站分录核对均为 1 笔争议、2 笔待复核提现。本站另列待交付和缺匹配回执，均为 0。'),
22:('roles:25','controls.tsx:61','原角色页展示管理权限矩阵和当前成员 #103。本站新增按用户与计费组配对的撤销、恢复表单。'),
23:('roles:25','controls.tsx:89','原权限矩阵没有组撤销确认框。本站复核 #102 / 1，验证 Tab 焦点、Escape 关闭且不提交、重新打开。'),
24:('roles:25','policy.go:183','原角色页展示当前运营权限。本站按账号 #102、分组 1 撤权，提交成功后显示递增版本号。'),
25:('roles:25','policy.go:198','原角色页没有计费组恢复动作。本站恢复 #102 / 1 并更新版本，继续要求有效密钥。'),
26:('tasks:195','controls.tsx:70','原模板任务运维管理已接收任务。本站新增全组新任务接收开关，默认可接收。'),
27:('tasks:195','controls.tsx:89','原模板任务操作没有全组暂停确认。本站确认弹窗列明所有分组并核查键盘焦点。'),
28:('tasks:195','policy.go:198','原模板运维没有统一排空入口。本站暂停新任务后仍可核对已提交回执。'),
29:('tasks:195','policy.go:198','原任务页不提供恢复全组接收操作。本站复核后恢复接收，版本号递增。'),
30:('image-safety:146','policy.go:122','原审核结果选择已拦截并查询日志。本站使用同一批拦截记录，展示脱敏引用和待复查动作，不展示请求原文。'),
31:('image-safety:219','controls.tsx:89','原日志可查供应商响应和白名单。本站新增按脱敏引用提交人工复查的确认弹窗，验证键盘焦点。'),
32:('image-safety:219','policy.go:198','原审核日志没有逐条人工复查状态。本站提交后更新脱敏引用及版本，记录仍归原操作者。'),
33:('audit:122','policy.go:198','原统一审计按模块记录管理事件。本站另存账号分组、队列与反馈版本历史，核对版本及运营账号 #103。'),
34:('tasks:264','operations.tsx:67','同一模拟制作请求在原任务日志和本站回执中均显示 gpt-image-2.5、同一 UUID、$0.0010。本站另列技能订单 #1，退款后保留已核销回执，无二次制作扣费。'),
35:('roles:25','policy.go:183','原角色页没有计费组并发冲突状态。另一运营请求先行修改版本，本站拒绝旧版本写入并提示刷新。'),
36:('roles:25','controls.tsx:36','原角色列表没有计费组版本字段。本站冲突后重新读取，确认警告消失、版本更新。'),
43:('login:30','access-denied.mjs:1','原管理登录页提交非管理员身份，触发无权限提示。本站非运营账号直接请求管理页返回 403 和 OPERATOR_REQUIRED，保留返回工作台入口。')
}
def verify(n,a,b,folder):
    s=a['text'];t=b['text']
    assert b['critical']==b['warnings']==0 and not b['clipped'] and not b['wrappedCurrency'],folder
    assert a['width']==b['width']==b['documentWidth'] and a['height']==b['height'] and a['lang']==b['lang']
    assert bool(b['dialog'])==(n in [23,27,31])
    if n in (19,20):
        assert 'sample-model' in s and 'sample-model' in t and '00000000-0000-4000-8000-000000000003' in s
        assert 'pending_reconciliation' in t and 'mismatch' in t and '$0.1100' in t and '$0.1400' in t
        if n==19:
            assert '$0.0700' in s and '$0.0700' in t and s.count('sample-model')==3
            assert (folder/'microdollar.png').is_file() and (folder/'refresh-403.png').is_file()
        else:assert s.count('sample-model')==1 and 'mock-receipt-1' not in t and 'mock-receipt-3' not in t
    if n==21:
        assert re.search(r'(待制单/复核提现|Pending Four-Eyes Payouts)\s*2',s)
        assert re.search(r'(待裁决争议退分|Pending Refund Disputes)\s*1',s)
        assert re.search(r'(待审核争议|Open disputes)\s*1',t)
        assert re.search(r'(提现复核中|Payouts in review)\s*2',t)
    if n in (22,23,24,25,35,36):
        assert 'operator@example.invalid' in s and 'ID 103' in s
        if n in (23,24,25):assert '#102 / 1' in t
    if n in (24,25,28,29,32):assert re.search(r'v\d+',' '.join(b['alerts']))
    if n in (26,27,28,29):assert 'Generation Tasks' in s
    if n in (30,31,32):
        assert re.search(r'[\da-f]{8}-[\da-f]{3}',t)
    if n==33:assert '#103' in t and 'model.create' in s
    if n==34:
        key=re.search(r'[0-9a-f]{8}-[0-9a-f-]{27}',t)[0]
        for m in (s,t):assert key in m and 'gpt-image-2.5' in m and '$0.0010' in m
        assert '#1' in t
    if n==35:assert b['alerts']
    if n==36:assert not b['alerts']
    if n==43:assert 'OPERATOR_REQUIRED' in t and '403' in t and re.search('admin privileges|管理员权限',s)
def diff(paths):
    a,b=[Image.open(p).convert('RGB') for p in paths[:2]]
    # The original Fari logs can exceed a phone's viewport. Preserve the
    # original document in a full-page image and require the site to fit.
    assert a.width>=b.width and b.width in (390,1440)
    w,h=max(a.width,b.width),max(a.height,b.height)
    def pad(img):
        canvas=Image.new('RGB',(w,h),'white')
        canvas.paste(img)
        return canvas
    d=ImageChops.difference(pad(a),pad(b))
    assert d.getbbox() and all(len(img.getcolors(10) or [0]*11)>10 for img in (a,b))
    rgb=d.split()
    count=w*h-ImageChops.lighter(rgb[0],ImageChops.lighter(rgb[1],rgb[2])).histogram()[0]
    d.save(paths[2],compress_level=2)
    return dict(source=a.size,target=b.size,canvas=[w,h],changedPixels=count,totalPixels=w*h)
def row(r):
    key=re.sub(r'^V12-(?:S-)?[ABX]-','V12-',r[0])
    name=re.match(r'V12-\d+-(?:en|zh-CN)-(?:1440|390|mobile|desktop)',key)[0]
    n=int(name.split('-')[1])
    folder=base/'evidence'/name
    info=folder/'evidence.json'
    state=read(info)
    a,b=state['source'],state['target']
    verify(n,a,b,folder)
    head='' if key==name else key+'-'
    files=[folder/(head+part+'.png') for part in ('source','target','diff')]
    code,dst,reason=views[n]
    page,line=code.split(':')
    page='studio/fari/services/admin/src/app/(admin)/'+page+'/page.tsx'
    target='studio/market/'+dst
    assert (root/page).exists() and (root/target.split(':')[0]).exists()
    positions=None
    if not head and a['documentWidth']>a['width']:
        reason+=f" 原版在 {a['width']}px 视口下文档宽 {a['documentWidth']}px，保留超宽全图。本站文档宽 {b['documentWidth']}px，仅表格局部横滚。"
    if head:
        p=a['frames'][key]
        q=b['frames'][key]
        assert q and (not p or p['fraction']==q['fraction'])
        positions=dict(source=p,target=q)
        reason+=f" 复查{'横' if q['axis']=='x' else '纵'}向 {q['fraction']:.0%}。"
        if not p:reason+=' 原页在此视口已完整可见，无对应滚动距离。'
    classification='direct' if n in (19,21,34,43) else 'extension'
    proof=folder/(head+'review.json')
    result=dict(id=r[0],status=classification,reason=reason,proof=rel(proof),images=list(map(rel,files)))
    metrics=diff(files)
    references=dict(source=page+':'+line,target=target)
    save(proof,dict(**result,window=r[3],language=r[2],title=r[6],code=references,previousImages=r[8:11],
        pageState=rel(info),position=positions,metrics=metrics,sha256=list(map(sha,files)),labels=[a['path'],b['path']],
        browser=b['browser'],warnings=b['warnings'],critical=b['critical'],contrast=b['minContrast'],
        functionalLog='context/ops/run-'+('receipt' if n==34 else 'operations' if n in (19,20,21,43) else 'controls')+'.log'))
    return result
def art(v):
    def link(f):return str((results/f).relative_to(base))
    frames=''.join(f'<a href="{link(f)}"><img src="{link(f)}" loading="lazy" alt="{caption}"><span>{caption}</span></a>' for f,caption in zip(v['images'],('Fari 原版','CheapBuddy','RGB 像素差')))
    return f'<article><b>{v["id"]}</b>　<a href="{link(v["proof"])}">{"同功能" if v["status"]=="direct" else "本站扩展"} · 证据</a><p>{escape(v["reason"])}</p><section>{frames}</section></article>'
if __name__=='__main__':
    for stage in ('receipt','controls','operations'):
        run=(base/('run-'+stage+'.log')).read_text()
        assert run.strip().endswith('PASS')
        if stage=='controls':assert run.count("original safety filter ['blocked']")==12
    rows=[row(r) for r in cases]
    save(base/'rows.json',rows)
    print(len(rows),Counter(r['status'] for r in rows))
    (base/'index.html').write_text("""<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>V12 运营后台逐屏核对</title>
    <style>body{background:#f5f8fb;color:#142646;font:16px/1.6 system-ui;margin:auto;max-width:1400px;padding:18px}article{background:white;padding:18px;margin-bottom:22px;border-radius:14px}section{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:15px;text-align:center}img{object-fit:contain;width:100%;max-height:560px;display:block}a{color:#0050a5} @media(max-width:680px){section{grid-template-columns:1fr}}</style>
    <h1>运营后台逐屏核对</h1><p>76 个主屏及 47 个滚动位置，分别在中文、英文及 1440×1000、390×844 下验证。每行可打开原图和详细记录。等比例滚动到目标位置，两图按左上角对齐，多余区域用白色填充。差异图显示 RGB 绝对差，不将品牌外观差异判作功能缺陷。</p>
    <p>原版由本机锁定的 Fari 组件渲染，使用本地登录、角色、路由适配和隔离数据库。账单对照为测试用本地数据，Fari 预留记录用 1 个模拟积分满足原表约束，不以此换算费率。两侧账号、币值及模型按用例核验。原审核页仍显示未连接外部图库的提示。本站扩展逐项列出原站可达到的最近状态与实际功能差别。</p>
    <p><a href="rows.json">全部记录</a> · <a href="assets.json">构建校验</a> · <a href="regression.log">四环境修复前后数据</a></p>
    <p>手机端逐项查看修复前后截图</p>"""+
    ''.join(f'<p>{label}　<a href="fixes/before-zh-CN-390/{key}.png">修复前</a>　<a href="fixes/after-zh-CN-390/{key}.png">修复后</a></p>'
        for key,label in (('amount','百万分之一美元'),('refresh','刷新返回 403'),('dialog','撤权确认'),('escape','按 Esc 关闭'))) + ''.join(map(art,rows)))
