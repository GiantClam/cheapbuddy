"""Exercise refund mistakes, lost confirmation, and legacy rendering on local test data only."""
from argparse import ArgumentParser
from threading import Thread
from urllib.parse import urlsplit
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright
from verify_manual import Sink, capture, create, detail, layout, session
from verify_payments import IDS, gateway, visit


def review(dialog, reference):
    dialog.locator('#refund-ref').fill(reference)
    dialog.locator('#refund-reason').select_option('requested')
    dialog.get_by_test_id('review-refund').click()
    expect(dialog.get_by_test_id('refund-reference')).to_have_text(reference)
    dialog.locator('input[type=checkbox]').check()


def run(browser, engine, sink):
    user, user_errors = session(browser, 2, 'zh', 1440)
    admin, errors = session(browser, 3, 'zh', 1440)
    plan = IDS.index('plus')
    first = 'rf_case_' + uuid4().hex + '_A901'
    replacement = 'rf_case_' + uuid4().hex + '_Z210'
    for index in range(2):
        ref, ident = create(user, 'zh', 1440, plan)
        gateway(ref, 'paid')
        sink.verify(ref, 2, plan, 'zh', ['waiting'])
        dlg = detail(admin, ref, 'waiting', plan, 'CNY')
        submit = dlg.get_by_test_id('confirm')
        endpoint = '/api/v1/admin/payment/chatgpt-topup/' + ident + '/actions'
        dlg.locator('[data-action=refunded]').click()
        review(dlg, first)
        if index == 0:
            # Cancelling an attested but unsubmitted refund must clear the draft.
            admin.keyboard.press('Escape')
            expect(dlg).to_have_count(0)
            dlg = detail(admin, ref, 'waiting', plan, 'CNY')
            dlg.locator('[data-action=refunded]').click()
            expect(dlg.locator('#refund-ref')).to_have_value('')
            expect(dlg.locator('#refund-reason')).to_have_value('')
            review(dlg, first)
            with admin.expect_response(lambda r: r.url.endswith(endpoint)) as res:
                submit.click()
            assert res.value.status == 200
        else:
            with admin.expect_response(lambda r: r.url.endswith(endpoint)) as res:
                submit.click()
            assert res.value.status == 409
            assert res.value.json()['reason'] == 'TOPUP_REFUND_DUPLICATE'
            expect(dlg.locator('[role=alert]')).to_contain_text('已登记')
            expect(dlg.locator('#refund-ref')).to_have_value(first)
            expect(submit).to_have_count(0)
            layout(admin)
            capture(admin, 'duplicate-' + engine)
            sink.verify(ref, 2, plan, 'zh', ['waiting'])
            # Read independently while the operator still has the failed form.
            visit(user, '/topup/orders/?lang=zh&id=' + ident)
            expect(user.locator('.order-timeline li')).to_have_count(1)
            expect(user.locator('.refund-details')).to_have_count(0)
            review(dlg, replacement)
            attempts = []

            def lose_response(route):
                upstream = route.fetch()
                attempts.append(upstream.status)
                route.abort('failed')

            admin.route('**' + endpoint, lose_response, times=1)
            submit.click()
            expect(dlg).to_have_count(0)
            assert attempts == [200]
        expect(dlg).to_have_count(0)
        terminal = detail(admin, ref, 'refunded', plan, 'CNY')
        expected_ref = replacement if index else first
        expect(terminal.get_by_test_id('refund-reference')).to_have_text(expected_ref)
        expect(terminal.locator('[data-event=refunded]')).to_have_count(1)
        expect(terminal.locator('[data-action]')).to_have_count(0)
        admin.keyboard.press('Escape')
        expect(terminal).to_have_count(0)
        sink.verify(ref, 2, plan, 'zh', ['waiting', 'refunded'])
        visit(user, '/topup/orders/?lang=zh&id=' + ident)
        expect(user.locator('.refund-tail')).to_have_text('•••• ' + expected_ref[-4:])
        expect(user.locator('.order-timeline li')).to_have_count(2)
        expect(user.locator('body')).not_to_contain_text(expected_ref)

    # The database migration is covered by TestChatGPTTopupLegacyRefund. Reproduce
    # its credential-free payload here without modifying the underlying order.
    def legacy_response(route):
        response = route.fetch()
        body = response.json()
        value = body['data']
        if 'items' in value:
            value = value['items'][ident]
        value.pop('refund')
        route.fulfill(response=response, json=body)

    user.route('**/chatgpt-topup/updates?ids=' + ident + '&detail=1', legacy_response)
    user.reload(wait_until='networkidle')
    expect(user.locator('.refund-details dd')).to_have_text(['未记录', '未记录'])
    expect(user.locator('.order-timeline li')).to_have_count(2)
    capture(user, 'legacy-user-' + engine)
    admin.route(lambda u: urlsplit(u).path == '/api/v1/admin/payment/chatgpt-topup/' + ident, legacy_response)
    old = detail(admin, ref, 'refunded', plan, 'CNY')
    expect(old.get_by_test_id('refund-record').locator('dd')).to_have_text(['未记录', '未记录'])
    expect(old.locator('[data-action]')).to_have_count(0)
    capture(admin, 'legacy-admin-' + engine)
    assert not errors and not user_errors, (errors, user_errors)
    print(engine, 'cancel, duplicate refusal, correction, lost reply, one refund event and email, legacy rendering OK')


if __name__ == '__main__':
    parser = ArgumentParser()
    parser.add_argument('--browser', choices=['chrome', 'webkit'], default='chrome')
    args = parser.parse_args()
    with sync_playwright() as p, Sink() as mailbox:
        Thread(target=mailbox.serve_forever, daemon=True).start()
        browser = p.chromium.launch(channel='chrome') if args.browser == 'chrome' else p.webkit.launch()
        try:
            mailbox.drain()
            run(browser, args.browser, mailbox)
        finally:
            browser.close()
            mailbox.shutdown()
