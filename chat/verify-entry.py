"""Run against local builds only. See chat/README.md for the V01 setup."""
import argparse
from html import escape
from pathlib import Path
from urllib.parse import urlsplit

from PIL import Image
from playwright.sync_api import sync_playwright

parser = argparse.ArgumentParser()
parser.add_argument('--original', default='http://127.0.0.1:4832')
parser.add_argument('--baseline', default='89c39b3', help='Commit of the original site served for comparison')
parser.add_argument('--target', default='http://127.0.0.1:4831')
parser.add_argument('--out', type=Path, default=Path('test-results/entry'))
args = parser.parse_args()
for origin in [args.target, args.original]:
    if urlsplit(origin).hostname != '127.0.0.1':
        raise ValueError('Local server required.')
out = args.out.resolve()
out.mkdir(parents=True, exist_ok=True)
report = []


def snapshot(page, stem, state, source=None, reason=''):
    page.evaluate('() => document.fonts.ready')
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), (stem, state, 'overflow')
    name = stem + '-' + state
    path = out / (name + '.png')
    page.screenshot(path=path, animations='disabled', caret='hide')
    if source:
        pair = out / (stem + '-before-' + source + '.png')
        diff = name + '-compare.png'
        with Image.open(pair) as a, Image.open(path) as b:
            assert a.size == b.size
            compare = Image.new('RGB', (2 * a.width + 4, a.height), '#324b62')
            compare.paste(a, (0, 0))
            compare.paste(b, (a.width + 4, 0))
            compare.save(out / diff)
        report.append((name, pair.name, path.name, diff, reason))


def run(browser, lang, size, original):
    mobile = size < 600
    stem = 'V01-' + lang + '-' + str(size)
    uri = args.original if original else args.target
    context = browser.new_context(viewport={'width': size, 'height': 844 if mobile else 800},
                                  locale='zh-CN' if lang == 'zh' else 'en-US', service_workers='block')
    page = context.new_page()
    page.set_default_timeout(6500)
    page_errors = []
    page.on('pageerror', lambda err: page_errors.append(str(err)))
    flags = dict(signed=False, active=1, grants=0, denied=False, missing=False, selected=None, revoked=0, frames=0)

    def local(route):
        req = route.request
        url = urlsplit(req.url)
        path = url.path
        if url.hostname != '127.0.0.1' or not req.url.startswith(uri + '/'):
            return route.abort()
        if path == '/api/v1/auth/login':
            if not flags['signed']:
                return route.fulfill(status=401, json={'message': '登录失败，请重试' if lang == 'zh' else 'Sign-in failed. Try again.'})
            return route.fulfill(json={'code': 0, 'data': {'access_token': 'fixture-a', 'user': {'id': 1}}})
        if path.startswith('/api/'):
            return route.fulfill(json={'code': 0, 'data': {}})
        if path == '/chat/api/session':
            if req.method == 'DELETE':
                flags['revoked'] += 1
                return route.fulfill(status=204)
            if req.method == 'POST':
                flags['grants'] += 1
                assert req.headers.get('authorization') == 'Bearer fixture-' + ('a' if flags['active'] == 1 else 'b')
                if flags['denied']:
                    return route.fulfill(status=403, json={'code': 'DENIED'})
            return route.fulfill(json={'userId': flags['active'], **(flags['selected'] or {})})
        if path == '/chat/api/bridge/groups':
            assert flags['grants'] > 0
            return route.fulfill(json={'groups': [] if flags['missing'] else [
                {'id': 24, 'name': 'Shared', 'type': 'wallet', 'keys': [{'id': 401}, {'id': 402}]},
                {'id': 33, 'name': 'Member Pro', 'type': 'subscription', 'keys': [{'id': 612}]}]})
        if path == '/chat/api/group' and req.method == 'POST':
            flags['selected'] = req.post_data_json
            return route.fulfill(json=flags['selected'])
        if path == '/chat/studio/':
            assert flags['selected'] and flags['grants'] > 0
            flags['frames'] += 1
            return route.fulfill(content_type='text/html', body='<!doctype html><title>Fixture</title>')
        return route.continue_()

    context.route('**/*', local)
    page.goto(uri + '/?review', wait_until='networkidle')
    if mobile:
        page.locator('.menu-button').click()
    elif not original:
        page.evaluate('document.fonts.ready')
        for width in [1121, 1179, 1180, 1199, 1200, 1249, 1250, size]:
            page.set_viewport_size({'width': width, 'height': 800})
            assert page.evaluate("""() => {
                const nav = document.querySelector('.nav-wrap');
                const chat = nav.querySelector('.nav-links a[href^="/chat/"]');
                return nav.scrollWidth <= nav.clientWidth && chat?.clientHeight > 0 && chat.clientHeight < 25;
            }"""), (lang, width, 'navigation overflow')
    if original:
        snapshot(page, stem, 'before-nav')
        page.goto(uri + '/#account', wait_until='networkidle')
    else:
        snapshot(page, stem, 'nav', 'nav', '站内导航增加 AI 对话，保留其他入口。')
        page.locator('.nav-links a[href^="/chat/"]').click()
        page.locator('.entry-card h1').wait_for()
        assert page.url == uri + '/chat/?lang=' + lang
        assert not flags['grants'] and not flags['frames']
        snapshot(page, stem, 'guest', 'login', '新增访客说明、登录和注册入口，参考原主站登录。')
        page.locator('.entry-card a.button').click()
    auth = page.locator('.auth-modal')
    auth.wait_for()
    if original:
        snapshot(page, stem, 'before-login')
    else:
        snapshot(page, stem, 'login', 'login', '沿用登录表单，改为对话回跳提示。')
    auth.locator('.auth-tab').nth(1).click()
    if original:
        snapshot(page, stem, 'before-register')
        auth.locator('.auth-tab').first.click()
    else:
        snapshot(page, stem, 'register', 'register', '沿用注册校验，保留对话目的地。')
        auth.locator('.modal-close').click()
        page.locator('.entry-card').wait_for()
        assert page.url == uri + '/chat/?lang=' + lang
        page.locator('.entry-card a.text-button').click()
        auth.locator('.auth-tab').nth(1).wait_for()
        assert auth.locator('.auth-tab').nth(1).get_attribute('aria-selected') == 'true'
        auth.locator('.auth-tab').first.click()

    def attempt():
        auth.locator('input[type=email]').fill('member@example.invalid')
        auth.locator('input[type=password]').fill('fixture-only')
        auth.locator('button[type=submit], .full-width').first.click()

    attempt()
    auth.locator('.auth-error').wait_for()
    auth.locator('input[type=password]').fill('')
    auth.locator('input[type=email]').fill('')
    if original:
        snapshot(page, stem, 'before-failed')
        context.close()
        return
    snapshot(page, stem, 'failed', 'failed', '拒绝登录后可重试，未加载私有工作台。')
    flags['signed'] = True
    attempt()
    picker = page.locator('.entry-card .group-picker')
    picker.wait_for()
    assert page.url == uri + '/chat/?lang=' + lang
    assert flags['grants'] == 1 and not flags['frames']
    snapshot(page, stem, 'groups', 'login', '登录回跳后，需明确选择本站可用计费分组。')
    picker.locator('select').first.select_option('24')
    picker.locator('select').nth(1).select_option('402')
    snapshot(page, stem, 'group-key', 'login', '仅展示授权标识，未暴露密钥。')
    picker.locator('button[type=submit]').click()
    page.wait_for_function('() => document.querySelector("iframe")?.contentDocument?.title === "Fixture"')
    assert flags['selected'] == {'groupId': 24, 'keyId': 402}
    assert page.locator('iframe').get_attribute('src') == '/chat/studio/?lang=' + lang + '#/home'
    page.locator('.current-group').click()
    page.locator('dialog select').first.select_option('33')
    page.locator('dialog button[type=submit]').click()
    page.locator('dialog').wait_for(state='hidden')
    assert flags['selected'] == {'groupId': 33, 'keyId': 612}
    page.wait_for_function('() => document.querySelector("iframe")?.contentDocument?.title === "Fixture"')
    page.evaluate("window.postMessage({type:'cheapbuddy:session-expired'}, location.origin)")
    page.wait_for_function('() => new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(() => ok(true))))')
    assert page.locator('iframe').count() == 1
    page.frames[-1].evaluate("parent.postMessage({type:'cheapbuddy:session-expired'}, location.origin)")
    page.locator('.entry-card a.button').wait_for()
    snapshot(page, stem, 'expired', 'login', '工作台授权失效，隔离当前界面并引导重新登录。')
    page.reload(wait_until='networkidle')
    page.locator('iframe').wait_for()
    # Changing the account in another tab must detach the old frame.
    peer = context.new_page()
    peer.goto(uri + '/?review', wait_until='networkidle')
    flags.update(active=2, selected=None)
    peer.evaluate('localStorage.setItem("cheapbuddy_auth_token", "fixture-b")')
    picker.wait_for()
    assert page.locator('iframe').count() == 0
    assert picker.locator('select').first.input_value() == ''
    snapshot(page, stem, 'changed', 'login', '跨标签换号后原分组和工作台被移除，要求新账号重新选择。')
    flags['missing'] = True
    page.reload(wait_until='networkidle')
    page.locator('.entry-card button.button-primary').wait_for()
    snapshot(page, stem, 'no-key', 'login', '账号无密钥时只引导配置，页面不创建密钥。')
    flags['denied'] = True
    page.reload(wait_until='networkidle')
    page.locator('.entry-card [role=alert]').wait_for()
    snapshot(page, stem, 'denied', 'login', '账号无权限时可重试或退出，工作台保持未挂载。')
    page.locator('.entry-header button.text-button').click()
    page.locator('.entry-card a.button').wait_for()
    page.wait_for_load_state('networkidle')
    assert not page.evaluate('localStorage.getItem("cheapbuddy_auth_token")')
    assert flags['revoked'] > 0
    snapshot(page, stem, 'exit', 'login', '退出后回到访客说明。')
    assert not page_errors, page_errors
    context.close()


with sync_playwright() as pw:
    browser = pw.chromium.launch(headless=True)
    try:
        for lang in ['zh', 'en']:
            for width in [1366, 390]:
                for original in [True, False]:
                    print(lang, width, 'source' if original else 'target', flush=True)
                    run(browser, lang, width, original)
        version = browser.version
    finally:
        browser.close()

body = ['<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">',
        '<title>CheapBuddy · V01</title><style>body{max-width:1200px;margin:auto;padding:22px;font:16px/1.6 system-ui;background:#091522;color:#e0eefa}a{color:#68e2bb}img{max-width:100%;display:block}h2{margin-top:48px;font-size:19px}p{max-width:75ch}</style>',
        '<h1>V01 · 登录与工作台入口</h1><p>左侧为 CheapBuddy 原主站 ' + escape(args.baseline) + ' 的导航或登录界面，右侧为本地迁入后的对应画面。新增功能以原登录页作为入口上下文。共 ' + str(len(report)) + ' 组，中文和英文分别按 1366 × 800 与 390 × 844 验证。浏览器为 Chromium ' + version + '。</p>',
        '<p>账号、分组及工作台响应均使用隔离替身。没有截图展示替身工作台。此处只验证主站导航、登录回跳、选择授权、换号、退出和拒绝状态，不能代表实际 Studio 或 Fari 生产站通过验收。</p>']
for name, original, after, compare, reason in report:
    body.append(f'<h2 id="{name}">{name}</h2><p>{escape(reason)} <a href="{original}">原图</a> · <a href="{after}">目标图</a></p><a href="{compare}"><img loading="lazy" alt="{name}" src="{compare}"></a>')
(out / 'index.html').write_text('\n'.join(body) + '</html>\n', encoding='utf-8')
print(len(report), 'comparisons complete')
