"""Check the authorized target catalog, pinned inventory and independent local delivery evidence."""
import re, json, csv
from pathlib import Path
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[2]
out=root/'test-results/studio'
source=(root.parent/'openspec/changes/add-fari-text-chat/input/templates.md').read_text()
expected=dict(re.findall(r'^\| (T\d{3}) \| `([^`]+)`',source,re.M))
assert len(set(expected.values()))==len(expected)==578
with sync_playwright() as pw:
    ctx=pw.request.new_context(timeout=10000,max_redirects=0)
    origin="http://127.0.0.1:4780"
    res=ctx.post(origin+'/api/v1/auth/login',data=dict(email="tester2@example.invalid",password="local-demo"))
    assert res.ok
    headers={'Origin':origin,'Authorization':'Bearer '+res.json()['data']['access_token']}
    assert ctx.post(origin+'/chat/api/session',headers=headers,data={}).ok
    assert ctx.post(origin+'/chat/api/group',headers=headers,data={'groupId':1,'keyId':2}).ok
    url='http://127.0.0.1:4782/api/faristudio/chatTools'
    guest=pw.request.new_context(timeout=10000,max_redirects=0)
    assert guest.get(url).status==401
    guest.dispose()
    reply=ctx.get(url,headers={'x-toonflow-workspace':'1'})
    assert reply.ok,reply.status
    data=reply.json()['data']
    ctx.dispose()
rows={r['id']:r for r in data['items'] if r['kind']=='template'}
assert set(rows)==set(expected.values())
assert all(isinstance(r.get('label'),str) and r['label'].strip() for r in rows.values())
stage=json.loads((out/'template-stage.json').read_text()) if (out/'template-stage.json').is_file() else []
records={r['id']:r for r in stage}
if records:assert set(records)==set(rows) and len(stage)==578
native=(out/'smoke-render.log').read_text() if (out/'smoke-render.log').is_file() else ''
exports=set()
if 'PASS: Lemo Opuscar topic gate' in native:
    exports.update('opuscar.'+s for s in ['pixel-rpg','one-bit-dither','bauhaus-shapes'])
if 'PASS: Lemo Opuscar full pipeline (watercolor)' in native:exports.add('opuscar.watercolor')
if 'PASS: motion source handoffs export verified MP4s' in native:
    exports.update('motion.'+s for s in ['stick-b1','mg-01-flat-vector','anidoodle-flatVector','openmotion-product-promo','anatomy-dial-indicator'])
assert exports<=set(rows)
frames=json.loads((out/'frames/manifest.json').read_text())
checks={(lang,width):json.loads((out/'picker'/f'{lang}-{width}.json').read_text()) for lang in ['zh','en'] for width in [1366,390]}
assert all(len(batch)==578 for batch in checks.values())

import hashlib,html
import sys
sys.path.insert(0,str(root/'studio/templates'))
from report import audit,publish
audited=audit(out,expected,records)
videos=[]
with open(out/'templates.csv','w',encoding='utf-8-sig') as fp:
    write=csv.writer(fp).writerow
    write(['规格','授权目录标识','系列','名称','可发现','原生工程及文档','引擎','本地样片','依赖与验收边界','中英文桌面窄屏选择及取消','文档数','首份文档 SHA256','原生双帧检查','缺失资源数','缺失或报错示例','替代字体','导出文件或记录','本地交付回执','解说秒数','外部字幕','帧数','视频轨 SHA256','样片 SHA256','目录仅供参考','源码与镜头表','隔离分步状态','隔离模型','隔离测试回执','未计价或不匹配参数拦截次数'])
    for code,key in expected.items():
        state=records.get(key,{})
        assert state.get('code',code)==code
        matches=[batch[f'{code}-{lang}-{width}'] for (lang,width),batch in checks.items()]
        assert all(item['key']==key for item in matches)
        demo=frames.get(code,{})
        assert not demo or demo['id']==key
        files=state.get('documents',[])
        problems=demo.get('missing',[])
        detail=' · '.join(filter(None,[demo.get('js',''),demo.get('error',''),*problems[:3]]))
        if demo.get('nativeExport'):
            video=demo['nativeExport']
            assert video['file']==code+'.mp4' and not video['audio']
            assert hashlib.sha256((out/'frames'/video['file']).read_bytes()).hexdigest()==video['sha256']
            videos.append(f"""<article>
            <video aria-label="{code}" controls muted playsinline preload="none" poster="{code}-0.jpg" src="{video['file']}"></video>
            <a href="{video['file']}">{code} · {html.escape(rows[key]['label'])}</a>
            <small>{float(video['duration']):g} 秒 · {video['nb_read_frames']} 帧 · {video['fps']} fps · <a href="{code}.json">文件核验</a></small>
            </article>""")
        proofItem=audited[code]
        rendered=proofItem['film']
        issue=proofItem['note']
        proof=f'films/{code}/film.mp4' if rendered else ''
        if rendered:issue+=' 系统语音、独立及嵌入字幕、隔离环境回执和本地审核替身。'
        write([code,key,rows[key]['family'],rows[key]['label'],'是','已核验' if state.get('prepared') else '未核验',
               state.get('engine',''),'MP4' if rendered else '未真实派单' if state['engine']=='model' else '未核验',issue,
               str(sum(int(item['ok']) for item in matches))+'/4',len(files),files[0]['sha256'] if files else '',
               '画面有变化' if demo.get('motion') else '未通过' if demo else '未抽帧',len(set(problems)),detail,'是' if demo.get('fontFallback') else '',proof,
               f'films/{code}/receipt.json' if proofItem['receipt'] else '',proofItem.get('localVoiceSeconds',''),
               f'films/{code}/captions.vtt' if rendered else '',proofItem.get('frames',''),proofItem.get('videoSHA256',''),
               proofItem.get('sha256',''),'是' if proofItem['referenceOnly'] else '否',f'films/index.html#{code}',proofItem.get('mockStatus',''),proofItem.get('mockModel',''),
               'films/'+proofItem['mockReceipt'] if 'mockReceipt' in proofItem else '',proofItem.get('blockedQuotes','')])
(out/'frames/index.html').write_text("""<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Science3D 原场景导出</title>
<style>body{font:15px/1.6 system-ui;background:#07111f;color:#deeaf5;margin:5%;}a{color:#6cebb6;text-decoration:none}p,small{color:#a5bace}main{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(240px,100%),1fr));gap:20px}article{border:1px solid #20445b;background:#102135;border-radius:16px;padding:14px}video{width:100%;max-height:490px;object-fit:contain;display:block;margin-bottom:10px}small{display:block}</style><a href="../../index.html">← 逐屏验收</a>
<h1>Science3D 原生场景</h1><p>本地静音渲染。逐帧合成原版 Three.js 场景和文字标注，按竖屏 360 × 640 输出。缺字库时使用已校验的本地 Noto Sans SC。只检验原示例的渲染与编码。点击编号可以打开 MP4。</p><main>"""+''.join(videos)+'</main></html>')
summary={'nativeExamples':len(exports),'sceneMP4':len(videos),'prepared':sum(r['prepared'] for r in stage),'count':len(rows),'families':{f:sum(v['family']==f for v in rows.values()) for f in sorted({v['family'] for v in rows.values()})},
         'projectMcp':data['projectMcp'],'accountExtensions':data['accountExtensions'],'guestHTTP':401}
publish(out,audited,summary)
(out/'catalog.json').write_text(json.dumps(summary,indent=2,ensure_ascii=False))
print(summary)
