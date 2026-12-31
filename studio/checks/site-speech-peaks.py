"""Recompute the two public-domain Universal Newsreel commentary peak arrays for T005.
Only the two spoken sentences cited in the fixed demo. No Fari audio, score, or mixed
film download. Keep the timing and numerical peaks, discard voice samples on exit.
"""
import sys,runpy,json,subprocess,hashlib,struct,shutil,tempfile,os
from pathlib import Path
from reference_catalog import project,base,report,load,save,sha,git
if not __debug__:raise RuntimeError('Assertions required')
pinned=base/'opuscar/library/styles/visual-investigation/demo'
def exact(name):
    p=pinned/name
    data=p.read_bytes()
    assert data==git(str(p.relative_to(base)))
    return data
src=json.loads(exact('SOURCES.jsonl').splitlines()[0])
prep=exact('tools/prep.sh').decode()
assert src['name']=='univ' and src['license']=='http://creativecommons.org/licenses/publicdomain/'
assert src['file']=='1937-05-10_Special_Release_Zeppelin_Explodes.mpeg'
assert 'two short pieces of the original\n  narration' in exact('CREDITS').decode()
assert '# Source-audio clips (newsreel commentary)' in prep
prev=load(report/'archive-repair/T005/sources/univ.json')
assert prev['url']==src['url'] and prev['packetCount']==34351 and prev['packetSize']==2048
assert prev['headerDigest']=='640d009d6198e507cd7109f6c10a05b0368865a98578ab36a9c40e24b7643a67'
out=report/'site-speech'
work=project/'.local/site-speech/T005'
for d in [work/'assets/snd',work/'tools',out]:d.mkdir(exist_ok=True,parents=True)
wave=exact('tools/wave.py')
(work/'tools/wave.py').write_bytes(wave)
spans={'c1':(7810,346),'c2':(4038,434)}
ff=project/'.local/bin/ffmpeg'
probe=project/'.local/bin/ffprobe'
read_ranges=runpy.run_path(str(Path(__file__).with_name('archive-repair-mp4.py')))['getbytes']
used=set()
for s,n in prev['sourceRanges']:
    assert s%2048==0
    used.update(range(s,s+n,2048))
other=[s for s in range(0,70350848,2048) if s not in used]
assert len(other)==2140
def fetch(r):
    # One small multipart request at a time with explicit Content-Range checks.
    chunks=[]
    for offset in range(0,len(r),48):
        chunks+=read_ranges(src['url'],r[offset:offset+48])
    return chunks
def clock(data):
    assert data[:4]==b'\x00\x00\x01\xba' and data[14:18]==b'\x00\x00\x01\xc0'
    assert data[21]&128 and data[22]>=5 and int.from_bytes(data[18:20],'big')<=2028
    a,b,c,d,e=data[23:28]
    assert a&1 and c&1 and e&1
    return ((a>>1&7)<<30)|(b<<22)|((c>>1)<<15)|(d<<7)|(e>>1)
def extract(label,first,length,origin):
    assert f'ff -ss {first/100:.2f} -t {length/100:.2f} -i raw/univ.mpeg -vn -ac 1 -ar 48000 $A/snd/{label}.wav' in prep
    start=origin+first*900
    end=start+length*900
    candidates=other[int(first*.119)-13:int((first+length)*.119)+14]
    headers=fetch([(p,28)for p in candidates])
    ts=[clock(h)for h in headers]
    assert ts[0]<start<end<ts[-1] and all(0<b-a<=10000 for a,b in zip(ts,ts[1:]))
    lo=max(i for i,t in enumerate(ts) if t<=start)
    hi=min(i for i,t in enumerate(ts) if t>=end)
    # MPEG Layer II packets may straddle the 2048-byte transport packs.
    batches=[(candidates[i],20+int.from_bytes(headers[i][18:20],'big')) for i in range(lo,hi+1)]
    raw=fetch(batches)
    assert all(b[:28]==headers[lo+i] for i,b in enumerate(raw))
    data=b''.join(raw)
    meta=json.loads(subprocess.check_output([probe,'-v','quiet','-f','mpeg','-show_streams','-of','json','-i','pipe:0'],input=data))
    tr,=meta['streams']
    assert tr['codec_name']=='mp2' and tr['time_base']=='1/90000'
    assert abs(tr['start_pts']-ts[lo])<3000
    # Trim using absolute source timestamps before measuring levels. Both
    # ffmpeg paths must agree on every sample and on the exact clip length.
    args=[ff,'-nostdin','-v','quiet','-f','mpeg','-i','pipe:0']
    tail=['-map','0:a:0','-vn','-ac','1','-ar','48000','-f','s16le','pipe:1']
    pcm=subprocess.check_output(args+['-ss',f"{(start-tr['start_pts'])/90000:.9f}",'-t',str(length/100)]+tail,input=data)
    alt=subprocess.check_output(args[:3]+['quiet','-copyts']+args[4:]+['-af',f'atrim=start={start/90000}:end={end/90000}']+tail,input=data)
    assert pcm==alt and len(pcm)==length*960,(label,len(pcm),len(alt),tr['sample_rate'])
    info=dict(start=first/100,duration=length/100,rate=48000,sourceRate=tr['sample_rate'],samples=len(pcm)//2,
              ranges=[dict(offset=i,size=n,pts=clock(b),sha256=sha(b)) for (i,n),b in zip(batches,raw)])
    return pcm,info
def main():
    target=out/'result.json'
    if target.exists() and '--refresh' not in sys.argv:
        checks=load(target)
        for label in spans:
            p=out/(label+'.json')
            assert sha(p.read_bytes())==checks['clips'][label]['sha256']
            shutil.copyfile(p,work/'assets/snd'/p.name)
        print('offline checked',list(spans))
        return
    assert sys.argv[1:]==['--refresh']
    origin=clock(fetch([(other[0],28)])[0])
    assert origin==round(float(prev['probe']['streams'][0]['start_time'])*90000)==15120
    data=dict(source=src['page'],license=src['license'],file=src['url'],startPTS=origin,waveSHA256=sha(wave),prepSHA256=sha(prep.encode()),clips={})
    # Original script runs unchanged in a temporary location.
    python=next((project/'.local').glob('opuscar-core-39-*/bin/python3'))
    with tempfile.TemporaryDirectory(dir=work) as folder:
        import wave as wav
        f=Path(folder)
        (f/'tools').mkdir()
        (f/'tools/wave.py').write_bytes(wave)
        d=f/'assets/snd';d.mkdir(parents=True)
        for label,(first,length) in spans.items():
            values,info=extract(label,first,length,origin)
            with wav.open(str(d/(label+'.wav')),'wb') as w:
                w.setparams((1,2,48000,0,'NONE','not compressed'))
                w.writeframes(values)
            data['clips'][label]=info
            print(label,info['samples'],len(info['ranges']),flush=True)
        subprocess.run([python,'-B',f/'tools/wave.py'],check=True,timeout=25,cwd=f)
        for label,(first,length) in spans.items():
            p=d/(label+'.json')
            obj=load(p)
            assert obj['dur']==length/100 and len(obj['pk'])==(length*60+99)//100
            assert min(obj['pk'])>=0 and max(obj['pk'])==1 and len(set(obj['pk']))>20
            data['clips'][label].update(peaks=len(obj['pk']),sha256=sha(p.read_bytes()))
            for dest in [out,work/'assets/snd']:shutil.copyfile(p,dest/p.name)
    assert not any(work.rglob('*.wav'))
    save(target,data)
if __name__=='__main__':main()
