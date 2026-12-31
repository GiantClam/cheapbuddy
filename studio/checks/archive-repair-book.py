"""Read two public-domain JP2 pages and the original ZIP directory via range reads."""
from pathlib import Path
import runpy
globals().update(runpy.run_path(str(Path(__file__).with_name('archive-repair.py'))))
code='T002';s=sources(code)['goodmorning']
path=raw(code,'goodmorning')
path.parent.mkdir(exist_ok=True,parents=True)
meta={'url':s['url'],'credit':s['credit'],'license':s['license'],'pages':{},'ranges':[]}
def portion(offset,n):
    f=path.parent/f'zip-{offset}-{n}'
    assert offset>=0 and 0<n<=6000000
    if not f.exists():
        for i in range(4):
            try:fetch(s['url'],f,n,[offset]);break
            except Exception:
                if i==3:raise
                time.sleep(i+1)
    meta['ranges'].append(dict(offset=offset,size=n,sha256=digest(f)))
    return f.read_bytes()
size=57264413
with (path.parent/'pages-only.zip').open('w+b') as f:
    f.seek(size-65536);f.write(portion(size-65536,65536));f.flush()
    with zipfile.ZipFile(f)as z:
        for leaf in ['0007','0034']:
            info=next(r for r in z.infolist() if r.filename.endswith('_'+leaf+'.jp2'))
            f.seek(info.header_offset);f.write(portion(info.header_offset,info.compress_size+512));f.flush()
            b=z.read(info)
            p=path.parent/'jpg'/('leaf_'+leaf+'.jpg');p.parent.mkdir(exist_ok=True)
            Image.open(io.BytesIO(b)).convert('L').save(p,quality=92)
            meta['pages'][leaf]=dict(name=info.filename,crc32=hex(info.CRC),jp2SHA256=sha(b),jpegSHA256=digest(p))
            print(leaf,info.filename,flush=True)
write(out/code/'sources/goodmorning.json',meta)
