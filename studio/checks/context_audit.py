"""Reconcile the immutable set of previous context IDs with actual screenshots and interaction results."""
from pathlib import Path
from collections import Counter
import csv, json, io, hashlib
from PIL import Image, ImageChops
from concurrent.futures import ThreadPoolExecutor
root=Path(__file__).resolve().parents[2]/'test-results'
ctx=root/'context'
layouts=['zh-1366','zh-390','en-1366','en-390']
def load(file):return json.loads((root/file).read_text())
def existing(rel):
    path=root/rel
    assert root in path.resolve().parents and path.is_file() and path.stat().st_size,rel
    return path
def triplet(images,size=None):
    assert len(images)==len(set(images))==3
    for path in images:
        with Image.open(existing(path)) as im:
            if size:assert im.size==size,(path,im.size,size)
            im.verify()
def read_base():
    with (ctx/'before.csv').open(encoding='utf-8-sig',newline='') as f:
        all_rows=list(csv.reader(f))[1:]
    assert len(all_rows)==len({r[0]for r in all_rows})==7147
    base={r[0]:r for r in all_rows if r[-1]=='上下文'}
    assert len(base)==2555
    return base
def build():
    base=read_base()
    other=load('context/entry/rows.json')+load('context/ops/rows.json')
    by_id={r['id']:r for r in other}
    assert len(by_id)==len(other)==243 and all(r['status'] in ('extension','direct')for r in other)
    for k,r in by_id.items():
        assert k in base
        r['before']=base[k][8:11]
        r.update(language=base[k][2],viewport=base[k][3],name=base[k][6],role=base[k][4],path=base[k][5])
        triplet(r['images'])
        triplet(r['before'])
        existing(r['proof'])
    rules={r['code']:r for r in load('studio/models34/matrix.json')['rows']}
    all_codes={f'T{i:03}'for i in range(1,579)}
    for lay in layouts:
        old=load('context/catalog/before/'+lay+'.json')
        current=load('context/catalog/current/'+lay+'.json')
        samples=load('studio/sample-view/'+lay+'.json')
        drafts=load('context/drafts/'+lay+'.json')
        originals=load('context/drafts/original-'+lay+'.json')
        assert len(originals)==34
        assert len(current)==len(old)==len(samples)==578 and len(drafts)==34
        assert set(current)==set(old)=={'V07-S'+c[1:]+'-'+lay for c in all_codes}
        assert len({r['rawId']for r in current.values()})==578
        lang,w=lay.split('-')
        for k,doc in current.items():
            code=doc['code']
            assert k in base and k=='V07-S'+code[1:]+'-'+lay
            initial=old[k]
            assert initial['ok'] and doc['ok'] and doc['checked'] and doc['checks'] and all(doc['checks'].values()) and not doc['alerts'],k
            a,b=doc['states']
            q=samples[code+'-'+lay]
            assert q['ok'] and doc['template']==initial['template']==q['key']==b['local']==b['key']
            assert a['title']==b['title']==initial['states'][0]['title']==initial['states'][1]['title']
            assert a['originalText']==b['originalText'] and a['category']==b['category'] and b['overflow']==0
            assert a['reachable'] and b['reachable'] and not b['failed'] and not b['broken']
            if b['video']:assert abs(b['position']-1.5)<.1 and b['controls']
            if a['video']:assert a['video']==b['video'] and abs(a['position']-1.5)<.1
            stage=b.get('stage')
            draft=None
            if code in rules:
                assert drafts[code]['ok'] and drafts[code]['key']==q['key'] and drafts[code]['requests']==0
                assert stage==q['stage']==rules[code]['step'] and q['engine']=='model' and q['requirement'] in b['note']
                assert b['action']==('打开草稿' if lang=='zh' else 'Open draft')
                assert ('分组计费' if lang=='zh' else 'Group rates')in b['notice']
                draft='context/drafts/'+code+'-'+lay+'.jpg'
                existing(draft)
                source=originals[code]
                assert source['ok'] and source['draft']==[False] and source['key']==q['key'] and source['images'][1]==draft
                triplet(source['images'],tuple(map(int,base[k][3].split('×'))))
                result={'visual':'仅可单独询价无声镜头','product-image':'仅可询价 M1 商品首图','disabled':'仅做方案，制作禁用'}[stage]
                result+='。打开草稿后保留模板及原提示，未发送、未预留。'
            else:
                assert q['engine']=='code' and not stage and q['checkedDownload'] and q['captionsBelow'] and q['subs']
                assert b['video'] and (a['video'] or b['cue'])
                result='工具内本地样片、字幕及下载另测。'
            raw='原版在隔离环境中预览报错。' if a['failed'] else ''
            media=('原片' if a['video'] else '本机样片' if b['video'] else '原封面' if b.get('poster') else '无本地视频')
            detail={'原片':'两侧原片定位至 1.5 秒。','本机样片':'本站明确标示本地短样片及中文字幕。','原封面':'展示原版封面与缺片说明。','无本地视频':'保留名称、原文及缺片说明。'}[media]
            note=raw+detail+'原版标题、分类和说明一致。'+result
            slide=[0,0]
            for part in doc['segments']:
                for j,s in enumerate([a,b]):
                    assert slide[j]<=part['scroll'][j]<=s['max']+1 and part['scroll'][j]-slide[j]<=s['panel'][3]+1,k
                slide=part['scroll']
            assert all(abs(s['max']-slide[j])<=1 for j,s in enumerate([a,b]))
            previousDraft=None
            if draft and lang=='en' and (ctx/'draft-wrap'/('en-'+w+'.json')).is_file():
                refreshed=load('context/draft-wrap/'+lay+'.json')
                assert refreshed[code]==drafts[code]
                previousDraft=draft
                draft=draft.replace('/drafts/','/draft-wrap/')
                with Image.open(existing(draft)) as b1, Image.open(existing(source['images'][0])) as a1:
                    assert a1.size==b1.size
                    deltaFile=draft[:-4]+'-diff.jpg'
                    ImageChops.difference(a1,b1).convert('L').save(root/deltaFile,quality=84)
                    source['images']=[source['images'][0],draft,deltaFile]
                triplet(source['images'],tuple(map(int,base[k][3].split('×'))))
            by_id[k]=dict(id=k,status='direct',previousDraft=previousDraft,name=code+' · '+b['title'],language=lang,viewport=base[k][3],
                role=base[k][4],path='灵感 → 模板 → '+q['key']+' → 详情',code=code,media=media,stage=stage,draft=draft,handoff=originals[code]['images'] if draft else None,
                proof='context/catalog/current/'+lay+'.json',reason=note,images=doc['images'],before=initial['images'],
                rawUnavailable=a['failed'],beforeFailed=initial['states'][1]['failed'],delta=doc['over32'],
                segments=doc['segments'],quick=base[k][8:11],quickBefore=[s.replace('studio/sample-view/','context/quick-before/')for s in base[k][8:11]],
                quickID=k.replace('V07-S','V07-Q'),browser=doc['browser'])
    assert set(by_id)==set(base)
    rows=[by_id[k]for k in sorted(by_id)]
    dest=ctx/'cross'
    dest.mkdir(exist_ok=True)
    def verify(r):
        if not r.get('code'):return
        size=tuple(map(int,r['viewport'].split('×')))
        for item in [r['before'],r['images'],r['quick'],r['quickBefore']]+[s['images'] for s in r['segments']]:
            triplet(item,size)
        aa,bb=(existing(f)for f in (r['images'][0],r['quick'][1]))
        cross=dest/(r['id']+'.jpg')
        if not cross.is_file() or max(aa.stat().st_mtime,bb.stat().st_mtime)>cross.stat().st_mtime:
            with Image.open(aa) as a,Image.open(bb) as b:
                diff=ImageChops.difference(a.convert('RGB'),b.convert('RGB'))
                diff.convert('L').save(cross,quality=82)
        r['cross']=str(cross.relative_to(root))
        with Image.open(cross) as im:
            assert im.size==size
            im.verify()
    with ThreadPoolExecutor(max_workers=4) as pool:list(pool.map(verify,rows))
    counts=dict(total=len(rows),**Counter(r['status'] for r in rows),
        byArea=dict(Counter(r['id'][:3] for r in rows)),gallery=len([r for r in rows if r.get('code')]),
        media=dict(Counter(r['media']for r in rows if r.get('code'))),drafts=sum(bool(r.get('draft'))for r in rows),
        draftWrap=sum(bool(r.get('previousDraft')) for r in rows),draftKinds=dict(Counter(r['stage']for r in rows if r.get('draft'))),unavailableInRaw=sum(bool(r.get('rawUnavailable')) for r in rows),
        beforeFailed=sum(bool(r.get('beforeFailed')) for r in rows),gallerySegments=sum(len(r.get('segments',[])) for r in rows),
        entrySegments=load('context/entry/summary.json')['segments'],missing=0,blocked=0,signedOff=0)
    data=dict(baseline=hashlib.sha256((ctx/'before.csv').read_bytes()).hexdigest(),summary=counts,rows=rows)
    (ctx/'review.json').write_text(json.dumps(data,ensure_ascii=False))
    (ctx/'summary.json').write_text(json.dumps(counts,ensure_ascii=False,indent=2))
    print(counts,flush=True)
    return data
if __name__=='__main__':build()
