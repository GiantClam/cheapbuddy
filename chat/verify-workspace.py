"""Exercise the real /chat/ shell with a local-only fixture identity and no model request."""
import argparse
import os
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

parser = argparse.ArgumentParser()
parser.add_argument('--port', type=int, default=4780)
parser.add_argument('--one', action='store_true')
parser.add_argument('--out', type=Path, default=Path('test-results/entry/integrated'))
args = parser.parse_args()
out = args.out
out.mkdir(parents=True, exist_ok=True)
origin = 'http://127.0.0.1:' + str(args.port)
fixture = os.environ['CB_ENTRY_FIXTURE_PASSWORD']


def login(page, number):
    page.locator('.entry-card a.button').click()
    form = page.locator('.auth-modal')
    form.locator('input[type=email]').fill('tester' + str(number) + '@example.invalid')
    form.locator('input[type=password]').fill(fixture)
    form.locator('button.full-width').click()
    page.locator('.entry-card .group-picker').wait_for(timeout=15000)


def run(browser, lang, width):
    size = {'width': width, 'height': 844 if width == 390 else 800}
    context = browser.new_context(viewport=size, locale='zh-CN' if lang == 'zh' else 'en-US', service_workers='block')
    page = context.new_page()
    errors = []
    denied = set()

    def local_only(route):
        parsed = urlsplit(route.request.url)
        if parsed.hostname == '127.0.0.1':
            return route.continue_()
        denied.add(parsed.hostname)
        return route.abort()

    def track(response):
        path = urlsplit(response.url).path
        if response.status >= 400:
            errors.append([response.status, path])

    context.route('**/*', local_only)
    page.on('response', track)
    page.on('pageerror', lambda error: print('page exception', type(error).__name__))
    name = 'V01-' + lang + '-' + str(width)
    try:
        page.goto(origin + '/chat/?lang=' + lang, wait_until='networkidle')
        page.locator('.entry-card a.button').wait_for()
        assert not page.locator('iframe').count()
        login(page, 1)
        page.locator('.group-picker select').first.select_option(index=1)
        page.screenshot(path=out / (name + '-selected.png'), animations='disabled')
        with page.expect_response(lambda r: urlsplit(r.url).path == '/chat/api/group', timeout=98000) as activation:
            page.locator('.group-picker button[type=submit]').click()
        result = activation.value
        print(name, 'selection', result.status, flush=True)
        if not result.ok:
            raise AssertionError('Activation failed: ' + str(result.json().get('code')))
        studio_origin = result.json()['studioOrigin']
        assert urlsplit(studio_origin).hostname == '127.0.0.1'
        page.locator('.workspace iframe').wait_for(timeout=12000)
        page.wait_for_load_state('networkidle')
        frame = page.locator('.workspace iframe').element_handle().content_frame()
        frame.wait_for_url(studio_origin + '/**', timeout=14000)
        frame.wait_for_load_state('networkidle', timeout=20000)
        print(name, 'frame route', urlsplit(frame.url).path, urlsplit(frame.url).fragment[:8],
              'buttons', frame.locator('button').count(), 'overflow',
              frame.evaluate('document.documentElement.scrollWidth - innerWidth'), flush=True)
        frame.locator('.home').first.wait_for(timeout=8500)
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
        page.screenshot(path=out / (name + '-workspace.png'), animations='disabled')
        page.locator('.current-group').click()
        page.locator('dialog[open]').wait_for()
        page.screenshot(path=out / (name + '-switch.png'), animations='disabled')
        page.locator('.dismiss').click()
        peer = context.new_page()
        peer.goto(origin + '/chat/?lang=' + lang, wait_until='networkidle')
        peer.locator('.workspace iframe').wait_for()
        with peer.expect_response(lambda r: urlsplit(r.url).path == '/chat/api/session' and r.request.method == 'DELETE') as logout:
            peer.locator('.entry-header .text-button').click()
        assert logout.value.ok
        page.locator('.entry-card a.button').wait_for()
        assert not page.locator('iframe').count()
        assert context.request.get(origin + '/chat/api/session').status == 401
        assert context.request.get(studio_origin + '/').status == 401
        print(name, 'account and studio denied after logout', flush=True)
        login(peer, 2)
        page.locator('.group-picker select').first.select_option(index=1)
        assert page.locator('.group-picker select').nth(1).input_value() == '2'
        assert not page.locator('iframe').count()
        page.screenshot(path=out / (name + '-second.png'), animations='disabled')
        page.locator('.entry-header .text-button').click()
        peer.locator('.entry-card a.button').wait_for()
        print(name, 'second account isolated across tabs', flush=True)
    except Exception:
        if not page.locator('input[type=password]').count():
            page.screenshot(path=out / (name + '-troubleshoot.png'), animations='disabled')
        raise
    finally:
        print(name, 'unsuccessful responses', errors[:10], 'external hosts denied', len(denied), flush=True)
        context.close()


with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    try:
        for lang, width in ([('zh', 1366)] if args.one else [('zh', 1366), ('zh', 390), ('en', 1366), ('en', 390)]):
            run(browser, lang, width)
    finally:
        browser.close()
