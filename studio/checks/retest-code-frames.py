"""Offline, single-tab, read-only Opuscar frame probe. No setup, downloads or export."""
import csv,hashlib,io,json,mimetypes,re,sys,time,threading,shutil
from pathlib import Path
from urllib.parse import unquote,urlsplit
from functools import lru_cache
from collections import Counter
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from playwright.sync_api import sync_playwright
from PIL import Image,ImageStat

root=Path(__file__).resolve().parents[2]
studio=root/'test-results/studio'
destination=studio/'code-delivery/retest'
if '--adapters' in sys.argv:
    destination=destination/'adapters'
destination.mkdir(exist_ok=True)
pack=root/'.local/runtime/apps/server/src/utils/workspace/opuscar'
lib=pack/'library'
faces=pack/'fonts/faces'
three=lib/'node_modules/three'
def read(path):return json.loads(path.read_text())
def persist(path,obj):path.write_text(json.dumps(obj,indent=1,ensure_ascii=False)+'\n')
@lru_cache(maxsize=1000)
def digest(p):return hashlib.sha256(p.read_bytes()).hexdigest()
pinned={r['file']:r['sha256'] for r in read(pack/'fonts/manifest.json')['families']}
original=read(studio/'frames/manifest.json')
cases={key:item for key,item in sorted(original.items()) if 'Timeout' in item.get('error','')}
assert len(cases)==72
def resolve_font(name):
    n=Path(name).name
    if n in pinned:return n
    if re.search('serifsc|song|songti',n,re.I):return 'NotoSerifSC[wght].ttf'
    if re.search('mashanzheng',n,re.I):return 'MaShanZheng-Regular.ttf'
    if re.search('caveat|handwrit',n,re.I):return 'Caveat[wght].ttf'
    if re.search('sc|zh|han|chinese|cjk|hei|hans',n,re.I):return 'NotoSansSC[wght].ttf'
    return 'NotoSans[wdth,wght].ttf'
def attach(file,name,record):
    face=resolve_font(name)
    font=faces/face
    assert digest(font)==pinned[face]
    record['fontMap'][name]=face
    return font
allowed={'.html','.css','.js','.mjs','.json','.woff','.woff2','.ttf','.otf','.svg','.jpg','.jpeg','.png','.webp','.glb','.bin','.hdr','.gltf','.txt','.csv'}
class Handler(BaseHTTPRequestHandler):
    def log_message(self,*a):pass
    def do_GET(self):
        if self.client_address[0]!='127.0.0.1':return self.send_error(403)
        record=self.server.record
        folder=self.server.folder
        key=unquote(urlsplit(self.path).path).lstrip('/')
        if key=='favicon.ico':return self.send_error(404)
        if key.startswith('node_modules/three/'):base=three;path=base/key[19:]
        elif key.startswith('core/'):base=lib/'core';path=base/key[5:]
        elif key.startswith('__face/'):base=faces;path=faces/key[7:]
        else:base=folder;path=folder/key
        path=path.resolve()
        if base.resolve() not in path.parents or path.suffix.lower() not in allowed:
            record['blocked'].add(key[:170]);return self.send_error(403)
        if not path.is_file():
            if path.suffix.lower() in ('.woff','.woff2','.ttf','.otf'):
                path=attach(path,key,record)
            elif '--adapters' in sys.argv and record['code']=='T008' and key in ('assets/plate_datacenter.jpg','assets/plate_wafer.jpg'):
                # Original source plates from demo/assets/plates. The omitted
                # preprocessing step would apply a colour grade before display.
                path=folder/'assets/plates'/path.name
                record.setdefault('ungraded',{})[key]=digest(path)
            elif '--adapters' in sys.argv and record['code']=='T037' and key=='vendor/opentype.min.js':
                # Use the exact local third-party parser and expose its namespace
                # to the unchanged classic-script consumer in this demo.
                path=three/'examples/jsm/libs/opentype.module.js'
                record['opentype']=digest(path)
            else:
                record['missing'].add(key[:170])
                return self.send_error(404)
        if path.stat().st_size>32*1024**2:
            record['blocked'].add(key[:170]);return self.send_error(403)
        if base==three:record['sharedThree'][key]=digest(path)
        mime='application/javascript' if path.suffix.lower() in ('.js','.mjs') else mimetypes.guess_type(path.name)[0] or 'application/octet-stream'
        content=None
        if key=='vendor/opentype.min.js' and 'opentype' in record:
            script,tail=path.read_text().split('export default opentype;')
            assert tail.strip().startswith('export {')
            content=('(()=>{'+script+'\nwindow.opentype=opentype;})();').encode()
        elif path.suffix in ('.html','.css'):
            def font_url(match):
                name=match.group(1)
                if (path.parent/name).is_file():return match[0]
                face=attach(path,name,record)
                return 'url("/__face/'+face.name+'") format("truetype")'
            doc=path.read_text()
            fixed=re.sub(r'''url\(\s*["']?([^\s)"']+\.(?:woff2?|ttf|otf))["']?\s*\)(?:\s*format\([^)]*\))?''',font_url,doc,flags=re.I)
            content=fixed.encode()
            record['cssMap'][key]={'original':digest(path),'served':hashlib.sha256(content).hexdigest()}
            mime+='; charset=utf-8'
        elif base==folder and path.suffix in ('.js','.mjs','.json'):record['packaged'][key]=digest(path)
        try:
            self.send_response(200)
            self.send_header('Content-Type',mime)
            self.send_header('Content-Security-Policy',"default-src 'self' data: blob:; script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:; style-src 'self' 'unsafe-inline'; connect-src 'self' blob: data:; object-src 'none'")
            self.send_header('Content-Length',str(len(content) if content is not None else path.stat().st_size))
            self.end_headers()
            if content is not None:self.wfile.write(content)
            else:
                with path.open('rb') as f:shutil.copyfileobj(f,self.wfile,65536)
        except (BrokenPipeError,ConnectionResetError):pass

def run_case(browser,server,code):
    row=cases[code]
    r=server.record=dict(id=row['id'],code=code,priorError=row['error'],missing=set(),blocked=set(),fontMap={},sharedThree={},cssMap={},packaged={},errors=[],frames=[],browser=browser.version)
    server.folder=lib/'styles'/row['id'].split('.',1)[1]/'demo'
    route='http://127.0.0.1:'+str(server.server_port)
    ctx=browser.new_context(viewport={'width':640,'height':360},locale='zh-CN',service_workers='block',device_scale_factor=1)
    p=ctx.new_page()
    p.set_default_timeout(8500)
    def block_remote(x):
        if x.request.url.startswith(route+'/'):x.continue_()
        else:r['blocked'].add(urlsplit(x.request.url).path[:140]);x.abort()
    ctx.route('**/*',block_remote)
    p.on('pageerror',lambda error:r['errors'].append(str(error).splitlines()[0][:160]))
    started=time.monotonic()
    try:
        p.goto(route+'/index.html',wait_until='domcontentloaded',timeout=11000)
        while True:
            ready=p.evaluate('({error:String(window.RENDER_ERROR||""),ready:window.READY===true,render:typeof window.render==="function",duration:Number(window.DUR)||0})')
            if ready['error']:raise ValueError(ready['error'])
            if ready['ready'] and ready['render']:break
            if r['errors'] and time.monotonic()-started>1.25:raise ValueError(r['errors'][0])
            if time.monotonic()-started>9:raise TimeoutError('未进入原生 READY，未调用 render')
            p.wait_for_timeout(120)
        r['duration']=ready['duration']
        if r['duration']<=0:raise ValueError('原演示未提供片长')
        for n,fraction in enumerate((0.2,0.65)):
            t=r['duration']*fraction
            p.evaluate("""async t=>{
                await Promise.race([window.render(t),new Promise((_,reject)=>setTimeout(()=>reject(Error("render timeout")),10500))]);
                const canvas=document.querySelector('canvas');
                if(canvas){canvas.style.width='100vw';canvas.style.height='100vh';canvas.style.objectFit='contain'}
                await document.fonts.ready
            }""",t)
            path=destination/f'{code}-{n}.jpg'
            raw=p.screenshot(type='jpeg',quality=81,path=path)
            with Image.open(io.BytesIO(raw)) as im:deviation=max(ImageStat.Stat(im).stddev)
            r['frames'].append(dict(file=path.name,time=round(t,4),deviation=round(deviation,3),sha256=hashlib.sha256(raw).hexdigest()))
        a,b=r['frames']
        r['motion']=a['sha256']!=b['sha256'] and min(a['deviation'],b['deviation'])>1
    except Exception as e:r['error']=str(e).splitlines()[0][:170]
    finally:
        ctx.close()
        r['missing']=sorted(r['missing'])
        r['blocked']=sorted(r['blocked'])
    r['completed']=bool(r.get('motion') and not (r['errors'] or r.get('error') or r['missing'] or r['blocked']))
    r['category']=('未调色原素材兼容复验' if r.get('ungraded') else '字形解析兼容复验' if r.get('opentype') else '字体兼容复验' if r['fontMap'] else '原代码与本地依赖') if r['completed'] else '仍有缺口'
    r['seconds']=round(time.monotonic()-started,3)
    persist(destination/(code+'.json'),r)
    print(code,r['category'],len(r['frames']),len(r['missing']),len(r['fontMap']),len(r['sharedThree']),str(r.get('error',''))[:77],flush=True)

def main():
    selected=[c for c in cases if not sys.argv[1:] or c in sys.argv[1:]]
    server=ThreadingHTTPServer(('127.0.0.1',0),Handler)
    threading.Thread(target=server.serve_forever,daemon=True).start()
    try:
        with sync_playwright() as pw:
            for start in range(0,len(selected),6):
                browser=pw.chromium.launch(channel='chrome',headless=True,args=['--mute-audio','--disable-background-networking','--disable-sync','--enable-unsafe-swiftshader','--js-flags=--max-old-space-size=192','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'])
                try:
                    for c in selected[start:start+6]:run_case(browser,server,c)
                finally:browser.close()
    finally:server.shutdown();server.server_close()
if __name__=='__main__':main()
