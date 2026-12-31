"""Standalone side-by-side review by former context ID. Does not require a server."""
from context_audit import ctx,load
import json
data=load('context/review.json')
payload=json.dumps(data,ensure_ascii=False,separators=(',',':')).replace('<','\\u003c')
page='''<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name=viewport content="width=device-width,initial-scale=1">
<title>原入口参照复查 · CheapBuddy</title>
<style>
*{box-sizing:border-box}body{max-width:1750px;margin:auto;padding:20px 3vw;background:#07111f;color:#e9f2fa;font:15px/1.55 system-ui}a{color:#7cdabf;text-decoration:none}a:hover{text-decoration:underline}header,nav,.line{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
header{justify-content:space-between;color:#9baec4}h1{font-size:clamp(23px,3vw,32px);letter-spacing:-.04em;margin:.6em 0 .1em}p{margin:7px 0;color:#b7c9db}#stats{margin-bottom:20px}select,button,input{max-width:100%;height:38px;background:#12253a;border:1px solid #344f65;padding:5px 10px;border-radius:9px;font:inherit;color:#e8f2f3}input{flex:1;min-width:150px}button{cursor:pointer}button:hover,button[aria-pressed=true]{background:#87ecc6;color:#072032;border-color:#87ecc6}
#pick{flex:1}main{margin:14px 0;padding:14px 18px;border-radius:14px;border:1px solid #263c54;background:#0d1c2b;overflow-wrap:anywhere}#status{color:#8fe9c9}#key{font-size:17px}#shots{display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-top:12px}#shots a{display:flex;align-items:center;flex-direction:column;gap:5px;background:#0c1a2a;border:1px solid #294057;border-radius:11px;padding:8px;min-width:0}img{max-width:100%;max-height:72vh;object-fit:contain}
small{font-size:13px;color:#a3b8cb}#links{margin:8px 0}#no{padding:35px}nav{margin:8px 0}
@media(max-width:640px){body{padding:12px}#shots{grid-template-columns:1fr}img{max-height:60vh}#pick{min-width:100%;order:-1}main{padding:10px}}
</style>
<header><a href="../index.html">← 验收首页</a><div><a href="entry/index.html">入口与制作</a>　<a href="ops/index.html">运营后台</a>　<a href="../studio/models34/README.md">模型步骤</a>　<a href="before.csv">复查前清单</a></div></header>
<h1>入口参照逐屏复查</h1><p id=stats></p>
<nav><input type=search id=q placeholder="查找编号、名称或页面" aria-label="筛选"><select id=kind aria-label="参照类型"><option value="">全部类型</option><option value="direct">对应状态</option><option value="extension">本站新增</option><option value="draft">模型草稿</option><option value="blocked">制作禁用</option><option value="raw">原预览报错</option><option value="long">需滚动</option></select>
<select id=lang aria-label="语言"><option value="">两种语言</option><option value=zh>中文</option><option value=en>英文</option></select>
<select id=width aria-label="视口"><option value="">两种视口</option><option value="wide">桌面</option><option value="small">窄屏</option></select></nav>
<nav><button id=prev>← 上一屏</button><select id=pick aria-label="选择页面"></select><button id=next>下一屏 →</button> <output id=num></output></nav>
<p id=no hidden>没有匹配的编号，请调整筛选条件。</p>
<article id=body><main><div class=line><b id=key></b><span id=status></span></div><small id=meta></small><p id=note></p><nav id=links></nav></main>
<nav id=modes></nav><div id=shots><a target=_blank><span></span><img alt="对照左图"></a><a target=_blank><span></span><img alt="对照右图"></a></div>
<p id=legend></p></article>
<small>固定源码及隔离数据。点击图片查看原始尺寸。键盘左右键换屏。原版无法加载的外部媒体保留失败画面。差异比例用于定位，不构成成片、实付或人工签核。</small>
<script>const data=PAYLOAD;
const get=id=>document.getElementById(id),summary=data.summary;
get('stats').textContent=summary.total+' 组原编号 · '+summary.direct+' 组有对应状态 · '+summary.extension+' 组为本站新增。模板保留入口弹窗与原生详情两条路径。';
let rows=[],at=0;
function link(label,path){let a=document.createElement('a');a.textContent=label+' ↗';a.href='../'+path;get('links').append(a)}
function show(i){
 if(!rows.length)return;
 at=(i+rows.length)%rows.length;get('pick').selectedIndex=at;
 const r=rows[at];get('num').textContent=(at+1)+' / '+rows.length;history.replaceState(null,'','#'+r.id);
 get('key').textContent=r.id+' · '+r.name;get('status').textContent=r.status==='direct'?'对应状态':'本站新增 · 入口参照';
 get('meta').textContent=[r.role,r.language,r.viewport,r.path].join('　/　');get('note').textContent=r.reason;
 get('links').replaceChildren();link('操作记录',r.proof);link('逐屏清单','screens.html#'+r.id);
 if(r.previousDraft)link('修复英文换行前',r.previousDraft);
 if(r.draft){link('草稿截图',r.draft);link('工程与报价','studio/models34/'+r.code+'/plan.json')}
 else if(r.code)link('样片回执','studio/films/index.html#'+r.code);
 let modes=[['本轮对照',r.images,r.status==='direct'?'原版对应画面':'原入口','CheapBuddy']];
 (r.segments||[]).forEach((s,n)=>modes.push(['滚动 '+(n+1),s.images,'原版 · '+s.scroll[0]+' px','本站 · '+s.scroll[1]+' px']));
 modes.push(['复测前',r.before,'原参照','原目标']);
 if(r.handoff)modes.push(['打开模板后',r.handoff,'原版 · 自动发出模拟对话','本站 · 保留草稿，尚未发送']);
 if(r.quick)modes.push(['工具弹窗',r.quick,'原工具入口',r.quickID+' · 本站新增'],['跨入口核对',[r.images[0],r.quick[1],r.cross],'原版模板详情','本站工具弹窗'],['旧工具弹窗',r.quickBefore,'原工具入口','复测前的工具弹窗']);
 get('modes').replaceChildren();const buttons=modes.map(([label,paths,left,right])=>{
   const b=document.createElement('button');b.textContent=label;get('modes').append(b);
   b.onclick=()=>{buttons.forEach(el=>el.setAttribute('aria-pressed',el===b?'true':'false'));
     document.querySelectorAll('#shots a').forEach((a,j)=>{a.querySelector('span').textContent=j?right:left;a.querySelector('img').src=a.href='../'+paths[j]});
     const a=document.createElement('a');a.href='../'+paths[2];a.target='_blank';a.textContent='查看差异或并排原图 ↗';
     get('legend').replaceChildren(a);
     if(paths===r.images&&r.code)get('legend').append('　最大通道差超过 32 的像素占 '+(100*r.delta).toFixed(1)+'% · '+r.media+' · Chrome '+r.browser)
   };return b});
 buttons[0].click()
}
function filter(initial){
 const q=get('q').value.trim().toLowerCase(),l=get('lang').value,w=get('width').value,f=get('kind').value;
 rows=data.rows.filter(r=>(!l||l===r.language)&&(!w||w===(parseInt(r.viewport)<700?'small':'wide'))&&
 (!f||f===r.status||f==='draft'&&r.draft||f==='blocked'&&r.stage==='disabled'||f==='raw'&&r.rawUnavailable||f==='long'&&r.segments?.length)&&
 (!q||[r.id,r.quickID,r.name,r.path,r.reason,r.role].join(' ').toLowerCase().includes(q)));
 get('pick').replaceChildren(...rows.map(r=>new Option(r.id+' · '+r.name,r.id)));
 get('no').hidden=!!rows.length;get('body').hidden=!rows.length;get('num').textContent='0 / 0';
 show(initial?Math.max(0,rows.findIndex(r=>r.id===location.hash.slice(1))):0)
}
for(const k of ['q','kind','lang','width'])get(k).oninput=()=>filter(false);
get('prev').onclick=()=>show(at-1);get('next').onclick=()=>show(at+1);get('pick').onchange=()=>show(get('pick').selectedIndex);
document.addEventListener('keydown',e=>{if(e.target.matches('input,select'))return;if(e.key==='ArrowLeft')show(at-1);if(e.key==='ArrowRight')show(at+1)});
filter(true)
</script></html>'''
(ctx/'index.html').write_text(page.replace('PAYLOAD',payload))
