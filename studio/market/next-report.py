"""Build a portable evidence index, checking real receipts, successful routes and all pairs."""
from pathlib import Path
from html import escape as esc
from PIL import Image,ImageChops
from playwright.sync_api import sync_playwright
import re,json,hashlib
from collections import Counter
root=Path(__file__).resolve().parents[2]
out=root/'test-results/market/next'
def read(name):return json.loads((out/name).read_text())
previous=read('../report.json')
older={row['id']:row for row in previous['items']}
def passes(log):
    data=(out/log).read_text()
    assert '\nPASS\n' in data and not re.search('^--- (FAIL|SKIP):',data,re.M),log
    return re.findall(r'^--- PASS: (\w+)',data,re.M)
tests=passes('check.log')
assert len(tests)>=19 and passes('quotes.log')==['TestScreens']
calls=(out/'check.log').read_text().splitlines()
for k,n in [('receipt',4),('access',56),('models',24)]:assert 'CONTROL VIEWS '+k+' '+str(n) in calls
routes=[]
for source in previous['routes']:
    item={k:source[k] for k in ('method','url','handler','code')}
    actual=[]
    rx=r'^\s+\w+.go:\d+: -?\d+ (\w+) ([^\s?]+)(?:\?\S+)? \[(\d+)\]' if item['code'][0]=='K' else r'^WORKSPACE \d+ (\w+) (\S+) (\d+)'
    for num,line in enumerate(calls,1):
        m=re.match(rx,line)
        if m and m[1]==item['method'] and re.fullmatch(re.sub(r':\w+',r'[^/]+',item['url']),m[2]):
            actual.append((num,int(m[3])))
    assert any(200<=status<300 for _,status in actual),item
    routes.append(dict(item,statuses=sorted({v for n,v in actual}),lines=[n for n,v in actual]))
assert len(routes)==35
table=['# 技能市场网关及工作台接口复测','','按原路由表逐项匹配 [check.log](check.log) 的成功状态码。K 接口前缀为 /api/v1，R 接口前缀为 /api/faristudio。K07 和 K08 只接受内部工作台服务调用。状态码包含测试触发的失败场景。','',
       '| 编号 | 方法 | 路径 | 处理入口 | 实测状态码 | 日志行号 |','|---|---|---|---|---|---|']
for row in routes:
    table.append('| {code} | {method} | @@@{url}@@@ | @@@{handler}@@@ | {statuses} | {lines} |'.replace('@@@',chr(96)).format(**{k:', '.join(map(str,v)) if isinstance(v,list) else v for k,v in row.items()}))
(out/'routes.md').write_text('\n'.join(table)+'\n')
life=read('lifecycle.json')
trail=[read('media-'+k+'.json') for k in ['settle','frozen','refunded']]
assert life['reconciled'] and life['simulation'] and life['firstDelivered'] and life['freeVersion']>life['paidVersion']
assert life['grossMinor']==life['refundedMinor']+life['paidNetMinor']
assert [r['dispatches'] for r in trail]==[1,0,0]
assert all(r['receipt']==trail[0]['receipt'] and r['totalReceipts']==1 and r['marketOrder']==str(life['paidOrder']) and r['listing']==life['listing'] for r in trail)
assert trail[0]['receipt']['request'] in '\n'.join(calls)
assert len(read('controls.json'))>=7
(out/'diff').mkdir(exist_ok=True)
def metadata(path):
    with Image.open(path) as im:
        size=im.size
        im.verify()
    return dict(path=('../' if not path.is_relative_to(out) else '')+path.relative_to(out if path.is_relative_to(out) else out.parent).as_posix(),size=size,sha256=hashlib.sha256(path.read_bytes()).hexdigest())
def compare(source,target,name):
    with Image.open(source) as a,Image.open(target) as b:
        dim=max(a.width,b.width),max(a.height,b.height)
        def sized(image):
            base=Image.new('RGB',dim,(0,0,0))
            base.paste(image,(0,0));return base
        rgb=ImageChops.difference(sized(a),sized(b)).split()
        mask=ImageChops.lighter(ImageChops.lighter(*rgb[:2]),rgb[2]).point([0]*32+[255]*224)
        count=mask.histogram()[255]
        path=out/'diff'/(name+'.png')
        chart=mask.convert('P');chart.putpalette([10,20,36]+[0]*762+[80,227,164]);chart.save(path)
        return dict(changedPixels=count,totalPixels=dim[0]*dim[1],percent=round(100*count/(dim[0]*dim[1]),2),mask=metadata(path))
notes={11:'免费获取明确不扣分。制作费用和缺口待选择具体工具后核算。',12:'解锁使用合格测试批次，分开显示作者估算。本站余额与会员权益尚未映射。',14:'可购解锁缺口保留，充值入口改为订单入口，测试补足建议不会触发真实购买。',
22:'只作用于指定本站账号和分组。缺少有效参数时按钮不可用。',23:'确认弹窗列出账号、分组和操作原因。',24:'撤销后显示影响范围和生效版本，其他账号、其他分组保持原权限。',25:'恢复本机关卡后仍需有效的本站账号、分组和密钥。',
26:'操作前展示新任务接收状态并说明在途任务处理方式。',27:'全局操作显示影响范围，确认前不改变权限。',28:'暂停新请求，在途订单仍可核对。',29:'恢复接收新任务，并显示最新版本。',
30:'审核反馈只显示反馈号前缀、阶段、素材类型和结果。',31:'确认或待复查需要明确操作，不会代用户修改输入。',32:'处理结果可查，复查不自动派单。',33:'操作人、原因、对象和版本倒序列出。只展示最近 100 项，当前开关读取完整历史。',
34:'原任务页仅作位置参照。制作回执增加技能订单号，退款后原制作流水仍为 1 笔。',35:'并发提交旧版本返回 409，操作员得到刷新提示。',36:'刷新取得新的版本，保留账号和分组，清除旧提示。',
37:'原模型中心筛选和行操作。修复 390 像素窄屏工具栏横向溢出。',38:'复用模型配置抽屉。价格快照仅供本机核对。',39:'熔断提醒写明对新请求生效，在途制作保留原单。',40:'提交熔断后验证模型行显示恢复操作。',41:'提示恢复仍受分组和密钥权限约束。',42:'回滚前说明本机策略范围与历史费用边界，提交后重新读取并检查原模型已恢复。'}
items=[]
for folder,n in [('quotes',12),('models',24),('access',56),('receipt',4)]:
    rows=read(folder+'/index.json')['items'] if folder=='quotes' else read(folder+'/items.json')
    assert len(rows)==n
    for row in rows:
        key=row['id'];step=int(key[4:6]);w=int(key.rsplit('-',1)[1]);locale=row['locale']
        assert key.endswith('-'+locale+'-'+str(w))
        source,target,pair=[out/folder/row[k] for k in ('source','target','pair')]
        direct=folder in ('quotes','models')
        before=source;label='原组件'
        if folder=='quotes':
            before=out.parent/older[key]['target']['path'];label='首轮主站版'
        if folder=='receipt':
            before=out.parent/older[key.replace('V12-34','V12-19')]['target']['path'];label='首轮制作回执'
        if folder=='access':
            prev={23:22,24:22,25:24,27:26,28:26,29:28,31:30,32:30,33:22,35:25,36:35}.get(step)
            label='原入口上下文'
            if prev:
                label='V12-'+str(prev);before=out/folder/(key.replace('V12-'+str(step),label)+'.png')
        files=dict(source=metadata(source),target=metadata(target),pair=metadata(pair),before=metadata(before))
        assert files['target']['size'][0]==w,(key,files['target']['size'])
        assert files['pair']['size'][0]==files['source']['size'][0]+w+2
        path='/chat/?listingId=skills' if folder=='quotes' else '/chat/api/market/admin/operations?view='+dict(models='model-center',receipt='receipts',access='controls')[folder]
        if step==42:path+='&tab=revisions'
        items.append(dict(id=key,lang=locale,viewport=[w,844 if w==390 else 1000],step=row['step'],note=notes[step],role='buyer' if folder=='quotes' else 'operator',group=folder,contextOnly=not direct,path=path,browser=row['browser'],comparison=label,**files,difference=compare(before,target,key)))
assert len({r['id'] for r in items})==96
for code in notes:assert sum(int(r['id'][4:6])==code for r in items)==4
summary=dict(upstream=previous['upstream'],records=len(items),groups=dict(Counter(r['group'] for r in items)),sourceScreens=len({r['source']['path'] for r in items}),targetScreens=len({r['target']['path'] for r in items}),contextPairs=sum(r['contextOnly'] for r in items),distinctMasks=sum(r['difference']['changedPixels']>0 for r in items),approved=0,tests=tests,routes=routes,items=items)
(out/'report.json').write_text(json.dumps(summary,indent=2,ensure_ascii=False))
print({k:v for k,v in summary.items() if k not in ('tests','routes','items')})
def a(href,text):
    return '<a href="'+esc(href)+'">'+esc(text)+'</a>'
html=['''<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>技能交易与运营复查 · CheapBuddy</title>
<style>
:root{color-scheme:dark}*{box-sizing:border-box}
body{margin:0 auto;padding:2rem 4vw 8rem;max-width:1620px;background:#07111f;color:#e8f1fb;font:15px/1.65 -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif}
h1{font-size:clamp(1.5rem,3.8vw,2.55rem);margin:.4em 0}h2{margin:2.2rem 0 1rem;scroll-margin-top:110px}
h3{font-size:1.04rem;margin:.2rem 0 .8rem}a,small{color:#50e3a4}a{margin-right:1em;text-decoration-thickness:1px;text-underline-offset:.24em}
p{color:#bfcfe0;max-width:86ch}small{font:13px/1.5 ui-monospace,monospace;overflow-wrap:anywhere}
nav{position:sticky;z-index:2;top:0;background:#07111ffa;border-block:1px solid #2c4661;margin-top:1.6rem;padding:.7rem 0;display:flex;gap:.55rem;flex-wrap:wrap;align-items:center}
button,select{padding:.46rem;background:#102338;border:1px solid #425a76;border-radius:8px;color:#f3f8ff;font-size:.94rem}
main{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(445px,100%),1fr));gap:1rem}
article{padding:1rem;border:1px solid #294259;border-radius:15px;background:#0b1a2c;min-width:0;scroll-margin-top:140px}
article img{width:100%;height:260px;object-fit:contain;object-position:top;background:#07111f;border-radius:7px}
article p{margin:.55rem 0}.lead{display:flex;gap:.9rem;flex-wrap:wrap}.lead span{padding:.55rem 1rem;background:#102338;border-radius:8px}strong{color:#65ebb2}
@media(max-width:680px){nav{position:static}article img{height:200px}}[hidden]{display:none}
</style><small>CHEAPBUDDY · 本地模拟 · V09 / V12</small>
<h1>技能交易与运营复查</h1>
<div class="lead"><span><strong>19</strong> 项集成测试</span><span><strong>35</strong> 个市场与工作台方法</span><span><strong>96</strong> 组对照</span><span><strong>4</strong> 种语言及视口组合</span></div>
<p>同一技能两笔测试购买合计 40 美元。一单获第一次交付，随后争议、冻结并退款 20 美元。另一单成熟后由不同管理员制单和复核，模拟结算 20 美元。免费版本发布后第三位买家获取，技能订单与制作账单分别可查。</p>
<p>模拟 GPT Image 制作共生成一笔 0.001 美元回执。反复确认、冻结和退款均未增加制作流水。本站真实余额和会员权益未转换为技能可购额。没有真实扣款、放款或云审核。</p>''']
html.append('<p>'+''.join(a(h,t) for h,t in [('acceptance.md','验收与边界'),('routes.md','35 个方法'),('check.log','集成日志'),('quotes.log','报价复查'),('controls.json','授权和审核'),('lifecycle.json','技能账务'),('media-settle.json','制作结算'),('media-frozen.json','冻结'),('media-refunded.json','退款'),('report.json','元数据与摘要'),('../index.html','首轮 268 组')])+'</p>')
html.append(f'''<p>简中及英文，1440 × 1000 和 390 × 844，上海时区，1 倍缩放。运行中的隔离宿主使用原组件、合成数据和一次性本机数据库。36 组逐屏对照原组件，60 组新增运营功能借原任务、审核或审计入口作参照。共 {summary['sourceScreens']} 张不同源图和 {summary['targetScreens']} 张目标图，另附并排图和差异遮罩。原控制台部分硬编码中文沿用。</p>
<p>差异遮罩以左上角对齐，尺寸不足以黑色补足。任一颜色通道相差至少 32 计为变化。下方每组给出实际比较对象，{summary['distinctMasks']} 组检测到变化。时间、编号、滚动位置、主题和内容变化都会影响比率。此比率只用于定位差异，未作视觉验收打分。</p>''')
html.append('<p>已修正模型中心 390 像素宽屏幕上操作栏撑宽整页到 669 像素的问题。'+a('corrections/model-overflow.png','修复前')+a('models/V12-37-zh-CN-390.png','修复后')+'</p>')
names=dict(quotes='技能报价',models='模型操作',access='运行控制',receipt='制作回执')
html.append('<nav>'+''.join(a('#'+k,v+' '+str(summary['groups'][k])) for k,v in names.items())+'''<select aria-label="语言" id="lang"><option value="">所有语言</option><option>zh-CN</option><option>en</option></select><select aria-label="视口" id="width"><option value="">所有视口</option><option>390</option><option>1440</option></select><select aria-label="图像" id="show"><option value="pair">并排对照</option><option value="target">仅主站版</option><option value="diff">差异遮罩</option><option value="before">差异参照</option></select><span id="count">96 组</span></nav>''')
for section,title in names.items():
    html.append('<h2 id="'+section+'">'+title+'</h2><main>')
    for row in sorted([r for r in items if r['group']==section],key=lambda x:(x['id'][4:6],x['lang']!='zh-CN',-x['viewport'][0])):
        path=row['difference']['mask']['path'];target=row['target']['path'];source=row['source']['path']
        pair=row['pair']['path'];before=row['before']['path'];pct=row['difference']['percent']
        source_type='原入口参照' if row['contextOnly'] else '原版组件'
        html.append(f'''<article id="{row['id']}" data-lang="{row['lang']}" data-width="{row['viewport'][0]}"><small>{row['id']} · {source_type}</small><h3>{esc(row['step'])}</h3><a href="{pair}" class="shot"><img loading="lazy" data-pair="{pair}" data-diff="{path}" data-target="{target}" data-before="{before}" src="{pair}" alt="{esc(row['step'])}"></a><p>{a(source,source_type)}{a(target,'主站版')}{a(pair,'并排图')}{a(before,'差异参照')}{a(path,'差异图')}</p>
<p>{esc(row['note'])}</p><p>当前画面与{row['comparison']}比较，{pct:.2f}% 像素变化。</p><small>{esc(row['path'])}</small></article>''')
    html.append('</main>')
html.append('''<script>
const find=(id)=>document.querySelector('#'+id)
function update(){
 let count=0
 for (const card of document.querySelectorAll('article')){
   const visible=['width','lang'].every(k=>!find(k).value||card.dataset[k]===find(k).value)
   card.hidden=!visible
   if(!visible)continue
   count++
   const img=card.querySelector('img')
   img.src=img.dataset[find('show').value]
   img.parentNode.href=img.src
 }
 find('count').textContent=count+' 组'
}
document.querySelectorAll('select').forEach(s=>s.onchange=update)
</script></html>''')
(out/'index.html').write_text('\n'.join(html))
with sync_playwright() as pw:
    b=pw.chromium.launch(channel='chrome',headless=True)
    try:
        page=b.new_page(viewport={'width':390,'height':844})
        page.route('**/*',lambda r:r.continue_() if r.request.url.startswith('file:') else r.abort())
        page.goto((out/'index.html').as_uri(),wait_until='domcontentloaded')
        assert page.locator('article').count()==len(items)
        assert not page.evaluate('document.documentElement.scrollWidth>innerWidth')
        for name in page.locator('a').evaluate_all('(nodes)=>nodes.map(n=>n.getAttribute("href"))'):
            if not name.startswith('#'):assert (out/name).is_file(),name
        page.locator('#lang').select_option('zh-CN');page.locator('#width').select_option('390')
        page.locator('#show').select_option('diff')
        assert page.locator('article:visible').count()==24
        assert 'diff/' in page.locator('article:visible img').first.get_attribute('src')
        print('Verified 96 image groups, 24 narrow zh-CN groups, local links and filters')
    finally:b.close()
