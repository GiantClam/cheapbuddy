"""Offline T001 shot preparation. Keep sparse samples separate from full imports.
For a local import, supply the exact original(s) named in the reference. No network.
"""
import hashlib,json,runpy,struct,subprocess,sys,shlex,tempfile
from pathlib import Path
from PIL import Image

if not __debug__: raise RuntimeError("Assertions are mandatory")
reader=runpy.run_path(str(Path(__file__).with_name('originals39-bees.py')))
for k in ['project','home','report','sources','fixed','source_sha1','rows','sha','store','save']:globals()[k]=reader[k]
ff=project/'.local/bin/ffmpeg'
prep=(sources.parent/'tools/prep.sh').read_text()
assert 'fps=30,crop=$5,scale=$6:$7:flags=lanczos,$SH' in prep and 'SH="unsharp=5:5:0.45:5:5:0"' in prep
clips={x[1]:x[2:]for line in prep.splitlines()if line.startswith('seg ') for x in [shlex.split(line,comments=True)]if x[1] in ['h1','hf','sl','st','ed']}
assert len(clips)==5

def command(*args,data=None):
    return subprocess.check_output([ff,'-nostdin','-v','error','-xerror','-n','-threads','1',*args],input=data,timeout=100)
def crop(label):
    _,a,d,area,w,h,*extra=clips[label]
    assert len(extra)<=1
    return ','.join([f'crop={area}',f'scale={w}:{h}:flags=lanczos','unsharp=5:5:0.45:5:5:0',*extra])
def validate(file,label):
    with Image.open(file) as im:
        assert im.size==tuple(map(int,clips[label][4:6]))
        im.load()
    return sha(file.read_bytes())
def single_packet(name,record):
    row=rows[name]
    state=home/name/f"{record['ms']:07d}.vp9"
    data=state.read_bytes()
    assert len(data)==record['size'] and sha(data)==record['sha256']
    return struct.pack('<4sHH4sHHIIII',b'DKIF',0,32,b'VP90',row['w'],row['h'],int(row['fps'].split('/')[0]),1,1,0)+struct.pack('<IQ',len(data),0)+data

def samples(name):
    proof=json.loads((report/(name+'-keyframes.json')).read_text())
    assert not proof['completeRequestedWindows'] and proof['audioPayloadBytesRequested']==0
    out=home/'samples/assets/fr'
    out.mkdir(parents=True,exist_ok=True)
    data=[]
    for frame in proof['frames']:
        t=frame['ms']
        # 18.8 s maps exactly to 14.6 + 126/30. The later keyframe is in
        # the preparation margin after the visible side-by-side ends.
        label='sl' if name=='v_rows' else 'ed'
        base,cutoff,first=(14600,19100,570) if label=='sl' else (420000,425000,1635)
        if not base<=t<cutoff:continue
        relative=round((t-base)*30/1000)
        assert abs(t-base-relative*1000/30)<.75
        dst=out/f'{label}_{relative+1:03d}.jpg'
        args=['-f','ivf','-i','pipe:0','-map','0:v:0','-an','-frames:v','1','-vf',crop(label),'-q:v','3','-f','image2pipe','-c:v','mjpeg','pipe:1']
        img=command(*args,data=single_packet(name,frame))
        store(dst,img)
        record=dict(file=str(dst.relative_to(project)),sha256=validate(dst,label),sourceMS=t,sourceFrameSHA256=frame['decodedSHA256'],
            label=label,source=name,filmFrame=first+relative,sequenceNumber=relative+1,filter=crop(label),
            h264ExcerptRecreated=False,continuous=False)
        print('sample',record['filmFrame'],record['file'])
        data.append(record)
    save(report/(name+'-samples.json'),data)

def tail(name):
    assert name=='v_rows'
    proof=json.loads((report/'v_rows-tail.json').read_text())
    assert not proof['completeRequestedWindows'] and proof['audioPayloadBytesRequested']==0
    seq=proof['frames']
    assert [r['ms'] for r in seq]==list(range(18800,19120,40))
    buf=bytearray(struct.pack('<4sHH4sHHIIII',b'DKIF',0,32,b'VP90',1920,1080,25,1,len(seq),0))
    for i,row in enumerate(seq):
        raw=single_packet(name,row)[44:]
        buf.extend(struct.pack('<IQ',len(raw),i)+raw)
    out=home/'samples/assets/fr'
    out.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(dir=home) as d:
        target=Path(d)/'sl_%03d.jpg'
        command('-f','ivf','-i','pipe:0','-map','0:v:0','-an','-vf','fps=30,'+crop('sl'),'-q:v','3',
                '-frames:v','9','-start_number','127',target,data=buf)
        shots=[]
        for number in range(127,136):
            f=Path(d)/f'sl_{number:03d}.jpg'
            dest=out/f.name
            store(dest,f.read_bytes())
            shots.append(dict(file=str(dest.relative_to(project)),filmFrame=570+number-1,sequenceNumber=number,
                              sha256=validate(dest,'sl')))
        save(report/'v_rows-split.json',dict(continuousSeconds=.3,originalSource=name,ivfSHA256=sha(buf),crop=crop('sl'),shots=shots))
        print('restored',len(shots),'sl frames')

def imported(name):
    p=home/'supplied'/(name+'.webm')
    assert p.is_file() and p.stat().st_size==fixed[name][1]
    b=p.read_bytes()
    assert hashlib.sha1(b).hexdigest()==source_sha1[name]
    digest=sha(b)
    target=home/'imported/assets/fr'
    target.mkdir(exist_ok=True,parents=True)
    with tempfile.TemporaryDirectory(dir=home) as tmp:
        tmp=Path(tmp)
        src=p
        fmt='matroska'
        if name=='v_entrance':
            assert 'v_entrance 400 40' in (sources.parent/'tools/fetch_sources.sh').read_text()
            assert "scale='min(1920,iw)':-2:flags=lanczos" in (sources.parent/'tools/commons-tools/seg.py').read_text()
            src=tmp/'v_entrance.mp4'
            command('-ss','400','-f','matroska','-i',p,'-t','40','-map','0:v:0','-an','-vf',"scale='min(1920,iw)':-2:flags=lanczos",
                    '-c:v','libx264','-crf','14','-preset','fast','-pix_fmt','yuv420p',src)
            fmt='mov'
        items=[]
        for label,(filename,a,d,_,w,h,*extra) in clips.items():
            if Path(filename).stem!=name:continue
            dest=tmp/(label+'_%03d.jpg')
            command('-ss',a,'-t',d,'-f',fmt,'-i',src,'-map','0:v:0','-an','-vf','fps=30,'+crop(label),'-q:v','3',dest)
            files=sorted(tmp.glob(label+'_*.jpg'))
            assert len(files)>={'h1':48,'hf':90,'sl':135,'st':75,'ed':150}[label]
            for i,f in enumerate(files):
                assert f.name==f'{label}_{i+1:03d}.jpg'
                items.append(dict(name=f.name,sha256=validate(f,label)))
                store(target/f.name,f.read_bytes())
        assert items
        save(report/(name+'-imported.json'),dict(sourceSHA1=source_sha1[name],sourceSHA256=digest,sourceName=name,files=items))
        print(name,len(items),'verified input images')
if __name__=='__main__':
    assert sys.argv[1] in ('--samples','--local','--tail')
    for name in sys.argv[2:]:
        assert name in fixed
        {'--samples':samples,'--tail':tail,'--local':imported}[sys.argv[1]](name)
