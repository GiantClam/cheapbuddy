"""Public author-description and declared format metadata, without playback requests."""
import json,hashlib,re,requests
from pathlib import Path
from datetime import datetime,timezone
if not __debug__:raise RuntimeError('Run with assertions enabled')
project=Path(__file__).resolve().parents[2]
report=project/'test-results/studio/reference'
data=json.loads((report/'site-authors/sources.json').read_text())
for name in ['v_rows','v_entrance']:
    target=report/'originals39/bees'/(name+'-author.json')
    if target.exists():continue
    u=data['rows'][name]['author']
    assert u in ['https://www.youtube.com/watch?v=KghtR-ZRrhE','https://www.youtube.com/watch?v=pBP1tNMvnsA']
    with requests.get(u,timeout=15,allow_redirects=False,headers={'User-Agent':'CheapBuddy/1.0 (https://cheapbuddy.com; public metadata only)'},stream=True) as r:
        assert r.status_code==200 and 'text/html' in r.headers.get('Content-Type','')
        s=r.text
    match=re.search(r'ytInitialPlayerResponse\s*=\s*(\{)',s)
    assert match
    obj=json.JSONDecoder().raw_decode(s[match.start(1):])[0]
    details=obj['videoDetails']
    assert obj['playabilityStatus']['status']=='OK' and details['videoId']==u.split('=')[-1]
    desc=details.get('shortDescription','')
    print(name,desc)
    formats=[{**{k:v[k] for k in ['width','height','mimeType','fps']},'directURLPresent':bool(v.get('url'))}
              for v in obj.get('streamingData',{}).get('adaptiveFormats',[]) if v.get('mimeType','').startswith('video/')]
    note=dict(name=name,observedUTC=datetime.now(timezone.utc).isoformat(),url=u,httpStatus=r.status_code,
              title=details['title'],channel=details['author'],descriptionLength=len(desc),descriptionSHA256=hashlib.sha256(desc.encode()).hexdigest(),
              descriptionTerms=sorted(set(re.findall(r'(?i)\b(?:music|muziek|sound|geluid|audio|recording|public domain|CC0|CC-0|soundtrack)\b',desc))),
              declaredVideoTracks=formats,mediaRequests=0)
    print(note)
    with target.open('x') as f:json.dump(note,f,ensure_ascii=False,indent=1)
