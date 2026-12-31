"""QA through the 22 bundled Three.js scenes. No external assets, sound, input uploads or network."""
from pathlib import Path
import asyncio,base64,hashlib,json,subprocess
async def render(root,p,tag,record):
    assert not record['missing'] and record['motion'] and not record.get('js')
    out=root/'test-results/studio/frames'
    dest=out/(tag+'.mp4')
    rate=24
    n=round(record['duration']*rate)
    program="""async ([first,rate])=>{
        const c=document.createElement('canvas');
        c.width=innerWidth;c.height=innerHeight;
        const ctx=c.getContext('2d'),frames=[];
        for(let i=first;i<first+4;i++){
            await window.render(i/rate);
            ctx.drawImage(document.getElementById('science3d-webgl'),0,0);
            ctx.drawImage(document.getElementById('science3d-hud'),0,0);
            frames.push(c.toDataURL('image/jpeg',0.92).split(',')[1]);
        }
        return frames
    }"""
    ff=root/'.local/bin'
    child=await asyncio.create_subprocess_exec(str(ff/'ffmpeg'),'-nostdin','-v','error','-y','-framerate',str(rate),'-f','image2pipe',
            '-c:v','mjpeg','-i','pipe:0','-an','-c:v','libx264','-threads','2','-preset','veryfast','-pix_fmt','yuv420p','-movflags','+faststart',
            str(dest),stdin=asyncio.subprocess.PIPE)
    try:
        seen=set()
        for i in range(0,n,4):
            for image in (await p.evaluate(program,[i,rate]))[:n-i]:
                buf=base64.b64decode(image,validate=True)
                seen.add(hashlib.sha256(buf).hexdigest())
                child.stdin.write(buf)
            await child.stdin.drain()
    finally:
        child.stdin.close()
        code=await child.wait()
    assert not code and len(seen)>n//4
    metadata=json.loads(subprocess.check_output([str(ff/'ffprobe'),'-v','error','-count_frames','-show_entries',
        'stream=width,height,codec_name,nb_read_frames,duration','-of','json',str(dest)]))['streams']
    video,=metadata
    assert video['codec_name']=='h264' and int(video['nb_read_frames'])==n and abs(float(video['duration'])-n/rate)<.03
    assert [video['width'],video['height']]==[360,640]
    record['nativeExport']={**video,'distinct':len(seen),'fps':rate,'file':dest.name,'sha256':hashlib.sha256(dest.read_bytes()).hexdigest(),'audio':False}
    (out/(tag+'.json')).write_text(json.dumps(record,indent=1,ensure_ascii=False))
