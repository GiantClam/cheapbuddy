"""Classify original project runs separately from the shipped Fari preview."""
from pathlib import Path
import csv
import hashlib
from html import escape
import json
from PIL import Image, ImageChops, ImageStat

root=Path(__file__).resolve().parents[2]
fixed=root/'studio/fari/services/web/toonflow/deploy/opuscar/library/styles'
studio=root/'test-results/studio'
out=studio/'reference/opus-repair'
previous=studio/'code-delivery/retest'
def load(file):return json.loads(file.read_text())
def digest(file):return hashlib.sha256(file.read_bytes()).hexdigest()

slugs={r['规格']:r['目录标识'].split('.',1)[1] for r in load(previous/'records.json') if r['复验结果']=='仍有缺口'}
slugs.update(T004='city-symphony',T074='firefly-pointillism',T076='oscilloscope-math')
notes={
'T001':'tools/prep.sh 需要档案影片分帧、文档照片及动画状态数据。',
'T002':'tools/fetch_sources.py 和 tools/timeline.py 需要档案片素材与旁白时长。',
'T003':'tools/grab.py 及 tools/prep.sh 按时间码抽取 NASA 多路发射直播画面，原包未带帧序列。',
'T004':'index.html 仅供读时校验。按 tools/shots.py 选择 1.60 秒与 31.50 秒的两处原摄影镜头，原 tools/render.py --still 渲染。20% 与 65% 对应的影片镜头未取用。',
'T005':'tools/footage.py 依赖档案影像、文档及声音分析产物，原包缺 assets/snd/c1.json。',
'T006':'tools/fetch_sources.sh 与 tools/prep.py 需原始视频、扫描件和 1648 张帧素材。',
'T010':'按 build.sh 运行 paper.py 还原画纸。固定上游的 topojson 与许可文件也已核验。',
'T013':'使用 events.json 中原有 9 个 vo 事件的 d 值重建 out/voice/dur.json，运行 tools/make_font.py，不再以 192 MB 限制浏览器堆。',
'T016':'原 GitLab 字体地址返回 429。取 ofxHersheyFont 发布的同名字库和 OFL，按 Git 对象校验，使用原 build.sh 的 LXGW 1.530 和 tools/subset.py。未认证两份 SVG 与当前 GitLab master 逐字节一致。',
'T035':'SOURCES.jsonl 的四张原图，按 make_fonts.py、src/bake.py 和 src/bake2.py 生成 100 个纸片与字幕部件。',
'T042':'build.sh 需要 gen 下的生成图和角色素材，原包仅有提示词和部分资产。未重新生成角色或推测缺件。',
'T046':'使用原 hdri.tar，按 tools/fetch_cad.sh 固定的 crkbd 63366fb7 左壳 STEP、occt-import-js 0.0.23 和 tools/step2mesh.mjs 生成 case.bin。保留包内 pcb.json。',
'T050':'tools/fetch_dem.py 读取四块 NASADEM。运行 crop_dem.py、route.py、make_plot.py，使用 Relief SingleLine 和包内 Noto 字体。',
'T056':'build.sh 和 DEMO.md 要求 src/sheet-fr.png、sheet-pr.png、sheet-al.png。tools/sheets.json 为生成描述，未提供原图。',
'T057':'build.sh 要求生成器预先产生的 img 目录分镜素材，原包只有提示词等源码，未重新生成。',
'T066':'运行 fetch_assets.py，取得五张 CC0 照片及五幅 PhyloPic 剪影，采用原图像处理流程。',
'T074':'无 HTML 入口。按原版 v1.245.1 LXGW 文楷和 timeline.json，直接调用 film.py still 10.12 32.89。',
'T075':'tools/fetch_data.py、prep_dem.py、prep_inset.py 以 NOAA ETOPO1 生成 chart.json、inset.json。',
'T076':'无 HTML 入口。使用 Manim 0.22.1、make_fonts.py、原片双语 SRT 与 voice/subs.json 逐句核对。仅替换未打包的语音对齐读取器，film.render 与 post.still 分别在目标帧及前 12 帧绘制发光和余辉。',
'T078':'读取 tools/assets.json 规定长度与 SHA-256 的原 hdri.tar，使用 photo_studio_loft_hall_2k.hdr。',
'T079':'使用原 hdri.tar、库内木纹和模型，以及 build.sh 指定的 Poly Haven 1k 闹钟和盆栽 glTF 模型及依赖。',
'T086':'原片依赖 11 期 Landsat 拼图、NASA Blue Marble 及 Natural Earth。选取区域底图均为 2025 年、细节层透明度为零的 1.45 秒与 33.50 秒。32 景 ID 一致，本次合成的覆盖率为 0.997，固定记录为 0.9924。保留原标注，其他年代、局部特写和生长动画未复验。',
'T087':'限定在首张剪影出现前的 1.75 秒、4.75 秒。按原相机和照片元数据，逐个运动模糊子帧校验四张墙面照片及阴影在画外。未下载分割模型，未恢复需剪影的其余镜头。',
'T088':'依次运行 fetch_ept.py、walls.py、trace.py、profile.py、build_data.py 和 fetch_naip.py。对 7,592,333 个公开 USGS 采样点生成的 47,897,974 字节点云单独校验 SHA-256 后供测试读取。',
'T089':'OpenSlide 直连失败后使用 PathAI 发布的 CC0 切片镜像，227,377,284 字节与 build.sh 固定 SHA-256 相同。按 tools/plates.py 和 nucleus.py 生成图层，仍采用包内 plates.json。',
'T090':'按 build.sh 读取美国国会图书馆四份扫描件与 Commons 电报，运行 tools/prep.py，使用片内 SRT，双语逐句与 timeline.js SUBS 一致。',
'T095':'从 3DBAG 和 PDOK BGT 读取原区域数据，跟随永久重定向，运行 tools/prep.py，使用包内 model.json 和 stats.json。',
'T096':'使用原 hdri.tar。双语 SRT 与 timeline.js VO 文本及起点逐句核对，按 tools/srt.mjs 未触发 1.8 秒下限的公式还原 out/cues.json。',
'T098':'tools/fetch.py、fetch_wide.py、fetch_world.py 以 AWS Terrain Tiles 和 EOX Sentinel-2 2016 读取 1690 张瓦片，原 prep.py、prep_wide.py 及 bake.py 生成近景和远景纹理、高程与阴影。未重新查询画面已内嵌的航道矢量。'}
assert set(notes)==set(slugs) and len(slugs)==29
rows=[]
cards=[]
for code,slug in sorted(slugs.items()):
    project=fixed/slug/'demo'
    old=previous/(code+'.json')
    past=load(old) if old.exists() else {}
    entry={'T004':'tools/render.py','T074':'film.py','T076':'film.py'}.get(code,'index.html')
    record=out/(code+'.json')
    current=load(record) if record.exists() else {}
    done=current.get('completed') is True
    row={'code':code,'slug':slug,'entry':entry,'entrySHA256':digest(project/entry),'buildSHA256':digest(project/'build.sh'),
        'priorMissing':len(past.get('missing',[])),'priorExample':past.get('missing',[''])[0] if past.get('missing') else '',
        'projectPair':done,'sample':current.get('category','未完成原工程复验'),'sourceNotes':notes[code],
        'evidence':record.name if record.exists() else str(old.relative_to(studio)),'fontMapCount':len(current.get('fontMap',{}))}
    if done:
        assert current['id']=='opuscar.'+slug and not any(current.get(k) for k in ('blocked','missing','errors','error'))
        staged=root/'.local/opus-repair/library/styles'/slug/'demo'
        tracked=[f for f in project.rglob('*') if f.is_file() and f.suffix in ('.py','.mjs','.css','.js','.html','.json','.sh')]
        if staged.is_dir():
            assert all((staged/f.relative_to(project)).is_file() and digest(f)==digest(staged/f.relative_to(project)) for f in tracked)
        row['sourceFiles']=len(tracked)
        row['scope']=('限定起止帧' if code in ('T004','T086','T087') else '20% 和 65%')
        row['coverage']=('受控加载' if code in ('T086','T087') else '随片字幕时点' if code in ('T076','T090','T096') else '独立发行的同名字体' if code=='T016' else '原视觉入口')
        frame_data=current['frames']
        assert len(frame_data)==2 and current['motion'] and frame_data[1]['time']>frame_data[0]['time']>=0
        thumbs=[]
        for f in frame_data:
            assert digest(out/f['file'])==f['sha256']
            with Image.open(out/f['file']) as im:
                assert im.size==(1920,1080)
                assert max(ImageStat.Stat(im.convert('RGB')).stddev)>1
                thumbs.append(im.convert('RGB').resize((320,180)))
        diff=ImageStat.Stat(ImageChops.difference(*thumbs)).mean
        assert max(diff)>1
        row.update(first=frame_data[0]['file'],second=frame_data[1]['file'],t1=frame_data[0]['time'],t2=frame_data[1]['time'],
                   meanAbsoluteDelta=round(sum(diff)/3,3))
        imgs=''.join(f'<figure><img src="{f["file"]}" alt="{code} {f["time"]}s"><figcaption>{f["time"]:.3f} 秒</figcaption></figure>' for f in frame_data)
        cards.append(f'<section><h2>{code} · {slug} <small>{escape(row["coverage"])} · {escape(row["scope"])}</small></h2><div>{imgs}</div><p>{escape(row["sourceNotes"])}</p></section>')
    rows.append(row)
complete=[r['code'] for r in rows if r['projectPair']]
pending=[r['code'] for r in rows if not r['projectPair']]
summary={'total':len(rows),'projectPairs':len(complete),'customSampleTimes':[r['code'] for r in rows if r['code'] in ('T004','T086','T087') and r['projectPair']],'fontCompatibility':[r['code'] for r in rows if r['projectPair'] and r['fontMapCount']],'completed':complete,'pending':pending,
    'originalMovieExportTested':False,'items':rows}
(out/'summary.json').write_text(json.dumps(summary,ensure_ascii=False,indent=1)+'\n')
with (out/'items.csv').open('w',encoding='utf-8-sig',newline='') as stream:
    writer=csv.DictWriter(stream,fieldnames=list(dict.fromkeys(k for row in rows for k in row)))
    writer.writeheader();writer.writerows(rows)
html='''<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Opuscar 原工程复验</title><style>
*{box-sizing:border-box}body{background:#f4f6fb;color:#182336;font:15px/1.55 system-ui,sans-serif;margin:24px auto;max-width:1440px;padding:0 14px}
main{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(520px,100%),1fr));gap:16px}
section{border:1px solid #d7dfe9;background:white;border-radius:12px;padding:16px}h2{font-size:16px;margin-top:0}
small{font-weight:400;color:#475f80}figure{margin:0;flex:1}img{display:block;width:100%;border-radius:5px}
div{display:flex;gap:8px}figcaption,p{margin-top:6px;color:#465a74;font-size:13px}p{margin-bottom:0}
</style><h1>Opuscar 原工程双帧复验</h1>'''
html+=f'<p>这里记录 {len(complete)} / 29 组。此处仅验证样本镜头能从原工程渲染。每个样本以 1920 × 1080 的原始分辨率复核两帧。音频、整片导出和 Fari 网页预览另计。</p><br><main>'+''.join(cards)+'</main>'
html+='<h2>本目录未计入的工程</h2>'+''.join(f'<p><strong>{r["code"]} · {r["slug"]}</strong>　{escape(r["sourceNotes"])}</p>' for r in rows if not r['projectPair'])
(out/'index.html').write_text(html+'</html>')
print(len(complete),'project pairs, pending',pending)
