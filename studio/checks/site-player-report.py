"""Recompute all six demo comparisons offline from persisted browser records and files."""
from pathlib import Path
import argparse,csv,hashlib,io,json,math
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from PIL import Image,ImageStat,ImageChops
from playwright.sync_api import sync_playwright
if not __debug__:raise RuntimeError("Run without -O")
ROOT=Path(__file__).resolve().parents[2]
REF=ROOT/'test-results/studio/reference'
OUT=REF/'site-player'
CODES=['T001','T004','T005','T042','T056','T057']
LAYOUTS=['zh-1366','zh-390','en-1366','en-390']
SCOPE={'components':'独立组件','application':'登录后工作台'}
STAGE={'grid':'网格预览','detail':'详情播放','scroll':'详情滚动'}
CHECKS=set('card title dialog autoplay pause seek-end seek-home play source dimensions duration timestamps movement scroll close'.split())
def read(file):return json.loads(file.read_bytes())
def sha(b):return hashlib.sha256(b).hexdigest()
def load_sources():
    sources={}
    summary=read(REF/'site-tracks/summary.json')
    for code in CODES:
        meta=read(REF/'site-tracks'/(code+'.json'))
        full=next(r for r in summary['rows'] if r['code']==code)
        assert all(full[k]==meta[k] for k in ['id','duration','frames','url','sha256','code'])
        assert full['frames']==full['duration']*full['fps'] and full['width']==1280 and full['height']==720
        assert full['streams']==1 and full['packetVerification'] and full['decode'] and not full['audioBytesRequested']
        assert sha((ROOT/'.local/fari-reference/full'/(code+'.mp4')).read_bytes())==full['sha256']
        for shot in full['shots']:
            assert sha((REF/'site-tracks'/shot['file']).read_bytes())==shot['sha256']
        grid=read(REF/'frames'/(code+'.json'))
        assert grid['source']==full['gridURL'] and grid['sourceSHA256']==full['gridSha256']
        assert grid['duration']==5 and grid['frameCount']==100
        sources[code]=(full,grid)
    return sources

def mae(a,b):
    return round(sum(ImageStat.Stat(ImageChops.difference(a,b)).mean)/3,6)

def sample(img,rect):
    x,y,w,h=rect
    cw=min(w,h*16/9);ch=cw*9/16
    left,top,right,bottom=(round(x+w/2-cw*.39),round(y+h/2-ch*.27),round(x+w/2+cw*.39),round(y+h/2+ch*.27))
    assert 0<=left<right<=img.width and 0<=top<bottom<=img.height
    return img.crop((left,top,right,bottom)).convert('RGB').resize((144,56))

def audit(pair):
    stage,file=pair
    record=read(file)
    code,layout=file.stem.split('-',1)
    lang,width=layout.split('-')
    dims=(1366,900) if width=='1366' else (390,844)
    full,grid=SOURCES[code]
    assert record['code']==code and record['id']==full['id'] and record['layout']==layout
    assert record['videoSHA256']==full['sha256'] and record['source']==full['url']
    assert record['duration']==full['duration'] and record['frames']==full['frames']
    assert CHECKS<=set(record['checks'])
    if width=='390':assert record['closeClearance']>=0
    assert len(record['grid'])==len(record['detail'])==2
    a,b=record['measurements']
    assert a['title']==b['title']==record['title'] and a['originalText']==b['originalText']
    assert b['key']==b['local']==full['id'] and b['controls']
    assert ('无声' if lang=='zh' else 'silent') in b['media'].lower()
    for m in (a,b):
        assert not m['broken'] and not m['failed'] and m['reachable'] and m['video']==1280 and m['overflow']<=1
    assert len(record['scroll'])==max(math.ceil(r['max']/max(60,r['panel'][3]*.86)) for r in (a,b))
    samples=[]
    results=[]
    for kind in STAGE:
        for j,entry in enumerate(record[kind]):
            mark=entry.get('percent',j+1)
            suffix={'grid':'card-'+str(j+1),'detail':'film-'+str(mark),'scroll':'scroll-'+str(mark)}[kind]
            files=[file.with_name(file.stem+'-'+suffix+'-'+tag+'.jpg')for tag in ('fari','cheapbuddy','diff')]
            assert entry['images']==[str(f.relative_to(ROOT/'test-results'))for f in files]
            raw=[f.read_bytes()for f in files]
            images=[Image.open(io.BytesIO(v))for v in raw]
            for im in images:
                im.load()
                assert im.format=='JPEG' and im.size==dims
            a,b=[im.convert('RGB') for im in images[:2]]
            assert all(max(ImageStat.Stat(im.resize((64,64))).stddev)>2 for im in (a,b))
            r,g,bl=ImageChops.difference(a,b).split()
            diff=ImageChops.lighter(ImageChops.lighter(r,g),bl)
            expected=io.BytesIO()
            diff.save(expected,format='JPEG',quality=84)
            assert expected.getvalue()==raw[2],('difference',file,suffix)
            over=sum(diff.histogram()[33:])/(dims[0]*dims[1])
            assert abs(entry['over32']-over)<1e-12
            row=dict(scope=stage,code=code,title=record['title'],layout=layout,kind=kind,mark=mark,
                     duration=None,index=None,pts=None,fariPTS=None,cbPTS=None,positionError=None,sourceFari=None,sourceCB=None,
                     cropError=None,over32=round(over,8),pageMAE=mae(a,b),case=str(file.relative_to(OUT)),
                     fari=str(files[0].relative_to(OUT)),cheapbuddy=str(files[1].relative_to(OUT)),diff=str(files[2].relative_to(OUT)),
                     fariSHA=sha(raw[0]),cbSHA=sha(raw[1]),diffSHA=sha(raw[2]))
            if kind!='scroll':
                assert mark==(20,65)[j]
                if kind=='grid':
                    snap=grid['frames'][j]
                    target,pts,idx=snap['seconds'],snap['pts'],snap['index']
                    source,checksum=full['gridURL'],full['gridSha256']
                    size=[640,360]
                    duration=grid['duration']
                    views=[]
                    for im,box in zip([a,b],entry['boxes']):
                        assert len(box)==4 and 0<=box[0]<box[2]<=im.width and 0<=box[1]<box[3]<=im.height
                        assert box[3]-box[1]==math.floor((box[2]-box[0])*9/16+.5)
                        views.append(im.crop(box).resize((160,90)))
                    assert len(views)==2 and mae(*views)==entry['delta']<=6
                else:
                    idx=full['frames']*mark//100
                    duration=full['duration']
                    pts=idx/full['fps'];target=(idx+.5)/full['fps']
                    source,checksum=full['url'],full['sha256']
                    size=[1280,720]
                    assert entry['index']==idx and abs(entry['seconds']-pts)<1e-7 and idx==full['shots'][j]['index']
                    with Image.open(REF/'site-tracks'/full['shots'][j]['file'])as im:
                        actual=sample(im,[0,0,*im.size])
                    views=[sample(im,box) for im,box in zip([a,b],entry['rects'])]
                    errs=[mae(im,actual)for im in views]
                    assert errs==entry['sourceMAE'] and max(errs)<18
                    assert mae(*views)==entry['delta']<18
                    samples.append(views)
                    row.update(sourceFari=errs[0],sourceCB=errs[1])
                port=4782 if stage=='application' else 4866
                cb=f'http://127.0.0.1:{port}/assets/cb-ref-{checksum[:32]}.mp4'
                left,right=entry['actual']
                for state,url in [(left,source),(right,cb)]:
                    assert state['source']==url and state['size']==size
                    assert abs(state['seconds']-target)<=.001 and abs(state['pts']-pts)<=.00011
                    assert 0<=state['seconds']<=duration
                row.update(index=idx,duration=duration,pts=round(pts,6),fariPTS=left['pts'],cbPTS=right['pts'],
                           positionError=round(max(abs(x['seconds']-target) for x in (left,right)),8),cropError=entry['delta'])
            results.append(row)
    motion=[mae(samples[0][i],samples[1][i]) for i in (0,1)]
    assert motion==record['motion'] and min(motion)>1
    return results

HTML="""<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>六个演示 · 逐屏核验 | CheapBuddy</title>
<style>
:root{color-scheme:dark;--mint:#71efbb;--rule:#273d4d;--muted:#a8bfd0;--paper:#102333}
*{box-sizing:border-box}body{background:#07111f;color:#f0f9f9;font:15px/1.62 system-ui,-apple-system,sans-serif;margin:auto;max-width:1700px;padding:clamp(14px,3vw,46px);font-variant-numeric:tabular-nums}
header,nav,section,.bar,aside{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:12px}header{padding-bottom:20px;border-bottom:1px solid var(--rule)}
b,a{color:var(--mint)}a{text-decoration:none}a:hover{text-decoration:underline}strong{font-size:16px}nav{gap:18px}
h1{font-size:clamp(24px,3vw,36px);letter-spacing:-.03em;margin:22px 0 2px}
p{color:var(--muted);margin:5px 0 18px}label{color:var(--muted);font-size:13px;display:grid;gap:6px}
form{display:grid;grid-template-columns:repeat(4,minmax(0,1fr)) auto;gap:12px;align-items:end}
select,button{color:inherit;cursor:pointer;max-width:100%;min-width:0;border:1px solid #375367;border-radius:11px;background:var(--paper);font:inherit;font-weight:550;font-size:14px;padding:10px 12px;min-height:42px}
select:hover,button:hover{border-color:var(--mint)}button:focus-visible,a:focus-visible,select:focus-visible{outline:3px solid var(--mint);outline-offset:3px}
#next{background:var(--mint);color:#0b2822;border-color:transparent}button:disabled{opacity:.5;cursor:default}
#pick{width:100%;margin-top:13px}.bar{margin:17px 0 14px}h2{font-size:19px;margin:0;overflow-wrap:anywhere}
main{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px}
figure{margin:0;background:#0f2130;border-radius:14px;border:1px solid var(--rule);overflow:hidden}figcaption{padding:10px 14px;color:#eef6ff;font-weight:600}
figure button{width:100%;display:flex;padding:0;border:none;border-radius:0;cursor:zoom-in;justify-content:center;background:#06101b}
figure img{display:block;max-height:56vh;max-width:100%;object-fit:contain}
aside{padding:14px;background:var(--paper);border:1px solid var(--rule);border-radius:14px;margin-top:14px;color:#c3d9e7}
footer{padding-top:18px;color:var(--muted);font-size:14px}footer nav{justify-content:start;margin:12px 0}
dialog{background:#081723;margin:auto;max-height:94vh;max-width:96vw;overflow:auto;border:1px solid #52718a;border-radius:12px;padding:0}
dialog img{display:block;cursor:zoom-out}dialog button{position:fixed;top:4vh;right:4vw;box-shadow:0 2px 12px #06151c}
dialog::backdrop{background:#01060cdf}
@media(max-width:770px){form{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}#reset{grid-column:span 2}body{font-size:14px}h2{font-size:17px}.bar nav{width:100%;justify-content:space-between}main{gap:5px}figcaption{font-size:11px;padding:7px 4px}figure{border-radius:7px}aside{display:grid;gap:6px}nav{gap:12px}#pick,select{font-size:13px;padding:8px}}
</style></head><body>
<header><strong><b>CheapBuddy</b>　/　Studio</strong><nav><a href="ledger.csv" download>逐屏明细</a><a href="summary.json">校验记录</a></nav></header>
<h1>六个演示 · 逐屏核验</h1>
<p id="summary"></p><p><a href="../site-fullscreen/index.html">全屏与退出</a>　<a href="../site-fallback/pairs.html">故障与恢复</a>　<a href="../site-speech/index.html">兴登堡号</a>　<a href="../site-authors/index.html">蜜蜂账本</a>　<a href="../projects-latest.csv">原工程进度</a></p>
<form onsubmit="return false">
<label>运行环境<select id="scope"></select></label><label>模板<select id="code"></select></label>
<label>界面<select id="layout"></select></label><label>状态<select id="kind"></select></label>
<button type="button" id="reset">重置</button></form>
<select id="pick" aria-label="选择画面"></select>
<div class="bar"><h2 id="heading"></h2><nav><button id="prev">← 上一张</button><b id="pos" aria-live="polite"></b><button id="next">下一张 →</button></nav></div>
<div id="show"><main>
<figure><figcaption>Fari · 原组件</figcaption><button><img alt="Fari 参照"></button></figure>
<figure><figcaption><b>CheapBuddy</b></figcaption><button><img alt="本站画面"></button></figure>
<figure><figcaption>像素差异</figcaption><button><img alt="两侧差异"></button></figure>
</main>
<aside><span id="where"></span><span id="mae"></span><a id="raw">采样记录 ↗</a></aside></div>
<footer>点击画面查看原尺寸。使用左右方向键翻页。左侧为本地加载的固定版 Fari 组件，右侧使用相同的原站无声画面。差异图越亮，三个颜色通道中的最大差异越大。主题、控件与排版也会影响全屏差异。详情的原帧误差按画面中央与同一时点的源帧比较，数值范围 0–255。
<nav><a href="../site-fallback/pairs.html">失败与恢复</a><a href="../site-tracks/index.html">六条来源画面</a><a href="../site-speech/index.html">兴登堡号</a><a href="../site-authors/index.html">蜜蜂账本</a><a href="../inputs-needed.csv">仍缺的原件</a></nav>
样片与原工程独立验收。原片可播放不代表可编辑的原始图层已补齐。</footer>
<dialog id="zoom"><button>关闭 ×</button><img alt="原尺寸截图"></dialog>
<script>
const data=__DATA__, all=data.rows, scopes=data.scopes, kinds=data.kinds;
const el=k=>document.getElementById(k), imgs=Array.from(document.querySelectorAll('figure img'));
let list=[], current=0;
el('summary').textContent=data.cases+' / 48 组 · '+all.length+' 个画面 · '+all.length*3+' 张截图与差异图'+(data.cases===48?'':' · 暂缺 '+data.missing.length+' 组');
const lang=s=>(s.startsWith('zh')?'中文':'英文')+(s.endsWith('390')?'手机 390':'桌面 1366');
const mark=r=>kinds[r.kind]+(r.kind==='scroll'?' · 第 '+r.mark+' 段':' · '+r.mark+'%');
const fields=['scope','code','layout','kind'];
for(const k of fields){
 const box=el(k);box.add(new Option('全部',''));
 for(const v of new Set(all.map(r=>r[k]))){
  const label=k==='scope'?scopes[v]:k==='kind'?kinds[v]:k==='layout'?lang(v):v+' · '+data.names[v];
  box.add(new Option(label,v))
 }
 box.onchange=filter
}
function filter(){
 list=all.filter(r=>fields.every(k=>!el(k).value||el(k).value===r[k]));
 el('pick').replaceChildren(...list.map((r,i)=>new Option([r.code,mark(r),lang(r.layout).split(' ')[0],scopes[r.scope]].join('  ·  '),i)));
 render(0)
}
function render(i){
 current=i;
 const r=list[i];
 el('show').hidden=!r;
 el('prev').disabled=!r||!i;
 el('next').disabled=!r||i+1===list.length;
 el('pos').textContent=(r?i+1:0)+' / '+list.length;
 el('pick').selectedIndex=i;
 el('heading').textContent=r?r.code+'　'+r.title+' · '+mark(r):'此筛选暂无记录';
 if(!r)return;
 [r.fari,r.cheapbuddy,r.diff].forEach((v,n)=>imgs[n].src=v);
 el('where').textContent=r.index===null?'滚动区域 · '+lang(r.layout):r.pts+' / '+r.duration+' 秒 · 帧号 '+r.index;
 el('mae').textContent=r.kind==='detail'?'原帧误差　Fari '+r.sourceFari.toFixed(2)+'　本站 '+r.sourceCB.toFixed(2)
   :r.kind==='grid'?'卡片画面平均误差 '+r.cropError.toFixed(2):'全屏平均差异 '+r.pageMAE.toFixed(2);
 el('raw').href=r.case
}
el('prev').onclick=()=>render(current-1);
el('next').onclick=()=>render(current+1);
el('pick').onchange=()=>render(el('pick').selectedIndex);
el('reset').onclick=()=>{fields.forEach(k=>el(k).value='');filter()};
const zoom=el('zoom');
imgs.forEach(img=>img.parentNode.onclick=()=>{
 zoom.querySelector('img').src=img.src;
 zoom.showModal();zoom.scrollTo(0,0)
});
zoom.onclick=()=>zoom.close();
document.onkeydown=e=>{
 if(zoom.open||e.target.tagName==='SELECT')return;
 if(e.key==='ArrowRight')el('next').click();
 if(e.key==='ArrowLeft')el('prev').click()
};
filter()
</script></body></html>"""

def browse(rows):
    results=[]
    with sync_playwright() as p:
        browser=p.chromium.launch(channel='chrome',headless=True)
        try:
            for width,height in [(1366,900),(390,844)]:
                page=browser.new_page(viewport=dict(width=width,height=height))
                errors=[]
                page.on('pageerror',lambda e:errors.append(str(e)))
                page.set_default_timeout(7000)
                page.goto((OUT/'index.html').as_uri(),wait_until='networkidle')
                assert page.locator('#pick option').count()==len(rows)
                page.locator('#next').click()
                assert page.locator('#pos').inner_text().startswith('2 / ')
                page.locator('#prev').click()
                page.select_option('#kind','detail')
                assert page.locator('#pick option').count()==sum(r['kind']=='detail' for r in rows)
                page.locator('figure button').nth(1).click()
                page.wait_for_selector('dialog[open]')
                page.keyboard.press('Escape')
                page.locator('#reset').click()
                failures=page.evaluate("""async()=>{
                    const failed=[];
                    for(let i=0;i<list.length;i++){
                        render(i);
                        try{
                            await Promise.all(imgs.map(im=>im.decode()));
                            if(document.documentElement.scrollWidth>innerWidth ||
                               imgs.some(im=>im.getBoundingClientRect().right>innerWidth+1||!im.clientWidth))failed.push(i);
                        }catch{failed.push(i)}
                    }
                    return failed;
                }""")
                assert not failures and not errors,(width,failures,errors)
                page.select_option('#kind','detail')
                page.locator('#pick').select_option(index=0)
                page.evaluate("Promise.all(imgs.map(im=>im.decode()))")
                page.screenshot(path=str(OUT/f'viewer-{width}.jpg'),quality=88,full_page=True)
                results.append(dict(width=width,height=height,screens=len(rows),decoded=len(rows)*3,overflow=0))
                page.close()
        finally:browser.close()
    return results

def main():
    global SOURCES
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--strict',action='store_true',help='Require both complete 24-case sets')
    args=parser.parse_args()
    SOURCES=load_sources()
    cases=[];missing=[]
    for stage in SCOPE:
        for code in CODES:
            for layout in LAYOUTS:
                case=OUT/stage/(code+'-'+layout+'.json')
                if case.is_file():cases.append((stage,case))
                else:missing.append(str(case.relative_to(OUT)))
    if args.strict and missing:raise SystemExit(f'缺少 {len(missing)} 项。'+', '.join(missing))
    if not cases:raise SystemExit('未找到可核对的采样')
    with ThreadPoolExecutor(max_workers=4) as pool:
        rows=[r for group in pool.map(audit,cases) for r in group]
    assert len(set(v[k]for v in rows for k in ('fari','cheapbuddy','diff')))==len(rows)*3
    counts=Counter(r['kind']for r in rows)
    assert counts['grid']==counts['detail']==2*len(cases)
    maeMax=max(max(r['sourceFari'],r['sourceCB']) for r in rows if r['kind']=='detail')
    maxSeek=max(r['positionError'] for r in rows if r['kind']!='scroll')
    data=dict(cases=len(cases),byScope=dict(Counter(k for k,_ in cases)),screens=len(rows),images=3*len(rows),
              byKind=dict(counts),sourceMax=maeMax,seekMax=maxSeek,missing=missing,strict=args.strict,
              scopes=SCOPE,kinds=STAGE,names={k:s[0]['name'] for k,s in SOURCES.items()},rows=rows)
    print(len(cases),'cases',len(rows),'screens',dict(counts),'max source error',maeMax,'max seek error',maxSeek,flush=True)
    (OUT/'index.html').write_text(HTML.replace('__DATA__',json.dumps(data,ensure_ascii=False,separators=(',',':')).replace('<',r'\u003c')))
    data['browser']=browse(rows)
    (OUT/'summary.json').write_text(json.dumps(data,indent=1,ensure_ascii=False)+'\n')
    with (OUT/'ledger.csv').open('w',encoding='utf-8-sig',newline='')as stream:
        writer=csv.DictWriter(stream,fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)
    (OUT/'README.md').write_text(f"""# 六个演示的播放与界面对照

[离线查看器](index.html) · [逐屏明细](ledger.csv) · [校验汇总](summary.json) · [桌面查看器](viewer-1366.jpg) · [手机查看器](viewer-390.jpg)

已核对 {len(cases)} / 48 组。独立组件 {data['byScope'].get('components',0)} 组，登录后工作台 {data['byScope'].get('application',0)} 组。三联画面 {len(rows)} 组，共 {len(rows)*3} 张截图及差异图，含 {counts['grid']} 组网格、{counts['detail']} 组详情与 {counts['scroll']} 组详情滚动。{'全部预定组合齐全。' if not missing else '仅已完成的组合，缺少的组见汇总。'}

[故障与恢复](../site-fallback/pairs.html) · [本地媒体权限](access.json) · [兴登堡号](../site-speech/index.html) · [蜜蜂账本](../site-authors/index.html) · [原工程进度](../projects-latest.csv) · [待补输入](../inputs-needed.csv)

- 手机端已将说明置于画面上方，与关闭按钮共用一行。中英文工作台与组件中，按钮底部距视频区域 10 像素。查看[修复前](before-close/T005-zh-390-film-65-cheapbuddy.jpg)、[修复后](application/T005-zh-390-film-65-cheapbuddy.jpg)和[全屏检查](../site-fullscreen/index.html)。
- 本机使用固定版 Fari 组件与 CheapBuddy 页面。左右媒体均取自[原站画面](../site-tracks/index.html)，原版组件发出的源站媒体请求在测试中读取同一份本地文件。请另见[原件追踪](../site-origins/README.md)。未验证生产登录、声音、线上业务写入或可编辑工程原件完整性。
- 中英文各覆盖 1366 × 900 与 390 × 844。核对模板标识、标题、正文、控件、可达性、横向溢出、所需滚动段数，复查自动播放、暂停、跳至片尾和开头、恢复、关闭的采样断言。详情与卡片分别固定 20% 和 65% 的展示帧。播放器定位在目标帧中点，实际展示时间戳须匹配帧起点。
- 逐条校验无声详情文件 SHA-256、时长、帧数及媒体地址。详情画面在视频可见区的中央 78% 宽、54% 高取样，与来源 PNG 分别缩放至 144 × 56，计算 RGB 平均绝对误差。两侧各自与原帧误差及两侧间误差均须小于 18 / 255，本次最大原帧误差 {maeMax:.4f} / 255。两时点之间的中央画面变化须大于 1 / 255。卡片取渲染左上角及宽度，按原始 16∶9 计算取整高度，与元素高度最多相差一行像素，宽度及起点不调整。截取区域统一至 160 × 90，复算两侧平均误差不超过 6 / 255。播放位置距帧中点最大差 {maxSeek:.8f} 秒，允许 0.001 秒，展示时间戳允许偏差 0.00011 秒。
- 每一屏重算逐像素 RGB 最大通道差异值，比较超过 32 的面积比例和质量 84 的差异 JPEG 完整字节。主题、文案、播放器控制和布局差异仍然保留。离线查看器在两种视口下逐条解码全部图像，验证筛选、翻页、放大及横向溢出。浏览器窄视口没有覆盖真机操作。

使用工作区根目录的 Python 3、Pillow 及 Playwright Chrome 复跑。严格模式要求两个环境、六个编号、四种界面组合都存在，缺件即中止。

~~~sh
python3 -B studio/checks/site-player-report.py --strict
~~~
""")
    print(data['browser'],flush=True)

if __name__=='__main__':main()
