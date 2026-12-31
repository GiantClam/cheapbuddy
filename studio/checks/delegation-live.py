"""A real user-granted director run and an in-memory A2A peer. Loopback traffic only."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import json,sqlite3,uuid,sys,re
out=Path('test-results/studio')
root=Path('.local/fixture-data/local-demo')
def totals():
    with sqlite3.connect('file:'+str(root/'cb-task-budget.sqlite')+'?mode=ro',uri=True) as db:
        return db.execute("SELECT count(*), coalesce(sum(held),0) FROM attempts WHERE state='settled'").fetchone()
with sync_playwright() as pw:
    browser=pw.chromium.launch(channel='chrome',headless=True)
    ctx=browser.new_context(viewport={'width':1366,'height':900},locale='zh-CN')
    ctx.route('**/*',lambda r:r.continue_() if r.request.url.startswith('http://127.0.0.1:') else r.abort())
    origin='http://127.0.0.1:4780'
    work='http://127.0.0.1:4782'
    client=ctx.request
    login=client.post(origin+'/api/v1/auth/login',data={'email':'tester42@example.invalid','password':'local-demo'})
    h={'origin':origin,'authorization':'Bearer '+login.json()['data']['access_token']}
    assert client.post(origin+'/chat/api/session',headers=h,data={}).ok
    assert client.post(origin+'/chat/api/group',headers=h,data={'groupId':1,'keyId':42}).ok
    page=ctx.new_page()
    page.set_default_timeout(15000)
    page.goto(work+'/#/home',wait_until='domcontentloaded')
    def picture(name):page.screenshot(path=out/('delegation-'+name+'.png'),animations='disabled')
    def choose(confirm):
        buttons=page.locator('.delegationActions:visible button')
        buttons.nth(1).wait_for()
        page.wait_for_timeout(300)
        picture('approval' if confirm else 'decline')
        buttons.nth(int(confirm)).click()
    def send(text):
        editor=page.locator('.messageInput:visible [contenteditable=true]').first
        editor.fill(text)
        editor.press('Enter')
    def call(method,data):
        req=client.fetch(work+'/api/faristudio/remoteteams',method=method,headers={'origin':work,'x-toonflow-workspace':'1'},data=data)
        assert req.status==200,req.status
        return req.json().get('data')
    try:
        page.locator('.promptCard textarea:visible').first.fill('CB_LOCAL_DIRECTOR_42 给一段双镜头介绍做连续性检查')
        page.locator('.promptCard .sendButton').click()
        before=totals()
        choose(False)
        page.get_by_text('Local Studio',exact=True).last.wait_for()
        assert before==totals()
        print('PASS declined before budget use')
        send('CB_LOCAL_DIRECTOR_42 再做一次双镜头连续性检查')
        choose(True)
        page.locator('.studioDelegation').get_by_text('Two-shot continuity reviewed.',exact=True).first.wait_for()
        page.get_by_text('Local Studio',exact=True).nth(1).wait_for()
        after=totals()
        assert after[0]==before[0]+1 and after[1]>before[1],(before,after)
        picture('completed')
        print('PASS approved director, one settled text execution and a scoped report')
        projectId=page.url.split('#/p/')[1].split('/')[0]
        alias='rev'+uuid.uuid4().hex[:6]
        peer=call('PUT',dict(projectId=projectId,connection=dict(alias=alias,url='https://team.cheapbuddy.test/.well-known/agent-card.json',enabled=True)))
        try:
            page.reload(wait_until='domcontentloaded')
            page.get_by_text('Local Studio',exact=True).nth(1).wait_for()
            send('请让远端团队 '+alias+'：Check two 5s shots.')
            page.locator('.delegationActions:visible button').nth(1).wait_for()
            picture('peer')
            page.locator('.delegationActions:visible button').nth(1).click()
            page.locator('.studioDelegation').get_by_text(re.compile('Local review')).last.wait_for()
            picture('peer-result')
            assert after==totals()
            print('PASS remote peer reported timing, no local second text budget')
        finally:call('DELETE',dict(projectId=projectId,id=peer['id'],revision=peer['revision']))
    except Exception:
        print(page.locator('.studioDelegation').all_inner_texts()[-2:])
        print(page.locator('body').inner_text()[-320:])
        picture('diagnostic')
        raise
    finally:browser.close()
