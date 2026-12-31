"""Recheck the entry comparisons, their interaction evidence and every linked image."""
import csv, json, hashlib, re, os, io
from pathlib import Path
from html import escape
from PIL import Image, ImageChops

ROOT=Path(__file__).resolve().parents[2]
BASE=ROOT/'test-results'
OUT=BASE/'context'/'entry'
(OUT/'pages').mkdir(exist_ok=True)
sources={
  'main':'CheapBuddy 89c39b3 · src/SiteLayout.jsx:145–151、src/main.jsx:127–176 → src/SiteLayout.jsx:148、src/main.jsx:128–179、chat/entry.jsx:51–277。行为断言见 chat/verify-entry.py。',
  'rename':'FariStudioChatThreads.vue:38–66 → studio/checks/context-build.mjs:89–108。',
  'forms':'FariStudioQuick.vue:122–126、1705、1748–1797，quickMedia.ts:14–36、374–380 → studio/bridge/production-ui.mjs:15–83、studio/bridge/runtime.mjs。',
  'edit':'FariStudioQuick.vue:1103–1189 → studio/bridge/production-ui.mjs:84–109。隔离模拟见 studio/bridge/fixtures.mjs:140–159。',
  'delegate':'studioActivity.ts:28、42–61，FariStudioActivity.vue:3、24–35，FariStudioDelegation.vue:2–41，.local/runtime/apps/web/src/components/agent/toolMessage.vue:5 → studio/buildTarget.mjs:49–52。委派断言见 studio/checks/delegation_pair.py。',
  'space':'.local/runtime/apps/web/src/pages/home/pages/trumanMap/sceneProject.vue:127–134，.local/runtime/apps/server/src/routes/nodes/get.ts:97、files.ts:14 → studio/bridge/production-ui.mjs:133–138。'
}
style="""<!doctype html><html lang=zh-CN><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1">
<style>body{font:15px/1.7 system-ui;background:#0c1220;color:#e9eef8;margin:3%}a{color:#9bccff}small{color:#aebed3}
section{display:flex;gap:16px;flex-wrap:wrap}figure{margin:4px 0;flex:1;min-width:min(295px,100%)}img{display:block;max-width:100%;margin-top:.4em}
pre{white-space:pre-wrap;overflow-wrap:anywhere;padding:16px;background:#151e2c;border-radius:8px}article{max-width:1800px;margin:auto}p{max-width:100ch}h2{margin-top:2em}</style><article>"""
def relative(p):return os.path.relpath(p,BASE)
def link(p,label):return '<a href="../../../'+escape(relative(p))+'">'+escape(label)+'</a>'
def picture(p,label):
    return '<figure>'+link(p,label)+'<a href="../../../'+escape(relative(p))+'"><img loading="lazy" alt="'+escape(label)+'" src="../../../'+escape(relative(p))+'"></a></figure>'
def read(p):return json.loads(p.read_text())
def triplet(folder,id,ext='png'):return [folder/(id+'-'+tag+'.'+ext) for tag in ('fari','cheapbuddy','diff')]
def validate(paths,combined=False,scroll=False):
    a,b,c=[Image.open(p) for p in paths]
    assert a.size==b.size,(paths,a.size,b.size)
    a,b=a.convert('RGB'),b.convert('RGB')
    assert a.getbbox() and b.getbbox()
    if combined:
        w,h=a.size
        c=c.convert('RGB')
        assert c.size==(2*w+4,h)
        assert not ImageChops.difference(a,c.crop((0,0,w,h))).getbbox()
        assert not ImageChops.difference(b,c.crop((w+4,0,2*w+4,h))).getbbox()
    else:
        assert a.size==c.size
        r,g,y=ImageChops.difference(a,b).split()
        delta=ImageChops.lighter(r,ImageChops.lighter(g,y))
        if scroll:
            jpg=io.BytesIO()
            delta.save(jpg,format='JPEG',quality=85)
            delta=Image.open(jpg)
        assert not ImageChops.difference(delta,c.convert('L')).getbbox()
    return a.size
rows=[]
segments=0
previous={row['画面编号']:row for row in csv.DictReader((BASE/'screens.csv').open(encoding='utf-8-sig'))}
def add(id,part,kind,images,reason,proof,info,links,extras=''):
    global segments
    prior=previous[id]
    size=validate(images,combined=part=='main')
    assert size==tuple(int(i) for i in re.findall('[0-9]+',prior['视口'])),(id,size,prior['视口'])
    title=('同态复拍 · 无版本号清单' if part=='space' else '同态复拍') if kind=='direct' else '本站新增 · 入口参照'
    details=OUT/'pages'/(id+'.html')
    row=dict(id=id,status=kind,images=list(map(relative,images)),reason=reason,proof=relative(details))
    rows.append(row)
    html=style+'<title>'+id+' '+title+'</title><a href="../index.html">返回 120 组目录</a><h1>'+id+' · '+escape(prior['画面'])+'</h1>'
    html+='<small>'+escape(prior['语言']+' · '+prior['视口']+' · '+prior['角色']+' · '+title)+'</small><p>'+escape(reason)+'</p>'
    html+='<section>'+picture(images[0],'原 CheapBuddy' if part=='main' else '原 Fari 界面')+picture(images[1],'本站当前界面')+'</section>'
    html+='<p>'+link(images[2],'左右并排原图' if part=='main' else '最大通道绝对差，黑色表示无变化')+'</p>'
    html+='<h2>验证记录</h2><p>'+escape(proof)+'</p><p>'+'　'.join(link(p,name) for p,name in links)+'</p>'+extras
    html+='<pre>'+escape(json.dumps(info,ensure_ascii=False,indent=2))+'</pre>'
    html+='<h2>定位</h2><p>'+escape(prior['源码基线'])+'</p><p>'+escape(sources[part])+'</p>'
    if part!='main':html+='<p>Fari UI 源码相对 studio/fari/services/web/toonflow/deploy/modes/ui/。浏览器操作见 studio/checks/recapture_entry_states.py。</p>'
    old=[(BASE/prior[k],k) for k in ('参照','目标','对照或像素差') if prior.get(k)]
    if old:html+='<p>原始索引所指图　'+'　'.join(link(p,k) for p,k in old if p.is_file())+'</p>'
    for n,seg in enumerate(info.get('audit',{}).get('segments',[]),1):
        imgs=triplet(images[0].parent,seg['file'],'jpg')
        validate(imgs,scroll=True)
        segments+=1
        html+='<h2>滚动分段 '+str(n)+'</h2><section>'+picture(imgs[0],'原版')+picture(imgs[1],'本站')+'</section>'+link(imgs[2],'分段差异')
    details.write_text(html+'</article></html>')

assert '48 comparisons complete' in (OUT/'login.log').read_text()
tests=(ROOT/'chat/verify-entry.py').read_text().splitlines()
for lang in ['zh','en']:
  for width in [1366,390]:
    case=f'{lang}-{width}'
    main=OUT/'main'
    for i,line in enumerate(tests,1):
        match=re.search("snapshot\\(page, stem, '([^']+)', '([^']+)', '([^']+)'\\)",line)
        if not match:continue
        state,source,msg=match.groups()
        prefix='V01-'+case+'-'
        uid=prefix+state
        paths=[main/(prefix+'before-'+source+'.png'),main/(uid+'.png'),main/(uid+'-compare.png')]
        same=state==source
        msg=('原主站和本地工作树复拍相同入口状态。' if same else '原主站无此聊天流程，登录框仅供入口参考。')+msg
        add(uid,'main','direct' if same else 'extension',paths,msg,'独立本地站点，使用模拟登录与授权。确认无横向溢出并核对并排图两侧像素。',dict(operation=state,reference=source,sourceLine=i,assertions='chat/verify-entry.py:85–196'),[(OUT/'login.log','运行日志'),(main/'index.html','主站复拍总览'),(ROOT/'chat/verify-entry.py','登录流程与断言')])
    for part,count in [('rename',1),('forms',5),('edit',6),('delegate',4),('space',2)]:
        folder=OUT/part/case
        log=OUT/f'{part}-{case}.log'
        assert 'Screen comparison finished 0' in log.read_text()
        data=read(folder/'index.json')
        assert not data['blocked'] and len(data['pairs'])==count
        audits=read(folder/'audit.json')
        for idx,pair in enumerate(data['pairs']):
            uid=pair['id']
            a=audits[uid]
            assert not a['target']['clipped'] and not a['target']['unnamed']
            assert pair['segments']==len(a['segments'])
            assert not any(s.get('detached') for s in a['segments'])
            for side,axis in enumerate(['reference','target']):
                for panel,box in enumerate(a[axis]['list']):
                    offsets=[s['panels'][side][1] for s in a['segments'] if s['panels'][side][0]==panel]
                    assert offsets[0]==0 and offsets[-1]==box['limit']
                    assert all(0<y-x<=box['step'] for x,y in zip(offsets,offsets[1:]))
            assert all(not c['overflow'] and not c['broken'] for c in pair['checks'])
            kind='extension' if part=='rename' or (part=='forms' and not uid.startswith('V06-89-')) else 'direct'
            msg=pair['proof']
            events=data['events']
            extras=''
            links=[(log,'运行日志'),(folder/'index.json','测量与行为记录'),(folder/'audit.json','控件与滚动检查'),(ROOT/'studio/checks/recapture_entry_states.py','复拍程序')]
            if part=='space':
                assert events[0]['originalVersionRejected'] and events[1]['sha256']==events[2]['sha256']
                assert all(e['readAfterReopen'] and e['workspaceDownload'] and e['zip'] for e in events[1:])
                extras='<p>本地测试拦截原版的 /api/nodes/get，仅移除 trumanMap 的 &amp;v 参数，模拟源码支持的无版本号清单。两个地址的插件内容 SHA-256 相同，目标侧保留带版本号响应。</p>'+picture(folder/'version-rejected.png','原版使用默认清单时失败的现场')
            elif part=='edit':
                events=events[idx//3*3:idx//3*3+3]
                first,mid,end=events
                assert mid['bothGenerating'] and end['edits']==2 and end['isolated']
                assert len(first['submissions'])==2
                assert len({e['sha256'] for e in first['submissions']})==1
                for side,e in zip(['fari','cheapbuddy'],first['submissions']):
                    img=folder/(e['model']+'-'+side+'.png')
                    assert e['response']==200 and e['size']==[1024,1024] and hashlib.sha256(img.read_bytes()).hexdigest()==e['sha256']
                    links.append((img,side+' 下载结果'))
                msg=pair['name']+'，'+('单参考图。' if idx<3 else '双参考图。')+msg+'隔离上游，原版显示积分，本站按媒体钱包展示。'
                if idx%3==1:
                    extras='<p>早期运行时两端返回速度不同，本次在模拟供应商受理后同步等待回包。'+'、'.join(link(p,k) for p,k in zip(triplet(OUT/'edit-before'/case,uid),('早期参照','早期目标','早期差异')) if p.exists())+'</p>'
            else:
                events=[events[idx]]
                event=events[0]
                if part=='forms' and 'methods' in event:
                    msg+=f"本地分组 {event['category']} 共 {len(event['methods'])} 种输入，{sum(m[1] for m in event['methods'])} 种可用。"
                elif part=='delegate':
                    assert event['key']==uid[:6] and event['expanded'] and event['collapsedButtons']==0
                    assert event['expandedButtons']==(0 if uid.startswith('V08-17') else 2)
                    msg='在原版真实点击制作记录展开按钮，本站直接展示委派卡片。'+msg
                elif part=='rename':
                    assert event['denied81'] and event['persistedAfterReload']
                    msg+='81 字被拒，保存后刷新仍保留新名称。'
            add(uid,part,kind,triplet(folder,uid),msg,'本机隔离服务和浏览器。两侧尺寸相同，差异图已按像素重算验证。分段详见下方。',dict(pair=pair,events=events,audit=a),links,extras)

rows.sort(key=lambda r:r['id'])
assert len(rows)==len({r['id'] for r in rows})==120
summary=dict(total=len(rows),direct=sum(r['status']=='direct' for r in rows),extension=sum(r['status']=='extension' for r in rows),compatible=sum(r['id'].startswith('V07-') for r in rows),segments=segments)
assert summary['direct']==68 and summary['extension']==52
for name,data in [('rows',rows),('summary',summary)]:
    (OUT/f'{name}.json').write_text(json.dumps(data,ensure_ascii=False,indent=2)+'\n')
header='<title>入口复拍 120 组</title><h1>入口、制作与委派 · 120 组</h1><p>双语，桌面与手机。68 组同态复拍，含 8 组采用无版本号节点清单的原版白模。52 组只在本站新增，保留入口参照并附实际操作。累计 '+str(segments)+' 组附加滚动分段。本地隔离账号与模拟上游，不代表生产费率或实际供应商验收。</p>'
overview=OUT/'overview'
overview.mkdir(exist_ok=True)
for lang in ['zh','en']:
    for w in [1366,390]:
        case=lang+'-'+str(w)
        matching=sorted([r for r in rows if case in r['id']],key=lambda r:(r['id'][:3],r['id'] if r['id'].startswith('V01') else int(r['id'].split('-')[1])))
        assert len(matching)==30
        header+='<div>'+case+'　'
        for i in range(3):
            out=overview/(case+'-'+str(i)+'.html')
            thumb='<h1>原版在左，本站在右</h1><a href="../index.html">返回目录</a><section>'
            for item in matching[i*10:i*10+10]:
                thumb+='<div style="width:100%;max-width:'+('850px' if w==1366 else '378px')+'"><a href="../../../'+item['proof']+'">'+item['id']+' · '+('同态' if item['status']=='direct' else '新增')+'</a><div style="display:flex;gap:1%">'+''.join('<a style="width:49.5%" href="../../../'+img+'"><img src="../../../'+img+'"></a>' for img in item['images'][:2])+'</div></div>'
            out.write_text(style+'<title>'+case+' · '+str(i+1)+'</title>'+thumb+'</section></article></html>')
            header+='<a href="overview/'+out.name+'">第 '+str(i*10+1)+'–'+str(i*10+10)+' 组</a>　'
        header+='</div>'
(OUT/'index.html').write_text(style+header+''.join('<p><a href="pages/'+r['id']+'.html">'+r['id']+'</a> · '+('同态' if r['status']=='direct' else '新增')+' · '+escape(r['reason'])+'</p>' for r in rows)+'</article></html>')
print(summary)
