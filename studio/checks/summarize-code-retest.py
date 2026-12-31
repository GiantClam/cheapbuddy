"""Summarize the 72 timeout rechecks separately from original acceptance."""
from pathlib import Path
import csv,json,hashlib,html
from collections import Counter
root=Path(__file__).resolve().parents[2]
studio=root/'test-results/studio'
out=studio/'code-delivery/retest'
lib=root/'.local/runtime/apps/server/src/utils/workspace/opuscar/library'
def read(p):return json.loads(p.read_text())
def save(name,data):(out/name).write_text(json.dumps(data,indent=1,ensure_ascii=False)+'\n')
def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()
original=read(studio/'frames/manifest.json')
cases={k:v for k,v in sorted(original.items())if 'Timeout'in v.get('error','')}
records=[]
cards=[]
for key,before in cases.items():
    if not (out/(key+'.json')).is_file():continue
    folder=out
    initial=read(out/(key+'.json'))
    d=initial
    if (out/'adapters'/(key+'.json')).is_file():
        other=read(out/'adapters'/(key+'.json'))
        if other['completed']:folder=out/'adapters';d=other
    assert d['id']==before['id'] and d['code']==key and d['priorError']==before['error']
    clear=not (d['missing'] or d['errors'] or d['blocked'] or d.get('error'))
    images=[]
    for frame,part in zip(d['frames'],(.2,.65)):
        image=folder/frame['file']
        assert sha(image)==frame['sha256'] and abs(frame['time']-part*d['duration'])<0.0001
        images.append(str(image.relative_to(out)))
    changed=len(images)==2 and d['frames'][0]['sha256']!=d['frames'][1]['sha256'] and min(f['deviation'] for f in d['frames'])>1
    assert d['completed']==bool(clear and changed)
    missing=d['missing']
    issue='、'.join(missing[:3])
    if len(missing)>3:issue+=f" 等 {len(missing)} 个文件"
    if d['blocked']:issue+=('。' if issue else '')+'限制未开放的资源 '+'、'.join(d['blocked'][:2])
    if d.get('error'):issue+=('。'if issue else '')+d['error']
    elif not changed:issue+=('。'if issue else '')+'两帧无变化或画幅灰度变化不足'
    if key=='T013' and not (lib/'styles/colored-pencil/demo/out/voice/dur.json').exists():
        issue+='。另查原 main.js 第 1307 行依赖的 out/voice/dur.json 未打包'
    if d.get('ungraded'):issue='仅用随包的未调色原始底图核对，未恢复原调色'
    if d.get('opentype'):issue='使用随库 Three.js 内的 OpenType.js 1.3.4 解析字形，在内存适配为全局对象'
    if d['completed'] and d['fontMap']:issue+=('。'if issue else '')+'使用本机随库字体，字形或换行可能不同'
    if not issue:issue='原脚本渲染两帧，完整成片仍待验'
    detail=str((folder/(key+'.json')).relative_to(out))
    row={'规格':key,'目录标识':d['id'],'原结果':'超时','原问题':before.get('js',''),'复验结果':d['category'],
        '两帧变化':changed,'缺失文件数':len(missing),'拦截请求数':len(d['blocked']),'替代字体映射数':len(d['fontMap']),
        '随库Three.js依赖数':len(d['sharedThree']),'原始入口HTML保持字节一致':all(v['original']==v['served']for k,v in d['cssMap'].items() if k.endswith('.html')),
        '20%截图':images[0] if images else '','65%截图':images[1]if len(images)==2 else '',
        '结论及限制':issue,'复验证据':detail,'原生成片通过':False}
    records.append(row)
    cards.append('<article><h2>'+html.escape(key+' · '+d['id'])+'</h2><a href="'+detail+'">'+d['category']+'</a><p>'+html.escape(issue)+'</p><section>'+''.join(f'<a href="{src}"><img src="{src}" alt="{i}" loading="lazy"></a>'for i,src in zip(('20%','65%'),images))+'</section></article>')
summary={'expected':len(cases),'checked':len(records),'pending':[k for k in cases if not (out/(k+'.json')).is_file()],
         'results':dict(Counter(r['复验结果']for r in records)),'changedPairs':sum(r['两帧变化']for r in records),
         'withMissingFiles':sum(r['缺失文件数']>0 for r in records),'withThreeJS':sum(r['随库Three.js依赖数']>0 for r in records),
         'priorSHA256':sha(studio/'frames/manifest.json'),'threeVersion':read(lib/'node_modules/three/package.json')['version'],
         'fontManifestSHA256':sha(lib.parent/'fonts/manifest.json'),'originalFilmVerified':0}
save('summary.json',summary)
save('records.json',records)
with (out/'checklist.csv').open('w',encoding='utf-8-sig',newline='') as fp:
    writer=csv.DictWriter(fp,fieldnames=list(records[0]))
    writer.writeheader();writer.writerows(records)
(out/'index.html').write_text("""<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>Opuscar 双帧复验</title>
<style>body{max-width:1250px;margin:auto;background:#f5f9fe;color:#132f44;font:16px/1.6 system-ui;padding:18px}article{background:white;padding:16px;margin:15px 0;border-radius:12px}h2{font-size:18px;margin:0}section{display:flex;gap:10px}section a{width:49%}img{width:100%}p{overflow-wrap:anywhere}a{color:#0762a5}@media(max-width:640px){section{display:block}section a{width:100%}}</style>
<h1>Opuscar 原超时项复验</h1><p>""" +f'已检查 {len(records)} / {len(cases)} 项。'+ '，'.join(f'{k} {v} 项'for k,v in summary['results'].items())+"""。</p>
<p><a href="summary.json">统计</a> · <a href="checklist.csv">逐项记录</a> · <a href="../../frames/manifest.json">此前原始记录</a></p>
<p>取原演示时长 20% 和 65% 两个时间点，640 × 360 视口。必须由原脚本自行进入 READY 并调用原 render，截图不同且各自标准差超过 1，加载无缺件、拦截或页面异常才确认双帧。能观察到差异但缺素材的条目保留失败。原页面 JS 及数据不改写。依赖来自本机固定版本，缺失字体在运行时映射为已校验的本地字体。替换字体、替换底图的结果与原资源完整的结果分列。双帧不能证明完整影片、声音、字幕或原交付流程已通过。</p>
""" + ''.join(cards))
print('review',len(records),summary['results'],summary['changedPairs'],flush=True)
