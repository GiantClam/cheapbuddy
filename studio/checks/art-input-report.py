"""Reconcile all actual frames and earlier screen pairs into an offline review."""
from reference_catalog import project,report,load,save,sha
from pathlib import Path
import csv,html,json
from playwright.sync_api import sync_playwright
out=report/'art-inputs'
cases={'T042':'文字闪切','T056':'搞笑历史卡通','T057':'黑白漫画分格'}
parts=[]
rows=[]
captures=[]
for code,title in cases.items():
    d=load(out/(code+'.json'))
    assert d['verified'] and not d['errors'] and not d['sourceEntryUnmodified']
    series=d['series'][0]
    assert series['panel']==0
    strip=[]
    for s in d['series']:
        cursor=s['start']
        for point in s['segments']:
            assert point['start']==cursor and point['end']>cursor
            cursor=point['end']
            rows.append((code,s['panel'],d['fps'],point['start'],point['end'],point['missing'] or ''))
            if s['panel']: continue
            label=f"{point['start']}–{point['end']-1} · "+('首次缺图 '+point['missing'] if point['missing'] else '原画面可执行')
            cl='bad' if point['missing'] else 'ok'
            strip.append(f"""<span title="{html.escape(label)}" class="{cl}" style="flex:{point['end']-point['start']}"></span>""")
        assert cursor==s['end']
    parts.append(f"""<section><strong>{code}　{title}</strong><small>{series['available']} / {series['frames']} 帧</small><div class="strip">{''.join(strip)}</div></section>""")
    for x in d['captures']:
        assert sha((out/x['file']).read_bytes())==x['sha256']==x['repeatSHA256']
        if 'prior' in x:
            assert sha((out.parent/'extended-repair'/x['prior']).read_bytes())==x['priorSHA256'] and x['priorDelta']<=1
        captures.append(dict(code=code,title=title,fps=d['fps'],**x))
assert len(captures)==90 and sum('prior' in x for x in captures)==21
with open(out/'segments.csv','w',encoding='utf-8-sig',newline='') as f:
    w=csv.writer(f);w.writerow(['工程','画格编号（0 为主时间轴）','帧率','起始帧（含）','结束帧（不含）','最先缺少的图层，空值表示可执行'])
    w.writerows(rows)
content="""<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>CheapBuddy · 三项原版工程核查</title>
<style>
*{box-sizing:border-box}body{max-width:1280px;margin:0 auto;padding:28px;background:#071322;color:#eaf5fa;font:16px/1.55 system-ui,sans-serif}
small,a{color:#67e8ba}small{display:block}h1{font-size:clamp(23px,3vw,34px);margin:15px 0}p{color:#bcd1dc}article{display:grid;grid-template-columns:repeat(3,1fr);gap:12px}
section{background:#102434;border:1px solid #284356;border-radius:14px;padding:16px}.strip{display:flex;width:100%;height:17px;margin-top:.7rem;border-radius:5px;overflow:hidden}.strip .bad{background:#764936}.strip .ok{background:#54dcab}
select,button{font:inherit;max-width:100%;padding:8px;background:#0d2235;color:#ecffff;border:1px solid #365567;border-radius:8px}button{color:#68f0bf;cursor:pointer}
nav,aside{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin:16px 0}#choose{flex:1;min-width:140px}figure{margin:0;min-width:0;flex:1}figcaption{font-size:14px;color:#bdd2db;margin-bottom:8px}img{display:block;width:100%;border-radius:12px}
figure:only-child{max-width:880px}footer{font-size:14px;color:#94adbb;border-top:1px solid #243d4c;margin-top:20px;padding:14px 0}
@media(max-width:720px){body{padding:14px}article{grid-template-columns:1fr}section{padding:12px}section small{float:right}aside{display:grid;grid-template-columns:1fr}#choose{flex-basis:100%}}
</style>
<small>CheapBuddy　/　原版演示工程　·　2026-12-31</small><h1>三项插画工程逐帧核查</h1>
<p>绿色区间可由原脚本直接绘出，棕色区间触发缺图。主时间轴合计 4,050 帧，355 帧可执行，含 3 帧纯色转场。工作台短片与独立分格不计入主时间轴。三个工程仍缺原画。</p>
<article>__BARS__</article><nav>
<select id="filter" aria-label="筛选"><option value="paired">与上轮同帧对照</option><option value="T056full">T056 整页 16 帧</option><option>T042</option><option>T056</option><option>T057</option><option value="all">全部抽帧</option></select>
<select id="choose" aria-label="画面"></select><button id="prev">上一帧</button><button id="next">下一帧</button><span id="count"></span></nav>
<aside id="panes"></aside><p id="detail"></p>
<footer>可点击图片查看原尺寸。左侧为上轮本地原工程，右侧为本轮相同原脚本和时刻。独立分格单列。没有上轮记录时仅展示本轮画面。<br>
<a href="segments.csv">逐段缺件表</a>　<a href="catalog.json">文件检索记录</a>　<a href="README.md">复验说明</a>　<a href="https://github.com/lemomo-ai/lemo-opuscar">Lemo-Opuscar by Lemomo (LemoLab)</a>　<a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a></footer>
<script>
const data=__DATA__, sel=document.querySelector('#filter'), pick=document.querySelector('#choose'), panes=document.querySelector('#panes')
let list=[]
function scope(x){return x.panel?'第 '+x.panel+' 格':x.code==='T056'?'整页':'主时间轴'}
function render(i){
 pick.selectedIndex=(i+list.length)%list.length
 const x=list[pick.selectedIndex]
 document.getElementById('count').textContent=(pick.selectedIndex+1)+' / '+list.length
 panes.replaceChildren()
 function add(title,file){
   const f=document.createElement('figure'), cap=document.createElement('figcaption'), a=document.createElement('a'),img=document.createElement('img')
   cap.textContent=title;img.alt=x.title+' '+x.frame;img.src=a.href=file;a.append(img);f.append(cap,a);panes.append(f)
 }
 if(x.prior)add('上轮 · '+scope(x),'../extended-repair/'+x.prior)
 add('本轮 · '+scope(x),x.file)
 document.getElementById('detail').textContent=x.code+'　'+(x.frame/x.fps).toFixed(4)+' 秒，重复渲染一致。'+(x.prior?'与上轮同帧的 RGB 平均绝对差为 '+x.priorDelta+' / 255。':'本轮新增抽查。')+(x.deviation<1?'原脚本在此处绘制纯色。':'')
}
function update(){list=data.filter(x=>sel.value==='all'||x.code===sel.value||sel.value==='paired'&&x.prior||sel.value==='T056full'&&x.code==='T056'&&!x.panel);pick.replaceChildren(...list.map((x,i)=>new Option(x.code+' · '+scope(x)+' · '+x.frame+' 帧',String(i))));render(0)}
sel.onchange=update;pick.onchange=()=>render(pick.selectedIndex);document.getElementById('prev').onclick=()=>render(pick.selectedIndex-1);document.getElementById('next').onclick=()=>render(pick.selectedIndex+1)
update()
</script></html>"""
(out/'index.html').write_text(content.replace('__BARS__',''.join(parts)).replace('__DATA__',json.dumps(captures,ensure_ascii=False)))
checks=[]
with sync_playwright() as play:
    browser=play.chromium.launch(channel='chrome',headless=True)
    for width,height in [(1366,880),(390,844)]:
        pg=browser.new_page(viewport={'width':width,'height':height},offline=True)
        pg.goto((out/'index.html').as_uri())
        result=pg.evaluate("""async()=>{
            const stats={}
            for(const choice of ['paired','T056full','all']){
                sel.value=choice;update()
                let n=0
                for(let i=0;i<list.length;i++){
                    render(i)
                    const images=[...document.images]
                    await Promise.all(images.map(img=>img.decode()))
                    if(images.some(im=>im.naturalWidth!==1920||im.naturalHeight!==1080)||document.documentElement.scrollWidth>innerWidth)throw Error('Invalid screenshot')
                    n+=images.length
                }
                stats[choice]=[list.length,n]
            }
            return stats
        }""")
        assert result=={'paired':[21,42],'all':[90,111],'T056full':[16,16]}
        checks.append(dict(width=width,height=height,counts=result));print(width,result)
        pg.close()
    browser.close()
save(out/'checks.json',checks)
