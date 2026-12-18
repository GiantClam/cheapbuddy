"""Local-only paid order, one designated super admin, refund recording, inbox and SMTP tests.

Uses the opt-in TestChatGPTTopupLocalBrowser fixture, not a production account.
All test addresses and login responses are fictional. Never store SMTP data on disk.
"""
from argparse import ArgumentParser
from email import policy
from email.parser import BytesParser
from email.utils import parseaddr
from socketserver import StreamRequestHandler, ThreadingTCPServer
from threading import Thread
from urllib.parse import parse_qs, urlsplit
from uuid import uuid4
from urllib.request import Request, urlopen
import re

from playwright.sync_api import expect, sync_playwright
from verify_payments import (
    API, BASE, EVIDENCE, IDS, MARKER, NAMES, PRICES, STRIPE_STUB, TARGET, check_local, fit,
    gateway, isolated, review_target, screenshot, visit,
)

ADMIN = 'http://127.0.0.1:5175'
QUEUE = '/admin/orders/chatgpt-topup'
STAGES = ['waiting', 'processing', 'completed', 'refunded']
PRIVATE_NOTE = 'Only the operator can read this note'
REFUND_REASONS = {
    'zh-1440': ('other', '其他'), 'en-390': ('duplicate', 'Duplicate payment'),
    'zh-320': ('requested', '用户申请'), 'en-1280': ('unavailable', 'Unable to fulfill'),
}
LABELS = {
    'zh': ['已付款，待处理', '处理中', '已完成', '已退款（人工登记）'],
    'en': ['Paid, awaiting processing', 'In progress', 'Completed', 'Refund recorded'],
}


class Sink(ThreadingTCPServer):
    allow_reuse_address = True

    def __init__(self):
        self.captured = []
        super().__init__(('127.0.0.1', 18092), SMTP)

    def drain(self):
        with urlopen(Request(API + '/__test/mail', method='POST'), timeout=10) as response:
            assert response.status == 204

    def verify(self, ref, buyer, plan, lang, events):
        self.drain()
        self.drain()  # worker restart / no duplicate mail
        mails = [message for message in self.captured if ref in message.get_content()]
        assert len(mails) == len(events), (len(mails), len(events))
        for mail, event in zip(mails, events):
            assert parseaddr(mail['To'])[1] == f'buyer{buyer}@example.invalid'
            assert MARKER not in str(mail) and MARKER not in mail.get_content()
            assert MARKER not in mail['Subject']
            for private in (PRIVATE_NOTE, 'rf_browser_', '4Z7Q'):
                assert private not in str(mail) and private not in mail.get_content()
            assert 'ChatGPT ' + NAMES[plan] in mail.get_content()
            expected = LABELS[lang][STAGES.index(event)]
            assert expected in mail['Subject'] and expected in mail.get_content()


class SMTP(StreamRequestHandler):
    def handle(self):
        self.connection.settimeout(10)
        self.wfile.write(b'220 localhost test SMTP\r\n')
        while line := self.rfile.readline(4096):
            command = line.partition(b' ')[0].strip().upper()
            if command == b'EHLO':
                self.wfile.write(b'250-localhost\r\n250-AUTH PLAIN\r\n250 8BITMIME\r\n')
            elif command == b'AUTH':
                self.wfile.write(b'235 OK\r\n')
            elif command == b'RCPT' and b'@example.invalid>' not in line:
                self.wfile.write(b'550 Test recipients only\r\n')
            elif command == b'DATA':
                self.wfile.write(b'354 Send message\r\n')
                parser = BytesParser(policy=policy.default)
                raw = bytearray()
                while chunk := self.rfile.readline(65536):
                    if chunk == b'.\r\n':
                        break
                    raw.extend(chunk[1:] if chunk.startswith(b'..') else chunk)
                    assert len(raw) <= 512_000
                self.server.captured.append(parser.parsebytes(bytes(raw)))
                self.wfile.write(b'250 OK\r\n')
            elif command == b'QUIT':
                self.wfile.write(b'221 Bye\r\n')
                break
            else:
                self.wfile.write(b'250 OK\r\n')


def test_login(page, user, lang):
    admin = user in (3, 4)
    page.evaluate("""async ([id, admin, lang]) => {
        const { data } = await fetch('/api/v1/auth/login', {
            method:'POST', headers:{'Content-Type':'application/json'},
            body:JSON.stringify({email:'buyer'+id+'@example.invalid'})
        }).then(r=>r.json());
        if (data.user.id !== id) throw Error('Fixture user required');
        if (admin) {
            localStorage.setItem('auth_user',JSON.stringify(data.user));
            localStorage.setItem('sub2api_locale',lang);
            localStorage.setItem('admin_guide_'+id+'_admin_v4_interactive','true');
        }
        if (!admin) localStorage.setItem('cheapbuddy_auth_user',JSON.stringify(data.user));
        localStorage.setItem(admin?'refresh_token':'cheapbuddy_refresh_token',data.refresh_token);
        localStorage.setItem(admin?'auth_token':'cheapbuddy_auth_token',data.access_token);
    }""", [user, admin, lang])


def session(browser, user, lang, width):
    page, errors = isolated(browser, width, lang)
    page.set_default_timeout(8500)
    admin = user in (3, 4)
    if not admin:
        # Exercise the animated receipt here. The payment suite also covers reduced motion.
        page.emulate_media(reduced_motion='no-preference')
        page.add_init_script("""window.passEntries = 0;
            document.addEventListener('animationstart', event => {
                if (event.animationName === 'pass-arrive') window.passEntries++;
            });""")
        page.route('https://js.stripe.com/**', lambda r: r.fulfill(content_type='application/javascript', body=STRIPE_STUB))
    page.goto(ADMIN + '/login' if admin else BASE + '/topup/?lang=' + lang, wait_until='networkidle')
    test_login(page, user, lang)
    if user == 4:
        # A direct link must fail before the component asks for the work queue.
        paths = []
        page.on('request', lambda r: paths.append(urlsplit(r.url).path))
        page.goto(ADMIN + QUEUE, wait_until='networkidle')
        expect(page).to_have_url(ADMIN + '/admin/dashboard')
        expect(page.get_by_test_id('topup-queue')).to_have_count(0)
        prefix = '/api/v1/admin/payment/chatgpt-topup'
        assert prefix + '/access' in paths
        assert all(not p.startswith(prefix) or p == prefix + '/access' for p in paths)
        page.goto(ADMIN + '/admin/orders', wait_until='networkidle')
        expect(page.locator('aside a[href="/admin/orders"]')).to_have_count(1)
        expect(page.locator('aside a[href="' + QUEUE + '"]')).to_have_count(0)
    elif admin:
        page.goto(ADMIN + QUEUE, wait_until='networkidle')
        expect(page.get_by_test_id('topup-queue')).to_be_visible()
        if width > 1100:
            expect(page.locator('a[href="' + QUEUE + '"]')).to_be_visible()
    return page, errors


def check_pass(page, name):
    art = page.locator('.order-receipt .plan-pass')
    expect(art).to_be_visible()
    expect(art).to_have_attribute('aria-hidden', 'true')
    expect(art.locator('text').last).to_have_text(name)
    expect(art.locator('.pass-tip')).to_have_count(2)
    page.wait_for_function('window.passEntries > 0')
    assert page.evaluate('window.passEntries') == 1


def create(page, lang, width, plan):
    path = '/topup/checkout/?lang=' + lang + '&plan=' + IDS[plan]
    visit(page, path)
    review_target(page, lang, plan, width)
    check_pass(page, NAMES[plan])
    page.locator('.consent input').check()
    expect(page.locator('.place-order')).to_be_disabled()
    page.locator('.email-consent input').check()
    page.locator('.place-order').click()
    expect(page.locator('[data-status=PENDING]')).to_be_visible()
    check_pass(page, NAMES[plan])
    ref = page.locator('.order-ref b').inner_text()
    ident = parse_qs(urlsplit(page.url).query)['id'][0]
    check_local(page, cleared=True)
    # A second target cannot reuse or replace the first target.
    visit(page, path)
    page.locator('.target-form input').fill('other@example.invalid')
    page.locator('.target-verify').click()
    page.locator('.target-dialog .primary').click()
    page.locator('.email-consent input').check()
    page.locator('.consent input').check()
    page.locator('.place-order').click()
    expect(page.locator('.center-card')).to_contain_text('原单信息未修改' if lang == 'zh' else 'have not changed')
    visit(page, '/topup/orders/?lang=' + lang)
    expect(page.locator('.order-list li').filter(has_text=ref)).to_have_count(1)
    return ref, ident


def filter_orders(page, ref, stage=''):
    queue = page.get_by_test_id('topup-queue')
    queue.locator('input[type=search]').fill(ref)
    queue.locator('select').select_option(stage)
    with page.expect_response(lambda r: '/admin/payment/chatgpt-topup?' in r.url
                              and 'order_no=' + ref in r.url and (not stage or 'stage=' + stage in r.url)) as result:
        queue.locator('button[type=submit]').click()
    assert result.value.status == 200
    assert MARKER not in result.value.text()
    expect(queue.locator('[aria-busy]')).to_have_attribute('aria-busy', 'false')
    return queue.locator('.queue-row')


def layout(page):
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1')
    assert page.evaluate('''() => [...document.querySelectorAll(
        '.queue-row,.topup-detail,.modal-body,.modal-footer, .status-pill, .queue-row button'
    )].every(el => el.scrollWidth <= el.clientWidth + 2)''')


def capture(page, name):
    page.wait_for_timeout(300)
    page.screenshot(path=EVIDENCE / (name + '.png'))


def detail(page, ref, stage, plan, currency, shot=None):
    row = filter_orders(page, ref, stage)
    expect(row).to_have_count(1)
    expect(row).to_have_attribute('data-stage', stage)
    if currency == 'USD':
        expect(page.locator('.topup-queue h2')).to_contain_text('1 order')
        expect(page.locator('.topup-queue h2')).not_to_contain_text('1 orders')
    expect(row).to_contain_text('ChatGPT ' + NAMES[plan])
    expect(row.get_by_test_id('target-mask')).to_have_text('q***@e***')
    expect(page.locator('body')).not_to_contain_text(TARGET)
    layout(page)
    if shot:
        capture(page, 'queue-' + shot)
    row.locator('button').click()
    dialog = page.locator('[role=dialog]')
    expect(dialog.get_by_test_id('target-email')).to_have_text(TARGET)
    expect(dialog).to_contain_text(ref)
    expect(dialog).to_contain_text('ChatGPT ' + NAMES[plan])
    price = PRICES['zh' if currency == 'CNY' else 'en'][plan]
    total = re.escape(price.lstrip('¥$') + '.00')
    expect(dialog.locator('dl.summary dd').nth(1)).to_have_text(
        re.compile(r'^[^\d]*' + total + r'\s+' + currency + r'$'))
    check_local(page)
    layout(page)
    if shot:
        capture(page, 'operator-' + shot)
    return dialog


def transition(page, stage, stale=False, shot=None):
    dialog = page.locator('[role=dialog]')
    dialog.locator('[data-action=' + stage + ']').click()
    confirm = dialog.get_by_test_id('confirm')
    if stage == 'refunded':
        reference = 'rf_browser_' + uuid4().hex[:16] + '_4Z7Q'
        reason, label = REFUND_REASONS[shot]
        review = dialog.get_by_test_id('review-refund')
        expect(review).to_be_disabled()
        expect(confirm).to_have_count(0)
        ref = dialog.locator('#refund-ref')
        choices = dialog.locator('#refund-reason')
        expect(ref).to_have_value('')
        ref.fill('1234')
        choices.select_option('other')
        expect(review).to_be_disabled()
        ref.fill('  ' + reference + '  ')
        dialog.locator('#refund-note').fill('   ')
        expect(review).to_be_disabled()
        dialog.locator('#refund-note').fill(PRIVATE_NOTE)
        if reason != 'other':
            choices.select_option(reason)
            expect(dialog.locator('#refund-note')).to_have_count(0)
        expect(review).to_be_enabled()
        layout(page)
        capture(page, 'refund-input-' + shot)
        review.click()
        expect(dialog.get_by_test_id('refund-reference')).to_have_text(reference)
        expect(dialog.get_by_test_id('refund-category')).to_have_text(label)
        expect(confirm).to_be_disabled()
        dialog.locator('input[type=checkbox]').check()
        # Going back preserves the draft but invalidates the previous confirmation.
        dialog.locator('.modal-footer .btn-secondary').click()
        expect(ref).to_have_value('  ' + reference + '  ')
        review.click()
        expect(confirm).to_be_disabled()
        dialog.locator('input[type=checkbox]').check()
        capture(page, 'record-refund-' + shot)
    expect(dialog.get_by_test_id('confirm-action')).to_be_visible()
    expect(confirm).to_be_enabled()
    layout(page)
    with page.expect_response(lambda r: r.url.endswith('/actions')) as response:
        confirm.click()
    assert response.value.status == (409 if stale else 200), response.value.status
    payload = response.value.request.post_data_json
    if stage == 'refunded':
        proof = {'reference': reference, 'reason': reason, 'channel': 'alipay' if shot.startswith('zh') else 'stripe'}
        if reason == 'other':
            proof['note'] = PRIVATE_NOTE
        assert payload['refund'] == proof
    else:
        assert 'refund' not in payload
    expect(dialog).to_have_count(0)
    check_local(page, cleared=True)
    if stage == 'refunded':
        return reference


def inbox(page, ref, ident, events, lang, shot=None):
    # Simulate connectivity returning while the order history stays open.
    page.bring_to_front()
    page.evaluate('window.dispatchEvent(new Event("online"))')
    row = page.locator('.order-list li').filter(has_text=ref)
    expect(row.locator('.order-status')).to_have_attribute('data-stage', events[-1], timeout=12_000)
    expect(row.locator('.new-update')).to_be_visible()
    expect(row).not_to_contain_text('4Z7Q')
    expect(page.locator('.inbox-badge')).to_be_visible()
    page.reload(wait_until='networkidle')
    expect(row.locator('.new-update')).to_be_visible()
    fit(page)
    check_local(page, cleared=True)
    if shot:
        screenshot(page, 'new-update-' + shot)
    if events[-1] == 'processing':
        # Fail a read acknowledgement. The same revision must remain unread
        # on the server, and be acknowledged after a successful refresh.
        page.route('**/' + ident + '/read', lambda r: r.abort(), times=1)
        with page.expect_request(lambda r: r.url.endswith('/' + ident + '/read')):
            row.locator('a').click()
        expect(page.locator('.order-timeline li')).to_have_count(len(events))
        visit(page, '/topup/orders/?lang=' + lang)
        expect(row.locator('.new-update')).to_be_visible()
    with page.expect_response(lambda r: r.url.endswith('/' + ident + '/read')) as read:
        row.locator('a').click()
    assert read.value.status == 200
    assert read.value.request.post_data_json == {'revision': len(events)}
    expect(page.locator('.order-timeline li')).to_have_count(len(events))
    assert page.locator('.order-timeline li').evaluate_all('rows => rows.map(el => el.dataset.event)') == events
    expect(page.locator('.stage-message')).to_be_visible()
    if events[-1] == 'refunded':
        reason, label = REFUND_REASONS[shot]
        expect(page.locator('.refund-details dd').first).to_have_text(label)
        expect(page.locator('.refund-tail')).to_have_text('•••• 4Z7Q')
        for private in (PRIVATE_NOTE, 'rf_browser_'):
            expect(page.locator('body')).not_to_contain_text(private)
        page.reload(wait_until='networkidle')
        expect(page.locator('.refund-tail')).to_have_text('•••• 4Z7Q')
    else:
        expect(page.locator('.refund-details')).to_have_count(0)
    check_pass(page, page.locator('.order-receipt h2').inner_text())
    fit(page)
    check_local(page, cleared=True)
    if events[-1] == 'completed' and lang == 'zh':
        page.wait_for_load_state('networkidle')
        page.route('**/payment/chatgpt-topup/updates?*', lambda r: r.abort(), times=1)
        page.evaluate('window.dispatchEvent(new Event("online"))')
        alert = page.locator('.handoff [role=alert]')
        expect(alert).to_be_visible()
        expect(page.locator('.order-timeline li')).to_have_count(len(events))
        alert.locator('button').click()
        expect(alert).to_have_count(0)
    if shot:
        screenshot(page, events[-1] + '-' + shot)
    visit(page, '/topup/orders/?lang=' + lang)
    expect(row.locator('.order-status')).to_have_attribute('data-stage', events[-1])
    expect(row.locator('.new-update')).to_have_count(0)


def check_other_admin(browser, lang, ref, ident):
    page, errors = session(browser, 4, lang, 1440)
    try:
        result = page.evaluate("""async ([ref, id]) => {
            const headers = {Authorization: 'Bearer ' + localStorage.auth_token};
            const call = async (suffix,method='GET') => {
                const r = await fetch('/api/v1/admin/payment/' + suffix, {headers,method});
                const body = await r.json();
                if (JSON.stringify(body).includes(ref)) throw Error('unexpected order data');
                return [r.status, body.data];
            };
            const queue = 'chatgpt-topup';
            const [status, access] = await call(queue + '/access');
            const [listStatus, visible] = await call('orders?order_type=chatgpt_topup&keyword='+ref);
            return [status,access.allowed,listStatus,visible.total,
                (await call(queue))[0],(await call(queue+'/'+id))[0],
                (await call(queue+'/'+id+'/actions','POST'))[0],
                (await call('orders/'+id))[0]];
        }""", [ref, ident])
        assert result == [200, False, 200, 0, 403, 403, 403, 404], result
        assert not errors, errors
        print(lang, 'other admin cannot see the menu, route, queue, detail or actions, original menu intact', flush=True)
    finally:
        page.context.close()


def check_admin_tab_reset(first, second, lang):
    # Keep a real detail dialog open in the second tab as the first reauthenticates.
    second.evaluate("""window.addEventListener('storage', e => {
        if (e.key === 'auth_token') window.sameOperatorRefreshed = true
    })""")
    test_login(first, 3, lang)
    second.wait_for_function('window.sameOperatorRefreshed === true')
    expect(second.get_by_test_id('target-email')).to_be_visible()
    first.bring_to_front()
    if lang == 'zh':
        test_login(first, 4, lang)
        destination = ADMIN + '/admin/dashboard'
    else:
        first.locator('header button[aria-label="User menu"]').first.click()
        first.locator('button.dropdown-item.text-red-600').click()
        destination = re.compile(re.escape(ADMIN) + '/login.*')
    second.bring_to_front()
    expect(second).to_have_url(destination)
    expect(second.get_by_test_id('target-email')).to_have_count(0)
    expect(second.get_by_test_id('topup-queue')).to_have_count(0)
    expect(second.locator('body')).not_to_contain_text(TARGET)
    print(lang, 'same operator retained dialog, old order data cleared after',
          'account switch' if lang == 'zh' else 'logout', flush=True)


def run(browser, engine, lang, width, sink):
    buyer = 2 if lang == 'zh' else 1
    plan = IDS.index('pro500') if width > 1000 else IDS.index('pro100' if lang == 'zh' else 'pro200')
    currency = 'CNY' if lang == 'zh' else 'USD'
    shot = lang + '-' + str(width)
    print(engine, shot, IDS[plan], PRICES[lang][plan], 'starting', flush=True)
    user, eu = session(browser, buyer, lang, width)
    first, ea = session(browser, 3, lang, width)
    # Two tabs use the same authenticated operator to exercise stale forms.
    second = first.context.new_page()
    second.on('pageerror', lambda e: ea.append(str(e)[:140]))
    second.goto(ADMIN + QUEUE, wait_until='networkidle')
    expect(second.get_by_test_id('topup-queue')).to_be_visible()
    ref, ident = create(user, lang, width, plan)
    expect(filter_orders(first, ref)).to_have_count(0)
    sink.verify(ref, buyer, plan, lang, [])
    gateway(ref, 'paid')
    gateway(ref, 'paid')
    events = ['waiting']
    if width > 1000:
        check_other_admin(browser, lang, ref, ident)
    inbox(user, ref, ident, events, lang)
    sink.verify(ref, buyer, plan, lang, events)
    expect(filter_orders(first, ref, 'completed')).to_have_count(0)
    detail(first, ref, 'waiting', plan, currency, shot)
    print(engine, shot, 'consent, target conflict, unpaid exclusion, paid callback, masking, first notification OK', flush=True)
    operator = '经办人 #3' if lang == 'zh' else 'Operator #3'
    # Exercise all three legal refund edges across the browser matrix.
    complete = lang == 'zh' or width > 1000
    if complete or engine == 'webkit':
        detail(second, ref, 'waiting', plan, currency)
        transition(first, 'processing')
        transition(second, 'processing', stale=True)
        events.append('processing')
        inbox(user, ref, ident, events, lang)
        expect(filter_orders(first, ref, 'waiting')).to_have_count(0)
        if complete:
            detail(second, ref, 'processing', plan, currency)
            transition(second, 'completed')
            events.append('completed')
            inbox(user, ref, ident, events, lang, shot)
        dialog = detail(first, ref, events[-1], plan, currency)
        expect(dialog.locator('[data-event=processing]')).to_contain_text(operator)
        if complete:
            expect(dialog.locator('[data-event=completed]')).to_contain_text(operator)
    print(engine, shot, 'operator history, list persistence, read acknowledgements OK', flush=True)
    saved_ref = transition(first, 'refunded', shot=shot)
    events.append('refunded')
    final = detail(second, ref, 'refunded', plan, currency)
    expect(final.locator('[data-action]')).to_have_count(0)
    expect(final.locator('[data-event]')).to_have_count(len(events))
    # Reopen from a refreshed queue to verify durable, read-only history without transient toasts.
    second.reload(wait_until='networkidle')
    final = detail(second, ref, 'refunded', plan, currency)
    expect(final.locator('[data-event]')).to_have_count(len(events))
    expect(final.locator('[data-event=refunded]')).to_contain_text(operator)
    reason, label = REFUND_REASONS[shot]
    expect(final.get_by_test_id('refund-reference')).to_have_text(saved_ref)
    expect(final.get_by_test_id('refund-category')).to_have_text(label)
    if reason == 'other':
        expect(final.get_by_test_id('refund-private')).to_have_text(PRIVATE_NOTE)
    else:
        expect(final.get_by_test_id('refund-private')).to_have_count(0)
    capture(second, 'terminal-' + shot)
    if width > 1000:
        check_admin_tab_reset(first, second, lang)
    else:
        second.keyboard.press('Escape')
    expect(final).to_have_count(0)
    inbox(user, ref, ident, events, lang, shot)
    sink.verify(ref, buyer, plan, lang, events)
    assert not (eu or ea), (eu, ea)
    for page in (first, user):
        page.context.close()
    print(engine, shot, 'OK', ' -> '.join(events), len(events), 'ordered SMTP deliveries; no duplicates', flush=True)


if __name__ == '__main__':
    parser = ArgumentParser()
    parser.add_argument('--browser', choices=['chrome', 'webkit'], default='chrome')
    args = parser.parse_args()
    with sync_playwright() as p, Sink() as mailbox:
        Thread(target=mailbox.serve_forever, daemon=True).start()
        browser = p.chromium.launch(channel='chrome') if args.browser == 'chrome' else p.webkit.launch()
        try:
            mailbox.drain()
            for language, viewport in [('zh', 1440), ('en', 390), ('zh', 320), ('en', 1280)]:
                run(browser, args.browser, language, viewport, mailbox)
        finally:
            browser.close()
            mailbox.shutdown()
