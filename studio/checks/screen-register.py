"""Create a filterable offline list. A file triplet is never a functional pass."""
from pathlib import Path
import csv, json, re, html
from PIL import Image

root=Path(__file__).resolve().parents[2]/'test-results'
from review_data import collect
rows,review=collect()
scroll={r['key']:r for r in json.loads((root/'scroll.json').read_text())}
matrix=json.loads((root/'matrix.json').read_text())
for r in rows:
    for name in r[8:11]:
        with Image.open(root/name) as image:
            image.verify()
assert len(rows)==len(set(x[0] for x in rows))==review['records']
head=['画面编号','用例与覆盖','语言','视口','角色','入口与操作','画面','差异与边界','参照','目标','对照或像素差','相关记录','结论','源码基线','参照类型']
with open(root/'screens.csv','w',encoding='utf-8-sig',newline='') as f:
    w=csv.writer(f)
    w.writerow(head)
    w.writerows(sorted(rows))
page="""<!doctype html><html lang=zh-CN><meta charset=utf-8><meta name=viewport content="width=device-width, initial-scale=1">
<title>CheapBuddy · 逐屏清单</title>
<style>*{box-sizing:border-box}body{background:#07111f;color:#ecf4f5;margin:0 auto;padding:3vw;max-width:1300px;font:15px/1.6 system-ui}header{position:sticky;top:0;padding:10px 0;background:#07111ff5}input,select{background:#102135;color:inherit;padding:10px;border-radius:8px;border:1px solid #304c60;max-width:100%;font-size:16px}a{color:#71b9ff;text-decoration:none;margin-right:16px}a:hover{text-decoration:underline}p,small{color:#abc0d1;margin:.5em 0}b,output{color:#50e3a4}section{padding:16px;border-top:1px solid #304c60;overflow-wrap:anywhere}button{color:#ffbd83;background:none;border:none;font:inherit}</style>
<a href=index.html>← 验收首页</a><a href=screens.csv>下载登记表</a><a href=context/index.html>原参照逐屏复查</a><h1>逐屏清单</h1>
<p>主站入口用原主站作参照。工作台、创作者与运营后台保留原组件或新增页面所在的上下文。可按 V01–V12 或模板编号如 T052 检索。结论只覆盖列出的交互，外部业务和成片交付另行核验。</p>
<style>dialog{width:min(1490px,97vw);border:1px solid #34516c;border-radius:16px;padding:18px;background:#07111f;color:inherit}dialog::backdrop{background:#030b16dc}.compare{display:grid;grid-template-columns:1fr 1fr;gap:10px}.compare img{object-fit:contain;object-position:top;width:100%;max-height:73vh}button{cursor:pointer}dialog button{border:1px solid #304c60;background:#102135;padding:5px 12px;border-radius:7px;color:#cbf9eb;margin:4px}section{content-visibility:auto;contain-intrinsic-size:auto 166px;scroll-margin-top:90px}section[hidden]{display:none}@media(max-width:540px){.compare{grid-template-columns:1fr}.compare img{max-height:33vh}section{padding-inline:1px}}</style>
<dialog id=pop><button id=close>关闭</button><button id=prev>上一屏</button><button id=next>下一屏</button> <a id=delta>差异图 ↗</a><p id=title></p><div class=compare><a><b>参照</b><img alt=参照图></a><a><b>主站</b><img alt=适配结果></a></div></dialog>
<header><input type=search id=q placeholder="画面、操作或规格编号" aria-label="按编号、入口、操作或角色查找">
<select id=lang aria-label="语言"><option value="">全部语言</option><option>zh</option><option>en</option></select>
<select id=size aria-label="设备"><option value="">全部视口</option><option value=n>移动窄屏</option><option value=w>桌面</option></select>　<output id=count></output></header>"""
chunks=[page]
for r in sorted(rows):
    key,case,language,viewport,role,path,step,note,*args=[html.escape(x) for x in r]
    refs=''.join('<a href="'+p+'">'+label+' ↗</a>' for p,label in zip(args,['参照','目标','并排或差异','相关记录']))
    original_path=path
    for after,before in [('studio/layout-main/','studio/screens/'),('entry/review/layout/','entry/review/'),
                         ('entry/extra/layout/','entry/extra/'),('entry/delegation/layout/','entry/delegation/'),
                         ('bridge/round3/space/','bridge/round3/pre-dock/space/'),('bridge/round3/review/','bridge/round3/pre-unit/review/')]:
        path=args[1].replace(after,before)
        if path!=args[1] and (root/path).is_file():refs+='<a href="'+path+'">复测前 ↗</a>'
    if key.startswith(('V07-04-','V02-01-')) or args[1].startswith('studio/showcase/'):
        old=args[1].replace('studio/','studio/poster-only/',1)
        if (root/old).is_file():refs+='<a href="'+old+'">恢复原片前 ↗</a>'
    if key in scroll:
        refs+='<a href="scroll.html#'+key+'">滚动复测 ('+str(scroll[key]['segments'])+') ↗</a>'
    path=original_path
    if args[0].startswith('context/') or key.startswith('V07-Q'):
        if not args[0].startswith('context/prior/') and key[:5] not in ('V06-E','V06-M'):
            refs+='<a href="context/index.html#'+key.replace('V07-Q','V07-S').replace('V07-D','V07-S')+'">入口与详情复测 ↗</a>'
    if key.startswith('V07-D') and args[1].startswith('context/draft-wrap/'):
        refs+='<a href="'+args[1].replace('/draft-wrap/','/drafts/')+'">英文换行修复前 ↗</a>'
    if key.startswith('V07-Q'):
        prior=args[1].replace('studio/sample-view/','studio/player-before/')
        if (root/prior).is_file():refs+='<a href="'+prior+'">播放器调整前 ↗</a>'
        previous=args[1].replace('studio/sample-view/','studio/sample-before/')
        if (root/previous).is_file():refs+='<a href="'+previous+'">重画前 ↗</a>'
        refs+='<a href="studio/films/index.html#T'+key[5:8]+'">样片记录 ↗</a>'
    narrow='n' if int(viewport.split('×')[0])<700 else 'w'
    chunks.append(f'<section id="{key}" data-lang="{language}" data-size="{narrow}"><b>{key}</b>　{step}<br><small>{case}　{language} · {viewport}　{role} · {args[4]} · {args[6]}</small><p>{path}<br>{note}</p><button>并排查看　</button>{refs}</section>')
chunks.append('<script>const groups='+json.dumps(matrix,ensure_ascii=False)+'</script>')
chunks.append("""<script>
const byId=id=>document.getElementById(id),els=Array.from(document.querySelectorAll('section'));
const show=()=>{let n=0;const query=byId('q').value.trim().toLowerCase(),prefix=groups[query.toUpperCase()];
for(const e of els){e.hidden=['lang','size'].some(k=>byId(k).value&&byId(k).value!==e.dataset[k])||(prefix?!prefix.some(id=>e.id.startsWith(id+'-')):/^v\d\d-/.test(query)?!e.id.toLowerCase().startsWith(query):!e.textContent.toLowerCase().includes(query));if(!e.hidden)n++}
byId('count').textContent=n+' / '+els.length+(prefix?' · 规格关联画面':'')};
for(const k of ['lang','size','q'])byId(k).oninput=show;
let selected;
function view(el){
 if(!el)return;
 selected=el;
 const links=el.querySelectorAll('a');
 byId('title').textContent=el.firstElementChild.textContent+'　'+el.querySelector('small').textContent+'　'+el.querySelector('p').textContent;
 byId('pop').querySelectorAll('img').forEach((img,i)=>{img.src=links[i].href;img.parentElement.href=links[i].href});
 byId('delta').href=links[2].href;
 if(!byId('pop').open)byId('pop').showModal()
}
function move(step){let subset=els.filter(x=>!x.hidden);view(subset[(subset.indexOf(selected)+step+subset.length)%subset.length])}
byId('prev').onclick=()=>move(-1);byId('next').onclick=()=>move(1);byId('close').onclick=()=>byId('pop').close();
document.addEventListener('click',e=>{if(e.target.matches('section button'))view(e.target.closest('section'))});
document.addEventListener('keydown',e=>{if(byId('pop').open&&['ArrowLeft','ArrowRight'].includes(e.key))move(e.key==='ArrowLeft'?-1:1)});
byId('q').value=decodeURIComponent(location.hash.slice(1));show()</script></html>""")
(root/'screens.html').write_text('\n'.join(chunks))
print(len(rows),'complete evidence triplets')
