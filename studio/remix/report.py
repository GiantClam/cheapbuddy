"""Build a self-contained, offline comparison index from the latest complete capture runs."""
from argparse import ArgumentParser
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
import csv
import json
from pathlib import Path
import re

from PIL import Image, ImageChops, ImageStat

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT/'test-results/studio/remix'
PROFILES = {'zh-CN-wide':'中文桌面','zh-CN-mobile':'中文手机','en-wide':'英文桌面','en-mobile':'英文手机'}
ENTRY = {'01-grid':'推荐模板','02-preview':'模板详情','03-frame':'嵌入编辑器','04-share':'分享模板','05-history':'模板作品历史'}
FLOWS = dict(zip(
    '01-login 02-gallery 03-category 04-empty 05-consent 06-one 07-full 08-replaced 09-refresh 10-share-template 11-handoff-template 12-history 13-output 14-share-output 15-watch 16-report 17-reported 18-handoff-output 19-shared 20-revoked 21-deleted 22-empty-history'.split(),
    '登录引导 模板库 分类筛选 搜索无结果 照片授权 上传一张 填满三张 替换照片 刷新恢复 分享模板 模板接收页 作品历史 查看作品 主动分享作品 访客观看 访客举报 举报成功 作品接收页 已分享作品 撤销后访问 删除作品 空历史'.split()
))
FLOWS.update({'13b-report-owner':'作者举报','13c-receipt-owner':'作者举报回执',
              '18-handoff-output':'作者打开分享接力页','18b-guest-handoff':'访客打开分享接力地址'})
FLOWS.update({'23-failed':'制作失败','24-cancelled':'制作取消','25-processing':'正在制作','26-again':'从成片再次编辑'})
NOTES = {
    '23-failed':'独立测试记录。不自动重试，可返回同款编辑器更换照片。',
    '24-cancelled':'本站区分取消和失败，原版均显示生成失败。',
    '25-processing':'处理中的隔离测试记录，仅核对展示和刷新，不是实际制作。',
    '26-again':'已完成作品再次编辑时，本站返回原模板的草稿，不沿用旧任务或自动触发制作。',
    '02-preview':'本站在详情中说明适配条件和逐步核价。',
    '01-login':'两侧共用本地登录引导，不能代表线上登录界面。',
    '05-consent':'本站说明照片仅保存在当前账号，可清空。预览阶段不向生成服务发送照片。',
    '09-refresh':'本站按账号恢复照片，原版会重置选择。',
    '12-history':'本地隔离测试作品。本站增设直接下载、分享、撤销和删除操作。',
    '13-output':'查看成片后检查作品没有公开链接。仅在作者主动分享后创建链接。',
    '14-share-output':'本地分享测试。本站关闭分享奖励。',
    '15-watch':'访客仅可观看已分享成片，无法读取作者照片或草稿。',
    '18-handoff-output':'两侧均由作品作者打开分享接力页。',
    '18b-guest-handoff':'访客打开分享接力地址时，右侧仅显示成片观看页，不提供作者操作。',
    '19-shared':'在本站历史页撤销链接，原版参照侧使用同一测试接口撤销。',
    '20-revoked':'撤销后原链接和视频不可再访问。',
    '21-deleted':'在本站历史页删除作品，原版参照侧使用同一测试接口删除。',
}


def read(path):
    return path.read_text(encoding='utf-8') if path.is_file() else ''


def record(section, profile, key, title, left, right, note='', **details):
    return dict(section=section, profile=profile, key=key, title=title, left=left, right=right,
                left_size='', right_size='', mean_delta=None, slots='', times='', slug='', note=note,
                issues=[], **details)


def collect():
    catalog = json.loads(read(ROOT/'.local/remix/catalog.json'))
    log = read(ROOT/'.local/logs/remix-flow.log').splitlines()
    states = read(ROOT/'.local/logs/remix-history.log').splitlines()
    rows = []
    for folder, section, labels in [('entry','工作台',ENTRY),('flows','操作流程',FLOWS)]:
        names = set(labels)
        for file in (OUT/folder).glob('*/*.jpg'):
            if re.fullmatch('[0-9]{2}[a-z]?-[a-z0-9-]+',file.stem):
                names.add(file.stem)
        for profile in PROFILES:
            tags = [profile+'-'+side for side in ('fari','cb')]
            for name in sorted(names):
                label = labels.get(name,name)
                paths = [f'{folder}/{tag}/{name}.jpg' for tag in tags]
                row = record(section,profile,name,label,*paths,NOTES.get(name,''))
                for tag in tags:
                    if folder == 'entry':
                        lines = read(OUT/folder/tag/'run.txt').splitlines()
                        if lines[-1:] != ['PASS'] or name not in lines:
                            row['issues'].append(tag+' 缺少工作台通过记录')
                    # Flow workers share stdout. Only their final markers and actual
                    # files are reliable, as intermediate prints may interleave.
                    elif name[:2] in ('23','24','25','26'):
                        if tag+' VERIFIED' not in states or tag+' '+name not in states:
                            row['issues'].append(tag+' 缺少历史状态通过记录')
                    elif (tag+' DONE') not in log:
                        row['issues'].append(tag+' 缺少流程完成记录')
                rows.append(row)
    for profile in PROFILES:
        results = {}
        for line in read(OUT/(profile+'.jsonl')).splitlines():
            try:
                item = json.loads(line)
                results[item['id']] = item
            except ValueError:
                raise SystemExit(f'{profile} 截图记录正在写入或损坏，请稍后核对')
        for tpl in catalog:
            key = str(tpl['id'])
            item = results.get(tpl['id'],{})
            a,b = item.get('ref',{}),item.get('cb',{})
            slots = [s['slot_index'] for s in tpl['structure']['character_slots']]
            row = record('同款编辑器',profile,key,a.get('title') or tpl['name'],
                         profile+'/'+key+'-fari.jpg',profile+'/'+key+'-cb.jpg',
                         '本站按分组显示预估或禁用原因，未上传完整照片前不开放报价。两侧各自取帧的目标均为 0.4 秒，允许各自偏差小于 0.07 秒。')
            row.update(slots=','.join(map(str,slots)),slug=tpl['slug'])
            if not (item.get('match') and a.get('title') and a.get('title') == b.get('title')):
                row['issues'].append('缺少有效双帧记录或标题不符')
            reason={'eligible':'可适配，仍需逐步确认','SOURCE_VIDEO_REQUIRED':'缺源视频','SOUNDTRACK_REQUIRED':'需专用配乐','ASSETS_MISSING':'缺参考图','LEGACY_WORKFLOW':'旧工作流不兼容'}.get(b.get('reason'))
            if not reason:row['issues'].append('未确认适配结果')
            row['note']+=' '+str(reason)+'。'
            if not (b.get('disabled') and b.get('reason')):
                row['issues'].append('未确认生成禁用和原因')
            times = []
            for side, frame in [('left',a),('right',b)]:
                t = frame.get('time',-1)
                times.append(str(round(t,3)))
                if not (frame.get('file') == row[side] and frame.get('slots') == slots and frame.get('visible')
                        and frame.get('media') == tpl['slug']+'.mp4' and not frame.get('overflow',True)
                        and not frame.get('errors',1) and abs(t-.4)<.07):
                    row['issues'].append(side+' 截图路径、照片槽、媒体或布局异常')
            row['times']=' / '.join(times)
            rows.append(row)
    for folder,(profile,number,name) in RUNS.items():
        log=read(ROOT/('.local/logs/remix-pairsInt.log' if folder=='integrated' else '.local/logs/remix-pairs.log'))
        for key,title in [('01-estimate','上传完成与全程预估'),('03b-saved','首个步骤结算后保留进度'),('08-play','查看无声成片'),('09-history','已完成与结算信息')]:
            prefix='steps/'+folder+'/'+key
            row=record('适配流程',profile,str(number),name+' · '+title,prefix+'-fari.jpg',prefix+'.jpg',
                       '本机原版组件与本站使用同一组模拟输入和任务。只核对已存在的对应页面。分步制作与核价为本站新增，另见逐步截图。')
            if profile+' PASS '+str(number)+' ' not in log:row['issues'].append('流程未通过')
            rows.append(row)
    return rows


RUNS={
  'zh-CN-wide':('zh-CN-wide',177,'单图'),
  'en-wide':('en-wide',69,'先做尾帧'),
  'zh-CN-mobile':('zh-CN-mobile',225,'三图'),
  'en-mobile':('en-mobile',60,'独立首帧'),
  'integrated':('zh-CN-wide',171,'工作台服务联测')
}


def steps_gallery():
    clips=[('02-quote-1','第一步报价'),('03-result-1','首个步骤结算'),('03c-continue','从历史继续'),('04-quote-2','第二步报价'),
           ('05-result-2','两张关键帧'),('06-quote-3','视频报价'),('07-result-3','成片结算')]
    content=['''<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>适配版 · 分步核价与结算</title>
    <style>body{background:#07111f;color:#e9f4fd;font:15px/1.6 system-ui;max-width:1400px;margin:auto;padding:4vw}
    a{color:#72eabb;text-decoration:none}p{color:#c0d4df}h1{font-size:clamp(22px,4vw,38px)}
    section{display:grid;gap:18px;grid-template-columns:repeat(auto-fit,minmax(min(380px,100%),1fr))}
    section a{background:#102333;padding:15px;border-radius:18px}img{display:block;width:100%;height:auto;max-height:68vh;object-fit:contain;margin-top:12px}
    h2{font-size:19px;margin-top:38px}</style>
    <a href="../index.html">← 回到 800 组对照</a>
    <h1>逐步报价与结算</h1>
    <p>以下 35 张为 CheapBuddy 新增页面状态。分别确认两张关键帧和一段视频，已结算步骤可在作品历史中继续。颜色图案来自本机模拟服务，金额为测试费率。点击图片查看原尺寸。</p>''']
    for folder,(profile,number,name) in RUNS.items():
        content.append(f'<h2>#{number}　{name} · {PROFILES[profile]}</h2><section>')
        for key,title in clips:
            path=folder+'/'+key+'.jpg'
            with Image.open(OUT/'steps'/path) as im:
                assert im.width==(390 if profile.endswith('mobile') else 1366) and max(ImageStat.Stat(im.resize((64,64))).stddev)>2
            content.append(f'<a href="{path}">{title}<img alt="{name} · {title}" src="{path}"></a>')
        content.append('</section>')
    (OUT/'steps/index.html').write_text(''.join(content)+'</html>',encoding='utf-8')


def inspect(row):
    mobile = row['profile'].endswith('mobile')
    width, height = (390,844) if mobile else (1366,880)
    frames=[]
    for key in ('left','right'):
        try:
            with Image.open(OUT/row[key]) as img:
                row[key+'_size']=f'{img.width} × {img.height}'
                if img.width!=width or img.height<height:
                    row['issues'].append(key+' 尺寸异常')
                rgb = img.convert('RGB')
                if max(ImageStat.Stat(rgb.resize((80,80))).stddev)<2:
                    row['issues'].append(key+' 疑似空白')
                frames.append(rgb)
        except (OSError,ValueError):
            row['issues'].append(key+' 缺件或无法解码')
    if len(frames)==2:
        # Full-page captures differ in height. Compare the shared region at original scale.
        row['mean_delta']=round(sum(ImageStat.Stat(ImageChops.difference(*frames)).mean)/3,2)
    return row


HTML = r'''<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>在线同款 · 逐屏对照 | CheapBuddy</title>
<style>
*{box-sizing:border-box}body{margin:auto;background:#07111e;color:#eef5ff;font:15px/1.6 system-ui,sans-serif;max-width:1880px;padding:20px 3vw 48px}
header,nav,footer,.bar,form,figcaption{display:flex;gap:12px;align-items:center;flex-wrap:wrap}
header,.bar,figcaption{justify-content:space-between}header{border-bottom:1px solid #26394e;padding-bottom:15px}
strong,a,.mint{color:#66edb9}a{text-underline-offset:4px}b{font-weight:600}
h1{font-size:clamp(24px,3vw,36px);margin:18px 0 4px}h2{font-size:20px;margin:0;overflow-wrap:anywhere}
p{color:#aec1d6;margin:4px 0 12px}small,footer{font-size:13px;color:#a4bdd5}
button,select,input{border:1px solid #38506c;border-radius:10px;padding:9px 12px;background:#111f32;color:inherit;font:inherit;min-width:0}
form{margin:18px 0 10px}input{flex:1 1 180px}button,select{cursor:pointer}
button:hover,select:hover,:focus-visible{border-color:#63dfaf;outline-color:#63dfaf}
button:disabled{cursor:auto;opacity:.45}#next{background:#63dfaf;color:#061c1d}#pick{max-width:100%;width:100%}
.bar{margin:18px 0 6px}.bar nav{gap:8px}#status{font-variant-numeric:tabular-nums}
#pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}
figure{background:#101d2d;border:1px solid #283a50;border-radius:14px;margin:0;overflow:hidden}
figure+figure{border-color:#287f69}figcaption{padding:10px 14px}figure button{display:flex;width:100%;border:0;padding:0;justify-content:center;cursor:zoom-in}
figure img{display:block;max-width:100%;max-height:70vh;object-fit:contain}
[hidden]{display:none!important}dialog{max-width:97vw;max-height:95vh;padding:0;background:#0e1c2e;border:1px solid #486078;color:#fff;border-radius:14px}
dialog::backdrop{background:#020911ee}dialog img{display:block;cursor:zoom-out}dialog button{position:fixed;right:4vw;top:5vh;background:#0e1c2e}
#result{background:#112740;border-radius:10px;padding:12px 16px;margin-top:14px;font-variant-numeric:tabular-nums}
#result.bad{background:#412629;color:#ffbdb6}#note{color:#e0edf9;margin-top:10px}footer{margin-top:24px;border-top:1px solid #26394e;padding-top:16px}
@media(max-width:650px){body{font-size:14px;padding:14px}form{gap:8px}form select{flex:auto}form input{flex:1 1 100px}form select,form button,form input{padding:9px 8px}#pair{gap:6px}figcaption{font-size:13px;gap:0;padding:6px}figcaption small{width:100%;font-size:12px}h2{font-size:17px}.bar nav{width:100%;justify-content:space-between}}
</style></head><body>
<header><strong>CheapBuddy　/　Studio</strong><nav><a href="comparison.csv" download>下载明细</a><a href="comparison.json">原始指标</a></nav></header>
<h1>在线同款 · 逐屏对照</h1>
<p id="summary"></p>
<p>左侧为本地挂载的 Fari 原版组件，右侧为 CheapBuddy 适配版。两侧使用同一测试服务，登录引导共用页面。未访问生产账号，未生成付费作品。</p>
<form onsubmit="return false">
<select id="scope" aria-label="页面范围"></select><select id="profile" aria-label="语言与设备"></select>
<input id="query" type="search" placeholder="搜索模板编号、名称或操作" aria-label="搜索">
<select id="filter" aria-label="检查结果"><option value="all">全部记录</option><option value="errors">需复查</option><option value="largest">按差值降序</option></select>
<button type="reset">重置</button>
</form>
<select id="pick" aria-label="选择要查看的画面"></select>
<div class="bar"><h2 id="title"></h2><nav><button id="prev">← 上一组</button><b id="status" aria-live="polite"></b><button id="next">下一组 →</button></nav></div>
<section id="detail">
<div id="pair">
<figure><figcaption>Fari · 本地参照<small></small></figcaption><button><img alt="Fari 截图"></button></figure>
<figure><figcaption class="mint">CheapBuddy<small></small></figcaption><button><img alt="CheapBuddy 截图"></button></figure>
</div>
<div id="result"></div><p id="note"></p>
</section>
<p>点击截图查看原尺寸，按左右方向键切换。差值为两图重叠区域 RGB 通道平均绝对差，取值 0 到 255。品牌配色、文案、安全限制与视频时刻均会影响数值，不用它判定功能是否一致。</p>
<p>此页检查配对、尺寸、可解码和非空，并核对工作台、流程及编辑器脚本记录。自动检查不代表人工逐屏签收。测试作品来自本地样例，未对真实制作或扣费做验收。</p>
<footer><a href="steps/index.html">逐步报价与结算截图</a><a href="../../remix/recipes/recipes.csv">161 项适配明细</a><a href="../reference/film-inputs/index.html">档案补测</a><a href="../reference/art-inputs/index.html">原画补测</a>　<a href="../reference/extended-repair/index.html">素材层与导出对照</a><a href="../reference/archive-repair/README.md">原始工程修复记录</a><a href="../../remix/catalog.md">模板目录核对</a></footer>
<dialog id="zoom"><button>关闭 ×</button><img alt="原尺寸截图"></dialog>
<script>
const data=__PAYLOAD__, rows=data.rows, profiles=data.profiles
const el=id=>document.getElementById(id), fields=['scope','profile','query','filter','pick'].map(el)
const [scope,profile,query,filter,pick]=fields
const title=r=>r.section+' · '+profiles[r.profile]+' · '+(r.slug?'#'+r.key:r.key.split('-')[0])+' '+r.title
const sections=Array.from(new Set(rows.map(r=>r.section)))
el('summary').textContent=rows.length+' 组　'+sections.map(s=>s+' '+rows.filter(r=>r.section===s).length).join('　')+'　需复查 '+rows.filter(r=>r.issues.length).length+' 组'
scope.add(new Option('全部页面',''))
for(const s of sections)scope.add(new Option(s,s))
profile.add(new Option('全部语言和设备',''))
for(const [v,label] of Object.entries(profiles))profile.add(new Option(label,v))
let list=[],index=0
function render(i=0){
  index=i
  const r=list[i]
  pick.selectedIndex=i
  el('prev').disabled=!r||i===0
  el('next').disabled=!r||i>=list.length-1
  el('status').textContent=(r?i+1:0)+' / '+list.length
  el('title').textContent=r?title(r):'未找到匹配画面'
  el('detail').hidden=!r
  if(!r)return
  document.querySelectorAll('figure').forEach((f,j)=>{
    const key=j?'right':'left',img=f.querySelector('img')
    f.querySelector('small').textContent=r[key+'_size']||'缺件'
    if(r[key+'_size'])img.src=r[key]
    else img.removeAttribute('src')
  })
  el('note').textContent=r.note
  const status=r.issues.length?r.issues.join(' · '):'截图与记录检查通过'
  el('result').classList.toggle('bad',!!r.issues.length)
  el('result').textContent=status+'　平均差值 '+(r.mean_delta??'—')+(r.slots?'　照片槽 '+r.slots+'　取帧 '+r.times+' 秒':'')
}
function update(event){
  const current=event?.target===profile?list[index]:null
  const term=query.value.trim().toLowerCase()
  list=rows.filter(r=>(!profile.value||profile.value===r.profile)&&(!scope.value||scope.value===r.section)&&
    (filter.value!=='errors'||r.issues.length)&&(title(r)+' '+r.slug+' '+r.key).toLowerCase().includes(term))
  if(filter.value==='largest')list.sort((a,b)=>b.mean_delta-a.mean_delta)
  pick.replaceChildren(...list.map((r,i)=>new Option((r.issues.length?'⚠ ':'')+title(r),String(i))))
  const sameScreen=current?list.findIndex(r=>r.section===current.section&&r.key===current.key):-1
  render(Math.max(0,sameScreen))
}
fields.slice(0,4).forEach(item=>item.oninput=update)
document.querySelector('form').onreset=()=>setTimeout(update,0)
pick.onchange=()=>render(pick.selectedIndex)
el('prev').onclick=()=>render(index-1)
el('next').onclick=()=>render(index+1)
const zoom=el('zoom')
document.onkeydown=e=>{
  if(zoom.open||/INPUT|SELECT/.test(e.target.tagName))return
  if(e.key==='ArrowLeft')el('prev').click()
  if(e.key==='ArrowRight')el('next').click()
}
document.querySelectorAll('figure button').forEach(button=>button.onclick=()=>{
  const img=button.querySelector('img')
  if(!img.hasAttribute('src'))return
  zoom.querySelector('img').src=img.src
  zoom.showModal()
  zoom.scrollTo(0,0)
})
zoom.onclick=()=>zoom.close()
update()
</script></body></html>'''


def check_browser(count):
    """Load every local pair on both viewport widths, without a running server."""
    from playwright.sync_api import sync_playwright
    with sync_playwright() as p:
        browser=p.chromium.launch(channel='chrome',headless=True)
        for width,height in [(1366,880),(390,844)]:
            page=browser.new_page(viewport={'width':width,'height':height})
            page.set_default_timeout(5000)
            errors=[]
            page.on('pageerror',lambda error: errors.append(str(error)))
            page.goto((OUT/'index.html').as_uri())
            page.keyboard.press('ArrowRight')
            assert page.locator('#title').inner_text().endswith('模板详情')
            page.keyboard.press('ArrowLeft')
            page.select_option('#scope','同款编辑器')
            page.select_option('#profile','zh-CN-wide')
            page.fill('#query','第五大道')
            assert page.locator('#pick option').count()
            page.select_option('#profile','zh-CN-mobile')
            assert '#177' in page.locator('#title').inner_text()
            page.locator('figure button').first.click()
            page.wait_for_selector('dialog[open]')
            page.keyboard.press('Escape')
            page.select_option('#filter','errors')
            assert page.locator('#pick option').count()==0
            page.locator('button[type=reset]').click()
            page.wait_for_selector('#pick option',state='attached')
            assert page.locator('#pick option').count()==count
            failed=page.evaluate("""async()=>{
                const bad=[]
                for(let i=0;i<list.length;i++){
                    render(i)
                    try{
                        await Promise.all([...document.querySelectorAll('figure img')].map(im=>im.decode()))
                        if(document.documentElement.scrollWidth>innerWidth)bad.push(i)
                    }catch{bad.push(i)}
                }
                return bad
            }""")
            assert not failed and not errors,(width,failed,errors)
            page.goto((OUT/'steps/index.html').as_uri())
            assert page.locator('img').count()==35
            page.evaluate("Promise.all(Array.from(document.images,i=>i.decode()))")
            assert page.evaluate('document.documentElement.scrollWidth<=innerWidth') and not errors
            print(width,height,count,'pairs rendered and 35 additional states decoded')
            page.close()
        browser.close()


def main():
    parser=ArgumentParser(description=__doc__)
    parser.add_argument('--check-browser',action='store_true',help='Open the offline index in Chrome and verify every pair')
    options=parser.parse_args()
    with ThreadPoolExecutor(max_workers=4) as pool:
        rows=list(pool.map(inspect,collect()))
    steps_gallery()
    payload=json.dumps({'profiles':PROFILES,'rows':rows},ensure_ascii=False,separators=(',',':'))
    (OUT/'comparison.json').write_text(payload,encoding='utf-8')
    (OUT/'index.html').write_text(HTML.replace('__PAYLOAD__',payload.replace('<',r'\u003c')),encoding='utf-8')
    with (OUT/'comparison.csv').open('w',encoding='utf-8-sig',newline='') as f:
        writer=csv.DictWriter(f,fieldnames=rows[0].keys())
        writer.writeheader()
        for row in rows:
            fields={**row,'issues':' / '.join(row['issues'])}
            writer.writerow({k:("'"+v if isinstance(v,str) and v.startswith(('=','+','-','@')) else v) for k,v in fields.items()})
    errors=[row for row in rows if row['issues']]
    print(len(rows),'pairs',dict(Counter(row['section'] for row in rows)),len(errors),'flagged')
    for row in errors[:8]:
        print(row['left'],row['issues'])
    if errors:
        raise SystemExit(1)
    if options.check_browser:
        check_browser(len(rows))


if __name__=='__main__':
    main()
