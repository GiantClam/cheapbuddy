"""Deterministic contact sheets for 268 earlier and 96 later cases, plus denials."""
from PIL import Image,ImageDraw
from pathlib import Path
import json
root=Path(__file__).resolve().parents[2]
base=root/'test-results/market/review'
folder=base/'sheets'
folder.mkdir(exist_ok=True)
rows=[]
for sub in ['screens','catalog','operations','quotes','access','receipt','models','additional']:
 for path in sorted((base/sub).glob('*.png')):
    meta=json.loads(path.with_name(path.stem+'-target.json').read_text())
    label=('B' if sub in ('quotes','access','receipt','models') else 'X' if sub=='additional' else 'A')+'-'+path.stem
    rows.append((label,path,meta))
assert len(rows)==368
for width in (390,1440):
 for locale in ['zh-CN','en']:
    matches=sorted((label,path) for label,path,meta in rows if meta['width']==width and '-'+locale+'-' in label)
    assert len(matches)==92
    for n in range(4):
        page=matches[n*24:(n+1)*24]
        canvas=Image.new('RGB',(1100,1190),'#193246')
        draw=ImageDraw.Draw(canvas)
        for i,(label,path) in enumerate(page):
            with Image.open(path) as frm:
                img=frm.convert('RGB')
            if width==390 and img.height>1000:
                h=img.height
                for j,offset in enumerate([0,(h-850)//2,h-850]):
                    cut=img.crop((0,offset,width,offset+850));cut.thumbnail((86,166))
                    canvas.paste(cut,((i%4)*275+j*88+6,(i//4)*198+2))
            elif width==1440 and img.height>2000:
                for j,offset in enumerate([0,img.height-965]):
                    cut=img.crop((0,offset,width,offset+965));cut.thumbnail((130,166))
                    canvas.paste(cut,((i%4)*275+j*134+4,(i//4)*198+35))
            else:
                img.thumbnail((265,165));canvas.paste(img,((i%4)*275+(274-img.width)//2,(i//4)*198+2))
            draw.text(((i%4)*275+9,(i//4)*198+171),label,fill='white')
        canvas.save(folder/f'{locale}-{width}-{n+1}.jpg',quality=88)
print('16 contact sheets for 368 target captures')
