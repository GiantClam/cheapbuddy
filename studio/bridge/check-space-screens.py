"""Verify the isolated 3D scene and read-only access evidence."""
from pathlib import Path
from PIL import Image
import json,hashlib

root=Path(__file__).resolve().parents[2]
base=root/'test-results/bridge/round3'
folder=base/'space'
pairs=json.loads((folder/'index.json').read_text())
assert not pairs['blocked'] and len(pairs['pairs'])==8
rows={r['id']:r for r in pairs['pairs']}
assert len(rows)==8
mesh=root/'studio/fari/services/web/toonflow/deploy/motion/runtime/science3d/models/disc-brake-caliper.glb'
digest=hashlib.sha256(mesh.read_bytes()).hexdigest()
count=0
for case in ['zh-1366','zh-390','en-1366','en-390']:
    directory=folder/'segments'/case
    segments=json.loads((directory/'audit.json').read_text())
    keys={f'V07-{i}-{case}' for i in (35,36)}
    assert set(segments)==keys and keys.issubset(rows)
    lang,w=case.split('-')
    size=(int(w),900 if w=='1366' else 844)
    def check(base,name,suffix):
        for side in ['fari','cheapbuddy','diff']:
            with Image.open(base/(name+'-'+side+'.'+suffix)) as image:
                assert image.size==size
                image.verify()
    n=0
    for key in keys:
        row=rows[key]
        assert '对照端' in row['proof']
        assert len(row['checks'])==2
        assert all(c['lang'].split('-')[0]==lang and not c['broken'] and not c['overflow'] for c in row['checks'])
        check(folder,key,'png')
        doc=segments[key]
        assert not doc['target']['clipped'] and not doc['target']['unnamed']
        assert all(p[0]=='sceneCreate' for p in doc['reference']['clipped'])
        for seg in doc['segments']:
            assert not seg.get('detached',False)
            check(directory,seg['file'],'jpg')
            n+=1
        for k,side in enumerate(['reference','target']):
            for i,axis in enumerate(doc[side]['list']):
                steps=[s['panels'][k][1] for s in doc['segments'] if s['panels'][k][0]==i]
                assert steps[0]==0 and steps[-1]==axis['limit']
    count+=n
    log=(base/f'run-dock-{case}.log').read_text()
    assert 'Screen comparison finished 0' in log and 'fail V07' not in log
    assert 'PASS GLB 15020 bytes sha256 '+digest+' no media quote or dispatch' in log
    assert 'check invalid model alert' in log
    assert log.count("'fit': True")==8 and "'fit': False" not in log
    assert 'check GLB project download 200 application/zip' in log
    assert 'check GLB file download 200 model/gltf-binary 15020' in log
    assert 'check guest read 401' in log and 'check guest export 401' in log
    for method in ['quote','start','status','end']:
        assert 'check world owner '+method+' 403' in log and 'check world guest '+method+' 401' in log
    print(case,'2 paired states,',n,'segments, 8 visible dock labels within buttons, GLB + ZIP verified, no media creation')
print('PASS 8 paired views, 24 PNG,',count,'supplementary segments,',count*3,'JPEG. Reference-only sceneCreate decorative floor extends outside its clip.')
