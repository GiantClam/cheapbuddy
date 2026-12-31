"""Optional local silent export. Use the pinned project's renderer, never run music, voice or mux."""
import os, subprocess, sys, json
from PIL import Image, ImageChops, ImageStat
from pathlib import Path
from reference_catalog import base, project, report, save, sha, load

output=report/'extended-repair'
work=project/'.local/extended-repair'
runner=project/'.local/opus-repair/library'
for code in [arg for arg in sys.argv[1:] if arg!='--verify-only'] or ['T087']:
    assert code in ('T087','T086')
    obj=load(output/(code+'.json'))
    assert obj['passed'] and obj['scope']=='unmodified-project-samples'
    for name,digest in obj['resources'].items():
        f=(runner if name.startswith('core/') else work/code)/name
        assert sha(f.read_bytes())==digest,name
    for f in (runner/'core/render').glob('*.mjs'):
        assert f.read_bytes()==(base/'opuscar/library/core/render'/f.name).read_bytes()
    path=output/(code+'-silent.mp4')
    env=dict(os.environ,PATH=str(project/'.local/bin')+':'+os.environ['PATH'],TMPDIR=str(work),
             PLAYWRIGHT_CHROME=os.getenv('PLAYWRIGHT_CHROME','/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'))
    env.pop('FARI_OPUSCAR_RENDER_WORKERS',None)
    if '--verify-only' not in sys.argv:
        subprocess.run(['node',str(runner/'core/render/video.mjs'),str(work/code),'--fps','24','--workers','2' if code=='T086' else '1','--out',str(path)],
                   cwd=work,env=env,check=True)
    result=json.loads(subprocess.check_output(['ffprobe','-v','error','-count_frames','-show_streams','-of','json',str(path)],env=env))
    v,=result['streams']
    assert v['codec_type']=='video' and v['width']==1920 and v['height']==1080 and v['r_frame_rate']=='24/1'
    assert int(v['nb_read_frames'])==round(obj['duration']*24)
    subprocess.run(['ffmpeg','-hide_banner','-v','error','-xerror','-i',str(path),'-f','null','-'],check=True,env=env)
    compare=[]
    for item in obj['frames']:
        index=round(item['time']*24)
        if abs(index/24-item['time'])>1e-5: continue
        dump=subprocess.check_output(['ffmpeg','-v','error','-ss',str(index/24),'-i',str(path),'-frames:v','1','-f','rawvideo','-pix_fmt','rgb24','-'],env=env)
        frame=Image.frombytes('RGB',(1920,1080),dump)
        with Image.open(output/item['file']) as original:
            diff=sum(ImageStat.Stat(ImageChops.difference(frame,original)).mean)/3
        compare.append(dict(file=item['file'],frame=index,seconds=item['time'],meanPixelDifference=diff))
    assert len(compare)==(10 if code=='T087' else 5) and max(f['meanPixelDifference'] for f in compare)<2
    save(output/(code+'-silent.json'),dict(file=path.name,sha256=sha(path.read_bytes()),stream=v,frameComparisons=compare,
             audio=False,sourceCommit=obj['sourceCommit'],allFramesDecoded=True))
