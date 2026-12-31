"""Local visual-only recovery for five original Opuscar demos. Sources from the
pinned demos only. No remote generation, downloaded audio, music or production access."""
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
import hashlib, json, sys, subprocess, os, time, shutil, io, urllib.parse, struct, random, re, zipfile, runpy
from PIL import Image
root=Path(__file__).resolve().parents[2]
src=root/'.local/opus-repair/library/styles'
work=root/'.local/archive-repair'
out=root/'test-results/studio/reference/archive-repair'
out.mkdir(parents=True,exist_ok=True)
os.environ['PATH']=str(root/'.local/bin')+':'+os.environ['PATH']
styles={'T001':'caption-news','T002':'newsreel','T003':'countdown','T005':'visual-investigation','T006':'kino-montage'}
def demo(code):return src/styles[code]/'demo'
def sources(code):return {r['name']:r for r in map(json.loads,(demo(code)/'SOURCES.jsonl').read_text().splitlines())}
def raw(code,name):
    f=sources(code)[name]['file']
    if name=='fbi01':f='raw/fbi01.pdf'
    if name=='goodmorning':f='raw/goodmorning/jp2.zip'
    p=work/code/f
    assert (work/code/'raw') in p.resolve().parents
    return p
def write(p,d):p.parent.mkdir(parents=True,exist_ok=True);p.write_text(json.dumps(d,indent=1,ensure_ascii=False)+'\n')
def sha(d):return hashlib.sha256(d).hexdigest()
def digest(p):
    h=hashlib.sha256()
    with p.open('rb') as f:
        while buf:=f.read(1024*1024):h.update(buf)
    return h.hexdigest()
def initialize(code):
    home=work/code
    shutil.copytree(demo(code),home,dirs_exist_ok=True)
    if code=='T006':
        p=raw(code,'brochure_zip')
        initial=root/'.local/opus-scenes/T006/raw/brochure_zip.zip'
        if not p.exists() and initial.exists():p.parent.mkdir(exist_ok=True);os.link(initial,p)
def fetch(url,path,n=80000000,span=None,timeout=100):
    assert urllib.parse.urlsplit(url).hostname in ['upload.wikimedia.org','thumb.wikimedia.org','archive.org','raw.githubusercontent.com','images-assets.nasa.gov','prd-tnm.s3.amazonaws.com','release.nass.usda.gov','esmis.nal.usda.gov']
    path.parent.mkdir(exist_ok=True,parents=True)
    part=path.with_suffix(path.suffix+'.part')
    args=['curl','-q','--proto','=https','--proto-redir','=https','-fgsSL','--connect-timeout','10','--max-time',str(timeout),'--max-filesize',str(n),'-w','%{response_code}']
    if span:args+=['--range',f'{span[0]}-{span[0]+n-1}']
    p=subprocess.run([*args,'-o',part,url],capture_output=True,text=True)
    if p.returncode or p.stdout!=('206' if span else '200') or not part.exists() or (span and part.stat().st_size!=n):
        part.unlink(missing_ok=True)
        raise ValueError(f'HTTP {p.stdout}, curl {p.returncode}, {p.stderr.strip()[:140]}')
    part.replace(path)
def static(arg):
    code,name=arg; s=sources(code)[name]; url=s['url']; p=raw(code,name)
    assert not s.get('audio') and p.suffix.lower() in ['.jpg','.png','.zip','.pdf','.geojson','.webm']
    rec=out/code/'sources'/(name+'.json')
    a=dict(code=code,name=name,url=url,credit=s.get('credit'),license=s.get('license'),file=str(p.relative_to(work)),attempts=[])
    if rec.exists():a['attempts']=json.loads(rec.read_text())['attempts']
    try:
        if not p.exists():
            for u in dict.fromkeys([url,url.partition('?utm')[0]]+(['https://esmis.nal.usda.gov/sites/default/release-files/796006/hcny0726.pdf'] if name=='doc_nass' else [])):
                try:fetch(u,p,250000000 if p.suffix=='.webm' else 80000000)
                except Exception as e:
                    a['attempts'].append([u,str(e)])
                    if 'HTTP 429' in str(e):break
                    continue
                a['attempts'].append([u,'HTTP 200']);break
        if p.suffix in ['.jpg','.png']:
            with Image.open(p) as im:
                assert im.size==(s['w'],s['h']),im.size
                a['size']=im.size;im.verify()
        elif p.suffix=='.zip':
            with zipfile.ZipFile(p) as z:assert not z.testzip()
        elif p.suffix=='.pdf':
            with p.open('rb') as f:assert f.read(5)==b'%PDF-'
        elif p.suffix=='.geojson':assert json.loads(p.read_text())['features']
        elif p.suffix=='.webm':
            info=json.loads(subprocess.check_output(['ffprobe','-v','error','-show_entries','stream=codec_type,width,height','-of','json',p]))
            assert info['streams']==[dict(codec_type='video',width=s['w'],height=s['h'])]
            a.update(info)
        a.update(bytes=p.stat().st_size,sha256=digest(p))
    except Exception as e:a['error']=('缺原始文件' if isinstance(e,FileNotFoundError) else str(e))
    write(rec,a)
    print(code,name,a.get('bytes') or a.get('attempts')[-1:] or a.get('error'),flush=True)
if __name__=='__main__':
    action=sys.argv[1];codes=sys.argv[2:] or list(styles)
    if action=='init':
        for code in codes:initialize(code)
    elif action=='static':
        for c in codes:
            for n,r in sources(c).items():
                if r.get('audio') or n=='goodmorning':continue
                if 'wikimedia.org' in r['url'] and not raw(c,n).exists():time.sleep(5)
                static((c,n))
