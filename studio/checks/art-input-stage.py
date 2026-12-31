"""Receive supplied illustration files without executing anything from the source bundle.
Only the pinned upstream image preprocessors can run; no generation, audio or model calls.
Requires local PIL, scipy, numpy in .local/opus-repair/venv for raw preprocessing."""
from reference_catalog import project,base,report,version,load,save,sha
from pathlib import Path
from PIL import Image
import io,os,subprocess,sys,re,shutil,argparse,tempfile

home=project/'.local/art-inputs'
root=home/'incoming'
specs=load(report/'art-inputs/catalog.json')['inputs']
python=project/'.local/opus-repair/venv/bin/python'
def require(value,msg):
    if not value:raise ValueError(msg)

def inspect_image(data,ext):
    with Image.open(io.BytesIO(data)) as im:
        require(im.format=={'.png':'PNG','.jpg':'JPEG'}[ext] and im.n_frames==1,'Single static source image expected')
        require(1<im.width<=8192 and 1<im.height<=8192 and im.width*im.height<=24000000,'Invalid dimensions')
        im.verify()
    with Image.open(io.BytesIO(data)) as im:
        im.load()
        require(any(hi>lo for lo,hi in im.convert('RGB').getextrema()),'Solid image')
        if 'A' in im.getbands():require(im.getextrema()[-1][1]>0,'Empty alpha')
        return im.size

def select(directory,patterns):
    copied={}
    for pattern in patterns:
        hits=[f for f in directory.glob(pattern) if 'wrongaspect' not in f.name]
        require(len(hits)==1,'Expected one file matching '+pattern+'; found '+str(len(hits)))
        file=hits[0]
        require(file.is_file() and not file.is_symlink() and not file.parent.is_symlink() and
                re.fullmatch('[A-Za-z0-9_.-]+',file.name) and file.resolve().is_relative_to(directory.resolve()),'Invalid input path')
        require(0<file.stat().st_size<40*1024*1024,'Invalid file size')
        data=file.read_bytes()
        inspect_image(data,file.suffix)
        copied[str(file.relative_to(directory))]=data
    return copied

def prepare(code,processed=False):
    config=load(report/'illustrated'/(code+'.json'))
    require(config['sourceCommit']==version,'Different reference version')
    src=base/'opuscar/library/styles'/config['id'].split('.',1)[-1]/'demo'
    directory=root/code
    require(not directory.is_symlink() and not root.is_symlink(),'Expected local directory')
    spec=specs[code]
    files=select(directory,spec['missingProcessed' if processed else 'missingOriginals'])
    tools=config['fullProjectInputs']['buildInputs']
    receipts=home/'prepared'
    receipts.mkdir(exist_ok=True,parents=True)
    with tempfile.TemporaryDirectory(prefix='stage-',dir=home) as tmp:
        work=Path(tmp)
        for name,data in files.items():
            (work/name).parent.mkdir(exist_ok=True)
            (work/name).write_bytes(data)
        for name,key in tools.items():
            data=(src/name).read_bytes()
            require(sha(data)==key,'Modified preprocessor '+name)
            if name.startswith('tools/') and name.endswith('.py'):
                (work/name).parent.mkdir(exist_ok=True)
                (work/name).write_bytes(data)
        env={'PATH':'/usr/bin:/bin','TMPDIR':tmp,'LC_ALL':'C','OPENBLAS_NUM_THREADS':'1'}
        def call(*cmd):
            subprocess.run([python,'-IB',*cmd],cwd=work,env=env,check=True,timeout=240)
        if not processed:
            if code=='T042':
                call('tools/prep.py')
                call('tools/key.py',str(next((work/'gen').glob('char_lookback_*.png'))),'assets/char.png')
                call('-c',"from PIL import Image; from pathlib import Path; Image.open(next(Path('gen').glob('eye_*.png'))).convert('RGB').save('assets/eye.jpg',quality=93)")
                require(load(work/'assets/char.json')==load(src/'assets/char.json'),'Character crop mismatch')
            elif code=='T056':
                call('tools/extract.py')
                require(load(work/'parts/index.json')==load(src/'parts/index.json'),'Puppet anchors or bounds changed')
            else:
                (work/'img').mkdir()
                for line in (src/'tools/prep_all.sh').read_text().splitlines():
                    if line.startswith('p '):
                        _,name,target,*flags=line.split()
                        call('tools/prep.py',str(next((work/'gen').glob(name+'_*.png'))),target,*flags)
        outputs=select(work,spec['missingProcessed'])
        if code=='T056':
            for name,group in load(src/'parts/index.json').items():
                for part in group['parts']:
                    file=f"parts/{name}_{part['id']}.png"
                    require(inspect_image(outputs[file],'.png')==(part['w'],part['h']),file+' size differs')
        if code=='T057':
            for name,width in re.findall(r'^p \w+ +(\w+) +.*?--width (\d+)',(src/'tools/prep_all.sh').read_text(),re.M):
                require(inspect_image(outputs['img/'+name+'.png'],'.png')[0]==int(width),name+' size differs')
        record=dict(code=code,source=version,processedInput=processed,upstreamArtworkMatch='unconfirmed',
                    inputs={k:sha(v) for k,v in files.items()},outputs={k:sha(v) for k,v in outputs.items()},tools=tools)
        durable=receipts/(code+'-'+sha(str(record).encode())[:16])
        if durable.exists():
            require(load(durable/'receipt.json')==record and all(sha((durable/k).read_bytes())==h for k,h in record['outputs'].items()),'Modified local receipt')
        else:
            staging=work/'ready'
            staging.mkdir()
            for name in outputs:
                (staging/name).parent.mkdir(exist_ok=True)
                shutil.copyfile(work/name,staging/name)
            save(staging/'receipt.json',record)
            staging.rename(durable)
    return durable

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('code',choices=sorted(specs))
    parser.add_argument('--processed',action='store_true')
    args=parser.parse_args()
    try:
        prepared=prepare(args.code,args.processed)
    except (ValueError,OSError) as exc:
        raise SystemExit(str(exc)) from None
    subprocess.run([sys.executable,'-B',Path(__file__).with_name('art-input-replay.py'),'--prepared',args.code,prepared],check=True)
