"""Exercise the built Studio against the isolated loopback mock, without paid calls."""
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

    def page_for():
        context = browser.new_context(viewport={'width': 1568, 'height': 1003}, accept_downloads=True, locale='zh-CN')
        context.route('**/*', lambda r: r.continue_() if urlsplit(r.request.url).hostname == '127.0.0.1'
                      or r.request.url.startswith(('blob:', 'data:')) else r.abort())
        page = context.new_page()
        page.set_default_timeout(15000)
        page.on('pageerror', lambda error: issues.append(str(error)))
        return page

    def sign_in(page, name, lang='zh'):
        page.goto(site + '/create/?lang=' + lang, wait_until='domcontentloaded')
        page.wait_for_selector('.auth-form')
        assert page.url == site + '/#create-login?lang=' + lang
        page.locator('.auth-modal input[type=email]').fill(name + '@example.test')
        page.locator('.auth-modal input[type=password]').fill('offline-fixture')
        page.locator('.auth-form .full-width').click()
        page.wait_for_selector('#prompt')
        page.wait_for_load_state('networkidle')

    def fit(page):
        width = page.evaluate('() => [document.documentElement.scrollWidth, innerWidth]')
        assert width[0] <= width[1], width

    def snap(page, name):
        fit(page)
        page.screenshot(path=out / (name + '.png'), full_page=True)

    def stats(page):
        return page.request.get(relay + '/__stats').json()

    def result(page, kind):
        media = page.locator('.result-media ' + ('img' if kind == 'image' else 'video'))
        expect(media).to_be_visible()
        dimension = 'naturalWidth === 1024' if kind == 'image' else 'videoWidth === 640'
        page.wait_for_function("() => document.querySelector('.result-media " + ('img' if kind == 'image' else 'video') + "')." + dimension)
        if kind == 'image':
            size = media.evaluate('image => `${image.naturalWidth} × ${image.naturalHeight}`')
            expect(page.locator('.result-metadata')).to_contain_text(size)
        with page.expect_download() as pending:
            page.locator('.download').click()
        download = pending.value
        assert download.failure() is None
        filename = 'image.png' if kind == 'image' else 'video.mp4'
        assert download.path().read_bytes() == (fixtures / filename).read_bytes()

    page = page_for()
    try:
        sign_in(page, 'alice')
        expect(page.locator('.quote strong')).to_have_text('$0.092304')
        assert page.locator('.history').count() == 0
        expect(page.locator('#prompt')).to_have_value('')
        snap(page, 'studio')
        print('PASS login, model catalog, estimate and history-free panel', flush=True)

        page.locator('.template-card button').first.click()
        assert '山谷' in page.locator('#prompt').input_value()
        original_prompt = page.locator('#prompt').input_value()
        page.locator('.save-template').click()
        page.locator('.template-dialog input').fill('山谷镜头')
        page.locator('.template-dialog button[type=submit]').click()
        expect(page.locator('.template-card')).to_have_count(1)
        page.locator('#prompt').fill('This draft must disappear')
        page.select_option('#duration', '8')
        page.evaluate("sessionStorage.setItem('cb-creation-101','legacy-private-draft')")
        page.reload(wait_until='domcontentloaded')
        expect(page.locator('#prompt')).to_have_value('')
        expect(page.locator('#duration')).to_have_value('6')
        assert page.evaluate("sessionStorage.getItem('cb-creation-101')") is None
        assert page.locator('.result-media').count() == 0
        page.locator('.template-tabs button').nth(1).click()
        expect(page.locator('.template-card')).to_have_count(1)
        page.locator('.template-card button').first.click()
        expect(page.locator('#prompt')).to_have_value(original_prompt)
        print('PASS explicit template save/apply, draft clearing and legacy cleanup', flush=True)

        attempts = stats(page)['attempts']
        page.locator('.composer .generate').dblclick()
        result(page, 'video')
        assert stats(page)['attempts'] == attempts + 1
        snap(page, 'video-result')
        page.locator('.result-actions button').first.click()
        assert page.locator('.result-media').count() == 0
        page.locator('.kind-tabs button').first.click()
        page.locator('#prompt').fill('A morning observatory in the mountains')
        expect(page.locator('.quote strong')).to_have_text('$0.015384')
        attempts = stats(page)['attempts']
        page.request.post(relay + '/__price', data={'multiplier': 2})
        page.locator('.composer .generate').click()
        expect(page.locator('.studio-alert[role=alert]')).to_contain_text('报价')
        expect(page.locator('.quote strong')).to_have_text('$0.030768')
        assert stats(page)['attempts'] == attempts
        page.request.post(relay + '/__price', data={'multiplier': 1})
        page.reload(wait_until='domcontentloaded')
        page.locator('.kind-tabs button').first.click()
        page.locator('#prompt').fill('A morning observatory in the mountains')
        expect(page.locator('.quote strong')).to_have_text('$0.015384')
        page.locator('.composer .generate').dblclick(delay=90)
        result(page, 'image')
        assert stats(page)['attempts'] == attempts + 1
        snap(page, 'image-result')
        stored = page.evaluate("Object.fromEntries(Object.entries(localStorage).filter(([key])=>key.startsWith('cb-studio-templates-')))")
        assert 'observatory' not in str(stored)
        page.reload(wait_until='domcontentloaded')
        expect(page.locator('#prompt')).to_have_value('')
        assert page.locator('.result-media').count() == 0
        print('PASS video polling/download, inline image/download, double-click and quote protection', flush=True)

        page.locator('.mode-tabs button').nth(1).click()
        page.locator('#prompt').fill('A camera move between the two frames')
        expect(page.locator('.composer .generate')).to_be_disabled()
        page.locator('input[type=file]').first.set_input_files({'name': 'invalid.png', 'mimeType': 'image/png', 'buffer': b'not a PNG'})
        expect(page.locator('.attachments [role=alert]')).to_be_visible()
        page.locator('input[type=file]').first.set_input_files(fixtures / 'image.png')
        expect(page.locator('.attachment')).to_have_count(1)
        page.locator('input[type=file]').nth(1).set_input_files(fixtures / 'image.png')
        expect(page.locator('.attachment')).to_have_count(2)
        page.select_option('#ratio', 'adaptive')
        page.locator('.composer .generate').click()
        result(page, 'video')
        assert stats(page)['last']['roles'] == ['first_frame', 'last_frame']
        page.reload(wait_until='domcontentloaded')
        expect(page.locator('#prompt')).to_have_value('')
        assert page.locator('.attachment').count() == 0
        print('PASS frame uploads, invalid file handling and reload clears media references', flush=True)

        for lang in ['zh', 'en']:
            page.goto(site + '/create/?lang=' + lang, wait_until='domcontentloaded')
            page.wait_for_selector('#prompt')
            for width in [1568, 1440, 1200, 1000, 760, 390, 320]:
                page.set_viewport_size({'width': width, 'height': 1003 if width > 760 else 844})
                fit(page)
                if width == 1568:
                    snap(page, 'desktop-' + lang)
                if width == 390:
                    snap(page, 'mobile-' + lang)
        print('PASS Chinese/English desktop and mobile layouts at seven widths', flush=True)

        bob = page_for()
        sign_in(bob, 'bob')
        bob.locator('.template-tabs button').nth(1).click()
        expect(bob.locator('.template-card')).to_have_count(0)
        bob.context.close()
        for who, text in [('poor', '余额不足'), ('limited', None)]:
            other = page_for()
            sign_in(other, who)
            if text:
                expect(other.locator('.editor-note')).to_contain_text(text)
                expect(other.locator('.composer .generate')).to_be_disabled()
            else:
                expect(other.locator('.kind-tabs button').first).to_have_attribute('aria-pressed', 'true')
            other.context.close()
        unknown = page_for()
        sign_in(unknown, 'unknown')
        unknown.locator('.kind-tabs button').first.click()
        unknown.locator('#prompt').fill('[unknown] uncertain relay receipt')
        attempts = stats(unknown)['attempts']
        unknown.locator('.composer .generate').click()
        expect(unknown.locator('.preview h3')).to_have_text('结果待核对')
        expect(unknown.locator('.composer .generate')).to_be_disabled()
        unknown.reload(wait_until='domcontentloaded')
        expect(unknown.locator('#prompt')).to_have_value('')
        assert stats(unknown)['attempts'] == attempts + 1
        unknown.context.close()
        print('PASS account/template isolation, credit checks and no replay after uncertain response', flush=True)
        assert not issues, issues
        print('PASS zero browser runtime errors', flush=True)
    finally:
        browser.close()


if __name__ == '__main__':
    with sync_playwright() as playwright:
        check(playwright, sys.argv[1] if len(sys.argv) > 1 else 'chrome')
