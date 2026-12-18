"""Check plan comparison and receipt motion in both browser engines against the local Go test fixture."""
from argparse import ArgumentParser
from math import isclose

from playwright.sync_api import expect, sync_playwright
from verify_payments import IDS, NAMES, PRICES, check_emblem_face, fit, isolated, visit


def static_positions(page):
    return page.evaluate("""() => ['.pass-title h2', '.amount-total', '.edit-plan', '.review-panel'].map(sel => {
        const {x, y, width, height} = document.querySelector(sel).getBoundingClientRect();
        return [x, y, width, height];
    })""")


def check_arc(art):
    # A non-interpolated stroke can appear to move in two stills but jump between endpoints.
    offsets = art.evaluate("""el => {
        const tip = el.querySelector('.pass-near .pass-tip');
        const animation = tip.getAnimations()[0];
        const duration = animation.effect.getTiming().duration;
        const before = animation.currentTime;
        const samples = [.1,.2,.3,.4].map(t => {
            animation.currentTime = t * duration;
            return parseFloat(getComputedStyle(tip).strokeDashoffset);
        });
        animation.currentTime = before;
        return samples;
    }""")
    assert all(isclose(a - b, 20, abs_tol=.1) for a, b in zip(offsets, offsets[1:])), offsets


def compare_plans(browser, engine, lang, touch):
    width = 390 if touch else 1440
    page, errors = isolated(browser, width, lang)
    page.set_default_timeout(7000)
    page.emulate_media(reduced_motion='no-preference')
    page.set_viewport_size({'width': width, 'height': 600})
    page.add_init_script("""window.arrived = []; window.emblems = [];
        document.addEventListener('animationend', event => {
            if (event.animationName === 'pass-arrive') window.arrived.push(event.target.closest('article').id);
            if (event.animationName === 'emblem-turn') window.emblems.push(event.target.closest('.selected-plan').dataset.plan);
        })""")
    visit(page, '/topup/?lang=' + lang)
    passes = page.locator('article.plan .plan-pass')
    expect(passes).to_have_count(4)
    expect(page.locator('.starting-price')).to_contain_text(PRICES[lang][0])
    expect(passes.locator('a,button,input,[tabindex]')).to_have_count(0)
    expect(passes.locator('.pass-plate').first).to_have_css('animation-play-state', 'paused')
    emblem = page.locator('.selected-plan .plan-emblem')
    expect(emblem.locator('.emblem-body')).to_have_css('animation-play-state', 'paused')
    delays = passes.locator('.pass-plate').evaluate_all('els => els.map(el => getComputedStyle(el).animationDelay)')
    assert len(set(delays)) == (1 if touch else 4), delays
    # Check each pass before selection scrolls the order summary into view.
    for i, ident in enumerate(IDS):
        card = page.locator('article#' + ident)
        art = card.locator('.plan-pass')
        art.evaluate("el => el.scrollIntoView({block:'center',behavior:'instant'})")
        expect(art).to_have_attribute('aria-hidden', 'true')
        expect(art.locator('text').last).to_have_text(NAMES[i])
        expect(art.locator('.pass-thread').first).to_have_css('stroke', [
            'rgb(80, 227, 164)', 'rgb(114, 185, 255)', 'rgb(187, 154, 255)', 'rgb(255, 211, 106)'
        ][i])
        page.wait_for_function('id => window.arrived.includes(id)', arg=ident)
        check_arc(art)
        tip = art.locator('.pass-tip').first
        expect(tip).to_have_css('animation-play-state', 'running')
        tilt = art.locator('.pass-tilt')
        original = tilt.evaluate('el => getComputedStyle(el).transform')
        if touch:
            expect(art).to_have_css('touch-action', 'auto')
            art.tap()
            expect(tilt).to_have_css('transform', original)
        else:
            # Selecting the previous pass scrolls the summary, so compare card-relative geometry.
            positions = """card => {
                const origin = card.getBoundingClientRect();
                return Array.from(card.querySelectorAll('h3,.price,.btn'), el => {
                    const r = el.getBoundingClientRect();
                    return [r.x-origin.x, r.y-origin.y, r.width, r.height];
                });
            }"""
            rects = card.evaluate(positions)
            art.hover(position={'x': 16, 'y': 15})
            expect(tilt).not_to_have_css('transform', original)
            assert card.evaluate(positions) == rects, ident
            art.click()
        expect(card.locator('button.btn')).to_have_attribute('aria-pressed', 'true')
        expect(page.locator('.purchase strong')).to_have_text(PRICES[lang][i])
        expect(page.locator('.purchase a')).to_have_attribute('href', '/topup/checkout/?lang=' + lang + '&plan=' + ident)
        expect(emblem).to_have_attribute('aria-hidden', 'true')
        expect(emblem.locator('button, a, [tabindex], .pass-orbit, .pass-tilt')).to_have_count(0)
        expect(emblem).to_have_attribute('data-visible', '')
        geometry = """el => Array.from(el.closest('.selected-plan').querySelectorAll('.chosen strong,.purchase strong,.btn'),
            item => [item.offsetLeft, item.offsetTop, item.offsetWidth, item.offsetHeight])"""
        before = emblem.evaluate(geometry)
        page.wait_for_function('id => window.emblems.includes(id)', arg=ident)
        assert before == emblem.evaluate(geometry)
        check_emblem_face(emblem, i)
        names = emblem.evaluate("el => el.getAnimations({subtree:true}).map(a => a.animationName)")
        assert 'emblem-reflect' in names and all(n.startswith('emblem-') for n in names), names
        # Selecting the active tier or bringing the same summary back must not restart it.
        card.locator('button.btn').press('Enter')
        assert 'emblem-turn' not in emblem.evaluate("el => el.getAnimations({subtree:true}).map(a => a.animationName)")
    page.evaluate("window.scrollTo({top:0,behavior:'instant'})")
    expect(passes.locator('.pass-tip').last).to_have_css('animation-play-state', 'paused')
    expect(emblem.locator('.emblem-flare').first).to_have_css('animation-play-state', 'paused')
    page.locator('#plans').evaluate("el => el.scrollIntoView({behavior:'instant'})")
    expect(passes.locator('.pass-tip').first).to_have_css('animation-play-state', 'running')
    expect(passes.locator('.pass-plate').first).to_have_css('opacity', '1')
    assert page.evaluate('window.arrived.slice().sort()') == IDS
    assert page.evaluate('window.emblems') == IDS
    for w in ([320, 390] if touch else [580, 581, 731, 980, 981, 1440]):
        page.set_viewport_size({'width': w, 'height': 785})
        fit(page)
        columns = {round(art.bounding_box()['x']) for art in passes.all()}
        assert len(columns) == (1 if w <= 580 else 2 if w <= 980 else 4), (w, columns)
    page.emulate_media(reduced_motion='reduce')
    page.wait_for_function("!document.querySelector('.plan-emblem').getAnimations({subtree:true}).length")
    expect(emblem.locator('.emblem-body')).to_have_css('transform', 'none')
    for art in passes.all():
        expect(art.locator('.pass-plate')).to_have_css('opacity', '1')
        assert art.evaluate("el => !el.getAnimations({subtree:true}).length")
    assert not errors, errors
    page.context.close()
    print(engine, lang, width, 'four passes, view entry, pause, selection, purchase and layout OK', flush=True)


def exercise(browser, engine, lang, plan, touch):
    width = 390 if touch else 731
    page, errors = isolated(browser, width, lang)
    page.set_default_timeout(7000)
    page.emulate_media(reduced_motion='no-preference')
    page.add_init_script("""window.arrivals = 0;
        document.addEventListener('animationstart', e => {
            if (e.animationName === 'pass-arrive') window.arrivals++;
        })""")
    visit(page, '/topup/checkout/?lang=' + lang + '&plan=' + IDS[plan])
    expect(page.locator('.amount-total strong')).to_have_text(PRICES[lang][plan])
    art = page.locator('.plan-pass')
    expect(art.locator('text').last).to_have_text(NAMES[plan])
    expect(art).to_have_attribute('aria-hidden', 'true')
    expect(art.locator('a,button,input,[tabindex]')).to_have_count(0)
    page.wait_for_function('window.arrivals === 1')
    before = static_positions(page)
    requests = []
    page.on('request', lambda r: requests.append(r.resource_type))
    check_arc(art)
    tilt = art.locator('.pass-tilt')
    original = tilt.evaluate('el => getComputedStyle(el).transform')
    if touch:
        art.tap()
        assert tilt.evaluate('el => getComputedStyle(el).transform') == original
        assert art.evaluate('el => getComputedStyle(el).touchAction') == 'auto'
    else:
        art.hover(position={'x': 30, 'y': 30})
        page.wait_for_function("value => getComputedStyle(document.querySelector('.pass-tilt')).transform !== value", arg=original)
        page.mouse.move(0, 0)
        page.wait_for_function("value => getComputedStyle(document.querySelector('.pass-tilt')).transform === value", arg=original)
    assert static_positions(page) == before
    for w in ([320, 375, 376, 390, 520] if touch else [521, 731, 860, 861, 1024, 1440]):
        page.set_viewport_size({'width': w, 'height': 785})
        fit(page)
        heading = page.locator('.pass-title h2').bounding_box()
        area = art.bounding_box()
        assert area['x'] >= heading['x'] + heading['width'] + 5, (w, area, heading)
        assert area['width'] > {320: 110, 390: 135, 731: 165, 1440: 207}.get(w, 120)
    assert page.evaluate('window.arrivals') == 1
    page.emulate_media(reduced_motion='reduce')
    page.wait_for_function("document.querySelector('.plan-pass').getAnimations({subtree:true}).length === 0")
    if not touch:
        art.hover(position={'x': 24, 'y': 15})
    expect(tilt).to_have_css('transform', 'none')
    expect(art.locator('.pass-plate')).to_be_visible()
    assert not errors and not requests, (errors, requests)
    page.context.close()
    print(engine, lang, IDS[plan], 'touch' if touch else 'mouse', 'layout, motion and reduced motion OK', flush=True)


if __name__ == '__main__':
    parser = ArgumentParser(description=__doc__)
    parser.add_argument('--browser', choices=['chrome', 'webkit'], default='chrome')
    engine = parser.parse_args().browser
    with sync_playwright() as p:
        browser = p.webkit.launch() if engine == 'webkit' else p.chromium.launch(channel='chrome')
        try:
            for lang in ('zh', 'en'):
                for touch in (False, True):
                    compare_plans(browser, engine, lang, touch)
                for plan in range(len(IDS)):
                    for touch in (False, True):
                        exercise(browser, engine, lang, plan, touch)
        finally:
            browser.close()
