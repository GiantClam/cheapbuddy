"""Native browser nodes, local FFmpeg worker and independent probe. Only synthetic assets."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import re,os,json,sys,subprocess
root=Path(__file__).resolve().parents[2]
out=root/'test-results/studio/media.json'
tasks=re.findall(r'^\| M(\d+) \| (\S+) \|',(root.parent/'openspec/changes/add-fari-text-chat/input/tool-register.md').read_text(),re.M)
assert len(tasks)==54
rows=json.loads(out.read_text()) if out.exists() and len(sys.argv)>1 else {}
with subprocess.Popen([str(root/'.local/bin/bun'),'--no-env-file','studio/checks/media-host.mjs'],cwd=root,
        env={**os.environ,'CB_TEST_FIXTURES':'local-only'},stdout=subprocess.PIPE,text=True) as host:
    try:
        first=host.stdout.readline()
        if not first.startswith('READY '):
            print(first,host.stdout.read())
            raise RuntimeError('Media host failed')
        _,port,marker=first.split()
        origin='http://127.0.0.1:'+port
        with sync_playwright() as pw:
            b=pw.chromium.launch(channel='chrome',headless=True)
            p=b.new_page(extra_http_headers={'x-check':marker})
            p.route('**/*',lambda r:r.continue_() if r.request.url.startswith(origin+'/') else r.abort())
            p.on('pageerror',lambda err: print('pageerror',str(err)[:128]))
            p.goto(origin)
            p.wait_for_function('!!window.runNode',timeout=4000)
            for number,method in tasks:
                if len(sys.argv)>1 and number not in sys.argv and not ('redo' in sys.argv and not rows.get(number,{}).get('ok')): continue
                row={'id':method}
                for mode in ['missing','abort','valid']:
                    try:
                        outputs=p.evaluate('async arg=>{if(arg.abort){arg.deadline=1;await new Promise(resolve=>setTimeout(resolve,2))}return window.runNode(arg)}',dict(key=int(number),id=method,bad=mode=='missing',abort=mode=='abort'))
                        if mode=='valid':
                            assert outputs
                            res=p.request.post(origin+'/verify',data=outputs,headers={'x-check':marker})
                            assert res.ok,res.status
                            row['outputs']=res.json()
                        else: row[mode]=False
                    except Exception as e:
                        row[mode]=str(e).splitlines()[0][:130]
                row['ok']=bool(row.get('outputs') and row.get('missing') and row.get('abort'))
                rows[number]=row
                out.write_text(json.dumps(rows,indent=2,ensure_ascii=False))
                print(number,method,row.get('valid','OK'),row.get('abort') if not row['ok'] else '',flush=True)
            b.close()
        print('Passed',sum(r['ok'] for r in rows.values()),'of',len(rows))
    finally:
        host.terminate()
