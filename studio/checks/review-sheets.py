"""Contact sheets of the recorded UI pairs, with no changes to the original captures."""
from PIL import Image,ImageDraw,ImageOps
from pathlib import Path
import json
r=Path(__file__).resolve().parents[2]/'test-results/studio'
out=r/'sheets'
out.mkdir(exist_ok=True)
pairs=json.loads((r/'screens/index.json').read_text())['pairs']
for lang in ('zh','en'):
    for width in (390,1366):
        suffix=lang+'-'+str(width)
        subset=sorted(x['id'] for x in pairs if x['id'].endswith(suffix))
        columns=6 if width==390 else 4
        w,h=(100,216) if width==390 else (154,102)
        batch=columns*(5 if width==390 else 8)
        for n in range(0,len(subset),batch):
            group=subset[n:n+batch]
            sheet=Image.new('RGB',(columns*(2*w+4),((len(group)+columns-1)//columns)*(h+18)),'#c3d1df')
            draw=ImageDraw.Draw(sheet)
            for i,key in enumerate(group):
                x,y=(i%columns)*(2*w+4),i//columns*(h+18)
                draw.text((x+2,y+1),key,fill='black')
                for j,side in enumerate(('fari','cheapbuddy')):
                    with Image.open(r/'screens'/(key+'-'+side+'.png')) as pic:
                        sheet.paste(ImageOps.contain(pic,(w,h)),(x+j*w,y+15))
            sheet.save(out/(suffix+'-'+str(n//batch+1)+'.jpg'),quality=85)
print('review',len(pairs),'pairs')
