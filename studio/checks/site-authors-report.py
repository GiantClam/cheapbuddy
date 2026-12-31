"""Build and validate the local, self-contained T001 frame review."""
import json,hashlib
from pathlib import Path
from playwright.sync_api import sync_playwright
if not __debug__:raise RuntimeError('run without -O')
base=Path(__file__).resolve().parents[2]/'test-results/studio/reference/site-authors'
read=lambda p:json.loads((base/p).read_text())
rec=read('T001.json')
orig=read('v_apiary-verified.json')
assert rec['source']==orig['source']=='v_apiary.mp4' and rec['added']==270 and rec['passed']==1125
assert len(rec['frames'])==9 and len(orig['comparisons'])==3
def img(file,caption):
    return f'<figure><a href="{file}"><img src="{file}" alt="{caption}"></a><figcaption>{caption}</figcaption></figure>'
def row(title,left,right,aside=''):
    return f'<article><h3>{title}<small>{aside}</small></h3><div>{left}{right}</div></article>'
out=['''<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>蜜蜂账本 · 新恢复镜头</title>
<style>
*{box-sizing:border-box}body{background:#f6f8fb;color:#172944;margin:0;font:16px/1.65 system-ui,sans-serif}main{max-width:1280px;margin:auto;padding:34px 24px 72px}
p{max-width:80ch;color:#475b75}a{color:#1560b9;text-decoration:none}a:hover{text-decoration:underline}nav{display:flex;gap:18px;flex-wrap:wrap}h1{font-size:clamp(26px,4vw,40px);margin:12px 0}h2{margin:44px 0 12px}h3{margin:0 0 12px;display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:6px}small{font-weight:500;color:#43648c;font-size:14px}
article{border:1px solid #dce4ee;border-radius:16px;padding:18px;background:white;margin-bottom:18px}
div{display:grid;grid-template-columns:1fr 1fr;gap:14px}figure{margin:0;min-width:0}img{width:100%;display:block;aspect-ratio:16/9;object-fit:contain;background:#101b2c;border-radius:8px}figcaption{padding:7px 0 0;color:#425b78;font-size:14px}#split p{color:#804601}
@media(max-width:690px){main{padding:20px 12px}article{padding:12px}div{grid-template-columns:1fr}h3{font-size:16px}nav{font-size:14px;gap:10px}h2{font-size:20px;margin-top:30px}p{font-size:15px}}
</style><main><nav><a href="#film">成片对照</a><a href="#split">分屏缺件</a><a href="#source">素材核对</a><a href="T001.json">逐项记录</a></nav>
<h1>T001 · 蜜蜂账本</h1><p>本次新增 270 个可运行时间点，合计 1,125 / 1,785 帧。视频素材来自 USDAgov 公开的 720p 画面轨。页面沿用跳过公报预载、从 3.55 秒初始化的试验副本。</p>
<section id="film"><h2>原站成片与本地工程 · 9 组</h2><p>按 30 帧每秒，从第 0 帧开始编号。每段对照首、中、末三个画面。RGB 数值为全屏三通道平均绝对差，范围 0 至 255。点图打开 1280 × 720 原图。</p>''']
for r in rec['frames']:
    for field in ('original','file'):
        expected=r['originalSHA256'] if field=='original' else r['sha256']
        assert hashlib.sha256((base/r[field]).read_bytes()).hexdigest()==expected
    label='蜂群降落' if r['frame']<90 else '三栏画面' if r['frame']<825 else '屋顶蜂场'
    out.append(row(f"{label} · 第 {r['frame']} 帧 · {r['t']:.3f} 秒",
        img(r['original'],'Fari 原站详情画面轨'),img(r['file'],'本地工程 · Chrome 渲染'),f"RGB 平均绝对差 {r['rgbMae']:.3f}"))
out.append('''</section><section id="split"><h2>19–23.5 秒 · 右侧素材核对</h2>
<p>原站画面包含左右两侧及字幕。工程还缺左侧的 Altena TV 镜头，以下只展示已恢复的 USDA 右栏原素材，尚未调色和叠字，不计作整帧对照。</p>''')
for frame in (570,637,704):
    out.append(row(f'第 {frame} 帧 · {frame/30:.3f} 秒',img(f'fari-{frame:04}.png','原站双栏画面'),img(f'sr-{frame-569:03}.jpg','本地右栏输入 · 960 × 1080'),'缺左栏'))
out.append('''</section><section id="source"><h2>同一视频的两个公开版本</h2>
<p>核对原片时间轴。Flickr 的 H.264 和 Wikimedia 的 AV1 使用不同编码。三组样本支持来源及时间一致，不能证明两份文件逐像素相同。</p>''')
for r in sorted(orig['comparisons'],key=lambda r:r['time']):
    out.append(row(f"原片第 {r['time']} 秒",img('../film-inputs/original-stills/'+r['reference'],'Wikimedia · 原有整秒样本'),img(r['actual'],'USDAgov · 原作者 Flickr 画面'),f"RGB 平均绝对差 {r['mae']:.3f}"))
out.append('</section><p>署名　USDAgov / Lance Cheung · FariVideo · Lemo-Opuscar by Lemomo (LemoLab)。其余素材按原工程署名。<a href="../../../../studio/fari/services/web/toonflow/deploy/opuscar/library/styles/caption-news/demo/CREDITS">查看完整署名</a></p></main></html>')
(base/'index.html').write_text('\n'.join(out))
checks=[]
with sync_playwright() as pw:
    browser=pw.chromium.launch(channel='chrome',headless=True,args=['--disable-background-networking','--disable-sync'])
    for w,h in [(1366,910),(390,844)]:
        p=browser.new_page(viewport={'width':w,'height':h},service_workers='block',locale='zh-CN')
        p.route('**/*',lambda r:r.continue_() if r.request.url.startswith('file:') else r.abort())
        errors=[]
        p.on('pageerror',lambda e:errors.append(str(e)))
        p.goto((base/'index.html').as_uri())
        stat=p.evaluate('''async()=>{await Promise.all([...document.images].map(i=>i.decode()));await document.fonts.ready;
          return {images:document.images.length,rows:document.querySelectorAll('article').length,width:document.documentElement.scrollWidth,
          count:[...document.images].filter(i=>i.naturalWidth>0&&i.naturalHeight>0&&i.getBoundingClientRect().width>0).length}}''')
        assert not errors and stat['images']==stat['count']==30 and stat['rows']==15 and stat['width']==w
        stat['screenshot']=f'gallery-{w}.jpg'
        p.screenshot(type='jpeg',quality=88,path=base/stat['screenshot'],full_page=True)
        checks.append(stat)
        p.close()
    browser.close()
(base/'gallery-checks.json').write_text(json.dumps(checks,indent=1)+'\n')
print(checks)
