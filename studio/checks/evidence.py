"""Generate a local-only review index. Fail on duplicate keys or missing evidence."""
import json, csv, re, collections, html
from pathlib import Path
from PIL import Image
root=Path(__file__).resolve().parents[2]
dest=root/'test-results'
studio=dest/'studio'
res=json.loads((studio/'layout-main/index.json').read_text())
from review_data import collect
all_rows,data=collect()
counts=data['byGroup']
assert len(counts)==12 and counts['V01']==48
pairs=sorted(res['pairs'],key=lambda x:x['id'])
assert len(pairs)==len({r['id'] for r in pairs})
groupnotes=[
'导航与登录授权。基准为主站旧入口，新增状态保留上下文对照。',
'项目与会话。核对搜索、记忆、菜单、删除和引用联动。',
'文本、附件、用途与解析失败。逐种供应商能力需单独验证。',
'模型目录与搜索。分组、无权限和额度异常使用模拟线路。',
'消息与作品。包含排队、停止、重试、断线恢复和编辑冲突的本机复测。',
'制作与报价。49 种输入分布于 54 个位置。9 个可用，45 个按本站费率和能力禁用。',
'画布、白模与模板。544 项有本机代码样片。34 个模型模板只计已核实的分步与阻断。',
'工具入口。原版展开制作记录，委派按钮及专项回执已对应。外部授权使用隔离数据。',
'技能目录和订单。含工作台整页和独立组件两种对照。',
'创作者资料、收益与提现。仅隔离账本。',
'审核、退款与双人复核。未连接真实付款渠道。',
'模型、任务、审核、回执与核对。新增入口以相邻原页面为参照。']
paths=['entry/index.html','studio/layout-main/index.html','market/review/index.html']
for rel in paths+['studio/pre-theme/index.html','entry/report.md','bridge/report.md','studio/catalog.json','studio/templates.csv','studio/live/market.json','studio/smoke.log','studio/smoke-after.log','studio/inventory.csv','studio/catalogs.json','studio/live/review.json','studio/target.log','studio/drain.json','entry/home-tests-recovery.log','studio/adapter-tests.log','studio/original.log','studio/ffmpeg.log','market/routes.md']:
    assert (dest/rel).exists(),rel
categories=[
    ('入口与登录',counts['V01'],'screens.html#V01','CheapBuddy 原主站 · 入口上下文'),
    ('对话与工作台',len(pairs),paths[1],'原 Vue 工作台 · 本地服务'),
    ('市场与后台',data['market'],'screens.html#市场与后台','原组件、市场业务与权限反馈'),
    ('对话与制作分支',sum(data['batches'].get(k,0) for k in ('entry/review','entry/delegation','entry/extra','bridge/review','bridge/round3/review','bridge/round3/space','studio/showcase')),'screens.html#分支复测','操作、提案、限制与失败恢复'),
    ('模板打开草稿',data['remixScreens'],'screens.html#V07-D','原版自动发送，本站先确认'),
    ('报价及修改参数',data['modelQuoteScreens'],'context/README.md#制作报价','含首帧和风格参考的区别'),
    ('模板原生详情',data['galleryScreens'],'context/index.html#V07-S001-zh-1366','原版与本站同一模板。含长页分段和草稿'),
    ('工具内试播与要求',data['sampleScreens'],'screens.html#V07-Q','本站新增，含旁白、字幕、定位和下载验证'),
    ('模板逐项选择',data['templateScreens'],'screens.html#V07-T','单独计数，未核准模板成片')]
signals=[]
for r in pairs:
    for side in ['fari','cheapbuddy','diff']:
        with Image.open(studio/'layout-main'/(r['id']+'-'+side+'.png')) as im:
            assert im.width==int(r['id'].split('-')[-1])
            im.verify()
    problems=sum(a['overflow']+a['broken'] for a in r['checks'])
    if problems:signals.append(r['id'])
data['workbenchSignals']=signals
data['newThreadDialog']=sum(r[0].startswith('V02-09') for r in all_rows)
(dest/'review.json').write_text(json.dumps(data,indent=2))
cards=''.join(f'<a class=card href="{href}"><span>{name}</span><b>{n} 组 ↗</b><small>{caption}</small></a>'
              for name,n,href,caption in categories)
notes=''.join(f'<li><a href="screens.html#V{i:02}"><strong>V{i:02}</strong>　{counts["V%02d"%i]} 组</a>　{label}</li>' for i,label in enumerate(groupnotes,1))
links=''.join(f'<a href="{link}">{label} ↗</a>' for link,label in [
    ('studio/outcomes.csv','578 个模板与结果'),('studio/code-delivery/retest/index.html','演示兼容性复查'),('studio/models34/browser/index.html','报价提示与参考图'),('context/README.md','本轮逐屏范围'),('studio/baseline.md','运行环境与复现'),('studio/films/quality.md','样片差异与重拍'),('bridge/rates/by-input.csv','逐项计费对照'),('bridge/round3/README.md','编辑与白模'),('market/segments/README.md','后台复查'),('acceptance.json','验收统计'),('studio/grant-boundary.log','授权边界'),('studio/screens/index.html','更新前工作台'),('studio/model-media/results.json','模型逐项输出'),('studio/media.json','54 项媒体操作'),('studio/deterministic.json','13 项加工'),('studio/model-live.log','模型隔离'),('studio/render-live.log','浏览器渲染'),('studio/worker-film.mp4','渲染样片'),('studio/operations.log','画布 · 预算'),('studio/delegation.log','委派'),('bridge/film-subtitles.mp4','三镜合成含字幕'),('bridge/production.md','制作入口与费用'),('market/next/acceptance.md','结算与权益'),('market/review/index.html','市场修复与复测'),('entry/drill/recovery.log','旧版回滚与文件恢复'),
    ('market/review/coverage.md','市场与结算复查'),('market/extra/index.html','市场追加回执'),('market/next/acceptance.md','授权与结算'),('bridge/production.md','制作与限制'),
    ('entry/extra/report.md','会话异常重测'),('entry/drill/resume.log','回退后续聊'),('studio/frames/manifest.json','双帧与渲染记录'),('studio/smoke-render.log','目标联调'),
    ('entry/home-rerun.log','主站回归'),('studio/target-reopen.log','目标接口回归'),('bridge/review-resume-zh-1366.log','重开后恢复原型号'),('studio/frames/index.html','Science3D 逐帧样片'),('studio/inventory.csv','逐项注册清单'),('studio/catalogs.json','三类账号动态目录'),
    ('studio/live/review.json','运营复核'),('studio/live/review-zh-CN.png','桌面复核页'),('studio/live/review-en.png','窄屏复核页'),
    ('studio/drain.json','排空与恢复'),('studio/canvas-actions.log','画布回归'),('studio/smoke-after.log','迁入后联调'),
    ('entry/live/read.log','跨浏览器续聊'),('entry/live/capacity.log','空间不足'),('entry/recovery/drill.log','旧备份恢复'),
    ('workspace.png','主站内工作台'),('workspace-mobile.png','手机工作台'),('bridge/recovery.md','断线和重登'),('entry/deep/after.log','切换项目复测'),('entry/report.md','入口与留存'),('entry/boundaries/index.md','附件和队列'),('studio/pre-theme/index.html','调整前工作台'),
    ('studio/before-fix/index.html','初轮问题'),('studio/live/market.json','后台权限'),('bridge/report.md','制作账务'),
    ('market/routes.md','市场路由'),('studio/worker-capabilities.json','执行器状态'),('studio/templates.csv','模板清单'),
    ('studio/ffmpeg.log','本地 FFmpeg'),('studio/smoke.log','全栈联调'),('studio/original-media/README.md','原片与工作台复测'),('studio/clip-downloads.json','视频下载核验'),('studio/original.log','工作台最初测试'),('studio/adapter-tests.log','网关回归'),
    ('studio/access.log','会话授权'),('studio/sources.json','来源核验'),('review.json','统计')])
proof=''
for file in sorted((dest/'bridge').glob('*-ui.json')):
    item=json.loads(file.read_text())
    assert item.get('runsBeforeApproval')==0 and item.get('runsAfterApproval')==1
    proof+=f'<li><a href="bridge/{file.name}">{file.stem} ↗</a>　{html.escape(item["model"])} · 批准前 0 单，批准后 1 单</li>'
intro=f"""<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>CheapBuddy · 本地迁移核验</title>
<style>
*{{box-sizing:border-box}}body{{font:15px/1.7 system-ui;background:#07111f;color:#eaf4f5;margin:auto;padding:4vh 4vw;max-width:1280px}}
h1{{font-size:clamp(29px,4vw,42px);letter-spacing:-.04em}}a{{color:#87caff;text-decoration:none}}a:hover{{text-decoration:underline}}
small,p,li{{color:#a9bfce}}.pill,strong,.card b{{color:#50e3a4}}.cards{{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(210px,1fr))}}
.card{{background:#102135;border:1px solid #224158;border-radius:14px;padding:20px;color:#ecf4f5;display:grid;gap:6px}}.card b{{font-size:26px}}
.links{{display:flex;gap:14px;flex-wrap:wrap}}li{{margin:.45em 0}}ul{{list-style:none;padding:0}}select,button{{background:#142a3c;color:#ecf4f5;border:1px solid #335067;border-radius:8px;padding:10px;max-width:100%}}
section{{display:grid;grid-template-columns:1fr 1fr;gap:12px}}img{{display:block;width:100%;max-height:78vh;object-fit:contain;margin:8px auto}}
@media(max-width:700px){{section{{grid-template-columns:1fr}}}}.attention{{color:#ffbd83}}
</style><div class=pill>cheapbuddy.cc　/　本地验收　·　2026-12-31</div>
<h1>对话、制作与技能市场</h1>
<p class=attention>当前 {data['records']-216:,} 组，另存 216 组旧表单。对照图无缺项，原片与模型交付另行核验。</p>
<p><a href="studio/reference/index.html">452 项原版双帧与逐屏复核 ↗</a>　<a href="studio/reference/repair.csv">29 项演示修复明细 ↗</a>　<a href="studio/reference/README.md">首页模板移植范围 ↗</a></p>
<p><a href="studio/outcomes.csv">578 个模板逐项结果 ↗</a>　<a href="context/README.md">逐屏复核说明 ↗</a>　<a href="studio/code-delivery/retest/index.html">演示兼容复测 ↗</a></p>
<p><a href="context/index.html">原 2,555 组逐屏复查 ↗</a>　<a href="context/prior/index.html">其余 4,592 组复查 ↗</a>　<a href="studio/models34/README.md">模型模板 ↗</a>　<a href="studio/code-delivery/checklist.csv">代码模板核对 ↗</a></p>
<p><a href="studio/films/index.html">样片与分步记录 ↗</a>　<a href="scroll.html">工作台滚动分段 ↗</a>　<a href="bridge/rates/README.md">制作费率对账 ↗</a>　<a href="matrix.csv">按规格查证据 ↗</a></p>
<p><a href="screens.html">筛选全部对照画面 ↗</a>　<a href="STATUS.md">查看本次实现范围和已知限制 ↗</a>　<a href="../studio/README.md">本机启动说明 ↗</a></p>
<p>原 2,555 组中 2,408 组补齐对应状态，147 组保留本站新增说明。另列工具栏 2,312 组快捷弹窗。原生详情的 488 个模板在断网的原版提示媒体失败，原图已保留。账号、模型、审核、媒体供应商和支付使用隔离测试条件。没有连接 Fari 生产账号。</p>
<div class=cards>{cards}</div><h2>工作台逐屏查看</h2>
<select id=pick aria-label="选择工作台画面"></select> <button id=prev>上一屏</button> <button id=next>下一屏</button>
<section><a id=left>原版<img id=before></a><a id=right>主站适配<img id=after></a></section>
<p id=detail></p><a id=diff>查看未裁剪的像素差异图 ↗</a>　<a id=old>查看样式调整前的目标页 ↗</a>　<a id=previous>查看上次复测 ↗</a>
<p>目标页去除 Fari 充值横幅，使用 CheapBuddy 顶栏、分组、美元余额及制作配额。深色背景会改变大部分像素，请同时检查功能、金额、状态与排版。主工作台整页溢出和图片异常共 {len(signals)} 项。全部已登记画面中 {data['contextual']} 组使用入口上下文。配对记录受阻 {len(data['blockedInCurrentRun'])} 项，原版操作缺图 {len(data['sourceBlocked'])} 项。12 个委派操作经原版展开后补齐。</p>
<h2>范围与缺口</h2><ul>{notes}</ul><h2>制作请求证据</h2><ul>{proof}</ul>
<h2>其他记录</h2><div class=links>{links}</div>"""
views=[dict(id=r['id'],name=r['name'],ratio=round(r['over32']*100,2),prior=(studio/'pre-poster'/(r['id']+'-cheapbuddy.png')).exists(),old=(studio/'pre-theme'/(r['id']+'-cheapbuddy.png')).exists()) for r in pairs]
script="""<script>const views="""+json.dumps(views,ensure_ascii=False)+""";
const q=id=>document.getElementById(id), select=q('pick');
for(const row of views) select.add(new Option(row.id+'　'+row.name,row.id));
function show(n){select.selectedIndex=(n+views.length)%views.length;const r=views[select.selectedIndex],path='studio/layout-main/'+r.id;
q('before').src=q('left').href=path+'-fari.png';q('after').src=q('right').href=path+'-cheapbuddy.png';
q('diff').href=path+'-diff.png';q('old').hidden=!r.old;q('old').href='studio/pre-theme/'+r.id+'-cheapbuddy.png';
q('previous').hidden=!r.prior;q('previous').href='studio/pre-poster/'+r.id+'-cheapbuddy.png';
const [v,scene,lang,width]=r.id.split('-');
const notes={V02:'新建、搜索和切换保留原区域。主站登录后选择分组，余额改成美元。',V03:'保留原上传入口。格式与数量边界见附件记录。',V04:'按本站组内模型展示。演示使用模拟费率。',V05:'本机模拟回复。文件与制作记录仍由项目管理。',V06:'制作费走本站报价。没有可核实模型与费率时不可派单。',V07:'保留画布和素材。核验本机 49 个原片，8 张推荐卡片逐项复测播放。',V08:'可见目录受账号、项目和运行环境影响。',V09:'技能权益独立于制作费用。审核采用测试回执。'};
q('detail').textContent='测试账号 43 · '+(lang==='zh'?'中文':'英文')+' · '+width+' × '+(width==='390'?844:900)+' · RGB 最大通道差超过 32 的像素占 '+r.ratio+'%。'+notes[v]+' 复拍记录以逐屏清单为准。';
history.replaceState(null,'','#'+r.id)}
q('prev').onclick=()=>show(select.selectedIndex-1);q('next').onclick=()=>show(select.selectedIndex+1);
select.onchange=()=>show(select.selectedIndex);show(Math.max(0,views.findIndex(r=>'#'+r.id===location.hash)))</script></html>"""
(dest/'index.html').write_text(intro+script)
print(data)
