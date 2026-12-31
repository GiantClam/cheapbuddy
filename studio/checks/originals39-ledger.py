"""Run the unchanged caption-news script after restoring USDA's publication.
An error on the first shot stays a failure even when later shots render.
"""
import io, runpy, shutil, threading, re, subprocess, json, base64, gzip, hashlib
from pathlib import Path
from PIL import Image, ImageChops, ImageStat
from playwright.sync_api import sync_playwright
from reference_catalog import project,report,base,version,load,save,sha,cache
if not __debug__:raise RuntimeError('Run without -O')
root=report/'originals39'
out=root/'ledger'
out.mkdir(parents=True,exist_ok=True)
work=project/'.local/originals39'
stage=work/'T001'
prior=project/'.local/site-authors/T001'
src=base/'opuscar/library/styles/caption-news/demo'
ff=project/'.local/bin/ffmpeg'
def digest(f):return sha(f.read_bytes())
def prepare():
    raw=(work/'nass/hcny0726.pdf').read_bytes()
    assert sha(raw)=='e0f3e6a0fa3c72bd5342a10f539f5a970e486fe0e9557806402560067959509b'
    manifest=next(json.loads(x) for x in (src/'SOURCES.jsonl').read_text().splitlines() if json.loads(x)['name']=='doc_nass')
    urls=[]
    for k in (43,34):
        archive=load(root/f'nass/cc-{k}.json')
        rec=archive['hits'][0][2]
        url='https://data.commoncrawl.org/'+rec['filename']
        f=work/'nass'/f"{sha(url.encode())[:20]}-{rec['offset']}-{rec['length']}.part"
        header,http,body=gzip.decompress(f.read_bytes()).split(b'\r\n\r\n',2)
        assert b'WARC-Target-URI: '+rec['url'].encode()+b'\r\n' in header
        assert body==raw+b'\r\n\r\n' and archive['pdf']['sha256']==sha(raw)
        assert base64.b32encode(hashlib.sha1(raw).digest()).decode()==rec['digest']
        urls.append(rec['url'])
    assert manifest['url']==urls[0] and len(set(urls))==2
    pinned=load(report/'archive-repair/T001/result.json')
    assert pinned['sourceCommit']==version
    for name in ['fonts','assets']:
        if not (stage/name).exists():shutil.copytree(prior/name,stage/name)
    for name in ['main.js','index.html']:
        assert digest(src/name)==pinned['entry']['files'][name]['original']
        shutil.copyfile(src/name,stage/name)
    assert digest(prior/'timeline.json')==pinned['packaged']['timeline.json']
    shutil.copyfile(prior/'timeline.json',stage/'timeline.json')
    (stage/'raw/report').mkdir(parents=True,exist_ok=True)
    pdf=stage/manifest['file']
    pdf.write_bytes(raw)
    info=subprocess.check_output(['pdfinfo',pdf],text=True)
    for marker in ['Honey Bee Colonies 08/03/2026','USDA, National Agricultural Statistics Service','612 x 792 pts']:
        assert marker in info
    assert re.search(r'Pages:\s+18\b',info)
    source=(src/'tools/prep.sh').read_text()
    assert 'pdftoppm -r 220 -f 1 -l 1 -png raw/doc_nass.pdf raw/report/page' in source
    assert 'ffmpeg -v error -y -i raw/report/page-01.png -q:v 2 assets/img/doc1.jpg' in source
    subprocess.run(['pdftoppm','-r','220','-f','1','-l','1','-png',pdf,stage/'raw/report/page'],check=True)
    png=stage/'raw/report/page-01.png'
    doc=stage/'assets/img/doc1.jpg'
    subprocess.run([ff,'-nostdin','-v','error','-y','-i',png,'-q:v','2',doc],check=True)
    for file in [png,doc]:
        with Image.open(file) as im:
            assert im.size==(1870,2420)
            im.verify()
    returned={}
    receipts=[load(p) for p in sorted((root/'bees').glob('v_*-samples.json'))]
    receipts.append([dict(label='sl',**r) for r in load(root/'bees/v_rows-split.json')['shots']])
    for batch in receipts:
        for row in batch:
            n=row['filmFrame']
            label=row['label']
            assert label in ('sl','ed','h1','hf','st')
            file=project/row['file']
            assert file.parent==work/'bees/samples/assets/fr'
            assert file.name==f"{label}_{row['sequenceNumber']:03}.jpg"
            assert digest(file)==row['sha256']
            shutil.copyfile(file,stage/'assets/fr'/file.name)
            assert n not in returned or returned[n]['sha256']==row['sha256']
            returned.setdefault(n,row)
    return dict(code='T001',source=version,pdfSHA256=sha(raw),pdfBytes=len(raw),urls=urls,doc=digest(doc),png=digest(png),
        pageSize=[1870,2420],file=str(pdf.relative_to(project)),entry={p:digest(stage/p) for p in ['main.js','index.html']},
        screenshots=[],rawFrames=list(returned.values())),set(returned)
def intervals(s):
    runs=[]
    for i in sorted(s):
        if runs and runs[-1][1]==i:runs[-1][1]+=1
        else:runs.append([i,i+1])
    return runs
def every_image(page,original,passed,old,doc):
    pairs=out/'pairs'
    pairs.mkdir(exist_ok=True)
    result=[]
    proc=subprocess.Popen([ff,'-nostdin','-v','error','-xerror','-i',original,'-an','-pix_fmt','rgb24','-f','rawvideo','-'],stdout=subprocess.PIPE)
    try:
        for i in range(1785):
            raw=proc.stdout.read(1280*720*3)
            assert len(raw)==1280*720*3
            if i not in passed:continue
            data=page.evaluate("""async n=>{
              await window.render(n/30)
              const src=document.querySelector('canvas')
              const c=window.__auditCanvas||(window.__auditCanvas=document.createElement('canvas'))
              c.width=1280;c.height=720
              const ctx=c.getContext('2d')
              ctx.imageSmoothingQuality='high'
              ctx.drawImage(src,0,0,1280,720)
              return c.toDataURL('image/jpeg',.95).split(',')[1]
            }""",i)
            one=pairs/f'{i:04}-site.jpg'
            two=pairs/f'{i:04}-render.jpg'
            diff=pairs/f'{i:04}-diff.jpg'
            Image.frombytes('RGB',(1280,720),raw).save(one,quality=95,subsampling=0)
            two.write_bytes(base64.b64decode(data,validate=True))
            with Image.open(one) as a,Image.open(two) as b:
                assert a.size==b.size==(1280,720)
                d=ImageChops.difference(a,b)
                mae=round(sum(ImageStat.Stat(d).mean)/3,5)
                d.save(diff,quality=87)
            result.append(dict(frame=i,mae=mae,kind='existing' if i in old else 'doc' if i in doc else 'video',
                hashes=[digest(f) for f in [one,two,diff]]))
            if len(result)%200==0:print(len(result),'paired',flush=True)
        assert not proc.stdout.read(1) and proc.wait()==0
    finally:
        if proc.poll() is None:proc.kill();proc.wait()
    assert {r['frame'] for r in result}==passed
    save(out/'paired.json',result)
    print('MAE max',max(r['mae'] for r in result),flush=True)
def main():
    info,extra=prepare()
    prev=load(report/'site-authors/T001-audit.json')
    old={i[0] for i in prev if i[1] is None}
    doc={i[0] for i in prev if i[1]=='assets/img/doc1.jpg'}
    assert len(old)==1125 and intervals(doc)==[[390,480],[825,900]]
    original=cache/'full/T001.mp4'
    assert digest(original)==load(report/'site-tracks/T001.json')['sha256']
    cfg=runpy.run_path(str(project/'studio/checks/retest-code-frames.py'))
    record=dict(code='T001',missing=set(),blocked=set(),errors=[],cssMap={},fontMap={},packaged={})
    with cfg['ThreadingHTTPServer'](('127.0.0.1',0),cfg['Handler']) as server,sync_playwright() as pw:
        server.record=record
        server.folder=stage
        threading.Thread(target=server.serve_forever,daemon=True).start()
        browser=pw.chromium.launch(channel='chrome',headless=True,args=['--disable-background-networking','--disable-sync','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'])
        info['browser']=browser.version
        prefix='http://127.0.0.1:'+str(server.server_port)+'/'
        page=browser.new_page(viewport={'width':1280,'height':720},service_workers='block',locale='zh-CN')
        page.route('**/*',lambda r:r.continue_() if r.request.url.startswith(prefix) else r.abort())
        page.on('pageerror',lambda e:record['errors'].append(str(e)[:150]))
        page.goto(prefix+'index.html')
        page.wait_for_function("typeof window.render==='function' && performance.getEntriesByType('resource').some(x=>x.name.endsWith('h1_001.jpg'))")
        page.wait_for_timeout(200)
        info['ready']=page.evaluate("window.READY===true")
        assert not info['ready'] and record['errors']==['missing assets/fr/h1_001.jpg'],record['errors']
        info['startup']=record['errors'][0]
        page.evaluate("document.querySelector('canvas').style.cssText='width:100vw;height:100vh;object-fit:contain'")
        allframes=[]
        for a in range(0,1785,45):
            allframes.extend(page.evaluate("""async ([a,b])=>{
              let rows=[];const cv=document.querySelector('canvas'),s=document.createElement('canvas')
              s.width=64;s.height=36;const ctx=s.getContext('2d',{willReadFrequently:true})
              for(let i=a;i<b;i++){
                try{await window.render(i/30)}catch(e){
                  if(!e.message.startsWith('missing assets/'))throw e
                  rows.push([i,e.message.slice(8)]);continue
                }
                ctx.drawImage(cv,0,0,64,36)
                const pix=ctx.getImageData(0,0,64,36).data
                let lo=255,hi=0,h=2166136261
                for(let j=0;j<pix.length;j+=4){
                  const y=(pix[j]+2*pix[j+1]+pix[j+2])>>2
                  lo=Math.min(lo,y);hi=Math.max(hi,y);h=Math.imul(h^y,16777619)>>>0
                }
                rows.push([i,null,lo,hi,h])
              }
              return rows
            }""",[a,min(1785,a+45)]))
            if a%225==0:print('scanned',len(allframes),flush=True)
        passed={i[0] for i in allframes if not i[1]}
        assert len(allframes)==1785 and old|doc|extra==passed,sorted((old|doc|extra)^passed)[:15]
        assert all(len(r)==5 and r[2]<r[3] for r in allframes if not r[1])
        save(out/'audit.json',allframes)
        info.update(passed=len(passed),prior=len(old),new=len(passed-old),docFrames=len(doc),tested=len(allframes),
                    remaining=len(allframes)-len(passed),intervals=intervals(passed),added=intervals(passed-old))
        for i in sorted(set([390,405,432,455,479,825,841,855,874,899])|extra):
            assert i in passed
            page.evaluate('async n=>{await window.render(n/30);await document.fonts.ready;await new Promise(requestAnimationFrame)}',i)
            local=out/f'render-{i:04}.png'
            originalFile=out/f'site-{i:04}.png'
            page.screenshot(path=local)
            subprocess.run([ff,'-nostdin','-v','error','-xerror','-y','-ss',str(i/30),'-i',original,'-an','-frames:v','1',originalFile],check=True)
            with Image.open(local) as a,Image.open(originalFile) as b:
                assert a.size==b.size==(1280,720)
                diff=ImageChops.difference(a.convert('RGB'),b.convert('RGB'))
                mae=round(sum(ImageStat.Stat(diff).mean)/3,5)
                diff.save(out/f'diff-{i:04}.png')
            info['screenshots'].append(dict(frame=i,source=digest(originalFile),render=digest(local),mae=mae))
        every_image(page,original,passed,old,doc)
        page.context.close()
        server.shutdown()
        print('closed context and HTTP server',flush=True)
        browser.close()
    assert not record['blocked'] and record['errors']==[info['startup']]
    assert all(re.fullmatch(r'assets/fr/(h1|st|sl|hf|ed)_\d{3}.jpg',m) for m in record['missing'])
    info['missingFiles']=sorted(record['missing'])
    save(out/'T001.json',info)
    print('Restored',info['new'],'total',info['passed'],'MAE',[s['mae'] for s in info['screenshots']])
if __name__=='__main__':main()
