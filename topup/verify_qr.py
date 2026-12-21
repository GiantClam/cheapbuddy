"""Exercise the Alipay order page against the loopback review fixture only."""
from argparse import ArgumentParser
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright

from verify_payments import EVIDENCE, IDS, PRICES, TARGET, fit, gateway, isolated, switch_language
from verify_review import HUB


def pending(page, plan='plus'):
    price = PRICES['zh'][IDS.index(plan)]
    page.goto(HUB + '/new?plan=' + plan, wait_until='domcontentloaded')
    page.locator('.target-form input').fill(TARGET)
    page.locator('.target-verify').click()
    page.locator('.target-dialog .primary').click()
    page.locator('.email-consent input').check()
    page.locator('.consent input').check()
    page.locator('.place-order').click()
    expect(page.locator('.alipay-qr svg')).to_be_visible()
    expect(page.locator('.alipay-qr strong')).to_have_text(price)
    expect(page.locator('.amount-total strong')).to_have_text(price)
    expect(page.locator('.test-code')).to_contain_text('不可付款')
    expect(page.locator('.alipay a')).to_have_count(0)
    expect(page.locator('[data-status=PENDING]')).to_be_visible()
    return page.locator('.order-ref b').inner_text()


def verify(browser, engine):
    page, errors = isolated(browser, 390, 'zh')
    created = []
    page.on('request', lambda r: created.append(True) if r.method == 'POST'
            and r.url == HUB + '/api/v1/payment/chatgpt-topup' else None)
    try:
        ref = pending(page, 'pro500')
        price = PRICES['zh'][IDS.index('pro500')]
        original = page.url
        order_id = parse_qs(urlsplit(original).query)['id'][0]
        checkout = HUB + '/api/v1/payment/chatgpt-topup/' + order_id + '/checkout'
        status = HUB + '/api/v1/payment/orders/' + order_id
        qr = page.locator('.alipay-qr svg')
        link = page.locator('.alipay a')
        for width in [320, 390, 731, 1440]:
            page.set_viewport_size({'width': width, 'height': 895})
            page.evaluate('window.scrollTo({top: 0, behavior: "instant"})')
            fit(page)
            size = qr.bounding_box()
            assert size['width'] >= 160 and abs(size['width'] - size['height']) < 1
            assert size['y'] > 0 and size['y'] + size['height'] < 785, size
            if width == 390:
                page.screenshot(path=EVIDENCE / f'qr-mobile-{engine}.png', full_page=True)
            qr.screenshot(path=EVIDENCE / f'code-{engine}-{width}.png')
        switch_language(page, 'en', HUB + '/topup/orders/?lang=en&id=' + order_id)
        expect(page.locator('.alipay-qr h2')).to_have_text('Scan with Alipay')
        expect(qr).to_be_visible()
        expect(page.locator('.alipay-qr strong')).to_have_text(price)
        expect(page.locator('.amount-total strong')).to_have_text(price)
        expect(page.locator('.order-ref b')).to_have_text(ref)
        expect(page.locator('.test-code')).to_contain_text('No payment')
        expect(link).to_have_count(0)

        def change_checkout(**changes):
            def respond(route):
                response = route.fetch()
                payload = response.json()
                data = payload['data']
                assert data['qr_code'].startswith('https://example.invalid/')
                assert urlsplit(data['pay_url']).hostname == '127.0.0.1'
                data.update(changes)
                route.fulfill(response=response, json=payload)
            page.route(checkout, respond, times=1)
            page.goto(original, wait_until='networkidle')

        for code in [None, 'invalid']:
            change_checkout(qr_code=code)
            expect(qr).to_have_count(0)
            expect(link).to_have_text('打开支付宝收银台')
            expect(link).to_have_attribute('rel', 'noopener noreferrer')
            assert len(page.context.pages) == 1 and page.url == original
        change_checkout(qr_code='', pay_url='')
        expect(page.locator('.live-cashier > .warning')).to_contain_text('暂时无法获取付款信息')
        expect(page.locator('.alipay')).to_have_count(0)
        for change in [dict(order_id=int(order_id)+1), dict(pay_amount=1), dict(status='PAID')]:
            change_checkout(**change)
            expect(page.locator('.live-cashier > .warning')).to_contain_text('付款入口暂不可用')
            expect(page.locator('.alipay')).to_have_count(0)
            expect(page.locator('[data-status=PENDING]')).to_be_visible()
        print(engine, 'QR sizes, language, dual response, missing/invalid code, unavailable and mismatched checkout OK', flush=True)

        page.reload(wait_until='networkidle')
        expect(qr).to_be_visible()
        # Two failures in succession must not stop the periodic check, even if
        # the browser never receives an online or visibility event.
        reads = []
        def interrupt(route):
            reads.append(True)
            route.abort()
        page.route(status, interrupt, times=2)
        alert = page.locator('.live-cashier > [role=alert]')
        expect(alert).to_be_visible(timeout=11000)
        expect(qr).to_have_count(0)
        expect(qr).to_be_visible(timeout=18000)
        assert len(reads) == 2 and len(created) == 1
        expect(page.locator('.order-ref b')).to_have_text(ref)
        page.route(status, interrupt, times=1)
        page.evaluate("window.dispatchEvent(new Event('online'))")
        expect(alert).to_be_visible(timeout=3000)
        expect(qr).to_have_count(0)
        page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
        expect(qr).to_be_visible(timeout=3000)
        assert page.url == original and len(created) == 1
        page.locator('.cancel-order').click()
        page.locator('.confirm-cancel').click()
        expect(page.locator('[data-status=CANCELLED]')).to_be_visible()
        expect(page.locator('.alipay, .remaining, .cancel-order')).to_have_count(0)
        print(engine, 'automatic recovery from consecutive failures, online, foreground and cancellation OK', flush=True)

        page.clock.install()
        expired_ref = pending(page)
        assert expired_ref != ref and len(created) == 2
        page.clock.fast_forward(24 * 60 * 1000)
        expect(page.locator('.live-cashier > p.warning')).to_contain_text('付款时间已到')
        expect(page.locator('.alipay, .remaining, .cancel-order, .detail-actions a')).to_have_count(0)
        gateway(expired_ref, 'expire')
        expect(page.locator('[data-status=EXPIRED]')).to_be_visible(timeout=14000)
        expect(page.locator('.alipay, .remaining, .cancel-order')).to_have_count(0)
        expect(page.locator('.detail-actions a')).to_be_visible()
        assert len(created) == 2 and not errors, errors
        print(engine, 'QR removed at the deadline, server closure before reorder OK', flush=True)
    finally:
        page.context.close()


if __name__ == '__main__':
    parser = ArgumentParser(description=__doc__)
    parser.add_argument('--browser', choices=['chrome', 'webkit'], default='chrome')
    args = parser.parse_args()
    with sync_playwright() as p:
        browser = p.chromium.launch(channel='chrome') if args.browser == 'chrome' else p.webkit.launch()
        try:
            verify(browser, args.browser)
        finally:
            browser.close()
