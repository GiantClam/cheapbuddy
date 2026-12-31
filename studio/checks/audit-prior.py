"""A16 independent cross-check of the original paired set. Never update original evidence."""
import sys,json,csv,os,hashlib,re,io,collections
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2]
BASE=ROOT/'test-results'
OUT=BASE/'context/prior'
OUT.mkdir(parents=True,exist_ok=True)
if '--actions' in sys.argv:
    # Record actual scroll positions for the prior proposal, release and film flows.
    import pwd
    sys.path.insert(0,str(Path(pwd.getpwuid(os.getuid()).pw_dir)/'Library/Python'/f'{sys.version_info.major}.{sys.version_info.minor}'/'lib/python/site-packages'))
    sys.path.insert(0,str(ROOT/'studio/bridge'))
    from scroll_review import generate
    import recovery_flow
    code=(ROOT/'studio/bridge/native-screen.py').read_text().split("out=OUT/('space'")[0]
    code=code.replace('bridge/round3','context/prior').replace('490+lane','560+lane').replace('1590+lane','1710+lane')
    fixture_scope={}
    repeat='--pair-sync' in sys.argv
    if repeat:
        code=code.replace('560+lane','570+lane').replace('1710+lane','1720+lane').replace('context/prior/live-','context/prior/confirm-')
    exec(compile(code,'prior-live','exec'),fixture_scope)
    recovery_flow.host=fixture_scope['host']
    recovery_flow.OUT=OUT
    actions=(ROOT/'studio/bridge/review_flow.py').read_text()
    actions=actions.replace('review-live-','live-').replace('490+lane','560+lane')
    if repeat:
        actions=actions.replace('560+lane','570+lane').replace("'live-'","'confirm-'").replace("OUT/'review'","OUT/'confirm'")
        actions=actions.replace("    fixture(tmp)",'''    fixture(tmp)
    local=tmp/'studio/local.mjs'
    token="  if(path.startsWith('/v1/')&&await media(req,res))return"
    assert local.read_text().count(token)==1
    gate="  if(['/v1/videos','/v1/images/generations'].includes(path)&&req.method==='POST')for(let j=0;j<900&&fixtureHold('held');j++)await new Promise(r=>setTimeout(r,50))"
    local.write_text("import {existsSync as fixtureHold} from 'node:fs'"+chr(10)+local.read_text().replace(token,gate+chr(10)+token))''')
        actions=actions.replace("    initial=dispatches()\n    for p in pages:\n        with p.expect_response","    initial=dispatches()\n    (tmp/'held').touch()\n    for p in pages:\n        with p.expect_response")
        actions=actions.replace("    capture('V06-'+str(key),",'''    assert (tmp/'held').exists()
    for p in pages:
        p.get_by_text(re.compile('^取消(执行|制作|任务|生成|运行)$|^Cancel run$')).first.wait_for(timeout=9000)
    assert dispatches()-initial==2
    print('check both accepted before delivery',key,flush=True)
    capture('V06-'+str(key),''')
        actions=actions.replace("    for p in pages:\n        p.get_by_text(loc('任务完成'", "    (tmp/'held').unlink()\n    for p in pages:\n        p.get_by_text(loc('任务完成'")
    actions=actions.replace("'studio/bridge/review_flow.py','--child'","'studio/checks/audit-prior.py','--actions','--child'")
    actions=actions.replace("    print('paired',ident,name,flush=True)","    rows[-1]['segments']=generate(pages,ident,out/case)\n    print('paired',ident,name,flush=True)")
    exec(compile(actions,'prior-actions','exec'),globals())
    raise SystemExit(0)
if len(sys.argv)>1 and sys.argv[1]=='space':
    # Reuse the isolated, unchanged browser fixture and its trumanMap metadata check.
    scaffold=(ROOT/'studio/checks/recapture_entry_states.py').read_text()
    assert scaffold.count('    mesh=ROOT/')==1
    scaffold=scaffold[:scaffold.index('    mesh=ROOT/')]+r'''
    feeds=[[],[]]
    for i,p in enumerate(pages):
        def log_step(response,i=i):
            parsed=urlsplit(response.url)
            if parsed.path=='/api/workspaces/files/read' and response.status==200:
                feeds[i].append(('read',parse_qs(parsed.query).get('path',[''])[0]))
            if parsed.path=='/api/faristudio/run':feeds[i].append(('run',response.status))
        p.on('response',log_step)
    note='原版先核验同源插件内容及带版本号默认清单的加载失败，再仅在原版模拟无版本号清单。本站使用原始带版本号地址。'
    for p in pages:
        start(p)
        wait_for_scene(p)
    capture('V07-21','白模预演 · 新建场景','.sceneStudio:visible',note+'两端新建并加载真实白模编辑器。')
    for p in pages:
        control=p.locator('button[title^="一键搭好教室"]:visible,button[title*="classroom" i]:visible')
        if control.count():control.first.click(timeout=5500)
        else:p.get_by_text(re.compile('^教室$|^Classroom$',re.I)).first.click(timeout=5500)
    pages[1].wait_for_timeout(3400)
    capture('V07-22','白模预演 · 教室','.sceneStudio:visible',note+'两端分别在原生编辑器点击教室预设。')
    for p in pages:
        close=p.locator('button.closeStudio:visible').first
        close.click(timeout=26000)
        close.wait_for(state='hidden',timeout=30000)
        p.locator('.sceneGrid .projectEntry:visible').first.wait_for(timeout=15000)
    capture('V07-23','白模预演 · 保存','.sceneGrid .projectEntry:visible',note+'两端关闭并返回各自项目列表，读取磁盘工程验证节点及场景数据。')
    def saved():
        project={}
        for f in (tmp/'.local/fixture-data').rglob('*.json'):
            if f.stat().st_size>800000:continue
            try:
                n=json.loads(f.read_text())['nodes'][0]
                if n['type']!='remote-trumanMap' or not n['data']['trumanMapPath']:continue
            except (TypeError,KeyError,IndexError,UnicodeError,ValueError):continue
            files=[a for a in (f.parent/'assets').rglob('*.json') if a.is_file() and a.stat().st_size>4000]
            if not files:continue
            file=max(files,key=lambda x:x.stat().st_size)
            project[n['id']]=(file.name,file.stat().st_size,hashlib.sha256(file.read_bytes()).hexdigest())
        return project
    before=saved()
    print('check saved',len(before),[b[1] for b in before.values()],flush=True)
    assert len(before)==2
    for i,p in enumerate(pages):
        m=len(feeds[i])
        p.locator('.sceneGrid .projectEntry:visible').first.click()
        wait_for_scene(p)
        p.wait_for_timeout(2800)
        names=[Path(a).name for op,a in feeds[i][m:] if op=='read']
        key=next((k for k,t in before.items() if t[0] in names),None)
        assert key
        assert not any(op=='run' for op,_ in feeds[i])
        events.append(dict(side=sides[i],readAfterReopen=True,reads=len(names),fileBytes=before[key][1],sceneSha256=before[key][2],paidRequests=0))
    assert set(before)==set(saved())
    events.append(dict(verifiedProjects=2,sameNodes=True))
    capture('V07-24','白模预演 · 重开','.sceneStudio:visible',note+'两端重新打开工程并读取原场景文件，节点标识未改变，无制作派单。')
''' +scaffold[scaffold.index('def execute():'):]
    scaffold=scaffold.replace('context/entry','context/prior').replace('studio/checks/recapture_entry_states.py','studio/checks/audit-prior.py')
    exec(compile(scaffold,'isolated-white','exec'),globals())
    raise SystemExit(0)

from PIL import Image,ImageChops
from concurrent.futures import ThreadPoolExecutor
def read(f):
    return json.loads((BASE/f).read_text())
def rel(p):
    return os.path.relpath(p,BASE)
cols=['参照','目标','对照或像素差']
prior={r['画面编号']:r for r in csv.DictReader((BASE/'context/before.csv').open(encoding='utf-8-sig')) if r['参照类型']=='对应画面'}
assert len(prior)==4592
def check_image(pair):
    uid,r=pair
    p=[BASE/r[k] for k in cols]
    files=[f.read_bytes() for f in p]
    raw,target,margin=[Image.open(io.BytesIO(data)) for data in files]
    market=r['目标'].startswith('market/')
    picker=uid.startswith('V07-T')
    ah,bh,ch=[hashlib.sha256(f).hexdigest() for f in files]
    pixels=(max(raw.width,target.width),max(raw.height,target.height))
    viewport=tuple(map(int,r['视口'].split('×')))
    def fit(x):
        if x.size==pixels:return x.convert('RGB')
        y=Image.new('RGB',pixels)
        y.paste(x)
        return y
    delta=ImageChops.difference(fit(raw),fit(target))
    if picker:
        temp=io.BytesIO()
        delta.convert('L').save(temp,format='JPEG',quality=78)
        expected=Image.open(temp)
    else:
        red,green,blue=delta.split()
        expected=ImageChops.lighter(red,ImageChops.lighter(green,blue))
        if market:expected=expected.point([0]*32+[255]*224)
    valid=margin.size==expected.size and not ImageChops.difference(expected,margin.convert('L')).getbbox()
    return dict(id=uid,raw=raw.size,target=target.size,diff=margin.size,sha256=[ah,bh,ch],
                recomputed=valid,baseSize=(raw.size==target.size==viewport),nonblank=all(z.getextrema()[1]-z.getextrema()[0]>=35 for z in [raw.convert('L'),target.convert('L')]))
if '--pixels' in sys.argv:
    with ThreadPoolExecutor(max_workers=3) as pool,(OUT/'pixels.jsonl').open('w') as f:
        for i,item in enumerate(pool.map(check_image,prior.items()),1):
            f.write(json.dumps(item)+'\n')
            if not i%100:f.flush()
    raise SystemExit(0)


from html import escape
style="""<!doctype html><html lang=zh-CN><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1">
<style>body{font:15px/1.65 system-ui;background:#081520;color:#f0f6fc;margin:3%;overflow-wrap:anywhere}
a{color:#9fd5ff}pre{padding:1em;background:#102737;white-space:pre-wrap;overflow-wrap:anywhere}
section{display:flex;flex-wrap:wrap;gap:1em}figure{min-width:min(100%,290px);flex:1;margin:0}img{display:block;max-width:100%;max-height:82vh;object-fit:contain;object-position:top}</style>"""
def triplet(folder,key,ext='png'):
    return [rel(folder/f'{key}-{side}.{ext}') for side in ('fari','cheapbuddy','diff')]
def link(dest,label):
    assert (BASE/dest).is_file(),dest
    return f'<a href="../../../{escape(dest)}">{escape(label)}</a>'
def preview(img):
    return '<section>'+''.join('<figure>'+link(f,s)+f'<a href="../../../{escape(f)}"><img loading=lazy src="../../../{escape(f)}" alt="{s}"></a></figure>' for f,s in zip(img,['原版','本站']))+'</section>'+link(img[2],'差异图')
pages=OUT/'pages'
pages.mkdir(exist_ok=True)
changed=[]
def item(key,status,why,img,proof,links,extra=''):
    dest=pages/(key+'.html')
    original=prior[key]
    changed.append(dict(id=key,status=status,reason=why,images=img,proof=rel(dest)))
    title=key+' · '+original['画面']
    html=style+'<title>'+escape(title)+'</title><a href="../index.html">返回审计目录</a><h1>'+escape(title)+'</h1>'
    html+='<p>'+escape(' · '.join(original[n] for n in ['角色','语言','视口','用例与覆盖','源码基线']))+'</p>'
    html+='<p>'+escape(why)+'</p>'+preview(img)+'<p>'+'　'.join(link(*v) for v in links)+'</p>'
    html+='<pre>'+escape(json.dumps(proof,ensure_ascii=False,indent=2))+'</pre>'+extra
    dest.write_text(html+'</html>')
for case in ['zh-1366','zh-390','en-1366','en-390']:
    folder=OUT/'space'/case
    report=read(folder/'index.json')
    controls=read(folder/'audit.json')
    assert 'Screen comparison finished 0' in (OUT/f'white-{case}.log').read_text()
    plugin,a,b,verification=report['events']
    assert not report['blocked'] and len(report['pairs'])==4 and plugin['originalVersionRejected']
    assert verification['verifiedProjects']==2 and verification['sameNodes']
    assert a['sceneSha256']==b['sceneSha256'] and a['fileBytes']==b['fileBytes']
    assert all(i['readAfterReopen'] and not i['paidRequests'] for i in [a,b])
    for pair in report['pairs']:
        key=pair['id']
        c=controls[key]
        assert not c['target']['unnamed']
        if c['target']['clipped']:
            assert key.startswith('V07-23-') and all(v[0]=='sceneCreate' for v in c['target']['clipped'])
        assert all(not i['overflow'] and not i['broken'] for i in pair['checks'])
        assert all(not i.get('detached') for i in c['segments'])
        img=triplet(folder,key)
        original=prior[key]
        v=check_image((key,{**original,**dict(zip(cols,img))}))
        assert v['recomputed'] and v['baseSize'] and v['nonblank']
        extra='<h2>补拍前</h2>'+preview([original[k] for k in cols])
        if key.startswith('V07-23-'):
            extra+='<p>保存后列表滚到末段可见工程卡片。新建按钮的 .createFloor 是装饰网格，负边距触发控件宽度告警，图标、文字及工程卡片完整。可核对 .local/runtime/apps/web/src/pages/home/pages/trumanMap/index.vue:450–483。</p>'
            extra+='<h2>回到列表时的初始位置</h2>'+preview(img)
            tail=c['segments'][-1]
            assert all(tail['panels'][i]==[0,c[s]['list'][0]['limit']] for i,s in enumerate(['reference','target']))
            img=triplet(folder,tail['file'],'jpg')
            x,y,z=[Image.open(BASE/n) for n in img]
            r,g,b=ImageChops.difference(x.convert('RGB'),y.convert('RGB')).split()
            tmp=io.BytesIO()
            ImageChops.lighter(r,ImageChops.lighter(g,b)).save(tmp,format='JPEG',quality=85)
            assert not ImageChops.difference(Image.open(tmp),z.convert('L')).getbbox()
        for s in c['segments']:
            extra+='<h2>滚动分段 '+escape(s['file'])+'</h2>'+preview(triplet(folder,s['file'],'jpg'))
        why=pair['proof']+'本机隔离执行，存档 JSON 内容相同。'
        if key.startswith('V07-23-'):why+='两端同时滚到末段展示工程卡片。'
        item(key,'direct',why,img,dict(pair=pair,audit=c,events=report['events'],comparison=v,source='.local/runtime/apps/web/src/pages/home/pages/trumanMap/sceneProject.vue:127–134 · .local/runtime/apps/server/src/routes/nodes/get.ts:97 · studio/bridge/production-ui.mjs:133–138'),[(rel(OUT/f'white-{case}.log'),'运行日志'),(rel(folder/'version-rejected.png'),'默认清单错误现场'),(rel(folder/'index.json'),'操作凭证'),(rel(folder/'audit.json'),'控件与分段'),('../studio/checks/audit-prior.py','验证脚本')],extra)
market={}
for source in ['market/review','market/extra','market/segments']:
    for v in read(source+'/report.json')['items']:
        if v['stage']!='同组件':continue
        key=v['group']+'-'+(v['id'][:4] if source=='market/segments' else v['batch']+'-')+v['screen'][4:]
        market[key]=(source,v)
        if source!='market/segments' or not v['position'] or v['sourcePosition']:continue
        position=v['position']
        kind=position['kind']
        axis=position['axis']
        ref,now=[read(source+'/'+v[k]) for k in ['sourceDOM','dom']]
        m='max'+axis.upper()
        extent=max([s[m] for s in ref['areas'] if s['tag']==kind] or [0])
        assert extent<=4 and position['extent']>4
        assert not now['issues'] and not now['clipped'] and not now['warnings'] and not now['wrappedCurrency']
        assert now['documentWidth']<=now['width'] and ref['dialog']==now['dialog']
        assert not v['issues']
        img=[prior[key][k] for k in cols]
        assert hashlib.sha256((BASE/img[1]).read_bytes()).hexdigest()==v['targetSha256']
        parent=v['parent'].split('-',1)[1][:3]+'-'+v['parent'][0]+'-'+v['parent'].split('-',2)[2]
        assert prior[parent]['参照']==img[0] or img[0]==f"market/segments/english/{v['parent'][2:]}/source-full.png"
        note={'page':'整页纵向','panel':'筛选条横向','table':'表格横向'}[kind]
        why=f"同一{prior[parent]['画面']}状态。本站布局新增{note}滚动分段，原版对应范围 {extent} px，本站 {position['extent']} px。原版保留完整页面，本站按该分段的位置复核。"+v['fee']
        links=[(source+'/report.json','分段报告'),(source+'/'+v['sourceDOM'],'原版 DOM'),(source+'/'+v['dom'],'本站 DOM'),(source+'/audit.json','容器记录'),('../studio/market/segments-report.py','复核依据')]
        more='<h2>对应的完整画面</h2>'+preview([prior[parent][k] for k in cols])
        item(key,'extension',why,img,dict(parent=parent,sourceAreas=ref['areas'],targetAreas=now['areas'],evidence=v),links,more)
assert len(changed)==58 and len(market)==1346
sync=read(OUT/'confirm/index.json')
actions=read(OUT/'review/index.json')
assert not (sync['blocked'] or actions['blocked']) and len(actions['pairs'])==88 and len(sync['pairs'])==24
new_actions={}
for folder,report in [('review',actions),('confirm',sync)]:
    for s in report['pairs']:
        new_actions[s['id']]=(folder,s)
assert len(new_actions)==88
for key,(folder,pair) in new_actions.items():
    case=key.split('-',2)[-1]
    c=read(OUT/folder/case/'audit.json')[key]
    assert not c['target']['clipped'] and not c['target']['unnamed']
    assert all(not i['overflow'] and not i['broken'] for i in pair['checks'])
    assert all(not i.get('detached') for i in c['segments'])
    img=triplet(OUT/folder,key)
    original=prior[key]
    comparison=check_image((key,{**original,**dict(zip(cols,img))}))
    assert comparison['recomputed'] and comparison['baseSize'] and comparison['nonblank']
    why=pair['proof']+'原生界面隔离复拍。'
    if key.startswith(('V06-74-','V06-76-')):
        why+='为避免模拟服务先后交付导致两端状态错位，等待两端都已受理且取消按钮可见才截图。'
    if key.startswith(('V07-31-','V07-32-','V07-33-','V07-34-')):
        why+='原版的声音默认值与本站不同，本站按通道能力明确提示无声。失败原文由模拟服务返回。'
    logfile=OUT/(('sync-' if folder=='confirm' else 'actions-')+case+'.log')
    assert 'Screen comparison finished 0' in logfile.read_text()
    extra='<h2>先前留存</h2>'+preview([original[k] for k in cols])
    if folder=='confirm':
        extra+='<h2>未同步模拟上游返回时</h2>'+preview(triplet(OUT/'review',key))
    for s in c['segments']:
        extra+='<h2>滚动分段 '+escape(s['file'])+'</h2>'+preview(triplet(OUT/folder/case,s['file'],'jpg'))
    item(key,'direct',why,img,dict(pair=pair,audit=c,comparison=comparison),
         [(rel(logfile),'运行日志'),(rel(OUT/folder/'index.json'),'交互记录'),(rel(OUT/folder/case/'audit.json'),'滚动审核'),(original['相关记录'],'原始功能凭证'),('../studio/bridge/review_flow.py','交互流程'),('../studio/checks/audit-prior.py','复拍脚本')],extra)
assert len(changed)==146
changed.sort(key=lambda x:x['id'])
(OUT/'rows.json').write_text(json.dumps(changed,ensure_ascii=False,indent=2)+'\n')
index=style+'<title>A16 · 对应画面复查</title><h1>原有对应画面复查</h1><p>原登记中 16 组白模和 88 组制作交互补拍，42 个市场分段补记滚动差异。原始截图和记录保持不变。</p>'
index+=''.join(f'<p><a href="pages/{r["id"]}.html">{r["id"]}</a> · {escape(r["reason"])}</p>' for r in changed)
(OUT/'index.html').write_text(index+'</html>')
print('changed',len(changed))


# Audit the original 4,592 rows, including those now superseded by a newer screen.
pixels={row['id']:row for row in map(json.loads,(OUT/'pixels.jsonl').open())}
assert set(prior)==set(pixels)
revisions={x['id']:x for x in changed}
templates={r['规格']:r for r in csv.DictReader((BASE/'studio/templates.csv').open(encoding='utf-8-sig'))}
screens={x['key']:x for x in read('scroll.json') if x['key'] in prior}
assert len(screens)==614
from functools import lru_cache
@lru_cache(maxsize=100)
def doc(path):return read(path)
@lru_cache(maxsize=12)
def screen_group(folder):
    return {i['id']:i for i in doc(folder+'/index.json')['pairs']}
def audit_panel(key,base):
    a=doc(base+'/audit.json')[key]
    assert not a['target']['unnamed'] and all(c[0]=='sceneCreate' for c in a['target']['clipped'])
    assert not any(s.get('detached') for s in a['segments'])
    for s in a['segments']:
        for p in triplet(BASE/base,s['file'],'jpg'):
            assert (BASE/p).stat().st_size>0
    for direction,side in enumerate(['reference','target']):
        for i,cn in enumerate(a[side]['list']):
            offsets=[s['panels'][direction][1] for s in a['segments'] if s['panels'][direction][0]==i]
            assert offsets[0]==0 and offsets[-1]==cn['limit']
            assert all(0<y-x<=cn['step'] for x,y in zip(offsets,offsets[1:]))
    return len(a['segments'])
ledger=[]
for key,row in prior.items():
    px=pixels[key]
    assert px['recomputed'] and px['nonblank']
    assert (BASE/row['相关记录']).is_file()
    record=dict(id=key,group=key[:3],variant=row['语言']+' '+row['视口'],title=row['画面'],status='direct',kind='',match='',semantic='',changes='',segments='',evidence='',dom='',audit='',replacement='')
    if key in market:
        source,v=market[key]
        a,b=[read(source+'/'+v[t]) for t in ['sourceDOM','dom']]
        assert not v['issues'] and not b['issues'] and not b['clipped'] and not b['warnings'] and not v['wrappedCurrency'],key
        assert v['targetSha256']==px['sha256'][1] and a['dialog']==b['dialog']==v['dialog']
        assert b['controls']==v['controls'] and b['documentWidth']<=b['width']
        assert v['controls']>=v['sourceControls'] or v['feature']=='V09-26' and '报价已失效' in v['fee']
        assert v['step']==row['画面'] and v['role']==row['角色']
        assert all(rel((BASE/source/v[p]).resolve())==row[col] for p,col in zip(['source','target','difference'],cols))
        record.update(kind='market',match=v['parent'] if 'parent' in v else v['id'],
            semantic=('弹窗' if v['dialog'] else '页面')+' · '+v['step']+' · '+v['fee'],
            changes=' / '.join(v['findings']) or v['notes'],evidence=source+'/report.json',dom=source+'/'+v['dom'])
        if key in revisions:record.update(status='extension',changes=revisions[key]['reason'],replacement=revisions[key]['proof'])
    elif key.startswith('V07-T'):
        assert px['baseSize']
        item=key[4:]
        code,layout=item.split('-',1)
        f='studio/picker/'+layout+'.json'
        v=doc(f)[item]
        a,b=v['states']
        assert v['ok'] and v['key']==templates[code]['授权目录标识']
        assert a['name']==b['name']==row['画面'] and a['matched']==b['matched'] and b['matched']>=1
        assert not (a['covered'] or b['covered'] or a['overflow'] or b['overflow'])
        record.update(kind='picker',match=v['key'],semantic='搜索、选中、取消 · '+b['name'],changes='只验证选择器和可见性，交付另行记录。',evidence=f)
    else:
        folder=str(Path(row['目标']).parent)
        v=screen_group(folder)[key]
        assert px['baseSize'] and v['name']==row['画面']
        assert all(s['lang'].startswith(row['语言']) for s in v['checks'])
        assert not (v['checks'][1]['overflow'] or v['checks'][1]['broken'])
        record.update(kind='workspace',match=v['id'],evidence=folder+'/index.json',semantic=row['差异与边界'])
        if row['结论']=='适配前留档':
            n=int(key.split('-')[1])
            later='V06-'+str(n+66)+'-'+key.split('-',2)[-1]
            if later in prior:
                assert prior[later]['画面'][:4]==v['name'][:4]
            else:
                assert later.startswith('V06-89-') and v['name'].startswith('I009')
                assert (BASE/'context/entry/pages'/(later+'.html')).is_file()
            record.update(status='historical',replacement=later,changes='以相同语言、视口和输入编号的 Q15 后状态为准。')
        else:
            if key in revisions:
                newer=revisions[key]
                assert newer['status']=='direct'
                if key.startswith(('V07-21-','V07-22-','V07-23-','V07-24-')):where='space'
                else:where=new_actions[key][0]
                folder='context/prior/'+where+'/'+key.split('-',2)[-1]
                record.update(changes=newer['reason'],replacement=newer['proof'])
            else:
                folder=screens[key]['folder']
            count=audit_panel(key,folder)
            record.update(audit=folder+'/audit.json',segments=count)
            if key in screens:assert count==screens[key]['segments']
    ledger.append(record)
assert len(ledger)==4592
stats=dict(total=len(ledger),kinds=dict(collections.Counter(r['kind'] for r in ledger)),status=dict(collections.Counter(r['status'] for r in ledger)),pixelChecks=sum(1 for v in pixels.values() if v['recomputed']),workspaceSegments=sum(r['segments'] or 0 for r in ledger),newSegments=sum(r['segments'] or 0 for r in ledger if r['id'] in revisions),revisions=len(revisions))
(OUT/'summary.json').write_text(json.dumps(stats,indent=2,ensure_ascii=False)+'\n')
with (OUT/'ledger.csv').open('w',encoding='utf-8-sig',newline='') as f:
    w=csv.DictWriter(f,fieldnames=list(ledger[0]))
    w.writeheader()
    w.writerows(ledger)
(OUT/'index.html').write_text(index.replace('<h1>','<p><a href="ledger.csv">全部 4592 组复核表</a>　<a href="pixels.jsonl">像素和散列记录</a>　<a href="summary.json">分类汇总</a></p><h1>')+'</html>')
print(stats)
