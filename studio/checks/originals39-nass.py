"""Look up only the matching federal publication in public Common Crawl CDX records."""
import gzip, json, hashlib, re, time, base64, os, sys
from pathlib import Path
from urllib.parse import urlsplit
import requests
from reference_catalog import project, report, sha, save
if not __debug__:raise RuntimeError("Use assertions")
work=project/'.local/originals39/nass'
dest=report/'originals39/nass'
for p in [work,dest]:p.mkdir(parents=True,exist_ok=True)
data='https://data.commoncrawl.org/'
paths=['gov,usda,nal,esmis)/sites/default/release-files/796006/hcny0726.pdf',
       'gov,usda,nass,release)/reports/hcny0726.pdf',
       'gov,usda,nass)/publications/todays_reports/reports/hcny0726.pdf']
client=requests.Session()
client.headers.update({'User-Agent':'CheapBuddy local source verification/1.0 (USDA public report hcny0726.pdf)','Accept-Encoding':'identity'})
def read(url,pos,n):
    assert url.startswith(data) and 0<n<4000000
    f=work/(sha(url.encode())[:20]+f'-{pos}-{n}.part')
    if f.exists():
        raw=f.read_bytes()
        assert len(raw)==n
        return raw
    time.sleep(.28)
    with client.get(url,headers={'Range':f'bytes={pos}-{pos+n-1}'},timeout=36,stream=True) as r:
        r.raise_for_status()
        assert r.status_code==206 and r.headers['Content-Range'].startswith(f'bytes {pos}-{pos+n-1}/'),r.status_code
        raw=r.content
        assert len(raw)==n
        f.write_bytes(raw)
        return raw
def lookup(folder,stats):
    path=folder+'cluster.idx'
    r=client.get(path,headers={'Range':'bytes=0-255'},timeout=25,stream=True)
    r.raise_for_status()
    assert r.status_code==206
    total=int(r.headers['Content-Range'].split('/')[1])
    r.close()
    a,b=0,total
    needle=paths[0].encode()
    # Only the small part of the global sorted index surrounding gov,usda.
    while b-a>300000:
        p=(a+b)//2
        sample=read(path,p,4096).splitlines()[1].split(b' ')[0]
        if sample<=needle:a=p
        else:b=p
    p=a-96000
    buf=read(path,p,b-a+192000)
    idx=[l.split(b'\t') for l in buf.splitlines()[1:-1]]
    assert idx[0][0]<needle and idx[-1][0]>paths[-1].encode()
    stats.update(index=[p,len(buf),sha(buf)],parts=[],hits=[])
    wanted=set()
    for s in paths:
        for j,(left,right) in enumerate(zip(idx,idx[1:])):
            if left[0].split(b' ')[0]<=s.encode()<=right[0].split(b' ')[0]:wanted.add(j)
    assert wanted
    print(folder,'blocks',len(wanted),flush=True)
    for j in sorted(wanted):
        label,name,start,length,_=[s.decode() for s in idx[j]]
        assert re.fullmatch('cdx-[0-9]+.gz',name)
        part=read(folder+name,int(start),int(length))
        stats['parts'].append(dict(index=name,offset=int(start),length=int(length),sha256=sha(part)))
        for line in gzip.decompress(part).splitlines():
            if b'hcny0726' not in line.lower():continue
            key,ts,row=line.decode().split(' ',2)
            if key not in paths:continue
            rec=json.loads(row)
            stats['hits'].append([key,ts,rec])
            print(ts,key,rec['status'],rec['mime'],flush=True)
            if rec['status']!='200' or 'application/pdf' not in (rec['mime'],rec.get('mime-detected')):continue
            assert re.fullmatch(r'crawl-data/CC-MAIN-2026-\d+/segments/[\d.]+/warc/[a-zA-Z0-9.-]+\.warc\.gz',rec['filename'])
            raw=read(data+rec['filename'],int(rec['offset']),int(rec['length']))
            warc=gzip.decompress(raw)
            head,http,pdf=warc.split(b'\r\n\r\n',2)
            assert b'WARC-Target-URI: '+rec['url'].encode() in head
            assert b'HTTP/' in http and pdf.startswith(b'%PDF-') and pdf.endswith(b'\r\n\r\n')
            pdf=pdf[:-4]
            assert b'%%EOF' in pdf[-100:] and base64.b32encode(hashlib.sha1(pdf).digest()).decode()==rec['digest']
            local=work/'hcny0726.pdf'
            if local.exists():assert local.read_bytes()==pdf
            else:local.write_bytes(pdf)
            stats['pdf']=dict(bytes=len(pdf),sha256=sha(pdf),url=rec['url'],crawl=folder)
            return True
def main():
    # Separate records for the release site and for the agricultural library.
    for k in (43,34):
        folder=data+f'cc-index/collections/CC-MAIN-2026-{k}/indexes/'
        stats={'source':folder,'keys':paths}
        try:
            lookup(folder,stats)
        except requests.RequestException as e:
            stats['error']=type(e).__name__
            print(k,stats['error'],flush=True)
            if e.response is not None and e.response.status_code==429:break
        finally:save(dest/f'cc-{k}.json',stats)
if __name__=='__main__':main()
