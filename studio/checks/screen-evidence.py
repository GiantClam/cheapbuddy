"""Relate the source inventory to visible states. Group links are navigation, not test assertions."""
from review_data import collect,root,load
from collections import Counter
from pathlib import Path
import csv,json,html,re
from PIL import Image
rows,review=collect()
byId={i[0]:i for i in rows}
def match(key):
    return [v for v in byId if v.startswith(key+'-')]
def area(code):
    n=int(code[1:])
    if code.startswith('R'):
        for hi,group in [(3,'V05'),(6,'V02'),(13,'V05'),(23,'V03'),(27,'V06'),(47,'V07'),(54,'V07'),
            (56,'V07'),(57,'V03'),(62,'V07'),(66,'V02'),(67,'V04'),(68,'V07'),(74,'V01'),(76,'V02'),
            (78,'V06'),(85,'V02'),(90,'V05'),(97,'V06'),(98,'V03'),(99,'V12'),(107,'V07'),(110,'V04'),(113,'V02'),
            (117,'V07'),(119,'V06'),(130,'V07'),(142,'V08'),(146,'V09'),(147,'V08'),(149,'V07'),(163,'V08'),(165,'V07')]:
            if n<=hi:return [group]
    if code.startswith('K'):return ['V09'] if n<=14 else ['V10'] if n<=25 else ['V11','V12']
    if code.startswith('T'):
        names=['V07-'+code,'V07-S'+code[1:],'V07-Q'+code[1:]]
        names+=sorted({key.rsplit('-',2)[0] for key,row in byId.items() if key.startswith(('V07-D','V06-M','V06-E')) and row[6].startswith(code)})
        return names
    if code.startswith('I'):
        return sorted({k.rsplit('-',2)[0] for k,r in byId.items() if re.match(r'^V06-(?:8\d|9\d|1[0-2]\d|13[0-9])-',k) and r[6].startswith(code)})
    if code.startswith('P'):
        return [['V06'],['V06'],['V03','V07'],['V07'],['V06','V07'],['V06','V07'],['V07'],['V07'],['V07'],['V08'],['V09','V10','V11'],['V08'],['V08'],['V08'],['V12'],['V11','V12']][n-1]
    if code.startswith('C'):return ['V01'] if n==1 else ['V01','V04']
    if code.startswith('X'):return ['V02','V08']
    if code.startswith('F'):return ['V'+('02' if n<=2 else '03' if n<=8 else '04' if n<=10 else '05')]
    return {'M':['V07'],'S':['V08']}[code[0]]
def proof(code):
    family=code[0]
    if family=='T':
        if 100<=int(code[1:])<=108 or 530<=int(code[1:])<=550 or int(code[1:])>=575:
            return 'studio/models34/'+code+'/plan.json'
        return 'studio/films/index.html#'+code
    if family=='R' and 24<=int(code[1:])<=27:return 'bridge/round3/space-readonly.log'
    if family=='R' and 143<=int(code[1:])<=146:return 'market/routes.md'
    return dict(F='entry/report.md',C='entry/report.md',X='studio/baseline.md',P='bridge/production.md',K='market/routes.md',M='studio/media.json',I='bridge/round3/verified.log',S='studio/catalogs.json',R='studio/inventory.csv')[family]
with open(root/'studio/inventory.csv',encoding='utf-8-sig') as f:inventory=list(csv.reader(f))[1:]
with open(root/'studio/templates.csv',encoding='utf-8-sig') as f:
    for r in list(csv.reader(f))[1:]:
        inventory.append([r[0],r[1],'工程已核对',('代码短样片、交付回执及模板差异见图册' if r[6]=='code' else '缺完整制作条件，见模型模板分步报告')])
assert len(inventory)==len(set(i[0] for i in inventory))==925
mapped={}
with open(root/'matrix.csv','w',encoding='utf-8-sig',newline='') as file:
    writer=csv.writer(file)
    writer.writerow(['规格','名称或路径','目录对照','页面或关联分组','关联画面数量（范围导航，不代表逐接口通过）','证据入口','范围和实际限制'])
    for code,name,state,note in sorted(inventory):
        groups=area(code)
        assert groups and all(match(g) for g in groups),code
        ids=[k for g in groups for k in match(g)]
        evidence=proof(code)
        assert (root/evidence.split('#')[0]).is_file(),evidence
        writer.writerow([code,name,state,' / '.join(groups),len(ids),evidence,note])
        mapped[code]=groups
(root/'matrix.json').write_text(json.dumps(mapped,ensure_ascii=False))
folders=['studio/layout','studio/showcase','entry/review/layout','entry/extra/layout','entry/delegation/layout']
for scope in ('review','space'):
    folders.extend(str(f.parent.relative_to(root))for f in sorted((root/'bridge/round3'/scope/'segments').rglob('audit.json')))
htmlparts=['''<!doctype html><html lang=zh-CN><meta charset=utf-8><meta name=viewport content="width=device-width, initial-scale=1">
<title>工作台滚动复测</title><style>body{margin:24px auto;padding:12px;background:#07111f;color:#ecf4f5;max-width:1350px;font:15px/1.5 system-ui}a{color:#70e6bd}small,p{color:#b5c6d8}
summary{cursor:pointer;padding:15px 8px;border-top:1px solid #23435a;scroll-margin-top:75px}
div{display:grid;grid-template-columns:1fr 1fr 1fr;gap:10px}img{display:block;max-width:100%;max-height:78vh}header{position:sticky;top:0;background:#07111f;padding:10px;z-index:2}
input{border-radius:8px;padding:9px;min-width:210px;background:#132436;color:white;border:1px solid #4e6a7d;font-size:16px}@media(max-width:560px){div{grid-template-columns:1fr}img{max-height:50vh}}</style>
<a href=index.html>返回首页</a>　<a href=screens.html>完整逐屏表格</a>　<a href=market/segments/README.md>市场与结算滚动对照</a>
<h1>工作台滚动复测</h1>
<p>每项从原始视口开始，定位弹层及可滚动面板，分段滚动后回到初始位置。两端滚动长度或面板数量可能不同，先到终点的一侧恢复上下文。坐标以各自滚动区域的左上角为起点。保留所有金额、操作、状态和动态区域。工作台固定为模拟账号，中文和英文各含桌面与窄屏。固定动画与输入光标，不隐藏任务 ID 和时钟。</p>
<header><input id=q type=search placeholder="画面编号、名称、语言"> <output></output></header>''']
report=[]
seen=set()
def panel(d,p):
    idx,pos=p
    if idx is None:return '入口上下文'
    e=d['list'][idx]
    return html.escape(e['name'])+' · '+e['dir']+' '+str(pos)+' / '+str(e['limit'])
for folder in folders:
    if not (root/folder/'audit.json').is_file():continue
    audit=load(folder+'/audit.json')
    for key,doc in sorted(audit.items()):
        assert key in byId and key not in seen,key
        seen.add(key)
        sections=doc['segments']
        counts=Counter()
        notes=[]
        for n,side in enumerate(('reference','target')):
            state=doc[side]
            for i,d in enumerate(state['list']):
                pos=[seg['panels'][n][1] for seg in sections if seg['panels'][n][0]==i]
                assert min(pos)==0 and max(pos)==d['limit']
                counts[side]+=1
            if side=='target' and state['clipped']:
                if all(v[0]=='sceneCreate' for v in state['clipped']):
                    notes.append('白模新建按钮的装饰网格超出按钮范围。分段图中图标与文字完整。')
                else:notes.append('待检查按钮裁切 '+str(state['clipped'][:2]))
        report.append(dict(key=key,folder=folder,segments=len(sections),panels=dict(counts),notes=notes,browser=doc['browser'],measured=doc['measured']))
        label=key+' · '+byId[key][6]
        htmlparts.append('<details id="'+key+'"><summary>'+html.escape(label)+'　<small>'+str(len(sections))+' 段　'+html.escape(' '.join(notes))+'</small></summary>')
        htmlparts.append('<p><a href="screens.html#'+key+'">主画面与说明</a> · '+doc['browser']+' · '+doc['measured']+'</p>')
        for s in sections:
            assert not s.get('detached'),key
            htmlparts.append('<p>原版 '+panel(doc['reference'],s['panels'][0])+'　本站 '+panel(doc['target'],s['panels'][1])+'</p><div>')
            for suffix,title in zip(('fari','cheapbuddy','diff'),('原版','本站','差异')):
                path=folder+'/'+s['file']+'-'+suffix+'.jpg'
                with Image.open(root/path) as im: im.verify()
                htmlparts.append(f'<a href="{path}">{title}<img loading=lazy data-src="{path}" alt="{title}"></a>')
            htmlparts.append('</div>')
        htmlparts.append('</details>')
htmlparts.append('''<script>
const q=document.getElementById('q'),list=[...document.querySelectorAll('details')];
function show(){const k=q.value.trim().toLowerCase();for(const e of list){e.hidden=!e.firstElementChild.textContent.toLowerCase().includes(k);if(e.id.toLowerCase()===k)e.open=true}
document.querySelector('output').textContent=list.filter(e=>!e.hidden).length+' / '+list.length}
for(const e of list)e.ontoggle=()=>{if(e.open)for(const i of e.querySelectorAll('img[data-src]')){i.src=i.dataset.src;i.removeAttribute('data-src')}};
q.value=decodeURIComponent(location.hash.slice(1));q.oninput=show;show()</script></html>''')
(root/'scroll.html').write_text('\n'.join(htmlparts))
(root/'scroll.json').write_text(json.dumps(report,ensure_ascii=False,indent=1))
print(len(inventory),'spec entries,',len(report),'surfaces,',sum(r['segments']for r in report),'segments,',sum('待检查' in str(r['notes'])for r in report),'clipping flags')
