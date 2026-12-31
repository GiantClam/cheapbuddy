"""Recover the Marine Corps documentary B-roll used by the original city renderer.
Run with the local Opuscar Python environment. The processed output has one video stream.
"""
import subprocess, json, re, hashlib, shutil, os, sys
from pathlib import Path
from PIL import Image, ImageChops, ImageStat
from reference_catalog import project, report, load, save, sha, cache, base
if not __debug__:raise RuntimeError('Use assertions')
out=report/'originals39/fleet'
work=project/'.local/originals39/fleet'
out.mkdir(exist_ok=True,parents=True)
work.mkdir(exist_ok=True,parents=True)
os.environ['PATH']=str(project/'.local/bin')+':'+os.environ['PATH']
demo=base/'opuscar/library/styles/city-symphony/demo'
source=load(out/'provenance.json')
row=source['source']
movie=work/'465706.webm'
assert source['meta']['Copyrighted']=='False' and source['meta']['UsageTerms']=='Public domain'
assert source['meta']['ImageDescription']=='DVIDS - Video - Parade of Ships B-Roll'
assert row==load(report/'originals39/city/commons.json')['rows']['fw16']
record=next(json.loads(s) for s in (demo/'SOURCES.jsonl').read_text().splitlines() if json.loads(s)['name']=='fw16')
assert row['original']==record['url'] and row['sourceSHA1']=='da378afdeab83839923429cc077d5edf3dd9e5cf'
assert record['file']=='raw/fw16.mp4' and '100–200 s excerpt' in record['note']
def command(*args):
    return subprocess.check_output(args,cwd=work,stderr=subprocess.STDOUT,text=True)
def probe(path):
    return json.loads(command('ffprobe','-v','error','-show_streams','-of','json',path))['streams']
def picture(file):
    v,=probe(file)
    assert v['codec_type']=='video' and v['codec_name']=='h264' and (v['width'],v['height'])==(1920,1080)
    command('ffmpeg','-nostdin','-v','error','-xerror','-i',file,'-an','-f','null','-')
    return {**{k:v[k] for k in ('codec_name','width','height','avg_frame_rate','duration','nb_frames')},'sha256':sha(file.read_bytes())}
def main():
    for sub in ('tools','raw','fonts'):(work/sub).mkdir(exist_ok=True)
    if '--fetch' in sys.argv and (not movie.exists() or movie.stat().st_size<row['size']):
        subprocess.run(['curl','-fsS','-C','-','--max-time','720','-A','CheapBuddy/1.0 (https://github.com/MedrixAI/farivideo; DVIDS public domain B-Roll review)',
            row['original'],'-o',movie],check=True)
    first=movie
    if '--window' in sys.argv:
        # Freeze the uninterrupted first HTTP response. The originally used
        # 100–200 second window is contained in it with more than 30s to spare.
        first=work/'verified-window.webm'
        with movie.open('rb') as f:chunk=f.read(115943816)
        assert len(chunk)==115943816
        first.write_bytes(chunk)
        del chunk
    else:assert movie.stat().st_size==row['size'] and hashlib.sha1(movie.read_bytes()).hexdigest()==row['sourceSHA1']
    original=probe(first)[0]
    assert original['codec_name']=='vp8' and (original['width'],original['height'])==(1920,1080)
    result={'sourceSHA256':sha(first.read_bytes()),'sourceBytes':first.stat().st_size,'asset':record['file'],'scripts':{},'clips':{},'samples':[],'completeArchive':first==movie}
    for name in ('shots.py','timeline.py','prep.py','render.py','fetch_sources.py'):
        f=demo/'tools'/name
        shutil.copyfile(f,work/'tools'/name)
        result['scripts'][name]=sha(f.read_bytes())
    for f in (project/'.local/extended-repair/T004/fonts').glob('*.ttf'):
        shutil.copyfile(f,work/'fonts'/f.name)
    fetch=(work/'tools/fetch_sources.py').read_text()
    assert "'-crf', '14', '-preset', 'fast'" in fetch and "'-pix_fmt', 'yuv420p', '-an'" in fetch
    raw=work/record['file']
    command('ffmpeg','-nostdin','-v','error','-xerror','-y','-ss','100','-i',first,'-t','100',
        '-vf',"scale='min(1920,iw)':-2:flags=lanczos",'-c:v','libx264','-crf','14','-preset','fast',
        '-pix_fmt','yuv420p','-an',raw)
    result['video']=picture(raw)
    assert abs(float(result['video']['duration'])-100)<.05 and result['video']['avg_frame_rate']=='30000/1001'
    sys.path.insert(0,str(work/'tools'))
    from shots import CLIPS,SHOTS
    names=[name for name,q in CLIPS.items() if q['src']=='fw']
    assert set(names)=={'s14_harbor','g_harbor','g_esb'}
    log=command(sys.executable,'-B','tools/prep.py',*names,'--force','-j','1')
    assert 'ran out of frames' not in log and 'repeats the last one' not in log
    for name in names:
        clip=picture(work/f'work/clips/{name}.mp4')
        assert int(clip['nb_frames'])==CLIPS[name]['n']
        result['clips'][name]=clip
    shot=next(s for s in SHOTS if s['id']=='s14_harbor')
    indices=range(round(shot['t0']*30),round(shot['t1']*30))
    assert list(indices)==list(range(428,435))
    command(sys.executable,'-B','tools/render.py','--still',*[s for n in indices for s in (str(n/30),out/f'{n}-full.png')])
    film=cache/'full/T004.mp4'
    assert sha(film.read_bytes())==load(report/'site-tracks/T004.json')['sha256']
    for n in indices:
        command('ffmpeg','-nostdin','-v','error','-y','-ss',str(n/30),'-i',film,'-an','-frames:v','1',out/f'{n}-site.png')
        with Image.open(out/f'{n}-full.png') as full,Image.open(out/f'{n}-site.png') as a:
            assert full.size==(1920,1080) and a.size==(1280,720)
            b=full.convert('RGB').resize(a.size,Image.Resampling.LANCZOS)
            b.save(out/f'{n}-local.png')
            d=ImageChops.difference(a,b)
            d.save(out/f'{n}-diff.png')
            mae=round(sum(ImageStat.Stat(d).mean)/3,5)
        result['samples'].append(dict(frame=n,mae=mae,hashes=[sha((out/f'{n}-{name}.png').read_bytes()) for name in ['site','local','diff']]))
    save(out/('verified.json' if first==movie else 'window.json'),result)
    print(result['video'],[x['mae'] for x in result['samples']])
if __name__=='__main__':main()
