"""Read original and migrated UI against one isolated test operator's session."""
from urllib.parse import urlsplit
import sqlite3,uuid,re

def exercise_delegate(pages,origins,capture,case,rows,blocked,out,tmp,publish):
    original,page=pages
    page.set_default_timeout(15500)
    original.set_default_timeout(9500)
    for p,addr in zip(pages,origins):p.goto(addr+'#/home',wait_until='domcontentloaded')
    def total():
        path=tmp/'.local/fixture-data/local-demo/cb-task-budget.sqlite'
        with sqlite3.connect('file:'+str(path)+'?mode=ro',uri=True) as db:
            return db.execute("SELECT count(*),coalesce(sum(held),0) FROM attempts WHERE state='settled'").fetchone()
    def peer(method,body):
        result=page.context.request.fetch(origins[1]+'api/faristudio/remoteteams',method=method,
             headers={'origin':origins[1].rstrip('/'),'x-toonflow-workspace':'1'},data=body)
        assert result.status==200,result.status
        return result.json()['data']
    def send(text):
        el=page.locator('.messageInput:visible [contenteditable=true]').first
        el.fill(text)
        el.press('Enter')
    def source():
        fragment=urlsplit(page.url).fragment
        assert fragment.startswith('/p/') and '/chat' in fragment
        origin=origins[0]+'#'+fragment
        if original.url==origin:original.reload(wait_until='domcontentloaded')
        else:original.goto(origin,wait_until='domcontentloaded')
        original.locator('.messageList:visible').first.wait_for()
        original.wait_for_timeout(550)
        return original.locator('.delegationActions:visible button').count()
    def pair(key,title,detail,approval):
        buttons=source()
        stage='pending' if approval else 'result'
        unavailable=approval and buttons<2
        note='原版折叠委派操作，无法直接批准。' if unavailable else (
            '原版显示确认操作。' if approval else '原版显示同一会话的上下文，动作在迁移版执行。')
        capture(key,title,'.messageList:visible',note+detail,'#/p/:project/chat')
        rows[-1].update(sourceActions=buttons,sourceContextOnly=unavailable or not approval,stage=stage)
        if unavailable:
            blocked.append(dict(id=key+'-'+case+'-fari',role='user',path='#/p/:project/chat',
                                proof=note,reason='delegateStudioWork 在原界面未显示批准和取消按钮'))
        publish()
    def act(confirm):
        buttons=page.locator('.delegationActions:visible button')
        buttons.nth(1).wait_for()
        buttons.nth(int(confirm)).click()
    key='V08-15'
    try:
        page.locator('.promptCard textarea:visible').first.fill('CB_LOCAL_DIRECTOR_42 给一段双镜头介绍做连续性检查')
        page.locator('.promptCard .sendButton').click()
        page.locator('.delegationActions:visible button').nth(1).wait_for()
        before=total()
        pair(key,'导演委派 · 取消前的选择','迁移版取消本次委派，执行账簿未新增。',True)
        act(False)
        page.get_by_text('Local Studio',exact=True).last.wait_for()
        assert total()==before
        page.screenshot(path=out/('cancelled-'+case+'.png'),animations='disabled')
        print(case,'cancellation without added budget',flush=True)
        key='V08-16'
        send('CB_LOCAL_DIRECTOR_42 再做一次双镜头连续性检查')
        page.locator('.delegationActions:visible button').nth(1).wait_for()
        pair(key,'导演委派 · 批准前核对','批准前展示任务范围及预计费用。',True)
        act(True)
        key='V08-17'
        page.locator('.studioDelegation').get_by_text('Two-shot continuity reviewed.',exact=True).first.wait_for()
        page.get_by_text('Local Studio',exact=True).nth(1).wait_for()
        after=total()
        assert after[0]==before[0]+1 and after[1]>before[1]
        pair(key,'导演委派 · 连续性报告','批准后新增一次已结算的模拟执行。',False)
        print(case,'one settled local execution',flush=True)
        key='V08-18'
        project=page.url.split('#/p/')[1].split('/')[0]
        alias='rev'+uuid.uuid4().hex[:6]
        details=peer('PUT',dict(projectId=project,connection=dict(alias=alias,url='https://team.cheapbuddy.test/.well-known/agent-card.json',enabled=True)))
        try:
            page.reload(wait_until='domcontentloaded')
            page.get_by_text('Local Studio',exact=True).nth(1).wait_for()
            send('请让远端团队 '+alias+'：Check two 5s shots.')
            page.locator('.delegationActions:visible button').nth(1).wait_for()
            pair(key,'远端团队 · 用途与批准','内存 A2A 对端，授权后接收时间检查结果，没有再扣本机执行预算。',True)
            act(True)
            page.locator('.studioDelegation').get_by_text(re.compile('Local review')).last.wait_for()
            page.screenshot(path=out/('peer-result-'+case+'.png'),animations='disabled')
            assert after==total()
            print(case,'peer response without additional budget',flush=True)
        finally:peer('DELETE',dict(projectId=project,id=details['id'],revision=details['revision']))
    except Exception as error:
        msg=(str(error) or type(error).__name__).splitlines()[0][:115]
        print(case,key,msg,flush=True)
        blocked.append(dict(id=key+'-'+case+'-cheapbuddy',role='user',path='#/p/:project/chat',proof=msg,reason=msg))
        for target,side in zip(pages,['fari','cheapbuddy']):target.screenshot(path=out/('diagnostic-'+case+'-'+side+'.png'))
        publish()
