"""Validate public stills for the same set of Fari gallery cards. No film requests."""
from reference_catalog import *
from PIL import Image
from concurrent.futures import ThreadPoolExecutor
def resolve(name):
    f=cache/'artwork'/name
    try:
        assert re.fullmatch('[A-Za-z0-9_.-]+-[0-9a-f]{8}\\.webp',name)
        data=f.read_bytes() if f.exists() else subprocess.check_output(['curl','-q','-fsS','--proto','=https','--connect-timeout','12','--max-time','30','--retry','2','--retry-all-errors','--max-filesize','4194304','https://media.farivideo.com/previews/studio-inspiration/'+name],stderr=subprocess.PIPE)
        digest=sha(data)
        assert digest.startswith(name[-13:-5]) and data[:4]==b'RIFF' and data[8:12]==b'WEBP',digest
        if not f.exists():f.write_bytes(data)
        with Image.open(f) as im:
            im.load()
            return name,dict(sha256=digest,size=im.size)
    except Exception as e:
        print('poster unavailable',name,str(e)[:90],flush=True)
        return name,None
if __name__=='__main__':
    (cache/'artwork').mkdir(exist_ok=True,parents=True)
    names=sorted({v['source']['p'] for v in load(report/'catalog.json')['rows'].values() if 'p' in v['source']})
    with ThreadPoolExecutor(max_workers=4) as pool:
        posters=dict(pool.map(resolve,names))
    save(report/'posters.json',posters)
    print(len(posters),sum(bool(v)for v in posters.values()))
    if not all(posters.values()):raise SystemExit(1)
