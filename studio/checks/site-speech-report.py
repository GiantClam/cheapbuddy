"""Check archive replay proofs and write the offline side-by-side timeline."""
from reference_catalog import report,project,load,save,sha
from PIL import Image, ImageChops, ImageStat
from playwright.sync_api import sync_playwright
from statistics import mean
if not __debug__:raise RuntimeError('Assertions required')
out=report/'site-speech'
before,after=[load(d/'replay.json') for d in (out,out/'aligned')]
assert before['unchanged']==1260 and after['unchanged']==1563
for r,folder in [(before,'T005'),(after,'aligned')]:
    for key in ['index.html','film.json','assets/snd/c1.json','assets/snd/c2.json']:
        assert r['files'][key]==before['files'][key]
    for name,digest in r['files'].items():
        assert sha((project/'.local/site-speech'/folder/name).read_bytes())==digest
    assert len(r['checks'])==1800 and r['previouslyBlocked']==515 and r['fullTimeline']
    assert r['sourceFlat']==r['flat']==[558,*range(714,721),1668]
    assert not any(r[k] for k in ('errors','blocked','missing','fontMap'))
    assert len(r['screens'])==27
assert sum(1 for x in after['screens'] if x.get('priorMAE',0)>0)==11
for lo,hi in [(72,189),(438,558)]:
    av=lambda r:mean(row[4] for row in r['checks'][lo:hi])
    print('frames',lo,hi-1,round(av(before),4),round(av(after),4))
    assert av(after)<av(before)
html="""<!doctype html><html lang=zh-CN><meta charset=utf-8><meta name=viewport content="width=device-width, initial-scale=1"><title>兴登堡号 · 原工程复核</title>
<style>*{box-sizing:border-box}body{font:15px/1.65 system-ui;color:#eef5f8;background:#081320;margin:auto;max-width:1520px;padding:24px 4vw 100px}
h1{font-size:clamp(24px,3vw,43px);margin:14px 0}p,figcaption{color:#a7bfd1;max-width:920px}strong,a{color:#69e4be}
section{border-top:1px solid #304559;padding:16px 0 20px}div{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}
figure{margin:0}img{width:100%;border-radius:6px;display:block}figcaption{padding:6px 0}summary{cursor:pointer;color:#9cdcff}
@media(max-width:720px){div{grid-template-columns:1fr}h2{font-size:16px}p,figcaption{font-size:14px}}</style>
<strong>CheapBuddy　/　T005</strong><h1>兴登堡号　原工程逐帧复核</h1>
<p>固定版页面运行 1,800 帧，包括上轮因缺少两段解说波形而失败的 515 帧。这里列出 27 个时点，覆盖切镜、波形区间边界、原版 20% 与 65% 时点。点击画面看原尺寸。</p>
<p>中图由原工程从档案材料重新绘制。片头与进场镜头的素材分别提前取 1 帧和 5 帧，保留原页面和时间轴。右图为与原站之间的 RGB 绝对差。数值是按整屏缩放至 960 × 540 后的通道平均误差，满值 255。</p>
<p><a href="README.md">复验说明</a>　<a href="aligned/replay.json">全帧数据</a>　<a href="#f162">片头</a>　<a href="#f552">进场</a>　<a href="#f774">第一段波形</a>　<a href="#f1455">第二段波形</a></p>"""
def thumb(file,title):
    return f'<figure><a href="{file}"><img src="{file}" alt="{title}"></a><figcaption>{title}</figcaption></figure>'
for a,b in zip(before['screens'],after['screens']):
    n=b['frame']
    assert n==a['frame'] and a['sourceSHA']==b['sourceSHA']
    if 'diagnostic' in b:assert (out/'aligned'/b['diagnostic']).samefile(out/a['diagnostic'])
    for d,t in [(out,a),(out/'aligned',b)]:
        for k in ('source','render'):assert sha((d/t[k]).read_bytes())==t[k+'SHA']
        left=Image.open(d/t['source']).convert('RGB').resize((960,540))
        right=Image.open(d/t['render']).convert('RGB')
        diff=ImageChops.difference(left,right)
        assert ImageChops.difference(diff,Image.open(d/t['difference'])).getbbox() is None
        assert round(sum(ImageStat.Stat(diff).mean)/3,4)==t['mae']
    if n in [162,550,552]:assert b['mae']<a['mae']
    assert b['mae']<3
    note='原缺件时段' if b['previouslyBlocked'] else ('原片双帧' if n in [360,1170] else '对照')
    html+=f'<section id="f{n}"><h2>第 {n} 帧 · {n/30:.3f} 秒　<strong>{note}</strong></h2><div>'
    html+=thumb(a['source'],'Fari 已发布画面')+thumb('aligned/'+b['render'],'本机原工程')+thumb('aligned/'+b['difference'],f"差异 · {b['mae']:.4f}")+'</div>'
    if n in [162,550,552] or 'diagnostic' in b:
        html+='<details><summary>查看修复前画面</summary><div>'
        if n in [162,550,552]:html+=thumb(a['render'],f"校时前 · 误差 {a['mae']:.4f}")+thumb(a['difference'],'校时前差异')
        if 'diagnostic' in b:html+=thumb(a['diagnostic'],'上轮诊断画面 · 省略缺失的波形' if b['previouslyBlocked'] else '上轮无波形调用的对照画面')
        html+='</div></details>'
    html+='</section>'
(out/'index.html').write_text(html+'</html>')
results=[]
with sync_playwright() as pw:
    browser=pw.chromium.launch(channel='chrome',headless=True)
    for w,h in [(1366,900),(390,844)]:
        p=browser.new_page(viewport=dict(width=w,height=h))
        p.goto((out/'index.html').as_uri())
        total=p.evaluate("""async()=>{await Promise.all(Array.from(document.images,e=>e.decode()));
            for(let el of document.querySelectorAll('details'))el.open=true;
            if(document.documentElement.scrollWidth>innerWidth+1)throw Error('width');return document.images.length}""")
        assert total==102 and p.locator('section').count()==27
        p.screenshot(path=out/f'viewer-{w}.jpg',quality=88)
        results.append(dict(width=w,images=total,overflow=False))
        p.close()
    browser.close()
save(out/'checks.json',dict(viewer=results,frames=1800,restored=515,pairs=27,maxError=max(x['mae']for x in after['screens'])))
print('PASS',results)
