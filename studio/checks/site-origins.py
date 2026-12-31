"""Trace every missing input through the Fari catalog and the author's publication scripts.
Offline only. Never open a video file or execute the imported demonstration code.
"""
import csv,fnmatch,hashlib,json,os,subprocess
from collections import Counter
from pathlib import Path
from urllib.parse import urlsplit

if not __debug__:raise RuntimeError('Checks require Python without -O')
ROOT=Path(__file__).resolve().parents[2]
R=ROOT/'test-results/studio/reference'
OUT=R/'site-origins'
CACHE=ROOT/'.local'
PREFIX='services/web/toonflow/deploy/'
DEP=ROOT/'studio/fari'/PREFIX
LIB='opuscar/library/'
REV='b6094a6c5fb87e6472a0ae2e2e6e549ed54c2692'
UP='439b98af08b04400f8fd8a8dd19cd773c0c96532'
UI='modes/ui/'
codes={'T001':(4,0),'T004':(7,0),'T005':(2,0),'T042':(11,11),'T056':(3,39),'T057':(15,18)}
def load(p):return json.loads(p.read_bytes())
def sha(b):return hashlib.sha256(b).hexdigest()
def table(name,rows):
    with (OUT/name).open('w',encoding='utf-8-sig',newline='') as f:
        w=csv.DictWriter(f,fieldnames=rows[0])
        w.writeheader()
        w.writerows(rows)

index=subprocess.check_output(['git','-C',str(CACHE/'sources/fari'),'ls-files','--stage','-z'],
    env=dict(os.environ,GIT_INDEX_FILE=str(CACHE/'findex'),GIT_NO_LAZY_FETCH='1',GIT_ALLOW_PROTOCOL='file')).decode()
tracked={x.split('\t',1)[1]:x.split()[1] for x in index.split('\0') if x}
catalog=load(R/'catalog.json')
official=load(R/'opus-official/manifest.json')
assert len(tracked)==10057 and catalog['version']==official['version']==REV and official['upstreamRevision']==UP
evidence={}
def checked(name):
    b=(DEP/name).read_bytes()
    assert hashlib.sha1(b'blob '+str(len(b)).encode()+b'\0'+b).hexdigest()==tracked[PREFIX+name],name
    if name in catalog['sources']:assert sha(b)==catalog['sources'][name],name
    evidence[name]=sha(b)
    return b.decode()
def check(name,*markers):
    src=checked(name)
    assert all(s in src for s in markers),name
    return src
def trace(name,token):
    return name+':'+','.join(str(i) for i,s in enumerate(checked(name).splitlines(),1) if token in s)

check('brand-web.mjs','Only the catalog contract','official-catalog.json','/poster.jpg')
check('runtime.Dockerfile','styles/*/demo/stills','styles/*/poster.jpg','library/styleboard/img')
check(UI+'studioGalleryMedia.ts','resolveInspirationKey','video: inspiration.grid ?? inspiration.video')
check(UI+'FariStudioGalleryMedia.vue','muted loop playsinline','derivatives.value.videoFull, original, fallback')
check(UI+'FariStudioTemplatePreview.vue','[mirrored, primary, fallback]','onVideoError()')
check(LIB+'tools/site_media.sh','films o98 vid still thumb clip legacy/stills')
check(LIB+'tools/films_repo.sh','720p demo films')
check(LIB+'.github/workflows/pages.yml','styleboard/build.py','site-media.tar')
check(LIB+'tools/fetch.sh','voice | hdri | instruments')
media=json.loads(checked(UI+'studioInspirationMedia.json'))
styles=json.loads(checked('opuscar/official-catalog.json'))
films=json.loads(checked(LIB+'styleboard/films_repo.json'))
contract=check('opuscar/catalog.mjs','video: opuscarFilmsBase + style.slug + ".mp4"',films['base'])
gallery=load(OUT/'gallery.json')
author=gallery['rows']
wiki=load(R/'film-inputs/wiki.json')
archive=load(R/'film-inputs/narration-files.json')
assert not any(Path(f['name']).name in {'c1.json','c2.json'} for f in archive['files'])
with (R/'missing-inputs.csv').open(encoding='utf-8-sig') as f:
    reader=csv.reader(f)
    next(reader)
    pending=list(reader)
assert len(pending)==110 and {r[0] for r in pending}==set(codes)
all_files=[]
origins=[]
for code,(raw_n,der_n) in codes.items():
    rec=catalog['rows'][code]
    off=official['rows'][code]
    slug=off['slug']
    style=styles[int(code[1:])-1]
    assert style['slug']==slug and rec['id']==off['id']=='opuscar.'+slug
    demo=LIB+'styles/'+slug+'/demo/'
    src=media['items']['opuscar:'+slug]
    assert set(src)=={'g','p','v'} and src==rec['source']
    urls={k:media['base']+media[sub]+src[k] for k,sub in [('g','grid'),('p','poster'),('v','full')]}
    assert urls==rec['urls']
    assert 'preview:{"poster":"/fari/opuscar/styles/'+slug+'.jpg"}' in contract
    pub=load(R/'site-public'/(code+'.json'))
    assert pub['grid']==urls['g'] and pub['poster']==urls['p'] and pub['silent']
    assert pub['gridSHA256'][:8]==src['g'][-12:-4] and pub['posterSHA256'][:8]==src['p'][-13:-5]
    movie=load(R/'site-tracks'/(code+'.json'))
    assert movie['url']==urls['v'] and movie['commit']==REV and movie['id']==rec['id']
    assert movie['packetVerification'] and movie['decode'] and movie['audioBytesRequested']==0
    page=author[code]
    assert page['status']==200 and page['page']==off['gallery']
    assert set(page['urls']) <= set(page['allPublicPaths'])
    assert Counter(Path(u).suffix for u in page['urls'])=={'':3,'.md':2,'.mp4':2,'.avif':2,'.webp':15}
    assert films['base']+slug+'.mp4'==off['filmUrl']==rec['catalog']['video']
    assert films['films'][slug]==off['filmManifestOnly'] and off['filmUrl'] in page['urls']
    assert all(f['url'] in page['urls'] for f in off['frames'])
    local_poster='/fari/opuscar/styles/'+slug+'.jpg'
    refs=list(urls.values())+[local_poster]+page['allPublicPaths']
    origins.append(dict(编号=code,名称=style['cn'],影片=style['film_cn'],标识=slug,网格=urls['g'],海报=urls['p'],
        详情=urls['v'],详情画面帧数=movie['frames'],原作者回退=off['filmUrl'],内置海报=local_poster,发布页=page['page'],
        发布页本款路径=len(page['urls']),发布页同上轮=page['sha256']==off['pageSha256'],缺原件=raw_n,衍生图=der_n))
    paths={name:kind for c,label,kind,name in pending if c==code and label==rec['id']}
    assert len(paths)==raw_n+der_n and sum(v.startswith('可用') for v in paths.values())==der_n
    derive={}
    notes={}
    if code in ('T001','T004','T005'):
        manifest=[json.loads(l) for l in checked(demo+'SOURCES.jsonl').splitlines() if l.strip()]
        raw={r['file']:r for r in manifest}
        if code=='T005':
            assert set(paths)=={'assets/snd/c1.json','assets/snd/c2.json'}
            assert any(item['url'].startswith(archive['url'].replace('/metadata/','/download/')+'/') and
                       item['name']=='univ' for item in manifest)
            check(demo+'.gitignore','assets/')
            check(demo+'tools/wave.py','sr // 60','round(v / m, 3)')
            check(demo+'tools/prep.sh','78.10','40.38')
    elif code=='T042':
        targets={r['name'] for r in json.loads(checked(demo+'prompts/prompts.json'))}
        check(demo+'build.sh','not in git','gen/char_lookback_*.png','gen/eye_*.png')
        prep=checked(demo+'tools/prep.py')
        for key in targets:
            assert key in ('char_lookback','eye') or "'"+key+"'" in prep
            name='char' if key=='char_lookback' else key
            target,=[p for p in paths if p.startswith('assets/'+name+'.')]
            derive[target]='gen/'+key+'_*.png'
            notes[target]='build.sh:16–19' if key in ('char_lookback','eye') else 'tools/prep.py:36–39'
    elif code=='T056':
        check(demo+'CREDITS','not in git','not reproducible exactly')
        check(demo+'tools/extract.py','parts/<sheet>_<n>.png')
        sheets={x['file'] for x in json.loads(checked(demo+'tools/sheets.json'))['sheets']}
        for prefix,atlas in json.loads(checked(demo+'parts/index.json')).items():
            origin='src/sheet-'+prefix+'.png'
            assert origin in sheets
            for part in atlas['parts']:
                target='parts/'+prefix+'_'+str(part['id'])+'.png'
                derive[target]=origin
                notes[target]='tools/extract.py + parts/index.json'
    else:
        check(demo+'build.sh','not in git','gen/*.png')
        for i,line in enumerate(checked(demo+'tools/prep_all.sh').splitlines(),1):
            if not line.startswith('p '):continue
            _,key,label,*args=line.split()
            target='img/'+label+'.png'
            derive[target]='gen/'+key+'_*.png'
            notes[target]='tools/prep_all.sh:'+str(i)
    if der_n:
        assert set(derive)=={p for p in paths if paths[p].startswith('可用')}
        assert set(derive.values())=={p for p in paths if paths[p]=='原画'}
    for file,kind in paths.items():
        assert not file.startswith('/') and '..' not in file
        in_tree=[p for p in tracked if fnmatch.fnmatchcase(p,PREFIX+demo+file)]
        local=list((DEP/demo).glob(file))
        on_site=[u for u in refs if fnmatch.fnmatchcase(urlsplit(u).path,'*/'+file) or fnmatch.fnmatchcase(Path(urlsplit(u).path).name,Path(file).name)]
        assert not in_tree and not local and not on_site,(code,file,'Re-evaluate recovered input')
        origin=''
        if code in ('T001','T004'):
            item=raw[file]
            origin=item['page']
            rule='tools/prep.sh' if code=='T001' else 'tools/shots.py'
            reason=trace(demo+rule,Path(file).name if code=='T001' else file)
            assert not reason.endswith(':')
            if file.endswith('.pdf'):
                need='220 dpi 公报首页，网页文本无法代替原 PDF'
            else:
                assert wiki[item['name']]['code']==code
                need=f"连续原片画面 {item['w']}×{item['h']}，抽样图不含全时序"
        elif code=='T005':
            origin=archive['url']
            reason=demo+'tools/prep.sh:22–23 + tools/wave.py:6–9'
            need='需原 JSON，峰值由独立解说片段计算，合成画面不能无损还原'
        else:
            if file in derive:
                origin=derive[file]
                reason=demo+notes[file]
                need='可由对应原画预处理，已发布合成图缺少被遮挡内容或分层'
            else:
                origin=' | '.join(k for k,v in derive.items() if v==file)
                reason=demo+{'T042':'build.sh:2–19','T056':'CREDITS:3–10','T057':'build.sh:6–29'}[code]
                need='本地生成原画未提交，提示词不保证重现同一原图'
        all_files.append(dict(编号=code,模板=slug,类型=kind,工程路径=file,来源页或对应原画及衍生件=origin,
            工程依据=reason,原站列表=urls['g'],原站详情=urls['v'],海报=urls['p'],发布页=page['page'],备选视频=off['filmUrl'],
            固定工程目录命中=len(in_tree),展示路径命中=len(on_site),网页可恢复原件='未发现',缺口=need))
assert len(origins)==6 and len(all_files)==110
table('origins.csv',origins)
table('inputs.csv',all_files)
checks=dict(fari=REV,upstream=UP,entries=len(tracked),sourceSHA256=evidence,types=Counter(x['类型'] for x in all_files),
    documents=load(R/'site-public/entry.json'),galleryObserved=gallery['observed'],styles=len(origins),inputRows=len(all_files),
    matchedInputs=sum(x['展示路径命中']+x['固定工程目录命中'] for x in all_files))
(OUT/'checks.json').write_text(json.dumps(checks,indent=2,ensure_ascii=False)+'\n')
print('Verified',len(origins),'projects,',len(all_files),'inputs,',len(evidence),'Git files.',checks['types'])
