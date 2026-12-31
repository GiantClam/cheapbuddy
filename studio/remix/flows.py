"""Compare actual upload, history, sharing and public states with isolated users."""
from screens import *
import traceback
from matrix import profiles
from concurrent.futures import ThreadPoolExecutor
def flow(i):
    profile=profiles[i//2]
    lang=profile.rsplit('-',1)[0]
    mobile=profile.endswith('mobile')
    ref=i%2==0
    tag=profile+('-fari' if ref else '-cb')
    owner=i+10
    evidence=OUT/'flows'/tag
    evidence.mkdir(exist_ok=True,parents=True)
    def say(*args):print(tag,*args,flush=True)
    with sync_playwright() as p:
        browser=launch(p)
        pg=page_for(browser,mobile,owner)
        pg.set_default_timeout(14000)
        ctx=pg.context
        guest=page_for(browser,mobile,0)
        guest.set_default_timeout(14000)
        def openpg(page,route,selector):
            visit(page,route,lang,ref)
            page.locator(selector).first.wait_for(state='visible')
        def snap(label,page=pg):
            page.evaluate('document.fonts.ready')
            page.wait_for_timeout(240)
            width=page.evaluate('document.documentElement.scrollWidth-innerWidth')
            page.screenshot(path=str(evidence/(label+'.jpg')),type='jpeg',quality=86,animations='disabled',full_page=True,timeout=13500)
            assert width<=2,(label,width)
            say(label)
        def api(path,verb='GET'):
            res=ctx.request.fetch(ROOT+'api/'+path,method=verb,headers={'Origin':BASE,'X-CB-Owner':str(owner)})
            assert res.ok,(path,res.status)
            return res.json()['data']
        def upload(n,picture):
            with pg.expect_file_chooser() as prompt:pg.locator('[data-fari-upload-slot]').nth(n).click()
            prompt.value.set_files('.local/remix/media/trending-now-'+picture+'-cover.jpg')
        def waitphoto(n):pg.locator('[data-fari-upload-slot]').nth(n).locator('img').wait_for()
        tasks=api('tasks')
        row=next(x for x in tasks if x['status']=='completed')
        tid=row['id'];t=row['template_id'];task='tasks/'+str(tid)
        assert not json.loads(row['params']).get('share_token')
        openpg(guest,'create/177?entry=remix','.cb-empty')
        snap('01-login',guest)
        openpg(pg,'templates','.inspiration-card')
        for _ in range(5):
            pg.evaluate('window.scrollTo(0,document.body.scrollHeight)')
            pg.wait_for_timeout(260)
        pg.evaluate('window.scrollTo(0,0)')
        pg.wait_for_timeout(400)
        say('card-count',pg.locator('.inspiration-card').count())
        pg.screenshot(path=str(evidence/'02-gallery.jpg'),type='jpeg',quality=84,animations='disabled')
        pg.locator('.inspiration-categories button').nth(1).click()
        pg.wait_for_timeout(250)
        pg.screenshot(path=str(evidence/'03-category.jpg'),type='jpeg',quality=84,animations='disabled')
        pg.locator('input[type=search]').first.fill('zzxx-test-none')
        pg.wait_for_timeout(350)
        snap('04-empty')
        pg.locator('input[type=search]').first.fill('')
        pg.locator('.inspiration-card').first.click()
        pg.locator('[data-fari-upload-slot]').first.wait_for()
        assert 'entry=remix' in pg.url
        openpg(pg,'create/225?entry=remix','[data-fari-upload-slot]')
        upload(0,'fifth-avenue-muse')
        pg.locator('.ai-consent-sheet .account-primary').last.wait_for()
        snap('05-consent')
        pg.locator('.ai-consent-sheet .account-primary').last.click()
        waitphoto(0);snap('06-one')
        upload(1,'midnight-muse');waitphoto(1)
        upload(2,'ocean-muse');waitphoto(2)
        snap('07-full')
        assert len(api('draft/225'))==3
        if not ref:
            pg.locator('[data-cb-quote]:enabled').wait_for()
            assert pg.locator('#cb-reason').get_attribute('data-state')=='eligible'
        before=api('draft/225')[0]['url']
        upload(0,'ocean-muse')
        pg.wait_for_timeout(500)
        assert before!=api('draft/225')[0]['url']
        assert ctx.request.get(BASE+before).status==404
        snap('08-replaced')
        pg.reload(wait_until='domcontentloaded')
        pg.locator('[data-fari-upload-slot]').first.wait_for()
        if not ref:waitphoto(2)
        snap('09-refresh')
        if not ref:
            pg.locator('[data-cb-clear]').click()
            pg.locator('[data-cb-clear]').wait_for(state='detached')
            assert not api('draft/225')
        openpg(pg,'create/177?entry=remix&share=template','[role=group] button')
        snap('10-share-template')
        openpg(guest,'share/template/177','video')
        snap('11-handoff-template',guest)
        openpg(pg,'history','.history-card')
        snap('12-history')
        pg.locator('.history-card').last.click()
        pg.wait_for_timeout(850)
        snap('13-output')
        pg.goto(pg.url+'&entry=remix&share=template&payment=return&pipeline_id='+str(tid),wait_until='domcontentloaded')
        pg.locator('.safety-report-button').last.wait_for()
        assert not pg.locator('[role=dialog] [role=group] button').count()
        assert not json.loads(api(task)['params']).get('share_token')
        pg.locator('.safety-report-button').last.click()
        pg.locator('.safety-sheet select').select_option('privacy')
        snap('13b-report-owner')
        pg.locator('.safety-sheet button[type=submit]').click()
        pg.locator('.safety-sheet [role=status] strong').wait_for()
        snap('13c-receipt-owner')
        pg.locator('.safety-sheet .account-primary').last.click()
        pg.locator('.safety-sheet [role=status]').wait_for(state='hidden')
        assert not json.loads(api(task)['params']).get('share_token')
        pg.locator('.reference-creation-bar button:has([data-icon="share-nodes"])').click()
        pg.locator('[role=group] button').first.wait_for()
        snap('14-share-output')
        token=json.loads(api(task)['params'])['share_token']
        assert token
        openpg(guest,'watch/'+token,'.public-watch-frame video')
        snap('15-watch',guest)
        guest.locator('.public-watch-legal button').last.click()
        guest.locator('[role=dialog]').first.wait_for()
        snap('16-report',guest)
        guest.locator('input[value=privacy]').check()
        guest.locator('button[type=submit]').last.click()
        guest.wait_for_timeout(300);snap('17-reported',guest)
        openpg(pg,'share/'+token,'.share-handoff-video')
        snap('18-handoff-output')
        openpg(guest,'share/'+token,'.share-handoff-video' if ref else '.public-watch-frame video')
        if not ref:
            assert not guest.locator('.share-handoff-controls').count()
            assert guest.locator('.public-watch-legal a').first.get_attribute('href').startswith('/chat/remix/info')
        snap('18b-guest-handoff',guest)
        openpg(pg,'history','.history-card')
        snap('19-shared')
        if ref:api(task+'/share','DELETE')
        else:
            pg.on('dialog',lambda dialog:dialog.accept())
            ready=pg.locator('.cb-work').last
            with pg.expect_download() as download:ready.locator('a[download]').click()
            assert download.value.path().stat().st_size>100
            ready.locator('button').nth(1).click()
            pg.wait_for_timeout(400)
        assert guest.context.request.get(ROOT+'api/share/'+token+'/output').status==404
        openpg(guest,'watch/'+token,'[data-share-available=false]')
        snap('20-revoked',guest)
        if ref:api(task,'DELETE')
        else:
            pg.locator('.cb-work').last.locator('button').last.click()
            pg.wait_for_timeout(700)
        assert ctx.request.get(ROOT+'api/'+task).status==404
        openpg(pg,'history','.history-card');snap('21-deleted')
        for item in api('tasks'):api('tasks/'+str(item['id']),'DELETE')
        visit(pg,'history',lang,ref);pg.wait_for_timeout(650);snap('22-empty-history')
        say('DONE')
        browser.close()
def run(i):
    try:flow(i)
    except Exception:print('FAIL',i,traceback.format_exc()[-1500:],flush=True)
if __name__=='__main__':
    ids=list(map(int,sys.argv[1:])) or list(range(8))
    with ThreadPoolExecutor(max_workers=4) as pool:list(pool.map(run,ids))
