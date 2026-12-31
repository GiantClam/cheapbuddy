"""Use original time ranges whose assets can be proven available, not stand-ins.

Only intercept the one eager asset loader in the isolated test server. A
missing visible print or texture aborts the shot. No modified sources are
served by the app or written to the vendor tree.
"""
import hashlib
import io
import json
from pathlib import Path
import runpy
import sys
import threading
from urllib.parse import urlsplit
from PIL import Image, ImageStat

core=runpy.run_path(str(Path(__file__).with_name('retest-code-frames.py')))
cfg=core['run_case'].__globals__
cfg['lib']=cfg['root']/'.local/opus-repair/library'
result=cfg['studio']/'reference/opus-repair'
code=sys.argv[1]
slug,entry,times={
    'T087':('briefing-board','kit/board.js',(1.75,4.75)),
    'T086':('satellite-briefing','film.js',(1.45,33.5)),
}[code]
folder=cfg['lib']/'styles'/slug/'demo'
original=(folder/entry).read_text()
def replace(source,start,end,body):
    a=source.index(start)
    b=source.index(end,a)
    return source[:a]+body+source[b:]
if code=='T087':
    # The scene file includes the full wall even while the camera only sees
    # the empty river. Keep its original metadata to drive anchors and motion.
    js=replace(original,'  const img = new Image();','export async function loadFonts',"""
  return {id,meta};
}
window.excludedPrints=[];
function offscreen(e,m,c) {
  const {w,h,o}=printRect(e);
  const factor=Math.min(1,1000/Math.max(o.meta.w,o.meta.h));
  // Conservatively bound the original sprite, its 40 px padding, both
  // shadows and filter margin in world pixels. Check both depths.
  const radius=Math.hypot(w*(1+82/(factor*o.meta.w)),h*(1+82/(factor*o.meta.h)))/2+200;
  for(const z of [m.z,0]) {
    const p=toScreen([m.X,m.Y],z,0,c);
    const left=p[0]-radius*c.zoom*Pz(c,z);
    if(!(left>W+180)) throw Error('Missing print may enter camera: '+e.id);
    window.excludedPrints.push({id:e.id,left,depth:z});
  }
}
""")
    js=js.replace('o.img.width / o.img.height','o.meta.w / o.meta.h')
    js=js.replace('drawPrintShadow(L0, e, m, c, k);','offscreen(e,m,c);')
    js=js.replace('drawPrint(L1, e, m, c, k);','offscreen(e,m,c);')
    assert js.count('offscreen(e,m,c);')==2
else:
    # regionState samples 2025 at both ends of the film; all other plates
    # and growth layers have opacity zero in these shots.
    js=replace(original,'  const names = [','  KEYS = camKeys();',"""
  for(const [name,info] of Object.entries(P)) BB[name]=info.plate;
  for(const n of ['world','ca','r2025','r2025_w','mapfield']) {
    const ext=['mapfield','r2025_w'].includes(n)?'png':'jpg';
    gl.upload(n,await load('assets/plates/'+n+'.'+ext));
  }
  window.sampled=[];
  const draw=gl.draw.bind(gl);
  gl.draw=state=>{
    const used=['world','mapfield'];
    for(const layer of Object.values(state.slots)) {
      if(!layer || layer.a===0) continue;
      for(const key of ['tex','mask','grow']){
        if(!layer[key]) continue;
        if(!gl.tex[layer[key]]) throw Error('Missing visible plate: '+layer[key]);
        used.push(layer[key]);
      }
    }
    window.sampled.push({used,detailOpacity:state.slots.detA?.a??0});
    return draw(state);
  };
""")
    assert js[js.index('function render(t)'):]==original[original.index('function render(t)'):]
def sha(body):return hashlib.sha256(body).hexdigest()
record=dict(code=code,id='opuscar.'+slug,category='限定镜头复验',entry=entry,
            originalSHA256=sha(original.encode()),loaderSHA256=sha(js.encode()),
            missing=set(),blocked=set(),errors=[],fontMap={},cssMap={},packaged={},sharedThree={},frames=[])
with cfg['ThreadingHTTPServer'](('127.0.0.1',0),cfg['Handler']) as server:
    server.record=record
    server.folder=folder
    origin='http://127.0.0.1:'+str(server.server_port)
    threading.Thread(target=server.serve_forever,daemon=True).start()
    with core['sync_playwright']() as pw:
        browser=pw.chromium.launch(channel='chrome',headless=True,args=['--disable-background-networking','--disable-sync','--mute-audio','--enable-unsafe-swiftshader','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'])
        context=browser.new_context(viewport={'width':1920,'height':1080},locale='zh-CN',device_scale_factor=1,service_workers='block')
        def intercept(route):
            url=route.request.url
            if url==origin+'/'+entry:
                route.fulfill(body=js,content_type='application/javascript; charset=utf-8')
            elif url.startswith(origin+'/'):
                route.continue_()
            else:
                record['blocked'].add(urlsplit(url).path[:120]);route.abort()
        context.route('**/*',intercept)
        page=context.new_page()
        page.on('pageerror',lambda e:record['errors'].append(str(e).splitlines()[0][:160]))
        try:
            page.goto(origin+'/index.html',wait_until='domcontentloaded',timeout=20000)
            page.wait_for_function('window.READY === true',timeout=18000)
            record['duration']=page.evaluate('window.DUR')
            for i,t in enumerate(times):
                layer=page.evaluate('''async t=>{
                    window.excludedPrints=[];window.sampled=[];
                    await window.render(t);
                    await document.fonts.ready;
                    return {offscreen:window.excludedPrints,sampled:window.sampled}
                }''',t)
                if code=='T087':
                    assert layer['offscreen']
                    state=dict(excluded=sorted(set(o['id'] for o in layer['offscreen'])),leftEdgeMin=min(o['left'] for o in layer['offscreen']),width=1920)
                    assert state['leftEdgeMin']>1920
                else:
                    assert layer['sampled'] and all(s['detailOpacity']==0 for s in layer['sampled'])
                    state=layer['sampled']
                body=page.screenshot(type='jpeg',quality=93)
                with Image.open(io.BytesIO(body)) as image:
                    std=max(ImageStat.Stat(image).stddev)
                assert std>1
                path=result/f'{code}-{i}.jpg'
                path.write_bytes(body)
                record['frames'].append(dict(file=path.name,time=t,deviation=round(std,3),sha256=sha(body),layers=state))
            record['motion']=record['frames'][0]['sha256']!=record['frames'][1]['sha256']
            assert record['motion'] and not (record['errors'] or record['missing'] or record['blocked'])
            record['completed']=True
            record['missing']=sorted(record['missing']);record['blocked']=sorted(record['blocked'])
            core['persist'](result/(code+'.json'),record)
            print(code,record['frames'])
        finally:
            print('errors',record['errors'],record['missing'],record['blocked'],flush=True)
            browser.close()
            server.shutdown()
