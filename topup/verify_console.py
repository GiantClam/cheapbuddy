"""Paired loopback storefront/console checks. Payment and auth fixtures use fictional users only."""
from argparse import ArgumentParser
from urllib.parse import urlsplit
import re
import secrets

from playwright.sync_api import expect, sync_playwright
from verify_manual import ADMIN as CONSOLE, QUEUE
from verify_payments import API, BASE, EVIDENCE, fit, isolated, screenshot, visit


def customer(browser, lang, width):
    page, errors = isolated(browser, width, lang)
    page.context.set_default_timeout(9000)
    page.context.add_init_script("""
        localStorage.setItem('sub2api_locale','%s')
        localStorage.setItem('cheapbuddy_language','%s')
        for (let i=1;i<=4;i++) {
            for (const role of ['admin','user']) localStorage.setItem(role+'_guide_'+i+'_'+role+'_v4_interactive','true')
        }
    """ % (lang,lang))
    logins = []
    def check(request):
        url = urlsplit(request.url)
        if url.hostname != '127.0.0.1':
            return
        if url.path == '/api/v1/auth/login':
            logins.append(url.path)
        if re.search(r'authorization|access_token|refresh_token|@|%40|bearer|cb1_|example.invalid', request.url, re.I):
            errors.append('Private data in URL')
        if '/console-session/' in url.path:
            if not request.url.startswith(API+'/api/v1/auth/console-session/') or request.method != 'POST' or request.post_data:
                errors.append('Unexpected session request')
        if url.path.startswith('/api/v1/admin/payment/chatgpt-topup') and request.method != 'GET':
            errors.append('Customer attempted management action')
    page.context.on('request', check)
    def diagnostics(response):
        if response.status >= 400 and '/console-session/' in response.url:
            if response.status not in (401, 409):
                errors.append('Session HTTP ' + str(response.status) + ' on ' + urlsplit(response.url).path)
    page.context.on('response', diagnostics)
    return page, errors, logins


def console_login(page, user=1):
    page.goto(CONSOLE+'/dashboard', wait_until='domcontentloaded')
    page.wait_for_url(re.compile(re.escape(CONSOLE)+'/login.*'))
    page.locator('#email').fill(f'buyer{user}@example.invalid')
    page.locator('#password').fill(secrets.token_hex(16))
    page.locator('form button[type=submit]').click()
    page.wait_for_url(CONSOLE+'/dashboard',wait_until='domcontentloaded')
    expect(page.locator('aside')).to_have_count(1)


def main_login(page, user=1):
    visit(page, '/#account')
    expect(page.locator('.auth-modal')).to_be_visible()
    page.locator('.auth-modal input[type=email]').fill(f'buyer{user}@example.invalid')
    page.locator('.auth-modal input[type=password]').fill(secrets.token_hex(16))
    page.locator('.auth-modal .button-primary').last.click()
    expect(page.locator('.account-logout')).to_be_visible()
    expect(page.locator('.account-email')).to_contain_text(f'buyer{user}@')


def console_logout(page):
    page.locator('header button[aria-label="用户菜单"],header button[aria-label="User menu"]').first.click()
    page.locator('button.dropdown-item.text-red-600').click()
    page.wait_for_url(re.compile(re.escape(CONSOLE) + '/login.*'))


def assert_signed(page, user=1):
    # Verify a protected endpoint, without exposing any credentials to the runner.
    assert page.evaluate("""async () => {
        const consoleSite=location.port==='5175'
        const key=(consoleSite?'':'cheapbuddy_')+'auth_token'
        const r=await fetch('/api/v1/'+(consoleSite?'auth/me':'user/profile'), {
          headers:{Authorization:'Bearer '+localStorage.getItem(key)}
        })
        return r.ok ? (await r.json()).data.id : 0
    }""") == user


def nav(page, lang, width):
    if width < 1024:
        page.locator('header button[aria-label="切换菜单"],header button[aria-label="Toggle menu"]').first.click()
    scope = page.locator('aside')
    shop = scope.locator('a[href="'+BASE+'/topup/?lang='+lang+'"]')
    orders = scope.locator('a[href="'+BASE+'/topup/orders/?lang='+lang+'"]')
    expect(shop).to_have_text('订阅代充' if lang == 'zh' else 'Subscription top-up')
    expect(orders).to_have_text('代充订单' if lang == 'zh' else 'Top-up orders')
    expect(scope.locator('a[href="/orders"]')).to_be_visible()
    expect(scope.locator('a[href="/purchase"]')).to_be_visible()
    expect(scope.locator('a[href^="/admin"]')).to_have_count(0)
    assert shop.evaluate("a=>a.previousElementSibling.getAttribute('href')") == '/orders'
    assert orders.evaluate("a=>a.previousElementSibling.getAttribute('href')") == shop.get_attribute('href')
    return shop, orders


def round_trip(browser, lang, width):
    page, errors, logins = customer(browser, lang, width)
    try:
        console_login(page)
        assert_signed(page)
        shop,_ = nav(page,lang,width)
        expect(page.locator('main')).to_contain_text('37.00')
        expect(page.locator('.pointer-events-none.fixed .pointer-events-auto')).to_have_count(0)
        expect(shop).to_be_in_viewport(ratio=0.98)
        page.screenshot(path=EVIDENCE / f'console-{lang}-{width}.png', animations='disabled')
        shop.click()
        page.wait_for_url(BASE+'/topup/?lang='+lang,wait_until='networkidle')
        assert_signed(page)
        fit(page)
        expect(page.locator('.back-console')).to_be_visible()
        expect(page.locator('article.plan')).to_have_count(4)
        page.screenshot(path=EVIDENCE / f'from-console-{lang}-{width}.png')
        page.locator('.back-console').click()
        page.wait_for_url(CONSOLE+'/dashboard',wait_until='networkidle')
        _,orders=nav(page,lang,width)
        orders.click()
        page.wait_for_url(BASE+'/topup/orders/?lang='+lang,wait_until='networkidle')
        expect(page.locator('.history-heading')).to_be_visible()
        page.reload(wait_until='networkidle')
        expect(page.locator('.login-btn')).to_have_count(0)
        assert_signed(page)
        fit(page)
        screenshot(page, f'personal-orders-{lang}-{width}')
        assert len(page.context.pages)==1
        assert len(logins)==1
        assert len([c for c in page.context.cookies() if c['name']=='cb_test_customer' and c['httpOnly'] and c['sameSite']=='Strict'])==1
        assert not page.evaluate("document.cookie.includes('cb_test_customer')")
        visit(page,'/#account')
        expect(page.locator('.account-email')).to_contain_text('buyer1@')
        page.locator('.account-logout').click()
        page.wait_for_function("!localStorage.getItem('cb_pending_signout')")
        page.goto(CONSOLE+'/dashboard',wait_until='domcontentloaded')
        page.wait_for_url(re.compile(re.escape(CONSOLE)+'/login.*'))
        expect(page.locator('#email')).to_be_visible()
        assert_signed(page,0)
        assert not errors, errors
        print(lang,width,'console -> plans -> dashboard -> own orders -> signed out on main, one login OK',flush=True)
    finally:
        page.context.close()


def reverse(browser,lang,width):
    page, errors, logins = customer(browser, lang, width)
    try:
        main_login(page,2)
        second=page.context.new_page()
        second.goto(CONSOLE+'/dashboard',wait_until='networkidle')
        assert urlsplit(second.url).path == '/dashboard'
        assert_signed(second,2)
        second.reload(wait_until='networkidle')
        assert_signed(second,2)
        second.goto(CONSOLE+QUEUE, wait_until='networkidle')
        assert urlsplit(second.url).path == '/dashboard'
        expect(second.get_by_test_id('topup-queue')).to_have_count(0)
        assert second.evaluate("""async () => (await fetch('/api/v1/admin/payment/chatgpt-topup',{
          headers:{Authorization:'Bearer '+localStorage.auth_token}
        })).status""") == 403
        visit(page, '/topup/orders/?lang='+lang)
        expect(page.locator('.history-heading')).to_be_visible()
        second.bring_to_front()
        console_logout(second)
        page.bring_to_front()
        expect(page.locator('.login-btn')).to_be_visible(timeout=13000)
        expect(page.locator('.history-heading')).to_have_count(0)
        page.reload(wait_until='networkidle')
        expect(page.locator('.login-btn')).to_be_visible()
        assert_signed(page,0)
        assert len(logins)==1
        assert not errors, errors
        print(lang,width,'main -> direct console -> admin denied -> console logout in another tab OK',flush=True)
    finally:
        page.context.close()


def different_accounts(browser,lang):
    page, errors, logins = customer(browser, lang, 390)
    try:
        console_login(page,1)
        # Reproduce a distinct, pre-existing login from before SSO enrollment.
        visit(page,'/api-docs/')
        page.evaluate("""async () => {
            const reply = await fetch('/api/v1/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},
              body: JSON.stringify({email:'buyer2@example.invalid'})})
            const {data}=await reply.json()
            localStorage.setItem('cheapbuddy_auth_token',data.access_token)
            localStorage.setItem('cheapbuddy_refresh_token',data.refresh_token)
            localStorage.setItem('cheapbuddy_auth_user',JSON.stringify(data.user))
        }""")
        reads=[]
        page.on('request',lambda r: reads.append(1) if '/api/v1/payment/' in r.url else None)
        page.goto(BASE+'/topup/orders/?lang='+lang,wait_until='domcontentloaded')
        dialog=page.locator('[data-customer-conflict]')
        expect(dialog).to_be_visible()
        assert not reads
        assert_signed(page,2)
        screenshot(page, 'different-accounts-'+lang)
        dialog.locator('button').first.click()
        expect(page.locator('.history-heading')).to_be_visible()
        assert_signed(page,2)
        page.reload(wait_until='domcontentloaded')
        expect(dialog).to_be_visible()
        before = len(reads)
        path = API+'/api/v1/auth/console-session/resume'
        page.route(path, lambda route: route.abort(), times=1)
        dialog.locator('button').last.click()
        expect(dialog.locator('[role=alert]')).to_be_visible()
        expect(page.locator('.history-heading')).to_have_count(0)
        assert len(reads) == before
        assert_signed(page,2)
        dialog.locator('button').last.click()
        expect(page.locator('.history-heading')).to_be_visible()
        assert_signed(page,1)
        assert len(logins)==2
        assert not errors,errors
        print(lang,'account conflict before reading orders, explicit keep, failed switch and retry OK',flush=True)
    finally:
        page.context.close()


def signout_and_devices(browser):
    page, errors, logins = customer(browser, 'zh', 1280)
    other, other_errors, other_logins = customer(browser, 'en', 1280)
    try:
        main_login(page)
        console_login(other)
        linked = page.context.new_page()
        linked.goto(CONSOLE+'/dashboard', wait_until='networkidle')
        assert_signed(linked)
        assert_signed(other)
        page.bring_to_front()
        # Only drop the sign-out request. The normal local log-out must still finish.
        path = API+'/api/v1/auth/console-session/logout'
        page.route(path, lambda route: route.abort())
        with page.expect_event('requestfailed', predicate=lambda r: r.url == path):
            page.locator('.account-logout').click()
        page.wait_for_function("!localStorage.cheapbuddy_auth_token && !!localStorage.cb_pending_signout")
        page.unroute(path)
        page.evaluate("window.dispatchEvent(new Event('online'))")
        page.wait_for_function("!localStorage.cb_pending_signout")
        assert_signed(page, 0)
        assert_signed(linked, 0)
        linked.bring_to_front()
        linked.wait_for_url(re.compile(re.escape(CONSOLE)+'/login.*'),timeout=13000)
        other.reload(wait_until='networkidle')
        assert_signed(other)
        assert len(logins) == len(other_logins) == 1
        assert not errors and not other_errors, errors + other_errors
        print('interrupted logout -> retry, linked session revoked, independent device still signed in OK', flush=True)
    finally:
        page.context.close()
        other.context.close()


def stale_account(browser, lang):
    page, errors, logins = customer(browser, lang, 390)
    try:
        console_login(page)
        old = page.context.new_page()
        old.goto(BASE+'/topup/orders/?lang='+lang, wait_until='networkidle')
        assert_signed(old)
        old.close()
        console_logout(page)
        console_login(page, 2)
        assert_signed(page, 2)
        # The old origin was closed before sign-out. Its saved JWT is now invalid,
        # and the browser cookie belongs to someone else.
        reads = []
        page.on('request', lambda r: reads.append(1) if '/api/v1/payment/' in r.url else None)
        page.goto(BASE+'/topup/orders/?lang='+lang, wait_until='domcontentloaded')
        dialog = page.locator('[data-customer-conflict]')
        expect(dialog).to_be_visible()
        assert not reads
        expect(dialog.locator('button').first).to_have_text('保持未登录' if lang=='zh' else 'Stay signed out')
        if lang == 'zh':
            dialog.locator('button').first.click()
            expect(page.locator('.login-btn')).to_be_visible()
            page.reload(wait_until='networkidle')
            expect(page.locator('.login-btn')).to_be_visible()
            assert_signed(page, 0)
            assert not reads
        else:
            dialog.locator('button').last.click()
            expect(page.locator('.history-heading')).to_be_visible()
            assert_signed(page, 2)
        assert len(logins)==2
        assert not errors, errors
        print(lang, 'revoked local login and new account in another tab require an explicit choice OK', flush=True)
    finally:
        page.context.close()


if __name__ == '__main__':
    parser=ArgumentParser(description=__doc__)
    parser.add_argument('--browser',choices=['chrome','webkit'],default='chrome')
    args=parser.parse_args()
    EVIDENCE.mkdir(parents=True,exist_ok=True)
    with sync_playwright() as p:
        browser=p.chromium.launch(channel='chrome') if args.browser=='chrome' else p.webkit.launch()
        try:
            for language,size in [('zh',1440),('en',390),('zh',320),('en',1280)]:
                round_trip(browser,language,size)
            for language,size in [('zh',1440),('en',390)]:
                reverse(browser,language,size)
                different_accounts(browser,language)
                stale_account(browser,language)
            signout_and_devices(browser)
        finally:
            browser.close()
