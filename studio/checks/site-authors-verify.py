"""Check requested Flickr ranges and the recovered USDAgov picture against Commons."""
import json,hashlib,subprocess,sys
from pathlib import Path
from PIL import Image,ImageChops,ImageStat

if not __debug__:raise RuntimeError('run without -O')
root=Path(__file__).resolve().parents[2]
work=root/'.local/site-authors'
ff=root/'.local/bin'
report=root/'test-results/studio/reference/site-authors'
ref=report.parent/'film-inputs/original-stills'
source=work/'v_apiary.sparse'
full='--full' in sys.argv
src=json.loads((report/'sources.json').read_text())['rows']['v_apiary']
index=json.loads((report/'v_apiary-index.json').read_text())
def digest(b):return hashlib.sha256(b).hexdigest()
def save(name,row):
    (report/name).write_text(json.dumps(row,indent=1,ensure_ascii=False)+'\n')
def span(a,n):return f'{a}-{a+n-1}'
assert len(index['video'])==len(index['audio'])==4296
records={}
for line in (report/'v_apiary-chunks.jsonl').read_text().splitlines():
    r=json.loads(line)
    assert r['span'] not in records and r['purpose']=='vide'
    records[r['span']]=r['sha256']
assert set(records)<={span(*part) for part in index['video']}
assert source.stat().st_size==index['size']
pos=min(a for a,n in index['video']+index['audio'])
for a,n in sorted(index['video']+index['audio']):
    assert pos==a and n>0
    pos+=n
assert pos==index['size']
with source.open('rb') as f:
    for a,n in index['audio']:
        f.seek(a)
        assert f.read(n)==bytes(n)
    for a,n in index['video']:
        key=span(a,n)
        if key not in records:
            assert not full
            continue
        f.seek(a)
        assert digest(f.read(n))==records[key],key
print('verified',len(records),'video ranges')
def run(args):
    return subprocess.check_output([ff/'ffmpeg','-v','error','-xerror','-nostdin','-protocol_whitelist','file,pipe',*args])
if full:
    meta=json.loads((report/'v_apiary-video.json').read_text())
    assert meta['verified']==4296 and meta['zeroAudio'] and not meta['audioBytesRequested']
    partial=work/'v_apiary.new.mp4'
    run(['-y','-f','mov','-i',source,'-map','0:v:0','-map_metadata','-1','-c:v','copy','-an','-sn','-dn','-movflags','faststart',partial])
    run(['-i',partial,'-f','null','-'])
    probe=json.loads(subprocess.check_output([ff/'ffprobe','-v','error','-count_frames','-show_streams','-show_packets',
         '-show_entries','packet=size,pos','-of','json',partial]))
    stream,=probe['streams']
    assert stream['codec_name']=='h264' and stream['codec_type']=='video' and stream['avg_frame_rate']=='24/1'
    assert [stream['width'],stream['height']]==src['needed']==[1280,720]
    assert int(stream['nb_read_frames'])==len(probe['packets'])==4296 and float(stream['duration'])==179
    with partial.open('rb') as f:
        for (a,n),item in zip(index['video'],probe['packets']):
            f.seek(int(item['pos']))
            assert int(item['size'])==n and digest(f.read(n))==records[span(a,n)]
    source=work/'v_apiary.mp4'
    partial.replace(source)
summary=dict(page=src['author'],commons=src['page'],source=source.name,full=full,
             audioBytesRequested=0,verifiedRanges=len(records),windows=[],comparisons=[])
if full:summary.update(sha256=digest(source.read_bytes()),frames=4296,seconds=179,fps='24/1',
                       codec='h264',dimensions=src['needed'],decoded=True,remuxVerified=True)
def run_at(t,*args):
    return run(['-threads','1','-ss',str(t),'-f','mov','-i',source,'-an',*args])
base=root/'studio/fari/services/web/toonflow/deploy/opuscar/library/styles/caption-news/demo'
prep=(base/'tools/prep.sh').read_text()
for line in prep.splitlines():
    if not line.startswith('seg ') or 'v_apiary.webm' not in line:continue
    _,label,name,start,duration,crop,width,height=line.split()[:8]
    # Check the full input GOPs, including references both before and after the shot.
    first,stop={'h2':(2093,2213),'rb':(2494,2708),'g1':(2956,3183),'sr':(3700,3949)}[label]
    need={span(a,n) for a,n in index['video'][first:stop]}
    if need-set(records):
        assert not full
        print(label,'still pending',len(need-set(records)))
        continue
    vf=f'fps=30,crop={crop},scale={width}:{height}:flags=lanczos,unsharp=5:5:0.45:5:5:0'
    count=round(float(duration)*30)
    result=run_at(start,'-vf',vf,'-frames:v',str(count),'-f','framehash','-hash','sha256','-')
    frames=[r for r in result.splitlines() if not r.startswith(b'#')]
    assert len(frames)==count
    (report/f'v_apiary-{label}.framehash').write_bytes(result)
    summary['windows'].append(dict(label=label,start=start,duration=duration,crop=crop,width=width,height=height,
                                   gopRange=[first,stop],frames=len(frames)))
    print(label,count)
    run_at(start,'-frames:v','1','-y',report/f'v_apiary-{label}.png')
    t=int(float(start))
    if not (ref/f'v_apiary-{t}.json').exists():continue
    entry=json.loads((ref/f'v_apiary-{t}.json').read_text())
    original=ref/entry['filename']
    assert digest(original.read_bytes())==entry['sha256']
    with Image.open(original) as first_im,Image.open(report/f'v_apiary-{label}.png') as second:
        reference=first_im.convert('RGB')
        assert reference.size==second.size==(1280,720)
        delta=ImageChops.difference(reference,second.convert('RGB'))
        mean=sum(ImageStat.Stat(delta).mean)/3
        print(t,'mean absolute RGB difference',round(mean,3))
        summary['comparisons'].append(dict(time=t,reference=original.name,referenceSHA256=entry['sha256'],
               actual='v_apiary-'+label+'.png',mae=round(mean,4)))
if full:assert len(summary['windows'])==4 and len(summary['comparisons'])==3
save('v_apiary-verified.json' if full else 'v_apiary-windows.json',summary)
