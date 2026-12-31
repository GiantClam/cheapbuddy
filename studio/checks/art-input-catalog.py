"""Inspect only public repository file names, branch and release metadata plus local filenames.
Run with --refresh to fetch metadata; no release attachment or movie is requested."""
from reference_catalog import project,report,load,save,version
import sys,os,fnmatch,subprocess,collections
from urllib.request import urlopen
from pathlib import Path

base='https://api.github.com/repos/lemomo-ai/lemo-opuscar/'
work=project/'.local/art-inputs'
output=report/'originals39/art-local' if '--originals39' in sys.argv else report/'art-inputs'
work.mkdir(exist_ok=True,parents=True)
def request(name,url):
    path=work/(name+'.json')
    if '--refresh' in sys.argv:
        with urlopen(base+url,timeout=35) as response:
            data=response.read()
        path.write_bytes(data)
    return load(path)
cases={code:load(report/'extended-repair'/(code+'.json')) for code in ['T042','T056','T057']}
patterns={p:(code,kind) for code,info in cases.items() for kind in ['missingOriginals','missingProcessed'] for p in info[kind]}
def hits(paths):
    result=collections.defaultdict(list)
    for file in paths:
        short='/'.join(file.split('/')[-2:])
        for pattern,(code,kind) in patterns.items():
            if fnmatch.fnmatchcase(short,pattern):
                result[code].append(file)
    return dict(result)
branches=request('branches','branches')
tags=request('tags','tags?per_page=100')
releases=request('releases','releases?per_page=100')
commits=collections.defaultdict(list)
for row in branches+tags:commits[row['commit']['sha']].append(row['name'])
inventory=[]
for rev,refs in commits.items():
    tree=request('git' if 'main' in refs else rev[:12],f'git/trees/{rev}?recursive=1')
    if tree['truncated'] or tree['sha']!=rev:raise ValueError('incomplete tree')
    files=[row['path'] for row in tree['tree'] if row['type']=='blob']
    if 'main' in refs:
        docs=[p for p in files if any(k in p for k in ['text-flash-cuts/demo/','comic-history/demo/','manga-panels/demo/']) and p.endswith(('.jpg','.png','.webp','index.json'))]
    inventory.append(dict(refs=refs,commit=rev,treeEntries=len(tree['tree']),files=len(files),matches=hits(files)))
releaseNames=[dict(ref=x['tag_name'],count=len(x['assets']),videos=sum(i['name'].endswith('.mp4') for i in x['assets']),
    other=[i['name'] for i in x['assets'] if not i['name'].endswith('.mp4')]) for x in releases]
tracked=subprocess.check_output(['git','-C',str(project/'.local/sources/fari'),'ls-files'],env=dict(os.environ,GIT_INDEX_FILE=str(project/'.local/findex'),GIT_NO_LAZY_FETCH='1'),text=True).splitlines()
def local_files():
    for folder,dirs,files in os.walk(project.parent):
        dirs[:]=[d for d in dirs if d not in ('.git','node_modules','art-inputs')]
        for f in files:
            if f.endswith(('.png','.jpg')): yield str(Path(folder,f).relative_to(project.parent))
local=list(local_files())
data=dict(source=version,upstream=base,trees=inventory,artPaths=docs,releases=releaseNames,
          gitEntries=len(tracked),gitMatches=hits(tracked),projectImageNames=len(local),projectMatches=hits(local),
          inputs={k:{kind:v[kind] for kind in ('missingOriginals','missingProcessed')} for k,v in cases.items()})
save(output/'catalog.json',data)
print(len(inventory),'trees',sum(row['treeEntries'] for row in inventory),'tree entries;',len(releases),'releases;',len(local),'local jpg/png files')
print('upstream matches',[r['matches'] for r in inventory],'Fari matches',data['gitMatches'],'project matches',data['projectMatches'])
