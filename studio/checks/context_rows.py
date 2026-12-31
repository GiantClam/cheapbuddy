"""Integrate paired gallery details and keep the quick picker as a separate extension."""
import hashlib,json,re
from collections import Counter
from context_audit import load,read_base,ctx,existing,triplet
from PIL import Image,ImageChops
def merge(rows,required,sourceOnly,blocked):
    data=load('context/review.json')
    assert data['baseline']==hashlib.sha256((ctx/'before.csv').read_bytes()).hexdigest()
    base=read_base()
    updates={x['id']:x for x in data['rows']}
    current={r[0]:r for r in rows}
    assert updates.keys()==base.keys()=={k for k,r in current.items() if r[-1]=='上下文'}
    prior=load('context/prior/rows.json')
    assert len(prior)==len({r['id']for r in prior}) and not any(x['id']in updates for x in prior)
    for r in prior:updates[r['id']]=r
    added=0
    for key,u in updates.items():
        r=current[key]
        assert r[0]==key
        if u.get('quickID'):
            assert u['quick']==r[8:11] and r[6].startswith(u['code'])
            quick=r.copy()
            quick[0]=u['quickID']
            quick[7]+=' 原工具栏无此弹窗。本站将本地短样片和分步限制放在选择器旁。完整原版详情和复测见 '+key+'。'
            quick[12]+=' · 本站新增'
            quick[11]='studio/models34/README.md' if u['stage'] else 'studio/films/index.html'
            rows.append(quick)
            if u.get('draft'):
                target=r.copy()
                target[0]=key.replace('V07-S','V07-D')
                target[5]=u['path']+' → 打开草稿'
                target[6]=u['name']+' · 进入项目'
                target[7]='原版创建项目并自动发出对话。本机模拟文本预留。为避免用户尚未确认就扣费，本站创建可编辑草稿，保留原始提示和模板，无对话请求和费用预留。'
                target[8:11]=u['handoff']
                target[11]=('context/draft-wrap/' if u.get('previousDraft') else 'context/drafts/')+key.split('-',2)[2]+'.json'
                existing(target[11])
                target[12]='已验证同模板两种发送方式'
                target[14]='对应画面'
                rows.append(target)
            r[5:8]=[u['path'],u['name'],u['reason']+' 补充对照为 '+quick[0]+'。差异像素占 '+format(u['delta'],'.1%')+'。']
            added+=1
        else:
            # Keep billing decisions and historic links. Replace stale descriptions of collapsed controls.
            prefix=('市场与后台。' if r[7].startswith('市场与后台') else '分支复测。' if r[7].startswith('分支复测') else '')
            retain=(r[7].split(' 像素最大色差')[0]+' ') if r[6].startswith('I') or 'Q15 前表单' in r[7] else prefix
            r[7]=retain+u['reason']
        if u['status']=='blocked':blocked.append(dict(id=key,reason=u['reason']))
        assert u['status'] in ('direct','extension','blocked') and u['reason']
        assert len(set(u['images']))==len(u['images'])==3,key
        for file in [*u['images'],u['proof']]:existing(file)
        r[8:12]=[*u['images'],u['proof']]
        r[12]={'direct':'已复拍并复核对应状态','extension':'本站新增，已复核操作与入口依据','blocked':'待补验'}[u['status']]
        r[14]='对应画面' if u['status']=='direct' else '上下文'
    assert added==2312
    required['context/catalog']=added
    required['context/drafts']=34*4
    folder='studio/models34/browser/'
    report=load(folder+'index.json')
    assert report['summary']==dict(pairs=32,beforeAfterImages=64,localOnly=True,dispatches=0,localizedFailures=24,settingsOpened=20)
    for case in report['pairs']:
        name,layout=case['case'],case['layout']
        code=name[:4]
        key='V07-S'+code[1:]+'-'+layout
        state=case['cheapbuddy']['state']
        assert not state['overflow'] and state['controls']
        pair=[]
        for side in ('fari','cheapbuddy'):
            info=case[side]
            f=folder+info['screenshot']
            assert hashlib.sha256(existing(f).read_bytes()).hexdigest()==info['sha256']
            pair.append(f)
        for edit in ([False,True] if state.get('adjustable') else [False]):
            row=current[key].copy()
            row[0]='V06-'+('E' if edit else 'M')+name[1:]+'-'+layout
            row[1]='A10–11、A14'
            row[5]='制作提案 → 报价复核'+(' → 修改参数' if edit else '')
            row[6]=name+' · '+('调整参数' if edit else '核对报价')
            row[7]='两侧使用隔离组件与同一组报价参数。'
            if edit:
                row[7]+='原版通过顶部修改参数展开。本站直接从提示修正输入。未提交制作。'
                images=[folder+'edit-'+case[side]['screenshot'] for side in ('fari','cheapbuddy')]
                path=ctx/'drafts'/(row[0]+'-diff.png')
                with Image.open(existing(images[0])) as aa,Image.open(existing(images[1])) as bb:
                    dims=tuple(max(a,b)for a,b in zip(aa.size,bb.size))
                    refs=[]
                    for im in [aa,bb]:
                        dst=Image.new('RGB',dims);dst.paste(im,(0,0));refs.append(dst)
                    ImageChops.difference(*refs).save(path)
                images.append(str(path.relative_to(ctx.parent)))
            else:
                row[7]+=('本站禁用确认并显示原因。'+state['notice'] if state['disabled'] else
                    '原版把一张风格参考图显示为首帧，本站按参考素材显示 R2V。' if code=='T106' else '两侧开场画面均按首帧 I2V 显示。')
                images=pair+[folder+case['diff']]
            triplet(images)
            row[8:11]=images
            row[11]=folder+'index.html'
            row[12]='已核对参数编辑' if edit else '确认禁用已验证' if state['disabled'] else '已核对参考图用途'
            row[14]='对应画面'
            rows.append(row)
    required['studio/models34/browser']=32+20
    history=sourceOnly.copy()
    sourceOnly[:]=[x for x in history if updates.get(x['id'].removesuffix('-fari'),{}).get('status')!='direct']
    return dict(contextReview=data['summary'],previousSourceBlocked=history,priorCorrections=dict(Counter(r['status']for r in prior)),
        galleryScreens=added,remixScreens=136,modelQuoteScreens=52,previousRegister=len(current),archivedBeforeRates=sum('Q15 前表单'in r[7]for r in rows))
