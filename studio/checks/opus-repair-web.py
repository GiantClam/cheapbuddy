"""Offline Chrome renders from a scratch copy. Reuse the original case probe and loopback-only server."""
from pathlib import Path
import runpy
import sys
import threading
import shutil

probe = runpy.run_path(str(Path(__file__).with_name('retest-code-frames.py')))
capture = probe['run_case']
cfg = capture.__globals__
final = cfg['studio']/'reference/opus-repair'
cfg['destination'] = cfg['root']/'.local/opus-repair/staging'
cfg['destination'].mkdir(parents=True,exist_ok=True)
cfg['lib'] = cfg['root']/'.local/opus-repair/library'
cfg['three'] = cfg['lib']/'node_modules/three'
# The full-resolution colored pencil scene exceeds the previous 192 MB JS heap.
# Keep a single tab, full original canvas dimensions and no external resource requests.
ids = sys.argv[1:] or ['T010','T013','T016','T035','T037','T046','T050','T066','T075','T078','T079','T088','T089','T090','T095','T096','T098']

class FullSize:
    def __init__(self,browser):
        self.version=browser.version
        self.browser=browser
    def new_context(self,**opts):
        # Some films use layered canvases. Resizing only the first canvas
        # clips the original overlay, so give all layers their native size.
        opts['viewport']={'width':1920,'height':1080}
        return self.browser.new_context(**opts)

class RepairHandler(probe['Handler']):
    def do_GET(self):
        # Permit only this validated 45.7 MiB USGS binary over the local
        # fixture server. Retain the default 32 MiB limit everywhere else.
        if self.path=='/assets/raw/build/points.bin' and self.server.record['code']=='T088':
            pointcloud=cfg['lib']/'styles/lidar-survey/demo/assets/raw/build/points.bin'
            if (self.client_address[0]!='127.0.0.1' or pointcloud.is_symlink() or
                pointcloud.stat().st_size!=47897974 or
                cfg['digest'](pointcloud)!='8f08f150474c810e4ec8212a4a472ecacfd7fa90a8f53c4fecbff32acd40932d'):
                return self.send_error(403)
            self.server.record['packaged'][self.path]=cfg['digest'](pointcloud)
            self.send_response(200)
            self.send_header('Content-Type','application/octet-stream')
            self.send_header('Content-Length',str(pointcloud.stat().st_size))
            self.end_headers()
            with pointcloud.open('rb') as stream: shutil.copyfileobj(stream,self.wfile)
            return
        return super().do_GET()

with probe['ThreadingHTTPServer'](('127.0.0.1',0),RepairHandler) as server:
    threading.Thread(target=server.serve_forever,daemon=True).start()
    try:
        with probe['sync_playwright']() as pw:
            for code in ids:
                browser=pw.chromium.launch(channel='chrome',headless=True,args=[
                    '--mute-audio','--disable-background-networking','--disable-sync',
                    '--enable-unsafe-swiftshader','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'])
                try:
                    capture(FullSize(browser),server,code)
                    record=server.record
                    if record.get('completed'):
                        record['viewport']=[1920,1080]
                        for frame in record['frames']:
                            shutil.copyfile(cfg['destination']/frame['file'],final/frame['file'])
                        cfg['persist'](final/(code+'.json'),record)
                finally: browser.close()
    finally: server.shutdown()
