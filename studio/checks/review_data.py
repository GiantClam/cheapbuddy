"""Collect real files only. Keep unavailable controls and provider limitations visible."""
from collections import Counter
from pathlib import Path
import json,csv,re
root=Path(__file__).resolve().parents[2]/'test-results'
def load(name):return json.loads((root/name).read_text())
def collect():
    rows=[]
    blocked=[]
    sourceOnly=[]
    versions='Fari b6094a6 · Toonflow 2112d7c · CheapBuddy 89c39b3 + local'
    base=load('entry/review/entry-check.json')
    def put(key,case,language,width,height,role,path,step,note,images,proof,result,context=False):
        assert len(images)==3 and len(set(images))==3,key
        for f in [*images,proof]:
            target=(root/f).resolve()
            assert root in target.parents and target.is_file() and target.stat().st_size>0,(key,f)
        rows.append([key,case,language,str(width)+'×'+str(height),role,path,step,note,*images,proof,result,versions,'上下文' if context else '对应画面'])
    for line in (root/'entry/index.html').read_text().splitlines():
        m=re.match('<h2 id="(V01-[^"]+)">[^<]+</h2><p>([^<]+)',line)
        if not m:continue
        key,caption=m.groups()
        _,lang,width,step=key.split('-',3)
        put(key,'A01',lang,width,844 if width=='390' else 800,'主站模拟账号','主站 → /chat/',step,
            base[key]+' '+caption.strip(),['entry/'+i for i in re.findall('href="([^"]+\.png)"',line)],
            'entry/report.md','主站入口复核',True)
    tests={'V02':'A02–03','V03':'A04–05','V04':'A08–09','V05':'A06–07','V06':'A10、A14','V07':'A10–11','V08':'A12–13','V09':'A15'}
    proofByGroup={'V02':'entry/report.md','V03':'entry/boundaries/index.md','V04':'bridge/report.md','V05':'studio/smoke-render.log',
        'V06':'bridge/production.md','V07':'studio/baseline.md','V08':'studio/background-next.log','V09':'market/routes.md'}
    sourceGroups={}
    missing=[]
    required={}
    for folder in ['studio/screens','entry/review','entry/delegation','entry/extra','bridge/review','bridge/round3/review','bridge/round3/space','studio/showcase']:
        if not (root/folder/'index.json').exists():continue
        evidence={'studio/screens':'studio/layout-main','entry/review':'entry/review/layout',
                  'entry/delegation':'entry/delegation/layout','entry/extra':'entry/extra/layout'}.get(folder,folder)
        part=load(evidence+'/index.json')
        if evidence!=folder:
            assert {r['id'] for r in part['pairs']}=={r['id'] for r in load(folder+'/index.json')['pairs']},folder
        sourceGroups[folder]=len(part['pairs'])
        found={r['id'] for r in part['pairs']}
        scenes={r.rsplit('-',2)[0] for r in found}
        if folder=='bridge/review':
            scenes|={'V06-'+str(i) for i in range(14,80)}|{'V07-'+str(i) for i in range(21,35)}
        if folder=='studio/showcase':
            scenes|={'V07-'+str(i) for i in range(37,45)}
        if folder=='bridge/round3/space':
            scenes|={'V07-35','V07-36'}
        if folder=='bridge/round3/review':
            scenes|={'V06-'+str(i) for i in range(80,140)}
        slots={scene+'-'+lang+'-'+width for scene in scenes for lang in ['zh','en'] for width in (['390'] if scene=='V02-02' else ['1366','390'])}
        required[folder]=len(slots)
        missing.extend(sorted(slots-found))
        for gap in part['blocked']:
            (sourceOnly if gap.get('id','').endswith('-fari') else blocked).append(gap)
        for row in part['pairs']:
            key=row['id']
            scene,lang,width=key.rsplit('-',2)
            group=scene[:3]
            testsFor=tests[group]
            proof=proofByGroup[group]
            if folder=='entry/delegation':proof='entry/delegation/verification.log'
            if folder=='bridge/round3/review':
                proof='bridge/round3/verified.log'
            if scene=='V07-05':proof='entry/report.md'
            if scene=='V07-02' and (root/'bridge/previs.log').exists():proof='bridge/previs.log'
            if scene in ['V08-15','V08-16','V08-17','V08-18']:proof='studio/delegation.log'
            if scene.startswith('V07-1') or scene=='V07-20':proof='studio/templates.csv'
            reason=row.get('proof','本站沿用深蓝背景与薄荷绿选中态，使用本站账号、分组和余额。')
            if scene=='V02-09':reason='在会话列表增加名称编辑。原版保留列表作为参照。'
            if folder!='studio/screens':reason='分支复测。'+reason
            if folder=='studio/screens' and group=='V06':reason='本站制作配额替代原积分。缺报价的供应商不派单。'
            if scene=='V07-04':
                assert '原片播放' in row['name']
                proof='studio/original-media/library.json'
                reason='两侧均播放本机原片，定格在 1.5 秒。目标端保留本站制作提示。'
            if scene=='V08-14':reason='单次与累计上限按美元记录，后台仅允许已授权范围。'
            if scene=='V03-08':reason+=' 复拍确认错误说明跟随页面语言。'
            if folder=='entry/extra':proof='entry/extra/report.md'
            if folder=='bridge/review':
                proof='bridge/production.md'
                if scene>='V07-29':proof='bridge/film-batch.log'
                if 'V07-21'<=scene<'V07-25':proof='bridge/previs.log'
                if scene>='V07-25' and scene<'V07-29':proof='bridge/variants-final.log'
            if width=='390' and (scene[:4]=='V08-' and scene<'V08-09' or scene.startswith('V07-1') or scene=='V07-20'):
                reason+=' 工具面板改为窄屏底部窗口，避免异步内容更新后标签被遮挡。'
            context=bool(row.get('sourceContextOnly') or row.get('contextOnly') or scene=='V02-09' or row['name'].startswith('新增') or '参照' in reason or '原版同类' in reason)
            checks=row['checks'][-1]
            issues=checks.get('overflow',0)+checks.get('broken',0)
            result='需复查布局' if issues else '已复测交互与布局' if folder!='studio/screens' else '已采集并检查布局'
            if scene=='V07-04':result='原片播放与定位已复测'
            if group=='V06' and any(k in reason for k in ('未接通','无报价','缺价','无模型','禁用','未支持','不派单')):result='仅核对入口与限制'
            if folder=='bridge/round3/review':
                reason='分支复测。'+row['proof']+' 本站使用媒体授权与实时制作报价，原版只读。'
                context=int(scene.split('-')[-1])>=134 or 'I009' in row['name']
                result='禁用已核验' if '禁止提交' in reason else ('编辑流程复测' if int(scene[4:])>=134 else '授权表单已核对')
            if folder=='bridge/review' and group=='V06' and 14<=int(scene[4:])<=67:
                reason+=' 此为 Q15 前表单。现状以 V06-80 至 V06-133 同编号输入为准。'
                result='适配前留档'
            if folder=='bridge/round3/space':
                proof='bridge/round3/run-glb-zh-1366.log'
                context=True
                result='用户素材导入与取回复测'
            if folder=='studio/showcase':
                assert row['playback']['fari']['url']==row['playback']['cheapbuddy']['url']
                assert all(clip['local'] and clip['progress']>0 for clip in row['playback'].values())
                proof='studio/showcase/index.json'
                result='推荐原片复测，原海报状态另存'
            if context:result+=' · 上下文参照'
            if issues:blocked.append(dict(id=key,reason='目标布局或图片异常'))
            put(key,testsFor,lang,width,844 if width=='390' else 900,row.get('role','模拟账号 43'),row.get('path','/chat/ → '+row['name']),row['name'],
                reason+' 像素最大色差超过 32 的占比为 '+format(row['over32'],'.1%')+'。', [evidence+'/'+key+'-'+i+'.png' for i in ['fari','cheapbuddy','diff']],proof,result,context)
    other=0
    for folder in ('market/review','market/extra','market/segments'):
        if not (root/folder/'report.json').is_file():continue
        report=load(folder+'/report.json')
        for v in report['items']:
            context=v['stage']!='同组件'
            key=v['group']+'-'+v['batch']+'-'+v['screen'][4:]
            if folder=='market/segments':
                key=v['group']+'-'+v['id'][:4]+v['screen'][4:]
            proof='market/next/acceptance.md' if v['batch']=='B' else 'market/routes.md'
            if (root/folder/'index.html').exists():proof=folder+'/index.html'
            if folder=='market/segments':proof='market/segments/README.md'
            note=' '.join(['市场与后台。',v['notes'],v['fee'],v['layout'],'、'.join(v['findings'])])
            put(key,'A13–15',v['lang'].split('-')[0],v['device'],v['viewportHeight'],v['role'],v['stage'],v['step'],note,
              [str((root/folder/v[k]).resolve().relative_to(root)) for k in ['source','target','difference']],proof,v['status'],context)
            if v['issues']:blocked.append(dict(id=key,reason=v['issues']))
            other+=1
        sourceGroups[folder]=len(report['items'])
    picker=[]
    for width in [1366,390]:
        for lang in ['zh','en']:
            name=f'studio/picker/{lang}-{width}.json'
            if not (root/name).exists():continue
            for key,item in load(name).items():
                if not item['ok']:blocked.append(dict(id=key,reason=item.get('reason','选择器的标签或可见性不同')))
                if not item.get('states'):continue
                a,b=item['states']
                put('V07-'+key,'A11',lang,width,844 if width==390 else 900,'模拟账号 43','工具 → 技能与连接器 → 视频模板 → '+item['key'],b['name'],
                   '使用完整标识搜索，选中后取消选择。'+('原界面有遮挡。' if a['covered'] else '')+'原版名称为 '+a['name']+'。JPEG 全屏，差异图只作定位。未执行付费制作。',
                   ['studio/picker/'+key+'-'+i+'.jpg' for i in ['fari','cheapbuddy','diff']],'studio/templates.csv','选择与取消通过' if item['ok'] else '需复核选择器')
                picker.append(item)
    sampleCount=0
    for width in (1366,390):
        for lang in ('zh','en'):
            folder='studio/sample-view/'
            sampleFile=folder+f'{lang}-{width}.json'
            samples=load(sampleFile) if (root/sampleFile).exists() else {}
            for i in range(1,579):
                code=f'T{i:03}'
                key=code+'-'+lang+'-'+str(width)
                screen='V07-S'+key[1:]
                item=samples.get(key)
                if not item or not item.get('ok'):
                    missing.append(screen)
                    if item:blocked.append(dict(id=screen,reason=item.get('reason','无法复核试播')))
                    continue
                film=item['engine']=='code'
                note='原版保留同一模板的选择状态。本站在模板列表中另增独立弹窗。'
                if film:
                    assert item['seconds']>0 and item['subs']>=1 and item['width']>0
                    note+=f"已打开本地短样片，加载中文字幕并定位到 1.5 秒。{item['width']}×{item['height']}，{item['seconds']:g} 秒。"
                    if item.get('checkedDownload'):note+=' 下载摘要匹配，分片读取与越界拒绝通过。'
                    if item.get('captionsBelow'):note+=' 字幕及手动控制均位于画面下方。'
                else:
                    note+=' 保留方案与素材入口，未提供付费模型成片。'+item.get('requirement','')
                    if item.get('reference'):note+=' 本机原版示例可播放，仅供参考。'
                put(screen,'A11',lang,width,844 if width==390 else 900,'本机演示账号 43',
                    '视频模板 → '+item['key']+' → '+('试播' if film else '要求'),code+' · '+item['name'],note,
                    [folder+key+'-'+s+'.jpg' for s in ['fari','detail','diff']],
                    'studio/films/index.html','样片试播与字幕已核对' if film else '模型模板要求已核对',True)
                sampleCount+=1
    required['studio/sample-view']=578*4
    from context_rows import merge
    latest=merge(rows,required,sourceOnly,blocked)
    assert len(rows)==len({r[0] for r in rows})
    counts=Counter(r[0][:3] for r in rows)
    required.update({'entry/main':48,'market/review':368,'market/extra':220,'market/segments':881,'studio/picker':578*4})
    summary={'expectations':required,'expectedEnumerated':sum(required.values()),'missingVariants':missing,
        'sampleScreens':sampleCount,'signedOff':0,'unresolvedBeyondEnumerated':None,'records':len(rows),'entry':len(base),'market':other,'workbench':sourceGroups['studio/screens'],'batches':sourceGroups,
        'templateScreens':len(picker),'templateChecksPassed':sum(x['ok'] for x in picker),'templateChecksExpected':578*4,
        'byGroup':dict(sorted(counts.items())),'blockedInCurrentRun':blocked,'sourceBlocked':sourceOnly,
        'contextual':sum(r[-1]=='上下文' for r in rows),'fullScopeAccepted':False,
        'scope':'仅统计已编号画面。未接入供应商、真实业务及未复现状态另列。'}
    summary.update(latest)
    return sorted(rows),summary
