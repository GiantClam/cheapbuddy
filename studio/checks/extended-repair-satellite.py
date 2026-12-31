"""Rebuild missing T086 image layers in batches using fixed Fari tools and public Landsat records.
Run .local/opus-repair/venv/bin/python -B studio/checks/extended-repair-satellite.py [--fetch] [names].
Only --fetch may query the original API. The 2025 and base map inputs are from opus-repair.
"""
import hashlib
import json
import os
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import runpy
import shutil
import subprocess
import sys
from threading import Lock
import io

import numpy as np

root = Path(__file__).resolve().parents[2]
work = root/'.local/extended-repair'
src = root/'.local/opus-repair/library/styles/satellite-briefing/demo'
fixed = root/'studio/fari/services/web/toonflow/deploy/opuscar/library/styles/satellite-briefing/demo'
out = root/'test-results/studio/reference/extended-repair'
demo = work/'T086'
raw = demo/'assets/raw/landsat'
tools = demo/'tools'
meta = demo/'assets/plates/plates.json'
fetch = '--fetch' in sys.argv
lock = Lock()
sha = lambda data: hashlib.sha256(data).hexdigest()

def save(path, data):
    path.write_text(json.dumps(data,ensure_ascii=False,indent=1)+'\n')

def setup():
    out.mkdir(parents=True,exist_ok=True)
    if not demo.exists():
        shutil.copytree(src,demo,ignore=shutil.ignore_patterns('raw','__pycache__'))
    raw.mkdir(parents=True,exist_ok=True)
    for name in ('landsat/r2025.npz', 'gibs/ca.jpg', 'ne'):
        target = raw.parent/name
        target.parent.mkdir(parents=True,exist_ok=True)
        if not target.exists():
            target.symlink_to(src/'assets/raw'/name)
    for path in ('tools/fetch_landsat.py','tools/plates_spec.json','tools/plates.py','tools/growth.py','film.js','index.html'):
        assert (demo/path).read_bytes()==(fixed/path).read_bytes(), path

def run(name):
    spec = specs[name]
    record = out/f'T086-{name}.json'
    if record.is_file() and (meta.parent/(name+'.jpg')).is_file():
        stored = json.loads(record.read_text())
        if all(sha((meta.parent/k).read_bytes())==v for k,v in stored['files'].items()):
            print(name,'cached',flush=True)
            return
    original = pinned[name]
    if name=='r2025':
        return plate(name,record,original)
    env = runpy.run_path(str(tools/'fetch_landsat.py'))['main'].__globals__
    http = env['http']
    tmp = work/'chunks'/name
    tmp.mkdir(parents=True,exist_ok=True)

    def cached(url,data=None):
        assert url==env['STAC'] or url.startswith(env['DATA']+'/')
        key = tmp/sha(url.encode()+(data or b''))
        if key.exists():
            return key.read_bytes()
        if not fetch:
            raise FileNotFoundError(url)
        body = http(url,data,timeout=45,tries=3)
        if data is not None:
            # Retain only the public scene fields the selection algorithm uses.
            obj = json.loads(body)
            obj = {'features':[{'id':f['id'],'bbox':f['bbox'],'properties':{k:v for k,v in f['properties'].items()
                    if k in ('datetime','eo:cloud_cover','landsat:wrs_path','landsat:wrs_row')}} for f in obj['features']]}
            body = json.dumps(obj).encode()
        else:
            np.load(io.BytesIO(body),allow_pickle=False)
        key.write_bytes(body)
        return body

    env['http'] = cached
    env['ThreadPoolExecutor'] = lambda n:ThreadPoolExecutor(2)
    scenes = env['choose'](spec,env['search'](spec))
    intended = [s['id'] for s in original['scenes'] if not s.get('fill')]
    assert [s['id'] for s in scenes]==intended, (name,[s['id'] for s in scenes],intended)
    print(name,'pinned scene selection verified',len(scenes),flush=True)
    def acquire(row):
        buf = io.StringIO()
        try:
            env['fetch_scene'](str(demo),name,spec,row,buf)
            lines = buf.getvalue()
            with lock:
                with (raw.parent/'manifest.jsonl').open('a') as log:
                    log.write(lines)
                for line in lines.splitlines():
                    (tmp/sha(json.loads(line)['url'].encode())).unlink(missing_ok=True)
            print(name,row['id'],'ok',flush=True)
        except Exception as e:
            print(name,row['id'],str(e)[:130],flush=True)
    with ThreadPoolExecutor(3) as pool:
        list(pool.map(acquire,scenes))
    sys.argv = [str(tools/'fetch_landsat.py'),str(demo),name]
    env['main']()
    plate(name,record,original)
    (raw/(name+'.npz')).unlink()
    directory = raw/(name+('_nearest' if spec.get('resampling')=='nearest' else ''))
    if directory.is_dir(): shutil.rmtree(directory)
    shutil.rmtree(tmp)

def plate(name,record,original):
    # Isolate the metadata writer. Keep the pinned table and camera registration for playback.
    stage = work/('plate-'+name)
    target = stage/'assets/plates'
    target.mkdir(parents=True,exist_ok=True)
    if not (target.parent/'raw').exists():
        (target.parent/'raw').symlink_to(raw.parent)
    subprocess.run([sys.executable,'-I',str(tools/'plates.py'),str(stage),name],check=True)
    rebuilt = json.loads((target/'plates.json').read_text())[name]
    result = dict(name=name,pinned=original,rebuilt=rebuilt,
                  sameSceneIds=[s['id'] for s in rebuilt['scenes']]==[s['id'] for s in original['scenes']],
                  files={name+ext:sha((target/(name+ext)).read_bytes()) for ext in ('.jpg','_w.png')})
    for filename in result['files']:
        shutil.copyfile(target/filename,meta.parent/filename)
    save(record,result)
    shutil.rmtree(stage)

if __name__=='__main__':
    setup()
    specs = json.loads((tools/'plates_spec.json').read_text())
    pinned = json.loads((fixed/'assets/plates/plates.json').read_text())
    names = [a for a in sys.argv[1:] if a!='--fetch'] or ['r2025','r1989','ko2001','ko2009','ko2025','la2025','mu2025','r2000','r2009','r2014','r1977']
    assert set(names) <= specs.keys()
    failed = []
    for name in names:
        try:
            run(name)
        except Exception as e:
            failed.append(name)
            print('failed',name,repr(e),flush=True)
        if all((meta.parent/(p+'_w.png')).exists() for p in ('ko2001','ko2009')) and not (meta.parent/'ko_grow.png').exists():
            subprocess.run([sys.executable,'-I',str(tools/'growth.py'),str(demo)],check=True)
    if failed:
        raise SystemExit('retry '+str(failed))
