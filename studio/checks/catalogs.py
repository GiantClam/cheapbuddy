"""Local accounts only. Record counts and registered identifiers, never sessions, prompts or personal skills."""
from pathlib import Path
from collections import Counter
import json
from playwright.sync_api import sync_playwright

origin='http://127.0.0.1:4780'
api=origin+'/chat/api'
workbench='http://127.0.0.1:4782/api/faristudio/'
out=Path(__file__).resolve().parents[2]/'test-results/studio'
results=[]
with sync_playwright() as pw:
    for actor in (1,42,43):
        client=pw.request.new_context()
        login=client.post(origin+'/api/v1/auth/login',data={'email':f'tester{actor}@example.invalid','password':'local-demo'})
        h={'origin':origin,'authorization':'Bearer '+login.json()['data']['access_token']}
        assert client.post(api+'/session',headers=h,data={}).ok
        market=client.get(api+'/market/api/v1/session').json()
        assert client.get(workbench+'chatTools').status==401
        assert client.post(api+'/group',headers=h,data={'groupId':1,'keyId':actor}).ok
        models=client.get(api+'/bridge/models?groupId=1&keyId='+str(actor)).json()
        def load(path):
            r=client.get(workbench+path,headers={'x-toonflow-workspace':'1'})
            assert r.ok,(path,r.status)
            return r.json()['data']
        personal,skills,extensions,tools=[load(path) for path in ['personalSkills','marketSkills','extensions','chatTools']]
        categories=Counter(row['kind'] for row in tools['items'])
        assert categories['template']==578
        info={'account':actor,'marketRole':market['user']['role'],'operator':market['operator'],
              'textModels':[row['id'] for row in models['models']],'productionModels':models['mediaModels'],
              'toolSelector':dict(categories),'projectMcpWithoutProject':tools['projectMcp'],
              'personal':len(personal),'marketCatalog':len(skills['market']),'creatorListings':len(skills['creator_listings']),
              'purchased':len(skills['purchased']),'extensionCatalog':[row['id'] for row in extensions['catalog']],
              'installed':len(extensions['installed']),'skillRuntimes':len(extensions['skillRuntimes']),
              'browserExtensions':len(load('browserExtensions')),'canvasNodes':len(load('canvasNodes'))}
        assert set(info['textModels'])=={'demo','demo2'}
        assert info['operator']==(actor==42)
        results.append(info)
        assert client.delete(api+'/session',headers=h).ok
        assert client.get(workbench+'chatTools').status==401
        client.dispose()
(out/'catalogs.json').write_text(json.dumps(results,indent=2))
print('Verified',len(results),'role catalogs')
