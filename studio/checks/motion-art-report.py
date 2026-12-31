"""Verify and index the original Fari observations. No network or image generation."""
import csv
from collections import Counter
from html import escape
from pathlib import Path
from reference_catalog import cache, load, report, sha, version

art = report / 'artwork'
frames = report / 'frames'
labels = {'grid': '视频', 'static': '静态样式', 'drawing': '绘画动图', 'filmstrip': '逐格图集'}


def verify():
    catalog = load(report / 'catalog.json')
    rows = catalog['rows']
    artwork = load(art / 'index.json')
    sources = load(art / 'sources.json')
    assert catalog['version'] == sources['revision'] == version and not sources['errors']
    assert all(catalog['sources'].get(n, h) == h for n, h in sources['manifest'].items())
    assert set(artwork) == {code for code, row in rows.items() if row['kind'] != 'grid'}
    assert Counter(r['kind'] for r in rows.values()) == dict(grid=421, static=26, drawing=4, filmstrip=1)
    assert sum(r['family'] == 'opuscar' for r in rows.values()) == 29
    with (frames/'browser-seek.csv').open() as reader:
        seeks = list(csv.DictReader(reader))
        by_hash = {item['sha256']:item for item in seeks}
    assert len(by_hash) == len(seeks) == 842
    unique = set()
    for code, row in rows.items():
        grid = row['kind'] == 'grid'
        doc = load(frames/(code+'.json')) if grid else artwork[code]
        assert doc['sourceCommit'] == version and doc['code'] == row['code'] == code
        assert doc['id'] == row['id'] and doc['kind'] == row['kind']
        role = {'grid':'g', 'static':'s', 'drawing':'d', 'filmstrip':'f'}[row['kind']]
        name = row['source'][role]
        media = cache / ('grid' if grid else 'artwork') / name
        source_sha = sha(media.read_bytes())
        assert source_sha.startswith(media.stem[-8:])
        pair = doc['frames']
        assert len(pair) == 2 and pair[0]['seconds'] < pair[1]['seconds']
        static = row['kind'] == 'static'
        assert (doc['changedPixels'] == 0) == (pair[0]['sha256'] == pair[1]['sha256']) == static
        if not static:
            assert doc['over32'] > 0
        else:
            assert all(f['observedAfter'] >= f['seconds'] for f in pair)
            assert pair[1]['observedAfter'] > pair[0]['observedAfter']
        for j, f in enumerate(pair):
            where = doc if grid else f
            assert where['sourceSHA256'] == source_sha and where['source'] == row['urls'][role]
            if grid:
                assert f['file'] == code + ('-a.jpg' if not j else '-b.jpg')
                assert f['pts'] < f['seconds'] < f['pts'] + f['duration']
                replay = by_hash.pop(f['sha256'])
                assert replay['code'] == code and replay['sourceSHA256'] == source_sha
                assert replay['timingMatched'] == 'True' and float(replay['seconds']) == f['seconds']
                assert abs(float(replay['chromePTS']) - f['pts']) < .0001
                f['path'] = '../frames/' + f['file']
            else:
                assert f['file'] == 'studio/reference/artwork/' + code + '-' + str(j) + '.png'
                f['path'] = Path(f['file']).name
            assert sha((art/f['path']).read_bytes()) == f['sha256']
            unique.add(f['sha256'])
        yield row, doc, name
    assert not by_hash and len(unique) == 878


def card(row, doc, name):
    kind, code = row['kind'], row['code']
    family = 'opuscar' if row['family'] == 'opuscar' else 'motion'
    group = family if kind == 'grid' else kind
    link = '../frames/' + code + '.json' if kind == 'grid' else 'index.json'
    parts = []
    for f in doc['frames']:
        when = (f"观察于 {f['observedAfter']:.3f} 秒" if kind == 'static' else
                f"{f['seconds']:.3f} 秒 · 帧 {f['index']}")
        parts.append(f"""<a href="{f['path']}" title="{f['sha256']}">
          <img loading="lazy" decoding="async" src="{f['path']}" alt="{code} {when}">{when}</a>""")
    delta = ('两次观察一致，无时间轴' if kind == 'static' else
             f"{doc['over32']:,} 个像素的通道变化超过 32")
    title = escape(row['name'])
    return f"""
      <article id="{code}" data-group="{group}" data-motion="{int(family=='motion')}" data-search="{escape(row['id'])} {code} {title}">
        <h2><a href="#{code}">{code}</a> {title}</h2>
        <p>{escape(row['family'])} · {labels[kind]} · {delta}</p>
        <div class="pair">{''.join(parts)}</div>
        <details><summary>来源与指纹</summary><p>{escape(row['id'])}</p>
          <p>{escape(name)}</p><a href="{link}">查看取帧记录</a></details>
      </article>"""


header = """<!doctype html>
<html lang="zh-CN">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' file:; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>Fari 原版预览核验</title>
<style>
*{box-sizing:border-box}
body{margin:0 auto;padding:24px 18px 60px;max-width:1280px;background:#101319;color:#edeff4;font:15px/1.6 system-ui,sans-serif}
h1{margin:0 0 10px;font-size:clamp(22px,3vw,32px)}
a{color:#8eddd8;text-decoration:none}
a:hover{text-decoration:underline}
p{margin:4px 0;color:#acb5c6}
nav{display:flex;flex-wrap:wrap;gap:10px;align-items:center;background:#101319;padding:15px 0;position:sticky;top:0;z-index:1}
input,select{font:inherit;min-width:0;max-width:100%;padding:8px 12px;color:inherit;background:#1a202a;border:1px solid #465166;border-radius:9px}
input{flex:1 1 200px}
output{min-width:5em;text-align:right}
main,.pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}
article{scroll-margin-top:130px;padding:16px;border:1px solid #303a4b;border-radius:12px;background:#191e27;overflow-wrap:anywhere}
article:target{border-color:#8eddd8}
h2{font-size:17px;margin:0}
.pair{gap:10px;margin:14px 0 10px;text-align:center}
img{display:block;background:#0c1017;width:100%;aspect-ratio:16/10;object-fit:contain;margin-bottom:6px;border-radius:5px}
summary{cursor:pointer;color:#bbc7d9}
details,.pair,article p{font-size:13px}
@media(max-width:840px){main{grid-template-columns:1fr}}
@media(max-width:510px){body{padding:15px 10px 40px}article{padding:12px}input{flex-basis:100%}nav{padding:10px 0}select{flex:1}}
</style>
<header>
  <h1>Fari 原版预览核验</h1>
  <p>452 项原版网页预览共 904 张记录。421 个视频的 842 个时间点已在 Chrome 复核，另有 4 个绘画动图、1 个逐格图集和 26 个静态样式。</p>
  <p>帧号从 0 开始。点击图片查看原尺寸截图。静态样式标注了实际观察时间。这里仅核验网页预览，原工程能否运行需单独判断。</p>
  <p>版本 b6094a6 · <a href="../catalog.json">原版目录</a> · <a href="../frames/browser-seek.csv">播放时间核对</a> · <a href="sources.json">图集来源</a></p>
</header>
<nav>
  <input type="search" id="query" aria-label="搜索" placeholder="搜索编号、标题或模板标识">
  <select id="group" aria-label="类型">
    <option value="">全部 452 项</option><option value="allMotion">Motion 全部 423 项</option>
    <option value="motion">Motion 视频 392 项</option><option value="opuscar">Opuscar 视频 29 项</option>
    <option value="drawing">绘画动图 4 项</option><option value="filmstrip">逐格图集 1 项</option>
    <option value="static">静态样式 26 项</option>
  </select>
  <output aria-live="polite"></output>
</nav>
<main>"""
footer = """
</main>
<script>
const cards=[...document.querySelectorAll("article")]
const search=document.querySelector("#query"), group=document.querySelector("#group")
function show(){
  let count=0
  for(const card of cards){
    const hit=group.value==='allMotion'?card.dataset.motion==='1':!group.value||card.dataset.group===group.value
    card.hidden=!hit||!card.dataset.search.toLowerCase().includes(search.value.toLowerCase().trim())
    if(!card.hidden)count++
  }
  document.querySelector("output").textContent=count+" / "+cards.length
}
for(const input of [search,group])input.addEventListener("input",()=>{show();scrollTo(0,0)})
show()
</script></html>"""


if __name__ == '__main__':
    cards = [card(*item) for item in verify()]
    assert len(cards) == 452
    (art/'index.html').write_text(header+''.join(cards)+footer, encoding='utf-8')
    print('452 templates, 904 observations, 878 distinct frame hashes, 842 matching Chrome PTS')
