"""Assemble original T098 visual tiles with a resumable local cache.

The film contains its own shipping vectors. Neither mesh preparation script
uses tss.json, so do not issue an unrelated Overpass query.
"""
from pathlib import Path
from urllib.request import urlopen
from urllib.parse import urlsplit
import hashlib
import io
import subprocess
import sys
import urllib.request
from PIL import Image

root=Path(__file__).resolve().parents[2]
work=root/'.local/opus-repair'
demo=work/'library/styles/map-explainer/demo'
cache=work/'map-tiles'
cache.mkdir(exist_ok=True)
(demo/'raw').mkdir(exist_ok=True)
def cached(req,timeout=25):
    url=req.full_url
    u=urlsplit(url)
    assert req.get_method()=='GET' and u.scheme=='https' and (
        (u.hostname=='s3.amazonaws.com' and u.path.startswith('/elevation-tiles-prod/terrarium/') and u.path.endswith('.png')) or
        (u.hostname=='tiles.maps.eox.at' and u.path.startswith('/wmts/1.0.0/s2cloudless_3857/default/g/') and u.path.endswith('.jpg')))
    target=cache/hashlib.sha256(url.encode()).hexdigest()
    if not target.is_file():
        with urlopen(req,timeout=min(timeout,25)) as resp: data=resp.read(1<<20)
        with Image.open(io.BytesIO(data)) as im:
            assert im.size==(256,256) and im.format in ('PNG','JPEG')
            im.verify()
        target.write_bytes(data)
    return io.BytesIO(target.read_bytes())

urllib.request.urlopen=cached
for name,prepare in [('fetch.py','prep.py'),('fetch_wide.py','prep_wide.py'),('fetch_world.py',None)]:
    script=demo/'tools'/name
    source=script.read_text().split("tss = os.path.join(RAW, 'tss.json')")[0]
    sys.argv=[str(script),str(demo)]
    exec(compile(source,str(script),'exec'),dict(__name__='__main__',__file__=str(script)))
    if prepare: subprocess.run([sys.executable,'-I',str(script.with_name(prepare)),str(demo)],check=True)

subprocess.run([sys.executable,'-I',str(demo/'tools/bake.py'),str(demo)],check=True)
