"""Take only identified Theora pages from an already validated Ogg prefix.
Every byte interval is de-multiplexed before a media request. No audio pages.
"""
from pathlib import Path
from urllib.request import getproxies
import aiohttp,asyncio,struct,json,runpy,subprocess,time,sys

if not __debug__:raise RuntimeError("run without -O")
common=runpy.run_path(str(Path(__file__).with_name('originals39-city.py')))
OUT,W,ROOT,read,write,digest,stamp,UA=[common[k] for k in ('OUT','W','ROOT','read','write','digest','stamp','UA')]
source=read(OUT/'commons.json')['rows']['mbn']
version=read(OUT/'ogg.json')
assert version['source']==source['original']=='https://upload.wikimedia.org/wikipedia/commons/5/52/Manhattan_Bridge_N_train_vc.ogv'
assert not version.get('stop')
video,audio=source['streams']
assert video['type']=='Theora' and audio['type']=='Vorbis'
assert version['completeFrames']>=76
seq={video['serial']:0,audio['serial']:0}
headers={}
pos=0
groups=[]
structural={x['span']:x['sha256'] for x in version['requests'] if x['status']==206}
for page in version['pages']:
    serial=page['serial']
    assert page['offset']==pos and seq[serial]==page['seq']
    seq[serial]+=1
    head=(W/f'mbn-{pos}.header').read_bytes()
    assert head[:5]==b'OggS\0' and len(head)==27+head[26]
    assert digest(head[:27])==structural[f'bytes {pos}-{pos+26}']
    if head[26]:assert digest(head[27:])==structural[f'bytes {pos+27}-{pos+len(head)-1}']
    assert struct.unpack_from('<II',head,14)==(serial,page['seq'])
    assert sum(head[27:])+len(head)==page['length']
    assert pos+len(head)==page['payloadStart'] and sum(head[27:])==page['payloadLength']
    headers[pos]=head
    if serial==video['serial']:
        assert page['track']=='Theora'
        if not groups or groups[-1]['end']!=pos or groups[-1]['end']-groups[-1]['start']+page['length']>1024*1024:
            groups.append(dict(start=pos,end=pos,pages=[]))
        group=groups[-1]
        group['pages'].append(page)
        group['end']+=page['length']
    else:
        assert serial==audio['serial'] and page['track']=='Vorbis'
    pos+=page['length']
assert pos==version['indexedPrefix']<=source['size']
assert all(group['end']-group['start']==sum(p['length'] for p in group['pages']) for group in groups)
assert groups[-1]['pages'][-1]['granule']>=0
# Ogg framing checksum per RFC 3533. Check the original page intact.
def entry(n):
    value=n<<24
    for _ in range(8):value=((value<<1)^(0x04c11db7 if value&0x80000000 else 0))&0xffffffff
    return value
lut=[entry(n) for n in range(256)]
def verify(data,p):
    assert data.startswith(headers[p['offset']]) and len(data)==p['length']
    crc=0
    for c in data[:22]+bytes(4)+data[26:]:
        crc=((crc<<8)&0xffffffff)^lut[(crc>>24)^c]
    assert crc==p['checksum']
journal=OUT/'mbn-theora-parts.json'
log=read(journal) if journal.exists() else dict(started=stamp(),requests=[],audioBytesRequested=0)
if log.get('stop'):raise SystemExit('previous request encountered limit, stop')
async def capture():
    prev={item['span']:item for item in log['requests']}
    async with aiohttp.ClientSession(connector=aiohttp.TCPConnector(limit=1),timeout=aiohttp.ClientTimeout(total=45),cookie_jar=aiohttp.DummyCookieJar(),auto_decompress=False) as client:
        path=W/'raw'
        path.mkdir(exist_ok=True)
        target=path/'mbn.ogv'
        with (W/'theora.partial').open('wb') as combined:
            for group in groups:
                a,b=group['start'],group['end']
                span=f'{a}-{b-1}'
                cache=W/('theora-'+span+'.part')
                if span in prev:
                    data=cache.read_bytes()
                    assert digest(data)==prev[span]['sha256']
                else:
                    await asyncio.sleep(1.5)
                    hdr={'Range':'bytes='+span,'Accept-Encoding':'identity','If-Match':version['etag'],'User-Agent':UA}
                    async with client.get(source['original'],headers=hdr,proxy=getproxies().get('https'),allow_redirects=False) as r:
                        if r.status!=206:
                            log['stop']=dict(ipc='Range',status=r.status,retryAfter=r.headers.get('Retry-After'),span=span)
                            write(journal,log)
                            raise SystemExit('stopped: '+str(r.status))
                        assert r.headers.get('Content-Range')==f"bytes {span}/{source['size']}" and r.content_length==b-a
                        assert r.headers.get('ETag')==version['etag'] and r.headers.get('Content-Encoding','identity')=='identity'
                        data=await r.read()
                        assert len(data)==b-a
                for p in group['pages']:
                    start=p['offset']-a
                    verify(data[start:start+p['length']],p)
                if span not in prev:
                    cache.write_bytes(data)
                    log['requests'].append(dict(span=span,status=206,size=b-a,sha256=digest(data),pages=len(group['pages']),serial=video['serial']))
                    write(journal,log)
                combined.write(data)
                print('checked',span,len(group['pages']),flush=True)
        (W/'theora.partial').replace(target)
    ff=ROOT/'.local/bin'
    subprocess.run([ff/'ffmpeg','-v','error','-xerror','-nostdin','-protocol_whitelist','file','-i',target,'-map','0:v:0','-f','null','-'],check=True)
    stream,=json.loads(subprocess.check_output([ff/'ffprobe','-v','error','-count_frames','-show_streams','-of','json',target]))['streams']
    assert stream['codec_name']=='theora' and stream['codec_type']=='video'
    assert [stream['width'],stream['height']]==source['resolution'] and stream['r_frame_rate']=='30000/1001'
    nf=int(stream['nb_read_frames'])
    assert nf==version['completeFrames']
    result=dict(verified=stamp(),page=source['commons'],name=target.name,sha256=digest(target.read_bytes()),size=target.stat().st_size,
        frames=nf,full=bool(version.get('completeIndex')),audioBytesRequested=0,resolution=source['resolution'],fps=stream['r_frame_rate'],
        pages=seq[video['serial']],sourceSerial=video['serial'],checksumVerified=True,seconds=nf*1001/30000,
        indexedPrefixBytes=version['indexedPrefix'],lastCompleteFrame=nf-1)
    write(OUT/'mbn-track.json',result)
    print(result)
asyncio.run(capture())
