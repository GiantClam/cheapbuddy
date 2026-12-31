"""Use the original stills, grading, and layout dependencies in separate local work folders."""
from pathlib import Path
import runpy
globals().update(runpy.run_path(str(Path(__file__).with_name('archive-repair.py'))))
import shlex,site
def run(c,cmd,**kw):
    print(c,*cmd,flush=True)
    subprocess.run(cmd,cwd=work/c,check=True,**kw)
def read(p):return json.loads(p.read_text())
def shell(c,body):
    f=work/c/'tools/visual-only.sh'
    f.write_text(body)
    run(c,['sh',str(f)])
    return digest(f)
def t001():
    c='T001';d=work/c
    (d/'raw/report').mkdir(exist_ok=True)
    sh=(demo(c)/'tools/prep.sh').read_text()
    rows=[r for r in sh.splitlines() if not r.startswith('seg ') or (d/'raw'/r.split()[2]).exists()]
    if not (d/'raw/doc_nass.pdf').exists():rows=[r for r in rows if 'raw/report/' not in r]
    before=read(demo(c)/'assets/states.json')
    h=shell(c,'\n'.join(rows)+'\n')
    assert read(d/'assets/states.json')==before
    write(out/c/'build.json',dict(source=digest(demo(c)/'tools/prep.sh'),adapter=h,segments=[r.split()[1]for r in rows if r.startswith('seg ')],states=len(before['states'])))
def t002():
    c='T002';d=work/c
    p=src/styles[c]/'newsreel.srt';rows=p.read_text().strip().split('\n\n');tl=read(d/'timeline.json')['lines']
    assert len(tl)==len(rows)==10
    def ts(s):
        h,m,ss=s.split(':');return int(h)*3600+int(m)*60+float(ss.replace(',','.'))
    data=[]
    for i,r in enumerate(tl):
        _,span,zh,en=rows[i].strip().splitlines()
        a,b=map(ts,span.split(' --> '))
        assert a==r['t'] and (zh,en)==(r['zh'],r['en'])
        data.append(dict(id=r['id'],t0=a,t1=b,text=zh+'\n'+en))
    write(out/c/'subtitle-times.json',dict(srtSHA256=digest(p),times=data))
    # Replay the documented voice stage locally. The final 1.8 s subtitle has a duration floor,
    # so the SRT alone would not establish the final line's spoken duration.
    engine=work/'core/tts'
    files={'kokoro-v1.0.onnx':325532387,'voices-v1.0.bin':28214398}
    assert all((engine/name).stat().st_size==n for name,n in files.items())
    if not (d/'voice/out/dur.json').exists() or '--voice' in sys.argv:
        py=Path.home()/'.cache/codex-runtimes/codex-primary-runtime/dependencies/python/bin/python'
        run(c,[os.environ.get('VOICE_PY',str(py)),'-B','tools/voice.py','voice/lines.json','voice/out'],env=dict(os.environ,PYTHONPATH=str(work/'python-voice'),LIB=str(work),HOME=str(work)))
    run(c,['python3','-B','tools/cues.py'])
    cues=read(d/'out/cues.json')
    assert cues==[{k:v for k,v in r.items()if k!='id'}for r in data]
    duration=read(d/'voice/out/dur.json')
    assert set(duration)==set(r['id'] for r in data)
    write(out/c/'voice-timing.json',dict(source='https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.0',sha256={n:digest(engine/n) for n in files},scripts={n:digest(d/n)for n in ('tools/voice.py','tools/cues.py','voice/lines.json','timeline.json')},measured=duration,cueCount=len(cues),allTimesAndTextMatch=True,sourceAudioDownloaded=False,originalWaveformVerified=False))
    shutil.copyfile(demo(c)/'index.html',d/'index.html')
    run(c,['python3','-B','tools/prep.py','--only','map'])
    run(c,['python3','-B','tools/prep.py','--only','stills'])
    # Clip preparation remains independent of the original record.
    if '--clips' in sys.argv:run(c,['python3','-B','tools/prep.py','--only','clips'])
    clips=read(d/'timeline.json')['clips']
    write(out/c/'build.json',dict(source=digest(demo(c)/'tools/prep.py'),entry=digest(demo(c)/'index.html'),adapter=digest(d/'index.html'),clips={k:len(list((d/'assets'/k).glob('*.jpg')))for k in clips}))
def t003():
    c='T003';d=work/c
    sh=(demo(c)/'tools/prep.sh').read_text()
    F=d/'frames';F.mkdir(exist_ok=True)
    G=re.search('^G="([^"]+)',sh,re.M)[1]
    X=['ffmpeg','-v','error','-threads','2','-xerror','-y']
    def ff(*args):
        run(c,X+list(args))
    for row in sh.splitlines():
        if row.startswith('ffmpeg $X -i '):ff(*shlex.split(row.replace('ffmpeg $X ','').replace('$G',G).replace('$F','frames')))
    jobs=[shlex.split(r)[1:] for r in sh.splitlines() if r.startswith('cut ')]+[['osb','1.75','32','13','','osb']]
    results=[]
    for cam,ss,t0,dur,vf,name in jobs:
        metadata=out/c/'sources'/(name+'.json')
        if not metadata.exists() or read(metadata)['missing']:continue
        offset=float(re.search(r'\[(\d+)s',sources(c)[name]['input'])[1])
        vf='fps=30,'+vf+','+G if cam!='osb' else 'setpts=(PTS-STARTPTS)/2.5,fps=30,scale=1920:1080:flags=lanczos,'+G
        dest=F/cam;dest.mkdir(exist_ok=True)
        first=round(float(t0)*30)
        # The renderer's inclusive FR endpoints include the next source sample for live, orion.
        n=round(float(dur)*30/(2.5 if cam=='osb'else 1))+(cam in ('live','orion'))
        results.append(dict(name=name,cam=cam,sourceStart=float(ss)+offset,first=first,count=n))
        if all((dest/f'{i:04}.jpg').is_file()for i in range(first,first+n)):continue
        ff('-ss',str(offset+float(ss)),'-t',str(float(dur)+.12),'-i',f'boxes/{name}/visual.mp4','-an','-vf',vf,'-frames:v',str(n),'-q:v','3','-start_number',str(first),f'frames/{cam}/%04d.jpg')
        assert all((dest/f'{i:04}.jpg').is_file()for i in range(first,first+n))
    write(out/c/'build.json',dict(script=digest(demo(c)/'tools/prep.sh'),segments=results,expectedSegments=len(jobs),directSourceTime=True,sameIntermediate=False))
def t005():
    c='T005';d=work/c;sh=(demo(c)/'tools/prep.sh').read_text()
    sh=sh[:sh.index('# Source-audio clips')]+sh[sh.index('# FBI file pages'):]
    sh=sh.replace('PY="$LIB/.venv/bin/python"','PY=python3').replace('"$PY" -I -c','"$PY" -B -c')
    sh=sh.replace('-t 7.7','-t 7.87') # renderer expects APP[235], 236 distinct 30fps files
    if not (d/'raw/nara518856.jpg').exists():sh=sh.replace(",('raw/nara518856.jpg','$A/nara.jpg')","")
    h=shell(c,sh)
    write(out/c/'build.json',dict(source=digest(demo(c)/'tools/prep.sh'),adapter=h,fullAudio=False,clips={k:len(list((d/'assets'/k).glob('*.jpg')))for k in ('app','nyc','fire')}))
def t006():
    c='T006';d=work/c;p=demo(c)/'tools/prep.py';cfg=read(demo(c)/'assets/clips.json')
    # Match the frozen clip lengths including any fractional endpoint at 24 fps. Every additional
    # frame comes from the same original video at the next timestamp. No repeats or interpolation.
    script=p.read_text().replace('"-t", str(dur)', '"-t", str(dur+.09)').replace('"-vf", vf, str(d /','"-vf", vf, "-frames:v", str('+str({k:v['n']for k,v in cfg.items()})+'[k]), str(d /').replace('["ffmpeg", "-v"','["ffmpeg", "-threads", "2", "-xerror", "-v"')
    adapter=d/'tools/visual.py';adapter.write_text(script)
    model=work/'.rembg/models/u2net_human_seg/u2net_human_seg.onnx'
    assert hashlib.md5(model.read_bytes()).hexdigest()=='c09ddc2e0104f800e3e1bb4652583d1f'
    for action in ('docs','photos','cuts','clips','stills'):
        target='tools/visual.py' if action in ('clips','stills') else 'tools/prep.py'
        run(c,['python3','-B',target,action],env=dict(os.environ,HOME=str(work),PYTHONWARNINGS='ignore',PYTHONPATH=str(work/'python')+':'+site.getusersitepackages()))
    assert cfg==read(d/'assets/clips.json')
    assert read(d/'assets/bld.json')==read(demo(c)/'assets/bld.json')
    write(out/c/'build.json',dict(source=digest(p),adapter=digest(adapter),clips=len(cfg),frames=sum(r['n']for r in cfg.values()),matched=['clips.json','bld.json'],model=dict(url='https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2net_human_seg.onnx',md5='c09ddc2e0104f800e3e1bb4652583d1f',sha256=digest(model))))
for code in sys.argv[1:]:
    if code in styles:globals()[code.lower()]()
