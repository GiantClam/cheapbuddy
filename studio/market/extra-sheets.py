"""Build review sheets from paired screenshots and check the local HTML index."""
from visual_audit import root
from PIL import Image,ImageDraw
from playwright.sync_api import sync_playwright
from pathlib import Path
from itertools import groupby
from hashlib import sha256
import json
out=root/'test-results/market/extra'
d=json.loads((out/'report.json').read_text())
rows=d['items']
assert d['core']['expected']==d['core']['checked'] and not d['missing']
for row in rows:
    for key in ['source','before','target','difference','dom','sourceDOM']:
        path=out/row[key]
        assert path.is_file() and path.resolve().is_relative_to(out)
    assert row['targetSha256']==sha256((out/row['target']).read_bytes()).hexdigest()
def sheet(items,cells,path):
    w,h=330,280
    canvas=Image.new('RGB',(w*cells,h*((len(items)+cells-1)//cells)),'#15293e')
    draw=ImageDraw.Draw(canvas)
    for i,(path_,label) in enumerate(items):
        with Image.open(path_) as im:
            # A separate full resolution image always remains available for the long pages.
            preview=im.convert('RGB')
            preview.thumbnail((w-4,h-21))
            x=w*(i%cells);y=h*(i//cells)
            canvas.paste(preview,(x+(w-preview.width)//2,y+18))
            draw.text((x+4,y+2),label,fill='#c3efd6')
    canvas.save(path,quality=92)
paths=[]
for key,group in groupby(rows,key=lambda r:r['group']):
    group=list(group)
    for i in range(0,len(group),16):
        path=out/f'{key}-{1+i//16:02}.jpg'
        sheet([(out/r[k],r['screen']+' '+k) for r in group[i:i+16] for k in ['source','target']],8,path)
        paths.append(path.name)
for name,items in {'forms':[('V09-30',0),('V09-42',-1),('V09-44',0),('V09-45',-1)],'results':[('V10-13',0),('V11-21',0),('V11-22',-1),('V12-53',820)]}.items():
    sheet_png=Image.new('RGB',(4*394,2*612),'#142438')
    draw=ImageDraw.Draw(sheet_png)
    for j,lang in enumerate(['zh-CN','en']):
        for i,(feature,position) in enumerate(items):
            row=next(r for r in rows if r['device']==390 and r['feature']==feature and r['lang']==lang)
            with Image.open(out/row['target']) as im:
                top=max(0,im.height-586) if position<0 else position
                sheet_png.paste(im.crop((0,top,390,top+586)),(i*394,612*j+20))
                draw.text((i*394+2,612*j+2),row['screen']+f' y={top}',fill='#c3efd6')
    sheet_png.save(out/(name+'.png'))
    paths.append(name+'.png')
html=out/'index.html'
text=html.read_text()
text=text.replace('</header>','</header><details><summary>分组总览和高分辨率局部检查</summary>'+'　'.join('<a href="'+path+'">'+path+'</a>' for path in paths)+'</details>')
html.write_text(text)
with sync_playwright() as pw:
    b=pw.chromium.launch(channel='chrome',headless=True,args=['--disable-background-networking'])
    page=b.new_page(viewport={'width':390,'height':844})
    page.goto(html.as_uri())
    assert page.locator('article').count()==len(rows)
    assert page.evaluate('document.documentElement.scrollWidth')==390
    page.locator('input').fill('V11-21')
    assert page.locator('article:visible').count()==4
    print('Chrome',b.version,'pairs',len(rows),'file checks',len(rows)*6,'sheets',len(paths),'filter=V11-21/4','mobile=390')
    b.close()
