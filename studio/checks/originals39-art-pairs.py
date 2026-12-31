"""Real screenshots of every unblocked illustration frame versus a decoded Fari picture.
No proxy imagery: unmodified drawing logic, first missing image always throws.
"""
import csv,sys,io,subprocess,runpy,json,mimetypes,concurrent.futures
from pathlib import Path
from PIL import Image,ImageStat,ImageChops
from playwright.sync_api import sync_playwright
from reference_catalog import project,report,cache,version,load,save,sha

if not __debug__:raise RuntimeError('Assertions must be enabled')
previous=runpy.run_path(str(Path(__file__).with_name('art-input-replay.py')))
origin=previous['origin']
root=report/'originals39/art/pairs'
ff=project/'.local/bin'
expected={'T042':315,'T056':16,'T057':24}
def setup(code):
    movie=cache/'full'/(code+'.mp4')
    meta=load(report/'site-tracks'/(code+'.json'))
    prior=load(report/'art-inputs'/(code+'.json'))
    assert prior['source']==meta['commit']==version and sha(movie.read_bytes())==meta['sha256']
    assert not meta['audioBytesRequested'] and prior['verified']
    output=root/code
    output.mkdir(exist_ok=True,parents=True)
    fps=prior['fps']
    main=prior['series'][0]
    assert main['panel']==0 and main['frames']==meta['frames']==fps*meta['duration']
    spans=[(seg['start'],seg['end']) for seg in main['segments'] if seg['missing'] is None]
    frames=[n for a,z in spans for n in range(a,z)]
    assert len(frames)==len(set(frames))==main['available']==expected[code]
    return movie,meta,prior,output,fps,main,spans,frames

def decode(code):
    movie,meta,prior,output,fps,main,spans,frames=setup(code)
    probe=json.loads(subprocess.check_output([ff/'ffprobe','-v','error','-of','json','-show_streams','-show_frames',
        '-show_entries','frame=best_effort_timestamp_time:stream=width,height,avg_frame_rate,codec_type',movie]))
    stream,=probe['streams']
    assert stream['codec_type']=='video' and stream['avg_frame_rate']==f'{fps}/1'
    assert (stream['width'],stream['height'])==(1280,720) and len(probe['frames'])==meta['frames']
    assert all(abs(float(v['best_effort_timestamp_time'])-i/fps)<=0.000001 for i,v in enumerate(probe['frames']))
    select='select='+'+'.join(f'between(n\\,{a}\\,{z-1})' for a,z in spans)
    subprocess.run([ff/'ffmpeg','-nostdin','-v','error','-xerror','-y','-i',movie,'-an','-vf',select,
        '-fps_mode','passthrough','-enc_time_base',f'1:{fps}','-frame_pts','1','-compression_level','1',
        '-pix_fmt','rgb24','-c:v','png',output/'%04d-fari.png'],check=True,timeout=120)
    assert {p.name for p in output.glob('*-fari.png')}=={f'{n:04d}-fari.png' for n in frames}
    # Direct time-seeks check a separate decoding route at every interval boundary.
    for n in sorted({k for a,z in spans for k in (a,z-1)}):
        data=subprocess.check_output([ff/'ffmpeg','-nostdin','-v','error','-xerror','-ss',str(n/fps),'-i',movie,
           '-an','-frames:v','1','-pix_fmt','rgb24','-c:v','png','-f','image2pipe','-'])
        with Image.open(io.BytesIO(data)) as im, Image.open(output/f'{n:04d}-fari.png') as saved:
            assert ImageChops.difference(im,saved).getbbox() is None,(code,n)
    print(code,'decoded',len(frames),flush=True)

def shoot(code):
    movie,meta,prior,output,fps,main,spans,frames=setup(code)
    fixed=previous['fixed']
    src=fixed/'styles'/previous['slugs'][code]/'demo'
    overrides=previous['adapters'](code,src)
    assert prior['adapters']=={k:sha(v) for k,v in overrides.items()}
    errors=[]
    seen={}
    def local(route):
        path=route.request.url[len(origin):]
        if not route.request.url.startswith(origin) or path not in prior['resources'] or route.request.method!='GET':
            errors.append('unexpected request')
            return route.abort()
        base=previous['work']/code if path.startswith('fonts/') else fixed if path=='core/lib.js' else src
        data=(base/path).read_bytes()
        seen[path]=sha(data)
        assert seen[path]==prior['resources'][path]
        route.fulfill(body=overrides.get(path,data),content_type=mimetypes.guess_type(path)[0],status=200)
    with sync_playwright() as play:
        b=play.chromium.launch(channel='chrome',headless=True,args=['--mute-audio','--disable-background-networking','--disable-sync','--enable-unsafe-swiftshader','--host-resolver-rules=MAP * ~NOTFOUND'])
        try:
            ctx=b.new_context(viewport={'width':1920,'height':1080},locale='zh-CN',offline=True,service_workers='block')
            ctx.route('**/*',local)
            pg=ctx.new_page()
            pg.on('pageerror',lambda err:errors.append(str(err)[:200]))
            pg.goto(origin+'index.html')
            pg.wait_for_function('window.READY===true',timeout=35000)
            assert round(pg.evaluate('window.DUR')*fps)==main['frames']
            current=previous['scan'](pg,0,main['frames'],fps,0)
            assert current==main,(code,'different missing inputs')
            pg.reload()
            pg.wait_for_function('window.READY===true')
            for i,k in enumerate(frames):
                pg.evaluate("""async ([k,fps])=>{window.resetFilm(); window.render(k/fps);
                   await document.fonts.ready; await new Promise(resolve=>requestAnimationFrame(resolve));}""",[k,fps])
                shot=pg.screenshot(type='png')
                assert not errors and Image.open(io.BytesIO(shot)).size==(1920,1080)
                (output/f'{k:04d}-source.png').write_bytes(shot)
                if (i+1)%40==0:print(code,'screenshots',i+1,flush=True)
            assert seen==prior['resources'] and not errors
            save(output/'receipt.json',dict(version=version,code=code,sha256=meta['sha256'],fps=fps,main=current,
                 browser=b.version,adapters=prior['adapters'],resources=seen,errors=errors))
        finally:b.close()
    print(code,'captured',len(frames),flush=True)

def calculate(code,verify=False):
    movie,meta,prior,output,fps,main,spans,frames=setup(code)
    rec=load(output/'receipt.json')
    assert rec['main']==main and rec['resources']==prior['resources'] and rec['sha256']==meta['sha256']
    rows=[]
    for n in frames:
        files={k:output/f'{n:04d}-{k}.png' for k in ['fari','source','delta']}
        with Image.open(files['fari']) as f, Image.open(files['source']) as s:
            assert f.size==(1280,720) and s.size==(1920,1080)
            lhs=f.convert('RGB')
            rhs=s.convert('RGB').resize(lhs.size,Image.Resampling.LANCZOS)
            diff=ImageChops.difference(lhs,rhs)
            mean=lambda im:sum(ImageStat.Stat(im).mean)/3
            small=ImageChops.difference(lhs.resize((160,90),Image.Resampling.BOX),rhs.resize((160,90),Image.Resampling.BOX))
            stats=dict(mae=round(mean(diff),5),coarse=round(mean(small),5),
                  refStd=round(max(ImageStat.Stat(lhs).stddev),5),sourceStd=round(max(ImageStat.Stat(rhs).stddev),5))
            if verify:
                with Image.open(files['delta']) as stored:
                    assert ImageChops.difference(stored,diff).getbbox() is None
            else:diff.save(files['delta'],compress_level=1)
        rows.append(dict(code=code,frame=n,pts=round(n/fps,8),**stats,paths={k:str(p.relative_to(root)) for k,p in files.items()},
                    hashes={k:sha(p.read_bytes()) for k,p in files.items()}))
    if verify:
        assert load(output/'pairs.json')==rows
        assert len(list(output.glob('*.png')))==3*len(rows)
    else:save(output/'pairs.json',rows)
    print(code,'verified' if verify else 'measured',len(rows),'mean',round(sum(i['mae'] for i in rows)/len(rows),4),
          'highest',sorted([(i['mae'],i['frame']) for i in rows],reverse=True)[:6],flush=True)

if __name__=='__main__':
    mode=sys.argv[1]
    task={'decode':decode,'capture':shoot,'measure':calculate,'verify':lambda code:calculate(code,True)}[mode]
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        list(pool.map(task,sys.argv[2:] or list(expected)))
