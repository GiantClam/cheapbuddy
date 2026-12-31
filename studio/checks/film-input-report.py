"""Audit all local stills, then generate the offline review page. No media downloads."""
from pathlib import Path
from html import escape
from collections import Counter
import hashlib,json
from playwright.sync_api import sync_playwright

root=Path(__file__).resolve().parents[2]
out=root/'test-results/studio/reference/film-inputs'
sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
load=lambda p:json.loads(p.read_text())
data={k:load(out/k/'result.json') for k in ['T001','T004','T005']}
for k,n in zip(data,[8,18,15]):
    x=data[k]
    assert not x['fullOriginal'] and len(x['frames'])==n
    assert not x.get('errors') and not x.get('blocked') and not x.get('missing')
    for q in x['frames']:
        assert sha(out/k/q['filename'])==q['sha256']
        assert abs(q.get('t',q.get('time'))-q['frame']/30)<0.000001
        if k=='T004':
            a,b=q['sourceWindow']
            assert a-1e-6<=q['sourceSeconds']<b
narration=load(out/'narration-files.json')
assert len(narration['files'])==21 and not any(i['name'].endswith('.json') for i in narration['files'])
tree=load(root/'.local/opus-repair/upstream-tree.json')
assert not tree['truncated']
orig=[x['path'] for x in tree['tree'] if x['path'].startswith('styles/visual-investigation/demo/')]
assert not any(x.endswith(('c1.json','c2.json')) for x in orig)
assert 'styles/visual-investigation/demo/tools/wave.py' in orig
(out/'upstream.json').write_text(json.dumps(dict(url=tree['url'],sha=tree['sha'],files=orig),indent=1)+'\n')
wave=data['T005']
assert wave['strictFrames']==1285 and len(wave['excluded'])==wave['supplementalFramesExcludingWave']==515
assert sum(q['diagnostic'] for q in wave['frames'])==11
source={p.stem:load(p) for p in (out/'original-stills').glob('*.json')}
assert len({x['key'] for x in source.values()})==10
assert len({x['sha256'] for x in source.values()})==len(source)==28
for x in source.values():
    assert int(x['requestedTime'])==x['requestedTime']
    assert sha(out/'original-stills'/x['filename'])==x['sha256']
def picture(src,caption):
    return f'<figure><a href="{src}"><img alt="{escape(caption)}" src="{src}"></a><figcaption>{caption}</figcaption></figure>'
def attribution(key):
    x=source[key]
    return f'<a href="{escape(x["source"])}">{escape(x["credit"])}</a> · {escape(x["license"])} · <a href="original-stills/{key}.json">来源记录</a>'
def still(key):
    x=source[key]
    return picture('original-stills/'+x['filename'],f'原片 {x["key"]} · {x["requestedTime"]:g} 秒')+attribution(key)
page=['''<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>原片抽样与合成核对</title><style>
*{box-sizing:border-box}body{margin:24px auto;padding:0 15px;max-width:1190px;background:#f7f9fc;color:#17273a;font:16px/1.65 system-ui,sans-serif}
a{color:#016454;text-underline-offset:3px}article{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,380px),1fr));border:1px solid #dbe4eb;gap:16px;padding:12px;margin:16px auto;background:white;border-radius:12px;overflow-wrap:anywhere}
figure{margin:0}img{display:block;width:100%;aspect-ratio:16/9;object-fit:contain;background:#101624;border-radius:5px}figcaption{font-weight:600;margin-top:6px}
h1{font-size:28px}h2{margin-top:44px}small{color:#845310}nav{display:flex;gap:20px;flex-wrap:wrap}
</style><h1>原片抽样与合成核对</h1><nav><a href="#T001">T001 蜂群</a><a href="#T004">T004 城市</a><a href="#T005">T005 档案</a><a href="README.md">验证记录</a></nav>
<p>原工程来自 Lemo-Opuscar by Lemomo (LemoLab)。图片均可点开放大。原片与本机合成并排，用于复查镜头和构图，不能代替原站与 CheapBuddy 的逐屏双帧。</p>''']
used=set()
for k,d in data.items():
    text={'T001':'以原裁切和锐化参数处理整秒原图，跳过公报预载。','T004':'按原速度曲线定位镜头内的整秒，单图合成未还原运动模糊、混帧及运动补偿。','T005':'缺少两份原始波形。每张标出该帧是否调用波形函数。'}[k]
    page.append(f'<h2 id="{k}"><a href="{k}/result.json">{k}</a> · {len(d["frames"])} 张</h2><p>{text}</p>')
    for q in sorted(d['frames'],key=lambda x:x['frame']):
        f=q['frame']
        chart=picture(k+'/'+q['filename'],f'本机合成 · 第 {f} 帧 · {f/30:.3f} 秒')
        if k=='T005':
            title='缺波形，仅核对其余图层' if q['diagnostic'] else '该帧未读取波形数据'
            note='原声未验证。解说片段取自新闻片，缺失峰值不能用字幕推算。'
            page.append(f'<article>{chart}<div><strong>{title}</strong><p>{note}</p><a href="narration-files.json">档案目录</a> · <a href="upstream.json">上游文件</a></div></article>')
        else:
            if k=='T001':
                [(shot,key)]=[(Path(name).stem,Path(x['sample']).stem) for name,x in d['inputs'].items() if x['filmTime']==q['t']]
            else:
                shot=q['shot'];key=q['sourceFiles'][0]
            used.add(key)
            page.append(f'<article><div>{still(key)}</div><div>{chart}<small>{shot} · 仅供静态核对</small></div></article>')
    if k=='T004':
        page.append('<p>以下两张只核对来源。Oculus 缺少轨迹所需的连续视频，港口画面属于网格片段的取材范围。</p><article><div>'+still('nyim-88')+'</div><div>'+still('fw16-131')+'</div></article>')
assert set(source)-used=={'nyim-88','fw16-131'}
(out/'index.html').write_text('\n'.join(page)+'\n</html>\n')
(out/'README.md').write_text("""# 三个演示工程的补充核对

[查看 41 张合成截图和 28 张源图](index.html) · [上轮浏览器记录](../archive-repair/README.md) · [上轮城市镜头](../extended-repair/README.md)

FariVideo 固定版本 `b6094a6c5fb87e6472a0ae2e2e6e549ed54c2692`，演示工程由 Lemo-Opuscar by Lemomo (LemoLab) 制作。三项都没有完整原件。样本用于检查取材、构图与图层，不能充当相同时间点的原站和本站双帧，未验收原声与整片。

## T001 蜂群

[8 个原片样本与合成帧](T001/result.json)来自 3 部原片。试验副本保留原入口的 0 秒起播，只跳过缺失公报的预载。沿用原脚本的裁切、缩放、锐化参数。整秒抽样没有取代连续轨道，分屏缺少可同时定位的整秒，未列入。上轮 855 帧的完整区间记录保持原样。

美国农业部 2026 年 8 月 3 日发布的 [Honey Bee Colonies](https://esmis.nal.usda.gov/sites/default/release-files/796006/hcny0726.pdf) 在本机取回的是 403 HTML，未作 PDF 使用。Cornell [ESMIS 归档说明](https://hdl.handle.net/1813/128341)明确只收录至 2025 年，不能提供本期。仍需原 PDF 以及 v_rows、v_apiary、v_entrance 的独立画面轨。

## T004 城市

[18 个新增合成帧](T004/result.json)按原剪辑速度曲线选择落在单帧源时间窗的整秒，记录源窗口、原片时点和成片帧号。使用原预处理滤镜与合成脚本，单帧不模拟多帧混合、光轨、插值和二次视频编码。第 845 帧将已恢复的 1899 年左镜头与现代右镜头抽样合成。仍缺 nyim、cav、pcm、mbn、fw16、empty、earth 七份连续画面。原片 20% 和 65% 对应 10.4 和 33.8 秒，来源目标分别约 88.14 和 105.40 秒，均未获得准确原帧。33.667 秒的抽样单独列出。

[原片转码信息](wiki.json)与每张原图旁的授权、作者和请求参数取自 Wikimedia Commons 与演示项目清单。部分带小数的时间返回相同图片。按哈希排重后，全部小数样本均弃用，仅保留 10 个源的 28 张不同整秒 JPEG。其中 26 张用来合成，另外两张仅查来源。缩略图服务的解码和有损压缩不等同原视频精准逐帧解码。未下载混合音轨。

## T005 档案

[上游文件树](upstream.json)与固定 Fari 项目均未收录 `assets/snd/c1.json`、`c2.json`，项目 .gitignore 排除了 assets。原始档案的[公开文件目录](narration-files.json)列出 21 项，无峰值数据。原项目 tools/prep.sh 取解说 78.10–81.56 秒、40.38–44.72 秒。tools/wave.py 将 48 kHz 单声道按每 800 个采样取最大绝对值，按段归一化并保留三位小数，输出 dur 和 pk。字幕不能代替原峰值。

[两轮全帧检查](T005/result.json)均按 30 fps 遍历 1,800 帧。第一轮跳过两份 JSON 预载，原绘制函数可直接完成 1,285 帧，比上轮按整段排除多确认 25 帧。第二轮只提供脚本明示时长，记录波形函数调用并省略绘制波形。两轮定位相同的 515 帧，按零起点含首尾为 727–953、1368–1571、1584–1667。留存 4 张无需波形帧和 11 张仅其余图层的诊断截图。未合成任何峰值，仍需原 JSON 或经授权的独立解说片段。

## 本地复核

复用前两轮工程与本目录的已校验文件。已有 28 张整秒源图时，下列命令只使用本地文件。

```sh
python3 -B studio/checks/film-input-replay.py T001 T005
.local/opus-repair/venv/bin/python -B studio/checks/film-input-city.py
python3 -B studio/checks/film-input-report.py
```

仅需重新查询公开目录和整秒 JPEG 时，按序运行 film-input-metadata.py 与 film-input-samples.py。命中缓存会核对 SHA256，出现限流则停止。
""")
summary=dict(fullOriginal=False,fullPasses=0,originalWebsitePairs=0,sourceFiles=10,distinctIntegerJPEGs=len(source),compositionsWithSource=len(used),shots={k:len(x['frames']) for k,x in data.items()},waveformIndependent=1285,waveformOmitted=515,gallery=[])
with sync_playwright() as pw:
    browser=pw.chromium.launch(channel='chrome',headless=True,args=['--disable-background-networking'])
    for w,h in [(1366,900),(390,844)]:
        pg=browser.new_page(viewport=dict(width=w,height=h))
        pg.route('**/*',lambda r:r.continue_() if r.request.url.startswith('file:') else r.abort())
        pg.goto((out/'index.html').as_uri())
        check=pg.evaluate('''async()=>{await Promise.all([...document.images].map(i=>i.decode()));return {width:innerWidth,images:document.images.length,overflow:document.documentElement.scrollWidth-innerWidth}}''')
        assert check['images']==69 and check['overflow']==0
        summary['gallery'].append(check)
        pg.screenshot(path=out/f'gallery-{w}.png')
        pg.close()
    browser.close()
(out/'summary.json').write_text(json.dumps(summary,indent=1)+'\n')
print(summary)
