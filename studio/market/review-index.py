from pathlib import Path
from html import escape as e
import json
from playwright.sync_api import sync_playwright
out=Path(__file__).resolve().parents[2]/'test-results/market/review'
meta=json.loads((out/'report.json').read_text())
stats=meta['core']
def link(path,label):
    if not path:return ''
    assert (out/path).is_file(),path
    return '<a href="'+e(path)+'">'+e(label)+'</a> '
def table(values):
    return ' · '.join(e(str(v)) for v in values if v is not None)
html=['''<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>逐屏复核 · 技能市场和运营</title>
<style>
:root{color-scheme:dark}*{box-sizing:border-box}body{max-width:1600px;margin:0 auto;padding:28px clamp(15px,3.6vw,60px) 100px;background:#07111f;color:#eaf5f7;font:15px/1.65 system-ui,sans-serif;overflow-wrap:anywhere}
h1{font-size:clamp(24px,4vw,38px);margin:.4em 0}h3{font-size:16px;margin:6px 0}small{color:#8fe5c0}
a{color:#50e3a4;margin-right:.9rem;text-underline-offset:3px}
nav{position:sticky;top:0;background:#07111ff9;z-index:4;border-block:1px solid #31516c;padding:12px 0;display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:14px 0}
select,input{max-width:100%;color:#edf7f9;background:#102236;border-radius:8px;border:1px solid #365067;padding:9px;font-size:15px}
p{color:#bed1df;max-width:94ch;margin:.55rem 0}article{border:1px solid #2a4560;background:#0d1c2d;padding:14px;border-radius:14px;min-width:0;scroll-margin-top:110px}
main{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(475px,100%),1fr));gap:13px}
section{display:grid;grid-template-columns:repeat(2,1fr);gap:8px}section a{display:block;margin:0}
img{display:block;width:100%;height:220px;object-fit:contain;object-position:top;background:#06121e;border-radius:5px}
summary{cursor:pointer;color:#a6c6e1;margin-bottom:7px}strong{color:#8deac4}
.tags{display:flex;gap:10px;flex-wrap:wrap}.tags span,.flag{background:#12332f;color:#8ff3ca;padding:.4rem .72rem;border-radius:8px}
.flag{font-size:14px}[hidden]{display:none}@media(max-width:760px){nav{position:static}img{height:168px}}
</style>
<small>CHEAPBUDDY　/　A16　/　本机测试</small><h1>技能市场和运营逐屏复核</h1>''']
html.append('<div class="tags">'+''.join(f'<span>{label} {stats[k]}</span>' for k,label in [('expected','应比'),('checked','已比'),('missing','缺图'),('blocked','受阻'),('unresolved','未解决'),('withFix','修正或复拍')])+'</div>')
html.append('''<p>首轮 A 为 268 组，补充轮 B 为 96 组。相同画面编号按所属轮次分别检查。另列 4 组 X，在同一身份下验证运营 HTML 页面与 JSON 接口均为 403。运营新增的 72 组用对应的原入口作上下文，其余 292 组与同一原组件或同路径拒绝响应比较。</p>
<p>逐个读取目标页活动界面的可见文本、控件、金额、选中项及状态，检查图像尺寸、非空、整页溢出及估计的文字对比度。每组均有完整主站图和源图。联系表仅用于快速浏览，长页取头尾或上中下片段。白色差异表示任一颜色通道变化至少 32，包含主题、时间、数据和尺寸差异。</p>
<p>复查修正包括 26 组溢出、61 组文字或控件颜色、12 组小数断行防护、4 组市场权限拒绝提示，以及各 1 组弹窗过渡和退款余额更新时机。类别有重叠。金额栏自动识别美元、积分和百分比，展示卡不创建交易。部分表格保留横向滚动。禁用态、插图和渐变上的文字需结合原图判断。</p>
<p>16 张联系表经缩略图浏览，12 处重点区域按高分辨率复核。未逐张人工签收。模拟支付、外部审核、真实身份权益映射和未进入本清单的动态状态不计入通过数。英文入口仍有原组件硬编码中文。没有生产调用。</p>''')
html.append('<p>'+''.join(link(p,t) for p,t in [('rows.csv','逐行表格'),('report.json','全部数据'),('../index.html','首轮证据'),('../next/index.html','补充轮证据'),('../next/acceptance.md','业务与边界'),('../next/routes.md','35 个接口')])+'</p>')
html.append('<details><summary>联系表及原尺寸重点区域</summary>')
for loc in ['zh-CN','en']:
    for width in [390,1440]:
        html.append('<p>'+''.join(link(f'sheets/{loc}-{width}-{n}.jpg',f'{loc} {width} · {n}') for n in range(1,5))+'</p>')
html.append('<p>'+''.join(link(f'sheets/detail-{i}.png',t) for i,t in enumerate(['展示提醒、缺口和指南','提现、复核和拒绝访问','任务、版本冲突和熔断','退款、制作和审核'],1))+'</p></details>')
html.append('<details><summary>操作回执</summary><p>'+''.join(link(log.name,log.stem) for log in sorted(out.glob('*.log')))+'</p></details>')
html.append('''<nav><input type="search" placeholder="编号或文字" aria-label="搜索">
<select id="batch" aria-label="轮次"><option value="">全部批次</option><option value="A">A 首轮</option><option value="B">B 补充轮</option><option value="X">X 新拒绝页</option></select>
<select id="group" aria-label="场景"><option value="">全部场景</option><option>V09</option><option>V10</option><option>V11</option><option>V12</option></select>
<select id="lang" aria-label="语言"><option value="">所有语言</option><option>zh-CN</option><option>en</option></select>
<select id="width" aria-label="设备"><option value="">所有视口</option><option>390</option><option>1440</option></select>
<select id="focus" aria-label="审查维度"><option value="">全部检查</option><option value="fix">修正或复拍</option><option value="money">金额或比例</option><option value="dialog">弹层</option><option value="open">未解决</option></select><strong id="count">368 组</strong></nav><main>''')
for r in meta['items']:
    focus=' '.join(k for k,v in [('fix',r['findings']),('money',r['amounts']),('dialog',r['dialog']),('open',r['issues'])] if v)
    html.append(f'''<article id="{r['id']}" data-batch="{r['batch']}" data-group="{r['group']}" data-lang="{r['lang']}" data-width="{r['device']}" data-focus="{focus}"><small>{r['id']} · {r['stage']} · {e(r['role'])} · {r['status']}</small><h3>{e(r['step'])}</h3><section>''')
    for key,title in [('source','原图或原入口'),('target','本轮复拍')]:
        html.append(f'''<a href="{r[key]}"><img loading="lazy" src="{r[key]}" alt="{r['id']} {title}">{title}</a>''')
    html.append('</section><p>'+''.join(link(r[k],title) for k,title in [('before','前版'),('interim','首次测量'),('beforeDetail','重点复测前'),('difference','差异'),('dom','目标 DOM'),('sourceDOM','原版 DOM')])+'</p>')
    if r['findings']:html.append('<p class="flag">'+table(r['findings'])+'</p>')
    if r['issues']:html.append('<p>'+table(r['issues'])+'</p>')
    html.append(f'''<p>{e(r['layout'])}。最低估计对比度 {r['contrast']}。</p><p>{e(r['notes'])}</p><p>{e(r['fee'])}</p>''')
    if r['amounts']:html.append('<details><summary>金额、比例和积分</summary><p>'+table(r['amounts'])+'</p></details>')
    if r['selected'] or r['alerts']:html.append('<p>'+table(r['selected']+r['alerts'])+'</p>')
    html.append('</article>')
html.append('''</main><script>
const text=document.querySelector('input'), selects=Array.from(document.querySelectorAll('select'))
function update(){
 let count=0
 for(const card of document.querySelectorAll('article')){
  const match=selects.every(s=>!s.value||card.dataset[s.id].split(' ').includes(s.value))&&card.textContent.toLowerCase().includes(text.value.toLowerCase().trim())
  card.hidden=!match
  count+=Number(match)
 }
 document.querySelector('#count').textContent=count+' 组'
}
text.oninput=update
selects.forEach(s=>s.onchange=update)
</script></html>''')
(out/'index.html').write_text('\n'.join(html))
with sync_playwright() as pw:
    b=pw.chromium.launch(channel='chrome',headless=True)
    try:
        page=b.new_page(viewport={'width':390,'height':844})
        page.route('**/*',lambda r:r.continue_() if r.request.url.startswith('file:') else r.abort())
        page.goto((out/'index.html').as_uri(),wait_until='domcontentloaded')
        assert page.locator('article').count()==368
        assert not page.evaluate('document.documentElement.scrollWidth>innerWidth')
        for name in page.locator('a').evaluate_all('(a)=>a.map(n=>n.getAttribute("href"))'):
            assert (out/name).is_file(),name
        page.locator('#batch').select_option('A')
        assert page.locator('#count').inner_text()=='268 组'
        page.locator('#batch').select_option('B')
        page.locator('#lang').select_option('en');page.locator('#width').select_option('390')
        assert page.locator('#count').inner_text()=='24 组'
        print('368 cards, local links, mobile navigation and filters passed',flush=True)
    finally:b.close()
