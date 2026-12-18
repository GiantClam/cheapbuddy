"""Walk the local acceptance hub from the console to a single super admin in one browser."""
from argparse import ArgumentParser
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from verify_manual import detail, filter_orders, transition
from verify_payments import EVIDENCE, IDS, PRICES, TARGET, check_emblem_face, check_local, fit, isolated

HUB = 'http://127.0.0.1:5184'
DASHBOARD = 'http://127.0.0.1:5187'
OPERATOR = 'http://127.0.0.1:5185'


def verify(browser, engine):
    customer, errors = isolated(browser, 1440, 'zh')
    context = customer.context
    context.set_default_timeout(12000)
    logins = []
    context.on('request', lambda r: logins.append(urlsplit(r.url).port)
               if r.url.endswith('/api/v1/auth/login') else None)
    try:
        hub, admin = context.new_page(), context.new_page()
        hub.goto(HUB + '/review')
        expect(hub.locator('h1')).to_have_text('订阅代充验收')
        expect(hub.locator('a[href="' + OPERATOR + '/start"]')).to_have_count(1)
        expect(hub.locator('a[href*=":5186"]')).to_have_count(0)
        expect(hub.locator('body')).not_to_contain_text('管理员甲')
        expect(hub.locator('body')).not_to_contain_text('管理员乙')
        customer.goto(DASHBOARD + '/start', wait_until='domcontentloaded')
        customer.wait_for_url(DASHBOARD + '/dashboard')
        nav = customer.locator('aside')
        expect(nav.locator('a[href^="/admin"]')).to_have_count(0)
        nav.get_by_role('link', name='订阅代充', exact=True).click()
        customer.wait_for_url(HUB + '/topup/?lang=zh')
        plan = IDS.index('pro500')
        customer.locator('article#pro500 button.btn').click()
        expect(customer.locator('.purchase strong')).to_have_text(PRICES['zh'][plan])
        customer.locator('.selected-plan a.btn.primary').click()
        expect(customer.locator('.target-form input')).to_be_visible()
        assert logins == [5187]
        customer.locator('.target-form input').fill(TARGET)
        customer.locator('.target-verify').click()
        expect(customer.locator('.target-dialog')).to_contain_text(TARGET)
        customer.locator('.target-dialog .primary').click()
        customer.locator('.email-consent input').check()
        customer.locator('.consent input').check()
        customer.locator('.place-order').click()
        expect(customer.locator('[data-status=PENDING]')).to_be_visible()
        expect(customer.locator('.alipay-qr svg')).to_be_visible()
        expect(customer.locator('.test-code')).to_contain_text('不可付款')
        expect(customer.locator('.alipay a')).to_have_count(0)
        expect(customer.locator('.alipay-qr strong')).to_have_text(PRICES['zh'][plan])
        expect(customer.locator('.amount-total strong')).to_have_text(PRICES['zh'][plan])
        expect(customer.locator('.remaining')).to_be_visible()
        fit(customer)
        customer.screenshot(path=EVIDENCE / ('local-qr-' + engine + '.png'), full_page=True)
        order_url = customer.url
        ref = customer.locator('.order-ref b').inner_text()
        check_local(customer, cleared=True)
        customer.locator('.back-console').click()
        customer.wait_for_url(DASHBOARD + '/dashboard')
        # The same buyer has both pending and paid top-ups. Neither belongs in
        # the regular order list, and the wallet still has its original balance.
        with customer.expect_response(lambda r: urlsplit(r.url).path == '/api/v1/payment/orders/my') as normal:
            nav.locator('a.sidebar-link[href="/orders"]').click()
        customer.wait_for_url(DASHBOARD + '/orders', wait_until='domcontentloaded')
        assert normal.value.status == 200 and normal.value.json()['data']['items'] == []
        expect(customer.locator('main')).not_to_contain_text(ref)
        with customer.expect_response(lambda r: urlsplit(r.url).path == '/api/v1/payment/checkout-info') as checkout:
            nav.locator('a.sidebar-link[href="/purchase"]').click()
        customer.wait_for_url(DASHBOARD + '/purchase', wait_until='domcontentloaded')
        assert checkout.value.status == 200
        expect(customer.locator('main')).to_contain_text('37.00')
        nav.locator('a.sidebar-link[href="/dashboard"]').click()
        customer.wait_for_url(DASHBOARD + '/dashboard', wait_until='domcontentloaded')
        print(engine, 'original orders and purchase routes, separate records and wallet balance OK', flush=True)
        nav.get_by_role('link', name='代充订单', exact=True).click()
        row = customer.locator('.order-list li').filter(has_text=ref)
        expect(row).to_have_count(1)
        customer.emulate_media(reduced_motion='no-preference')
        for i, tier in enumerate(IDS):
            emblem = customer.locator('.order-list a[data-plan=' + tier + '] .plan-emblem').first
            check_emblem_face(emblem, i)
            assert emblem.evaluate("el => !el.getAnimations({subtree:true}).length")
        for width in (320, 390, 731, 1440):
            customer.set_viewport_size({'width': width, 'height': 895})
            expect(row.locator('.plan-emblem')).to_be_visible()
            fit(customer)
        customer.emulate_media(reduced_motion='reduce')
        admin.goto(OPERATOR + '/start', wait_until='domcontentloaded')
        expect(admin.get_by_test_id('topup-queue')).to_be_visible()
        expect(filter_orders(admin, ref)).to_have_count(0)
        row.locator('a').click()
        expect(customer).to_have_url(order_url)
        expect(customer.locator('.alipay-qr svg')).to_be_visible()
        expect(customer.locator('.pass-title .plan-pass')).to_be_visible()
        expect(customer.locator('.plan-emblem')).to_have_count(0)
        customer.bring_to_front()
        customer.evaluate('window.stillOnOrder = true')
        pages = len(context.pages)
        hub.reload()
        pending = hub.locator('form[action="/pay/' + ref + '"]')
        expect(pending).to_contain_text('Pro 500 · CNY 3,200.00')
        pending.locator('button').click()
        expect(hub.locator('form[action="/pay/' + ref + '"]')).to_have_count(0)
        # No buyer action, navigation, new tab or manual verification is needed.
        expect(customer.locator('[data-status=PAID]')).to_be_visible(timeout=14000)
        expect(customer.locator('.order-timeline [data-event=waiting]')).to_be_visible()
        expect(customer.locator('.alipay, .remaining, .cancel-order, .check-payment')).to_have_count(0)
        expect(customer.locator('.order-ref b')).to_have_text(ref)
        assert customer.url == order_url and customer.evaluate('window.stillOnOrder === true')
        assert len(context.pages) == pages
        customer.screenshot(path=EVIDENCE / ('local-qr-paid-' + engine + '.png'), full_page=True)
        print(engine, 'Pro 500 inline QR, automatic paid status and waiting progress on the same page OK', flush=True)
        customer.locator('.orders-nav').click()
        expect(row.locator('.order-status')).to_have_attribute('data-status', 'PAID')
        detail(admin, ref, 'waiting', plan, 'CNY')
        transition(admin, 'processing')
        detail(admin, ref, 'processing', plan, 'CNY')
        transition(admin, 'completed')
        done = detail(admin, ref, 'completed', plan, 'CNY')
        for stage in ['processing', 'completed']:
            expect(done.locator('[data-event=' + stage + ']')).to_contain_text('经办人 #3')
        admin.keyboard.press('Escape')
        print(engine, 'console -> one sign-in -> checkout -> simulated payment -> one super admin OK', flush=True)
        customer.bring_to_front()
        customer.reload(wait_until='networkidle')
        expect(row.locator('.order-status')).to_have_attribute('data-stage', 'completed')
        expect(row.locator('.new-update')).to_be_visible()
        customer.screenshot(path=EVIDENCE / ('order-badges-' + engine + '.png'), full_page=True)
        with customer.expect_response(lambda r: r.url.endswith('/read')) as ack:
            row.locator('a').click()
        assert ack.value.status == 200
        timeline = customer.locator('.order-timeline li')
        expect(timeline).to_have_count(3)
        assert timeline.evaluate_all('rows=>rows.map(el=>el.dataset.event)') == ['waiting', 'processing', 'completed']
        expect(customer.locator('body')).not_to_contain_text(TARGET)
        customer.screenshot(path=EVIDENCE / ('local-review-' + engine + '.png'))
        hub.reload()
        expect(hub.locator('li').filter(has_text=ref)).to_have_count(3)
        expect(hub.locator('body')).not_to_contain_text(TARGET)
        customer.goto(HUB + '/#account')
        customer.locator('.account-logout').click()
        customer.wait_for_function("!localStorage.cb_pending_signout && !localStorage.cheapbuddy_auth_token")
        customer.goto(DASHBOARD + '/dashboard', wait_until='domcontentloaded')
        expect(customer.locator('#email')).to_be_visible()
        admin.bring_to_front()
        admin.reload(wait_until='networkidle')
        expect(filter_orders(admin, ref, 'completed')).to_have_count(1)
        assert logins == [5187, 5185]
        assert not errors, errors
        print(engine, 'three notifications, read, local mail and admin isolation after customer logout OK', flush=True)
    finally:
        context.close()


def verify_refund_preview(browser, engine):
    customer, errors = isolated(browser, 1440, 'zh')
    try:
        customer.goto(HUB + '/review')
        sample = customer.get_by_role('link', name='查看 Pro 500 退款样单')
        link = sample.get_attribute('href')
        assert link.startswith('/start?order=')
        customer.goto(HUB + link, wait_until='domcontentloaded')
        expect(customer.locator('.refund-tail')).to_have_text('•••• 4Z7Q')
        expect(customer.locator('.refund-details')).to_contain_text('其他')
        ref = customer.locator('.order-ref b').inner_text()
        expect(customer.locator('.amount-total strong')).to_have_text(PRICES['zh'][IDS.index('pro500')])
        expect(customer.locator('.order-timeline li')).to_have_count(4)
        expect(customer.locator('body')).not_to_contain_text('LOCAL-RF-')
        expect(customer.locator('body')).not_to_contain_text('本机示例')
        customer.screenshot(path=EVIDENCE / ('sample-customer-' + engine + '.png'), full_page=True)

        admin = customer.context.new_page()
        admin.goto(OPERATOR + '/start', wait_until='domcontentloaded')
        row = filter_orders(admin, ref, 'refunded')
        expect(row).to_have_count(1)
        expect(row.get_by_test_id('target-mask')).to_have_text('p***@e***')
        expect(row).not_to_contain_text('4Z7Q')
        row.locator('button').click()
        dialog = admin.get_by_role('dialog')
        expect(dialog).to_contain_text(ref)
        expect(dialog.get_by_test_id('target-email')).to_have_text('pro500@example.invalid')
        expect(dialog.get_by_test_id('refund-reference')).to_have_text('LOCAL-RF-' + ref[-8:] + '-4Z7Q')
        expect(dialog.get_by_test_id('refund-category')).to_have_text('其他')
        expect(dialog.get_by_test_id('refund-private')).to_contain_text('本机示例')
        expect(dialog.locator('[data-action]')).to_have_count(0)
        admin.screenshot(path=EVIDENCE / ('sample-operator-' + engine + '.png'))
        assert not errors, errors
        print(engine, 'Pro 500 sample linked to the same order, masked buyer and full operator details OK', flush=True)
    finally:
        customer.context.close()


def verify_stripe_preview(browser, engine):
    customer, errors = isolated(browser, 390, 'en')
    try:
        customer.goto(HUB + '/new?lang=en&plan=pro500', wait_until='domcontentloaded')
        customer.wait_for_url(HUB + '/topup/checkout/?lang=en&plan=pro500')
        expect(customer.locator('.amount-total strong')).to_have_text(PRICES['en'][IDS.index('pro500')])
        customer.locator('.target-form input').fill(TARGET)
        customer.locator('.target-verify').click()
        customer.locator('.target-dialog .primary').click()
        customer.locator('.email-consent input').check()
        customer.locator('.consent input').check()
        customer.locator('.place-order').click()
        expect(customer.locator('[data-status=PENDING]')).to_be_visible()
        ref = customer.locator('.order-ref b').inner_text()
        customer.locator('.stripe-open button').click()
        expect(customer.locator('.stripe-element')).to_contain_text('Simulated only, no charge')
        expect(customer.locator('.stripe-form input, .stripe-form iframe, .alipay')).to_have_count(0)
        customer.screenshot(path=EVIDENCE / ('local-stripe-' + engine + '.png'), full_page=True)
        customer.locator('.stripe-form button[type=submit]').click()
        expect(customer.locator('[data-status=PAID]')).to_be_visible(timeout=11000)
        expect(customer.locator('.order-ref b')).to_have_text(ref)
        expect(customer.locator('.amount-total strong')).to_have_text(PRICES['en'][IDS.index('pro500')])
        expect(customer.locator('.handoff [data-event=waiting]')).to_be_visible()
        assert not errors, errors
        print(engine, 'Pro 500 local Stripe preview, no card form, paid callback and waiting progress OK', flush=True)
    finally:
        customer.context.close()


if __name__ == '__main__':
    parser = ArgumentParser(description=__doc__)
    parser.add_argument('--browser', choices=['chrome', 'webkit'], default='chrome')
    args = parser.parse_args()
    with sync_playwright() as p:
        browser = p.chromium.launch(channel='chrome') if args.browser == 'chrome' else p.webkit.launch()
        try:
            verify(browser, args.browser)
            verify_stripe_preview(browser, args.browser)
            verify_refund_preview(browser, args.browser)
        finally:
            browser.close()
