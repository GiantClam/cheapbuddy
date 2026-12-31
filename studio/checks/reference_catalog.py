"""Freeze the exact IDs and native gallery paths, independently of the CB sample catalog."""
import csv,subprocess,hashlib,os,json,re,collections
from pathlib import Path
project=Path(__file__).resolve().parents[2]
version='b6094a6c5fb87e6472a0ae2e2e6e549ed54c2692'
report=project/'test-results/studio/reference'
cache=project/'.local/fari-reference'
base=project/'studio/fari/services/web/toonflow/deploy'
def sha(b):return hashlib.sha256(b).hexdigest()
def load(p):return json.loads(p.read_bytes())
def save(p,d):
    p.parent.mkdir(parents=True,exist_ok=True)
    temp=p.with_suffix(p.suffix+'.tmp')
    temp.write_text(json.dumps(d,ensure_ascii=False,indent=1)+'\n')
    temp.replace(p)
def git(name):
    return subprocess.check_output(['git','-C',project/'.local/sources/fari','show',version+':services/web/toonflow/deploy/'+name],
        env=dict(os.environ,GIT_ALLOW_PROTOCOL='file',GIT_NO_LAZY_FETCH='1',GIT_TERMINAL_PROMPT='0'))
def build():
    sources={}
    for name in ['modes/ui/studioInspirationMedia.json','modes/ui/studioGalleryMedia.ts','modes/ui/FariStudioTemplatePreview.vue',
            'modes/ui/FariStudioMotionArtwork.vue','modes/ui/FariStudioHomeTemplates.vue','opuscar/catalog.mjs','opuscar/official-catalog.json',
            'motion/templates.json','motion/previews.json','motion/catalog.mjs','motion/production.mjs']:
        original=git(name)
        assert original==(base/name).read_bytes(),name
        sources[name]=sha(original)
    library=load(base/'modes/ui/studioInspirationMedia.json')
    assert library['base']=='https://media.farivideo.com'
    assert library['grid']=='/prevideos/studio-inspiration/grid/'
    assert library['full']=='/prevideos/studio-inspiration/full/'
    assert library['poster']=='/previews/studio-inspiration/'
    stages=load(report.parent/'template-stage.json')
    motion=load(base/'motion/templates.json')
    opus=load(base/'opuscar/official-catalog.json')
    previews=load(base/'motion/previews.json')
    assert len(stages)==578 and len(opus)==99 and len(motion)==479
    with (report.parent/'outcomes.csv').open(encoding='utf-8-sig') as f:
        past={r['编号']:r for r in csv.DictReader(f)}
    expected=[r['规格'] for r in load(report.parent/'code-delivery/retest/records.json') if r['复验结果']=='仍有缺口']+['T004','T074','T076']
    assert len(set(expected))==29
    rows={}
    for n,entry in enumerate(stages,1):
        code=f'T{n:03}'
        assert entry['code']==code and entry['id']==past[code]['目录标识']
        if n<=99:
            if code not in expected:continue
            slug=opus[n-1]['slug']
            catalog='opuscar:'+slug
            alt={'video':'https://lemomo-ai.github.io/lemo-opuscar-films/'+slug+'.mp4'}
        else:
            obj=motion[n-100]
            if obj['engine']!='code' or obj['pack']=='science3d':continue
            assert obj['pack']==entry['family']
            catalog='motion:'+obj['id']
            alt=previews[obj['id']]
        assert catalog.replace(':','.',1)==entry['id']
        original=library['items'][catalog]
        urls={k:library['base']+library[{'g':'grid','v':'full'}.get(k,'poster')]+v for k,v in original.items()}
        assert all(re.fullmatch('[A-Za-z0-9_.-]+',v) for v in original.values())
        assert entry['engine']=='code'
        kind='grid' if 'g' in original else 'filmstrip' if 'f' in original else 'drawing' if 'd' in original else 'static'
        if kind=='static':assert set(original)=={'s'} and 'cell' in alt
        rows[code]=dict(code=code,id=entry['id'],family=entry['family'],name=past[code]['名称'],key=catalog,kind=kind,
            source=original,urls=urls,catalog=alt,issue=past[code]['原版演示与渲染'],referenceOnly=past[code]['仅作参考']=='True')
    assert len(rows)==452
    kinds=collections.Counter(r['kind']for r in rows.values())
    families=collections.Counter(r['family']for r in rows.values())
    assert kinds=={'grid':421,'static':26,'drawing':4,'filmstrip':1}
    assert len({r['source']['g']for r in rows.values() if 'g'in r['source']})==421
    save(report/'catalog.json',dict(version=version,sources=sources,families=families,kinds=kinds,rows=rows))
    print(kinds,families)
if __name__=='__main__':build()
