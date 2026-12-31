"""Check two actual presentation timestamps per source on both integrated gallery pages."""
import runpy, io, csv, asyncio, sys, subprocess
from pathlib import Path
from PIL import Image
from reference_catalog import project, report, cache, load, save, sha, version
if not __debug__:raise RuntimeError('Do not disable assertions')
root=report/'originals39'
out=root/'screens'
# Frame numbers are zero based. Origin: T001-audit, tools/shots.py, T042 series,
# comic-history PANELS, manga-panels beats.json and film.js. Never re-use one
# screenshot for two different drawings, even when both belong to the same scene.
cuts={
'T001':[
 ('v_entrance',183,1695,'蜂箱入口与片尾'),('v_rows',31,644,'蜂箱排列与左右分屏'),('doc_nass',432,874,'报告第一页与高亮')],
'T004':[
 ('cav',383,1016,'隧道与黄昏街道'),('earth',1174,1182,'时代广场俯拍'),('empty',194,454,'公园与旗帜'),
 ('fw16',429,433,'港口舰船'),('mbn',409,416,'曼哈顿桥列车'),('nyim',218,974,'车站与夕阳桥梁'),('pcm',278,292,'中央公园西侧人潮')],
'T042':[
 ('boy_eye',206,783,'男生眼部'),('boy_front',321,369,'男生正面'),('boy_phone',553,556,'手机'),
 ('char_lookback',1109,1153,'回头'),('eye',1182,1194,'眼部'),('her_back',110,998,'背影'),
 ('her_front',714,753,'正面'),('her_hand',560,567,'手'),('her_mouth',1206,1216,'嘴部'),
 ('her_umbrella',425,510,'雨伞'),('letter_hands',236,278,'信件')],
'T056':[('sheet-al',318,370,'村庄'),('sheet-fr',104,504,'法国人物'),('sheet-pr',165,558,'普鲁士人物')],
'T057':[
 ('aim_you',1196,1230,'瞄准'),('bg_city',24,197,'城市'),('char_eye',84,441,'眼部'),('char_jump',732,866,'跃起'),
 ('char_shoot',77,424,'拍摄'),('crowd',295,331,'人群'),('feet',63,76,'脚步'),('finger',637,667,'手指'),
 ('key_title',119,156,'标题'),('over',471,515,'越肩'),('pigeons',574,626,'鸽群'),('prod_hero',706,1306,'产品'),
 ('ready',389,427,'准备'),('run',239,258,'奔跑'),('smile',1011,1051,'微笑')]}
cases={}
for i,(code,_,kind,name,parent,_) in enumerate(list(csv.reader((report/'inputs-needed.csv').read_text(encoding='utf-8-sig').splitlines()))[1:],1):
    block=cases.setdefault(code,[])
    key,a,b,label=cuts[code][len(block)]
    assert Path(name).stem.removesuffix('_*')==key and a<b
    block.append(dict(no=i,key=key,name=name,label=label,kind=kind,frames=[a,b]))
assert sum(map(len,cases.values()))==39 and all(len({v for r in group for v in r['frames']})==2*len(group) for group in cases.values())
def sources():
    dest=root/'frames'
    dest.mkdir(parents=True,exist_ok=True)
    for code,group in cases.items():
        meta=load(report/'site-tracks'/(code+'.json'))
        movie=cache/'full'/(code+'.mp4')
        assert sha(movie.read_bytes())==meta['sha256'] and meta['commit']==version
        fps=meta['frames']/meta['duration']
        frames=sorted(f for c in group for f in c['frames'])
        assert max(frames)<meta['frames']
        for n in frames:
            path=dest/f'{code}-{n:04}.png'
            # One silent H.264 stream with constant frame rate, seek to frame boundary.
            data=subprocess.check_output([project/'.local/bin/ffmpeg','-nostdin','-v','error','-xerror','-ss',str(n/fps),'-i',movie,
                '-an','-frames:v','1','-pix_fmt','rgb24','-c:v','png','-f','image2pipe','-'])
            with Image.open(io.BytesIO(data)) as im:
                assert im.size==(1280,720)
                im.verify()
            path.write_bytes(data)
        print(code,'reference frames',len(frames),flush=True)
def initialize():
    assert 'grants' in globals()
    site=runpy.run_path(str(Path(__file__).with_name('site-player.py')),
        init_globals=dict(grants=grants,options=options,requestedCodes=list(cases)))
    for k in ['env','both','start','select','expect_play','catalog','tracks','pin','served','sel','frame','slice_image','delta','async_playwright']:
        globals()[k]=site[k]
    out.mkdir(exist_ok=True,parents=True)
    env['save'].__globals__['out']=out
async def capture(pages,c,layout):
    code=c['code']
    meta=tracks[code]
    lang=layout.split('-')[0]
    labels=await both(lambda i:pages[i].evaluate(select,{**c[lang],'search':c[lang]['name']}))
    assert labels[0]==labels[1]==c[lang]['name'].strip()
    await both(lambda i:pages[i].locator('[data-compare]').click())
    await both(lambda i:expect_play(pages[i],i,meta['duration']))
    await both(lambda i:pages[i].evaluate("""()=>{const d=document.querySelector('dialog[open]');
      for(const a of d.getAnimations())a.finish();d.querySelector('.previewContent').scrollTop=0}"""))
    a,b=await both(lambda i:pages[i].evaluate(env['measure']))
    assert a['title']==b['title']==labels[0] and b['key']==b['local']==meta['id'] and a['originalText']==b['originalText']
    assert b['controls'] and ('silent' in b['media'].lower() if lang=='en' else '无声' in b['media'])
    assert all(not q['broken'] and q['video']==1280 and not q['failed'] and q['reachable'] and q['overflow']<=1 for q in [a,b])
    assert not await pages[1].locator('.cb-watch [role=status]').count()
    data=dict(code=code,title=labels[0],layout=layout,source=meta['sha256'],measure=[a,b],samples=[])
    rate=meta['frames']/meta['duration']
    for case in cases[code]:
        for n in case['frames']:
            key=f"{code}-{layout}-{n:04}"
            point=dict(t=(n+.5)/rate,pts=n/rate,selector=sel)
            state=await both(lambda i:pages[i].evaluate(pin,point))
            for i,item in enumerate(state):
                url=meta['url'] if not i else 'http://127.0.0.1:4782'+served[meta['url']]
                assert item['source']==url and item['size']==[1280,720] and abs(item['pts']-n/rate)<.00011
            rects=await both(lambda i:pages[i].locator(sel).evaluate("""v=>{
               const r=v.getBoundingClientRect()
               if(r.top<0||r.bottom>innerHeight+1||r.left<0||r.right>innerWidth+1)throw Error('clipped video')
               return [r.x,r.y,r.width,r.height]}"""))
            if layout.endswith('390'):
                assert await pages[1].locator('dialog[open] .closePreview').evaluate('e=>e.getBoundingClientRect().bottom')<=rects[1][1]
            imgs=await both(lambda i:frame(pages[i]))
            views=[slice_image(Image.open(io.BytesIO(j)),box) for j,box in zip(imgs,rects)]
            original=root/'frames'/f'{code}-{n:04}.png'
            with Image.open(original) as im:orig=slice_image(im,[0,0,im.width,im.height])
            distances=[delta(v,orig) for v in views]
            pair=delta(*views)
            result=dict(no=case['no'],key=case['key'],n=n,pts=n/rate,measured=state,rects=rects,
                sourceMAE=distances,delta=pair,reference=sha(original.read_bytes()),**env['save'](key,imgs))
            data['samples'].append(result)
            print(key,distances,pair,flush=True)
    await both(lambda i:pages[i].locator('dialog[open] .closePreview').click())
    await both(lambda i:pages[i].wait_for_function("()=>!document.querySelector('dialog.studioTemplatePreview[open]')"))
    return data
async def run(browser,layout):
    lang,width=layout.split('-')
    pages=await both(lambda i:start(browser,lang,int(width),i))
    errors=[]
    for p in pages:
        p.set_default_timeout(16000)
        p.on('pageerror',lambda e:errors.append(str(e)[:90]))
    try:
        for c in catalog:
            if c['code'] not in (options.get('only') or cases):continue
            data=await capture(pages,c,layout)
            data['browser']=browser.version
            assert not errors,errors
            save(out/(c['code']+'-'+layout+'.json'),data)
    finally:
        for p in pages:await p.context.close()
async def main():
    initialize()
    async with async_playwright() as pw:
        browser=await pw.chromium.launch(channel='chrome',headless=True,args=['--disable-background-timer-throttling','--disable-renderer-backgrounding'])
        try:
            for i in range(0,len(options['layouts']),2):
                await asyncio.gather(*(run(browser,l) for l in options['layouts'][i:i+2]))
        finally:await browser.close()
if __name__=='__main__':
    if sys.argv[1:]==['--sources']:sources()
    else:asyncio.run(main())
