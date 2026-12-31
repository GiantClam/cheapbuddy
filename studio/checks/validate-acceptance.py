"""Audit the assembled worktree without submitting production orders."""
from collections import Counter
from pathlib import Path
from hashlib import sha256
from review_data import collect,root,load
import json,csv,re
rows,d=collect()
byKey={row[0]:row for row in rows}
assert d['expectedEnumerated']==len(byKey) and not d['missingVariants'] and not d['blockedInCurrentRun']
assert len(d['byGroup'])==12 and len(load('matrix.json'))==925
# Every previously blocked source action must now have an expanded original.
assert not d['sourceBlocked']
old={x['id'].removesuffix('-fari') for x in d['previousSourceBlocked']}
assert old=={f"V08-{n}-{l}-{w}" for n in (15,16,18) for l in ('en','zh') for w in (390,1366)}
delegated={v['id']:v for v in load('context/entry/rows.json')}
for key in old:
    assert byKey[key][-1]=='对应画面' and delegated[key]['status']=='direct'
    assert byKey[key][8].startswith('context/entry/delegate/')
assert len(rows)==9647 and d['archivedBeforeRates']==216
assert d['contextReview']['total']==2555 and d['contextReview']['drafts']==136
assert d['contextReview']['draftWrap']==68
assert d['contextReview']['direct']==2408 and d['contextReview']['extension']==147
assert d['contextReview']['gallery']==2312 and d['contextReview']['gallerySegments']>0
assert d['contextual']==2312+147+d['priorCorrections'].get('extension',0)
summary={'previouslyHiddenNowVerified':len(old),'previousContext':d['contextReview'],'priorCorrections':d['priorCorrections'],'archivedBeforeRates':216,'groups':d['byGroup'],'registered':d['records'],'missingFiles':len(d['missingVariants']),
    'referenceActionsHidden':len(d['sourceBlocked']),'context':d['contextual'],
    'reviewedByOwner':d['signedOff'],'accepted':False}
ref=load('bridge/rates/reconciliation.json')
assert len(ref['routes'])==649 and len(set(r['modelId'] for r in ref['routes']))==649
assert all(not r['exactMatches'] and r['status']=='disabled_no_site_reservation' for r in ref['routes'])
assets=root.parent/'.local/runtime/build/cheapbuddy/assets'
entries=load('studio/films/manifest.json')
assert len(entries)==578
catalog={x['code']:x for x in entries}
assert len(catalog)==578 and all(row['prepared'] for row in entries)
files=0
for item in entries:
    code=item['code']
    if item['engine']=='model':
        assert not item['film'] and not item['receipt']
        continue
    assert item['receipt'] and item['film']
    path=root/'studio/films'/code
    film=json.loads((path/'film.json').read_text())
    assert film['id']==item['id'] and film['sha256']==item['sha256']
    name='cb-clip-'+code+'-'+film['sha256'][:16]+'-'+film['captionsSHA256'][:10]
    for src,ext,digest in [('film.mp4','mp4','sha256'),('captions.vtt','vtt','captionsSHA256')]:
        assert sha256((path/src).read_bytes()).hexdigest()==film[digest]==sha256((assets/(name+'.'+ext)).read_bytes()).hexdigest(),code
    files+=1
assert files==544
delivery=load('studio/clip-downloads.json')
assert delivery['afterLogout']==delivery['guest']==401
assert len(delivery['verified'])==files
for code,result in delivery['verified'].items():
    assert result['mp4']==catalog[code]['sha256']
    assert result['vtt']==load('studio/films/'+code+'/film.json')['captionsSHA256']
    assert result['ranges']==[206,206,416]
native=load('studio/original-media/library.json')['assets']
frames=load('studio/original-media/frames.json')
assert len(native)==len(frames)==len(delivery['originals'])==49
for item in native:
    path=item['asset']
    assert item['sha256']==delivery['originals'][path]['sha256']==frames[path]['sha256']
    assert delivery['originals'][path]['range']==206
    assert int(frames[path]['nb_frames'])==int(frames[path]['nb_read_frames'])>0
showcase=load('studio/showcase/index.json')['pairs']
assert len(showcase)==32
assert Counter(x['playback']['cheapbuddy']['url']for x in showcase)==Counter({
    x['asset']:4 for x in native if '/fari-showcase/' in x['asset']})
summary.update(originalFiles=len(native),originalFrames=sum(int(x['nb_read_frames'])for x in frames.values()),
    homeClipsCompared=len(showcase),verifiedLocalDownloads=files)
from validate_models34 import validate
summary.update(localCodeSamples=files, **validate(root))
prior=load('context/prior/summary.json')
assert prior['total']==prior['pixelChecks']==4592 and prior['revisions']==146
codes=load('studio/code-delivery/summary.json')
assert codes['sampleChecks']=={'通过':544} and codes['frames']==80808 and codes['failed']=={}
assert d['modelQuoteScreens']==52 and d['remixScreens']==136
nativeRetry=load('studio/code-delivery/retest/summary.json')
assert nativeRetry['checked']==72 and not nativeRetry['pending'] and nativeRetry['results']['仍有缺口']==26
assert not any('需复查布局' in row[12] or '待补验' in row[12] for row in rows)
summary.update(knownLocalUIBlockers=0,rawDemoGaps=29,rawRetry=nativeRetry,codeDelivery=codes,prior=prior,modelQuoteScreens=52,remixScreens=136,
    currentPairs=len(rows)-216,matchingStates=len(rows)-216-d['contextual'],
    currentScrollPairs=prior['workspaceSegments']+d['contextReview']['entrySegments']+d['contextReview']['gallerySegments'])
for prefix,count in [('V07-D',136),('V06-M',32),('V06-E',20)]:
    assert sum(k.startswith(prefix)for k in byKey)==count
intents={}
cases={}
updated=set(load('studio/films/quality/updated.json'))
for path in (root/'studio/films/quality').glob('*/changed.json'):
    updated.update(json.loads(path.read_text()))
for layout in ('zh-1366','zh-390','en-1366','en-390'):
    samples=load('studio/sample-view/'+layout+'.json')
    assert len(samples)==578
    for ident,s in samples.items():
        code=ident.split('-')[0]
        row=catalog[code]
        assert s['key']==row['id'] and s['ok'] and s['engine']==row['engine'] and ident==code+'-'+layout
        if row['film']:
            assert s['subs']>0 and s['width']==row['width'] and abs(s['seconds']-row['duration'])<.1
            assert s['checkedDownload'] and s['sha256']==row['sha256'] and s['captionsBelow'],ident
            if code in ('T001','T552'):assert s['controls'],ident
        else:
            assert 'seconds' not in s and len(s['requirement'])>=15
            if s.get('reference'):assert s['reference'] in frames
    assert sum(bool(s.get('reference')) for s in samples.values())==7
    active=[]
    for i in range(80,134):
        key='V06-'+str(i)+'-'+layout
        r=byKey[key]
        code,category,name=r[6].split(' · ',2)
        assert re.fullmatch('I[0-9]{3}',code)
        ok='本站分组已有授权线路' in r[7]
        assert ok or '禁止提交' in r[7]
        if ok:active.append(code)
        id=code+'-'+category
        x=intents.setdefault(id,dict(input=code,category=category,enabled=ok,proof=[]))
        assert x['enabled']==ok
        x['proof'].append(key)
    assert len(active)==9 and set(active)==set(('I001','I002','I003','I006','I007','I009','I010'))
    cases[layout]=dict(picker=len(samples),samples=sum('seconds'in i for i in samples.values()),
        fullDownloadAndRange=sum(i.get('checkedDownload',False) for i in samples.values()),
        captionsBelowFrame=sum(bool(i.get('captionsBelow')) for i in samples.values()),
        modelGuides=sum(bool(i.get('requirement')) for i in samples.values()),
        modelReferences=sum(bool(i.get('reference')) for i in samples.values()),positions=54,eligible=9,disabled=45)
assert len(intents)==54 and len({x['input']for x in intents.values()})==49
for item in intents.values():assert len(item['proof'])==4
with open(root/'bridge/round3/matrix.csv','w',encoding='utf-8-sig',newline='') as f:
    w=csv.writer(f)
    w.writerow(['规格','类别','分组可用模型','当前行为','中文桌面','中文窄屏','英文桌面','英文窄屏'])
    for k,x in sorted(intents.items()):
        models=('gpt-image-2.5 / gpt-image-2.6' if x['category']=='image' else 'MiniMax-H3') if x['enabled'] else ''
        w.writerow([x['input'],x['category'],models,'核对本组报价后确认' if models else '无适用费率，禁用，无预留或派单',*x['proof']])
summary.update(environments=cases,sourceRoutes=len(ref['routes']),uniqueIntents=49,eligibleIntents=7,disabledIntents=42)
audit=load('scroll.json')
summary.update(scrollSurfaces=len(audit),scrollPairs=sum(x['segments'] for x in audit),
    layoutAlerts=[x['key']for x in audit if '待检查' in str(x['notes'])])
for folder in ('studio/layout-main','entry/extra/layout','entry/review/layout','entry/delegation/layout'):
    data=load(folder+'/index.json')
    other=load({'studio/layout-main':'studio/screens'}.get(folder,folder[:-7])+'/index.json')
    selected={x['id']for x in data['pairs']}
    expected={x['id']for x in other['pairs']}
    absent=sorted(expected-selected)
    blocked=[row['id'] for row in data['blocked'] if not row['id'].endswith('-fari')]
    summary[folder]=dict(rescreened=len(selected),missing=absent,blocked=blocked)
    assert selected==expected and not blocked,(folder,absent,blocked)
assert not summary['layoutAlerts'],summary['layoutAlerts']
summary['redrawn']=len(updated)
assert len(updated)==79 and all(catalog[k]['film'] for k in updated)
assert summary['scrollSurfaces']==686
(root/'acceptance.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2))
print('Indexed pairs',len(byKey),'additional scroll comparisons',summary['scrollPairs'])
print('T001–T578',files,'paired local films, subtitles and receipts. 34 model templates tracked separately.')
print('49 inputs, 54 positions, 9 eligible and 45 disabled per layout.')
print('Recheck gaps',[(k,v)for k,v in summary.items() if type(v)==dict and (v.get('missing') or v.get('blocked'))])
