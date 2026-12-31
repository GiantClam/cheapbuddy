"""Read only the pinned, already-local MP4 library into the isolated Studio sandbox."""
import os, hashlib, json, subprocess, tempfile
from pathlib import Path
from collections import Counter

root = Path(__file__).resolve().parents[2]
local = root / '.local'
os.chdir(root)
os.environ.update(GIT_NO_LAZY_FETCH='1', GIT_ALLOW_PROTOCOL='file', GIT_TERMINAL_PROMPT='0')
for name in ['.local/original-media/a.mp4','.local/runtime/build/web/assets/a.mp4','.local/runtime/apps/web/public/assets/a.mp4','.local/runtime/build/cheapbuddy/assets/a.mp4']:
    subprocess.run(['git','check-ignore','-q',name],check=True)
version = 'b6094a6c5fb87e6472a0ae2e2e6e549ed54c2692'
prefix = 'services/web/toonflow/deploy/modes/'
public = {'showcase':'fari-showcase','anatomy-media':'fari-anatomy','skill-media':'fari-skills'}
assets = [local/'runtime'/part/'assets' for part in ('apps/web/public','build/web','build/cheapbuddy')]
cache = local/'original-media'/version
out = root/'test-results/studio/original-media'
out.mkdir(exist_ok=True)
git = ['git','-C',str(local/'sources/fari')]
tree = subprocess.check_output(git+['ls-tree','-r',version,'--',prefix],text=True)
items = {}
for line in tree.splitlines():
    attr,path = line.split('\t',1)
    if not path.endswith('.mp4'): continue
    folder,name = path[len(prefix):].split('/')
    assert folder in public and Path(name).name==name and attr.startswith('100644 blob ')
    items[folder,name] = attr.split()[-1]
assert Counter(f for f,n in items)==dict(showcase=8,**{'anatomy-media':9,'skill-media':32})
def verify(data,oid):
    if hashlib.sha1(b'blob %d\0'%len(data)+data).hexdigest()!=oid:
        raise ValueError('Pinned library mismatch '+oid)
def safe(path):
    if local.is_symlink() or local not in path.resolve().parents or path.is_symlink():
        raise ValueError('Refusing path outside local sandbox')
report=[]
for folder,subdir in public.items():
    for (src,name),oid in sorted(items.items()):
        if src!=folder:continue
        path=cache/folder/name
        safe(path)
        path.parent.mkdir(exist_ok=True,parents=True)
        if path.exists():
            data=path.read_bytes()
            verify(data,oid)
        else:
            data=subprocess.check_output(git+['cat-file','blob',oid])
            verify(data,oid)
            with tempfile.NamedTemporaryFile(dir=path.parent) as temp:
                temp.write(data)
                temp.flush()
                os.link(temp.name,path)
        for target in assets:
            dest=target/subdir/name
            safe(dest)
            if not dest.parent.is_dir():raise RuntimeError('Build local Studio first')
            if dest.exists() and not os.path.samefile(path,dest):
                verify(dest.read_bytes(),oid)
                with tempfile.TemporaryDirectory(dir=dest.parent) as work:
                    os.link(path,Path(work)/name)
                    os.replace(Path(work)/name,dest)
            if not dest.exists():os.link(path,dest)
            assert os.path.samefile(path,dest)
        report.append(dict(source=prefix+folder+'/'+name,blob=oid,bytes=len(data),
                           sha256=hashlib.sha256(data).hexdigest(),asset='/assets/'+subdir+'/'+name))
    print(folder, len(report),'verified and linked (cumulative)', flush=True)
(out/'library.json').write_text(json.dumps(dict(version=version,assets=report),indent=2)+'\n')

# Optional decode check uses video streams only. No source media goes in the report.
if os.environ.get('CB_VERIFY_LOCAL_FRAMES')=='1':
    frames={}
    for row in report:
        path=cache/row['source'][len(prefix):]
        stats=json.loads(subprocess.check_output([str(local/'bin/ffprobe'),'-v','error','-protocol_whitelist','file',
                     '-select_streams','v:0','-count_frames','-show_entries',
                     'stream=width,height,codec_name,avg_frame_rate,duration,nb_frames,nb_read_frames',
                     '-of','json',str(path)],stderr=subprocess.STDOUT))
        video,=stats['streams']
        assert int(video['nb_read_frames'])==int(video['nb_frames'])>0
        frames[row['asset']]=dict(sha256=row['sha256'],**video)
    (out/'frames.json').write_text(json.dumps(frames,indent=2)+'\n')
    print('Decoded',sum(int(x['nb_read_frames']) for x in frames.values()),'frames in',len(frames),'videos')
