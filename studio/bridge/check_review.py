"""Verify paired evidence dimensions, per-layout coverage and image availability."""
import json,re
from pathlib import Path
from PIL import Image

root=Path(__file__).resolve().parents[2]
report=root/'test-results/bridge/review'
doc=json.loads((report/'index.json').read_text())
expected=set(['V06-'+str(i) for i in range(14,80)]+['V07-'+str(i) for i in range(21,35)])
pairs={row['id']:row for row in doc['pairs']}
assert len(pairs)==len(doc['pairs'])
expected_intents={'I'+str(i).zfill(3) for i in range(1,50)}
incomplete=False
for language in ['zh','en']:
    for x,y in [(1366,900),(390,844)]:
        case=f'-{language}-{x}'
        subset={key[:-len(case)]:row for key,row in pairs.items() if key.endswith(case)}
        missing=sorted(expected-set(subset))
        damaged=[]
        intents=set()
        for key,row in subset.items():
            assert row['name'] and row['proof'] and row['role']=='user' and row['path']
            assert len(row['checks'])==2 and all(c['lang'].split('-')[0]==language for c in row['checks'])
            label=re.match(r'I\d{3}',row['name'])
            if label:intents.add(label[0])
            if any(c['broken'] or c['overflow'] for c in row['checks']):damaged.append(key)
            for side in ['fari','cheapbuddy','diff']:
                path=report/(row['id']+'-'+side+'.png')
                with Image.open(path) as image:
                    assert image.size==(x,y)
                    image.verify()
        print(case[1:],len(subset),'paired screens',len(intents),'intents','missing',missing,'layout flags',damaged)
        if damaged or set(subset)!=expected or intents!=expected_intents:incomplete=True
print('Blocked',[(r['id'],r['reason']) for r in doc['blocked']])
if incomplete or doc['blocked'] or len(pairs)!=4*len(expected):raise SystemExit(1)
print('PASS',len(pairs),'paired views,',3*len(pairs),'PNG files, no flagged horizontal overflow or failed visible image')
