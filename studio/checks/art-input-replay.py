"""Audit every original illustration time point. Missing frames never produce images.
Use --prepared <code> <prepared-dir> with the output of art-input-stage.py to
run the unchanged renderer on a complete local input set in a separate folder.
"""
from pathlib import Path
from playwright.sync_api import sync_playwright
import os,subprocess,io,sys,json,mimetypes,hashlib,itertools,concurrent.futures,math
from PIL import Image,ImageStat,ImageChops
from reference_catalog import base,project,report,save,sha,version,load
fixed=base/'opuscar/library'
work=project/'.local/extended-repair'
out=report/'art-inputs'
slugs={'T042':'text-flash-cuts','T056':'comic-history','T057':'manga-panels'}
origin='http://127.0.0.1:47132/'
guard="new Proxy({}, { get:(_,key)=>{throw Error('MissingArt/'+String(key))} })"

def checked(b,msg):
    if not b:raise ValueError(msg)

def pinned_index():
    entries=subprocess.check_output(['git','-C',str(project/'.local/sources/fari'),'ls-files','--stage','services/web/toonflow/deploy/opuscar/library/*'],
        env=dict(os.environ,GIT_INDEX_FILE=str(project/'.local/findex'),GIT_NO_LAZY_FETCH='1'),text=True)
    return {v.split('\t')[1]:v.split()[1] for v in entries.splitlines()}

index=pinned_index()
def source(file):
    data=file.read_bytes()
    blob=hashlib.sha1(b'blob '+str(len(data)).encode()+b'\0'+data).hexdigest()
    checked(index[str(file.relative_to(project/'studio/fari'))]==blob,str(file))
    return data

def adapters(code,src):
    entry={'T042':'main.js','T056':'index.html','T057':'film.js'}[code]
    text=source(src/entry).decode()
    a=text.index({'T042':'  const names = [','T056':'  const names = [];','T057':'  await Promise.all(NAMES.map(load));'}[code])
    b=text.index({'T042':'  window.render(0);','T056':'  await Promise.all([document.fonts.load','T057':'  for (const f of ['}[code],a)
    text=text[:a]+text[b:]
    files={}
    if code=='T042':
        text=text.replace('const IMG = {}','const IMG = '+guard)
        text='window.resetFilm=()=>{g0.reset();go.reset()};\n'+text
    elif code=='T056':
        text=text.replace('idx, img = {}','idx, img = '+guard)
        text=text.replace('  window.READY = true;',"""  window.resetFilm=()=>{ctx=MAIN;MAIN.reset();for(const c of SCN)c.getContext('2d').reset()};
        window.drawPanel=(i,t)=>{TXT=[];ctx=MAIN;const p=PANELS[i-1];p.scene(p.tc(t))};
        window.READY = true;""")
    else:
        files['kit.js']=source(src/'kit.js').decode().replace('export const IMG = {};','export const IMG = '+guard+';').encode()
        text=text[:text.index('  for (const [n, h] of [[')]+text[text.index('  makeGrain();'):]
        text='window.resetFilm=()=>X.reset();\n'+text
    files[entry]=text.encode()
    checked(any(guard.encode() in blob for blob in files.values()),'missing guard')
    return files

def scan(pg,first,last,fps,panel):
    events=[]
    for start in range(first,last,80):
        keys=pg.evaluate("""([start,end,fps,panel])=>{
          let rows=[];
          for(let k=start;k<end;k++){
            window.resetFilm?.();
            try { if(panel)window.drawPanel(panel,k/fps);else window.render(k/fps); rows.push(null); }
            catch(e){ if(!e.message.startsWith('MissingArt/'))throw e; rows.push(e.message.slice(11)); }
          }
          return rows;
        }""",[start,min(start+80,last),fps,panel])
        events.extend(keys)
    segments=[]
    i=first
    for key,group in itertools.groupby(events):
        n=len(list(group))
        segments.append({'start':i,'end':i+n,'missing':key})
        i+=n
    checked(i==last,'scan truncated')
    return dict(start=first,end=last,panel=panel,frames=last-first,available=events.count(None),segments=segments)

def run(code,prepared=None):
    src=fixed/'styles'/slugs[code]/'demo'
    output=out if not prepared else out/'imported'/prepared.name
    output.mkdir(exist_ok=True,parents=True)
    fps=24 if code=='T056' else 30
    overrides={} if prepared else adapters(code,src)
    result=dict(code=code,source=version,sourceEntryUnmodified=prepared is not None,fps=fps,resources={},adapters={k:sha(v) for k,v in overrides.items()},errors=[],series=[],captures=[])
    previous=load(report/'extended-repair'/(code+'.json'))
    fonts=previous['resources']
    prior={}
    if not prepared:
        for frame in previous['frames']:
            k=round(frame['time']*fps)
            group=(4 if k<1000 else 6) if code=='T056' else 0
            prior[group,k]=frame
    def local(route):
        path=route.request.url[len(origin):]
        if not route.request.url.startswith(origin) or '..' in path or path.startswith('/') or route.request.method!='GET':
            result['errors'].append('Blocked nonlocal request')
            return route.abort()
        orig=fixed/path if path=='core/lib.js' else src/path
        if path.startswith('fonts/'):
            raw=(work/code/path).read_bytes()
            checked(sha(raw)==fonts[path],path)
        elif orig.is_file() and orig.suffix in ['.js','.html','.json']:
            raw=source(orig)
        elif prepared and path in manifest and Path(path).suffix in ('.png','.jpg'):
            raw=(prepared/path).read_bytes()
            checked(sha(raw)==manifest[path],path)
        else:
            result['errors'].append('Unavailable '+path)
            return route.abort()
        result['resources'][path]=sha(raw)
        route.fulfill(body=overrides.get(path,raw),content_type=mimetypes.guess_type(path)[0],status=200)
    if prepared:
        metadata=load(prepared/'receipt.json')
        checked(metadata['code']==code and metadata['source']==version,'different demo')
        manifest=metadata['outputs']
        checked(set(manifest)==set(previous['missingProcessed']),'incomplete image inventory')
        result['receipt']=sha((prepared/'receipt.json').read_bytes())
    with sync_playwright() as play:
        b=play.chromium.launch(channel='chrome',headless=True,args=['--mute-audio','--disable-background-networking','--disable-sync','--enable-unsafe-swiftshader','--host-resolver-rules=MAP * ~NOTFOUND'])
        try:
            ctx=b.new_context(viewport={'width':1920,'height':1080},locale='zh-CN',offline=True,service_workers='block')
            ctx.route('**/*',local)
            pg=ctx.new_page()
            pg.on('pageerror',lambda err:result['errors'].append(str(err)[:200]))
            pg.on('console',lambda e:result['errors'].append(e.text[:150]) if e.type in ('warning','error') else None)
            pg.goto(origin+'index.html')
            pg.wait_for_function('window.READY===true',timeout=35000)
            duration=pg.evaluate('window.DUR')
            count=round(duration*fps)
            cases=[(0,count,0)]
            if code=='T056' and not prepared:
                cases.extend([(0,269,1),(264,406,2),(404,646,3),(646,819,4),(802,1201,5),(1128,1224,6)])
            for start,end,panel in cases:
                portion=scan(pg,start,end,fps,panel)
                result['series'].append(portion)
                save(output/(code+'.json'),result)
                print(code,'panel',panel,portion['available'],'/',portion['frames'],flush=True)
            if prepared:checked(result['series'][0]['available']==count,'incomplete')
            pg.reload()
            pg.wait_for_function('window.READY===true')
            for part in result['series']:
                for seg in part['segments']:
                    if seg['missing'] is not None:continue
                    a,z=seg['start'],seg['end']-1
                    group=part['panel']
                    sample=sorted({a,z,round((a+z)/2)}) if not prepared else sorted({round(z*x) for x in (.1,.2,.4,.65,.9)})
                    if not prepared and code=='T056' and group==0:sample=list(range(a,z+1))
                    sample=sorted(set(sample)|{n for g,n in prior if g==group and a<=n<=z})
                    for frame in sample:
                        def shot():
                            pg.evaluate("""async ([n,k,fps])=>{window.resetFilm?.();if(n)window.drawPanel(n,k/fps);else window.render(k/fps);await document.fonts.ready;await new Promise(r=>requestAnimationFrame(r))}""",[group,frame,fps])
                            return pg.screenshot(type='jpeg',quality=94)
                        img=shot()
                        name=f'{code}-{group}-{frame:04d}.jpg'
                        (output/name).write_bytes(img)
                        with Image.open(io.BytesIO(img)) as im:
                            checked(im.size==(1920,1080),name)
                            dev=round(max(ImageStat.Stat(im).stddev),3)
                            again=shot()
                            with Image.open(io.BytesIO(again)) as im2:
                                delta=round(sum(ImageStat.Stat(ImageChops.difference(im,im2)).mean)/3,4)
                                checked(delta<=1.0,(name,delta))
                        result['captures'].append(dict(panel=group,frame=frame,file=name,sha256=sha(img),deviation=dev,repeatSHA256=sha(again),repeatDelta=delta))
                        if (group,frame) in prior:
                            previous_capture=prior.pop((group,frame))
                            path=report/'extended-repair'/previous_capture['file']
                            checked(sha(path.read_bytes())==previous_capture['sha256'],'baseline changed')
                            with Image.open(path) as past,Image.open(io.BytesIO(img)) as current:
                                difference=sum(ImageStat.Stat(ImageChops.difference(past,current)).mean)/3
                            checked(difference<=1.0,('divergence from baseline',name,difference))
                            result['captures'][-1].update(prior=path.name,priorSHA256=previous_capture['sha256'],priorDelta=round(difference,5))
            checked(not prior,'incomplete baseline')
            if prepared:checked(all(result['resources'].get(k)==v for k,v in manifest.items()),'output not actually read')
            checked(not result['errors'],result['errors'])
            result['verified']=True
        finally:
            b.close()
            save(output/(code+'.json'),result)
    print(code,len(result['captures']),'samples',flush=True)

if __name__=='__main__':
    if len(sys.argv)==4 and sys.argv[1]=='--prepared':
        run(sys.argv[2],Path(sys.argv[3]).resolve())
    else:
        with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:list(pool.map(run,sys.argv[1:] or slugs.keys()))
