"""Loopback only. Do not record connector credentials or auth headers."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import json,time,sys,uuid,urllib.parse
origin='http://127.0.0.1:4780'
work='http://127.0.0.1:4782'
out=Path('test-results/studio')
def login(pw,n):
    c=pw.request.new_context()
    login=c.post(origin+'/api/v1/auth/login',data={'email':f'tester{n}@example.invalid','password':'local-demo'})
    h={'origin':origin,'authorization':'Bearer '+login.json()['data']['access_token']}
    assert c.post(origin+'/chat/api/session',headers=h,data={}).ok
    assert c.post(origin+'/chat/api/group',headers=h,data={'groupId':1,'keyId':n}).ok
    return c
with sync_playwright() as pw:
    c=login(pw,1)
    def call(path,method='GET',data=None,status=200,actor=c):
        r=actor.fetch(work+('/api/faristudio/'+path if not path.startswith('/') else path),method=method,
            headers={'origin':work,'x-toonflow-workspace':'1'},data=data)
        if r.status!=status:
            print(path.split('?')[0],r.status,str(r.json().get('message',''))[:120])
            raise AssertionError('Expected '+str(status))
        if status==200:return r.json().get('data')
    projects=call('projects')
    models=call('/api/ai/models')
    if 'check' in sys.argv:
        print(len(projects),str(list(projects[0].keys()) if projects else '')[:200],str(models)[:195])
        sys.exit()
    project=projects[0]
    scope={'projectId':project['id']}
    directory=project['directory']
    query='?'+urllib.parse.urlencode(scope)
    stamp=uuid.uuid4().hex[:7]
    visible=call("chatTools"+query)
    assert visible['projectMcp'] and visible['accountExtensions']
    if 'tools' in sys.argv:
        other=login(pw,2)
        call('chatTools'+query,status=404,actor=other)
        tools=[]
        try:
            for name in ['shotTimer','shotChecklist','frame-counter','shot-check']:
                item=call('extensions','PUT',{'extension':{'id':name,'enabled':True,'version':'1.0.0'}})
                tools.append(dict(id=name,revision=item['revision']))
            assert any(node.get('name')=='shotChecklist' for node in call('canvasNodes'))
            print('PASS account catalog, node and four signed installs')
            command={**scope,'invocation':{**tools[0],'method':'call','input':{'name':'shotFrames','arguments':{'seconds':3,'fps':25}},'files':[]}}
            assert '75 frames' in str(call('extensions/run','POST',command))
            off=call('extensions/state','POST',{**tools[0],'enabled':False})
            tools[0]['revision']=off['revision']
            call('extensions/run','POST',command,status=404)
            print('PASS extension invoked, disabled and stale call rejected')
        finally:
            for tool in tools:call('extensions','DELETE',tool)
        input={'name':'Shot '+stamp,'transport':'http','enabled':True,'url':'https://mcp.cheapbuddy.test/mcp','approvedTools':['shot_frames']}
        call('mcp','PUT',{**scope,'connection':{**input,'url':'https://other.cheapbuddy.test/mcp'}},403)
        item=call('mcp','PUT',{**scope,'connection':input})
        try:
            found=call('mcp/inspect','POST',{**scope,'id':item['id']})
            assert 'shot_frames' in str(found)
            assert item['id'] in str(call('chatTools'+query)['items'])
            item=call('mcp','PUT',{**scope,'connection':{**input,'id':item['id'],'revision':item['revision'],'url':input['url']+'2','approvedTools':[],'enabled':False}})
            assert item['id'] not in str(call('chatTools'+query)['items'])
            print('PASS project MCP discovery, foreign host refusal, endpoint edit and withdrawal')
        finally:call('mcp','DELETE',{**scope,'id':item['id'],'revision':item['revision']})
        item=call('remoteteams','PUT',{**scope,'connection':{'alias':'review'+stamp,'url':'https://team.cheapbuddy.test/.well-known/agent-card.json','enabled':True}})
        call('remoteteams','DELETE',{**scope,'id':item['id'],'revision':item['revision']})
        print('PASS remote team create and revoke')
    budget={'runLimit':1,'totalLimit':2}
    model=models[0]['modelId']
    if 'timer' in sys.argv:
        def command(action,item=None):
            cmd={'action':action}
            if item:cmd.update(id=item['id'],revision=item['revision'])
            else:cmd['task']=dict(name='Run '+stamp,prompt='Make a two shot checklist.',providerId='multiTenant',modelId=model,schedule=dict(kind='interval',everySeconds=600))
            result=call('/api/agent/automations/update','POST',dict(directory=directory,command=cmd,**({} if item else {'budget':budget})))
            return next((r for r in result if r['name']=='Run '+stamp),None)
        saved=command('save')
        try:
            for action in ['pause','resume','run']:saved=command(action,saved)
            for i in range(90):
                time.sleep(.2)
                rows=call('/api/agent/automations/list?'+urllib.parse.urlencode(dict(directory=directory)))
                saved=next(r for r in rows if r['id']==saved['id'])
                if saved['runs'] and saved['runs'][0].get('finishedAt'):break
            run=saved['runs'][0]
            print('timer',run['status'],str(run.get('error',''))[:140])
            assert run['status']=='completed'
            print('PASS automation saved, paused, resumed and completed')
        finally:
            saved=command('cancel',saved)
            command('delete',saved)
    if 'a2a' in sys.argv:
        result=call('a2a','POST',{**scope,'connection':dict(name='A2A '+stamp,modelId=model,budget=budget)})
        try:
            remote=result['url']
            assert remote.startswith('http://127.0.0.1:4781/_fari/a2a/')
            assert c.get(result['cardUrl']).ok
            message={'message':dict(role='ROLE_USER',messageId=str(uuid.uuid4()),parts=[dict(text='Check the scene.',mediaType='text/plain')])}
            def send(token,expected=200):
                r=c.post(remote,data={'jsonrpc':'2.0','id':str(uuid.uuid4()),'method':'SendMessage','params':message},
                  headers={'Authorization':'Bearer '+token,'a2a-version':'1.0'})
                assert r.status==expected,r.status
                if expected!=200:return None
                assert r.ok,r.status
                task=r.json()['result']['task']
                print('A2A',task['status']['state'])
                assert task['status']['state']=='TASK_STATE_COMPLETED'
                return task['id']
            assert send('1'*64,401) is None
            first=send(result['token'])
            assert first and first==send(result['token'])
        finally:call('a2a','DELETE',{**scope,'id':result['id']})
        assert send(result['token'],404) is None
        print('PASS A2A card, invalid credentials, completion, deduplication and revocation')
