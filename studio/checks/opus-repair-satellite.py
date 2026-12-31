"""Fetch only the r2025 plate used by both selected T086 moments.

The other source windows use a total of ~3.5 GB. Retain the pinned demo's
ordering, selection and all original image processing, with bounded parallel
readers and a resumable GET cache to avoid restarting an entire acquisition.
"""
from pathlib import Path
import sys
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import shutil
import subprocess
import runpy
import io
import numpy as np

root=Path(__file__).resolve().parents[2]
work=root/'.local/opus-repair'
demo=work/'library/styles/satellite-briefing/demo'
tools=demo/'tools'
raw=demo/'assets/raw'
plate=demo/'assets/plates'
cache=work/'sat-chunks'
cache.mkdir(exist_ok=True)
saved=demo/'assets/raw/landsat/r2025'
module=runpy.run_path(str(tools/'fetch_landsat.py'))
src=module['main'].__globals__
http=src['http']
spec=json.loads((tools/'plates_spec.json').read_text())['r2025']
original=json.loads((plate/'plates.json').read_text())['r2025']
def cached(url,data=None):
    if not url.startswith(src['DATA']+'/'): return http(url,data,timeout=25)
    assert not data
    target=cache/hashlib.sha256(url.encode()).hexdigest()
    if target.exists(): return target.read_bytes()
    response=http(url,timeout=24,tries=3)
    np.load(io.BytesIO(response),allow_pickle=False)
    target.write_bytes(response)
    return response

src['http']=cached
src['ThreadPoolExecutor']=lambda n:ThreadPoolExecutor(max_workers=2)
scenes=src['choose'](spec,src['search'](spec))
assert [q['id'] for q in scenes]==[q['id'] for q in original['scenes']]
def get(row):
    try:
        with (raw/'manifest.jsonl').open('a') as log:
            src['fetch_scene'](str(demo),'r2025',spec,row,log)
        print('available',row['id'],flush=True)
    except Exception as exc:
        print('retry required',row['id'],type(exc).__name__,flush=True)
with ThreadPoolExecutor(2) as ex:
    list(ex.map(get,scenes))
sys.argv=[str(tools/'fetch_landsat.py'),str(demo),'r2025']
src['main']()
for task in ('plates.py','bmng.py','mapfield.py'):
    argv=[sys.executable,'-I',str(tools/task),str(demo)]
    if task=='plates.py':argv.append('r2025')
    subprocess.run(argv,check=True)
    if task=='plates.py':
        rebuilt=json.loads((plate/'plates.json').read_text())['r2025']
        (work/'sat-rebuilt.json').write_text(json.dumps(rebuilt,indent=1)+'\n')
# Preserve the pinned calibration and vector data. Intermediate processing
# writes diagnostics to these paths as a side effect.
library=root/'studio/fari/services/web/toonflow/deploy/opuscar/library'
for path in ['assets/plates/plates.json','assets/vectors.json']:
    shutil.copyfile(library/'styles/satellite-briefing/demo'/path,demo/path)
