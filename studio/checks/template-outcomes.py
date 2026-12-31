"""One row per original catalog entry. Keep project, example, step and final delivery distinct."""
from context_audit import root,load,existing,layouts
from collections import Counter
from hashlib import sha256
import csv,json,subprocess,os
studio=root/'studio'
base=studio/'code-delivery'
prior=load('studio/frames/manifest.json')
retest={x['规格']:x for x in load('studio/code-delivery/retest/records.json')}
stage={x['code']:x for x in load('studio/template-stage.json')}
model={x['code']:x for x in load('studio/models34/matrix.json')['rows']}
films={x['code']:x for x in load('studio/films/manifest.json')}
assert stage.keys()==films.keys() and len(stage)==578
ev=load('context/review.json')['rows']
gallery={x['id']:x for x in ev}
matrix=load('matrix.json')
accounted=set()
with (root/'screens.csv').open(encoding='utf-8-sig') as f:
    screens={x[0]:x for x in list(csv.reader(f))[1:]}
fixed='b6094a6c5fb87e6472a0ae2e2e6e549ed54c2692'
source=set(subprocess.check_output(['git','-C','.local/sources/fari','ls-tree','-r','--name-only',fixed],
    cwd=root.parent,env=dict(os.environ,GIT_NO_LAZY_FETCH='1',GIT_ALLOW_PROTOCOL='file',GIT_TERMINAL_PROMPT='0'),text=True).splitlines())
out=[]
for code,rec in sorted(stage.items()):
    item=films[code]
    assert item['id']==rec['id'] and rec['prepared'] and len(rec['prompts'])==2 and rec['documents']
    keys=[k+'-'+lay for k in matrix[code] for lay in layouts]
    assert len(keys)==len(set(keys)) and set(keys)<=screens.keys()
    accounted.update(keys)
    inspect=[gallery['V07-S'+code[1:]+'-'+lay]for lay in layouts]
    assert len(set(x['media']for x in inspect))==1 and all(x['code']==code for x in inspect)
    row=dict(code=code,id=rec['id'],family=rec['family'],engine=rec['engine'],name=item['name'],
        docs=len(rec['documents']),enginePrompts=len(rec['prompts']),media=inspect[0]['media'],
        referenceOnly=item['referenceOnly'],count=len(keys),catalogVersion=fixed,screenIDs=' '.join(keys))
    if code in model:
        m=model[code]
        assert rec['engine']=='model' and all(x['stage']==m['step'] for x in inspect)
        assert not m['deliveredFilm'] and not item['film']
        step={'visual':'单镜无声视频','product-image':'M1 商品首图编辑','disabled':'制作禁用'}[m['step']]
        receipt=m['receipt'] or m['denied']
        existing('studio/models34/'+receipt)
        row.update(test=step,model=' / '.join(m['models']),receipt='models34/'+receipt,
            delivery='仅核对分步与拦截，未交付整片',detail=m['reason'],stage=m['step'],original='模型引擎')
    else:
        assert item['film'] and item['receipt'] and rec['engine']=='code'
        path=studio/'films'/code
        receipt=load('studio/films/'+code+'/receipt.json')
        assert receipt['sha256']==item['sha256']==sha256((path/'film.mp4').read_bytes()).hexdigest()
        assert receipt['localOnly'] and not receipt['providerRun'] and receipt['receipt']['withAudio']
        fresh=load('studio/code-delivery/deliveries/'+code+'.json')
        assert fresh['guides']==rec['documents'] and fresh['id']==rec['id']
        assert fresh['localOnly'] and not fresh['providerRun'] and fresh['receipt']['withAudio']
        assert fresh['sha256']==receipt['sha256'] and fresh['sourceSHA256']==receipt['sourceSHA256']
        assert fresh['reviewed']==['video','text']
        row.update(test='本机代码短片、声音、字幕、下载和回执',model='',receipt='code-delivery/deliveries/'+code+'.json',
            delivery='本地短样片，不代表原片或客户交付',detail=item['note'],stage='sample')
        raw=prior.get(code)
        if not raw:row['original']='未收录原版双帧'
        elif code in retest:
            result=retest[code]
            row['original']=result['复验结果']
            row['detail']=result['结论及限制'][:340]
            record=load('studio/code-delivery/retest/'+code+'.json')
            for sub in record.get('missing',[]):
                rel='services/web/toonflow/deploy/opuscar/library/styles/'+rec['id'].split('.')[1]+'/demo/'+sub
                assert rel not in source,(code,sub)
        elif raw.get('nativeExport'):row['original']='原生静音渲染'
        elif not raw.get('frames'):row.update(original='无演示入口',detail=raw['error'])
        elif len(set(f['sha256'] for f in raw['frames']))<2:
            row.update(original='原演示两帧未变化',detail='T004 演示仅用于文字校对，双帧无法验证原动画。')
        else:row['original']='原演示两帧变化'
    out.append(row)
tot=Counter(r['stage'] for r in out)
assert tot=={'sample':544,'visual':25,'product-image':1,'disabled':8}
assert len(accounted)==2312*3+136+52
families={}
for r in out:families.setdefault(r['family'],Counter())[r['stage']]+=1
assert len(families)==11
stats=dict(templates=len(out),freshDeliveries=tot['sample'],freshGuides=sum(r['docs']for r in out if r['stage']=='sample'),stages=tot,families=families,original=Counter(r['original']for r in out),screens=len(accounted))
(studio/'outcomes.json').write_text(json.dumps(stats,ensure_ascii=False,indent=2))
with (studio/'outcomes.csv').open('w',encoding='utf-8-sig',newline='') as f:
    w=csv.writer(f)
    w.writerow('编号 目录标识 系列 引擎 名称 工程文档数 双语提示数 本站详情 仅作参考 本次本地测试 可申请的模型 步骤 证据 原版演示与渲染 产物边界 依据或缺件 关联屏数 画面编号 固定源码'.split())
    for r in out:
        w.writerow([r[k]for k in 'code id family engine name docs enginePrompts media referenceOnly test model stage receipt original delivery detail count screenIDs catalogVersion'.split()])
print(json.dumps(stats,ensure_ascii=False))
