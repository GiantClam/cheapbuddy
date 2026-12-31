"""Offline verification of the 39 x 2 x 4 app frames and the 1,300 project frames."""
from pathlib import Path
import io, csv, runpy, json, sys, statistics
from PIL import Image,ImageChops,ImageStat
from concurrent.futures import ThreadPoolExecutor
from reference_catalog import report,project,load,save,sha,cache
if not __debug__:raise RuntimeError('Run without -O')
cfg=runpy.run_path(str(Path(__file__).with_name('originals39-player.py')))
root=cfg['root']
cases=cfg['cases']
layouts=['zh-1366','zh-390','en-1366','en-390']
def mae(a,b):return round(sum(ImageStat.Stat(ImageChops.difference(a,b)).mean)/3,6)
def crop(im,rect):
    x,y,w,h=rect
    cw=min(w,h*16/9)
    ch=cw*9/16
    box=[round(x+w/2-cw*.39),round(y+h/2-ch*.27),round(x+w/2+cw*.39),round(y+h/2+ch*.27)]
    assert 0<=box[0]<box[2]<=im.width and 0<=box[1]<box[3]<=im.height
    return im.crop(box).convert('RGB').resize((144,56))
def table(file,rows):
    with file.open('w',encoding='utf-8-sig',newline='') as f:
        writer=csv.writer(f)
        writer.writerows(rows)
def screens(args):
    code,layout=args
    rootdir=root/'screens'
    tag=f'{code}-{layout}'
    data=load(rootdir/f'{tag}.json')
    meta=load(report/'site-tracks'/f'{code}.json')
    a,b=data['measure']
    assert a['title']==b['title']==data['title'] and a['originalText']==b['originalText']
    assert b['controls'] and b['key']==b['local']==meta['id']
    assert data['layout']==layout and data['code']==code and data['source']==meta['sha256']
    assert ('silent' if layout.startswith('en') else '无声') in b['media'].lower()
    assert all(q['video']==1280 and q['reachable'] and not q['failed'] and not q['broken'] and q['overflow']<=1 for q in [a,b])
    dims=(390,844) if layout.endswith('390') else (1366,900)
    samples=[]
    fps=meta['frames']/meta['duration']
    assert [(x['no'],x['n']) for x in data['samples']]==[(c['no'],n) for c in cases[code] for n in c['frames']]
    for item in data['samples']:
        n=item['n']
        seconds=n/fps
        images=[]
        paths=[]
        digests=[]
        for role,ref in zip(('fari','cheapbuddy','diff'),item['images']):
            f=project/'test-results'/ref
            assert f==rootdir/f'{tag}-{n:04}-{role}.jpg'
            raw=f.read_bytes()
            im=Image.open(io.BytesIO(raw))
            assert im.size==dims and im.format=='JPEG'
            assert max(ImageStat.Stat(im.resize((50,50))).stddev)>2
            images.append(im.convert('RGB'))
            paths.append(str(f.relative_to(root)))
            digests.append(sha(raw))
        r,g,b=ImageChops.difference(*images[:2]).split()
        diff=ImageChops.lighter(r,ImageChops.lighter(g,b))
        buf=io.BytesIO()
        diff.save(buf,format='JPEG',quality=84)
        assert buf.getvalue()==raw and abs(sum(diff.histogram()[33:])/(im.width*im.height)-item['over32'])<1e-12
        ref=root/'frames'/f'{code}-{n:04}.png'
        assert sha(ref.read_bytes())==item['reference']
        with Image.open(ref) as orig:
            assert orig.size==(1280,720)
            part=crop(orig,[0,0,1280,720])
        views=[crop(im,rect) for im,rect in zip(images,item['rects'])]
        errs=[mae(v,part) for v in views]
        gap=mae(*views)
        assert errs==item['sourceMAE'] and gap==item['delta'] and max(gap,*errs)<18,(tag,n,errs,gap)
        stamps=[]
        for i,measured in enumerate(item['measured']):
            url=meta['url'] if i==0 else 'http://127.0.0.1:4782/assets/cb-ref-'+meta['sha256'][:32]+'.mp4'
            assert measured['source']==url and measured['size']==[1280,720]
            assert abs(measured['pts']-seconds)<.00011 and abs(measured['seconds']-(n+.5)/fps)<.001
            stamps.append(measured['pts'])
        assert len(stamps)==2
        samples.append(dict(code=code,no=item['no'],layout=layout,frame=n,seconds=round(seconds,6),
            measured=stamps,errors=errs,gap=gap,files=paths,hashes=digests,title=data['title']))
    return samples
def ledger(row):
    n=row['frame']
    fp=[root/f'ledger/pairs/{n:04}-{role}.jpg' for role in ['site','render','diff']]
    assert row['hashes']==[sha(f.read_bytes()) for f in fp]
    with Image.open(fp[0]) as a,Image.open(fp[1]) as b:
        assert a.size==b.size==(1280,720)
        delta=ImageChops.difference(a,b)
        diff=io.BytesIO()
        delta.save(diff,format='JPEG',quality=87)
        assert diff.getvalue()==fp[2].read_bytes()
        assert round(sum(ImageStat.Stat(delta).mean)/3,5)==row['mae']
    return row['mae']
def main():
    targets=[]
    artwork=list(csv.reader((root/'art/usage.csv').read_text(encoding='utf-8-sig').splitlines()))[1:]
    assert len(artwork)==29
    for code,group in cases.items():
        assert sha((cache/f'full/{code}.mp4').read_bytes())==load(report/f'site-tracks/{code}.json')['sha256']
        targets.extend((code,l) for l in layouts)
        if code in ['T042','T056','T057']:
            for c in group:
                v,=[a for a in artwork if a[:2]==[code,c['name']]]
                assert v[-2:]==['True','True'] and list(map(int,v[-4:-2]))==c['frames']
    with ThreadPoolExecutor(max_workers=4) as pool:
        rows=[r for part in pool.map(screens,targets) for r in part]
        assert len(rows)==312 and len({(r['code'],r['frame'],r['layout']) for r in rows})==312
        assert len({f for r in rows for f in r['files']})==936
        save(root/'screens.json',rows)
        table(root/'screens.csv',[['清单号','工程','语言和宽度','帧号','秒','Fari 播放帧秒','本站播放帧秒','Fari 与源帧','本站与源帧','两侧画面差','Fari','本站','差异图']]+[
            [r['no'],r['code'],r['layout'],r['frame'],r['seconds'],*r['measured'],*r['errors'],r['gap'],*r['files']] for r in rows])
        info=load(root/'ledger/T001.json')
        log=load(root/'ledger/audit.json')
        pairs=load(root/'ledger/paired.json')
        assert [x['frame'] for x in pairs]==[x[0] for x in log if x[1] is None]
        assert len(log)==info['tested']==1785 and len(pairs)==info['passed']==1300
        assert info['new']==175 and info['docFrames']==165 and len(info['rawFrames'])==10
        assert not info['ready'] and info['startup']=='missing assets/fr/h1_001.jpg'
        assert len(info['missingFiles'])==485
        assert sha((project/info['file']).read_bytes())==info['pdfSHA256']
        values=list(pool.map(ledger,pairs))
    result=dict(count=len(rows),imageCount=3*len(rows),inputs=39,maxCross=max(r['gap'] for r in rows),
        maxSource=max(max(r['errors']) for r in rows),maxTimestampError=max(abs(t-r['seconds']) for r in rows for t in r['measured']),
        ledgerPairs=len(values),ledgerMax=max(values),ledgerMean=round(statistics.mean(values),5))
    print(result)
    save(root/'audit.json',result)
if __name__=='__main__':main()
