"""Run against the local Go top-up test fixture and Vite. Never points at a live provider."""
from argparse import ArgumentParser
from base64 import b64encode
from pathlib import Path
from urllib.parse import urlsplit, parse_qs, unquote
import secrets
from urllib.request import Request, urlopen
import re
from playwright.sync_api import sync_playwright, expect

BASE = 'http://127.0.0.1:5174'
API = 'http://127.0.0.1:18082'
EVIDENCE = Path(__file__).resolve().parents[1] / 'test-results/topup/manual'
EVIDENCE.mkdir(parents=True, exist_ok=True)
PRICES = {'zh': ['¥139', '¥640', '¥1,300', '¥3,200'], 'en': ['$21', '$95', '$194', '$477']}
IDS = ['plus', 'pro100', 'pro200', 'pro500']
NAMES = ['Plus', 'Pro 100', 'Pro 200', 'Pro 500']
EMBLEMS = ['Plus', '5x', '20x', '50x']

def check_emblem_face(emblem, index):
    expect(emblem).to_be_visible()
    expect(emblem.locator('text')).to_have_text(EMBLEMS[index])
    # WebKit can paint a backing layer over the SVG even when the text exists.
    # Sample the lit lettering inside the rim from the actual browser screenshot.
    png = b64encode(emblem.screenshot()).decode('ascii')
    lit = emblem.evaluate("""async (el, png) => {
        const image = new Image();
        image.src = 'data:image/png;base64,' + png;
        await image.decode();
        const ctx = document.createElement('canvas').getContext('2d');
        ctx.drawImage(image, 0, 0, 100, 100);
        const pixels = ctx.getImageData(32, 42, 36, 16).data;
        let count = 0;
        for (let i = 0; i < pixels.length; i += 4) {
            if (Math.min(pixels[i], pixels[i+1], pixels[i+2]) > 170) count++;
        }
        return count;
    }""", png)
    assert lit > 24, (EMBLEMS[index], 'Badge lettering obscured', lit)

def visit(page, path):
    page.goto(BASE + path, wait_until='networkidle')

def screenshot(page, name):
    previous = page.evaluate('window.scrollY')
    page.evaluate('window.scrollTo({top:0,behavior:"instant"})')
    page.screenshot(path=EVIDENCE / (name + '.png'), full_page=True)
    page.evaluate('top => window.scrollTo({top,behavior:"instant"})', previous)

def fit(page):
    expect(page.locator('body')).not_to_contain_text(re.compile(r'微信(?:支付|付款)|WeChat Pay', re.I))
    assert page.evaluate('''() => document.documentElement.scrollWidth <= innerWidth + 1''')
    # The desktop menu has an absolute hover target outside the navigation row.
    overflow = page.evaluate('''() => [...document.querySelectorAll("header .nav-wrap,.plan,.btn,.price,.selected-plan,.tiers label,td,th,main p,main dd,.target-summary,.target-dialog,main footer,footer.home-footer")].filter(el => el.clientWidth && el.scrollWidth > el.clientWidth+2).map(el=>[el.tagName,el.className,el.scrollWidth,el.clientWidth])''')
    assert not overflow, overflow

def check_site_layout(page, lang, *, home=False):
    header = page.locator('header.topbar')
    nav = page.locator('header.topbar .nav-links')
    footer = page.locator('footer.home-footer')
    expect(page.locator('html')).to_have_attribute('lang', 'zh-CN' if lang == 'zh' else 'en')
    expect(header.locator('.language-switch button[aria-pressed=true]')).to_have_text('中文' if lang == 'zh' else 'EN')
    expect(header.locator('.language-switch button[aria-pressed=false]')).to_be_visible()
    assert nav.evaluate('''el => [...el.children].every(item => {
        const rect = item.getBoundingClientRect();
        return !rect.width || (rect.left >= 0 && rect.right <= innerWidth + 1);
    })''')
    for region in (header, footer):
        expect(region.locator('.logo')).to_be_visible()
        expect(region.locator('.logo')).to_have_attribute('href', '#top' if home else '/')
    prefix = '' if home else '/'
    for links in (nav, footer.locator('.footer-links')):
        for href in (prefix + '#models', prefix + '#guide', '/blog', '/api-docs', '/comfyui', '/hypit'):
            expect(links.locator(f'a[href="{href}"]')).to_have_count(1)
    for section in ('how', 'pricing'):
        expect(nav.locator(f'a[href="{prefix}#{section}"]')).to_have_count(1)
    expect(footer.locator('.footer-contact')).to_be_visible()
    expect(footer.locator('.footer-copy')).to_contain_text('CheapBuddy')
    expect(footer.get_by_role('navigation')).to_have_count(2)
    expect(footer.get_by_role('button', name='服务状态：正常' if lang == 'zh' else 'Service status: operational')).to_be_visible()
    # The status, credits and short navigation labels should each fit on a line.
    wrapped = footer.locator('nav a, .footer-meta span, .footer-meta button').evaluate_all('''items => items
        .filter(el => {
            const range = document.createRange();
            range.selectNodeContents(el);
            return range.getBoundingClientRect().height > 1.5 * parseFloat(getComputedStyle(el).lineHeight);
        })
        .map(el => el.textContent)''')
    assert not wrapped, wrapped
    expect(page.locator('a[href*="/topup/demo/"]')).to_have_count(0)
    expect(page.locator('body')).not_to_contain_text(re.compile(r'模拟体验|体验模拟支付|try the demo', re.I))
    entry = nav.locator('a[href^="/topup/"]')
    expect(entry).to_have_attribute('href', '/topup/?lang=' + lang)
    expect(entry).to_have_text('订阅代充' if lang == 'zh' else 'Subscriptions')
    if not home:
        expect(entry).to_have_attribute('aria-current', 'page')
    return entry

def switch_language(page, lang, expected_url):
    page.locator('header.topbar .language-switch button[aria-pressed=false]').click()
    expect(page).to_have_url(expected_url)
    check_site_layout(page, lang)

def isolated(browser, width, lang):
    context = browser.new_context(viewport={'width': width, 'height': 895}, locale='zh-CN' if lang == 'zh' else 'en-US',
                                  has_touch=width < 500, service_workers='block', reduced_motion='reduce')
    errors = []
    def protect(route):
        url = urlsplit(route.request.url)
        if url.hostname not in ['127.0.0.1', 'localhost']:
            if route.request.frame.url.startswith(BASE + '/topup/'):
                errors.append('External request to ' + (url.hostname or 'unknown'))
            route.abort()
        else:
            route.continue_()
    context.route('**/*', protect)
    page = context.new_page()
    # Only log the response status for unexpected quote failures, never input or headers.
    def quote_status(response):
        if urlsplit(response.url).path == '/api/v1/payment/public/chatgpt-topup' and response.status != 200:
            print('Local quote HTTP status', response.status, lang, width, flush=True)
    page.on('response', quote_status)
    page.on('pageerror', lambda e: errors.append(str(e)[:140]))
    return page, errors

def store(browser, width, lang, engine):
    page, errors = isolated(browser, width, lang)
    sent = []
    def guest_request(r):
        if r.url == API + '/api/v1/auth/console-session/resume':
            # A guest can check for a linked login, never send account data or place an order.
            assert r.method == 'POST' and not r.post_data and 'authorization' not in r.headers
            return
        sent.append((r.method, urlsplit(r.url).path))
    page.on('request', guest_request)
    visit(page, '/topup/?lang=' + lang)
    expect(page.locator('.starting-price')).to_contain_text(PRICES[lang][0])
    check_site_layout(page, lang)
    assert page.evaluate('window.scrollY') == 0
    expect(page.locator('h1')).to_have_text('GPT-6.3 Astra')
    expect(page.locator('.hero')).not_to_contain_text('Skydive')
    expect(page.locator('.hero-actions .primary')).to_have_attribute('href', '#plans')
    expect(page.locator('.plan-grid, .selected-plan, .purchase, #compare, #steps, #faq')).to_have_count(6)
    expect(page.locator('.pro-picker, .tiers, nav a[href*="/topup/pro/"]')).to_have_count(0)
    expect(page.locator('article.plan')).to_have_count(4)
    expect(page.locator('article.plan .tier-tag')).to_have_text(['5x', '20x', '50x'])
    expect(page.locator('article.plan .price b')).to_have_text(PRICES[lang])
    if width > 1100:
        assert len({c.bounding_box()['y'] for c in page.locator('article.plan').all()}) == 1
    fit(page)
    if engine == 'chrome' and width in [1440, 390]:
        screenshot(page, 'plans-' + lang + '-' + str(width))
    for index, ident in enumerate(IDS):
        card = page.locator('article#'+ident)
        button = card.locator('button.btn').first
        if width > 1100:
            color = 'b => getComputedStyle(b).backgroundColor'
            page.mouse.move(1, 1)
            button.blur()
            default = button.evaluate(color)
            button.hover()
            hover = button.evaluate(color)
            assert hover != default
            page.mouse.move(1, 1)
            assert button.evaluate(color) == default
            page.keyboard.press('Tab')
            button.focus()
            assert button.evaluate(color) == hover
        button.click()
        expect(button).to_have_attribute('aria-pressed', 'true')
        expect(page.locator('article.plan button[aria-pressed=true]')).to_have_count(1)
        price = PRICES[lang][index]
        expect(card.locator('.price')).to_contain_text(price)
        expect(page.locator('.selected-plan strong').last).to_have_text(price)
        expect(page.locator('.plan-example')).to_have_attribute('data-plan', ident)
        expect(page.locator('thead th[data-selected=true]')).to_have_attribute('data-plan', ident)
        expect(page.locator('.selected-plan .plan-emblem text')).to_have_text(EMBLEMS[index])
        assert not page.locator('.selected-plan .plan-emblem').evaluate("el => el.getAnimations({subtree:true}).length")
        expect(page.locator('.purchase a')).to_have_attribute('href', '/topup/checkout/?lang='+lang+'&plan='+ident)
        fit(page)
    for index, option in enumerate(page.locator('button.alternative').all()):
        option.click()
        expect(page.locator('dialog[open] a')).to_have_count(1)
        if index:
            page.locator('dialog[open] .btn').click()
            expect(page.locator('dialog[open] img')).to_be_visible()
        page.keyboard.press('Escape')
    page.locator('.faq summary').first.click()
    expect(page.locator('details[open] p')).to_be_visible()
    questions = page.locator('.faq summary').all_inner_texts()
    assert len(questions) == len(set(questions)) and len(questions) >= 10
    page.locator('.hero-actions a[href="#compare"]').click()
    page.wait_for_url(BASE + '/topup/?lang='+lang+'#compare')
    expect(page.locator('.selected-plan')).to_have_attribute('data-plan', 'pro500')
    expect(page.locator('.use-grid article')).to_have_count(4)
    expect(page.locator('.comparison tbody tr:first-child td')).to_have_text(PRICES[lang])
    expect(page.locator('.comparison thead small')).to_have_text(['5x', '20x', '50x'])
    expect(page.locator('.comparison tr').filter(has_text='Skydive').locator('td')).to_have_text(
        ['暂不支持', '默认速度', '默认速度', '默认及 Fastest'] if lang == 'zh' else
        ['Not included', 'Default', 'Default', 'Default and Fastest'])
    expect(page.locator('.benefit-notes')).to_contain_text('macOS 26')
    expect(page.locator('.benefit-notes')).to_contain_text('欧洲经济区、英国和瑞士' if lang == 'zh' else 'EEA, UK and Switzerland')
    expect(page.locator('.benefit-notes a')).to_have_count(3)
    other = 'en' if lang == 'zh' else 'zh'
    switch_language(page, other, BASE + '/topup/?lang=' + other + '&plan=pro500#compare')
    expect(page.locator('.selected-plan')).to_have_attribute('data-plan', 'pro500')
    expect(page.locator('.purchase strong')).to_have_text(PRICES[other][3])
    expect(page.locator('.purchase a')).to_have_attribute('href', '/topup/checkout/?lang=' + other + '&plan=pro500')
    visit(page, '/topup/pro/?lang='+lang+'#choose')
    expect(page).to_have_url(BASE + '/topup/?lang='+lang+'#pro100')
    expect(page.locator('#pro100 button')).to_have_attribute('aria-pressed','true')
    if engine == 'chrome' and width in [1440, 390]:
        screenshot(page, 'combined-'+lang+'-'+str(width))
    for index, ident in enumerate(IDS[1:]):
        page.locator('#'+ident+' button').press('Enter')
        expect(page.locator('.selected-plan')).to_have_attribute('data-plan', ident)
        expect(page.locator('.purchase a')).to_have_attribute('href', '/topup/checkout/?lang='+lang+'&plan='+ident)
        expect(page.locator('.purchase strong')).to_have_text(PRICES[lang][index+1])
        fit(page)
    page.route('**/api/v1/payment/public/chatgpt-topup', lambda r: r.fulfill(json={'data':{'quotes':[]}}))
    page.reload(wait_until='networkidle')
    expect(page.locator('.quote-notice')).to_be_visible()
    page.locator('#pro500 button').click()
    expect(page.locator('.purchase strong')).to_have_text('No quote' if lang == 'en' else '暂未报价')
    expect(page.locator('.purchase a')).to_have_count(0)
    expect(page.locator('.purchase .contact-button')).to_be_visible()
    page.locator('.hero-actions a[href="#plans"]').click()
    page.wait_for_url(BASE+'/topup/?lang='+lang+'#plans',wait_until='networkidle')
    expect(page.locator('.purchase a,.starting-price')).to_have_count(0)
    check_site_layout(page, lang)
    page.route('**/api/v1/payment/public/chatgpt-topup', lambda r: r.abort())
    page.locator('.quote-notice button').click()
    expect(page.locator('.quote-notice')).to_contain_text('unavailable' if lang=='en' else '无法获取')
    expect(page.locator('.purchase a')).to_have_count(0)
    assert all(method == 'GET' and (not path.startswith('/api/') or path == '/api/v1/payment/public/chatgpt-topup') for method,path in sent)
    assert not errors, errors
    page.context.close()
    print(engine, lang, width, 'combined catalog, legacy Pro, model availability, language, prices and support OK', flush=True)

# The SDK does not load on a local fixture. Exercise the Element lifecycle and confirm
# contract locally. Server integration uses the real Go Stripe client against loopback.
STRIPE_STUB = """
window.Stripe = (key) => {
  if (!key.startsWith('pk_test_')) throw new Error('Expected local Stripe fixture');
  return {
    elements: ({clientSecret}) => {
      if (!clientSecret.startsWith('pi_sub2_t')) throw new Error('Missing fixture intent');
      return {create: () => {
        const events = {};
        let target;
        return {on: (name,fn)=>events[name]=fn,
                mount: el=>{target=el;el.textContent='Stripe · Local test element · Simulated only, no charge';events.ready()},
                destroy: ()=>{if(target)target.textContent=''}};
      }};
    },
    confirmPayment: async input => {
      const u = new URL(input.confirmParams.return_url);
      if(u.origin !== location.origin || u.pathname !== '/topup/orders/' || !u.searchParams.has('id') ||
         input.redirect !== 'if_required' || !input.elements) throw new Error('Invalid confirmation parameters');
      if (window.localStripeConfirmation) await window.localStripeConfirmation();
      window.confirmedByTest = true;
      return {paymentIntent:{status:'succeeded'}};
    }
  };
};
window.Stripe.version = 'endive';
"""

def gateway(order, action):
    assert re.fullmatch(r"sub2_t[0-9a-f]{24}", order)
    assert action in ['paid', 'expire', 'qr']
    with urlopen(Request(API + '/__test/' + order + '/' + action, method='POST'), timeout=8) as result:
        assert result.status==200

def navigation(page, lang):
    # A dismissed login should not redirect a later, unrelated home-page login.
    visit(page, '/topup/orders/?lang=' + lang + '&page=2')
    target = page.locator('.login-btn')
    expect(target).to_have_attribute('href', '/#topup-login?lang=' + lang + '&view=orders&page=2')
    other = 'zh' if lang == 'en' else 'en'
    page.evaluate('(l) => localStorage.setItem("cheapbuddy_language", l)', other)
    target.click()
    page.locator('.auth-modal .modal-close').click()
    page.wait_for_url(BASE + '/')
    assert page.evaluate('localStorage.getItem("cheapbuddy_language")') == other
    page.evaluate('(l) => localStorage.setItem("cheapbuddy_language", l)', lang)
    page.reload(wait_until='domcontentloaded')
    for home in (True, False):
        entry = check_site_layout(page, lang, home=home)
        if home and page.locator('.launch-notice[open]').is_visible():
            page.locator('.launch-close').click()
        menu = page.locator('header.topbar .menu-button')
        menu.wait_for(state='attached')
        mobile = menu.is_visible()
        if mobile:
            expect(menu).to_have_attribute('aria-expanded', 'false')
            expect(entry).to_be_hidden()
            menu.click()
            expect(menu).to_have_attribute('aria-expanded', 'true')
        expect(entry).to_be_visible()
        assert entry.evaluate('el => el.getBoundingClientRect().right <= innerWidth')
        if home:
            entry.click()
            page.wait_for_url(BASE + '/topup/?lang=' + lang)
        elif mobile:
            menu.click()
            expect(menu).to_have_attribute('aria-expanded', 'false')
            expect(entry).to_be_hidden()
    page.locator('footer.home-footer a[href="/#guide"]').click()
    expect(page).to_have_url(BASE + '/#guide')
    expect(page.locator('#guide')).to_be_in_viewport()

# Unique, fictional markers. Inspect requests and storage without logging their contents.
MARKER = 'qa-topup-review'
TARGET = MARKER + '+alias@example.com'

def check_local(page, cleared=False):
    assert page.evaluate('''marker => !JSON.stringify([
        location.href, document.referrer, history.state, document.cookie,
        { ...localStorage }, { ...sessionStorage }
    ]).includes(marker)''', MARKER)
    if cleared:
        assert page.evaluate('''marker => !document.body.textContent.includes(marker)
            && [...document.querySelectorAll('input')].every(i => !i.value.includes(marker))''', MARKER)

def source(page):
    link = page.locator('.target-source')
    expect(link).to_have_attribute('href', 'https://chatgpt.com/')
    expect(link).to_have_attribute('target', '_blank')
    expect(link).to_have_attribute('rel', 'noopener noreferrer')
    expect(link).to_contain_text('https://chatgpt.com/')

def review_reset(page):
    expect(page.locator('.identity, .login-btn')).to_have_count(0)
    for text in ['CheapBuddy 付款账号', 'CheapBuddy payer', '已登录 · 用户', 'Signed in · User']:
        expect(page.locator('.review-panel')).not_to_contain_text(text)
    expect(page.locator('.target-form input')).to_have_value('')
    expect(page.locator('.target-summary, .target-dialog[open]')).to_have_count(0)
    expect(page.locator('.consent input')).not_to_be_checked()
    expect(page.locator('.consent input')).to_be_disabled()
    expect(page.locator('.email-consent input')).to_be_disabled()
    expect(page.locator('.email-consent input')).not_to_be_checked()
    expect(page.locator('.place-order')).to_be_disabled()
    check_local(page, cleared=True)

def paste(field, text):
    # Model the paste event without ever reading or changing the system clipboard.
    assert field.evaluate('''(el, text) => {
        const event = new Event('paste', { bubbles: true, cancelable: true });
        Object.defineProperty(event, 'clipboardData', {
            value: { getData: type => type === 'text/plain' ? text : '' }
        });
        return !el.dispatchEvent(event);
    }''', text)

def review_target(page, lang, plan, width, exercise=False, capture=False):
    source(page)
    review_reset(page)
    field = page.locator('.target-form input')
    verify = page.locator('.target-verify')
    dialog = page.locator('.target-dialog[open]')
    consent = page.locator('.consent input')
    expect(field).to_have_attribute('autocomplete', 'off')
    expect(page.locator('input:not([type=checkbox]),textarea,[contenteditable=true]')).to_have_count(1)
    assert 'Session' not in page.locator('main').inner_text()

    def confirm(email):
        expect(dialog.locator('bdi')).to_have_text(email)
        expect(dialog.locator('dd').nth(1)).to_have_text('ChatGPT ' + NAMES[plan])
        expect(dialog.locator('dd').last).to_have_text(PRICES[lang][plan] + (' CNY' if lang == 'zh' else ' USD'))
        expect(consent).to_be_disabled()
        expect(page.locator('.place-order')).to_be_disabled()
        fit(page)
        if capture and email == TARGET:
            page.screenshot(path=EVIDENCE / f'confirm-{lang}-{width}.png')
        button = dialog.locator('.target-actions .primary')
        if width < 500:
            button.tap()
        else:
            button.press('Enter')
        expect(page.locator('.target-summary bdi')).to_have_text(email)
        expect(page.locator('.target-account [role=status]')).to_have_text('本人已核对' if lang == 'zh' else 'You confirmed')
        expect(page.locator('.email-consent input')).to_be_enabled()
        expect(page.locator('.email-consent input')).not_to_be_checked()
        expect(consent).to_be_enabled()
        expect(consent).not_to_be_checked()
        expect(page.locator('.place-order')).to_be_disabled()
        fit(page)
        check_local(page)

    if exercise:
        if capture:
            screenshot(page, f'account-{lang}-{width}')
        verify.click()
        expect(page.locator('#target-error')).to_be_visible()
        for invalid in ['', MARKER, TARGET+'\nsecond@example.com', 'https://example.test/?email='+TARGET,
                        '{"user":{"email":"'+TARGET+'"}}', MARKER + 'x'*315+'@example.com']:
            paste(field, invalid)
            expect(page.locator('#target-error')).to_be_visible()
            review_reset(page)
        field.fill('bad-address')
        field.press('Enter')
        expect(page.locator('#target-error')).to_be_visible()
        review_reset(page)
        long_address = MARKER + 'z'*47 + '@' + 'a'*58 + '.example.com'
        paste(field, long_address)
        expect(field).to_have_value(long_address)
        field.press('Enter')
        expect(dialog).to_be_visible()
        page.keyboard.press('Escape')
        expect(dialog).to_have_count(0)
        verify.click()
        dialog.locator('.close-dialog').click()
        verify.click()
        dialog.locator('.target-actions .btn:not(.primary)').click()
        expect(field).to_have_value(long_address)
        expect(consent).to_be_disabled()
        verify.click()
        confirm(long_address)
        consent.check()
        expect(page.locator('.place-order')).to_be_disabled()
        page.locator('.email-consent input').check()
        expect(page.locator('.place-order')).to_be_enabled()
        page.locator('.target-edit').click()
        review_reset(page)
        field.fill(TARGET)
        verify.click()
        confirm(TARGET)
        consent.check()
        page.reload(wait_until='networkidle')
        review_reset(page)
        paste(field, TARGET)
        verify.click()
        confirm(TARGET)
        other = 'en' if lang == 'zh' else 'zh'
        checkout = BASE + '/topup/checkout/?lang='
        switch_language(page, other, checkout + other + '&plan=' + IDS[plan])
        expect(page.locator('.amount-total strong')).to_have_text(PRICES[other][plan])
        review_reset(page)
        page.go_back(wait_until='networkidle')
        expect(page).to_have_url(checkout + lang + '&plan=' + IDS[plan])
        review_reset(page)

    paste(field, '  ' + TARGET + '\n')
    expect(field).to_have_value(TARGET)
    verify.click()
    confirm(TARGET)

def check_handoff(page, selector, lang):
    note = page.locator(selector)
    if selector == '.live-cashier .fine-print':
        expect(note).to_contain_text('账号' if lang=='zh' else 'account')
    else:
        expect(note).to_contain_text('CheapBuddy')
    if selector == '.handoff':
        expect(note.locator('[data-event="waiting"]')).to_be_visible()
    expect(page.locator('.target-form, .target-summary')).to_have_count(0)
    check_local(page, cleared=True)

def checkout_login(page, lang, ident):
    login = page.locator('.review-panel .login-btn')
    expect(login).to_have_count(1)
    expect(login).to_be_visible()
    expect(login).to_have_attribute('href', '/#topup-login?lang=' + lang + '&view=checkout&plan=' + ident)
    expect(page.locator('.identity, .place-order, .target-form, .email-consent, .consent')).to_have_count(0)
    expect(page.locator('.review-panel > h2 + .login-hint + .login-btn')).to_be_visible()
    expect(page.locator('.login-btn ~ .target-account + .sale-terms h3')).to_have_text('购买须知' if lang == 'zh' else 'Order terms')
    source(page)

def checkout_identity_states(page, lang, ident, quotes):
    profile = '**/api/v1/user/profile'
    # Reuse the just-loaded catalog while varying only the profile response.
    catalog = '**/api/v1/payment/public/chatgpt-topup'
    def same_quotes(route):
        route.fulfill(json=quotes)
    page.route(catalog, same_quotes)
    delayed = []
    page.route(profile, lambda route: delayed.append(route), times=1)
    with page.expect_request(profile):
        page.reload(wait_until='domcontentloaded')
    expect(page.locator('.amount-total strong')).to_have_text(PRICES[lang][IDS.index(ident)])
    expect(page.locator('.review-panel [role=status]')).to_be_visible()
    expect(page.locator('.login-btn, .target-form, .place-order')).to_have_count(0)
    delayed[0].continue_()
    review_reset(page)

    page.route(profile, lambda route: route.abort(), times=1)
    page.reload(wait_until='networkidle')
    expect(page.locator('.review-panel [role=alert]')).to_be_visible()
    expect(page.locator('.login-btn, .target-form, .place-order')).to_have_count(0)
    page.locator('.review-panel > button').click()
    review_reset(page)

    page.route(profile, lambda route: route.fulfill(status=401, json={'code': 401}), times=1)
    page.reload(wait_until='networkidle')
    checkout_login(page, lang, ident)
    expect(page.locator('.nav-actions .text-button')).to_have_text('登录 / 注册' if lang == 'zh' else 'Log in / Sign up')
    page.reload(wait_until='networkidle')
    review_reset(page)
    page.unroute(catalog, same_quotes)

def unauthenticated_checkout(page, lang, ident='plus'):
    visit(page, '/topup/checkout/?lang='+lang+'&plan=pro500&amount=1')
    expect(page.locator('.amount-total strong')).to_have_text(PRICES[lang][3])
    checkout_login(page, lang, 'pro500')
    catalog = '**/api/v1/payment/public/chatgpt-topup'
    page.route(catalog, lambda r: r.fulfill(json={'data':{'quotes':[]}}), times=1)
    page.reload(wait_until='networkidle')
    expect(page.locator('.review-panel .warning')).to_be_visible()
    checkout_login(page, lang, 'pro500')
    visit(page, '/topup/checkout/?lang='+lang+'&plan=pro999')
    expect(page.locator('.place-order, .consent, .login-btn')).to_have_count(0)
    visit(page, '/topup/checkout/?lang='+lang+'&plan=plus&plan=pro200')
    expect(page.locator('.place-order,.consent,.login-btn')).to_have_count(0)
    checkout = '/topup/checkout/?lang='+lang+'&plan='+ident
    visit(page, checkout + '&amount=0&paid=1')
    expect(page.locator('.amount-total')).to_contain_text(PRICES[lang][IDS.index(ident)])
    checkout_login(page, lang, ident)
    page.locator('.login-btn').click()
    expect(page.locator('.auth-modal')).to_be_visible()
    expect(page.locator('html')).to_have_attribute('lang', 'en' if lang=='en' else 'zh-CN')
    page.locator('.auth-modal input[type=email]').fill('buyer1@example.invalid')
    page.locator('.auth-modal input[type=password]').fill(secrets.token_hex(16))
    with page.expect_response(catalog) as response:
        page.locator('.auth-modal .button-primary').last.click()
    page.wait_for_url(BASE + checkout)
    expect(page.locator('.amount-total strong')).to_have_text(PRICES[lang][IDS.index(ident)])
    expect(page.locator('.consent input')).to_be_visible()
    expect(page.locator('.review-panel h2 + .target-account')).to_be_visible()
    review_reset(page)
    checkout_identity_states(page, lang, ident, response.value.json())
    page.route(catalog, lambda r: r.fulfill(json={'data':{'quotes':[]}}), times=1)
    page.reload(wait_until='networkidle')
    expect(page.locator('.review-panel .warning')).to_be_visible()
    source(page)
    expect(page.locator('.target-form, .place-order, .consent, .login-btn')).to_have_count(0)
    expect(page.locator('.review-panel')).not_to_contain_text('登录 CheapBuddy' if lang == 'zh' else 'signing in to CheapBuddy')
    page.reload(wait_until='networkidle')
    review_reset(page)

def new_order(page, lang, ident, engine, width, lost=False):
    plan=IDS.index(ident)
    if plan:
        visit(page, '/topup/pro/?lang='+lang)
        page.locator('article#'+ident+' button').click()
        page.locator('.purchase a').click()
    expect(page.locator('.place-order')).to_be_disabled()
    expect(page.locator('.order-receipt h2')).to_have_text(NAMES[plan])
    channel = 'Stripe · USD' if lang == 'en' else '支付宝 · CNY'
    expect(page.locator('.order-receipt')).to_contain_text(channel)
    expect(page.locator('.amount-total strong')).to_have_text(PRICES[lang][plan])
    review_target(page, lang, plan, width, exercise=not plan, capture=engine=='chrome' and not plan)
    page.locator('.email-consent input').check()
    page.locator('.consent input').check()
    fit(page)
    if engine=='chrome' and ident=='plus':
        screenshot(page,'review-'+lang+'-'+str(width))
    createURL='**/api/v1/payment/chatgpt-topup'
    intercepted=[]
    def create(route):
        data=route.request.post_data_json
        assert set(data)=={'currency','amount_minor','payment_type','plan','request_id','return_url','target_email','target_consent'}
        assert data['target_email'] == TARGET and data['target_consent'] is True
        assert data['plan']==ident and len(data['request_id'])==32
        assert data['currency']==('USD' if lang=='en' else 'CNY')
        assert data['payment_type']==('stripe' if lang=='en' else 'alipay')
        intercepted.append(data['request_id'])
        if ident=='pro100' and len(intercepted)==1:
            # No request reached the server, the attempt lookup must fail with 404.
            route.abort()
        elif ident=='pro200' and len(intercepted)==1:
            # Simulate a stale price against the real backend. A changed quote needs new consent.
            response = route.fetch(post_data={**data, 'amount_minor': data['amount_minor']-1})
            assert response.status == 409, response.status
            route.fulfill(response=response)
        elif lost:
            response=route.fetch()
            assert response.status==200, response.status
            route.abort()
        else:
            route.continue_()
    page.route(createURL,create)
    page.locator('.place-order').evaluate('(b) => {b.click();b.click()}')
    if ident in ('pro100', 'pro200'):
        expect(page.locator('.review-panel [role=alert]')).to_contain_text(
            re.compile('尚未查到|No order' if ident=='pro100' else '报价或支付方式|price or payment'))
        expect(page.locator('.consent input')).not_to_be_checked()
        expect(page.locator('.place-order')).to_be_disabled()
        assert parse_qs(urlsplit(page.url).query)['attempt']==intercepted
        review_target(page, lang, plan, width)
        page.locator('.email-consent input').check()
        page.locator('.consent input').check()
        page.locator('.place-order').click()
    page.wait_for_url(re.compile(r'/topup/orders/\?lang='+lang+r'&id=[0-9]+$'))
    page.unroute(createURL,create)
    assert len(intercepted)==(2 if ident in ('pro100', 'pro200') else 1) and len(set(intercepted))==1
    expect(page.locator('[data-status=PENDING]')).to_be_visible()
    expect(page.locator('.amount-total strong')).to_have_text(PRICES[lang][plan])
    expect(page.locator('.remaining')).to_have_text(re.compile(r'00:2[23]:[0-5][0-9]'))
    order=page.locator('.order-ref b').inner_text()
    assert re.fullmatch(r"sub2_t[0-9a-f]{24}",order)
    assert '_secret_' not in page.url
    assert page.evaluate('''()=>![...Object.values(localStorage),...Object.values(sessionStorage)].some(v=>v.includes("_secret_"))''')
    check_handoff(page, '.live-cashier .fine-print', lang)
    expect(page.locator('.cancel-order')).to_be_visible()
    expect(page.locator('.order-receipt')).to_contain_text(channel)
    expect(page.locator('.alipay a' if lang=='zh' else '.stripe-open button')).to_be_visible()
    expect(page.locator('.stripe-open, .stripe-form' if lang == 'zh' else '.alipay')).to_have_count(0)
    if lang == 'zh':
        assert parse_qs(urlsplit(page.locator('.alipay a').get_attribute('href')).query)['type'] == ['alipay']
    fit(page)
    if engine=='chrome' and ident=='plus':
        screenshot(page,'pending-'+lang+'-'+str(width))
    return order

def complete(page, lang, order, engine, width, plan=0):
    if lang=='zh':
        pay=page.locator('.alipay a')
        assert urlsplit(pay.get_attribute('href')).hostname=='127.0.0.1'
        comeback=parse_qs(urlsplit(pay.get_attribute('href')).query)['return_url'][0]
        assert comeback.startswith(BASE+'/topup/orders/?')
        with page.expect_popup() as opened:
            pay.click()
        expect(opened.value.locator('body')).to_contain_text('no funds')
        opened.value.close()
        page.goto(comeback+'&status=success',wait_until='networkidle')
        assert 'out_trade_no' not in page.url
        expect(page.locator('[data-status=PENDING]')).to_be_visible()
        gateway(order,'qr')
        page.reload(wait_until='networkidle')
        expect(page.locator('.alipay-qr svg')).to_be_visible()
        expect(page.locator('.alipay a')).to_have_count(0)
    else:
        page.locator('.stripe-open button').click()
        expect(page.locator('.stripe-element')).to_contain_text('Local test element')
        page.locator('.stripe-form button[type=submit]').click()
        assert page.evaluate('window.confirmedByTest===true')
        expect(page.locator('[data-status=PENDING]')).to_be_visible()
    assert page.locator('.order-ref b').inner_text()==order
    gateway(order,'paid')
    page.locator('.check-payment').click()
    expect(page.locator('[data-status=PAID]')).to_be_visible()
    expect(page.locator('.cancel-order, .alipay, .stripe-open, .remaining, .stripe-element')).to_have_count(0)
    expect(page.locator('.handoff')).to_be_visible()
    check_handoff(page, '.handoff', lang)
    assert page.locator('.order-ref b').inner_text()==order
    fit(page)
    if engine=='chrome':
        screenshot(page,'paid-'+IDS[plan]+'-'+lang+'-'+str(width))
    page.locator('.detail-actions .contact-button').click()
    expect(page.locator('dialog[open] img')).to_have_attribute('src','/wechat-contact-qr.png')
    reference = page.locator('dialog[open] .ref b')
    expect(reference).to_have_text(order)
    assert reference.evaluate('''el => {
        const styles = getComputedStyle(el)
        return el.getBoundingClientRect().height < parseFloat(styles.lineHeight) + 1
            && el.scrollWidth <= el.clientWidth + 1
            && (styles.userSelect || styles.webkitUserSelect) === 'all'
    }''')
    expect(page.locator('dialog[open] .note')).to_contain_text('登录会话（Session）' if lang=='zh' else 'login session')
    check_local(page, cleared=True)
    if engine == 'chrome':
        page.screenshot(path=EVIDENCE / f'support-{lang}-{width}.png')
    page.keyboard.press('Escape')
    page.reload(wait_until='networkidle')
    expect(page.locator('[data-status=PAID]')).to_be_visible()
    page.locator('.manage-link a').click()
    item=page.locator('.order-list li').filter(has_text=order)
    expect(item).to_contain_text(NAMES[plan])
    expect(item).to_contain_text(PRICES[lang][plan])
    check_handoff(page, '.history-heading', lang)
    fit(page)
    item.locator('a').click()
    expect(page.locator('[data-status=PAID]')).to_be_visible()

def checkout_suite(browser, engine):
    for lang,width in [('zh',1440),('en',390),('en',1440),('zh',320)]:
        page, errors = isolated(browser,width,lang)
        page.set_default_timeout(10000)
        page.route('https://js.stripe.com/**', lambda r:r.fulfill(content_type='text/javascript',body=STRIPE_STUB))
        page.route('**/api/v1/settings/public',lambda r:r.fulfill(json={'data':{'turnstile_enabled': False}}))
        calls=[]
        def inspect_request(request):
            if MARKER in unquote(request.url + str(request.headers)):
                errors.append('Account data in URL or headers')
            if MARKER in unquote(request.post_data or ''):
                if (request.method != 'POST' or request.url != BASE+'/api/v1/payment/chatgpt-topup'
                    or request.post_data_json.get('target_email') != TARGET
                    or request.post_data_json.get('target_consent') is not True
                    or (request.post_data or '').count(MARKER) != 1):
                    errors.append('Unexpected use of target data')
            calls.append((request.method, urlsplit(request.url).path))
        page.context.on('request', inspect_request)
        page.on('console', lambda m: errors.append('Account review data in console') if MARKER in m.text else None)
        navigation(page,lang)
        login_plan = 'pro500' if width == 1440 else 'plus'
        unauthenticated_checkout(page, lang, login_plan)
        if login_plan != 'plus':
            visit(page, '/topup/checkout/?lang='+lang+'&plan=plus')
        order=new_order(page,lang,'plus',engine,width,lost=True)
        assert any('/attempt/' in path for _,path in calls)
        original=page.url
        page.goto(original+'&payment_intent_client_secret=invalid&success=true', wait_until='networkidle')
        assert page.url==original
        expect(page.locator('[data-status=PENDING]')).to_be_visible()
        page.reload(wait_until='networkidle')
        assert page.locator('.order-ref b').inner_text()==order
        other = 'zh' if lang == 'en' else 'en'
        switch_language(page, other, original.replace('?lang=' + lang, '?lang=' + other))
        expect(page.locator('.order-ref b')).to_have_text(order)
        expect(page.locator('.amount-total strong')).to_have_text(PRICES[lang][0])
        expect(page.locator('.order-receipt')).to_contain_text('Stripe' if lang=='en' else 'Alipay')
        # Another tab buying the same SKU in a different language must recover the original charge.
        visit(page, '/topup/checkout/?lang='+other+'&plan=plus')
        review_target(page, other, 0, width)
        page.locator('.email-consent input').check()
        page.locator('.consent input').check()
        page.locator('.place-order').click()
        expect(page.locator('.order-ref b')).to_have_text(order)
        expect(page.locator('.amount-total strong')).to_have_text(PRICES[lang][0])
        page.goto(original,wait_until='networkidle')
        complete(page,lang,order,engine,width)
        if width==1440:
            # Simulate a signed-out browser, including the linked first-party login.
            page.context.clear_cookies(name='cb_test_customer')
            page.evaluate("['cheapbuddy_auth_token','cheapbuddy_refresh_token','cheapbuddy_auth_user'].forEach(k=>localStorage.removeItem(k))")
            page.reload(wait_until='networkidle')
            expect(page.locator('[data-status], .order-ref')).to_have_count(0)
            page.locator('.login-btn').click()
            page.locator('.auth-modal input[type=email]').fill('buyer1@example.invalid')
            page.locator('.auth-modal input[type=password]').fill(secrets.token_hex(18))
            page.locator('.auth-modal .button-primary').last.click()
            page.wait_for_url(original)
            expect(page.locator('[data-status=PAID]')).to_be_visible()
            expect(page.locator('.order-ref b')).to_have_text(order)
        order=new_order(page,lang,'pro100',engine,width)
        verify='**/api/v1/payment/orders/verify'
        page.route(verify, lambda r:r.abort(), times=1)
        page.locator('.check-payment').click()
        expect(page.locator('.live-cashier > [role=alert]')).to_be_visible()
        expect(page.locator('.alipay, .stripe-open, .detail-actions a')).to_have_count(0)
        page.locator('.check-payment').click()
        expect(page.locator('.alipay, .stripe-open')).to_be_visible()
        assert page.locator('.order-ref b').inner_text()==order
        page.locator('.cancel-order').click()
        page.locator('dialog[open] .primary').click()
        expect(page.locator('[data-status=PENDING]')).to_be_visible()
        page.locator('.cancel-order').click()
        page.locator('.confirm-cancel').click()
        expect(page.locator('[data-status=CANCELLED]')).to_be_visible()
        expect(page.locator('.detail-actions a')).to_have_attribute('href','/topup/checkout/?lang='+lang+'&plan=pro100')
        order=new_order(page,lang,'pro500',engine,width)
        complete(page,lang,order,engine,width,plan=3)
        expect(page.locator('.amount-total strong')).to_have_text(PRICES[lang][3])
        expect(page.locator('.order-ref b')).to_have_text(order)
        page.clock.install()
        order=new_order(page,lang,'pro200',engine,width)
        # The browser clock has passed the deadline. Only a server-confirmed closure allows reordering.
        page.clock.fast_forward(24 * 60 * 1000)
        expect(page.locator('.live-cashier > p.warning')).to_contain_text(
            '付款时间已到' if lang=='zh' else 'payment window has ended')
        expect(page.locator('[data-status=PENDING]')).to_be_visible()
        expect(page.locator('.alipay, .stripe-open, .remaining, .cancel-order, .detail-actions a')).to_have_count(0)
        gateway(order,'expire')
        page.locator('.check-payment').click()
        expect(page.locator('[data-status=EXPIRED]')).to_be_visible()
        expect(page.locator('.detail-actions a')).to_be_visible()
        expect(page.locator('.alipay, .stripe-open, .remaining, .cancel-order')).to_have_count(0)
        assert ('POST','/api/v1/payment/orders') not in calls
        assert not errors,errors
        page.context.close()
        print(engine,lang,width,'navigation, login, Pro 500 & Plus paid, email review, account privacy, support handoff, dropped request & response, stale quote, retry, duplicate tab, paid, history, cancellation, deadline & expiry OK',flush=True)

def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument('--browser', choices=['chrome', 'webkit'], default='chrome')
    parser.add_argument('--suite', choices=['store', 'checkout', 'all'], default='all')
    args=parser.parse_args()
    with sync_playwright() as p:
        browser=p.webkit.launch() if args.browser=='webkit' else p.chromium.launch(channel='chrome')
        if args.suite != 'checkout':
            for lang in ('zh','en'):
                for w in [1440,390,320]:
                    store(browser,w,lang,args.browser)
        if args.suite != 'store':
            checkout_suite(browser,args.browser)
        browser.close()

if __name__ == '__main__':
    main()
