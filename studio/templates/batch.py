"""Render the pinned T001–T578 catalogue with synthetic local inputs. No network or production credentials."""
import argparse, asyncio, base64, hashlib, json, sys, shutil, tempfile, io, re
from pathlib import Path
from urllib.parse import urlsplit
from PIL import Image, ImageStat
from playwright.async_api import async_playwright

src=Path(__file__).resolve().parent
root=src.parents[1]
workspace=root/'.local/runtime/apps/server/src/utils/workspace'
runtime=workspace/'motion/runtime'
out=root/'test-results/studio/films'
out.mkdir(exist_ok=True,parents=True)
bin_dir=root/'.local/bin'
stage={int(r['code'][1:]):r for r in json.loads((out.parent/'template-stage.json').read_text())}
opus=json.loads((workspace/'opuscar/official-catalog.json').read_text())
motion=json.loads((workspace/'motion/templates.json').read_text())
examples=json.loads((out.parent/'frames/manifest.json').read_text())
def sha(data):return hashlib.sha256(data).hexdigest()
def digest(path):return sha(path.read_bytes())
def save(file,record):file.write_text(json.dumps(record,ensure_ascii=False,indent=1)+'\n')
async def process(*args):
    child=await asyncio.create_subprocess_exec(*map(str,args),stderr=asyncio.subprocess.PIPE,stdout=asyncio.subprocess.PIPE)
    stdout,err=await child.communicate()
    if child.returncode:raise RuntimeError(str(args[0])+' '+err.decode()[-500:])
    return stdout
async def streams(file):
    return json.loads(await process(bin_dir/'ffprobe','-v','error','-count_frames','-show_entries',
        'stream=codec_type,width,height,avg_frame_rate,codec_name,nb_read_frames,duration','-of','json',file))['streams']
def clock(t):return f'00:00:{t:06.3f}'
def stories():
    plans={}
    for f in sorted(src.glob('*.txt')):
        for line in f.read_text().splitlines():
            if not line.strip() or line.startswith('#'):continue
            n,rest=line.strip().split(' ',1)
            i=int(n)
            assert i not in plans,n
            parts=rest.split('|')
            if len(parts)==2:
                assert 553<=i<=574
                parts=['original',*parts,'science']
            assert len(parts)==4,line
            palette,title,voice,cuts=parts
            r=stage[i]
            assert r['prepared']
            detail=opus[i-1] if i<100 else motion[i-100]
            assert r['id'].split('.')[1]==(detail.get('id') or detail['slug'])
            plans[i]=dict(code=r['code'],id=r['id'],family=r['family'],engine=r['engine'],guide=detail.get('guide'),
                needs=detail.get('needs'),referenceOnly=detail.get('referenceOnly',False),palette=palette,title=title,
                voice=voice,cuts=cuts.split(),notes=detail.get('descriptionZh') or detail.get('cn') or detail['description'])
    return plans

async def capture(browser,html,folder,meta):
    ctx=await browser.new_context(service_workers='block',viewport={'width':meta['width'],'height':meta['height']})
    errors=[]
    code=meta['code']
    async def router(route):
        url=urlsplit(route.request.url)
        if url.hostname=='film.invalid' and url.scheme=='https':
            if url.path=='/index.html':return await route.fulfill(content_type='text/html;charset=utf-8',body=html)
            if url.path.startswith('/runtime/'):
                f=(runtime/url.path[9:]).resolve()
                if runtime in f.parents and f.is_file() and f.suffix=='.mjs':
                    return await route.fulfill(content_type='application/javascript',path=f)
        errors.append(url.path)
        return await route.abort()
    await ctx.route('**/*',router)
    p=await ctx.new_page()
    p.on('pageerror',lambda e:errors.append(str(e)))
    try:
        await p.goto('https://film.invalid/index.html',wait_until='domcontentloaded',timeout=8000)
        await p.wait_for_function("window.READY && typeof window.render==='function'",timeout=4000)
        assert not errors,errors
        n=round(meta['duration']*24)
        still="""async frames=>{const c=document.querySelector('canvas'),a=[];for(const f of frames){
         await window.render(f/24);a.push(c.toDataURL('image/jpeg',.935).split(',')[1])}return a}"""
        preview=await p.evaluate(still,[n//6,n//2,5*n//6,n//6])
        assert preview[0]==preview[-1],'backward seek mismatch'
        assert len(set(preview))>=2,'unchanging samples'
        deviations=[]
        for j,strbuf in enumerate(preview[:3]):
            buf=base64.b64decode(strbuf)
            (folder/f'{j}.jpg').write_bytes(buf)
            with Image.open(io.BytesIO(buf)) as im:deviations.append(round(max(ImageStat.Stat(im).stddev),2))
        assert min(deviations)>1.5,str(deviations)
        clip=folder/'silent.mp4'
        child=await asyncio.create_subprocess_exec(str(bin_dir/'ffmpeg'),'-nostdin','-v','error','-y','-framerate','24',
            '-f','image2pipe','-c:v','mjpeg','-i','pipe:0','-an','-c:v','libx264','-threads','2','-preset','veryfast','-crf','21',
            '-pix_fmt','yuv420p',str(clip),stdin=asyncio.subprocess.PIPE)
        try:
            seen=set()
            for i in range(0,n,12):
                for text in await p.evaluate(still,list(range(i,min(n,i+12)))):
                    buf=base64.b64decode(text,validate=True)
                    seen.add(sha(buf))
                    child.stdin.write(buf)
                await child.stdin.drain()
        finally:
            child.stdin.close()
            status=await child.wait()
        assert status==0 and len(seen)>=n//3,(status,len(seen),n)
        assert not errors,errors
        meta.update(distinct=len(seen),deviation=deviations,backwardSeek=True)
        return clip
    except Exception as exc:
        raise RuntimeError(f'{exc} {errors[:3]}') from exc
    finally:await ctx.close()

def study(plan):
    source=src/'shots'/(plan['code']+'.mjs')
    return source.read_bytes() if source.exists() else b''

def markup(plan):
    if plan['palette']=='original':
        demo=plan['id'].split('science3d-')[1]
        script=f'import {{runTemplate}} from "./runtime/science3d/examples/{demo}.mjs";await runTemplate({{width:360,height:640}})'
        return '<!doctype html><meta charset="utf-8"><body><script type="module">'+script+'</script>'
    js=(src/'scene.mjs').read_text()+'\n'+study(plan).decode()
    return ('<!doctype html><meta charset="utf-8"><style>*{margin:0}canvas{display:block;width:100vw;height:100vh;object-fit:contain}</style>'
       +'<canvas width="'+str(plan['width'])+'" height="'+str(plan['height'])+'"></canvas><script type="module">\nconst plan='
       +json.dumps(plan,ensure_ascii=False).replace('<','\\u003c')+';\n'+js+'\n</script>')

async def render(browser,i,plan,force):
    code=plan['code']
    dest=out/code
    record=dest/'film.json'
    real=plan['palette']=='original'
    fingerprint=sha(json.dumps(plan,sort_keys=True).encode()+Path(__file__).read_bytes()+(b'' if real else (src/'scene.mjs').read_bytes()+study(plan)))
    if not force and record.exists():
        old=json.loads(record.read_text())
        if old.get('fingerprint')==fingerprint and (dest/'film.mp4').exists() and old['sha256']==digest(dest/'film.mp4'):return 'cached'
    if shutil.disk_usage(out).free<5*1024**3: raise RuntimeError('Less than 5 GiB free')
    with tempfile.TemporaryDirectory(dir=out,prefix='.'+code) as tmp:
        folder=Path(tmp)
        speech=folder/'take.aiff'
        await process('/usr/bin/say','-v','Tingting','-r','188','-o',speech,plan['voice'])
        duration=float((await streams(speech))[0]['duration'])
        seconds=10 if real else max({551:12,552:15}.get(i,6),round(duration+1))
        if duration>seconds-.15:raise ValueError(f'Voice too long {duration}s')
        lead=min(.55,(seconds-duration)*.5)
        vtt=folder/'captions.vtt'
        vtt.write_text(f"WEBVTT\n\n{clock(lead)} --> {clock(lead+duration)}\n{plan['voice']}\n")
        width,height=(360,640) if real else (270,480) if i in {505,512,552} else (480,270)
        plan.update(duration=seconds,width=width,height=height,localVoiceSeconds=duration,voiceStart=lead)
        index=folder/'index.html'
        html=markup(plan)
        index.write_text(html)
        timeline=folder/'TIMELINE.md'
        timeline.write_text(f"# {code} {plan['title']}\n\n{plan['id']}\n\n{plan['notes']}\n\n"
            +"\n".join(f"- {seconds*j/len(plan['cuts']):.2f} s  {shot}" for j,shot in enumerate(plan['cuts']))
            +f"\n\n本机普通话旁白 {duration:.3f} 秒，字幕随实测语音长度。无配乐。\n\n{plan['voice']}\n")
        if real:
            clip=out.parent/'frames'/f'{code}.mp4'
            saved=examples[code]['nativeExport']
            assert digest(clip)==saved['sha256']
            plan.update(distinct=saved['distinct'],sourceVideoSHA256=saved['sha256'])
            for k in range(2):shutil.copy(out.parent/'frames'/f'{code}-{k}.jpg',folder/f'{k}.jpg')
        else:clip=await capture(browser,html,folder,plan)
        film=folder/'film.mp4'
        await process(bin_dir/'ffmpeg','-nostdin','-v','error','-y','-i',clip,'-i',speech,'-i',vtt,'-map','0:v','-map','1:a','-map','2:s',
            '-c:v','copy','-af',f'adelay={round(lead*1000)}:all=1,apad','-c:a','aac','-b:a','64k','-c:s','mov_text','-metadata:s:s:0','language=zho',
            '-t',str(seconds),'-movflags','+faststart',film)
        video,audio,sub=await streams(film)
        assert (video['codec_name'],video['width'],video['height'],video['avg_frame_rate'],int(video['nb_read_frames']))==('h264',width,height,'24/1',24*seconds)
        assert audio['codec_name']=='aac' and abs(float(audio['duration'])-seconds)<.1
        assert sub['codec_name']=='mov_text' and int(sub['nb_read_frames'])>=1
        pcm=await process(bin_dir/'ffmpeg','-nostdin','-v','error','-i',film,'-map','0:a','-ar','8000','-ac','1','-f','s16le','-')
        peak=max(abs(a) for a in memoryview(pcm).cast('h'))
        assert peak>500
        plan.update(streams=[video,audio,sub],speechPeak=peak,sha256=digest(film),bytes=film.stat().st_size,sourceSHA256=digest(index),
            captionsSHA256=digest(vtt),timelineSHA256=digest(timeline),fingerprint=fingerprint)
        speech.unlink()
        if not real:clip.unlink()
        save(folder/'film.json',plan)
        if dest.exists():shutil.rmtree(dest)
        folder.rename(dest)
        return 'ok'
async def main(args):
    plans=stories()
    selected=sorted(n for n in plans if args.start<=n<=args.end and (not args.only or n in args.only))
    sem=asyncio.Semaphore(args.jobs)
    problems=[]
    async with async_playwright() as pw:
        b=await pw.chromium.launch(channel='chrome',headless=True,args=['--mute-audio','--disable-background-networking'])
        async def work(i):
            async with sem:
                try:
                    status=await asyncio.wait_for(render(b,i,plans[i],args.force),timeout=120)
                    print(i,status,flush=True)
                except Exception as e:
                    problems.append((i,str(e)[:280]))
                    print(i,'ERROR',repr(e),flush=True)
        await asyncio.gather(*(work(i) for i in selected))
        await b.close()
    print('attempted',len(selected),'failures',problems)
    return int(bool(problems))
if __name__=='__main__':
    ap=argparse.ArgumentParser()
    ap.add_argument('--only',type=int,nargs='+')
    ap.add_argument('--start',type=int,default=1)
    ap.add_argument('--end',type=int,default=578)
    ap.add_argument('--jobs',type=int,choices=[1,2,3,4],default=2)
    ap.add_argument('--force',action='store_true')
    sys.exit(asyncio.run(main(ap.parse_args())))
