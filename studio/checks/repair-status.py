"""Reconcile the original 29 demonstrations without overwriting prior evidence."""
from pathlib import Path
import csv,json

root=Path(__file__).resolve().parents[2]
base=root/'test-results/studio/reference'
sources=root/'studio/fari/services/web/toonflow/deploy/opuscar/library/styles'
read=lambda path:json.loads((base/path).read_text())
with (base/'repair.csv').open(encoding='utf-8-sig') as f:
    header,*rows=csv.reader(f)
assert len(rows)==29 and len({r[0] for r in rows})==29
target={r[0]:r for r in rows if r[4]=='限定镜头'}
archive=read('archive-repair/verification.json')
more=read('extended-repair/summary.json')
assert {r['code'] for r in archive}|set(more['entries'])==set(target) and len(target)==11
notes={
'T001':'原时间轴复跑 855 / 1785 帧，缺 USDA 公报和 3 段原分辨率视频。',
'T002':'复跑 1310 帧。10 句字幕与原始时标一致，未核对原声。',
'T003':'复跑 1785 帧。从指定机位的原始视频取帧，未复刻上游中间转码。',
'T005':'复跑 1260 / 1800 帧。已恢复原影片画面，仍缺两组解说波形数据。',
'T006':'复跑 1440 帧。25 个片段、14 张定格和建筑轮廓数据已核对。'}
missing=[]
def require(code,category,filename):
    missing.append((code,target[code][1],category,filename))
for item in archive:
    code=item['code']
    row=target[code]
    if item['unchangedEntry'] and item['timeline']['fullTimeline']:
        row[4]='全时间轴画面'
    row[5]=notes[code]
    row[6]=f'archive-repair/{code}/result.json'
for code,info in more['entries'].items():
    row=target[code]
    row[5]=info['note']
    row[6]=f'extended-repair/{code}.json'
    detail=read(row[6])
    if code in ['T086','T087']:
        proof=read(f'extended-repair/{code}-silent.json')
        assert proof['allFramesDecoded'] and (base/'extended-repair'/proof['file']).is_file()
        row[4]='原入口及全片画面'
        row[7]='已导出无声片，未验原声'
    for path in detail.get('missingOriginals',[]):require(code,'原画',path)
    for path in detail.get('missingProcessed',[]):require(code,'可用原画预处理的衍生件',path)
for code,ids in [('T001',['doc_nass','v_apiary','v_rows','v_entrance']),('T004',read('extended-repair/T004.json')['missing'])]:
    manifest=(sources/target[code][1].split('.')[-1]/'demo/SOURCES.jsonl').read_text()
    files={row['name']:row['file'] for row in map(json.loads,manifest.splitlines())}
    for key in ids:
        require(code,'原文档' if key=='doc_nass' else '原始视频画面轨',files[key])
for n in [1,2]:require('T005','原始解说波形数据',f'assets/snd/c{n}.json')
assert {row[0] for row in missing}=={r[0] for r in rows if r[4]=='限定镜头'}
film=read('film-inputs/summary.json')
assert not film['fullPasses'] and film['distinctIntegerJPEGs']==28 and film['compositionsWithSource']==26
assert film['waveformIndependent']==1285 and film['waveformOmitted']==515
for code,note in {
    'T001':'上轮 855 / 1785 帧。新增 8 张按原时间窗口抽样的合成截图。仍缺 USDA 公报和 3 段连续视频。',
    'T004':'17 份材料已恢复 10 份。新增 18 张整秒合成诊断，含 1899 年与现代分屏。仍缺 7 段连续轨，未验证原工程的两个指定时点。',
    'T005':'原时间轴 1285 / 1800 帧不需波形。另 515 帧缺两份解说峰值数据。'
}.items():
    target[code][5:7]=[note,'film-inputs/'+code+'/result.json']
for code,count,note in [
    ('T042',315,'包括片尾 1248 帧，含 2 个纯色切点。缺 11 张原画。'),
    ('T056',16,'整页第 936–951 帧。另有 285 个独立画格时点，缺 3 张原始分件图或 39 份衍生图。'),
    ('T057',24,'含 1 个纯色切点，缺 15 张原画或 18 份衍生图。')
]:
    path=f'art-inputs/{code}.json'
    result=read(path)
    main=result['series'][0]
    assert result['verified'] and not result['errors'] and main['available']==count and main['panel']==0
    target[code][5:7]=[f"主时间轴 {count} / {main['frames']} 帧。"+note,path]
for row in target.values():assert (base/row[6]).is_file()
for file,fields,items in [('repair-current.csv',header,rows),('missing-inputs.csv',['编号','工程','种类','工程相对路径或文件名模式'],sorted(missing))]:
    with (base/file).open('w',encoding='utf-8-sig',newline='') as f:
        w=csv.writer(f)
        w.writerow(fields)
        w.writerows(items)
print(len(rows),'projects,',len(target),'updated,',len(set(r[0] for r in missing)),'incomplete,',len(missing),'original and derived inputs')
