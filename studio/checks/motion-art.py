"""Use the actual compiled FariStudioMotionArtwork component in offline Chrome.
Resolve only the official pinned assets. Do not create a synthetic animation for a style swatch.
"""
import argparse,base64,hashlib,json,re,subprocess,os,time
from pathlib import Path
from collections import Counter
from PIL import Image,ImageSequence,ImageStat,ImageChops
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[2]
ref='b6094a6c5fb87e6472a0ae2e2e6e549ed54c2692'
results=root/'test-results'
out=results/'studio/reference/artwork'
cache=root/'.local/fari-reference/artwork'
deploy=Path('services/web/toonflow/deploy')
source=root/'studio/fari'/deploy
app=root/'.local/runtime/apps/web'
origin='http://127.0.0.1:4855'
seek=Path(__file__).with_name('motion-art-seek.js').read_text()
sha=lambda data:hashlib.sha256(data).hexdigest()
digest=lambda path:sha(path.read_bytes())
manifest={}
# Digest of the ten path -> SHA256 entries verified directly against the commit.
# This allows a second capture even when local Git packs are evicted by iCloud.
manifest_digest='645eca870b471365e5816d86c8e05194d98b10ef70c86063470111325b1a9b51'
def pinned(name):
    raw=(source/name).read_bytes()
    manifest[name]=sha(raw)
    return raw
def inputs(fetch,verify_git):
    items=json.loads(pinned('motion/templates.json'))
    previews=json.loads(pinned('motion/previews.json'))
    media=json.loads(pinned('modes/ui/studioInspirationMedia.json'))
    for name in ['motion/catalog.mjs','modes/ui/FariStudioMotionArtwork.vue','modes/ui/studioGalleryMedia.ts',
                 'modes/ui/FariStudioTemplatePreview.vue','motion/production.mjs','motion/runtime/openmotion.mjs',
                 'motion/runtime/anidoodle.mjs']:
        pinned(name)
    assert sha(json.dumps(manifest,sort_keys=True).encode())==manifest_digest
    if verify_git:
        for name,digest_git in manifest.items():
            stored=subprocess.check_output(['git','-C',str(root/'.local/sources/fari'),'cat-file','blob',ref+':'+str(deploy/name)],
                env=dict(os.environ,GIT_NO_LAZY_FETCH='1',GIT_ALLOW_PROTOCOL='file',GIT_TERMINAL_PROMPT='0'))
            assert sha(stored)==digest_git,name
    assert media['base']=='https://media.farivideo.com' and media['poster']=='/previews/studio-inspiration/'
    records={}
    sources={}
    for num,item in enumerate(items,100):
        name=item['id']
        info=previews[name]
        if not ('sheet'in info or 'filmstrip'in info or name=='anidoodle-blueprint'):continue
        key='T'+str(num)
        files=media['items']['motion:'+name]
        for role,path in files.items():
            if role not in ('s','d','f','p'):continue
            match=re.fullmatch(r'[a-zA-Z\d-]+-([a-f0-9]{8})\.(?:gif|webp)',path)
            assert match
            url=media['base']+media['poster']+path
            if url in sources:continue
            file=cache/path
            assert cache.resolve()==cache and not file.is_symlink()
            if fetch and not file.exists():
                cache.mkdir(exist_ok=True,parents=True)
                tmp=file.with_suffix('.download')
                try:
                    subprocess.run(['curl','--fail','--silent','--show-error','--retry','1','--max-time','25',
                        '--proto','=https','--output',str(tmp),url],check=True)
                    assert digest(tmp).startswith(match[1])
                    tmp.replace(file)
                finally:
                    if tmp.exists():tmp.unlink()
            assert digest(file).startswith(match[1])
            with Image.open(file) as im:
                im.verify()
            with Image.open(file) as im:
                if role=='d':assert [v.info['duration']for v in ImageSequence.Iterator(im)]==[100]*140
                sources[url]=dict(file=path,sha256=digest(file),dimension=list(im.size),frames=im.n_frames,bytes=file.stat().st_size)
        if name=='anidoodle-blueprint':
            assert key=='T134' and set(files)=={'g','p'}
            continue
        kind='filmstrip' if 'filmstrip'in info else 'drawing' if 'drawing'in info else 'static'
        records[key]=dict(id='motion.'+name,code=key,kind=kind,preview=info,assets=files,
          titleZh=item['names']['zh-CN'],titleEn=item['name'],
          sourceKey='motion:'+name,cell=info.get('cell'),drawingCell=info.get('drawing',{}).get('cell'))
    assert Counter(r['kind']for r in records.values())=={'static':26,'drawing':4,'filmstrip':1}
    assert len({r['cell'] for r in records.values() if r['kind']!='filmstrip'})==30
    assert len(sources)==5
    return records,sources
def bundle():
    # Compile the upstream component and its imports in-memory. No compiled
    # chunk hashes, private minifier symbol names or user sessions are needed.
    src=app/'src/components/fariStudio'
    for name in ['FariStudioMotionArtwork.vue','studioGalleryMedia.ts','studioInspirationMedia.json','studioCatalog.ts']:
        assert digest(src/name)==digest(source/'modes/ui'/name),name
    builder=r"""import {build} from 'vite'
import vue from '@vitejs/plugin-vue'
import path from 'node:path'
const component = process.argv[1]
const main=path.resolve('art-entry.mjs')
const plugin={name:'art-entry',resolveId(id){if(id===main)return '\0'+id},load(id){
 if(id==='\0'+main) return 'export { default as artwork } from '+JSON.stringify(component)+';export {createApp} from "vue"'
}}
const result=await build({logLevel:'error',configFile:false,envFile:false,publicDir:false,plugins:[plugin,vue()],
 define:{'process.env.NODE_ENV':JSON.stringify('production')},
 build:{write:false,lib:{entry:main,formats:['es'],fileName:'motion-art'}}})
let output=result[0]?.output||result.output
const code=output.find(v=>v.type==='chunk').code
const css=output.find(v=>v.fileName.endsWith('.css')).source
process.stdout.write(JSON.stringify({code,css}))"""
    node=os.environ.get('NODE','/opt/homebrew/bin/node' if Path('/opt/homebrew/bin/node').exists() else 'node')
    raw=subprocess.check_output([node,'--input-type=module','-e',builder,src/'FariStudioMotionArtwork.vue'],cwd=app,timeout=65)
    return json.loads(raw)
def run(fetch,verify_git):
    records,sources=inputs(fetch,verify_git)
    out.mkdir(parents=True,exist_ok=True)
    compiled=bundle()
    cfg=dict(component='/art.js',css='/art.css',hashes={k:sha(v.encode())for k,v in compiled.items()})
    html='<!doctype html><meta charset="UTF-8"><link rel=stylesheet href="'+cfg['css']+'"><style>body{margin:0}#display{position:relative}</style><div id=display></div>'
    errors=[]
    used=set()
    def respond(rt):
        url=rt.request.url
        if url==origin+'/':return rt.fulfill(body=html,content_type='text/html')
        if url==origin+cfg['component']:return rt.fulfill(body=compiled['code'],content_type='text/javascript')
        if url==origin+cfg['css']:return rt.fulfill(body=compiled['css'],content_type='text/css')
        if url in sources:
            used.add(url)
            return rt.fulfill(path=cache/sources[url]['file'],headers={'Access-Control-Allow-Origin':origin})
        errors.append(url.split('?')[0][:100])
        rt.abort()
    rows={}
    with sync_playwright() as pw:
        chrome=pw.chromium.launch(channel='chrome',headless=True)
        try:
            ctx=chrome.new_context(viewport=dict(width=800,height=720),device_scale_factor=1,locale='zh-CN',
                reduced_motion='no-preference',service_workers='block')
            ctx.route('**/*',respond)
            p=ctx.new_page()
            p.set_default_timeout(6500)
            p.on('pageerror',lambda error:errors.append(str(error)[:150]))
            p.goto(origin+'/',wait_until='networkidle')
            p.evaluate("""async c=>{
              const {artwork,createApp}=await import(c.component)
              if(artwork?.__name!=='FariStudioMotionArtwork')throw Error('Cannot identify compiled artwork component')
              window.mountArtwork=({id,preview,side})=>{
                window.qa?.unmount()
                const host=document.querySelector('#display')
                host.style.width=side[0]+'px';host.style.height=side[1]+'px'
                window.qa=createApp(artwork,{preview,templateId:id,active:true})
                window.qa.mount(host)
              }
            }""",cfg)
            for code,record in records.items():
                tag=record['kind']
                dims=[640,360] if tag=='filmstrip' else [360,360] if tag=='drawing' else [256,256]
                preview=record['preview']
                p.evaluate('options=>window.mountArtwork(options)',dict(id=record['id'][7:],preview=preview,side=dims))
                gif=base64.b64encode((cache/record['assets']['d']).read_bytes()).decode() if tag=='drawing' else None
                duration={'drawing':14,'filmstrip':4,'static':None}[tag]
                frames=[]
                if tag=='static':
                    p.evaluate(seek,dict(kind=tag,seconds=0,selector='#display .motionArtwork'))
                started=time.monotonic()
                for index,pct in enumerate((.2,.65)):
                    sec=round((duration or 4)*pct,3)
                    if tag=='static':
                        # Static artwork has no timeline. Take genuine repeated
                        # observations at two different wall-clock offsets.
                        p.wait_for_timeout(max(0,1000*(sec-(time.monotonic()-started))))
                    state=p.evaluate(seek,dict(kind=tag,seconds=sec,selector='#display .motionArtwork',gif64=gif))
                    captured=time.monotonic()-started
                    sourceURL=state.pop('source')
                    asset=sources[sourceURL]
                    assert asset['file']==record['assets'][{'static':'s','drawing':'d','filmstrip':'f'}[tag]]
                    assert state['size']==asset['dimension']
                    if tag=='drawing':
                        assert state['index']==[28,91][index] and state['backgroundSize']=='200% 200%'
                        cell=record['drawingCell']
                        assert state['position']==str(cell%2*100)+'% '+str(cell//2*100)+'%'
                    if tag=='static':
                        assert state['index'] is None and state['backgroundSize']=='800% 444%'
                        cell=record['cell']
                        actual=[float(x.strip('%'))for x in state['position'].split()]
                        expected=[(cell%8)*100/7,(cell//8)*44400/1376]
                        assert len(actual)==2 and all(abs(a-b)<0.001 for a,b in zip(actual,expected))
                        assert captured>=sec
                    if tag=='filmstrip':assert state['index']==[1,5][index]
                    file=out/(code+'-'+str(index)+'.png')
                    p.screenshot(clip=dict(x=0,y=0,width=dims[0],height=dims[1]),path=file,animations='allow',caret='hide')
                    with Image.open(file)as im:
                        assert list(im.size)==dims
                        dev=max(ImageStat.Stat(im.convert('RGB')).stddev)
                        assert dev>1,(code,dev)
                    frames.append(dict(file=str(file.relative_to(results)),seconds=sec,sha256=digest(file),
                        observedAfter=round(captured,3) if tag=='static' else None,
                        source=sourceURL,sourceSHA256=asset['sha256'],deviation=round(dev,4),**{k:v for k,v in state.items() if k!='seconds'}))
                with Image.open(results/frames[0]['file']) as a,Image.open(results/frames[1]['file']) as b:
                    diff=ImageChops.difference(a.convert('RGB'),b.convert('RGB'))
                    delta=ImageChops.lighter(ImageChops.lighter(diff.getchannel('R'),diff.getchannel('G')),diff.getchannel('B'))
                    changed=sum(delta.histogram()[1:])
                    over32=sum(delta.histogram()[33:])
                assert (changed>0)==(tag!='static'),(code,changed)
                assert (frames[0]['sha256']==frames[1]['sha256'])==(tag=='static')
                rows[code]={**record,'frames':frames,'duration':duration,'viewport':dims,'changedPixels':changed,'over32':over32,
                    'sourceCommit':ref,'component':'FariStudioMotionArtwork','browser':chrome.version,'animated':tag!='static'}
                print(code,tag,changed,over32,flush=True)
            assert not errors,errors
            assert used=={s for s in sources if 'blueprint' not in s},used
            assert len({v['frames'][0]['sha256']for v in rows.values()})==31
            (out/'sources.json').write_text(json.dumps(dict(revision=ref,manifest=manifest,bundle=cfg,assets=sources,
                 used=sorted(used),browser=chrome.version,errors=errors),ensure_ascii=False,indent=2))
            (out/'index.json').write_text(json.dumps(rows,ensure_ascii=False,indent=2))
        finally:chrome.close()
if __name__=='__main__':
    ap=argparse.ArgumentParser()
    ap.add_argument('--fetch',action='store_true',help='Fill only missing s/d/f/p assets from the pinned Fari manifest.')
    ap.add_argument('--verify-git',action='store_true',help='Additionally recheck all ten pinned files against local Git objects.')
    args=ap.parse_args()
    run(args.fetch,args.verify_git)
