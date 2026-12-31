"""Build a self-contained local navigation page; no analytics, servers or CDN."""
from pathlib import Path
from reference_catalog import project,report,load,save,sha
import csv, json, runpy, sys, os
from html import escape
from playwright.sync_api import sync_playwright
if not __debug__:raise RuntimeError("Use assertions")
audit=runpy.run_path(str(Path(__file__).with_name('originals39-audit.py')))
cases,root,table=[audit[k] for k in ('cases','root','table')]
labels=dict(T001='蜜蜂账本',T004='纽约的一天',T042='身后',T056='一块纸',T057='KOMA ONE')
style="""<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>原始素材与逐屏对照 · CheapBuddy</title>
<style>
:root{color-scheme:dark;--green:#63e5b3;--muted:#acbfd1;--line:#294456;background:#091725;color:#eef6fb;font:15px/1.65 -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif}
*{box-sizing:border-box}body{margin:auto;padding:32px 3.5vw 50px;max-width:1600px}h1,h2{line-height:1.25;margin:.55em 0}h1{font-size:clamp(24px,3vw,38px)}h2{font-size:22px}p{max-width:94ch;color:var(--muted);margin:.65em 0}strong{color:white}b,a{color:var(--green)}a{text-decoration:none}a:hover{text-decoration:underline}header,nav,section{margin-bottom:20px}header{border-bottom:1px solid var(--line);padding-bottom:15px}nav,.controls{display:flex;gap:10px;flex-wrap:wrap;align-items:center}
.controls{background:#11283c;padding:14px;border-radius:12px}
select,button,input{font:inherit;color:#f3f8ff;background:#0b1c2c;border:1px solid #425a70;padding:8px 11px;min-height:42px;max-width:100%;border-radius:8px;cursor:pointer}button:hover,button:focus{border-color:var(--green)}button.active,button.primary{background:var(--green);color:#071f25;border-color:transparent;font-weight:650}
#item{flex:1;min-width:min(300px,100%)}figure{margin:0;min-width:0}figcaption{color:var(--muted);padding:7px 0}img{display:block;background:#06101a;max-width:100%;margin:auto;border-radius:6px}#pairs{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px;margin:12px 0}#pairs.phone img{max-height:72vh}small{color:var(--muted)}.accent{font-size:13px;font-weight:600;letter-spacing:1.2px}table{border-collapse:collapse;width:100%;font-size:14px}th,td{padding:10px 5px;border-bottom:1px solid var(--line);text-align:left;overflow-wrap:anywhere}th{color:var(--muted);font-weight:500}.list{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,300px),1fr));gap:8px}.list a,.list button{display:block;text-align:left;background:#102236;border:1px solid var(--line);border-radius:8px;padding:10px 12px;overflow-wrap:anywhere;width:100%;font-size:14px}.list span{color:#ffce93}.list .ok{color:var(--green)}.sources{display:flex;gap:16px;flex-wrap:wrap}#note{overflow-wrap:anywhere}
@media(max-width:760px){body{padding:20px 14px}#pairs{grid-template-columns:1fr}h2{font-size:19px}select,button{font-size:14px}#pairs.phone img{max-height:none}nav{font-size:14px}td,th{font-size:12.5px}.controls{padding:10px;gap:7px}}
</style>"""
viewer="""<div id="pairs"></div><script>
const $=id=>document.getElementById(id);
function show(files,titles){
  $('pairs').replaceChildren(...files.map((f,i)=>{
    const fig=document.createElement('figure'),a=document.createElement('a'),im=document.createElement('img'),cap=document.createElement('figcaption')
    im.src=f;im.alt=cap.textContent=titles[i];a.href=f;a.target='_blank';a.append(im);fig.append(cap,a);return fig
  }))
}
</script>"""
def render_browser(path,heading,desc,frames,default):
    doc=style+f"""<header><a href="../index.html">← 返回 39 份素材总览</a><h1>{heading}</h1><p>{desc}</p></header>
    <div class="controls"><select id="item" aria-label="定位帧号"></select><button id="prev">上一帧</button><button class="primary" id="next">下一帧</button>
    <button id="peak">最大差异</button></div><p id="note"></p>"""+viewer
    doc+='<script>const frames='+json.dumps(frames,ensure_ascii=False)+',initial='+str(default)+';\n'+"""
    for(const f of frames)$('item').add(new Option(f.label+' · 第 '+f.n+' 帧 · '+(f.n/30).toFixed(3)+' 秒',f.n))
    function openFrame(j){
      j=(j+frames.length)%frames.length;$('item').selectedIndex=j;let f=frames[j]
      $('note').textContent=(j+1)+' / '+frames.length+' 组　全画面 RGB 平均绝对差 '+f.mae.toFixed(4)+' / 255'
      show(f.files,['Fari 发布画面','本机原工程','绝对差异'])
    }
    $('prev').onclick=()=>openFrame($('item').selectedIndex-1);$('next').onclick=()=>openFrame($('item').selectedIndex+1)
    $('peak').onclick=()=>openFrame(frames.findIndex(f=>f.mae===Math.max(...frames.map(x=>x.mae))))
    $('item').onchange=()=>openFrame($('item').selectedIndex)
    openFrame(frames.findIndex(f=>f.n===initial))
    </script></html>"""
    if path.parent.name=='captions':
        doc=doc.replace("['Fari 发布画面','本机原工程','绝对差异']","['Fari 发布画面','原工程默认字库','补齐字幕字库']").replace("' 组　全画面 RGB 平均绝对差 '+f.mae.toFixed(4)+' / 255'","' 组　字幕区平均绝对差 '+f.old.toFixed(4)+' → '+f.mae.toFixed(4)+' / 255'")
    path.write_text(doc)
def build():
    auditData=load(root/'audit.json')
    assert auditData['count']==312
    ledger=load(root/'ledger/T001.json')
    assert ledger['passed']==1300 and not ledger['ready']
    frames=[dict(n=r['frame'],mae=r['mae'],label=dict(doc='公报',video='新增原片',existing='既有镜头')[r['kind']],
        files=[f"pairs/{r['frame']:04}-{role}.jpg" for role in ('site','render','diff')]) for r in load(root/'ledger/paired.json')]
    render_browser(root/'ledger/index.html','蜜蜂账本 · 原工程与成片',
        '逐帧运行原脚本，可绘制 1,300 / 1,785 帧。新增的公报 165 帧、左右分屏 9 帧和片尾 1 帧单列。首帧仍缺，原入口未成功启动。下拉菜单跳过缺件帧。'
        ' <a href="T001.json">工程记录</a>　<a href="audit.json">全部时点</a>　<a href="../bees/index.html">原始视频取材</a>',frames,432)
    captionData=load(root/'captions/metrics.json')
    assert len(captionData)==27 and all(q['after']<=q['before'] for q in captionData.values())
    assert sum(q['after']<q['before'] for q in captionData.values())==26
    captionFrames=[dict(n=int(n),mae=row['after'],old=row['before'],label='字幕区',
        files=[n+'-'+k+'.png' for k in ['site','before','after']]) for n,row in captionData.items()]
    render_browser(root/'captions/index.html','蜜蜂账本 · 字幕字形',
        '原字体脚本只读取主脚本的字符。补入时间轴中缺少的 42 个汉字，沿用同版 Noto Sans SC 的 500、900 字重。27 个画面里 26 个更接近成片，片尾 1 个无变化。数值按底部 240 像素重算。'
        ' <a href="metrics.json">前后差异</a>　<a href="fonts.json">字体版本</a>',captionFrames,696)
    fleet=load(root/'fleet/verified.json')
    path=project/'.local/originals39/fleet'
    assert len(fleet['samples'])==7 and sha((path/'465706.webm').read_bytes())==fleet['sourceSHA256']
    expected=load(root/'fleet/provenance.json')['source']
    assert (path/'465706.webm').stat().st_size==expected['size']
    assert sha((path/fleet['asset']).read_bytes())==fleet['video']['sha256']
    # The first response already contained the whole window. Verify that
    # re-cutting it from the final complete archive yielded identical outputs.
    prior=load(root/'fleet/window.json')
    for key in ['video','clips','samples']:assert fleet[key]==prior[key],key
    shots=[]
    for r in fleet['samples']:
        files=[str(r['frame'])+'-'+k+'.png' for k in ('site','local','diff')]
        assert [sha((root/'fleet'/f).read_bytes()) for f in files]==r['hashes']
        shots.append(dict(n=r['frame'],files=files,mae=r['mae'],label='港口舰艇'))
    render_browser(root/'fleet/index.html','纽约的一天 · 港口舰艇',
        '美国海军陆战队公开纪实素材 DVIDS 465706。原工程取第 100 至 200 秒，生成 1080p 无声视频。已核对 7 帧独立镜头，另两组各 30 帧的网格图层不计作整屏。'
        ' <a href="verified.json">复跑记录</a>　<a href="provenance.json">素材来源</a>',shots,430)
    city=load(root/'city/summary.json')
    used={n for q in city['shots'] for n in range(q['start'],q['stop'])}
    assert len(used)==city['compared'] and not used.intersection(r['n'] for r in shots)
    cityCount=len(used)+len(shots)
    count=1300+cityCount+355
    status={'v_rows':('局部','取得分屏末尾连续 9 帧，尚缺开场、近景与分屏前段。'),
       'v_entrance':('局部','取得片尾第 1675 帧，仍缺标题和连续片尾。'),
       'doc_nass':('已补齐','两个独立存档内容一致，原脚本重现 165 帧。'),
       'fw16':('已补齐','100 秒原始取材完成，7 帧港口镜头与两组网格图层已复跑。'),
       'mbn':('局部','原始列车镜头已复跑，尚缺网格画面需要的后段。') if city['mbn'] else ('仍缺','尚未获得完整的列车画面。'),
       'pcm':('仍缺','原作者嵌入页未找到。Commons 现有素材未提供同尺寸独立画面轨。'),
       'empty':('仍缺','原作者播放器未找到，尚缺原片前 51 秒的画面。'),
       'nyim':('仍缺','原播放器需授权，另一个公开嵌入链接失效。'),
       'earth':('仍缺','作者播放器需授权，尚缺时代广场俯拍的连续画面。'),
       'cav':('仍缺','公开作品资料可读，原播放器需授权。')}
    artwork='https://github.com/lemomo-ai/lemo-opuscar/tree/439b98af08b04400f8fd8a8dd19cd773c0c96532/styles/'
    credits=load(root/'city/commons.json')['rows']
    catalog=[]
    rows=list(csv.reader((report/'inputs-needed.csv').read_text(encoding='utf-8-sig').splitlines()))[1:]
    for code,group in cases.items():
        for c in group:
            key=c['key'];no=c['no']
            state,reason=status.get(key,('仍缺','作者仓库、发布附件和公开画廊未发现原图或同版本加工文件。'))
            link='art/index.html'
            author=artwork+rows[no-1][1].split('.')[1]
            source=author+'/demo'
            if code=='T001':
                link='ledger/index.html' if key=='doc_nass' else 'bees/index.html'
                author=ledger['urls'][0] if key=='doc_nass' else load(root/f'bees/{key}-author.json')['url']
                source=ledger['urls'][1] if key=='doc_nass' else rows[no-1][4]
            if code=='T004':
                link='fleet/index.html' if key=='fw16' else 'city/index.html'
                author=credits[key]['authorPage']
                source=credits[key]['commons']
            catalog.append(dict(**c,code=code,status=state,reason=reason,link=link,author=author,source=source))
    assert len(catalog)==39 and city['mbn'] and cityCount==852
    assert sum(c['status']=='已补齐' for c in catalog)==2 and sum(c['status']=='局部' for c in catalog)==3
    save(root/'inputs.json',catalog)
    header=['编号','工程','名称','输入文件或模式','本轮','复核说明','原作者或发布者','来源','工程对照','帧 A','帧 B']
    for name,arr in [('inputs',catalog),('remaining',[c for c in catalog if c['status']!='已补齐'])]:
        table(root/f'{name}.csv',[header]+[[c['no'],c['code'],labels[c['code']],c['name'],c['status'],c['reason'],c['author'],c['source'],c['link'],*c['frames']] for c in arr])
    summary=dict(inputs=len(catalog),fullyRestored=2,remainingInputs=37,projectPaired=count,projectTotal=7395,
        byCode=dict(T001=1300,T004=cityCount,T042=315,T056=16,T057=24),wholeProjectsRestored=0,appPairs=312)
    assert sum(summary['byCode'].values())==count
    save(root/'summary.json',summary)
    print(summary)
    baseline=list(csv.reader((report/'projects-latest.csv').read_text(encoding='utf-8-sig').splitlines()))
    assert len(baseline)==30 and {r[0] for r in baseline[1:] if r[4]=='限定镜头'}==set(cases)
    for r in baseline[1:]:
        if r[0] in cases:
            r[3]='详情 2 帧 × 4 种语言屏宽 × '+str(len(cases[r[0]]))+' 份输入已验'
            if r[0]=='T001':
                r[5:7]=['1,300 / 1,785 帧，新增公报和蜂箱画面。仍缺两条连续源片。','ledger/index.html']
            elif r[0]=='T004':
                r[5:7]=[str(cityCount)+' / 1,560 帧。含舰艇 7 帧，仍缺 6 份完整输入。','index.html']
            else:r[6]='art/pairs/index.html'
        else:r[6]='../'+r[6]
        assert (root/r[6]).is_file() or r[6]=='index.html'
    table(root/'projects.csv',baseline)
    doc=style+f"""<header><b class="accent">CHEAPBUDDY　 /　 本机复核　 /　 2026.12.31</b><h1>5 个演示工程 · 39 份原始素材</h1>
    <p><strong>补齐 2 份，仍缺 37 份完整输入。</strong>五个工程均有可核验片段，仍未整片跑通。网页两侧使用本机登录样例和固定版组件，播放已校验的 Fari 公开无声画面轨。网页可播放与工程可重建分别核验。</p>
    <nav><a href="projects.csv">29 项工程进度</a><a href="inputs.csv">39 项来源明细</a><a href="remaining.csv">37 项缺件</a><a href="screens.csv">312 组网页记录</a><a href="art/index.html">29 张原图追查</a><a href="README.md">复核说明</a></nav></header>
    <section><h2>原工程可绘制的 {count:,} / 7,395 帧</h2><table><thead><tr><th>作品</th><th>可绘制帧</th><th>原工程与成片对照</th></tr></thead>
    <tr><td>T001 蜜蜂账本</td><td>1,300 / 1,785</td><td><a href="ledger/index.html">公报及全部画面</a> · <a href="bees/index.html">蜂箱原片</a> · <a href="captions/index.html">字幕修复</a></td></tr>
    <tr><td>T004 纽约的一天</td><td>{cityCount} / 1,560</td><td><a href="city/index.html">{city['compared']} 帧</a> · <a href="fleet/index.html">另 7 帧舰艇</a></td></tr>
    <tr><td>T042 身后</td><td>315 / 1,386</td><td rowspan="3"><a href="art/pairs/index.html">355 帧逐帧对照</a><br><a href="art/pairs/README.md">快门段差异</a></td></tr>
    <tr><td>T056 一块纸</td><td>16 / 1,224</td></tr><tr><td>T057 KOMA ONE</td><td>24 / 1,440</td></tr></table></section>
    <section id="view"><h2>网页逐屏对照 · 312 组</h2>
    <div class="controls"><select id="item" aria-label="选择原件"></select><select id="layout" aria-label="选择界面">
    <option value="zh-1366">中文 · 桌面</option><option value="zh-390">中文 · 手机</option><option value="en-1366">英文 · 桌面</option><option value="en-390">英文 · 手机</option></select>
    <button id="first">画面 A</button><button id="second">画面 B</button><button id="prev">上一组</button><button id="next" class="primary">下一组</button></div>
    <p id="note"></p><div class="sources"><a id="author">原作者或发布者</a><a id="source">原始来源</a><a id="proof">工程记录</a><a id="ref">同帧原站画面</a></div>"""+viewer+"""
    <p id="metric"></p><small>点击图片可看原尺寸。差异图保留两侧布局、色彩与控件差异。数值仅比较视频中央区域，按 0–255 计。手机为浏览器模拟尺寸。</small></section>
    <h2>按原始素材查看</h2><div class="list" id="all"></div><p>原作 Lemo-Opuscar by Lemomo (LemoLab) · 本机验收专用 · <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a></p>"""
    samples=load(root/'screens.json')
    compact=[[x['no'],x['frame'],x['layout'],x['seconds'],x['gap'],x['files']] for x in samples]
    doc+='<script>const items='+json.dumps(catalog,ensure_ascii=False)+',rows='+json.dumps(compact)+';\n'+"""
    let k=0;
    for(const c of items){
      let title=String(c.no).padStart(2,'0')+' · '+c.code+' · '+c.name
      $('item').add(new Option(title,c.no))
      const btn=document.createElement('button'),s=document.createElement('span')
      s.textContent=c.status+'　';if(c.status==='已补齐')s.className='ok'
      btn.append(s,title);btn.onclick=()=>{$('item').value=c.no;k=0;draw();$('view').scrollIntoView()};$('all').append(btn)
    }
    function draw(){
      const c=items[$('item').selectedIndex],n=c.frames[k],l=$('layout').value
      const row=rows.find(r=>r[0]===c.no&&r[1]===n&&r[2]===l)
      $('pairs').className=l.endsWith('390')?'phone':''
      $('first').className=k===0?'active':'';$('second').className=k===1?'active':''
      $('note').textContent=c.label+' · '+c.status+'　'+c.reason
      $('author').href=c.author;$('proof').href=c.link;$('source').href=c.source
      $('ref').href='frames/'+c.code+'-'+String(n).padStart(4,'0')+'.png'
      show(row[5],['Fari 固定版','CheapBuddy','整屏差异'])
      $('metric').textContent='第 '+n+' 帧  ·  '+row[3].toFixed(3)+' 秒  ·  播放时间戳相符  ·  画面平均绝对差 '+row[4].toFixed(3)
    }
    $('item').value=3;$('item').onchange=()=>{k=0;draw()};$('layout').onchange=draw
    $('first').onclick=()=>{k=0;draw()};$('second').onclick=()=>{k=1;draw()}
    function move(step){const j=($('item').selectedIndex*2+k+step+78)%78;$('item').selectedIndex=Math.floor(j/2);k=j%2;draw()}
    $('prev').onclick=()=>move(-1);$('next').onclick=()=>move(1);draw()
    </script></html>"""
    (root/'index.html').write_text(doc)
if __name__=='__main__':build()
