"""Add independent viewport pairs without changing either original evidence set."""
from pathlib import Path
from hashlib import sha256
from collections import Counter
from PIL import Image,ImageChops
import json,os,re

base=Path(__file__).resolve().parents[2]/'test-results/market'
out=base/'segments'
(out/'diff').mkdir(exist_ok=True)
def load(path):return json.loads(path.read_text())
def rel(path):return os.path.relpath(path,out)
def png_metrics(ref,now,key):
    with Image.open(ref) as a,Image.open(now) as b:
        size=(max(a.width,b.width),max(a.height,b.height))
        def fit(im):
            if im.size==size:return im.convert('RGB')
            layer=Image.new('RGB',size);layer.paste(im);return layer
        diff=out/'diff'/(key+'.png')
        if diff.exists() and diff.stat().st_mtime>max(ref.stat().st_mtime,now.stat().st_mtime):
            with Image.open(diff) as mask:changed=mask.histogram()[255]
        else:
            r,g,bl=ImageChops.difference(fit(a),fit(b)).split()
            mask=ImageChops.lighter(ImageChops.lighter(r,g),bl).point([0]*32+[255]*224)
            changed=mask.histogram()[255]
            mask.convert('1').save(diff)
        hist=b.convert('L').histogram()
        return dict(width=b.width,height=b.height,litPixels=sum(hist[125:]),dimPixels=sum(hist[:82]),
            distinctColors=len([v for v in hist if v]),changed=changed,total=size[0]*size[1],difference=rel(diff))
def locate(row):
    name=row['screen']
    if row['feature'] in ['V11-15','V12-43']:return out/'denial'/name
    if row['target'].startswith('quotes/'):return out/'quotes'/name
    return out/name
def normalize(values):
    # Prior visual_audit.js accepted a comma as a number in ", credits".
    # Keep original matched strings in the DOM evidence and compare only numbers.
    return sorted(set(re.sub(r'credits?$','credits',re.sub(r'\s+','',x).replace('积分','credits')) for x in values if re.search(r'\d',x)))
def compare_color(d):
    errors=[]
    if not d['rows']:errors.append('缺少可见文字')
    if d['wrappedCurrency']:errors.append('金额断行')
    if d['documentWidth']>d['width']:errors.append('页面横向越界')
    if d['warnings'] or d['clipped']:errors.append('控件裁切或颜色告警')
    return errors
# The 22 affected screens are a stable regression set, even if a fresh
# installation already serves the corrected English bundle.
english_cases={f'V12-{n:02}' for n in [*range(1,8),*range(11,16),17,18,*range(37,43),44,45]}
def run():
    rows=[];checks=[];missing=[];localized=[]
    for batch in ['review','extra']:
        old=base/batch
        for prev in load(old/'report.json')['items']:
            name=prev['screen']
            before=locate(prev)
            if not (before/'target.json').is_file():
                missing.append(prev['id']);continue
            first=load(before/'target.json')
            stage=before
            translated=prev['feature'] in english_cases and prev['lang']=='en'
            en=out/'english'/name
            latest=out/'labels'/name
            if translated:
                if not (en/'target.json').exists():
                    missing.append(prev['id']);continue
                stage=latest if (latest/'target.json').exists() else en
            target=load(stage/'target.json')
            source=next((v for v in (stage,en,before) if (v/'source.json').exists()),None)
            back=load(source/'source.json') if source else {}
            problem=compare_color(target)
            if translated:
                if target['zhControls'] or target.get('zhFragments'):problem.append('英文控件或费用残留中文')
                a,b=normalize(first['amounts']),normalize(target['amounts'])
                definitions=[]
                # Both forms include the same conversion scale next to the unit
                # input. Only the English wording previously matched as money.
                if prev['feature'] in ['V12-02','V12-38'] and any('1元/刀=1000000' in label for label in first['zhControls']):
                    if '1USD' in b and '1USD' not in a:
                        definitions.append('1 USD or CNY = 1,000,000 micros')
                        b.remove('1USD')
                if a!=b:problem.append('英文复测金额变化')
                if first['disabled']!=target['disabled']:problem.append('可用状态变化')
                localized.append(dict(screen=name,before=rel(before/'target.json'),after=rel(stage/'target.json'),
                    fromLabels=first['zhControls'],toLabels=target['zhControls'],beforeAmounts=a,afterAmounts=b,unitDefinitions=definitions,rawAmounts=target['amounts'],issues=problem))
            frames=target['frames']
            profiles=back.get('frames',{})
            checks.append(dict(parent=prev['id'],browser=target['browser'],lang=target['locale'],size=[target['width'],target['height']],
                path=target['path'],sourceDOM=rel(source/'source.json') if source else '',dom=rel(stage/'target.json'),
                sourceFrames=len(profiles),targetFrames=len(frames),areas=target['areas'],issues=problem))
            # Most original frames already cover the whole page. Supplement
            # vertical and horizontal scroll positions and changed EN full views.
            pairs=[(k,v,stage/('target-'+k+'.png')) for k,v in frames.items()]
            if translated:pairs.append(('full',{},stage/'target-full.png'))
            for k,v,file in pairs:
                ref=(old/prev['source']).resolve()
                matching=None
                if source and (source/'source-full.png').exists():
                    ref=source/'source-full.png'
                if k!='full':
                    possible=[(key,pos) for key,pos in profiles.items() if pos['axis']==v['axis'] and pos['kind']==v['kind']]
                    if possible:
                        key,matching=min(possible,key=lambda x:(abs(x[1]['i']-v['i']),abs(x[1]['fraction']-v['fraction'])))
                        ref=source/('source-'+key+'.png')
                if not file.is_file() or not ref.is_file():
                    missing.append(prev['id']+'-'+k);continue
                key='S-'+prev['id']+'-'+k
                detail=problem.copy()
                if k!='full' and abs(v[v['axis']]-v['extent']*v['fraction'])>2:detail.append('滚动未抵达记录位置')
                info=png_metrics(ref,file,key)
                if info['distinctColors']<8 or not info['litPixels']:detail.append('画面疑似空白')
                caption='英文全页或弹窗' if k=='full' else ('横向滚动' if v['axis']=='x' else '纵向滚动')+' '+str(v[v['axis']])+' / '+str(v['extent'])+' px'
                reason='源页无同类滚动容器，保留全页或入口上下文。' if not matching and k!='full' else '同一状态按滚动方向及相对位置匹配。'
                reason+= ' 英文控件及计量单位按站内适配复测。' if translated else ''
                item={**prev,**info,'batch':'S','id':key,'parent':prev['id'],'screen':name+'-'+k,
                  'step':prev['step']+' · '+caption,'role':prev['role'],'lang':target['locale'],'device':target['width'],
                  'status':'待复核' if detail else '已实测','source':rel(ref),'target':rel(file),'before':rel((old/prev['target']).resolve()),
                  'sourceDOM':rel(source/'source.json') if source else '','dom':rel(stage/'target.json'),'beforeDetail':'','interim':'',
                  'beforeDOM':rel(before/'target.json'),'notes':reason+prev['notes'],'issues':detail,
                  'findings':['英文控件和单位'] if translated else [],'layout':f"{info['width']} × {info['height']} · {caption}",
                  'contrast':target['minContrast'],'amountContrast':target['minAmountContrast'],'amounts':[x for x in target['amounts'] if re.search(r'\d',x)],
                  'selected':target['active'],'dialog':target['dialog'],'controls':target['controls'],'disabled':target['disabled'],
                  'alerts':target['alerts'],'wrappedCurrency':target['wrappedCurrency'],'browser':target['browser'],
                  'path':target['path'],'position':v,'sourcePosition':matching,'related':rel(old/'report.json'),
                  'targetSha256':sha256(file.read_bytes()).hexdigest()}
                rows.append(item)
    counts=dict(expected=len(rows)+len(missing),checked=len(rows),missing=len(missing),blocked=0,
             unresolved=sum(bool(r['issues']) for r in rows),money=sum(bool(r['amounts']) for r in rows),
             dialogs=sum(r['dialog'] for r in rows),context=sum(r['sourcePosition']==None and bool(r['position']) for r in rows),
             withFix=sum(bool(r['findings']) for r in rows),fixes=Counter(v for r in rows for v in r['findings']))
    report=dict(core=counts,additional=dict(expected=0,checked=0,missing=0,blocked=0,unresolved=0,money=0,dialogs=0,context=0,withFix=0,fixes={}),
      batches={'S':len(rows)},coverage=Counter(r['group'] for r in rows),acceptedByOwner=0,items=rows,missing=missing,
      provenance=dict(baseline='b6094a6c5fb87e6472a0ae2e2e6e549ed54c2692',zone='Asia/Shanghai',scale=1,network='loopback',
        mode='隔离市场 PostgreSQL 和本机 Go 测试接口。原角色和动作沿用 parent 编号。随机 ID 与时间保留，未遮盖金额或状态。'),
      audit=dict(count=len(checks),scrolling=sum(bool(c['targetFrames']) for c in checks),localized=len(localized),
                 failures=[s for s in checks if s['issues']]))
    for file,value in [('audit.json',checks),('locale.json',localized),('report.json',report)]:
        (out/file).write_text(json.dumps(value,ensure_ascii=False,indent=2))
    print(counts,report['coverage'],len(checks),report['audit']['scrolling'],len(localized),missing[:4])
    print('issues',[(s['parent'],s['issues']) for s in report['audit']['failures']][:20])
    print('unresolved',[r['id'] for r in rows if r['issues']][:20])
    assert len(checks)==588 and len(localized)==44 and len(set(r['id'] for r in rows))==len(rows)
    assert not missing and not counts['unresolved']
if __name__=='__main__':run()
