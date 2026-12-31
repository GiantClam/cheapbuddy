"""Exercise T042/T056/T057 image-independent visuals and unmodified T086/T087 source projects.
Run python3 -B studio/checks/extended-repair-web.py [--setup] T042 T056 T057 T087 T086
--setup resolves the OFL fonts and T087 source photographs and model using the original public recipes.
This test serves only validated visual files from the working copy, with no external requests.
"""
from pathlib import Path
import io, json, mimetypes, re, shutil, subprocess, sys, os
from PIL import Image, ImageChops, ImageStat
from playwright.sync_api import sync_playwright
from reference_catalog import base, project, report, save, sha, version, load

fixed=base/'opuscar/library'
work=project/'.local/extended-repair'
previous=project/'.local/opus-repair/library/styles'
out=report/'extended-repair'
out.mkdir(exist_ok=True, parents=True)
slugs={'T042':'text-flash-cuts','T056':'comic-history','T057':'manga-panels','T086':'satellite-briefing','T087':'briefing-board'}
origin='http://127.0.0.1:47067/'
guard="new Proxy({}, {get:(_,key)=>{throw Error('missing illustration '+String(key));}})"
def checked(test, reason):
    if not test: raise ValueError(reason)

def digest(path):
    with path.open('rb') as f:
        import hashlib
        h=hashlib.sha256()
        for block in iter(lambda:f.read(1024*1024),b''):h.update(block)
        return h.hexdigest()

def setup(code,src,demo):
    if code=='T086':
        checked(demo.is_dir(),'Run extended-repair-satellite.py first')
        return
    if not demo.exists():shutil.copytree(previous/slugs[code]/'demo',demo)
    if code=='T056':
        for p in (report/'illustrated/fonts').glob('*.ttf'):
            checked(digest(p)==load(report/'illustrated/fonts.json')[p.name]['sha256'],p.name)
            shutil.copyfile(p,demo/'fonts'/p.name)
        return
    script='kit/tools/rebuild_objects.sh' if code=='T087' else 'tools/fonts.sh'
    checked(digest(src/script)==digest(demo/script),script)
    subprocess.run(['sh',script],cwd=demo,check=True,env=dict(os.environ,TMPDIR=str(work),
                   UV_CACHE_DIR=str(work/'cache'),LIB=str(previous.parent),PYTHONDONTWRITEBYTECODE='1'))

def board(r,src,demo):
    rows=[i for i in load(demo/'sources/candidates/candidates.json') if i.get('used')]
    checked(len(rows)==6,'expected six photographs')
    for s in rows:
        p=demo/'sources/candidates'/s['file']
        checked(digest(p)==s['sha256'],s['file'])
    r['photographs']=[{k:s[k] for k in ('file','author','license','commons_url','original_url','sha256')} for s in rows]
    model=demo/'.models/birefnet-general.onnx'
    model_record=load(out/'T087-model.json') if (out/'T087-model.json').is_file() else None
    r['modelSHA256']=digest(model) if model.exists() else model_record['sha256']
    r['weightFilePresentAtReplay']=model.exists()
    r['objects']={}
    for source in sorted((src/'kit/objects').glob('*.json')):
        metadata=demo/'kit/objects'/source.name
        png=metadata.with_suffix('.png')
        obj=load(metadata)
        with Image.open(png) as im:
            checked(im.size==(obj['w'],obj['h']),png.name)
            im.verify()
        r['objects'][source.stem]=dict(metadataMatches=load(source)==obj,size=[obj['w'],obj['h']],
                 sha256=digest(png),metadataSHA256=digest(metadata),pinnedSHA256=digest(source))
    checked(len(r['objects'])==12,'expected 12 objects')
    if model_record:
        checked(r['modelSHA256']==model_record['sha256'],'unexpected model digest')
        checked({k:v['sha256'] for k,v in r['objects'].items()}==model_record['objects'],'unexpected cutouts')
    checked(all(o['metadataMatches'] for o in r['objects'].values()),'mismatched anchors')
    for file in ['sources/candidates/candidates.json','kit/tools/kit_env.sh','kit/tools/rebuild_objects.sh','kit/tools/fetch_sources.py']:
        checked(digest(src/file)==digest(demo/file),file)

def satellite(r,src,demo):
    pinned=load(src/'assets/plates/plates.json')
    checked(load(demo/'assets/plates/plates.json')==pinned,'camera registration has changed')
    counts={}
    for name in load(src/'tools/plates_spec.json'):
        a=pinned[name]
        rec=load(out/f'T086-{name}.json')
        b=rec['rebuilt']
        for file,h in rec['files'].items(): checked(digest(demo/'assets/plates'/file)==h,file)
        checked([a[k] for k in ('plate','W','H','dlon','dlat')]==[b[k] for k in ('plate','W','H','dlon','dlat')],name)
        ids=lambda rec:[s['id'] for s in rec['scenes']]
        counts[name]=dict(scenes=len(ids(b)),sameIDs=ids(a)==ids(b),pinnedOnly=sorted(set(ids(a))-set(ids(b))),
                          rebuiltOnly=sorted(set(ids(b))-set(ids(a))),areaKm2=[a['water_km2'],b['water_km2']],coverage=[a['coverage'],b['coverage']],
                          beforeGapFill=[sum(s['pixels'] for s in v['scenes'])/(v['W']*v['H']) for v in (a,b)])
    r['measurements']=counts
    manifest=demo/'assets/raw/manifest.jsonl'
    source_rows=[json.loads(line) for line in manifest.read_text().splitlines()]
    checked(len(source_rows)==len({row['url'] for row in source_rows}),'duplicate raster requests')
    for name in counts.keys()-{'r2025'}:
        checked({row['item'] for row in source_rows if row['plate']==name}==set(ids(pinned[name])),name)
    r['sourceManifestSHA256']=digest(manifest)
    r['additionalRasterRequests']=len(source_rows)

def prepare(code,src,demo,r):
    overrides={}
    entry={'T042':'main.js','T056':'index.html','T057':'film.js'}.get(code)
    if not entry:
        (board if code=='T087' else satellite)(r,src,demo)
        return overrides
    prior=load(report/'illustrated'/(code+'.json'))['fullProjectInputs']
    r['missingOriginals']=[name for name in prior['missingOriginals'] if not list(demo.glob(name))]
    r['missingProcessed']=[name for name in prior['missingProcessed'] if not (demo/name).is_file()]
    basejs=(src/entry).read_text()
    start=basejs.index({'T042':'  const names = [','T056':'  const names = [];','T057':'  await Promise.all(NAMES.map(load));'}[code])
    end=basejs.index({'T042':'  window.render(0);','T056':'  await Promise.all([document.fonts.load','T057':'  for (const f of ['}[code],start)
    js=basejs[:start]+basejs[end:]
    if code=='T042':
        js=js.replace('const IMG = {}','const IMG = '+guard)
    if code=='T056':
        js=js.replace('idx, img = {}','idx, img = '+guard)
        js=js.replace('window.render = t => renderFilm(t + FROM);',
            """window.render = t => { TXT=[];ctx=MAIN; MAIN.reset();const p=PANELS[t<40?3:5];p.scene(p.tc(t));};""")
    if code=='T057':
        kit=(src/'kit.js').read_text()
        overrides['kit.js']=kit.replace('export const IMG = {};','export const IMG = '+guard+';').encode()
        js=js[:js.index('  for (const [n, h] of [[')]+js[js.index('  makeGrain();'):]
    overrides[entry]=js.encode()
    checked(any(guard.encode() in blob for blob in overrides.values()),'missing image guard absent')
    r['adapters']={k:dict(sourceSHA256=digest(src/k),adapterSHA256=sha(v)) for k,v in overrides.items()}
    return overrides

def evidence(page,r,code,fps,duration):
    if code=='T042':
        table=(fixed/'styles/text-flash-cuts/demo/main.js').read_text()
        shots=re.findall(r'^  \[(\d+), (\d+), (shot\w+), (.*)\],',table,flags=re.M)
        ranges=[]
        for a,b,fn,opt in shots:
            if fn in ('shotCard','shotChapter','shotSlit','shotLockers','shotPhone','shotTunnel') or (fn=='shotRain' and 'her:' not in opt):
                ranges.append([int(a),int(b),fn])
            if fn=='shotSlate':ranges.append([int(a),int(a)+12,fn])
        chosen=[153,192,396,456,587,636,803,828,1049,1246]
        control=225
    elif code=='T056':
        ranges=[[646,819,'scene1940'],[1128,1224,'sceneTitle']]
        chosen=[663,697,754,806,1130,1134,1180]
        control=None
    elif code=='T057':
        ranges=[[675,698,'S_kasha']]
        chosen=[678,684,691,697]
        control=705
    else:
        ranges=[]
        chosen=[duration*.20,duration*.65]+([1.75,7.5,12.5,17.5,22.5,27.5,32.5,37.5,39.9] if code=='T087' else [1.45,5.4,7.0,7.8,9.6,10.8,11.7,12.3,13.61,16.5,19.0,25.9,26.5,28.9,33.5,duration-.20])
        control=None
    if ranges:
        r['sourceFrameRangesEndExclusive']=ranges
        r['renderCalls']=page.evaluate("""async ([ranges,fps])=>{
            let n=0;for(const [a,b] of ranges)for(let i=a;i<b;i++){
                window.render(i/fps); ++n;
                if(n%10===0) await new Promise(requestAnimationFrame);
            }return n;
        }""",[ranges,fps])
        checked(r['renderCalls']==sum(b-a for a,b,_ in ranges),'incomplete render pass')
    else:
        subs=page.evaluate("typeof window.SUBCHECK==='function'?window.SUBCHECK():window.SUBCHECK.cues")
        checked(subs and all(x['ok'] for x in subs),'subtitle fit')
        r['subtitleChecks']=len(subs)
    if code=='T087':
        minimum=page.evaluate("""() => {
            let values={};for(let n=0;n<window.DUR*24;n++)for(let o of window.RESCHECK(n/24)){
                values[o.id]=Math.min(values[o.id]??Infinity,o.ratio);
            }return values;
        }""")
        r['minimumPixelsPerScreenPixel']=minimum
        checked(minimum and min(minimum.values())>=1,'resolution')
    for idx,sample in enumerate(chosen+chosen[:2]):
        if ranges:
            checked(any(a<=sample<b for a,b,_ in ranges),sample)
            t=sample/fps
        else:
            t=sample
        page.evaluate("""async t=>{window.render(t);await document.fonts.ready;
                     await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));}""",t)
        data=page.screenshot(type='jpeg',quality=94)
        with Image.open(io.BytesIO(data)) as im:
            dev=max(ImageStat.Stat(im).stddev)
            checked(im.size==(1920,1080) and dev>1.5,('flat',sample,dev))
        if idx>=len(chosen):
            row=r['frames'][idx-len(chosen)]
            row['repeatSHA256']=sha(data)
            with Image.open(out/row['file']) as first, Image.open(io.BytesIO(data)) as second:
                row['repeatMeanPixelDelta']=sum(ImageStat.Stat(ImageChops.difference(first,second)).mean)/3
                checked(row['repeatMeanPixelDelta']<1,'inconsistent playback')
            continue
        file=out/f'{code}-{idx}.jpg'
        file.write_bytes(data)
        r['frames'].append(dict(file=file.name,time=round(t,6),sha256=sha(data),deviation=round(dev,3)))
    with Image.open(out/r['frames'][0]['file']) as first,Image.open(out/r['frames'][1]['file']) as second:
        r['delta']=sum(ImageStat.Stat(ImageChops.difference(first,second)).mean)/3
        checked(r['delta']>1,'static pair')
    if control is not None:
        r['missingArtControl']=page.evaluate("""t=>{try{window.render(t)}catch(e){return String(e)}return null}""",control/fps)
        checked('missing illustration' in (r['missingArtControl'] or ''),'missing image did not stop playback')
    if code=='T056':
        r['missingArtControl']=page.evaluate("""()=>{try{renderFilm(1)}catch(e){return String(e)}return null}""")
        checked('missing illustration' in (r['missingArtControl'] or ''),'missing puppet did not stop page composite')

def test(browser,code):
    demo=work/code
    src=fixed/'styles'/slugs[code]/'demo'
    if '--setup' in sys.argv:setup(code,src,demo)
    fps=24 if code in ('T056','T086','T087') else 30
    r=dict(code=code,id='opuscar.'+slugs[code],sourceCommit=version,fps=fps,audio=False,fullExport=False,
           scope={'T042':'shots-only','T056':'panels-only','T057':'shots-only'}.get(code,'unmodified-project-samples'),
           attribution='Lemo-Opuscar by Lemomo (LemoLab)',errors=[],blocked=[],resources={},frames=[],passed=False)
    ctx=browser.new_context(viewport={'width':1920,'height':1080},locale='zh-CN',device_scale_factor=1,
                            service_workers='block',offline=True)
    try:
        overrides=prepare(code,src,demo,r)
        def local(route):
            url=route.request.url
            path=url[len(origin):]
            candidate=(fixed if path=='core/lib.js' else demo)/path
            if not (url.startswith(origin) and route.request.method=='GET' and re.fullmatch('[A-Za-z0-9_./-]+',path)
                    and '..' not in path and candidate.is_file() and candidate.suffix in ('.html','.js','.png','.jpg','.json','.ttf','.woff2')
                    and (candidate.resolve().is_relative_to(demo) or path=='core/lib.js')):
                r['blocked'].append(path[:150])
                return route.abort()
            raw=candidate.read_bytes()
            if (src/path).is_file():
                checked(digest(src/path)==sha(raw) or (code=='T087' and path.startswith('kit/objects/')),path)
            r['resources'][path]=sha(raw)
            route.fulfill(body=overrides.get(path,raw),content_type=mimetypes.guess_type(path)[0],status=200)
        ctx.route('**/*',local)
        page=ctx.new_page()
        page.on('pageerror',lambda e:r['errors'].append(str(e)[:200]))
        page.on('console',lambda e:r['errors'].append(e.text[:200]) if e.type=='error' else None)
        page.goto(origin+'index.html',timeout=50000)
        page.wait_for_function('window.READY===true',timeout=45000)
        r['duration']=page.evaluate('window.DUR')
        evidence(page,r,code,fps,r['duration'])
        r['passed']=not r['errors'] and not r['blocked']
    except Exception as e:
        r['errors'].append(str(e)[:460])
    finally:
        ctx.close()
        save(out/(code+'.json'),r)
        print(code,r['passed'],r.get('renderCalls'),r.get('delta'),r['errors'][:2],r['blocked'][:2],flush=True)
    return r['passed']

if __name__=='__main__':
    with sync_playwright() as play:
        browser=play.chromium.launch(channel='chrome',headless=True,args=['--mute-audio','--disable-background-networking',
                                    '--disable-sync','--enable-unsafe-swiftshader','--host-resolver-rules=MAP * ~NOTFOUND'])
        try:
            results=[test(browser,code) for code in (list(filter(lambda x:x!='--setup',sys.argv[1:])) or list(slugs))]
        finally:
            browser.close()
    if not all(results):raise SystemExit(1)
