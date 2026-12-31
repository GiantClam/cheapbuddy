"""Recapture V01 from the two built main sites without changing recorded baseline files."""
from functools import partial
from pathlib import Path
from http.server import ThreadingHTTPServer,SimpleHTTPRequestHandler
import json,subprocess,sys,threading,csv
root=Path(__file__).resolve().parents[2]
out=root/'test-results/context/entry/main'
out.mkdir(parents=True,exist_ok=True)
hosts={}
class Local(SimpleHTTPRequestHandler):
    def log_message(self,*args):pass
    def end_headers(self):
        self.send_header('Cache-Control','no-store')
        super().end_headers()
try:
    for role,path in [('original','.local/entry-original/dist'),('target','dist')]:
        folder=root/path
        assert (folder/'index.html').exists()
        service=ThreadingHTTPServer(('127.0.0.1',0),partial(Local,directory=str(folder)))
        thread=threading.Thread(target=service.serve_forever,daemon=True)
        thread.start()
        hosts[role]=service
    args=[sys.executable,str(root/'chat/verify-entry.py'),'--out',str(out)]
    for role,service in hosts.items():args+=['--'+role,'http://127.0.0.1:'+str(service.server_port)]
    subprocess.run(args,check=True,cwd=root)
finally:
    for service in hosts.values():
        service.shutdown()
        service.server_close()
