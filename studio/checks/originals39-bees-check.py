"""Offline verification of the two original sources and ten independent comparisons."""
from pathlib import Path
from PIL import Image,ImageChops,ImageStat
from urllib.parse import urlsplit
from html.parser import HTMLParser
import runpy,json,subprocess,sys
if not __debug__:raise RuntimeError('Assertions required')
c=runpy.run_path(str(Path(__file__).with_name('originals39-bees.py')))
for k in ['project','home','report','save','sha','fixed','sources','source_sha1']:globals()[k]=c[k]
def read(p):return json.loads(p.read_bytes())
assert (report/'README.md').is_file()
attempts=[]
for name,kind in [('v_rows','preroll'),('v_rows','keyframes'),('v_rows','tail'),('v_entrance','keyframes')]:
    proof=read(report/(name+'-'+kind+'.json'))
    assert proof['status']==206 and proof['metadataSourceSHA256']==sha(sources.read_bytes())
    assert proof['sourceSHA1']==source_sha1[name] and proof['etag']==fixed[name][0]
    assert proof['track']=='V_VP9' and proof['audioPayloadBytesRequested']==0
    assert not proof['completeRequestedWindows'] and proof['input']=='range-cache'
    assert urlsplit(proof['source']).hostname=='upload.wikimedia.org'
    blocks=[]
    for x in proof['ranges']:
        a,b=x['start'],x['end']+1
        path=home/name/'ranges'/f'{a}_{b}.bin'
        assert path.stat().st_size==b-a and sha(path.read_bytes())==x['sha256']
        assert all(b<=l or a>=h for l,h in proof['skippedOpusRangesExclusive'])
        blocks.append((a,b,path))
        attempts.append((name,a,b))
    for x in proof['frames']:
        start=x['offset']
        end=start+x['size']
        raw=(home/name/f"{x['ms']:07d}.vp9").read_bytes()
        assert sha(raw)==x['sha256']
        assert any(a<=start and end<=b and raw==path.read_bytes()[start-a:end-a]for a,b,path in blocks)
    path=home/name/(kind+'.ivf')
    assert sha(path.read_bytes())==proof['ivfSHA256']
    report_data=subprocess.check_output([project/'.local/bin/ffmpeg','-nostdin','-v','error','-xerror','-f','ivf','-i',path,
                '-map','0:v:0','-an','-fps_mode','passthrough','-enc_time_base','1:1000','-f','framehash','-']).decode()
    assert '#tb 0: 1/1000' in report_data
    lines=[l.split(',')for l in report_data.splitlines()if not l.startswith('#')]
    assert [r[-1].strip() for r in lines]==[f['decodedSHA256'] for f in proof['frames']]
    assert [int(r[2])for r in lines]==[f['ms']-proof['frames'][0]['ms']for f in proof['frames']]
    assert read(report/(name+'-author.json'))['mediaRequests']==0
pairs=read(report/'pairs.json')
assert pairs['errors']==[]
assert [x['frame']for x in pairs['cases']]==[*range(696,705),1675]
for f in pairs['cases']:
    assert sha((project/f['sourceFile']).read_bytes())==f['inputSHA']
    trio=[]
    for key in ['original','render','diff']:
        path=report/f[key]['file']
        assert sha(path.read_bytes())==f[key]['sha256']
        with Image.open(path)as pic:
            assert pic.size==(1280,720)
            trio.append(pic.convert('RGB'))
    diff=ImageChops.difference(*trio[:2])
    assert diff.tobytes()==trio[2].tobytes()
    assert round(sum(ImageStat.Stat(diff).mean)/3,4)==f['rgbMAE']
assert all(x['valid'] and not x['overflow'] and x['images']==30 for x in read(report/'viewer.json'))
class Links(HTMLParser):
    def handle_starttag(self,tag,attrs):
        for key,v in attrs:
            if key in ('src','href')and not v.startswith('#'):assert (report/v).is_file()
Links().feed((report/'index.html').read_text())
result=dict(code='T001',partial=True,fullOriginalsRecovered=0,uniqueVerifiedRanges=len(set(attempts)),
    sourceBytes=sum(b-a for _,a,b in set(attempts)),audioPayloadBytesRequested=0,
    comparisons=len(pairs['cases']),maxRGBMAE=max(x['rgbMAE']for x in pairs['cases']),minRGBMAE=min(x['rgbMAE']for x in pairs['cases']))
save(report/'checks.json',result)
print(result)
