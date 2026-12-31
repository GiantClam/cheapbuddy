"""Display and compare only original source frames available at the exact film time."""
import json,io,runpy,subprocess,sys,hashlib
from pathlib import Path
from PIL import Image,ImageStat,ImageChops
from playwright.sync_api import sync_playwright

if not __debug__:raise RuntimeError('Assertions required')
context=runpy.run_path(str(Path(__file__).with_name('originals39-bees.py')))
for k in ['project','home','report','store','save','sha']:globals()[k]=context[k]
def read(p):return json.loads(p.read_bytes())
ref=report.parent.parent
base=project/'.local/site-authors/T001'
samples=home/'samples'
old=read(ref/'archive-repair/T001/result.json')
film=read(ref/'site-tracks/T001.json')
movie=project/film['file']
assert sha(movie.read_bytes())==film['sha256'] and film['audioBytesRequested']==0
for name in ['index.html','main.js']:
    assert sha((base/name).read_bytes())==old['entry']['files'][name]['served']
assert sha((base/'timeline.json').read_bytes())==old['packaged']['timeline.json']
cases=read(report/'v_rows-samples.json')+read(report/'v_entrance-samples.json')
if '--tail' in sys.argv:cases=read(report/'v_rows-split.json')['shots']+cases[1:]
assert [c['filmFrame'] for c in cases]==([*range(696,705),1675] if '--tail' in sys.argv else [696,1675])
for c in cases:assert sha((project/c['file']).read_bytes())==c['sha256']
served={}
bad=[]
checks=[]
prefix='http://127.0.0.1:47198/'
def reply(route):
    if not route.request.url.startswith(prefix):
        bad.append('external resource refused')
        return route.abort()
    rel=route.request.url[len(prefix):]
    assert '..' not in rel and rel and not rel.startswith('/')
    path=samples/rel
    if not path.is_file():path=base/rel
    if not path.is_file() or not any(path.resolve().is_relative_to(x)for x in [base,samples]):
        bad.append(rel)
        return route.abort()
    served[rel]=sha(path.read_bytes())
    return route.fulfill(path=path)

with sync_playwright() as pw:
    browser=pw.chromium.launch(channel='chrome',headless=True)
    p=browser.new_page(viewport=dict(width=1280,height=720),service_workers='block')
    p.on('pageerror',lambda err:bad.append(str(err)[:140]))
    p.route('**/*',reply)
    p.goto(prefix+'index.html')
    p.wait_for_function('window.READY===true')
    p.evaluate("document.querySelector('canvas').style.cssText='width:100vw;height:100vh;object-fit:contain'")
    for case in cases:
        frame=case['filmFrame']
        p.evaluate("""async t=>{await window.render(t/30);await document.fonts.ready;await new Promise(requestAnimationFrame)}""",frame)
        assert served[str((project/case['file']).relative_to(samples))]==case['sha256']
        if frame<705:assert f"assets/fr/sr_{case['sequenceNumber']:03}.jpg" in served
        assert not bad,bad
        rendered=p.screenshot(type='png')
        original=subprocess.check_output([project/'.local/bin/ffmpeg','-nostdin','-v','error','-xerror','-ss',str(frame/30),
            '-i',movie,'-map','0:v:0','-an','-frames:v','1','-c:v','png','-f','image2pipe','pipe:1'])
        a=Image.open(io.BytesIO(original)).convert('RGB')
        b=Image.open(io.BytesIO(rendered)).convert('RGB')
        assert a.size==b.size==(1280,720) and min(ImageStat.Stat(b).stddev)>4
        diff=ImageChops.difference(a,b)
        err=round(sum(ImageStat.Stat(diff).mean)/3,4)
        stream=io.BytesIO()
        diff.save(stream,format='PNG')
        item=dict(frame=frame,seconds=frame/30,sourceFile=case['file'],inputSHA=case['sha256'],rgbMAE=err)
        for which,data in [('original',original),('render',rendered),('diff',stream.getvalue())]:
            path=report/f'{frame:04d}-{which}.png'
            store(path,data)
            item[which]=dict(file=path.name,sha256=sha(data))
        checks.append(item)
        print('compared',frame,'RGB MAE',err,flush=True)
    version=browser.version
    browser.close()
rec=dict(code='T001',browser=version,sourceFilmSHA=film['sha256'],entryPoint='site-authors/T001',cases=checks,served=served,errors=bad)
save(report/('pairs.json' if '--tail' in sys.argv else 'single.json'),rec)

if '--tail' not in sys.argv:sys.exit(0)
html="""<!doctype html><html lang=zh-CN><meta charset=utf-8><meta name=viewport content="width=device-width, initial-scale=1"><title>蜜蜂账本 · 来源复核</title>
<style>*{box-sizing:border-box}body{font:15px/1.65 system-ui;margin:auto;max-width:1520px;padding:24px 4vw 100px;color:#eff7fc;background:#081320}
h1{font-size:clamp(24px,3vw,42px);margin:12px 0}p,figcaption{color:#b6c8d8;max-width:950px}strong,a{color:#69e4be}
section{border-top:1px solid #304559;padding:16px 0 20px}div{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}
figure{margin:0}img{width:100%;border-radius:6px;display:block}figcaption{padding:6px 0}
@media(max-width:720px){div{grid-template-columns:1fr}h2{font-size:16px}p,figcaption{font-size:14px}}</style>
<strong>CheapBuddy　/　T001</strong><h1>蜜蜂账本　两段原片抽验</h1>
<p>蜂箱分屏的左侧取自 Altena TV，右侧取自美国农业部。末尾连续 9 帧覆盖 23.2 秒至 23.5 秒前。另取 Midsummer Bees 原片 421.333 秒的关键帧核对片尾。片尾样本跳过了 40 秒 H.264 中间转码。</p>
<p>三列为同一时间点的 1280 × 720 原站发布画面、本机工程渲染和像素差。数值为三个颜色通道的绝对差均值，范围 0 到 255。点击图片可查看原尺寸。本页只展示取到的画面，未计为整片恢复。</p>
<p><a href="README.md">来源与范围</a>　<a href="pairs.json">抽验记录</a>　<a href="#f696">分屏</a>　<a href="#f1675">片尾</a></p>"""
for case in checks:
    num=case['frame']
    html+=f'<section id="f{num}"><h2>第 {num} 帧　{num/30:.3f} 秒</h2><div>'
    for key,title in [('original','Fari 已发布画面'),('render','本地原工程'),('diff',f"像素差 · {case['rgbMAE']:.4f}")]:
        fname=case[key]['file']
        html+=f'<figure><a href="{fname}"><img src="{fname}" alt="{title}"></a><figcaption>{title}</figcaption></figure>'
    html+='</div></section>'
store(report/'index.html',(html+'</html>\n').encode())
view=[]
with sync_playwright() as pw:
    browser=pw.chromium.launch(channel='chrome',headless=True)
    for w,h in [(1366,850),(390,844)]:
        p=browser.new_page(viewport=dict(width=w,height=h))
        p.goto((report/'index.html').as_uri())
        info=p.evaluate("""async()=>{await Promise.all([...document.images].map(i=>i.decode()));
            return {images:document.images.length,overflow:document.documentElement.scrollWidth>innerWidth,
                valid:[...document.images].every(i=>i.naturalWidth===1280&&i.naturalHeight===720)}}""")
        assert info==dict(images=30,overflow=False,valid=True)
        store(report/f'viewer-{w}.jpg',p.screenshot(type='jpeg',quality=90))
        view.append(dict(width=w,height=h,**info))
        p.close()
    browser.close()
save(report/'viewer.json',view)
