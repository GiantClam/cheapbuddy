"""Generate a local, relative-link report. Fail on skipped tests and incomplete sets."""
from pathlib import Path
from html import escape as esc
import re,json,hashlib
from PIL import Image
root=Path(__file__).resolve().parents[2]
out=root/'test-results/market'
runtime=root/'.local/market/runtime/cmd/cheapbuddy-market'
sha='b6094a6c5fb87e6472a0ae2e2e6e549ed54c2692'
def check_log(filename,minimum):
    text=(out/filename).read_text()
    passes=re.findall(r'^--- PASS: (\w+)',text,re.M)
    assert '--- SKIP:' not in text and '--- FAIL:' not in text and '\nPASS\n' in text and len(passes)>=minimum,filename
    return passes
tests={name:check_log(name,n) for name,n in [('market-source.log',6),('wallet-source.log',3),('market-adapted.log',16)]}
studio=(out/'studio-market.log').read_text()
assert re.search(r'pass 9\b',studio) and re.search(r'fail 0\b',studio) and re.search(r'skipped 0\b',studio)
calls=(out/'market-adapted.log').read_text().splitlines()
table=[]
def row(code,method,path,handler,rx):
    found=[]
    for line_no,line in enumerate(calls,1):
        call=re.match(rx,line)
        if call and call[1]==method and re.fullmatch(re.sub(r':\w+',r'[^/]+',path),call[2]):
            found.append((line_no,int(call[3])))
    statuses=sorted(set(status for _,status in found))
    assert any(200<=status<300 for status in statuses),(code,path,found)
    table.append(dict(code=code,method=method,url=path,handler=handler,statuses=statuses,lines=[n for n,_ in found]))
for group,verb,url,handler,n in re.findall(r'(\w+)\.(\w+)\("([^"]+)",([a-zA-Z.]+)\) // K(\d+)',(runtime/'routes.go').read_text()):
    prefix={'studioSkills':'/studio/skills','adminSkills':'/admin/skill-market'}.get(group,'')
    row('K'+n,verb,prefix+url,handler,r'^\s+\w+.go:\d+: -?\d+ (\w+) ([^\s?]+)(?:\?\S+)? \[(\d+)\]')
assert len(table)==31,len(table)
for n,name in enumerate(['','/publish','/quote','/order'],143):
    row('R'+str(n),'POST' if name else 'GET','marketSkills'+name,'K0'+str(n-140),r'^WORKSPACE \d+ (\w+) (\S+) (\d+)')
md=['# 市场接口验证','', 'K 路径以本地私网 /api/v1 为根，R 路径以工作台 /api/faristudio 为根。K07 与 K08 只允许工作台服务调用。状态码和行号来自 [Go 与工作台集成测试](market-adapted.log)。成功覆盖只表示该方法存在至少一次成功请求。','', '| 编号 | 方法 | 路径 | 本地处理 | 实测状态码 | 日志行 |','| --- | --- | --- | --- | --- | --- |']
for item in table:
    md.append('| {code} | {method} | `{url}` | `{handler}` | {statuses} | {lines} |'.format(**{k:', '.join(map(str,v)) if isinstance(v,list) else v for k,v in item.items()}))
(out/'routes.md').write_text('\n'.join(md)+'\n')
def screens(folder):
    doc=json.loads((out/folder/'index.json').read_text())
    assert not doc.get('errors'),folder
    rows=doc['items']
    return {row['id']:row for row in (rows.values() if isinstance(rows,dict) else rows)},doc['notes']
def verify(path):
    with Image.open(path) as image:
        assert image.width>300 and image.height>60
        size=image.size
        image.verify()
    return dict(path=path.relative_to(out).as_posix(),size=size,sha256=hashlib.sha256(path.read_bytes()).hexdigest())
notes={
 'V09':'展示卡提醒不下单，测试积分仅用于解锁。窄屏详情标题与按钮分行，缺口提示改为测试方案。来源为个人技能空库和隔离订单。',
 'V10':'沿用创作者中心，顶部新增模拟声明及按权限显示的主站导航。金额和操作保留，提现编号由本地网关生成。',
 'V11':'沿用审核与结算页，调整按钮、核对提示和表格的对比度，窄屏表格可横向滚动。普通用户拒绝页为服务器原始响应。',
 'V12':'原运营组件以本地服务运行，顶部增加导航和模拟说明。原组件中硬编码的部分中文在英语环境仍保留。第三方审核库与真实任务重发未连接。'}
def coverage(i,n):
    if i=='V09':
        return 'K11–14、K30' if n in (1,21,22) else ('K03–08、R143–146' if n in [11,12,13,14,18,19,20] else 'K03、R143')
    if i=='V10':return 'K15–25'
    if i=='V11':return 'K26–31'
    return 'P16、A13–A15'
def route(group,n):
    if group=='V09' and n not in (1,21,22):return '/chat/?listingId=skills'
    base='/chat/api/market'
    if group in ('V10','V09'):return base+'/creator/earnings'
    if group=='V11':return base+'/admin/skill-market'
    return base+'/admin/operations?view='+(['model-center','model-center','model-center&tab=pricing','model-center&tab=tiers','model-center&tab=routing','model-center&tab=revisions','providers','tasks','tasks','tasks']+['studio-analytics']*5+['image-safety','audit','audit','receipts','exceptions','reconcile'])[n-1]
items=[]
for folder,count,log in [('catalog',76,'1'),('screens',108,'0'),('operations',84,'ops-0')]:
    records,info=screens(folder)
    pre,_=screens(folder+'-pretheme')
    assert len(records)==count and records.keys()==pre.keys(),(folder,len(records),len(pre))
    check_log('screens-'+log+'.log',1)
    check_log('screens-pretheme-'+log+'.log',1)
    retake='recheck/'+folder
    fixed=(out/retake/'index.json').exists()
    corrected=screens(retake)[0] if fixed else {}
    if fixed:check_log('screens-recheck-'+log+'.log',1)
    for key,initial in records.items():
        record=corrected.get(key,initial)
        location=retake if key in corrected else folder
        group=key[:3]
        n=int(key[4:6])
        entry=dict(id=key,group=group,step=record['step'],lang=record['locale'],role=record.get('role') or ('zero-credit buyer' if record.get('actor')==104 else 'buyer'),
                   acceptance=record.get('case','A15'),browser=info['browser'],path=route(group,n),coverage=coverage(group,n),
                   viewport=record['viewport'],brandReviewed=False,new=bool(record.get('new')),retest=key in corrected,
                   note='源图是任务或审计入口。本站新增核对页只读展示本地制作与隔离结算记录。' if record.get('new') else notes[group])
        for name in ['source','target','pair']:
            entry[name]=verify(out/location/(record.get(name) or record['reference']))
        entry['beforeTheme']=verify(out/(folder+'-pretheme')/pre[key]['pair'])
        if key in corrected: entry['beforeFix']=verify(out/folder/initial['pair'])
        items.append(entry)
items.sort(key=lambda x:x['id'])
counts={g:sum(1 for x in items if x['group']==g) for g in notes}
assert counts==dict(V09=88,V10=36,V11=60,V12=84),counts
assert len({x['id'] for x in items})==268
sharing=[]
if (out/'sharing/sharing.json').is_file():
    events=json.loads((out/'sharing/sharing.json').read_text())
    assert events[-1]['event']=='passed'
    for file in sorted((out/'sharing').glob('*.png')):
        sharing.append(verify(file))
summary={'sharing':sharing,'upstream':sha,'target':'CheapBuddy local checkout','groups':counts,'records':len(items),'retests':sum(x['retest'] for x in items),'newPages':sum(x['new'] for x in items),'approved':0,'gaps':['仅核验下列隔离宿主画面，未穷举所有上游分支或全站导航与登录。','未接真实账户权益、生产计价变更、打款、云审核或任务重发。','没有完成全部页面人工验收或国际化复核。'],'tests':tests,'studioTests':9,'routes':table}
(out/'report.json').write_text(json.dumps(dict(summary,items=items),ensure_ascii=False,indent=2))
def link(path,label):return f'<a href="{esc(path)}">{esc(label)}</a>'
html=['''<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>CheapBuddy · 市场和运营对照</title><style>
*{box-sizing:border-box}body{margin:auto;max-width:1500px;padding:22px;background:#07111f;color:#ecf4f5;font:14px/1.6 system-ui,sans-serif}a{color:#50e3a4;text-decoration:none;margin-right:1em}a:hover{text-decoration:underline}nav{position:sticky;top:0;padding:12px 0;background:#07111ff0;z-index:2}h1{font-size:28px;margin:0}p{color:#a9bed1}div{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(400px,100%),1fr));gap:16px}article{border-radius:14px;border:1px solid #23394b;background:#0b1b2a;padding:14px;overflow:hidden}img{width:100%;height:230px;display:block;object-fit:contain;background:#06111e;margin-bottom:10px}small{display:block;color:#95afc2;word-break:break-all}h2,article,h3{scroll-margin:90px}select{background:#14283b;border:1px solid #204361;color:white;padding:.4rem;border-radius:6px;margin-right:4px}article[hidden]{display:none}</style>
<h1>技能市场、结算和运营后台</h1><p>固定源组件与本地适配页使用同组虚构业务数据。点击并排图可查看原始尺寸。每一对均以当轮隔离数据库和权限为准。重建夹具会改变订单号及时间。浏览器为 Chrome，禁用动画，缩放 1 倍，时区为上海。</p>''']
html.append(f'<p>本索引计划 268 对，配对 {len(items)} 对，缺图 0 对，复测 {summary["retests"]} 对。新增上下文对照 {summary["newPages"]} 对。人工核准 0 对。此统计仅覆盖下列选定状态，尚未核准全量 A16。</p>')
html.append('<p>'+''.join(summary['gaps'])+'</p>')
html.append(''.join(link(n,t) for n,t in [('routes.md','K01–31 与 R143–146'),('report.json','全部字段和摘要值'),('market-adapted.log','集成测试'),('delivery.log','跨进程交付'),('market-source.log','原网关'),('wallet-source.log','原钱包'),('studio-market.log','原工作台')]))
html.append('<nav>'+''.join(link('#'+g,g+' · '+str(n)) for g,n in counts.items())+'''<select id="lang"><option value="">所有语言</option><option>zh-CN</option><option>en</option></select><select id="device"><option value="">所有宽度</option><option>1440</option><option>390</option></select></nav>''')
if sharing:
    html.append('<h2>主站登录后分享复测</h2><p>另附主站本地联调图，不计入 268 组。先导入与保存，修复本地封面拦截后复用已有草稿送审。复查使用同一条已审核的免费技能和独立访客。剪贴板由测试接收器验证。</p>')
    html.append(link('sharing/sharing.json','分享结果')+link('entry-test.log','主站测试')+link('entry-routes.log','入口路由')+''.join(link(row['path'],Path(row['path']).stem) for row in sharing))
for group in counts:
    html.append(f'<h2 id="{group}">{group}　{["市场与订单","创作者中心","市场后台","运营后台"][int(group[1:])-9]}</h2><div>')
    for row in items:
        if row['group']!=group:continue
        width=row['viewport'][0] if isinstance(row['viewport'],list) else row['viewport']['width']
        html.append(f'''<article id="{row['id']}" data-lang="{row['lang']}" data-width="{width}"><small>{row['id']} · {row['role']} · {row['coverage']}</small><h3>{esc(row['step'])}</h3><a href="{row['pair']['path']}"><img loading="lazy" src="{row['pair']['path']}" alt="{esc(row['step'])}"></a>''')
        html.append(''.join(link(row[k]['path'],t) for k,t in [('source','原版入口' if row['new'] else '源图'),('target','主站版'),('pair','并排图'),('beforeTheme','换肤前'),('beforeFix','修正前')] if k in row))
        html.append(f'<p>{esc(row["note"])}</p><small>{esc(row["path"])}</small></article>')
    html.append('</div>')
html.append('''<script>const lang=document.querySelector('#lang'),device=document.querySelector('#device');function filter(){for(const el of document.querySelectorAll('article'))el.hidden=!!((lang.value&&el.dataset.lang!==lang.value)||(device.value&&el.dataset.width!==device.value))}lang.onchange=filter;device.onchange=filter;</script></html>''')
(out/'index.html').write_text('\n'.join(html))
print(counts,summary['retests'],'retakes',len(table),'routes')
