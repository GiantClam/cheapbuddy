"""Only the OFL families and weights named by the original demo scripts."""
from pathlib import Path
import runpy
globals().update(runpy.run_path(str(Path(__file__).with_name('archive-repair.py'))))
def fonts(c):
    folder=work/c/'fonts';folder.mkdir(exist_ok=True)
    tools=work/c/'tools'
    if c=='T002':
        fetcher=(tools/'fetch_sources.py').read_text()
        exec(fetcher[:fetcher.index('for line in')]+fetcher[fetcher.index('GF = '):],{'__file__':str(tools/'fetch_sources.py')})
    elif c=='T001':subprocess.run(['sh',tools/'fonts.sh'],check=True)
    elif c=='T006':
        for n,s in [('Oswald[wght].ttf','oswald/Oswald%5Bwght%5D.ttf'),('SpaceMono-Bold.ttf','spacemono/SpaceMono-Bold.ttf'),('NotoSansSC[wght].ttf','notosanssc/NotoSansSC%5Bwght%5D.ttf')]:
            if not (folder/n).exists():fetch('https://raw.githubusercontent.com/google/fonts/main/ofl/'+s,folder/n)
        subprocess.run(['python3','-B',tools/'fonts.py'],env=dict(os.environ,PYTHONPATH=str(work/'python')),check=True)
    else:subprocess.run(['python3','-B',tools/('fetch_fonts.py'if c=='T003'else 'fonts.py')],check=True)
    doc=(work/c/'index.html').read_text()
    files=re.findall(r'fonts/([\w\[\]-]+\.(?:woff2|ttf))',doc)
    write(out/c/'fonts.json',dict(files={n:digest(folder/n) for n in files}))
    print(c,'fonts',len(files),flush=True)
failed=[]
for code in sys.argv[1:] or ('T002','T003','T006','T001','T005'):
    try:fonts(code)
    except Exception as e:failed.append(code);print(code,str(e)[:160],flush=True)
if failed:raise SystemExit('Font build failed for '+', '.join(failed))
