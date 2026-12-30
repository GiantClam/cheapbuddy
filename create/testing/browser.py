"""Run against the isolated loopback instance from start.sh --browser."""
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect
import sys

site, relay = 'http://127.0.0.1:5390', 'http://127.0.0.1:5391'
work = Path(__file__).resolve().parents[2] / 'test-results' / 'creation'
fixtures = work / 'fixtures'


def check(p, engine):
    out = work / engine
    out.mkdir(exist_ok=True)
    browser = p.chromium.launch(channel='chrome', headless=True) if engine == 'chrome' else p.webkit.launch(headless=True)
    issues = []
    def page_for(width=1440, height=900):
        ctx = browser.new_context(viewport={'width': width, 'height': height}, accept_downloads=True, locale='zh-CN')
        # WebKit routes local blob media and its native player icons through Playwright.
        ctx.route('**/*', lambda r: r.continue_() if urlsplit(r.request.url).hostname == '127.0.0.1'
                  or r.request.url.startswith(('blob:', 'data:')) else r.abort())
        page = ctx.new_page()
        page.set_default_timeout(12000)
        page.on('pageerror', lambda exc: issues.append(str(exc)))
        return page

    def sign_in(tab, who, lang='zh'):
        tab.goto(site + '/create?lang=' + lang + '&tokvi_user=1')
        tab.wait_for_load_state('networkidle')
        assert tab.url == site + '/#create-login?lang=' + lang, tab.url
        assert not tab.locator('#prompt').count()
        tab.locator('.auth-modal input[type=email]').fill(who + '@example.test')
        tab.locator('.auth-modal input[type=password]').fill('offline-fixture')
        tab.locator('.auth-form .full-width').click()
        tab.wait_for_selector('#prompt')
        tab.wait_for_load_state('networkidle')
        assert tab.url == site + '/create/?lang=' + lang

    def fit(tab):
        size = tab.evaluate('() => [document.documentElement.scrollWidth, innerWidth]')
        assert size[0] <= size[1], size

    def stats():
        return page.request.get(relay + '/__stats').json()

    def snap(name, tab=None):
        tab = tab or page
        fit(tab)
        tab.screenshot(path=out/(name+'.png'), full_page=name!='login')

    def upload(index, name, total):
        page.locator('input[type=file]').nth(index).set_input_files(fixtures / name)
        expect(page.locator('.attachment .upload-item')).to_have_count(total)

    def verify_result(name, kind):
        selector = '.result ' + ('video' if kind == 'video' else 'img')
        page.wait_for_selector(selector)
        if kind == 'video':
            page.wait_for_function("() => document.querySelector('.result video').videoWidth === 640")
            page.locator('.result video').evaluate("v => {v.muted = true;return v.play()}")
            page.wait_for_function("() => document.querySelector('.result video').currentTime > 0.1")
            page.locator('.result video').evaluate("v => v.pause()")
        else:
            page.wait_for_function("() => document.querySelector('.result img').naturalWidth === 1024")
        snap(name)
        with page.expect_download() as download:
            page.locator('.download').click()
        assert download.value.failure() is None
        suffix = 'mp4' if kind == 'video' else 'png'
        assert download.value.suggested_filename.endswith('.' + suffix)
        assert download.value.path().read_bytes() == (fixtures / ('video.mp4' if kind == 'video' else 'image.png')).read_bytes()

    page = page_for()
    try:
        page.goto(site)
        page.wait_for_load_state('networkidle')
        notice = page.locator('dialog.launch-notice[open] .launch-close')
        if notice.is_visible():
            notice.click()
        for width in (1440, 1250, 1121, 1120, 909, 800, 651, 650, 390):
            page.set_viewport_size({'width':width,'height':840})
            entry = page.locator('.nav-links a[href^="/create/"]')
            if width <= 1120 and not entry.is_visible():
                page.locator('.menu-button').click()
            expect(entry).to_be_visible()
            assert entry.get_attribute('href') == '/create/?lang=zh'
            assert page.evaluate("() => [...document.querySelectorAll('.nav-wrap > *')].every(x => x.getBoundingClientRect().right <= innerWidth + .5)"), width
            if width <= 1120:
                nav = page.locator('.nav-links')
                assert nav.evaluate('el => el.scrollWidth == el.clientWidth'), width
                nav.locator('.nav-menu-trigger').hover()
                expect(nav.locator('.nav-menu-panel')).to_have_css('transform', 'none')
        entry.click()
        page.wait_for_selector('.auth-form')
        page.wait_for_load_state('networkidle')
        snap('login')
        page.set_viewport_size({'width':1440,'height':900})
        sign_in(page, 'alice')
        expect(page.locator('.quote strong')).to_have_text('$0.092304')
        expect(page.locator('.quote')).to_contain_text('模拟')
        snap('studio')
        print('PASS 主站入口、访客拦截、登录回跳与报价')
        prompt = page.locator('#prompt')
        generate = page.locator('.generate')
        modes = page.locator('.mode-tabs button')
        kinds = page.locator('.kind-tabs button')
        prompt.fill('镜头沿着海岸线向前移动，夕阳映在海浪上。')
        page.select_option('#duration','8')
        page.select_option('#ratio','21:9')
        expect(page.locator('.quote strong')).to_have_text('$0.123072')
        page.reload()
        expect(prompt).to_have_value('镜头沿着海岸线向前移动，夕阳映在海浪上。')
        expect(page.locator('#duration')).to_have_value('8')
        page.wait_for_load_state('networkidle')
        snap('text-video')
        attempts = stats()['attempts']
        generate.dblclick()
        verify_result('video-result','video')
        assert stats()['attempts'] == attempts+1 and stats()['last']['ratio']=='21:9'
        print('PASS H3 文字、草稿恢复、轮询、防重与视频下载')
        page.locator('.new').click()
        modes.nth(1).click()
        prompt.fill('镜头从第一帧缓缓移动到尾帧')
        expect(generate).to_be_disabled()
        upload(0,'image.png',1)
        upload(1,'image.png',2)
        page.select_option('#ratio','adaptive')
        generate.click()
        page.wait_for_selector('.result video')
        assert stats()['last']['roles']==['first_frame','last_frame']
        modes.nth(2).click()
        expect(generate).to_be_disabled()
        page.locator('input[type=file]').first.set_input_files({'name':'bad.png','mimeType':'image/png','buffer':b'not a PNG'})
        expect(page.locator('.attachments [role=alert]')).to_be_visible()
        upload(0,'image.png',1)
        upload(1,'video.mp4',2)
        upload(2,'audio.wav',3)
        prompt.fill('参考图 1 的配色与视频 1 的镜头节奏，使用音频 1。')
        page.reload()
        page.wait_for_load_state('networkidle')
        expect(page.locator('.attachment .upload-item')).to_have_count(3)
        page.wait_for_function("""() => document.querySelector('.attachment img')?.naturalWidth === 1024 &&
          document.querySelector('.attachment video')?.videoWidth === 640 &&
          document.querySelector('.attachment audio')?.duration === 3""")
        snap('mixed')
        generate.click()
        page.wait_for_selector('.result video')
        assert stats()['last']['roles']==['reference_image','reference_video','reference_audio']
        modes.nth(0).click()
        assert page.locator('#ratio').input_value()=='16:9'
        print('PASS 首尾帧、伪装文件拦截、图视频音频上传与角色互斥')
        kinds.first.click()
        expect(prompt).to_have_value('')
        page.select_option('#studio-model','gpt-image-2.5')
        prompt.fill('山谷中一座被晨光照亮的天文台')
        expect(page.locator('.quote strong')).to_have_text('$0.015384')
        attempts = stats()['attempts']
        page.request.post(relay + '/__price',data={'multiplier':2})
        generate.click()
        expect(page.locator('.studio-alert[role=alert]')).to_contain_text('报价')
        expect(page.locator('.quote strong')).to_have_text('$0.030768')
        assert stats()['attempts']==attempts
        page.request.post(relay + '/__price',data={'multiplier':1})
        page.locator('.history-head button').first.click()
        expect(page.locator('.quote strong')).to_have_text('$0.015384')
        generate.dblclick(delay=90)
        verify_result('image-result','image')
        assert stats()['attempts']==attempts+1 and stats()['last']['model']=='gpt-image-2.5'
        page.locator('.history-tabs button').nth(1).click()
        expect(page.locator('.history-item')).to_have_count(1)
        page.locator('.history-tabs button').nth(2).click()
        expect(page.locator('.history-item')).to_have_count(3)
        print('PASS 价格变化拦截、快速生图双击防重、预览下载与作品分类')
        prompt.fill('[fail] 失败恢复')
        generate.click()
        expect(page.locator('.preview h2')).to_have_text('生成失败')
        generate.click()
        page.wait_for_selector('.result img')
        page.locator('.history-tabs button').first.click()
        page.locator('.history-item').first.click()
        snapshot = page_for(390,844)
        sign_in(snapshot,'alice','en')
        expect(snapshot.locator('.history-item')).to_have_count(6)
        snap('mobile-en',snapshot)
        snapshot.locator('.expand').click()
        snap('mobile-history',snapshot)
        snapshot.locator('.history-item').first.click()
        snapshot.wait_for_selector('.result img')
        snapshot.locator('.studio-language').click()
        snapshot.locator('.mode-tabs button').last.click()
        for w in [320,375,390,660,850,1024]:
            snapshot.set_viewport_size({'width':w,'height':844})
            fit(snapshot)
            if w==390:
                snap('mobile-mixed',snapshot)
        snapshot.context.close()
        print('PASS 明确失败重试、第二浏览器、双语与移动布局')
        types = {'nokey':'API Key','poor':'余额不足','blocked':'使用权限'}
        for who,copy in types.items():
            other=page_for(375,812)
            sign_in(other,who)
            expect(other.locator('.editor-note')).to_contain_text(copy)
            expect(other.locator('.generate')).to_be_disabled()
            if who == 'poor':
                expect(other.locator('.editor-note a')).to_have_attribute('href', '/#account')
                other.locator('.kind-tabs button').last.click()
                expect(other.locator('.editor-note')).to_contain_text('余额不足')
                expect(other.locator('.generate')).to_be_disabled()
            snap(who,other)
            other.context.close()
        other=page_for(390,844)
        sign_in(other,'limited')
        expect(other.locator('#studio-model')).to_have_value('gpt-image-2.6')
        other.locator('.kind-tabs button').last.click()
        expect(other.locator('.generate')).to_be_disabled()
        other.context.close()
        print('PASS 缺 Key、余额不足、未授权与只授权图片')
        other=page_for(390,844)
        sign_in(other,'unknown')
        attempts=stats()['attempts']
        other.locator('#prompt').fill('[unknown] 受理待核对')
        other.locator('.generate').click()
        expect(other.locator('.preview h2')).to_have_text('待核对')
        other.reload()
        other.wait_for_load_state('networkidle')
        expect(other.locator('.generate')).to_be_disabled()
        assert stats()['attempts']==attempts+1
        other.context.close()
        other=page_for()
        sign_in(other,'bob')
        other.locator('#prompt').fill('[gone] 作品已过期')
        other.locator('.generate').click()
        expect(other.locator('.preview h2')).to_have_text('已过期', timeout=15000)
        expect(other.locator('.download')).to_have_count(0)
        snap('expired',other)
        other.context.close()
        print('PASS 受理不明刷新不再提交、作品过期禁止下载')
        second=page.context.new_page()
        second.goto(site+'/create/')
        second.wait_for_selector('#prompt')
        second.evaluate("localStorage.setItem('cheapbuddy_auth_token','test-session-limited')")
        page.wait_for_function("() => document.querySelector('.empty-list') && !document.querySelector('.result')")
        expect(prompt).to_have_value('')
        expect(page.locator('.history-item')).to_have_count(0)
        second.evaluate("localStorage.removeItem('cheapbuddy_auth_token')")
        page.wait_for_selector('.auth-form')
        assert page.locator('#prompt').count()==0
        assert stats()['keyCreates']==0 and stats()['replays']==0
        assert not issues, issues
        print('PASS 换号、跨标签退出、无重复请求或自动创建 Key')
        print(engine,stats())
    except Exception:
        print('FAILED',page.url, page.locator('body').inner_text()[-1100:],issues)
        page.screenshot(path=out/'failure.png',full_page=True)
        raise
    finally:
        browser.close()

with sync_playwright() as pw:
    check(pw, sys.argv[1])
