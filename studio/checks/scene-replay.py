"""Only initialise assets for the specified shots. Never use these partial runs
as proof of a full project build. All render functions stay in the original source."""
from reference_catalog import *
import runpy,threading,sys,shutil,io
from PIL import Image,ImageStat,ImageChops
from playwright.sync_api import sync_playwright
lib=project/'.local/opus-repair/library/styles'
dest=project/'.local/opus-scenes'
out=report/'scenes'
out.mkdir(parents=True,exist_ok=True)
cfg=runpy.run_path(str(Path(__file__).with_name('retest-code-frames.py')))
rows=load(report/'catalog.json')['rows']
shots={
 'T001':([34.4,40.3],'原时间轴的蜂群影响及损失图表，按需加载。未恢复其他镜头的照片与视频'),
 'T002':([1.2,2.85],'原片开场片头，使用原作 nosub 模式。未恢复报纸、地图、档案片和配音时长'),
 'T003':([0.6,2.0],'原片首个单机位，按公开母版时标直接定位，未重做整段中间文件。其他机位、照片和文档未复现'),
 'T005':([7.25,11.6],'原片等候段的电报和风速图，未恢复档案影像、音频波形和调查照片'),
 'T006':([7.2,41.25],'原片中的地图与建筑高度比较，原始手册复原。未恢复其余影片镜头和人物照片')}
def cut(code):
    src=lib/rows[code]['id'].split('.',1)[1]/'demo'
    dst=dest/code
    dst.mkdir(exist_ok=True,parents=True)
    def copy(name):
        (dst/name).parent.mkdir(exist_ok=True,parents=True)
        shutil.copyfile(src/name,dst/name)
    copy('index.html')
    file='main.js' if code=='T001' else 'index.html'
    script=(src/file).read_text()
    def remove(a,b,new=''):
        nonlocal script
        start=script.index(a)
        script=script[:start]+new+script[script.index(b,start+len(a)):]
    if code=='T001':
        copy('timeline.json')
        copy('assets/states.json')
        remove("  await Promise.all(['doc1'",'window.READY = true;')
    if code=='T002':
        copy('timeline.json')
        remove('const VD =','const HIT =')
        remove("await Promise.all(['paper'","for (const f of ['120px")
        remove('const SUBSPAN =','function subBand')
    if code=='T003':
        assert (out/'T003-inputs.json').is_file()
        remove("  PHOTO = await img('frames/photo.jpg')",'  await render(0);')
    if code=='T005':
        copy('film.json')
        remove("  for (const c of ['c1'","  for (const f of ['700 40px SansSC",'  const L = [];\n')
    if code=='T006':
        for path in ('assets/clips.json','audio/lines.json','audio/vo/dur.json'):copy(path)
        assert load(src/'assets/bld.json')==load(dst/'assets/bld.json')
        remove('for (const [k, m] of Object.entries(CLIPS))','for (const k of [1, 2, 3])')
        remove('window.READY = true;\nrender(0);','</script>','window.READY = true;\n')
    (dst/file).write_text(script)
    return dst,dict(file=file,source=sha((src/file).read_bytes()),adapter=sha((dst/file).read_bytes()))
def run(browser,server,code):
    times,note=shots[code]
    server.folder,adapter=cut(code)
    r=server.record=dict(code=code,id=rows[code]['id'],browser=browser.version,sourceCommit=version,scope='shots-only',fullProject=False,
        note=note,adapter=adapter,missing=set(),blocked=set(),errors=[],fontMap={},cssMap={},packaged={},frames=[])
    prefix='http://127.0.0.1:'+str(server.server_port)+'/'
    ctx=browser.new_context(viewport={'width':640,'height':360},locale='zh-CN',service_workers='block')
    p=ctx.new_page()
    def intercept(req):
        if req.request.url.startswith(prefix):return req.continue_()
        r['blocked'].add(req.request.url[:120])
        return req.abort()
    ctx.route('**/*',intercept)
    p.on('pageerror',lambda e:r['errors'].append(str(e)[:180]))
    try:
        p.goto(prefix+'index.html'+('?nosub'if code=='T002' else ''),timeout=12000)
        p.wait_for_function('window.READY===true',timeout=6000)
        imgs=[]
        for j,t in enumerate(times):
            p.evaluate("""async t=>{
              await window.render(t)
              await document.fonts.ready
              let cv=document.querySelector('canvas')
              cv.style.cssText='width:100vw;height:100vh;object-fit:contain;'
              await new Promise(requestAnimationFrame)
            }""",t)
            f=out/f'{code}-{j}.jpg'
            data=p.screenshot(type='jpeg',quality=90,path=f)
            img=Image.open(io.BytesIO(data)).convert('RGB')
            imgs.append(img)
            r['frames'].append(dict(time=t,file=f.name,sha256=sha(data),std=max(ImageStat.Stat(img).stddev)))
        r['delta']=sum(ImageStat.Stat(ImageChops.difference(*imgs)).mean)/3
    except Exception as e:r['errors'].append(str(e)[:150])
    finally:
        ctx.close()
        for k in ('missing','blocked'):r[k]=sorted(r[k])
        r['passed']=r.get('delta',0)>1 and min([a['std'] for a in r['frames']]+[100])>2 and not any(r[k]for k in ('missing','blocked','errors'))
        save(out/(code+'.json'),r)
        print(code,r['passed'],r.get('delta'),r['missing'][:3],r['errors'][:2],flush=True)
    return r['passed']
if __name__=='__main__':
    with cfg['ThreadingHTTPServer'](('127.0.0.1',0),cfg['Handler']) as server,sync_playwright() as pw:
        threading.Thread(target=server.serve_forever,daemon=True).start()
        browser=pw.chromium.launch(channel='chrome',headless=True)
        try:ok=[run(browser,server,code) for code in (sys.argv[1:]or list(shots))]
        finally:browser.close();server.shutdown()
        if not all(ok):raise SystemExit(1)
