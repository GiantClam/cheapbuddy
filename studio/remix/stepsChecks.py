"""Only on the two loopback test hosts. No model credentials, no external traffic."""
from screens import *
import subprocess
from matrix import profiles

def screen(profile,template,host=BASE):
    assert host in (BASE,'http://127.0.0.1:4780')
    locale=profile.rsplit('-',1)[0]
    web=host+'/chat/remix/'
    out=OUT/'steps'/(profile if host==BASE else 'integrated')
    out.mkdir(exist_ok=True,parents=True)
    def log(*args):print(profile,*args,flush=True)
    with sync_playwright() as p:
        b=launch(p)
        page=page_for(b,profile.endswith('mobile'),3,host)
        page.set_default_timeout(24000)
        ctx=page.context
        errors=[]
        page.on('pageerror',lambda err:errors.append(str(err)))
        def api(route,method='GET'):
            r=ctx.request.fetch(web+'api/'+route,method=method,headers={'Origin':host,'X-CB-Owner':'3'})
            assert r.ok,(route,r.status,r.text()[:90])
            return r.json()['data']
        def click(name):
            page.locator('[data-cb-'+name+']:enabled').click()
        def snap(label,page=page):
            page.evaluate('document.fonts.ready')
            page.evaluate('window.scrollTo(0,0)')
            page.evaluate("""async()=>{for(const v of document.querySelectorAll('video')){
                v.pause();if(v.readyState>=2)v.currentTime=.4}
                await Promise.all(Array.from(document.querySelectorAll('.cb-frames img')).map(i=>i.decode()))}""")
            page.wait_for_timeout(260)
            assert not errors,errors
            assert page.evaluate('document.documentElement.scrollWidth<=innerWidth+2'),label
            page.screenshot(path=str(out/(label+'.jpg')),quality=87,animations='disabled',full_page=True)
            log(label)
        def reference(label,selector):
            ref=ctx.new_page()
            ref.set_default_timeout(18000)
            ref.on('pageerror',lambda err:errors.append(str(err)))
            ref.goto(page.url+'&reference=1',wait_until='domcontentloaded')
            ref.locator(selector).first.wait_for()
            if label=='08-play':
                ref.wait_for_function("""()=>Array.from(document.querySelectorAll('video')).some(v=>v.videoWidth===768&&v.readyState>=2)""")
            snap(label+'-fari',ref)
            ref.close()
        def stage(status,n):
            page.locator(f'#cb-reason[data-run={status}][data-step="{n}"]').wait_for()
        t=str(template)
        def visit_page():
            page.goto(web+'create/'+t+'?entry=remix&lang='+locale,wait_until='domcontentloaded')
            page.locator('#cb-reason[data-state=eligible]').wait_for()
        visit_page()
        rates=api('estimate/'+t)
        assert rates['fixture'] and rates['options']
        assert not api('run/'+t),'Use a clean fixture or inspect any existing run first'
        if api('draft/'+t):
            raise AssertionError('Refusing to change an unrelated draft')
        model=rates['options'][int(profile.startswith('en'))]['model']
        page.goto(page.url+'&reference=1',wait_until='domcontentloaded')
        page.locator('[data-fari-upload-slot]').first.wait_for()
        assert not page.locator('#cb-reason').count()
        for i in range(page.locator('[data-fari-upload-slot]').count()):
            image=subprocess.check_output(['node','--input-type=module','-e',
                "import {testPattern} from './studio/bridge/fixtures.mjs';process.stdout.write(Buffer.from(testPattern("+str(i%2)+"),'base64'))"])
            consent=api('consent')['accepted']
            slot=page.locator('[data-fari-upload-slot]').nth(i)
            with page.expect_file_chooser() as choose:slot.click()
            choose.value.set_files({'name':'qa.png','mimeType':'image/png','buffer':image})
            if not consent:page.locator('.ai-consent-sheet .account-primary').last.click()
            slot.locator('img').wait_for()
        page.wait_for_function("()=>document.querySelector('video')?.readyState>=2")
        snap('01-estimate-fari')
        visit_page()
        page.locator('select[aria-label]').last.select_option(model)
        page.locator('[data-cb-quote]:enabled').wait_for()
        snap('01-estimate')
        log('model',model,template)
        assert not api('run/'+t)
        click('quote')
        stage('quoted',0)
        click('pause')
        stage('draft',0)
        assert not api('run/'+t)
        receipts=[]
        for step,kind in enumerate(rates['order']):
            click('quote')
            stage('quoted',step)
            assert page.locator('.cb-check strong').inner_text().endswith('MiniMax-H3' if step==2 else model)
            snap('0'+str(2*step+2)+'-quote-'+str(step+1))
            with page.expect_response(lambda r:r.url.endswith('/confirm')) as result:
                click('confirm')
            reply=result.value
            assert reply.ok,reply.text()[:140]
            current=reply.json()['data']
            stage('completed' if step==2 else 'ready',step+1)
            if current['step']!=step+1:current=api('run/'+t)
            assert current and current['step']==step+1
            assert current['receipts'][:-1]==receipts
            receipts=current['receipts']
            assert receipts[-1]['kind']==kind and receipts[-1]['billing']=='settled'
            assert len(current['frames'])==min(2,step+1)
            snap('0'+str(2*step+3)+'-result-'+str(step+1))
            if step==0:
                page.locator('.cb-steps a[href*="/history"]').click()
                page.locator('.cb-work').first.wait_for()
                snap('03b-saved')
                reference('03b-saved','.history-card')
                page.locator('.cb-work .history-card').first.click()
                stage('ready',1)
                assert api('run/'+t)['receipts']==receipts
                snap('03c-continue')
            if step==1:
                page.reload(wait_until='domcontentloaded')
                stage('ready',2)
                assert api('run/'+t)['receipts']==receipts
        assert len({r['operationId'] for r in receipts})==3
        task='tasks/'+str(current['work'])
        assert api(task)['status']=='completed' and not json.loads(api(task)['params']).get('share_token')
        page.locator('.cb-finish a').first.click()
        page.locator('[data-fari-regenerate]').wait_for()
        page.wait_for_function("""()=>Array.from(document.querySelectorAll('video')).some(v=>v.videoWidth===768&&v.readyState>=2)""")
        assert page.locator('.reference-template-summary').get_by_text(str(rates['seconds'])+' s · '+('无声' if locale.startswith('zh') else 'Silent')).count()==1
        assert not page.locator('.reference-preview-sound').is_visible()
        snap('08-play')
        reference('08-play','[data-fari-regenerate]')
        assert not json.loads(api(task)['params']).get('share_token')
        page.goto(web+'history?lang='+locale)
        page.locator('.history-card').first.wait_for()
        snap('09-history')
        reference('09-history','.history-card')
        api(task,'DELETE')
        api('draft/'+t,'DELETE')
        assert not api('draft/'+t)
        log('PASS',template,rates['seconds'])
        b.close()

if __name__=='__main__':
    if '--integrated' in sys.argv:
        screen('zh-CN-wide',171,'http://127.0.0.1:4780')
    else:
        for n in list(map(int,sys.argv[1:])) or range(4):
            screen(profiles[n],[177,69,225,60][n])
