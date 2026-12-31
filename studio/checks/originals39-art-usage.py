"""Offline symbolic tracing only. No substitute image is painted or saved.
Observe drawImage arguments in the pinned entry independently of the first absent layer.
A draw call does not prove the final composited shot visibly contains this layer.
"""
import csv, runpy, itertools, mimetypes, concurrent.futures
from pathlib import Path
from html import escape
from playwright.sync_api import sync_playwright
from reference_catalog import report,load,save,sha,version

engine=runpy.run_path(str(Path(__file__).with_name('art-input-replay.py')))
origin=engine['origin']
out=report/'originals39/art'
out.mkdir(parents=True,exist_ok=True)
plan={'T042':[(206,783),(321,369),(553,556),(1109,1153),(1182,1194),(110,998),(714,753),(560,567),(1206,1216),(425,510),(236,278)],
      'T056':[(318,370),(104,504),(165,558)],
      'T057':[(1196,1230),(24,197),(84,441),(732,866),(77,424),(295,331),(63,76),(637,667),(119,156),(471,515),(574,626),(706,1306),(389,427),(239,258),(1011,1051)]}
alias={'boyEye':'boy_eye','boyF':'boy_front','boyFsil':'boy_front','boyFwht':'boy_front','boyP':'boy_phone','sil':'char','col':'char',
       'herBackSil':'her_back','herBackSilW':'her_back','herBackHead':'her_back','herBackBody':'her_back','herF':'her_front','herFsil':'her_front',
       'herHand':'her_hand','herMouth':'her_mouth','herUmb':'her_umbrella','letter':'letter_hands','eye':'eye'}
def rel(code,k):
    if code=='T042':return alias[k]
    return k[:-1] if code=='T057' and k.endswith('H') else k

def photo_index(rows):
    slugs=engine['slugs']
    page=['''<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <title>原画与演示镜头逐项核对</title><style>
    body{font:16px/1.6 system-ui,sans-serif;background:#f6f9f8;color:#193c36;max-width:1120px;margin:25px auto;padding:0 14px}
    article{margin:20px auto;border-radius:13px;padding:18px;background:white;border:1px solid #c9e2da;overflow-wrap:anywhere}
    h1{font-size:24px} h2{font-size:17px;margin:0 0 5px} a{color:#046659}summary{cursor:pointer}
    section{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:12px}img{display:block;width:100%;border-radius:6px}
    @media(max-width:600px){section{grid-template-columns:1fr}}
    </style><h1>29 幅原画的镜头定位</h1>
    <p>每项列出原工程绘制调用区间和两个成片时点。帧号从 0 开始，区间含首尾。原工程缺图，以下 58 张均来自 Fari 完整预览的画面轨，不计入独立素材。点击图片可看原尺寸。</p>
    <a href="usage.csv">绘制区间</a> · <a href="checks.csv">97 项检索</a> · <a href="sources.json">来源证据</a>
    ''']
    for i,(code,p,processed,n,spans,a,b,_,_) in enumerate(rows,1):
        slug=slugs[code]
        fps=24 if code=='T056' else 30
        page.append(f'<article id="{code}-{i}"><h2>{i:02d} · {code} · {escape(p)}</h2>'
                    f'<a href="https://github.com/lemomo-ai/lemo-opuscar/blob/main/styles/{slug}/DEMO.md">作者说明</a>'
                    f' · {n} 个绘制时点 · {fps} 帧/秒'
                    f'<details><summary>衍生文件与绘制调用</summary>{escape(processed)}<br>{escape(spans)}</details><section>')
        for k in (a,b):
            file=f'../frames/{code}-{k:04d}.png'
            if not (out/file).is_file(): raise FileNotFoundError(file)
            page.append(f'<a href="{file}"><img loading="lazy" alt="{code} 第 {k} 帧" width="1280" height="720" '
                        f'style="height:auto" src="{file}">第 {k} 帧 · {k/fps:.3f} 秒</a>')
        page.append('</section></article>')
    page.append('''<footer>成片画面来自 <a href="https://github.com/lemomo-ai/lemo-opuscar">Lemo-Opuscar by Lemomo (LemoLab)</a>，
    <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>。按 Fari 演示抽帧，未获取原声。</footer></html>''')
    (out/'index.html').write_text('\n'.join(page),encoding='utf-8')

probe="""new Proxy({}, {get:(_,key)=>{
    window.readSymbols.add(key);
    const ref={symbol:key,width:window.probeWidth,height:1000};
    return {...ref,head:ref,body:ref};
}})"""
init="""window.readSymbols=new Set();window.drawSymbols=new Set();
CanvasRenderingContext2D.prototype.drawImage=function(im){
    if(im && im.symbol) window.drawSymbols.add(im.symbol);
};"""
def trace(code):
    fixed=engine['fixed']
    src=fixed/'styles'/engine['slugs'][code]/'demo'
    baseline=load(report/'art-inputs'/(code+'.json'))
    assert version==baseline['source']
    prior=baseline['series'][0]
    n=prior['frames']
    overrides=engine['adapters'](code,src)
    assert baseline['adapters']=={k:sha(v) for k,v in overrides.items()}
    overrides={k:v.replace(engine['guard'].encode(),probe.encode()) for k,v in overrides.items()}
    errors=[]
    def local(route):
        path=route.request.url[len(origin):]
        if not route.request.url.startswith(origin) or path not in baseline['resources']:
            errors.append('unexpected request')
            return route.abort()
        root=engine['work']/code if path.startswith('fonts/') else fixed if path=='core/lib.js' else src
        data=(root/path).read_bytes()
        assert sha(data)==baseline['resources'][path]
        route.fulfill(body=overrides.get(path,data),content_type=mimetypes.guess_type(path)[0],status=200)
    with sync_playwright() as play:
        b=play.chromium.launch(channel='chrome',headless=True,args=['--mute-audio','--disable-background-networking','--disable-sync','--enable-unsafe-swiftshader','--host-resolver-rules=MAP * ~NOTFOUND'])
        try:
            ctx=b.new_context(viewport={'width':1920,'height':1080},locale='zh-CN',offline=True,service_workers='block')
            ctx.route('**/*',local)
            pg=ctx.new_page()
            pg.on('pageerror',lambda err:errors.append(str(err)[:200]))
            pg.add_init_script(script='window.probeWidth=800;'+init)
            pg.goto(origin+'index.html')
            pg.wait_for_function('window.READY===true',timeout=35000)
            assert round(pg.evaluate('window.DUR')*baseline['fps'])==n
            first=[x['missing'] for x in prior['segments'] for _ in range(x['end']-x['start'])]
            def run(width):
                return pg.evaluate("""([n,fps,w])=>{
                    window.probeWidth=w;
                    const a=[];
                    for(let i=0;i<n;i++){
                        window.resetFilm();
                        window.readSymbols.clear();
                        window.drawSymbols.clear();
                        window.render(i/fps);
                        a.push([[...window.readSymbols][0]||null,[...window.drawSymbols].sort()]);
                    }
                    return a;
                }""",[n,baseline['fps'],width])
            rows=run(800)
            assert not errors,errors
            assert first==[x[0] for x in rows]
            assert run(1800)==rows and not errors,errors
        finally:
            b.close()
    by_name={}
    for i,(_,keys) in enumerate(rows):
        for k in keys:by_name.setdefault(rel(code,k),set()).add(i)
    spans={}
    for k,frames in sorted(by_name.items()):
        spans[k]=[]
        for _,g in itertools.groupby(enumerate(sorted(frames)),key=lambda x:x[1]-x[0]):
            values=[x[1] for x in g]
            spans[k].append([values[0],values[-1]])
    expected={Path(x).stem for x in load(report/'art-inputs/catalog.json')['inputs'][code]['missingProcessed']}
    missing=sorted(expected-set(spans))
    assert set(spans)<=expected and missing==(['al_2'] if code=='T056' else []), (code,missing)
    save(out/(code+'-usage.json'),dict(version=version,code=code,fps=baseline['fps'],frames=n,source=baseline['resources'],
         symbolicAdapters={k:sha(v) for k,v in overrides.items()},matchedFirstRead=n,consistentWidths=[800,1800],
         drawingCallsInclusive=spans,preloadedWithoutDraw=missing,
         kind='drawImage argument trace only; no replacement images, rendering or visibility test'))
    return by_name
def main():
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        traces=dict(zip(plan,pool.map(trace,plan)))
    with open(report/'inputs-needed.csv',encoding='utf-8-sig') as f:
        items=[x for x in csv.reader(f) if x[0] in plan]
    assert len(items)==29
    rows=[]
    for code,pairs in plan.items():
        records=[x for x in items if x[0]==code]
        assert len(records)==len(pairs)
        for r,pair in zip(records,pairs):
            names={Path(x).stem for x in r[4].split(' | ')}
            frames=sorted(set().union(*(traces[code].get(k,set()) for k in names)))
            runs=[]
            for _,g in itertools.groupby(enumerate(frames),key=lambda x:x[1]-x[0]):
                values=[x[1] for x in g]
                runs.append(f'{values[0]}-{values[-1]}')
            hits=[x in frames for x in pair]
            print(code,r[3],','.join(runs),pair,hits,flush=True)
            rows.append([code,r[3],r[4],len(frames),' | '.join(runs),*pair,*hits])
    with open(out/'usage.csv','w',encoding='utf-8-sig',newline='') as f:
        writer=csv.writer(f)
        writer.writerow(['工程','原图','衍生','绘制调用帧数','调用区间含首尾','拟查帧 A','拟查帧 B','A 有调用','B 有调用'])
        writer.writerows(rows)
    if not all(row[-1] and row[-2] and row[-3]!=row[-4] for row in rows):
        raise SystemExit('Frame selection must be reviewed')
    photo_index(rows)
if __name__=='__main__':main()
