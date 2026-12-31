"""Paginate original-frame evidence. Verify every PNG in a browser at both widths."""
import csv,sys,statistics
from pathlib import Path
from PIL import Image,ImageStat,ImageChops
from playwright.sync_api import sync_playwright
from reference_catalog import report,load,save

if not __debug__:raise RuntimeError('Assertions must be enabled')
root=report/'originals39/art/pairs'
codes=['T042','T056','T057']
labels={'T042':'身后','T056':'一块纸','T057':'KOMA ONE'}
head="""<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>原工程与成片逐帧对照</title><style>
*{box-sizing:border-box} body{margin:24px auto;max-width:1400px;padding:0 14px;font:16px/1.6 system-ui,sans-serif;background:#f2f8f6;color:#102f2b}
a{color:#076154;overflow-wrap:anywhere}h1{font-size:24px}h2{font-size:18px}article{background:white;border-radius:16px;padding:16px;margin:18px 0}
section{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}img{display:block;width:100%;height:auto;background:#111}
nav{display:flex;gap:9px;flex-wrap:wrap}nav a{display:block;padding:6px 10px;border-radius:8px;background:#d7eee7;text-decoration:none}
@media(max-width:720px){section{grid-template-columns:1fr}body{font-size:15px}}
</style><h1>原工程与 Fari 成片逐帧对照</h1>"""
foot="""<p>画面取自 <a href="https://github.com/lemomo-ai/lemo-opuscar">Lemo-Opuscar by Lemomo (LemoLab)</a>，
<a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>。按帧截图、缩小、计算差异。未使用音轨。</p></html>"""
def burst(rows):
    """Keep the fixed PTS comparison even if an adjacent frame yields a lower MAE."""
    mean=lambda im:sum(ImageStat.Stat(im).mean)/3
    nlist=range(675,698)
    images={n:Image.open(root/f'T057/{n:04d}-fari.png').convert('RGB') for n in nlist}
    out=[]
    for r in rows:
        n=r['frame']
        if n not in nlist:continue
        local=Image.open(root/r['paths']['source']).convert('RGB').resize((1280,720),Image.Resampling.LANCZOS)
        diffs={k:ImageChops.difference(images[k],local) for k in nlist if abs(n-k)<=2}
        scores={k:round(mean(im),5) for k,im in diffs.items()}
        assert scores[n]==r['mae']
        center=mean(diffs[n].crop((320,240,960,480)))
        outer=(6*scores[n]-center)/5
        out.append(dict(frame=n,center=round(center,5),outer=round(outer,5),scores=scores,nearest=min(scores,key=scores.get)))
    assert len(out)==23
    save(root/'burst.json',out)
    print('Outside > center',sum(r['outer']>r['center'] for r in out),'nearest displacement',
          [(r['frame'],r['nearest']) for r in out if r['frame']!=r['nearest']],flush=True)
def build():
    body=[head,'''<p>355 个不读取缺失图层的主时间轴时点。每组保留成片解码帧、浏览器原工程截图和未经放大的绝对差异图。
    3 个纯色切点单独标记。缺图的 3,695 帧未配图，完整原工程仍缺 29 张原画。</p>
    <p><a href="ledger.csv">逐帧清单</a> · <a href="burst.json">快门段邻帧核查</a> · <a href="README.md">差异说明</a> · <a href="../index.html">原画镜头定位</a></p>''']
    pages=[]
    ledger=[]
    for code in codes:
        meta=load(root/code/'receipt.json')
        rows=load(root/code/'pairs.json')
        assert len(rows)==meta['main']['available']
        if code=='T057':burst(rows)
        peak=max(rows,key=lambda r:r['mae'])
        mean=statistics.mean(r['mae'] for r in rows)
        body.append(f"""<article><h2>{code} · {labels[code]} · {len(rows)} / {meta['main']['frames']} 帧</h2>
        <p>RGB 平均绝对差 {mean:.4f} / 255，峰值 {peak['mae']:.4f} 出现在第 {peak['frame']} 帧。
        <a href="{code}/receipt.json">资源与时段</a> · <a href="{code}/pairs.json">逐图校验值</a></p><nav>""")
        for i in range(0,len(rows),12):
            chunk=rows[i:i+12]
            name=f"{code}-{chunk[0]['frame']:04d}.html"
            body.append(f"""<a href="{name}">第 {i+1}–{i+len(chunk)} 组</a>""")
            pane=[f'<h2>{code} · {labels[code]} · 第 {i+1}–{i+len(chunk)} 组</h2>']
            for r in chunk:
                n=r['frame']
                flat=' · 原工程纯色切点' if r['sourceStd']==0 else ''
                pane.append(f"""<article id="f{n}"><b>第 {n} 帧 · {r['pts']:.4f} 秒{flat}</b>
                 <p>RGB 平均绝对差 {r['mae']:.4f} / 255，缩至 160×90 后为 {r['coarse']:.4f}。</p><section>""")
                for key,label in [('fari','Fari 解码帧'),('source','原工程浏览器截图'),('delta','绝对差异')]:
                    path=r['paths'][key]
                    assert (root/path).is_file()
                    pane.append(f'<a href="{path}"><img width="1280" height="720" alt="{code} 第 {n} 帧 {label}" src="{path}">{label}</a>')
                pane.append('</section></article>')
                ledger.append([code,n,r['pts'],r['mae'],r['coarse'],r['sourceStd']==0,name+'#f'+str(n),*r['paths'].values()])
            pages.append((name,''.join(pane)))
        body.append('</nav></article>')
    assert len(ledger)==355 and sum(r[5] for r in ledger)==3
    with (root/'ledger.csv').open('w',encoding='utf-8-sig',newline='') as f:
        w=csv.writer(f)
        w.writerow(['工程','帧号','秒','RGB 平均绝对差','缩小后平均绝对差','纯色切点','对照页','成片','原工程','差异'])
        w.writerows(ledger)
    for j,(name,pane) in enumerate(pages):
        nav='<nav><a href="index.html">全部对照</a>'
        if j:nav+=f'<a href="{pages[j-1][0]}">上一页</a>'
        if j+1<len(pages):nav+=f'<a href="{pages[j+1][0]}">下一页</a>'
        nav+='</nav>'
        (root/name).write_text(head+nav+pane+nav+foot)
    (root/'index.html').write_text(''.join(body)+foot)
    print('pages',len(pages),'groups',len(ledger),flush=True)

def verify():
    checks=[]
    with sync_playwright() as play:
        b=play.chromium.launch(channel='chrome',headless=True,args=['--mute-audio','--disable-background-networking','--disable-sync'])
        try:
            for w in [1366,390]:
                ctx=b.new_context(offline=True,viewport={'width':w,'height':832},service_workers='block')
                pg=ctx.new_page()
                pg.goto((root/'index.html').as_uri())
                assert pg.evaluate('document.documentElement.scrollWidth')<=w
                links=pg.locator('nav a').evaluate_all('a=>a.map(x=>x.href)')
                assert len(set(links))==len(links)==31
                seen=set()
                for url in links:
                    pg.goto(url)
                    assert pg.evaluate('document.documentElement.scrollWidth')<=w
                    pictures=pg.evaluate('''async()=>{
                       const imgs=[...document.images];await Promise.all(imgs.map(i=>i.decode()));
                       if(imgs.some(i=>!i.complete||i.naturalWidth!==(i.src.endsWith('source.png')?1920:1280)||
                         i.naturalHeight!==(i.src.endsWith('source.png')?1080:720)))throw Error('missing or incorrect size');
                       return imgs.map(x=>x.src)
                    }''')
                    assert not seen.intersection(pictures)
                    seen.update(pictures)
                assert len(seen)==1065
                checks.append(dict(width=w,pages=len(links),groups=len(seen)//3,uniquePNGs=len(seen),overflow=False))
                print(checks[-1],flush=True)
                ctx.close()
        finally:b.close()
    save(root/'browser.json',checks)
if __name__=='__main__':
    build()
    verify()
