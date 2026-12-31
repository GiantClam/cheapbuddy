"""Copy only launch wrappers into a throwaway Studio directory. Use separate loopback listeners."""
import os
import re
import sys
import tempfile
import json
import socket
from pathlib import Path

root=Path.cwd().resolve()
out=root/('test-results/context/draft-host' if '--drafts' in sys.argv else 'test-results/entry/live')
out.mkdir(parents=True,exist_ok=True)
for port in [4870,4871,4872,4873,4874,14888,14889]:
    with socket.socket() as conn:
        if not conn.connect_ex(('127.0.0.1',port)):
            raise SystemExit('Test port occupied: '+str(port))
if '--restart' in sys.argv:
    tmp=Path((out/'current').read_text())
    assert tmp.parent==out and tmp.name.startswith('run-') and tmp.is_dir()
else:
    tmp=Path(tempfile.mkdtemp(prefix='run-',dir=out))
    (out/'current').write_text(str(tmp))
    (tmp/'.local').mkdir()
    (tmp/'studio').mkdir()
    (tmp/'events').touch()
    for name in ['.local/bin','.local/runtime','dist','src','chat','scripts','node_modules','studio/theme.css','studio/fari','studio/market','studio/bridge']:
        (tmp/name).symlink_to(root/name)
for name in ['studio/remix', '.local/remix']:
    if (root/name).is_dir() and not (tmp/name).is_symlink():
        (tmp/name).symlink_to(root/name)
if '--restart' not in sys.argv or '--refresh-server' in sys.argv:
    assert tmp.resolve().parent==out and not (tmp/'studio').is_symlink()
    def replace_ports(code):
        for n in range(5):
            code=code.replace('478'+str(n),'487'+str(n))
        return code.replace('http://127.0.0.1:10888','http://127.0.0.1:14888')
    for name in ['server','local','runtime','runtimeEntry','loopback']:
        code=replace_ports((root/('studio/'+name+'.mjs')).read_text())
        if name=='server' and ('--samples' in sys.argv or '--drafts' in sys.argv):
            code=code.replace('../.local/runtime/build/cheapbuddy/','../.local/runtime/build/cheapbuddy-verified/')
        if name=='server' and '--previous' in sys.argv:
            assert '../.local/runtime/build/cheapbuddy/' in code
            code=code.replace('../.local/runtime/build/cheapbuddy/','../.local/runtime/build/cheapbuddy-pre-recovery/')
        if name=='local':
            # Component host intentionally has no Go market, ops policy or review process.
            if '--drafts' in sys.argv:
                code=code.replace("['studio/compare.py']","['-B','studio/checks/model-drafts.py']" if '--original' not in sys.argv else "['-B','studio/checks/source-remix.py']")
            elif '--samples' in sys.argv:
                code=code.replace("['studio/compare.py']","['-B','studio/checks/verify-samples.py']")
            elif '--review' in sys.argv:
                code=code.replace("['studio/compare.py']","['-B','studio/checks/review.py']")
                if '--director' in sys.argv:
                    code=code.replace('token(43)','token(42)').replace('keyId:43','keyId:42').replace('userId===43','userId===42')
                    code=code.replace("['-B','studio/checks/review.py']","['-B','studio/checks/review.py','--director']")
                else:
                    assert '--context' in sys.argv
                    code=code.replace('setTimeout(r,120)',"setTimeout(r,Math.min(3200,examplesDelay()))")
                    if '--extra' in sys.argv:
                        code=code.replace("['-B','studio/checks/review.py']","['-B','studio/checks/review.py','--extra']")
                        code=code.replace('balance:20,role:',"balance:contextExists('empty-account') ? 0 : 20,role:")
                        code=code.replace("if(proposal(body,res))return","if(contextExists('empty-account')){appendFileSync('events','quota-402\\n');return response(res,{error:{message:'Insufficient balance',code:'insufficient_balance'}},402)}\n    if(proposal(body,res))return")
                        code=code.replace("if(path==='/api/v1/keys')return ok(","if(path==='/api/v1/keys')return ok(contextExists('remove-key')?[]:")
            else:
                code=code.split('let active=false')[0]
            code=code.replace('  studioPolicy,','')
            code=re.sub(r"^child\('bash',.*$", '',code,flags=re.M)
            code=code.replace("console.log('fixture: completion,", "appendFileSync('events','relay\\n');console.log('fixture: completion,")
            code="import {appendFileSync} from 'node:fs'\n"+code
            if '--context' in sys.argv:
                code=code.replace('if(proposal(body,res))return','if(handleContext(body,res))return\n    if(proposal(body,res))return')
                code=code.replace("content:'本地模型回执", "content:examplesReply()??'本地模型回执")
                code=code.replace("message.content.split(' ').map(content=>({content:content+' '}))","(examplesReply()?[{content:message.content}]:message.content.split(' ').map(content=>({content:content+' '})))")
                code+='\n'+(root/'studio/checks/context-relay.mjs').read_text()
        if name=='runtime':
            code=code.replace('...env,HOME:local','...env,TEST_HOME:root,HOME:local')
            code=code.replace('const staged=shared.replace(', "const staged=shared.replaceAll('10889','14889').replace(")
            code=code.replace('const source=original.replace(', "const source=original.replaceAll('10889','14889').replaceAll('10888','14888').replace(")
        if name=='runtimeEntry':
            code=code.replace('return reviewStudioRequest((await identity()).userId,input,init)','return new Response(null,{status:204})')
            code=code.replace("if(fixture){\n  const {startFixtureWorker}", "if(false){\n  const {startFixtureWorker}")
            code=code.replace("async reserve(input) {","async reserve(input) {appendFileSync(join(process.env.TEST_HOME,'events'),'reserve\\n');")
            code="import {appendFileSync} from 'node:fs'\n"+code
            if '--original' in sys.argv and '--drafts' in sys.argv:
                code=code.replace("process.env.TEST_HOME,'events'),'reserve\\n'","process.env.TEST_HOME,'events'),input.route.type==='text'?'text\\n':'production\\n'")
        if name=='loopback':
            code+='\n'+(root/'studio/checks/isolated-preload.mjs').read_text()
            if '--drafts' in sys.argv:
                code=code.replace('/test-results/entry/live/run-','/test-results/context/draft-host/run-')
            if '--context' in sys.argv:
                code+='\n'+(root/'studio/checks/context-preload.mjs').read_text()
        target=tmp/('studio/'+name+'.mjs')
        assert not target.is_symlink()
        target.write_text(code)
if not (tmp/'studio/checks').exists():(tmp/'studio/checks').symlink_to(root/'studio/checks')
if '--worker' in sys.argv:
    for name in ['studio/fixture-worker.mjs','studio/fixtures']:
        if not (tmp/name).exists():(tmp/name).symlink_to(root/name)
    entry=tmp/'studio/runtimeEntry.mjs'
    assert not entry.is_symlink()
    entry.write_text(entry.read_text().replace("if(false){\n  const {startFixtureWorker}", "if(fixture){\n  const {startFixtureWorker}"))
os.chdir(tmp)
(out/'owner.pid').write_text(str(os.getpid()))
os.execvpe('node',['node','studio/local.mjs','--fixtures'],dict(PATH=os.environ['PATH'],TMPDIR=str(tmp),HOME=str(tmp)))
