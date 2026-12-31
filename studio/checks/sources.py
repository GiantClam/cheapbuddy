"""Verify the local copies against pinned Git tree entries without downloading any files."""
import os, subprocess, hashlib, json
from pathlib import Path
from collections import Counter
root=Path(__file__).resolve().parents[2]
os.chdir(root)
versions={'fari':'b6094a6c5fb87e6472a0ae2e2e6e549ed54c2692',
          'toonflow':'2112d7cd65374d11ce67f64790705618c261f597',
          'cheapbuddy':'89c39b3a3d85995f656a5faeb0c44b6cb904ede2'}
def git(repo,*args):
    return subprocess.check_output(['git','-C',repo,*args],env={**os.environ,'GIT_NO_LAZY_FETCH':'1'})
def entries(name):
    for line in git('.local/sources/'+name,'ls-tree','-r','-z',versions[name]).split(b'\0'):
        if not line: continue
        meta,filename=line.split(b'\t',1)
        mode,kind,oid=meta.split()
        if kind == b'blob':
            yield filename.decode(),oid.decode()
def oid(path):
    data=os.readlink(path).encode() if path.is_symlink() else path.read_bytes()
    return hashlib.sha1(b'blob %d\0'%len(data)+data).hexdigest()
stats=Counter()
missing=[]
changed=[]
for name in ['fari','toonflow']:
    for file,expected in entries(name):
        category=name
        path=Path('studio',name,file)
        if name=='fari':
            if file.startswith('services/web/public/fari/'):
                category='web/public'
                base=Path(file.removeprefix('services/web/'))
                if base.is_file():path=base
            elif file.startswith(('services/web/toonflow/','services/web/src/','services/admin/','services/gateway/')):
                category='/'.join(file.split('/')[1:3]) if file.startswith('services/web/') else file.split('/')[1]
            elif file.startswith('packages/') or file in ('package.json','pnpm-lock.yaml','pnpm-workspace.yaml','services/web/package.json','services/web/tailwind.config.ts','services/web/tsconfig.json'):
                category='workspace'
            else:continue
        if not path.is_file() and not path.is_symlink():
            missing.append(file)
        elif oid(path)!=expected:
            changed.append(file)
        else:
            stats[category]+=1
result={'pinned':versions,'base':git('.','rev-parse','HEAD').decode().strip(),'verified':stats,
        'missing':missing,'changed':changed}
out=Path('test-results/studio')
out.mkdir(exist_ok=True,parents=True)
(out/'sources.json').write_text(json.dumps(result,indent=2,ensure_ascii=False))
print(stats,'missing',Counter(Path(f).suffix for f in missing),'changed',changed[:4])
if result['base']!=versions['cheapbuddy'] or changed or any(not f.endswith(('.mp4','.mp3','.webm','.wav','.m4a')) for f in missing):
    raise SystemExit(1)
