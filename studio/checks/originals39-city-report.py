"""Local frame-by-frame viewer and offline responsive checks of the T004 rerun."""
from pathlib import Path
import runpy,base64,json,statistics,csv
from PIL import Image
from playwright.sync_api import sync_playwright

if not __debug__:raise RuntimeError('checks require Python without -O')
cfg=runpy.run_path(str(Path(__file__).with_name('originals39-city.py')))
OUT,W,ROOT,R,read,write,digest=[cfg[k] for k in ('OUT','W','ROOT','R','read','write','digest')]
names=dict(s01_orbit='夜空俯瞰',s02_sky_dawn='清晨天际线',s05_ph_clock='车站时钟',s12_mbridge='曼哈顿桥地铁',
           s17_sky_noon='正午云层',s21_ph_gct='中央车站',s25_sky_dusk='日暮',s26_flicker='昼夜交替',s27_ph_ts='时代广场旧照',
           s28_tsq='第 42 街',s29_tsq2='时代广场阶梯',s30_top='广场俯拍',s32_tsq3='夜间街头',s33_flash='闪回开头',
           s34_black='原脚本黑场',s35_page='书页',s36_dawn='次日清晨')
frames=[];shots=[];done=set()
hasMbn=(OUT/'mbn-frames.json').is_file()
for label in ['existing']+(['mbn'] if hasMbn else []):
    rows=read(OUT/(label+'-frames.json'))
    render=read(OUT/(label+'-rendered.json'))
    assert render['originalFrameNumbers']==[r['frame'] for r in rows]
    for r in rows:
        assert r['frame'] not in done
        done.add(r['frame'])
        for side in ('site','local'):
            p=OUT/r[side]
            assert digest(p.read_bytes())==r[side+'SHA256']
            with Image.open(p) as im:
                assert im.size==(1280,720)
                im.verify()
    frames.extend(rows)
    for s in render['shots']:
        subset=[r for r in rows if r['shot']==s['shot']]
        assert [r['frame'] for r in subset]==list(range(s['first'],s['stop']))
        peak=max(subset,key=lambda r:r['mae'])
        shots.append(dict(id=s['shot'],name=names[s['shot']],start=s['first'],stop=s['stop'],
                          cover=(s['first']+s['stop'])//2,
                          mean=round(statistics.mean(r['mae'] for r in subset),4),peak=peak['mae'],peakFrame=peak['frame']))
shots.sort(key=lambda s:s['start'])
frames.sort(key=lambda s:s['frame'])
data={r['frame']:r for r in frames}
for s in shots:
    s['position']=frames.index(data[s['cover']])
assert 312 not in done and 1014 not in done
assert len(frames)==(845 if hasMbn else 830)
with (OUT/'comparison.csv').open('w',encoding='utf-8-sig',newline='') as f:
    writer=csv.DictWriter(f,fieldnames=frames[0]);writer.writeheader();writer.writerows(frames)
summary=dict(total=1560,compared=len(frames),remaining=1560-len(frames),nativeBlack=9,mbn=hasMbn,shots=shots,
    average=round(statistics.mean(r['mae'] for r in frames),4),peak=max(r['mae'] for r in frames),missingTargets=[312,1014])
write(OUT/'summary.json',summary)
view=[(r['frame'],names[r['shot']],r['site'],r['local'],r['mae']) for r in frames]
selected=next(s['position'] for s in shots if s['id']==('s12_mbridge' if hasMbn else 's01_orbit'))
options=''.join(f'<option value="{s["position"]}">{s["name"]}　{s["start"]}–{s["stop"]-1}</option>' for s in shots)
cards=[]
for s in shots:
    r=data[s['cover']]
    cards.append(f'''<article><h3>{s['name']} <small>第 {s['cover']} 帧</small></h3>
       <div class="images"><img src="{r['site']}" alt="Fari 成片"><img src="{r['local']}" alt="工程复跑"></div>
       <footer>可对照 {s['stop']-s['start']} 帧　平均差 {s['mean']:.2f}
       <button data-i="{s['position']}">打开镜头</button><button data-i="{frames.index(data[s['peakFrame']])}">最大差异</button></footer></article>''')
doc='''<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>纽约的一天 · 逐帧对照</title>
<style>
*{box-sizing:border-box}body{font:16px/1.55 system-ui,sans-serif;margin:0;background:#f4f7fb;color:#14273f}main{max-width:1360px;padding:28px 28px 48px;margin:auto}
small,p,footer{font-size:14px;color:#536986}a{color:#135dbd;text-decoration:none}nav,h1,h2,h3,footer,.controls{display:flex;align-items:center;flex-wrap:wrap;gap:10px}
nav{color:#17755c;font-weight:600}h1{font-size:clamp(24px,4vw,36px);margin:8px 0}h2{margin:22px 0 10px;font-size:20px}h3{font-size:16px;margin:0 0 10px;justify-content:space-between}p{margin:8px 0 16px;max-width:88ch}
section,article{background:#fff;border-radius:16px;border:1px solid #e0e7ef;padding:18px;min-width:0}
button,select{font:inherit;line-height:1.45;padding:8px 12px;border:1px solid #d4dfed;border-radius:9px;background:white;color:#1d559f;max-width:100%;cursor:pointer}
button:hover,button:focus-visible{background:#e5f1ff}button:disabled{opacity:.5;cursor:default}
section button{color:#fff;background:#1e60bb;border-color:#1e60bb}section button:hover,section button:focus-visible{background:#144d96}
input{display:block;width:100%;accent-color:#2569cb;cursor:pointer;margin:18px 0}
#caption{margin:0 0 10px;display:block}.images,.list{display:grid;grid-template-columns:1fr 1fr;gap:14px;min-width:0}
figure{margin:0;min-width:0}figcaption{color:#445b70;font-size:14px;margin:6px 0}
img{width:100%;display:block;aspect-ratio:16/9;border-radius:9px;object-fit:contain;background:#162236}
footer{margin-top:10px;justify-content:space-between}footer button{padding:5px 8px;font-size:13px}
@media(max-width:820px){main{padding:18px 12px}section,article{padding:12px}.list,section .images{grid-template-columns:1fr}
button,select{font-size:14px}select{width:100%}input{margin:12px 0}.images{gap:8px}footer{gap:6px}}
</style><main><nav>原版演示核对　/　T004 <a href="comparison.csv">下载明细</a><a href="summary.json">区段记录</a></nav>
<h1>纽约的一天 <small>__TOTAL__ / 1,560 帧</small></h1>
<p>原站详情画面与固定版工程按原片帧号逐一配对。仅显示可运行时间点，缺件时段自动跳过。包含原剧本的 9 帧黑场。指定的 10.4 秒和 33.8 秒仍缺源镜头，未计入验收。</p>
<section id="panel"><div class="controls"><select id="scene" aria-label="选择镜头">__OPTIONS__</select>
<button id="prev">上一帧</button><button id="next">下一帧</button></div>
<input type="range" min="0" max="__MAX__" id="seek" aria-label="切换可对照的帧">
<strong id="caption"></strong>
<div class="images"><figure><a id="a"><img id="site" alt="Fari 详情画面"></a><figcaption>Fari 详情画面 · 1280 × 720</figcaption></figure>
<figure><a id="b"><img id="local" alt="本地原版工程"></a><figcaption>本地工程 · 1920 × 1080 缩至 1280 × 720</figcaption></figure></div></section>
<h2>__COUNT__ 个区段</h2><p>每项左图为原站，右图为本地。均差为 JPEG 保存前的 RGB 平均绝对差，最高为 255。结果受编码和缩放影响。</p>
<div class="list">__CARDS__</div><p>FariVideo · Lemo-Opuscar by Lemomo (LemoLab) · <a href="../../../../../studio/fari/services/web/toonflow/deploy/opuscar/library/styles/city-symphony/demo/CREDITS">原工程完整署名</a></p></main>
<script>
const frames=__FRAMES__,shots=__SHOTS__,get=id=>document.getElementById(id)
let pos=__START__
function show(i){
  pos=Math.min(frames.length-1,Math.max(0,i))
  const [frame,name,site,local,delta]=frames[pos]
  get('caption').textContent=name+' · 第 '+frame+' 帧 · '+(frame/30).toFixed(3)+' 秒 · 均差 '+delta.toFixed(3)
  get('a').href=get('site').src=site
  get('b').href=get('local').src=local
  get('scene').value=String(shots.find(s=>frame>=s.start && frame<s.stop).position)
  get('seek').value=pos
  get('prev').disabled=pos===0
  get('next').disabled=pos===frames.length-1
}
show(pos)
get('scene').onchange=e=>show(+e.target.value)
get('seek').oninput=e=>show(+e.target.value)
get('prev').onclick=()=>show(pos-1)
get('next').onclick=()=>show(pos+1)
document.querySelectorAll('[data-i]').forEach(el=>el.onclick=()=>{show(+el.dataset.i);get('panel').scrollIntoView()})
</script></html>'''
for k,v in {'TOTAL':len(frames),'OPTIONS':options,'MAX':len(frames)-1,'COUNT':len(shots),'CARDS':''.join(cards),
            'FRAMES':json.dumps(view,ensure_ascii=False),'SHOTS':json.dumps(shots,ensure_ascii=False),'START':selected}.items():
    doc=doc.replace('__'+k+'__',str(v))
(base:=OUT/'index.html').write_text(doc)
checks=[]
with sync_playwright() as play:
    browser=play.chromium.launch(channel='chrome',headless=True,args=['--disable-background-networking','--disable-sync'])
    for width,height in [(1366,915),(390,844)]:
        page=browser.new_page(viewport={'width':width,'height':height},service_workers='block')
        errors=[]
        page.on('pageerror',lambda e:errors.append(str(e)))
        page.route('**/*',lambda r:r.continue_() if r.request.url.startswith('file:') else r.abort())
        page.goto(base.as_uri())
        state=page.evaluate('''async()=>{await Promise.all([...document.images].map(i=>i.decode()));
           return {width:document.documentElement.scrollWidth,images:document.images.length,active:document.querySelector('#caption').textContent}}''')
        assert state['images']==len(shots)*2+2 and not errors and state['width']==width
        path=OUT/f'{width}.jpg'
        page.screenshot(type='jpeg',path=path,quality=86,full_page=True)
        first=page.locator('#caption').inner_text()
        page.locator('#next').click()
        assert page.locator('#caption').inner_text()!=first
        page.locator('#prev').click()
        assert page.locator('#caption').inner_text()==first
        page.locator('#scene').select_option(value=str(shots[-1]['position']))
        assert shots[-1]['name'] in page.locator('#caption').inner_text()
        page.locator('[data-i]').last.click()
        assert str(shots[-1]['peakFrame']) in page.locator('#caption').inner_text()
        assert not errors
        state.update(checks=['load','width','next','prev','scene','peak'],screenshot=path.name)
        checks.append(state)
        page.close()
    preview=browser.new_page(viewport={'width':1040,'height':120})
    preview.set_content('<body style="margin:0;display:flex;align-items:start;gap:8px">'+
      ''.join(f'<img style="width:{w}px" src="data:image/jpeg;base64,'+
      base64.b64encode((OUT/f'{i}.jpg').read_bytes()).decode()+'">' for i,w in [(1366,870),(390,150)])+'</body>')
    preview.screenshot(path=OUT/'overview.jpg',full_page=True,type='jpeg',quality=85)
    browser.close()
write(OUT/'gallery.json',checks)
print(len(frames),len(shots),summary['average'],summary['peak'],checks)
