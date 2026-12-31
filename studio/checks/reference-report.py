"""Reconcile source, UI and engineering evidence by ID. Never infer an export."""
from reference_catalog import *
from PIL import Image
from io import BytesIO
import math,sys
layouts=['zh-1366','zh-390','en-1366','en-390']
data=load(report/'catalog.json')
rows=data['rows']
art=load(report/'artwork/index.json')
official=load(report/'opus-official/manifest.json')['rows']
native={r['code']:r for r in load(report/'opus-repair/summary.json')['items']}
assert len(native)==29 and sorted(native)==sorted(official)
with (report/'frames/browser-seek.csv').open() as f:
    seek={(r['code'],r['sha256']):r for r in csv.DictReader(f)}
assert len(seek)==842
files={}
def evidence(path,expected=None,size=None):
    assert path.resolve().is_relative_to(report)
    rel=str(path.relative_to(report))
    if rel not in files:
        raw=path.read_bytes()
        if size:
            im=Image.open(BytesIO(raw))
            assert im.size==size and raw.endswith(b'\xff\xd9'),rel
        files[rel]=sha(raw)
    if expected:assert files[rel]==expected,rel
    return rel
def writeCSV(name,records):
    with (report/name).open('w',encoding='utf-8-sig',newline='')as f:
        w=csv.DictWriter(f,fieldnames=list(records[0]));w.writeheader();w.writerows(records)
def screen(code,layout,part):
    k=code+'-'+layout
    path=report/part/(k+'.json')
    a=load(path)
    assert a['id']==rows[code]['id'] and a['code']==code and a['kind']==rows[code]['kind']
    assert a['states'][0]['title']==a['states'][1]['title']==a['name']
    assert a['states'][1]['key']==a['id']
    assert len(a['frames'])==2 and len(a['detail'])>0
    assert a['alerts']==[c for c,v in a['checks'].items()if not v]
    assert not a['alerts'] or part=='application' and a['alerts']==['alignment'],(k,a['alerts'])
    if a['kind']!='static':assert min(a['movement'])>0
    head=[f['seconds']for f in a['frames']]
    assert head==[f['seconds']for f in frames]
    paths=[]
    for j,v in enumerate(a['frames']+a['detail']):
        if j<2:
            m,n=v['media']
            assert m['size']==n['size'] and m['source']==frames[j].get('source',r['urls'].get('g'))
            assert m.get('pts')==n.get('pts') or abs(m['pts']-n['pts'])<.0001
            if a['kind']=='grid':assert abs(m['pts']-frames[j]['pts'])<.00011
            if a['kind']!='grid':assert m['position']==n['position'] and m['index']==n['index']==frames[j]['index']
            assert '/assets/cb-ref-'+frames[j].get('sourceSHA256',videoHash)[:32]+'.' in n['source']
        paths.append([evidence(project/'test-results'/u,size=(1366,900)if layout.endswith('1366')else(390,844))for u in v['images']])
        assert len(paths[-1])==3
    assert all(p[0]!=p[1] for p in paths)
    title=a['name']
    if part=='screens':
        original=load(report/'before'/(k+'.json'))
        assert original['id']==a['id']
        evidence(report/'before'/(k+'-1-cheapbuddy.jpg'))
    return dict(layout=layout,part=part,record=evidence(path),name=title,images=paths,
        previous='before/'+k+'-1-cheapbuddy.jpg' if part=='screens' else None,
        originalError=a['states'][0]['failed'],fullLocal=a['detailMode']=='bundled',
        movement=a['movement'],match=[v['tileDelta']for v in a['frames']],review=a['alerts'])
records=[];caseList=[];engineRows=[]
for code,r in rows.items():
    codeMode=code in official
    grid=r['kind']=='grid'
    meta=load(report/'frames'/(code+'.json'))if grid else art[code]
    assert meta['sourceCommit']==version and meta['id']==r['id']
    frames=meta['frames']
    assert len(frames)==2 and frames[0]['seconds']<frames[1]['seconds']
    assert (frames[0]['sha256']==frames[1]['sha256'])==(r['kind']=='static')
    videoHash=meta.get('sourceSHA256','')
    original=[]
    for frame in frames:
        if grid:
            check=seek[code,frame['sha256']]
            assert check['timingMatched']=='True' and check['sourceSHA256']==videoHash and meta['source']==r['urls']['g']
        f=(report/'frames' if grid else project/'test-results')/frame['file']
        original.append([evidence(f,frame['sha256']),frame['seconds']])
    d=dict(code=code,id=r['id'],name=r['name'],family=r['family'],kind=r['kind'],original=original,urls=r['urls'],prior=r['issue'],referenceOnly=r['referenceOnly'],screens=[],stage='',evidence='',engine=[],official=[])
    if codeMode:
        originalFilm=official[code]
        assert originalFilm['id']==r['id']
        d['official']=[[evidence(report/'opus-official'/f['file'],f['sha256']),f['seconds']]for f in originalFilm['frames']]
        assert len(d['official'])==4
        d['prior']=native[code]['priorExample'] or r['issue']
        d['note']=native[code]['sourceNotes']
        d['stage']='待恢复'
        for subdir in ['scenes','illustrated','opus-repair']:
            f=report/subdir/(code+'.json')
            if not f.exists():continue
            obj=load(f)
            if not obj.get('passed',obj.get('completed')):continue
            assert obj['code']==code and obj['id']==r['id']
            d['stage']='限定镜头' if subdir!='opus-repair' or code in ('T004','T086','T087') else '工程双帧'
            d['note']=obj.get('note')or obj.get('category')or d['note']
            special={
              'T004':'原图与摄影脚本在 1.6、31.5 秒的实拍镜头。未覆盖整片其余原料。',
              'T016':'使用独立发布、同名的 EMS 字库，尚未比对固定上游字体的全部字节。',
              'T086':'仅重算两帧所需的 2025 年影像。32 个景号相符，重算统计存在差异，其他时期未恢复。',
              'T087':'只验证物件进入画面前的镜头，未生成缺失的抠图资源。'}
            if code in special:d['note']=special[code]
            d['evidence']=evidence(f)
            d['engine']=[[evidence(f.parent/y['file'],y['sha256']),y['time']]for y in obj['frames']]
            assert len(d['engine'])==2 and d['engine'][0][1]!=d['engine'][1][1]
            assert len({files[v[0]]for v in d['engine']})==2
            break
        engineRows.append(dict(编号=code,目录标识=d['id'],原问题=d['prior'],原版网页='两帧已验',原工程=d['stage'],说明=d['note'],证据=d['evidence'],整片导出='未验证'))
    for layout in layouts:
        for part in ('screens','application'):
            if part=='application' and not (report/part/(code+'-'+layout+'.json')).exists():continue
            a=screen(code,layout,part)
            d['screens'].append(a)
            caseList.append(dict(编号=code,版本=version,模板=d['id'],名称=a['name'],种类=d['kind'],语言视口=layout,界面=part,首时点=original[0][1],次时点=original[1][1],
                原站详情='完整视频未加载' if a['originalError'] else '原页面状态',本站详情='库内示例' if a['fullLocal'] else d['kind'],
                卡片差异A=a['match'][0],卡片差异B=a['match'][1],复核='另见 alignment.jpg'if a['review']else'逐屏自动核对',画面对数=len(a['images']),记录=a['record'],
                原图A=a['images'][0][0],本站A=a['images'][0][1],差异A=a['images'][0][2],原图B=a['images'][1][0],本站B=a['images'][1][1],差异B=a['images'][1][2]))
    records.append(d)
for layout in layouts:
    path=next((report/'entry').glob('T???-'+layout+'.json'))
    t=load(path)
    assert t['ok'] and t['templates']==578
    for j in ['gallery-'+layout,path.stem+'-open',path.stem+'-handoff']:evidence(report/'entry'/(j+'.jpg'))
stats={}
for part in ['screens','application']:
    q=[d for d in caseList if d['界面']==part]
    stats[part]=dict(groups=len(q),pairs=sum(d['画面对数']for d in q),detailsFailedAtSource=sum(d['原站详情']=='完整视频未加载' for d in q),manual=sum(d['复核'].startswith('另')for d in q))
assert stats['screens']['groups']==1808 and stats['application']['groups']==40
stats.update(version=version,kinds=data['kinds'],project=collections.Counter(a['原工程']for a in engineRows),files=len(files))
audit=load(report/'scene-audit.json')
assert audit['version']==version and audit['summary']['images']==6736
assert not audit['unresolved'] and not audit['summary']['pending'] and not audit['summary']['unresolved']
for key,review in audit['reviews'].items():assert files['screens/'+key]==review['sha256'],key
reviews=load(report/'alignment.json')
alerts={d['编号']+'-'+d['语言视口'] for d in caseList if d['界面']=='application' and d['复核'].startswith('另')}
assert alerts<=set(reviews['records']) and (report/reviews['sheet']).is_file()
for key in alerts:
    for path,digest in reviews['records'][key].items():
        assert files[str(Path(path).relative_to('studio/reference'))]==digest,key
stats['audit']=audit['summary']
writeCSV('comparison.csv',caseList)
writeCSV('repair.csv',engineRows)
save(report/'checksums.json',files)
save(report/'coverage.json',stats)
body=Path(__file__).with_name('reference-report.html').read_text()
(report/'index.html').write_text(body.replace('/*ROWS*/',json.dumps(records,ensure_ascii=False,separators=(',',':')).replace('<','\\u003c')).replace('/*STATS*/',json.dumps(stats,ensure_ascii=False)))
print(stats)
if stats['project']['待恢复']:sys.exit(1)
