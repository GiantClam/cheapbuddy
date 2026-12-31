"""Check report links on disk without opening any third-party URLs."""
from html.parser import HTMLParser
from urllib.parse import urlparse,unquote
from pathlib import Path
from context_audit import root
import json,re
docs=['index.html','screens.html','STATUS.md','context/index.html','context/README.md','context/entry/index.html','context/ops/index.html','context/prior/index.html','studio/models34/browser/index.html','studio/models34/README.md','studio/code-delivery/README.md','studio/code-delivery/retest/index.html','studio/code-delivery/retest/README.md','../studio/README.md','../../openspec/changes/add-fari-text-chat/verification.md']
missing=[]
count=0
def check(path):
    global count
    u=urlparse(path)
    if u.scheme or u.netloc or not u.path:return
    count+=1
    dest=(file.parent/unquote(u.path))
    if not dest.exists():missing.append([name,path])
class Links(HTMLParser):
    def handle_starttag(self,tag,attrs):
        for key,value in attrs:
            if key in ('href','src') and value:check(value)
for name in docs:
    file=root/name
    body=file.read_text()
    if name.endswith('.html'): Links().feed(body)
    else:
        for link in re.findall(r'\]\(([^) ]+)\)',body):check(link)
print('local links',count,'missing',len(missing),missing[:8])
assert not missing
(root/'context/links.json').write_text(json.dumps(dict(files=docs,links=count,missing=missing),ensure_ascii=False,indent=2))
