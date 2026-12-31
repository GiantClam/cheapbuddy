"""Local refusal checks. No supplied image is used to stand in for original art."""
from pathlib import Path
import tempfile,runpy
from reference_catalog import project,report,save
checks=[]
helpers=runpy.run_path(str(Path(__file__).with_name('art-input-stage.py')))
select=helpers['select']
def denied(name,call,expected):
    try:call()
    except (OSError,ValueError) as error:
        if expected and expected not in str(error):raise
        checks.append(name)
    else: raise AssertionError(name)
with tempfile.TemporaryDirectory(dir=project/'.local/art-inputs') as folder:
    root=Path(folder)
    for code,spec in helpers['specs'].items():
        for group in ['missingOriginals','missingProcessed']:
            denied(code+'-'+group,lambda: select(root,spec[group]),'found 0')
    files=['gen/eye_*.png']
    (root/'gen').mkdir()
    f=root/'gen/eye_1.png'
    f.write_bytes(b'not a PNG')
    denied('not image',lambda:select(root,files),'cannot identify')
    (root/'gen/eye_wrongaspect.png').write_bytes(b'bad ratio')
    denied('wrongaspect excluded',lambda:select(root,files),'cannot identify')
    f2=root/'gen/eye_2.png'
    f2.write_bytes(b'not PNG')
    denied('ambiguous',lambda:select(root,files),'found 2')
    f2.unlink()
    f.unlink()
    f.symlink_to(root/'gen/eye_wrongaspect.png')
    denied('symlink',lambda:select(root,files),'Invalid input path')
print(len(checks),'rejections verified')
save(report/'art-inputs/rejections.json',checks)
