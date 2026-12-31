"""Search original names over repository histories without fetching video/audio blobs.
Default offline, --refresh updates Git refs, public page HTML and metadata, no releases.
Snapshots created externally: the author's textures.tar and hdri.tar, both checksum-verified.
"""
import collections, csv, fnmatch, os, re, subprocess, sys, tarfile
from pathlib import Path
from urllib.request import urlopen
from urllib.parse import urlparse
from reference_catalog import project,report,save,load,sha,version

root=project/'.local/originals39/art'
dest=report/'originals39/art'
root.mkdir(exist_ok=True,parents=True)
dest.mkdir(exist_ok=True,parents=True)
repos={'author':'lemomo-ai/lemo-opuscar','lemo-opuscar-films':'lemomo-ai/lemo-opuscar-films',
       'farivideo':'MedrixAI/farivideo','Fari-Web-Download':'MedrixAI/Fari-Web-Download',
       'lemo-animi':'lemomo-ai/lemo-animi','lemo-wake':'lemomo-ai/lemo-wake','lemomo-ai':'lemomo-ai/lemomo-ai'}
slugs={'T042':'text-flash-cuts','T056':'comic-history','T057':'manga-panels'}
prefix='services/web/toonflow/deploy/opuscar/library/'
refresh='--refresh' in sys.argv
catalog=load(report/'art-inputs/catalog.json')
assert catalog['source']==version
patterns={p:(code,kind) for code,row in catalog['inputs'].items() for kind,files in row.items() for p in files}
assert len(patterns)==97 and sum(k[1]=='missingOriginals' for k in patterns.values())==29

def shell(*args,offline=True):
    env={**os.environ,'GIT_TERMINAL_PROMPT':'0','GIT_OPTIONAL_LOCKS':'0'}
    if offline:env['GIT_NO_LAZY_FETCH']='1'
    return subprocess.check_output(args,env=env,timeout=150).decode().strip()

def git(name,*args,offline=True):
    return shell('git','-C',root/(name+'.git'),*args,offline=offline)

def check(paths):
    hits=collections.defaultdict(list)
    for path in paths:
        key=Path(path).name.lower()
        if not key.endswith(('.png','.jpg','.jpeg','.webp','.avif','.tif','.tiff','.psd')):continue
        for pat in patterns:
            if fnmatch.fnmatchcase(Path(key).stem,Path(pat).stem.lower()):
                hits[pat].append(path)
    return dict(hits)

def history(name):
    repo=repos[name]
    folder=root/(name+'.git')
    if refresh:
        if not folder.exists():
            shell('git','clone','--quiet','--bare','--filter=blob:none','--no-checkout',f'https://github.com/{repo}.git',folder,offline=False)
        assert git(name,'remote','get-url','origin')==f'https://github.com/{repo}.git'
        git(name,'fetch','--quiet','--filter=blob:none','--no-write-fetch-head','origin',
            '+refs/heads/*:refs/heads/*','+refs/tags/*:refs/tags/*',
            '+refs/pull/*/head:refs/review/*','+refs/pull/*/merge:refs/merges/*',offline=False)
    assert git(name,'rev-parse','--is-shallow-repository')=='false'
    refs=git(name,'for-each-ref','--format=%(refname) %(objectname)')
    names=sorted(set(git(name,'-c','core.quotePath=false','log','--full-history','--all','-m','--name-only',
                         '--pretty=format:','--no-renames','-z').split('\0'))-{''})
    hit=check(names)
    files=[p for p in names if re.search(r'(?i)\.(?:png|webp|jpe?g|tiff?|avif|psd|zip|tar|7z|tgz|gz)$',p) and any(s in p for s in slugs.values())]
    return dict(repo=repo,head=git(name,'rev-parse','HEAD'),refCount=dict(collections.Counter(
        line.split('/')[1] for line in refs.splitlines())),refsSHA256=sha(refs.encode()),
        commits=int(git(name,'rev-list','--all','--count')),uniquePaths=len(names),
        pathsSHA256=sha('\n'.join(names).encode()),styleMedia=files,matches=hit)

def gh(path):
    import json
    return json.loads(shell('gh','api',path,offline=False))

def discussion():
    out={}
    terms=r'(?i)comic-history|text-flash-cuts|manga-panels|KOMA ONE|一块纸|身后|sheet-[a-z]{2}[.]png|char_lookback|aim_you|her_umbrella'
    for kind in ['issues','issues/comments','pulls/comments']:
        n=author=0
        matches=[]
        for i in range(1,100):
            q='state=all&' if kind=='issues' else ''
            rows=gh(f'repos/{repos["author"]}/{kind}?{q}per_page=100&page={i}')
            for x in rows:
                n+=1
                byAuthor=x.get('user',{}).get('login')=='lemomo-ai'
                author+=int(byAuthor)
                text=(x.get('title') or '')+'\n'+(x.get('body') or '')
                if re.search(terms,text) or byAuthor and re.search(r'(?i)\.(png|zip|tgz|7z)\b|github.com/user-attachments/',text):
                    matches.append(x['html_url'])
            if len(rows)<100:break
        out[kind]=dict(count=n,byAuthor=author,relevantURLs=matches)
    return out

def metadata(repo):
    rel=gh(f'repos/{repo}/releases?per_page=100')
    runs=gh(f'repos/{repo}/actions/artifacts?per_page=100')
    assert len(rel)<100 and runs['total_count']==len(runs['artifacts'])
    result=[]
    for r in rel:
        assets=r['assets']
        if len(assets)>=100:
            expanded=[]
            for i in range(1,100):
                page=gh(f'repos/{repo}/releases/{r["id"]}/assets?per_page=100&page={i}')
                expanded.extend(page)
                if len(page)<100:break
            assert len(expanded)>=len(assets)
            assets=expanded
        names=[a['name'] for a in assets]
        result.append(dict(tag=r['tag_name'] if repo.startswith('lemomo-ai/') else 'staging' if r['tag_name'].startswith('studio-staging') else 'other',
                    assets=len(assets),videoNames=sum(x.endswith('.mp4') for x in names),
                    other=[dict(name=a['name'],size=a['size'],digest=a.get('digest')) for a in assets if not a['name'].endswith('.mp4')],
                    matches=check(names)))
    return dict(releases=result,workflowItems=len(runs['artifacts']),
                workflowNames=sorted(set(x['name'] for x in runs['artifacts'])),
                largestWorkflowBytes=max([a['size_in_bytes'] for a in runs['artifacts']] or [0]))

def gallery(code,slug,lang):
    page=f'https://lemomo-ai.github.io/lemo-opuscar/{"zh/" if lang=="zh" else ""}styles/{slug}/'
    destfile=root/(lang+'-'+slug+'.html')
    if refresh:
        with urlopen(page,timeout=30) as r:
            assert r.status==200 and r.headers.get_content_type()=='text/html'
            doc=r.read()
        destfile.write_bytes(doc)
    data=destfile.read_bytes()
    refs=sorted(set(urlparse(k).path for k in re.findall(r'(?:href|src|data-src|poster)="([^"]+)"',data.decode())))
    urls=[x for x in refs if re.search(r'(?i)[.](?:webp|jpe?g|png|mp4|zip|tgz|tar|gif|7z)$',x) and (slug in x or not x.endswith(('.jpg','.webp')))]
    assert any(f'/{slug}.mp4' in x for x in urls)
    return dict(code=code,lang=lang,url=page,sha256=sha(data),media=urls,matches=check(refs))

def main():
    records=[history(name) for name in repos]
    for rec in records:print(rec['repo'],rec['commits'],rec['uniquePaths'],rec['matches'],flush=True)
    trees=[]
    for code,slug in slugs.items():
        relative='styles/'+slug
        triple=[git(repo,'rev-parse',rev+':'+path) for repo,rev,path in [
            ('author','HEAD',relative),('farivideo',version,prefix+relative),('farivideo','HEAD',prefix+relative)]]
        trees.append(dict(code=code,slug=slug,author=triple[0],fariPinned=triple[1],fariHead=triple[2],allEqual=len(set(triple))==1))
    info=root/'metadata.json'
    if refresh:
        data={name:metadata(repo) for name,repo in repos.items() if name in ('author','farivideo','lemo-opuscar-films','Fari-Web-Download')}
        save(info,dict(publicDiscussion=discussion(),packages=data))
    metadataRows=load(info)
    packs=metadataRows['packages']['author']['releases']
    known={a['name']:a for r in packs if r['tag']=='assets' for a in r['other']}
    images=[]
    for path in (root/'textures.tar',project/'.local/opus-repair/hdri.tar'):
        h=sha(path.read_bytes())
        assert known[path.name]['digest']=='sha256:'+h and path.stat().st_size==known[path.name]['size']
        with tarfile.open(path,'r:') as arc:
            names=[x.name for x in arc if x.isfile()]
        images.append(dict(name=path.name,digest=h,files=names,matches=check(names)))
    sites=[gallery(k,v,lang) for k,v in slugs.items() for lang in ('en','zh')]
    allset=records+images+sites+[r for pack in metadataRows['packages'].values() for r in pack['releases']]
    save(dest/'sources.json',dict(pinned=version,history=records,trees=trees,**metadataRows,packs=images,gallery=sites,
         criterion='case-insensitive basename stem against PNG/JPEG/TIFF/WebP/AVIF/PSD, including nonstandard directories',
         countOfPatterns=len(patterns),totalCommits=sum(r['commits'] for r in records)))
    with open(dest/'checks.csv','w',encoding='utf-8-sig',newline='') as f:
        w=csv.writer(f)
        w.writerow(['工程','种类','路径或模式','历史路径候选','作者画廊候选','图片包候选','发布附件候选'])
        for p,(code,kind) in sorted(patterns.items(),key=lambda x:(x[1],x[0])):
            w.writerow([code,'原件' if kind=='missingOriginals' else '衍生',p]+
                       [sum(len(x['matches'].get(p,[])) for x in values) for values in (records,sites,images,allset[len(records)+len(images)+len(sites):])])
    print('review',metadataRows['publicDiscussion'],flush=True)
    if any(x['matches'] for x in allset) or not all(t['allEqual'] for t in trees):
        raise SystemExit('Review source candidates or style changes in sources.json')
if __name__=='__main__':main()
