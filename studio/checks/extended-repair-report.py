"""Check source references and local evidence, then index the six extended project replays."""
import json, shutil, subprocess
from reference_catalog import project,report,base,load,sha,save,version

out=report/'extended-repair'
work=project/'.local/extended-repair'
fixed=base/'opuscar/library/styles'
codes=['T087','T086','T004','T042','T056','T057']
catalog=load(report/'catalog.json')['rows']
rows={code:load(out/f'{code}.json') for code in codes}
for code,r in rows.items():
    assert r['id']==catalog[code]['id'] and r['passed'] and not r['errors'] and not r['audio'],code
    if code!='T004':assert not r['blocked']
    assert len(r['frames'])>=2 and r['frames'][0]['sha256']!=r['frames'][1]['sha256']
    for frame in r['frames']:
        assert 0<=frame['time']<r['duration'] and frame['sha256']==sha((out/frame['file']).read_bytes())
    slug=r['id'].split('.')[1]
    shutil.copyfile(fixed/slug/'demo/CREDITS',out/(code+'-credits.txt'))

board=rows['T087']
sat=rows['T086']
city=rows['T004']
assert len(board['objects'])==12 and len(board['photographs'])==6 and all(r['metadataMatches'] for r in board['objects'].values())
assert len(sat['measurements'])==11
for code in ['T086','T087']:
    r=rows[code]
    assert r['scope']=='unmodified-project-samples'
    assert all(abs(frame['time']/r['duration']-pct)<.00001 for frame,pct in zip(r['frames'],(.2,.65)))
assert len(city['assets'])==10 and len(city['missing'])==7 and len(city['preparedClips'])==11
sun=load(out/'T004-range-sunfox.json')
assert sun['videoOnly'] and sun['sha256']==city['assets']['sunfox']['sha256'] and len(sun['videoRanges'])==146
source_mp4=work/'T004/raw/sunfox.mp4'
assert sun['sha256']==sha(source_mp4.read_bytes())
packets=json.loads(subprocess.check_output([project/'.local/bin/ffprobe','-v','error','-show_packets','-show_data_hash','sha256',
    '-show_entries','packet=pts_time,size,data_hash','-of','json',str(source_mp4)]))['packets']
assert len(packets)==146 and sorted(round(float(p['pts_time'])*25) for p in packets)==list(range(146))
for packet,part in zip(packets,sun['videoRanges']):
    left,right=map(int,part['bytes'].split('-'))
    assert packet['data_hash']=='SHA256:'+part['sha256'] and int(packet['size'])==right-left+1
wiki=load(out/'T004-range-wiki.json')
assert set(city['missing'])==set(wiki)
assert sorted(row['magic'][:8] for row in wiki.values())==['1a45dfa3']*6+['4f676753']
assert all(row['status']==206 and row['contentRange'].startswith('bytes 0-7/') for row in wiki.values())
assert all(rows[code]['missingArtControl'].startswith('Error: missing illustration ') for code in codes[3:])
for code,n,compared in [('T087',960,10),('T086',907,5)]:
    film=load(out/f'{code}-silent.json')
    assert film['allFramesDecoded'] and int(film['stream']['nb_read_frames'])==n and not film['audio']
    assert film['sha256']==sha((out/film['file']).read_bytes())
    assert len(film['frameComparisons'])==compared and max(f['meanPixelDifference'] for f in film['frameComparisons'])<2
matched=sum(m['sameIDs'] for m in sat['measurements'].values())
scene_count=sum(m['scenes'] for m in sat['measurements'].values())
shots=len({f['shot'] for f in city['frames']})
notes={
'T087':f"6 张原始照片的指纹全部相符。用原工具和 BiRefNet 在本机重建 12 个 PNG，尺寸与锚点等 12 份元数据均与固定工程一致。原入口取 {len(board['frames'])} 帧，9 条字幕通过宽度检查，960 个时间点的最小照片分辨率比例为 {min(board['minimumPixelsPerScreenPixel'].values()):.3f}。原渲染器导出 40 秒无声视频，全片 960 帧可解码。10 个整帧时点与浏览器截图的平均绝对像素差为 0.744–1.343（满值 255）。",
'T086':f"11 组 Landsat 图层已齐备，计 {scene_count} 个景次，{matched} 组的景号及顺序与固定记录相同。原入口直接加载，取 {len(sat['frames'])} 帧。保留原标注与矢量，重算水域面积和覆盖率存在差异。原渲染器导出 37.792 秒无声视频，全片 907 帧可解码。5 个整帧时点与浏览器截图的平均绝对像素差为 1.013–1.380（满值 255）。",
'T004':f"17 份源材料中已核实 9 份原件和 1 份独立视频轨。以原脚本准备 11 个片段，核对 {shots} 个镜头的 {len(city['frames'])} 张原工程静帧。1899 年的左半屏素材仅核对独立解码，未合成分屏。原片 20% 和 65% 对应的两部视频仍缺独立画面来源。",
'T042':f"按原字库配方补齐 3 个字体子集，执行 {len(rows['T042']['sourceFrameRangesEndExclusive'])} 段共 {rows['T042']['renderCalls']} 帧。含章节字卡、储物柜、电话、雨景与窗框隧道。缺 11 张原画。",
'T056':f"保留 8 个字库和原地图构图，执行第四格与第六格的独立画布共 {rows['T056']['renderCalls']} 帧。缺 3 张分件原图和 39 份抠图，无法复现整页合成。",
'T057':f"按原配方补齐 5 个字体子集，核对快门切点连续 {rows['T057']['renderCalls']} 帧。缺 15 张独立原图及其 18 份网点图。"}
lines=['# 六个演示工程的画面复验','','2026-12-31 · [逐帧查看](index.html) · [T087 无声视频](T087-silent.mp4) · [T086 无声视频](T086-silent.mp4) · [上轮 29 项基线](../repair.csv)',
       '',f'固定 FariVideo 提交 `{version}`。来源为 Lemo-Opuscar by Lemomo (LemoLab)。仅复验本地画面，原站短预览、配音、配乐和付费制作均不计入。', '',
       '| 编号 | 画面层级 | 验证与限制 | 来源 |','|---|---|---|---|']
sections=[]
for code,r in rows.items():
    scope={'T087':'原入口及完整无声视频','T086':'原入口及完整无声视频','T004':'部分原料与原摄影脚本','T056':'两个独立画格'}.get(code,'限定镜头')
    lines.append(f"| [{code}]({code}.json) | {scope} | {notes[code]} | [署名]({code}-credits.txt) |")
    images=''.join(f"""<figure><a href="{f['file']}"><img loading="lazy" src="{f['file']}" width="1920" height="1080" alt="{code} · {f['time']:.3f} 秒"></a><figcaption>{f['time']:.3f} 秒</figcaption></figure>""" for f in r['frames'])
    movie=f'<p><a href="{code}-silent.json">全片解码记录</a></p><video controls muted preload="none" poster="{code}-1.jpg" src="{code}-silent.mp4"></video>' if code in ('T087','T086') else ''
    sections.append(f"""<section id="{code}"><h2>{code} · {scope}</h2><p>{notes[code]}</p><p><a href="{code}.json">记录</a> · <a href="{code}-credits.txt">来源与署名</a></p>{movie}<div>{images}</div></section>""")
lines+=['','## T086 重算差异','','面积单位为平方千米。每行依次列出原记录和本机重算值。景次按每组使用的景号计数，不视为互不重复的影像。', '',
        '| 图层 | 景次 | 景号及顺序 | 面积 | 有效覆盖率 |','|---|---:|---|---:|---:|']
for name,item in sat['measurements'].items():
    same='一致' if item['sameIDs'] else '有差异'
    lines.append(f"| [{name}](T086-{name}.json) | {item['scenes']} | {same} | {item['areaKm2'][0]:,.1f} → {item['areaKm2'][1]:,.1f} | {item['coverage'][0]:.4f} → {item['coverage'][1]:.4f} |")
lines+=['','[T086 全片解码记录](T086-silent.json)与原入口抽帧记录分别保存。原脚本包含对细小空隙的填补。北咸海三组逐景有效像素之和除以网格总像素为 0.99174，补洞后约为 0.9972。景号相同也可能有逐景像素分配差异。没有将面积差异全部归因于补洞。','',
        '## 取样限制与复跑','','T004 的 8 份音画混合素材里，依据 Sunfox 原 MP4 的视频轨索引，仅请求文件头、轨道表和 [146 段视频数据](T004-range-sunfox.json)，无损封装后 146 个数据包的大小和指纹逐一相符，按 0.3–1.8、2.5–5.5 秒取片。其余 [6 份 WebM 和 1 份 Ogg](T004-range-wiki.json) 没有同类逐块偏移表。本轮对这 7 条原链接均只读取开头 8 字节确认格式，其中 empty 和 fw16 的本机目标为 MP4，原网址提供的是 WebM。WebM 的关键帧索引无法直接划出所有视频块，逐块读取头部遇到 429 后已停止。Ogg 也需要逐页区分交错的音视频轨。未读取音轨，未使用其他素材补缺。11 个片段单独完整解码计帧。原取静帧脚本在此帧读完后关闭视频管道，子进程可能记录 Broken pipe，已单独核对导出图尺寸、纹理及指纹。','',
        '三部插画的本机适配仅跳过缺画预载，且读取任一缺图即中止。T056 直接调用第四格与第六格的原绘制函数。三项均另触发一次缺图反例，并重画前两张截图核对重复性。脚本调用帧数与落盘截图数分开登记。','',
        'T087 第一轮托管渲染在收尾时超过浏览器关闭时限。改用工程自带标准渲染模式后，通过 [全片解码检查](T087-silent.json)。本机保留处理后的物件和 [模型及物件指纹](T087-model.json)，已回收临时模型文件。','',
        '从独立工作区运行以下命令可在本次已准备好的材料上离线复验。为重新准备材料，卫星和城市脚本的 `--fetch` 会请求原公开来源。独立视频轨的初次准备命令为 `python3 -B studio/checks/extended-repair-range.py sunfox wiki`。网页脚本的 `--setup` 可重建 T087 抠图及三项插画缺少的字体。','',
        '```sh','.local/opus-repair/venv/bin/python -B studio/checks/extended-repair-satellite.py',
        '.local/opus-repair/venv/bin/python -B studio/checks/extended-repair-city.py',
        'python3 -B studio/checks/extended-repair-web.py T042 T056 T057 T086 T087',
        'python3 -B studio/checks/extended-repair-video.py T087 T086',
        'python3 -B studio/checks/extended-repair-report.py','```','']
(out/'README.md').write_text('\n'.join(lines))
(out/'index.html').write_text("""<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>演示工程画面复验</title><style>
body{margin:32px auto;padding:0 4%;max-width:1340px;background:#10161b;color:#e6edf2;font:16px/1.65 system-ui}a{color:#73dfc1}section{border-top:1px solid #35404a;margin:28px 0}p{max-width:66em}div{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(320px,100%),1fr));gap:16px}figure{margin:0}figcaption{font:14px/1.8 monospace;color:#a5bbce}video{width:100%;max-width:860px;margin-bottom:14px}img{max-width:100%;height:auto;border-radius:5px}</style>
<h1>演示工程画面复验</h1><p>2026-12-31 · Lemo-Opuscar by Lemomo (LemoLab) · <a href="README.md">数据差异与验证边界</a></p>
<nav>"""+' · '.join(f'<a href="#{code}">{code}</a>' for code in codes)+'</nav>'+''.join(sections)+'</html>')
save(out/'summary.json',dict(sourceCommit=version,measurements=sat['measurements'],matchedGroups=matched,
     scenes=scene_count,entries={code:dict(note=notes[code],samples=len(rows[code]['frames'])) for code in codes}))
print('Verified',len(rows),'projects,',sum(len(r['frames']) for r in rows.values()),'screenshots,',scene_count,'scene uses')
