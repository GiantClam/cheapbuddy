"""Stage original Opuscar visual inputs in a local scratch copy of Fari.

Usage: python3 studio/checks/opus-repair-assets.py [--fetch].
With --fetch, only fetch public visual assets and the Git tree. Do not run
full build.sh, synthesize voices, fetch score samples or download footage.
"""
import concurrent.futures
import hashlib
import json
from pathlib import Path
import shutil
import re
import subprocess
import sys
import tarfile
import time
import urllib.request

root = Path(__file__).resolve().parents[2]
source = root/'.local/runtime/apps/server/src/utils/workspace/opuscar'
work = root/'.local/opus-repair'
out = root/'test-results/studio/reference/opus-repair'
lib = work/'library'
styles = lib/'styles'
revision = '439b98af08b04400f8fd8a8dd19cd773c0c96532'
repo = 'lemomo-ai/lemo-opuscar'
fetch = '--fetch' in sys.argv
for folder in (work, out): folder.mkdir(exist_ok=True, parents=True)
if not lib.exists(): shutil.copytree(source/'library',lib,ignore=shutil.ignore_patterns('.venv','__pycache__'))
assets = {}
py = work/'venv/bin/python'

def digest(body): return hashlib.sha256(body).hexdigest()
def save(path, data):
    path.parent.mkdir(exist_ok=True, parents=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=1)+'\n')
def get(target, url, check=None):
    assert target.resolve().is_relative_to(work) and url.startswith('https://')
    for attempt in range(3):
        try:
            if target.exists():
                body=target.read_bytes()
            elif fetch:
                req=urllib.request.Request(url,headers={'User-Agent':'LemoOpuscar/1.0 (https://github.com/lemomo-ai/lemo-opuscar)'})
                with urllib.request.urlopen(req,timeout=35) as res:
                    body=res.read(32*1024**2)
            else:
                raise FileNotFoundError(target.name)
            assert 48 < len(body) < 32*1024**2 and not body[:400].lower().strip().startswith((b'<!doctype html', b'<html'))
            if check: assert check(body)
            if not target.exists():
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(body)
            assets[str(target.relative_to(work))]={'url':url, 'sha256':digest(body), 'size':len(body)}
            return body
        except Exception as exc:
            if not fetch or attempt==2 or target.exists() or getattr(exc,'code',None) in (401,403,404,429):
                print('missing',target.name,type(exc).__name__,str(exc)[:80],flush=True)
                return None
            time.sleep(2+2*attempt)

def inventory():
    upstream=get(work/'upstream-tree.json',f'https://api.github.com/repos/{repo}/git/trees/{revision}?recursive=1')
    tree=json.loads(upstream)
    assert tree['sha']==revision and tree['truncated'] is False
    prefix='services/web/toonflow/deploy/opuscar/library/'
    fixed=root/'studio/fari'/prefix
    def blob_hash(path):
        data=path.read_bytes()
        return hashlib.sha1(b'blob %d\0'%len(data)+data).hexdigest()
    a={v['path']:v['sha'] for v in tree['tree'] if v['type']=='blob'}
    b={str(path.relative_to(fixed)):blob_hash(path) for path in fixed.rglob('*') if path.is_file() and not (set(path.parts)&{'node_modules','.venv','__pycache__'})}
    assert len(b)==3948
    missing=sorted(a.keys()-b.keys())
    assert len(missing)==5 and all(path.startswith(('styles/spy-titles/demo/vendor/', 'styles/watercolor/demo/vendor/')) for path in missing)
    restored=[]
    for path in missing:
        blob=get(lib/path,f'https://raw.githubusercontent.com/{repo}/{revision}/'+path,lambda data:hashlib.sha1(b'blob %d\0'%len(data)+data).hexdigest()==a[path])
        if blob is not None: restored.append(path)
    save(out/'inventory.json',dict(upstream=revision,upstreamCount=len(a),fari='b6094a6',fariCount=len(b),
         onlyUpstream={k:a[k] for k in missing},onlyFari={k:b[k] for k in sorted(b.keys()-a.keys())},
         changed={k:[a[k],b[k]] for k in sorted(a.keys()&b.keys()) if a[k]!=b[k]},verifiedInScratch=restored))

def hdri():
    pack=json.loads((lib/'tools/assets.json').read_text())['packs']['hdri']
    tar=work/'hdri.tar'
    if get(tar,f'https://github.com/{repo}/releases/download/assets/hdri.tar',
           lambda body:len(body)==pack['size'] and digest(body)==pack['sha256']):
        with tarfile.open(tar) as files:
            for member in files:
                if member.isfile() and member.name.endswith('.hdr'):
                    dest=lib/'core/assets/polyhaven'/Path(member.name).name
                    dest.write_bytes(files.extractfile(member).read())
    else:
        for name in ['photo_studio_loft_hall','lythwood_lounge']:
            filename=name+'_2k.hdr'
            get(lib/'core/assets/polyhaven'/filename,'https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/2k/'+filename,
                lambda d:d.startswith(b'#?RADIANCE'))
    dest=styles/'paper-popup/demo/assets'
    dest.mkdir(parents=True,exist_ok=True)
    for asset in (lib/'core/assets/polyhaven').iterdir():
        if asset.name in ('walnut_diff.jpg','walnut_nor.jpg','walnut_rough.jpg','lythwood_lounge_2k.hdr'): shutil.copyfile(asset,dest/asset.name)
        elif asset.name in ('desk_lamp_arm_01','tea_set_01'): shutil.copytree(asset,dest/asset.name,dirs_exist_ok=True)

def popup(name):
    blob=get(work/(name+'.json'), 'https://api.polyhaven.com/files/'+name)
    if not blob: return
    g=json.loads(blob)['gltf']['1k']['gltf']
    for rel,f in [(name+'.gltf',g)]+list(g['include'].items()):
        assert f['url'].startswith('https://dl.polyhaven.org/') and not Path(rel).is_absolute() and '..' not in Path(rel).parts
        get(styles/'paper-popup/demo/assets'/name/rel,f['url'],lambda body:hashlib.md5(body).hexdigest()==f['md5'])

def city():
    demo=styles/'city-symphony/demo'
    for item in map(json.loads,(demo/'SOURCES.jsonl').read_text().splitlines()):
        if item['name'] not in ('ph_clock','ph_gct','iss47'): continue
        assert item['file'].endswith('.jpg') and item['url'].startswith('https://thumb.wikimedia.org/')
        target=demo/item['file']
        for url in [item['url'].split('?')[0],item['url'].split('?')[0].replace('thumb.wikimedia.org/', 'upload.wikimedia.org/')]:
            if get(target,url,lambda d:d.startswith(b'\xff\xd8')): break
    ofl(demo/'fonts/Michroma-Regular.ttf','michroma/Michroma-Regular.ttf')
    shutil.copyfile(source/'fonts/faces/NotoSansSC[wght].ttf',demo/'fonts/NotoSansSC-VF.ttf')

def ofl(dest,path):
    return get(dest,'https://raw.githubusercontent.com/google/fonts/main/ofl/'+path, lambda d:d[:4]==b'\0\1\0\0')
def chalk():
    # This independently distributed copy of the two OFL EMS fonts is
    # pinned and hashed. GitLab returned 429, so mark this as a separate
    # provenance instead of assuming parity with its moving master branch.
    folder=styles/'chalkboard/demo/fonts'
    origin='https://raw.githubusercontent.com/stephanschulz/ofxHersheyFont/0f16b6d5e08559a47c774dd168e6587981752f4f/svg-fonts/fonts/EMS/'
    for name,expected in [('EMSCasualHand.svg','6c7415fe3a9406b979b1383031b38f44e34777c6'),
                          ('EMSDelight.svg','608321c3c46ea2f5fff8e12e6b569566f744ccd1'),
                          ('OFL.txt','f1a20ac1a8ade9c6aa7dea55d39661b7e4e7624c')]:
        dest=folder/(name if name.endswith('.svg') else 'OFL-EMS.txt')
        get(dest,origin+name,lambda body:hashlib.sha1(b'blob %d\0'%len(body)+body).hexdigest()==expected)
    font='LXGWWenKai-Regular.ttf'
    if get(folder/font,'https://github.com/lxgw/LxgwWenKai/releases/download/v1.530/'+font,lambda b:b[:4]==b'\0\1\0\0'):
        subprocess.run([str(py),'tools/subset.py'],cwd=folder.parent,check=True)
def mathfonts():
    folder=styles/'oscilloscope-math/demo/fonts/src'
    folder.mkdir(parents=True,exist_ok=True)
    for family in ('JetBrainsMono','STIXTwoText','STIXTwoText-Italic'):
        ofl(folder/(family+'-VF.ttf'),family.split('-')[0].lower()+'/'+family+'%5Bwght%5D.ttf')
    shutil.copyfile(source/'fonts/faces/NotoSerifSC[wght].ttf',folder/'NotoSerifSC-VF.ttf')
def wenkai():
    path=styles/'colored-pencil/demo/fonts/src/LXGWWenKai-Regular.ttf'
    if get(path,'https://raw.githubusercontent.com/lxgw/LxgwWenKai/v1.245.1/fonts/TTF/LXGWWenKai-Regular.ttf',lambda d:d[:4]==b'\0\1\0\0'):
        shutil.copyfile(path,styles/'firefly-pointillism/demo/fonts'/path.name)
    source_events=styles/'colored-pencil/demo/events.json'
    vo={evt['id']:evt['d'] for evt in json.loads(source_events.read_text())['ev'] if evt['type']=='vo'}
    assert len(vo)==9
    save(styles/'colored-pencil/demo/out/voice/dur.json',vo)
def align_watercolor():
    # Google now publishes an extra IBM Plex Mono symbol range. Reassociate
    # numbered files by the complete font-face declaration (family, weight,
    # style and Unicode ranges), leaving Fari's pinned stylesheet intact.
    rel='styles/watercolor/demo'
    target=lib/rel
    pinned=source/'library'/rel/'fonts.css'
    def faces(path):
        result={}
        for declaration in re.findall(r'@font-face\s*\{[^}]*\}',path.read_text()):
            match=re.search(r'fonts/f[0-9]+\.woff2',declaration)
            assert match
            result[declaration.replace(match[0],'font')]=match[0]
        return result
    current=faces(target/'fonts.css')
    previous=faces(pinned)
    assert previous.keys() <= current.keys()
    remapped={dest:(target/current[key]).read_bytes() for key,dest in previous.items()}
    for dest,data in remapped.items():
        assert data.startswith(b'wOF2')
        (target/dest).write_bytes(data)
    shutil.copyfile(pinned,target/'fonts.css')
if __name__=='__main__':
    inventory()
    jobs=(city, chalk, mathfonts, wenkai, hdri, lambda:popup('alarm_clock_01'), lambda:popup('potted_plant_04'))
    with concurrent.futures.ThreadPoolExecutor(5) as pool:
        for job in [pool.submit(fn) for fn in jobs]:
            try: job.result()
            except Exception as exc: print('error', repr(exc),flush=True)
    save(out/'assets.json',dict(sorted(assets.items())))
    for name,cmd in [('watercolor','paper.py'),('colored-pencil','tools/make_font.py'),('oscilloscope-math','make_fonts.py')]:
        subprocess.run([str(py),cmd],cwd=styles/name/'demo',check=True)
