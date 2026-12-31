"""Verify captured times, files, original entry hashes, and every advertised frame.
This is a local image test. It makes no claim about sound or encoded movies.
"""
from pathlib import Path
import runpy
globals().update(runpy.run_path(str(Path(__file__).with_name('archive-repair.py'))))
from PIL import ImageStat,ImageChops
def read(p):return json.loads(p.read_bytes())
def verify(c):
    d=work/c;o=out/c;rec=read(o/'result.json');build=read(o/'build.json')
    assert rec['standardPair'] and not any(rec[k]for k in ('blocked','errors','missing','fontMap'))
    assert rec['sourceCommit']==read(out.parent/'catalog.json')['version']
    assert rec['id']==read(out.parent/'catalog.json')['rows'][c]['id']
    for name,hashes in rec['entry']['files'].items():
        assert hashes==dict(original=digest(demo(c)/name),served=digest(d/name))
    first=[]
    for i,row in enumerate(rec['frames']):
        p=o/row['file'];assert digest(p)==row['sha256']
        with Image.open(p)as im:
            assert im.size==(960,540)
            if i<2:
                assert row['time']==round(rec['duration']*(.2,.65)[i],6)
                first.append(im.convert('RGB'))
    assert round(sum(ImageStat.Stat(ImageChops.difference(*first)).mean)/3,3)==rec['delta']>1
    images=read(o/'assets.json')
    assert len(images)==rec['assetCount'] and all(digest(d/name)==h for name,h in images.items())
    assert all(images['fonts/'+n]==h for n,h in read(o/'fonts.json')['files'].items())
    clips=rec['timeline'];frames=read(o/'timeline-check.json')['frames']
    expected=[i for l,h in clips['intervals']for i in range(round(l*clips['fps']),round(h*clips['fps']))]
    assert len(frames)==clips['frames'] and [r[0]for r in frames]==expected
    assert len(set(r[3]for r in frames))==clips['distinct']>100
    entry=all(v['original']==v['served']for v in rec['entry']['files'].values())
    assert clips['fullTimeline']==(entry and not rec['entry']['notes'])
    if c=='T006':
        for j in ('clips.json','bld.json'):assert read(d/'assets'/j)==read(demo(c)/'assets'/j)
        assert all(f'assets/{k}/{i:03d}.jpg'in images for k,v in read(demo(c)/'assets/clips.json').items()for i in range(v['n']))
        assert build['frames']==1621 and clips['frames']==1440
    if c=='T003':
        assert len(build['segments'])==build['expectedSegments']==9
        for segment in build['segments']:
            assert all(f"frames/{segment['cam']}/{i:04d}.jpg"in images for i in range(segment['first'],segment['first']+segment['count']))
        assert clips['frames']==1785
    if c=='T005':
        source=read(o/'sources/univ.json')
        assert source['videoOnly'] and digest(d/'raw/univ.mpeg')==source['sha256']
        assert build['clips']==dict(app=236,nyc=108,fire=258)
    if c=='T002':
        assert read(o/'voice-timing.json')['allTimesAndTextMatch']
        assert read(d/'out/cues.json')==[{k:v for k,v in row.items()if k!='id'}for row in read(o/'subtitle-times.json')['times']]
        assert len(build['clips'])==15
    if c=='T001':assert read(d/'assets/states.json')==read(demo(c)/'assets/states.json')
    for p in (o/'sources').glob('*.json'):
        source=read(p)
        if 'chunks' in source:
            assert not source['missing'] and source['videoOnly']
            with (d/'boxes'/source['name']/'visual.mp4').open('rb')as f:
                for packet in source['chunks']:
                    f.seek(packet['position'])
                    assert sha(f.read(packet['bytes']))==packet['sha256']
        elif 'sha256'in source and 'file'in source:assert digest(work/source['file'])==source['sha256']
    return dict(code=c,standardPair=rec['standardPair'],times=[x['time'] for x in rec['frames'][:2]],screens=len(rec['frames']),unchangedEntry=entry,assets=len(images),timeline=clips,fullExport=False)
results=[verify(c)for c in (sys.argv[1:] or styles)]
if len(results)==len(styles):write(out/'verification.json',results)
for row in results:print(row)
