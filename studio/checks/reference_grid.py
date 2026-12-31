"""Resolve only immutable, silent gallery tiles from the checked Fari manifest.
Read the public MP4 header before resolving a preview. No full films or audio tracks.
"""
from reference_catalog import *
from concurrent.futures import ThreadPoolExecutor
import sys,struct,time
from urllib.parse import urlsplit
dest=cache/'grid'
def fetch(url,limit,span=None):
    assert url.startswith('https://media.farivideo.com/prevideos/studio-inspiration/grid/')
    assert re.fullmatch(r'[a-zA-Z0-9_.-]+[.]mp4',url.split('/')[-1])
    cmd=['curl','-q','--fail','--silent','--show-error','--proto','=https','--max-filesize',str(limit),
        '--connect-timeout','14','--max-time','45','--retry','3','--retry-all-errors','--retry-delay','2','-w','%{http_code}']
    if span:cmd+=['--range',span]
    raw=subprocess.check_output(cmd+[url],stderr=subprocess.PIPE)
    assert raw[-3:]==(b'206' if span else b'200'),raw[-3:]
    return raw[:-3]
def visual(file,row):
    data=file.read_bytes()
    key=sha(data)
    assert key.startswith(file.name.split('-')[-1][:-4]),(key,file.name)
    result=json.loads(subprocess.check_output([project/'.local/bin/ffprobe','-v','error','-protocol_whitelist','file',
        '-show_entries','stream=codec_name,codec_type,width,height,duration,nb_frames,avg_frame_rate','-of','json',file]))
    streams=result['streams']
    assert len(streams) in (1,2) and all(s['codec_type'] in ('video','data') for s in streams)
    info,=[s for s in streams if s['codec_type']=='video']
    assert info['codec_type']=='video' and info['codec_name']=='h264' and 0<float(info['duration'])<120 and int(info['nb_frames'])>1
    return dict(code=row['code'],id=row['id'],url=row['urls']['g'],sha256=key,bytes=len(data),**info)
def capture(row):
    f=dest/row['source']['g']
    try:
        if not f.exists():
            url=row['urls']['g']
            head=fetch(url,40,'0-39')
            assert len(head)==40 and head[4:8]==b'ftyp' and head[36:40]==b'moov',head[:40]
            length=struct.unpack('>I',head[32:36])[0]
            assert 0<length<524288
            meta=fetch(url,length,'32-'+str(31+length))
            assert len(meta)==length and meta[4:8]==b'moov' and meta.count(b'vide')==1 and b'soun' not in meta and b'mp4a' not in meta and (meta.count(b'trak')==1 or (meta.count(b'trak')==2 and b'hdlr'+bytes(8)+b'tmcd' in meta)),'expected video-only metadata'
            payload=fetch(url,12*1024*1024)
            assert payload[:40]==head and payload[32:32+length]==meta
            key=sha(payload)
            assert key.startswith(f.name.split('-')[-1][:-4]),(key,f.name)
            tmp=f.with_suffix('.tmp')
            tmp.write_bytes(payload)
            tmp.replace(f)
        doc=visual(f,row)
        save(report/'grid'/(''+row['code']+'.json'),doc)
        return True
    except Exception as e:
        print(row['code'],str(e)[:180],getattr(e,'stderr',b'')[:92],flush=True)
        return False
if __name__=='__main__':
    dest.mkdir(exist_ok=True,parents=True)
    assert not dest.is_symlink() and dest.resolve().is_relative_to(project/'.local')
    rows=[row for row in load(report/'catalog.json')['rows'].values() if row['kind']=='grid' and (len(sys.argv)==1 or row['code'] in sys.argv)]
    n=0
    with ThreadPoolExecutor(max_workers=4) as pool:
        for i,success in enumerate(pool.map(capture,rows),1):
            n+=int(success)
            if i%25==0:print('verified',n,'of',i,flush=True)
    print(n,len(rows))
    if n!=len(rows):sys.exit(1)
