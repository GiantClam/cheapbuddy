"""Map every T004 timeline slot to direct clips, secondary dependencies and evidence."""
from pathlib import Path
import runpy,sys,csv
common=runpy.run_path(str(Path(__file__).with_name('originals39-city.py')))
OUT,W,ROOT,DEMO,read,write=[common[k] for k in ('OUT','W','ROOT','DEMO','read','write')]
sys.path.insert(0,str(DEMO/'tools'))
import shots
from timeline import FPS
summary=read(OUT/'summary.json')
passed={n for shot in summary['shots'] for n in range(shot['start'],shot['stop'])}
assert len(passed)==summary['compared']
shotById={r['id']:r for r in shots.SHOTS}
def origin(clip):
    src=shots.CLIPS[clip]['src']
    return {'fw':'fw16'}.get(src,src)
def direct(shot):
    kind=shot['kind']
    if kind=='photo':return shot['names']
    if kind=='clip':return [origin(shot['id'])]
    if kind=='split':return [origin(shot[k]) for k in ('left','right')]
    if kind=='flicker':return [origin(shot[k]) for k in ('a','b')]
    if kind=='page':return ['lg380']
    if kind=='black':return ['script']
    raise KeyError(kind)
order=[]
def append(a,b,label,required):
    assert a<b
    indices=set(range(a,b))
    assert not (indices&passed) or indices<=passed
    order.append(dict(镜头=label,起始帧=a,截止帧不含=b,数量=b-a,输入=' | '.join(dict.fromkeys(required)),
             本目录复跑='已对照' if indices<=passed else '未覆盖',覆盖指定时间点=' | '.join(str(i/30) for i in [312,1014] if i in indices)))
for shot in shots.SHOTS:
    a,b=round(shot['t0']*FPS),round(shot['t1']*FPS)
    if shot['kind']=='grid':
        for i,(sec,cols,rows,items) in enumerate(shots.GRID_STAGES):
            assert len(items)==cols*rows
            end=round(FPS*shots.GRID_STAGES[i+1][0]) if i<len(shots.GRID_STAGES)-1 else b
            append(round(sec*FPS),end,shot['id']+f'-{cols}x{rows}',[origin(c) for c in items])
    elif shot['kind']=='flash':
        for sid,num in zip(shots.FLASH_SRC,shots.FLASH_LEN):
            append(a,a+num,'flash-'+sid,direct(shotById[sid]))
            a+=num
        assert a==b
    else:append(a,b,shot['id'],direct(shot))
assert [i for r in order for i in range(r['起始帧'],r['截止帧不含'])]==list(range(1560))
with (OUT/'timeline.csv').open('w',encoding='utf-8-sig',newline='') as f:
    w=csv.DictWriter(f,fieldnames=order[0]);w.writeheader();w.writerows(order)
print(len(order),'segments',sum(r['数量'] for r in order if r['本目录复跑']=='已对照'),'frames matched')
