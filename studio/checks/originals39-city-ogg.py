"""Walk Ogg page boundaries only. Never guess payload sizes or read any Vorbis payload."""
import aiohttp,asyncio,runpy,sys,struct,time,re,json
from pathlib import Path
from urllib.request import getproxies
if not __debug__:raise RuntimeError("run without -O")
s=runpy.run_path(str(Path(__file__).with_name('originals39-city.py')))
OUT,W,read,write,stamp,digest,UA=[s[k] for k in ('OUT','W','read','write','stamp','digest','UA')]
row=read(OUT/'commons.json')['rows']['mbn']
video,audio=[next(r for r in row['streams'] if r['type']==k) for k in ('Theora','Vorbis')]
assert video['size']+audio['size']==row['size'] and row['resolution']==[1920,1080]
assert row['original']=='https://upload.wikimedia.org/wikipedia/commons/5/52/Manhattan_Bridge_N_train_vc.ogv'
status=OUT/'ogg.json'
info=read(status) if status.exists() else dict(start=stamp(),source=row['original'],audioPayloadBytes=0,videoPayloadBytes=0,requests=[],pages=[])
if info.get('stop'):
    stop=info['stop']
    transient=stop.get('type')=='TimeoutError'
    if '--slow-resume' not in sys.argv or not transient and (stop.get('status')!=429 or info.get('history')):
        raise SystemExit('Earlier request stopped. No automatic retry.')
    import datetime
    elapsed=time.time()-datetime.datetime.fromisoformat(info['updated']).timestamp()
    assert elapsed>=max(15 if transient else 60,int(stop.get('retryAfter',0)))
    saved=OUT/('ogg-first-stop.json' if not transient else f"ogg-timeout-{len(info['pages'])}.json")
    if not saved.exists():write(saved,info)
    info.setdefault('history',[]).append(dict(restart=stamp(),waitSeconds=elapsed,stopped=info.pop('stop')))
def persist():
    info['updated']=stamp()
    write(status,info)
async def main():
    async with aiohttp.ClientSession(connector=aiohttp.TCPConnector(limit=1),timeout=aiohttp.ClientTimeout(total=35),cookie_jar=aiohttp.DummyCookieJar(),auto_decompress=False) as client:
        last=0
        async def fetch(a,n,role):
            nonlocal last
            assert 0<=a<row['size'] and 0<n<=65025 and a+n<=row['size']
            span=f'bytes {a}-{a+n-1}'
            headers={'Accept-Encoding':'identity','User-Agent':UA,'Range':span.replace(' ','=')}
            if info.get('etag'):headers['If-Match']=info['etag']
            # One range in flight. Preserve a gap even if a response is cached.
            await asyncio.sleep(max(0,1.35-(time.monotonic()-last)))
            last=time.monotonic()
            async with client.get(row['original'],headers=headers,allow_redirects=False,proxy=getproxies().get('https')) as r:
                trace=dict(span=span,status=r.status,kind=role)
                info['requests'].append(trace)
                if r.status!=206:
                    info['stop']=dict(status=r.status,reason='no requested range',retryAfter=r.headers.get('Retry-After'))
                    persist()
                    raise SystemExit('HTTP '+str(r.status)+' stop')
                assert r.headers.get('Content-Encoding','identity')=='identity' and r.content_length==n
                assert r.headers.get('Content-Range')==span+'/'+str(row['size'])
                if 'etag' not in info:info['etag']=r.headers['ETag']
                assert info['etag']==r.headers['ETag']
                chunk=await r.read()
                assert len(chunk)==n
                trace['sha256']=digest(chunk)
                return chunk
        bySerial={video['serial']:'Theora',audio['serial']:'Vorbis'}
        nextSeq={serial:0 for serial in bySerial}
        pos=0
        for p in info['pages']:
            assert p['offset']==pos and p['seq']==nextSeq[p['serial']]
            nextSeq[p['serial']]+=1
            pos+=p['length']
        def complete():
            return max([0]+[(p['granule']>>6)+(p['granule']&63) for p in info['pages']
                        if p['serial']==video['serial'] and p['granule']>=0])
        while pos<row['size'] and len(info['pages'])<int(sys.argv[1]) and complete()<int(sys.argv[2]):
            head=await fetch(pos,27,'OggHeader')
            assert head[:5]==b'OggS\0'
            flags,granule,serial,seq,crc,count=struct.unpack_from('<BqIIIB',head,5)
            assert serial in bySerial and seq==nextSeq[serial] and flags<=7
            nextSeq[serial]+=1
            sizes=await fetch(pos+27,count,'OggLacing') if count else b''
            bodySize=sum(sizes)
            start=pos+27+count
            assert start+bodySize<=row['size']
            p=dict(offset=pos,serial=serial,seq=seq,track=bySerial[serial],granule=granule,flags=flags,
                   length=27+count+bodySize,payloadStart=start,payloadLength=bodySize,checksum=crc)
            (W/f'mbn-{pos}.header').write_bytes(head+sizes)
            info['pages'].append(p)
            pos+=p['length']
            info['indexedPrefix']=pos
            info['completeFrames']=complete()
            persist()
            if len(info['pages'])%10==0:
                print(len(info['pages']),serial,seq,pos,complete(),flush=True)
        persist()
        if pos==row['size']:
            for stream in [video,audio]:
                group=[p for p in info['pages'] if p['serial']==stream['serial']]
                assert sum(p['length'] for p in group)==stream['size'] and group[-1]['flags']&4
            info['completeIndex']=True
            persist()
try:asyncio.run(main())
except (AssertionError,aiohttp.ClientError,asyncio.TimeoutError,KeyError) as e:
    info['stop']=dict(type=type(e).__name__,reason='response or boundary validation failed')
    persist()
    raise
