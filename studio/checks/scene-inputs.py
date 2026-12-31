"""Recover the original digital brochure and just the first camera shots needed for the demo.
NASA publishes the range-readable master specified in the demo's SOURCES.jsonl. Request
only AVC video samples. No audio, remuxed stream, or other camera is used."""
from reference_catalog import *
import struct,time
from concurrent.futures import ThreadPoolExecutor
lib=project/'.local/opus-repair/library/styles'
dest=project/'.local/opus-scenes'
def source(name,item):
    return next(x for x in map(json.loads,(lib/name/'demo/SOURCES.jsonl').read_text().splitlines())if x['name']==item)
def get(url,start,count):
    assert url.startswith('https://images-assets.nasa.gov/video/KSC-20260401-') and url.endswith('M19183~orig.mp4')
    for i in range(6):
        res=subprocess.run(['curl','-q','--proto','=https','-fsS','--max-time','45','--range',f'{start}-{start+count-1}','--max-filesize',str(count),'-w','%{http_code}',url],stdout=subprocess.PIPE)
        data=res.stdout
        if not res.returncode and data[-3:]==b'206' and len(data)==count+3:return data[:-3]
        print('retry',start,count,len(data),data[-3:],flush=True)
        time.sleep(1+i)
    raise RuntimeError(start)
def live():
    r=source('countdown','live4k')
    assert '[20105s +75s]' in r['input']
    url=r['url']
    folder=dest/'T003'
    out=folder/'frames/live'
    out.mkdir(exist_ok=True,parents=True)
    h=folder/'header'
    if not h.exists():h.write_bytes(get(url,0,14204630))
    d=h.read_bytes()
    def table(k,n):return struct.unpack_from('>'+str(n)+'I',d,d.index(k)+4)
    assert table(b'stsc',8)==(0,2,1,10,1,137993,7,1)
    assert table(b'stts',4)==(0,1,1379927,1001)
    assert table(b'stss',5)==(0,45998,1,31,61)
    assert b'ctts' not in d and d.count(b'avc1')==1
    j=d.index(b'avcC')+4
    assert d[j+4]&3==3 and d[j+5]&31==1
    start=b'\0\0\0\1'
    def unit(k):
        n=int.from_bytes(d[k:k+2],'big')
        return d[k+2:k+2+n],k+2+n
    sps,j=unit(j+6)
    assert d[j]==1
    pps,j=unit(j+1)
    first=int(20119.3*60000/1001)//30*30
    total=180
    assert table(b'stsz',3)==(0,0,1379927)
    assert struct.unpack_from('>I',d,d.index(b'stss')+12+(first//30)*4)[0]==first+1
    def readchunk(index):
        offset=struct.unpack_from('>Q',d,d.index(b'co64')+12+(index//10)*8)[0]
        sizes=struct.unpack_from('>10I',d,d.index(b'stsz')+16+index*4)
        cached=folder/('visual-'+str(offset))
        if not cached.exists():cached.write_bytes(get(url,offset,sum(sizes)))
        chunk=cached.read_bytes()
        assert len(chunk)==sum(sizes)
        y=bytearray()
        i=0
        while i<len(chunk):
            n=int.from_bytes(chunk[i:i+4],'big')
            assert n>0 and i+4+n<=len(chunk)
            y+=start+chunk[i+4:i+4+n]
            i+=4+n
        return bytes(y),dict(position=offset,bytes=i,sha256=sha(chunk))
    with ThreadPoolExecutor(max_workers=3) as pool:
        parts=list(pool.map(readchunk,range(first,first+total,10)))
    data=start+sps+start+pps+b''.join(p[0]for p in parts)
    grade=next(l for l in (lib/'countdown/demo/tools/prep.sh').read_text().splitlines() if l.startswith('G=')).split('"')[1]
    offset=20119.3-first*1001/60000
    subprocess.run([project/'.local/bin/ffmpeg','-v','error','-y','-threads','2','-r','60000/1001','-f','h264','-i','pipe:0','-an','-vf',f'trim=start={offset},setpts=PTS-STARTPTS,fps=30,scale=1920:1080:flags=lanczos,'+grade,'-frames:v','69','-q:v','3','-start_number','0',out/'%04d.jpg'],input=data,check=True)
    assert all((out/f'{n:04}.jpg').is_file()for n in range(69))
    return dict(url=url,source=r['input'],videoStart=20119.3,firstFrame=first,packets=[p[1] for p in parts],headerSHA256=sha(d),frames=[sha((out/f'{n:04}.jpg').read_bytes())for n in range(69)])
def brochure():
    r=source('kino-montage','brochure_zip')
    assert r['url']=='https://archive.org/download/ldpd_11290475_000/ldpd_11290475_000_jp2.zip'
    folder=dest/'T006'
    (folder/'raw').mkdir(exist_ok=True,parents=True)
    (folder/'tools').mkdir(exist_ok=True)
    raw=folder/'raw/brochure_zip.zip'
    if not raw.exists():raw.write_bytes(subprocess.check_output(['curl','-q','--proto','=https','-fsSL','--max-time','90','--retry','2','--max-filesize','50000000',r['url']]))
    prep=lib/'kino-montage/demo/tools/prep.py'
    (folder/'tools/prep.py').write_bytes(prep.read_bytes())
    subprocess.run(['python3','-B','tools/prep.py','docs'],cwd=folder,check=True)
    assert load(folder/'assets/bld.json')==load(lib/'kino-montage/demo/assets/bld.json')
    return dict(url=r['url'],sha256=sha(raw.read_bytes()),builder=sha(prep.read_bytes()),files={f.name:sha(f.read_bytes())for f in sorted((folder/'assets').iterdir())})
if __name__=='__main__':
    for code,fn in [('T006',brochure),('T003',live)]:save(report/'scenes'/(code+'-inputs.json'),fn())
