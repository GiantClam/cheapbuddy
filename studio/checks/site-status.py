"""Merge verified recoveries with the preserved 29-project baseline. No network."""
import csv
from collections import Counter
from reference_catalog import project,report,load,save,sha

if not __debug__:raise RuntimeError('Assertions required')
def csvrows(file):
    with (report/file).open(encoding='utf-8-sig',newline='') as f:return list(csv.reader(f))
def write(file,rows):
    with (report/file).open('w',encoding='utf-8-sig',newline='') as f:csv.writer(f).writerows(rows)
def obj(file):return load(report/file)
out=report/'site-player'
coverage=obj('site-player/summary.json')
assert coverage['cases']==48 and coverage['byKind']==dict(grid=96,detail=96,scroll=32)
assert all(x['decoded']==672 and x['overflow']==0 for x in coverage['browser'])
fallback=obj('site-fallback/pairs.json')
assert fallback['cases']==24 and fallback['comparisons']==72 and fallback['uniqueImages']==dict(fari=48,cheapbuddy=72,diff=72)
fullscreen=obj('site-fullscreen/checks.json')
assert fullscreen['comparisons']==96 and fullscreen['images']==288
assert set(fullscreen['modes'])=={'native','expanded'} and len(fullscreen['records'])==48
for name in fullscreen['records']:
    info=obj('site-fullscreen/'+name)['cheapbuddy']
    for state in ['before','active','after']:
        assert info[state]['sampled'] and info[state]['closeOverlapHeight']==0
for folder in [out/'components',out/'application',report/'site-fallback']:
    checks=list(folder.glob('T*-390.json'))
    assert len(checks)==12
    for record in checks:
        case=load(record)
        for item in case.get('states',{'normal':case}).values():assert item['closeClearance']>=0
tracks={i['code']:i for i in obj('site-tracks/summary.json')['rows']}
access=obj('site-player/access.json')
assert len(access['files'])==12 and access['unknown']==404
assert {(r['code'],r['kind'])for r in access['files']}=={(k,t)for k in tracks for t in ['full','grid']}
for r in access['files']:
    assert r['sha256']==tracks[r['code']]['sha256' if r['kind']=='full' else 'gridSha256']
    assert r['guestGET']==r['guestHEAD']==401 and r['signedInGET']==r['signedInHEAD']==200
    assert Counter(r['ranges'].values())=={206:4,416:3}
    assert sha((project/'.local/runtime/build/cheapbuddy'/r['path'][1:]).read_bytes())==r['sha256']
bee=obj('site-authors/T001.json')
source=obj('site-authors/v_apiary-verified.json')
assert source['full'] and source['verifiedRanges']==source['frames']==4296 and source['audioBytesRequested']==0
assert sha((project/'.local/site-authors/v_apiary.mp4').read_bytes())==source['sha256']
assert bee['passed']==1125 and bee['added']==270 and bee['tested']==1785 and not bee['fullOriginal']
speech=obj('site-speech/aligned/replay.json')
assert speech['fullTimeline'] and speech['totalFrames']==1800 and speech['previouslyBlocked']==515
assert speech['unchanged']==1563 and obj('site-speech/checks.json')['pairs']==27
for name in ['c1','c2']:
    assert sha((report/'site-speech'/(name+'.json')).read_bytes())==speech['files']['assets/snd/'+name+'.json']
projects=csvrows('repair-current.csv')
assert len(projects)==30 and {r[0] for r in projects[1:] if r[4]=='限定镜头'}==set(tracks)
for r in projects[1:]:
    if r[0] in tracks:
        r[3]='卡片与无声正片各两帧已验'
        if r[0]=='T005':
            r[4:7]=['全时间轴画面','原档案两段解说重算波形，原入口 1800 / 1800 帧，含原缺件 515 帧。另核对片头与进场的校时副本。','site-speech/index.html']
        elif r[0]=='T001':
            r[5:7]=['取回原作者蜂场画面轨，855 → 1125 / 1785 帧。仍缺两条视频与 USDA 公报。','site-authors/index.html']
    assert (report/r[6]).is_file(),r[6]
remaining=[r[0]for r in projects if r[4]=='限定镜头']
assert remaining==['T001','T004','T042','T056','T057']
inputs=csvrows('missing-inputs.csv')
evidence={r[0]+'|'+r[3]:r[4]for r in csvrows('site-origins/inputs.csv')[1:]}
pending=[inputs[0]+['原来源或加工关系','核对说明']]
for r in inputs[1:]:
    code,_,kind,path=r
    if code=='T005' or code=='T001' and path=='raw/v_apiary.webm':continue
    state='由原画预处理，可免单独寻找' if kind.startswith('可用') else '缺独立输入'
    pending.append(r+[evidence[code+'|'+path],state])
assert len(pending)==108
raw=[r for r in pending[1:] if r[-1]=='缺独立输入']
assert Counter(r[0]for r in raw)=={'T001':3,'T004':7,'T042':11,'T056':3,'T057':15}
write('projects-latest.csv',projects)
write('outstanding.csv',pending)
write('inputs-needed.csv',[pending[0],*raw])
result=dict(entries=29,standard=24,incomplete=remaining,inputsNeeded=len(raw),derivatives=68,
            siteFrames=sum(r['frames']for r in tracks.values()),seconds=round(sum(r['duration']for r in tracks.values()),2),
            normal=coverage['screens'],faults=fallback['comparisons'],fullscreen=fullscreen['comparisons'],
            comparisons=coverage['screens']+fallback['comparisons']+fullscreen['comparisons'],
            distinctFiles=coverage['images']+sum(fallback['uniqueImages'].values())+fullscreen['images'])
save(out/'status.json',result)
print(result)
