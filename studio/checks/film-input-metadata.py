"""Check published video-only tracks and official references. No audio or mixed stream download."""
from pathlib import Path
from urllib.parse import unquote, urlsplit
import json, requests,time
root=Path(__file__).resolve().parents[2]
out=root/'test-results/studio/reference/film-inputs'
def manifest(code):
    src=root/'.local'/('extended-repair' if code=='T004' else 'archive-repair')/code/'SOURCES.jsonl'
    return {x['name']:x for x in map(json.loads,src.read_text().splitlines())}
def check():
    s=requests.Session()
    s.headers['User-Agent']='LemoOpuscar/1.0 (https://github.com/lemomo-ai/lemo-opuscar)'
    path=out/'wiki.json'
    result=json.loads(path.read_text()) if path.exists() else {}
    for code,keys in [('T004',['earth','empty','fw16','pcm','nyim','cav','mbn']),('T001',['v_entrance','v_rows','v_apiary'])]:
        rows=manifest(code)
        for name in keys:
            if result.get(name,{}).get('variants'):continue
            row=rows[name]
            url='https://commons.wikimedia.org/w/api.php'
            args={'action':'query','format':'json','prop':'videoinfo','viprop':'derivatives','titles':row['input'].split(':',1)[1]}
            s.cookies.clear()
            r=s.get(url,params=args,timeout=18)
            print(name,r.status_code,flush=True)
            result[name]={'code':code,'source':r.url,'status':r.status_code,'native':[row['w'],row['h']]}
            if r.status_code==429:break
            if r.ok:
                p=next(iter(r.json()['query']['pages'].values()))
                tracks=p['videoinfo'][0]['derivatives']
                result[name]['variants']=[{k:item.get(k) for k in ('transcodekey','type','width','height','src')} for item in tracks]
                print([(i.get('transcodekey'),i.get('type')) for i in tracks if 'opus' not in i.get('type','')],flush=True)
            path.write_text(json.dumps(result,indent=1,ensure_ascii=False)+'\n')
            time.sleep(1.5)
        else:continue
        break
if __name__=='__main__':check()
