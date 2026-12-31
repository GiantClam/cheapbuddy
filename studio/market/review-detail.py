from pathlib import Path
from PIL import Image, ImageDraw
base=Path(__file__).resolve().parents[2]/'test-results/market/review'
# Keep important regions at their native 1x scale.
rows=[('catalog','V09-08-zh-CN-390',880),('catalog','V09-14-en-390',435),('catalog','V09-16-en-390',30),
      ('screens','V10-01-en-mobile',1380),('screens','V11-13-zh-CN-mobile',0),('screens','V11-15-en-mobile',90),
      ('operations','V12-10-en-390',500),('access','V12-35-zh-CN-390',130),('models','V12-39-en-390',0),
      ('screens','V09-21-zh-CN-mobile',1410),('receipt','V12-34-zh-CN-390',0),('operations','V12-16-zh-CN-390',310)]
for n in range(4):
    sheet=Image.new('RGB',(1192,738),'#193246')
    draw=ImageDraw.Draw(sheet)
    for i,(group,name,offset) in enumerate(rows[3*n:3*n+3]):
        im=Image.open(base/group/(name+'.png')).convert('RGB')
        y=min(offset,max(0,im.height-705))
        sheet.paste(im.crop((0,y,390,y+705)),(3+398*i,3))
        draw.text((12+398*i,715),name+'  /  y '+str(y),fill='white')
    sheet.save(base/'sheets'/f'detail-{n+1}.png')
