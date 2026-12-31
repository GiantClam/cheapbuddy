"""Audit Q15 pairs, output downloads and nested scroll captures independently."""
from pathlib import Path
import json,re,sys
from PIL import Image

base=Path(__file__).resolve().parents[2]/'test-results/bridge/round3'
review=base/'review'
doc=json.loads((review/'index.json').read_text())
assert doc['blocked']==[],doc['blocked']
rows={row['id']:row for row in doc['pairs']}
assert len(rows)==len(doc['pairs'])==240
sessions=['zh-1366','zh-390','en-1366','en-390']
expected={'I%03d'%n for n in range(1,50)}
available={'I001','I002','I003','I006','I007','I009','I010'}
sides=['fari','cheapbuddy','diff']
assert len(list(review.glob('*.png')))==3*len(rows)
def read(path,dims):
    with Image.open(path) as img:
        assert img.size==dims,path
        img.verify()
def audit_log(case,name,edits):
    log=(base/f'run-{name}-{case}.log').read_text()
    assert 'check catalog 0 649' in log and 'check catalog 1 3' in log
    assert 'Screen comparison finished 0' in log and not re.search('^fail ',log,re.M)
    if name in ('refinal','scroll'):
        assert 'check disabled 45 available 9' in log
        assert f'PASS {case} 49 native intents, 54 positions' in log
    assert 'check http 0 200 /api/faristudio/' not in log
    assert log.count('check http 1 200 /api/faristudio/run')==edits
    assert log.count('PASS edit ')==edits
    if name=='units':
        assert log.count('check terms ')==2
        terms=re.findall('^check terms (.*)$',log,re.M)
        assert all(('quota unit' if case.startswith('en') else '制作配额') in text for text in terms)
        assert all(not re.search(r'credits|积分|1 quota units',text,re.I) for text in terms)
    if edits:
        assert log.count('one dispatch [1024, 1024]')==edits
        assert log.count('媒体钱包 · $' if case.startswith('zh') else 'Media wallet · $')>=edits
        assert log.count('check http 1 200 /api/faristudio/quote')>=2*edits
    else:assert 'check http 1 ' not in log
    for status in re.findall('^check status (.*)$',log,re.M):
        assert status in ['409 /api/workspaces/files/mkdir','422 /api/faristudio/quote'],status

nsegments=0
for case in sessions:
    lang,width=case.split('-')
    viewport=(int(width),900 if width=='1366' else 844)
    ids={f'V06-{n}-{case}' for n in range(80,140)}
    assert ids=={key for key in rows if key.endswith('-'+case)}
    methods={i:rows[f'V06-{i}-{case}'] for i in range(80,134)}
    assert {m['name'][:4] for m in methods.values()}==expected
    enabled=[m for m in methods.values() if m['proof'].startswith('本站分组')]
    assert len(enabled)==9 and {m['name'][:4] for m in enabled}==available
    assert sum(m['proof'].startswith('无本站适用费率') for m in methods.values())==45
    assert [i for i,m in methods.items() if '独立下拉项' in m['proof']]==[89]
    for ident in ids:
        row=rows[ident]
        assert row['name'] and row['proof'] and row['role']=='user' and row['path']
        assert len(row['checks'])==2
        for check in row['checks']:
            assert check['lang'].split('-')[0]==lang and check['overflow']==check['broken']==0,ident
        for side in sides:read(review/f'{ident}-{side}.png',viewport)
    audit_log(case,'refinal',0)
    audit_log(case,'approved2',2)
    audit_log(case,'units',2)
    for n,ident,model in [(134,'I002','gpt-image-2.5'),(137,'I003','gpt-image-2.6')]:
        for j,label in enumerate(['报价','确认制作','交付']):
            row=rows[f'V06-{n+j}-{case}']
            assert row['name'].startswith(ident) and model in row['name'] and row['name'].endswith(label)
        read(base/f'{ident}-{model}-{case}.png',(1024,1024))
    print(case,'60 pairs, 49 intents, 54 category positions (9 authorized, 45 disabled), 2 approved one-dispatch downloads')
    if '--main-only' in sys.argv:continue
    folder=review/'segments'/case
    manifest=json.loads((folder/'audit.json').read_text())
    assert set(manifest)==ids
    audit_log(case,'scroll',2)
    n=0
    for ident,record in manifest.items():
        for j,side in enumerate(['reference','target']):
            desc=record[side]
            assert not desc['unnamed'] and not desc['clipped'],(ident,side,desc)
            for i,panel in enumerate(desc['list']):
                positions=[s['panels'][j][1] for s in record['segments'] if s['panels'][j][0]==i]
                assert min(positions)==0 and max(positions)==panel['limit'],(ident,side,panel)
                assert all(0<b-a<=panel['step'] for a,b in zip(positions,positions[1:]))
        for item in record['segments']:
            assert not item.get('detached') and item['file'].startswith(ident+'-')
            for side in sides:read(folder/(item['file']+'-'+side+'.jpg'),viewport)
            n+=1
    assert len(list(folder.glob('*.jpg')))==3*n
    print('  scroll audit',len(manifest),'surfaces,',n,'supplementary segments, all detected axes reached both endpoints')
    nsegments+=n
print('PASS',len(rows),'paired screens,',3*len(rows),'PNG files, 8 fixture downloads. No page overflow or failed visible images.')
if nsegments:print('SUPPLEMENT',nsegments,'segments,',3*nsegments,'JPEG files. No detected clipped/unlabelled buttons or detached panels. Excluded from screen counts.')
