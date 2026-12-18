"""Playwright flow checks for a local development or build server."""
import json
import re
from argparse import ArgumentParser
from datetime import datetime, timezone
from urllib.parse import urlsplit

from playwright.sync_api import Error, expect, sync_playwright


def check_payment_copy(page):
    expect(page.locator("body")).not_to_contain_text(re.compile(r"微信(?:支付|付款)|切换(?:支付方式|渠道)|WeChat Pay", re.I))
    assert "微信" not in page.locator("meta[name=description]").get_attribute("content").replace("微信客服", "")


def check_alipay(page):
    check_payment_copy(page)
    expect(page.locator("input[type=radio], [role=radio], select")).to_have_count(0)
    method = page.locator(".demo-method")
    expect(method.locator("dt")).to_have_text("模拟支付方式")
    expect(method.locator("dd")).to_contain_text("支付宝")
    expect(method.locator("button, a, input")).to_have_count(0)


def verify_order_help(page):
    page.get_by_role("button", name="订单说明").click()
    dialog = page.get_by_role("dialog", name="在哪里查看订单？")
    expect(dialog).to_be_visible()
    expect(dialog).to_contain_text("刷新")
    expect(dialog).to_contain_text("「查看订单」")
    dialog.get_by_role("button", name="我知道了").click()
    expect(dialog).not_to_be_visible()


def verify_pro(page, base):
    page.get_by_role("navigation").get_by_role("link", name="Pro 专区").click()
    page.wait_for_url(base + "/topup/demo/pro/", wait_until="networkidle")
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    page.locator(".pro-headline img").evaluate("img => img.decode()")
    check_payment_copy(page)
    expect(page.locator(".tiers input")).to_have_count(3)
    expect(page.locator("thead th")).to_have_text(["对比项", "Pro 100 5x", "Pro 200 20x", "Pro 500 50x"])
    expect(page.locator("tbody tr:first-child td")).to_have_text(["¥640", "¥1,300", "¥3,200"])
    expect(page.locator(".use-grid article")).to_have_count(4)
    expect(page.locator("#steps li")).to_have_count(4)
    for question in page.locator("#faq summary").all():
        question.click()
        expect(question.locator("+ p")).to_be_visible()
        question.click()
    verify_order_help(page)
    for index, (label, code, price) in enumerate([
            ("Pro 100", "pro100", "¥640"), ("Pro 200", "pro200", "¥1,300"), ("Pro 500", "pro500", "¥3,200")]):
        option = page.get_by_role("radio", name=label)
        if index == 0:
            option.focus()
        else:
            page.keyboard.press("ArrowRight")
        expect(option).to_be_checked()
        expect(page.locator(".use-case h3")).to_contain_text(label)
        expect(page.locator(".purchase strong")).to_have_text(price)
        buy = page.locator(".purchase a")
        expect(buy).to_have_attribute("href", "/topup/demo/checkout/?plan=" + code)
        expect(page.locator(".purchase")).to_contain_text("手续费 ¥0")
    page.locator(".tiers label").nth(1).click()
    expect(page.locator(".purchase strong")).to_have_text("¥1,300")
    page.get_by_role("link", name="全部套餐").click()
    page.wait_for_url(base + "/topup/demo/#plans", wait_until="networkidle")


def verify_plan_buttons(page):
    buttons = page.locator(".plan .btn")
    tones = ["rgb(80, 227, 164)", "rgb(114, 185, 255)", "rgb(187, 154, 255)", "rgb(255, 211, 106)"]
    expect(buttons).to_have_count(len(tones))

    def check_colors(active=None):
        for i, tone in enumerate(tones):
            color = tone if i == active else "rgb(18, 35, 52)"
            expect(buttons.nth(i)).to_have_css("background-color", color)

    check_colors()
    for i, button in enumerate(buttons.all()):
        page.locator(".plan h3").nth(i).hover()
        check_colors()
        button.hover()
        check_colors(i)
        expect(button).to_have_css("transform", "none")
        page.mouse.move(1, 1)
        check_colors()

    # macOS WebKit uses Option+Tab to include links in keyboard navigation.
    mac_webkit = (page.context.browser.browser_type.name == "webkit"
                  and page.evaluate("navigator.platform.startsWith('Mac')"))
    key = "Alt+Tab" if mac_webkit else "Tab"
    page.locator(".hero-actions a").last.focus()
    for i, button in enumerate(buttons.all()):
        page.keyboard.press(key)
        expect(button).to_be_focused()
        expect(button).to_have_css("outline-style", "solid")
        check_colors(i)
        if i == 0:
            page.keyboard.press(key)
            expect(page.locator(".selected-plan .purchase a")).to_be_focused()
            check_colors()
    page.keyboard.press("Enter")
    expect(buttons.last).to_have_attribute("aria-pressed", "true")
    expect(buttons.last).to_be_focused()
    page.keyboard.press(key)
    expect(page.locator(".purchase a")).to_be_focused()
    expect(page.locator(".purchase a")).to_have_attribute("href", "/topup/demo/checkout/?plan=pro500")
    check_colors()


def verify_four_plans(page, base, width):
    plans = page.locator(".plan")
    expect(plans.locator("h3")).to_have_text(["Plus", "Pro 100", "Pro 200", "Pro 500"])
    expect(plans.locator("button[aria-pressed]")).to_have_count(4)
    expect(plans.locator(".tier-tag")).to_have_text(["5x", "20x", "50x"])
    expect(plans.last.locator(".price")).to_have_text("¥3,200 / 月")
    expect(plans.last.locator("a")).to_have_count(0)
    rows = 1 if width > 980 else 2 if width > 580 else 4
    assert len({card.bounding_box()["y"] for card in plans.all()}) == rows
    page.goto(base + "/topup/demo/checkout/?plan=pro500&price=1&amount=1&status=success", wait_until="networkidle")
    expect(page.locator(".product-caption h2")).to_have_text("ChatGPT Pro 500")
    expect(page.locator(".review-bill .total dd")).to_have_text("¥3,200")
    expect(page.locator(".cashier, .order-id")).to_have_count(0)
    page.goto(base + "/topup/demo/#pro500", wait_until="networkidle")
    expect(plans.last).to_be_in_viewport()
    expect(page.locator(".selected-plan")).to_have_attribute("data-plan", "pro500")
    expect(page.locator(".purchase a")).to_have_attribute("href", "/topup/demo/checkout/?plan=pro500")


def verify_guides(page):
    verify_order_help(page)
    options = page.locator(".alternative")
    expect(options).to_have_count(4)
    for index, choice in enumerate(options.all()):
        choice.click()
        dialog = page.get_by_role("dialog")
        expect(dialog).to_be_in_viewport()
        link = dialog.get_by_role("link")
        assert urlsplit(link.get_attribute("href")).hostname in ("chatgpt.com", "help.openai.com")
        expect(dialog.locator("form, input, textarea")).to_have_count(0)
        if index:
            dialog.get_by_role("button", name="咨询客服").click()
            image = dialog.get_by_role("img")
            expect(image).to_have_attribute("src", "/wechat-contact-qr.png")
            image.evaluate("el => el.decode()")
            dialog.get_by_role("button", name="返回说明").click()
            expect(link).to_be_visible()
        else:
            expect(link).to_have_attribute("href", "https://chatgpt.com/")
        page.keyboard.press("Escape")
        expect(dialog).not_to_be_visible()
    for target in ("steps", "faq"):
        page.get_by_role("navigation").locator('a[href="#' + target + '"]').click()
        expect(page.locator("#" + target)).to_be_in_viewport()
    for item in page.locator("#faq summary").all():
        item.click()
        expect(item.locator("+ p")).to_be_visible()
        item.click()


def verify_selection(page, width):
    start = page.url
    expect(page.locator("#plus .btn")).to_have_attribute("aria-pressed", "true")
    expect(page.locator(".selected-plan .purchase strong")).to_have_text("¥139")
    expect(page.locator(".selected-plan .purchase a")).to_have_attribute("href", "/topup/demo/checkout/?plan=plus")
    for code, price in [("plus", "¥139"), ("pro100", "¥640"), ("plus", "¥139"), ("pro200", "¥1,300"), ("pro500", "¥3,200")]:
        button = page.locator("#" + code + " .btn")
        if code == "plus":
            button.focus()
            page.keyboard.press("Enter")
        else:
            page.locator("#" + code + (" h3" if code == "pro100" else " li")).first.click()
        expect(button).to_have_attribute("aria-pressed", "true")
        expect(page.locator(".plan [aria-pressed=true]")).to_have_count(1)
        selected = page.locator(".selected-plan")
        expect(selected.locator(".purchase strong")).to_have_text(price)
        expect(selected).to_contain_text("手续费 ¥0")
        buy = selected.get_by_role("link", name="立即购买")
        expect(buy).to_have_attribute("href", "/topup/demo/checkout/?plan=" + code)
        expect(buy).to_be_in_viewport()
        if width > 980:
            last = page.locator("#pro500").bounding_box()
            box = selected.bounding_box()
            assert box["x"] >= last["x"] + last["width"] and box["y"] == last["y"]
        if width <= 580:
            assert abs(selected.bounding_box()["y"] - (button.bounding_box()["y"] + button.bounding_box()["height"])) < 60
        assert page.url == start
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")


def get_session(page, *, blocked=False, via_link=False):
    trigger = page.locator(".example-source a") if via_link else page.get_by_role("button", name="去复制")
    if blocked:
        page.evaluate("window.originalOpen = window.open; window.open = () => null")
        try:
            trigger.click()
        finally:
            page.evaluate("window.open = window.originalOpen; delete window.originalOpen")
        source = page
    else:
        with page.expect_popup() as opened:
            trigger.click()
        source = opened.value
        source.set_default_timeout(5000)
        expect(source).to_have_title("示例 Session · CheapBuddy")
        assert source.url == "about:blank" and source.evaluate("window.opener === null")
    sheet = source.get_by_role("dialog", name="获取账号信息")
    expect(sheet).to_be_visible()
    expect(sheet.locator("input, textarea, [contenteditable]")).to_have_count(0)
    assert json.loads(sheet.locator("pre").inner_text()) == {
        "demo": True, "email": "demo@example.com", "name": "示例用户", "purpose": "仅供模拟验证",
    }
    return source


def return_from_session(page, source, *, escape=False):
    def leave():
        if escape:
            source.keyboard.press("Escape")
        else:
            source.get_by_role("button", name="返回结账页").click()
    if source == page:
        leave()
        expect(page.get_by_role("dialog", name="获取账号信息")).not_to_be_visible()
    else:
        with source.expect_event("close"):
            try:
                leave()
            except Error:
                # Chrome can close the demo tab on Escape before dispatching keyup.
                if not escape or not source.is_closed() or page.is_closed():
                    raise


def paste_example(page, *, blocked=False, modifier=None, double=False, via_link=False):
    paste = page.get_by_role("button", name="粘贴", exact=True)
    verify = page.get_by_role("button", name="验证账号信息")
    expect(paste).to_be_disabled()
    expect(verify).to_be_disabled()
    source = get_session(page, blocked=blocked, via_link=via_link)
    example = source.locator(".session-file pre").inner_text()
    if modifier:
        source.keyboard.press(modifier + "+a")
        assert source.evaluate("getSelection().toString()") == example
        source.keyboard.press(modifier + "+c")
    else:
        source.get_by_role("button", name="复制示例", exact=True).click()
    expect(source.locator(".session-sheet [role=status]")).to_contain_text("示例已复制")
    return_from_session(page, source)
    expect(paste).to_be_enabled()
    expect(verify).to_be_disabled()
    expect(page.locator(".session-value pre")).to_have_count(0)
    if modifier:
        expect(paste).to_be_focused()
        page.keyboard.press(modifier + "+v")
    elif double:
        paste.dblclick(delay=25)
    else:
        paste.click()
    expect(verify).to_be_enabled()
    expect(page.locator(".session-value pre")).to_have_text(example)
    expect(page.locator(".order-id")).to_have_count(0)


def check_session_isolation(page, via_link):
    other = page.context.new_page()
    # A link opened separately has its own local copy state.
    target = page.url + "#example"
    if via_link:
        expect(page.locator(".example-source a")).to_have_attribute("href", target)
    other.goto(target, wait_until="networkidle")
    expect(other.get_by_role("dialog", name="获取账号信息")).to_be_visible()
    other.get_by_role("button", name="复制示例", exact=True).click()
    return_from_session(other, other)
    expect(other.get_by_role("button", name="粘贴", exact=True)).to_be_enabled()
    expect(page.get_by_role("button", name="粘贴", exact=True)).to_be_disabled()
    other.reload(wait_until="networkidle")
    expect(other.get_by_role("dialog", name="获取账号信息")).not_to_be_visible()
    empty = other.get_by_role("button", name="粘贴", exact=True)
    with page.expect_popup() as opened:
        trigger = page.locator(".example-source a") if via_link else page.get_by_role("button", name="去复制")
        trigger.press("Enter")
    source = opened.value
    expect(source.locator(".session-sheet")).to_be_visible()
    page.get_by_role("button", name="去复制").click()
    assert len(page.context.pages) == 3  # checkout, separate checkout and a single example
    source.get_by_role("button", name="复制示例", exact=True).click()
    expect(page.get_by_role("button", name="粘贴", exact=True)).to_be_enabled()
    expect(empty).to_be_disabled()
    other.locator(".session-value").focus()
    other.keyboard.press("Control+v")
    expect(other.get_by_role("button", name="验证账号信息")).to_be_disabled()
    other.close()

    # An unrelated paste or file drop must not be read, even after a simulated copy.
    for kind in ["paste", "drop"]:
        result = page.locator(".session-value").evaluate("""(area, kind) => {
            let read = false;
            const event = new Event(kind, {bubbles: true, cancelable: true});
            const prop = kind === 'drop' ? 'dataTransfer' : 'clipboardData';
            Object.defineProperty(event, prop, {get() { read = true; return null; }});
            return {blocked: !area.dispatchEvent(event), read};
        }""", kind)
        assert result == {"blocked": True, "read": False}, result
    expect(page.get_by_role("button", name="验证账号信息")).to_be_disabled()
    with source.expect_event("close"):
        page.get_by_role("button", name="清空").click()
    expect(page.get_by_role("button", name="粘贴", exact=True)).to_be_disabled()
    source = get_session(page)
    source.close()
    expect(page.get_by_role("button", name="验证账号信息")).to_be_disabled()
    source = get_session(page, blocked=True)
    return_from_session(page, source, escape=True)
    expect(page.get_by_role("button", name="粘贴", exact=True)).to_be_disabled()
    print("示例独立、外部内容拦截、清空和关闭通过", flush=True)


def check_review(page, check_bill, via_link, modifier):
    consent = page.get_by_role("checkbox")
    confirm = page.get_by_role("dialog", name="确认订阅信息")
    def button(label):
        return page.get_by_role("button", name=label, exact=True)

    def no_order():
        expect(page.locator(".order-id, .cashier")).to_have_count(0)
        expect(page.locator("form.review")).to_be_visible()

    check_alipay(page)
    check_bill(page.locator(".review-bill"))
    expect(page.locator("textarea, input:not([type=checkbox]), [contenteditable]")).to_have_count(0)
    expect(page.get_by_role("textbox")).to_have_count(0)
    expect(page.locator("main")).not_to_contain_text("手机号")
    expect(consent).not_to_be_checked()
    assert page.locator(".account-field").bounding_box()["y"] < page.locator(".demo-method").bounding_box()["y"]
    expect(button("验证账号信息")).to_be_disabled()
    expect(button("粘贴")).to_be_disabled()
    expect(button("填入示例")).to_have_count(0)
    if via_link:
        address = page.locator(".example-source a")
        expect(address).to_have_text(page.url + "#example")
        expect(address).to_have_attribute("href", page.url + "#example")
        expect(address).to_have_attribute("target", "_blank")
        expect(address).to_have_attribute("rel", "noopener noreferrer")
        source = get_session(page, via_link=True)
        expect(page.locator(".session-sheet")).to_have_count(0)
        return_from_session(page, source, escape=True)
    source = get_session(page)
    return_from_session(page, source, escape=True)
    expect(button("验证账号信息")).to_be_disabled()
    expect(button("粘贴")).to_be_disabled()
    no_order()
    buy = button("立即购买")
    buy.click()
    expect(button("去复制")).to_be_focused()
    expect(page.locator("#account-hint")).to_contain_text("去复制")
    no_order()
    paste_example(page, blocked=True, via_link=via_link)
    button("验证账号信息").click()
    expect(button("验证中")).to_be_disabled()
    expect(buy).to_be_disabled()
    button("清空").click()
    page.clock.fast_forward(2000)
    expect(confirm).not_to_be_visible()
    expect(button("验证账号信息")).to_be_disabled()
    expect(page.locator(".example-account")).not_to_contain_text("demo@example.com")
    expect(button("粘贴")).to_be_disabled()
    paste_example(page, via_link=via_link, modifier=modifier)
    expect(confirm).not_to_be_visible()
    expect(page.locator(".example-account")).to_contain_text("demo@example.com")
    buy.click()
    verify_button = button("验证账号信息")
    expect(verify_button).to_be_focused()
    no_order()
    page.evaluate("""() => {
        const hint = document.querySelector('#account-hint');
        window.verificationSteps = [];
        new MutationObserver(() => verificationSteps.push(hint.textContent))
            .observe(hint, {childList: true, characterData: true, subtree: true});
    }""")
    verify_button.dblclick(delay=25)
    expect(button("验证中")).to_be_disabled()
    expect(confirm).not_to_be_visible()
    expect(confirm).to_be_visible()
    steps = page.evaluate("verificationSteps")
    assert "正在核对" in steps[0] and "验证成功" in steps[1], steps
    for item in ("模拟验证成功", "充值账号", "demo@example.com", "充值产品", "1 个月", "已有有效会员"):
        expect(confirm).to_contain_text(item)
    check_bill(confirm)
    # Hover the bottom edge. Translating the button would toggle :hover every frame.
    confirm_action = button("确认此账号")
    page.mouse.move(0, 0)
    box = confirm_action.bounding_box()
    page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] - 1)
    positions = confirm_action.evaluate("""async element => {
        const y = new Set();
        for (let i = 0; i < 5; i++) {
            await new Promise(resolve => requestAnimationFrame(resolve));
            y.add(element.getBoundingClientRect().top);
        }
        return [...y];
    }""")
    assert positions == [box["y"]], positions
    button("返回修改").click()
    no_order()
    verify_button.click()
    confirm.get_by_role("button", name="关闭").click()
    no_order()
    verify_button.click()
    check_bill(confirm)
    page.keyboard.press("Escape")
    expect(confirm).not_to_be_visible()
    expect(verify_button).to_be_focused()
    no_order()
    verify_button.click()
    check_bill(confirm)
    button("确认此账号").dblclick(delay=25)
    expect(confirm).not_to_be_visible()
    expect(page.locator("#account-hint")).to_contain_text("已确认")
    expect(page.locator(".example-account.confirmed")).to_contain_text("demo@example.com")
    expect(page.locator(".review-bill .bill-account dd")).to_have_text("demo@example.com")
    expect(consent).not_to_be_checked()
    no_order()
    buy.click()
    expect(consent).to_be_focused()
    expect(page.locator("#consent-error")).to_be_visible()
    button("《购买须知》").click()
    notice = page.get_by_role("dialog", name="购买须知")
    expect(notice).to_be_visible()
    expect(notice).to_contain_text("支付宝")
    check_payment_copy(page)
    page.keyboard.press("Escape")
    expect(consent).not_to_be_checked()
    consent.check()
    button("重新填写").click()
    expect(page.locator(".example-account")).not_to_contain_text("demo@example.com")
    buy.click()
    no_order()
    paste_example(page, double=True)
    verify_button.click()
    button("确认此账号").click()
    no_order()
    check_alipay(page)
    check_bill(page.locator(".review-bill"))
    buy.dblclick(delay=25)
    expect(page.get_by_role("heading", name="等待支付")).to_be_visible()
    expect(page.locator(".order-id")).to_have_count(1)
    check_bill(page.locator(".order-bill"))


def verify(browser, base, width, name, plan_id, price, *, via_link=True, check_catalog=True):
    context = browser.new_context(viewport={"width": width, "height": 840}, locale="zh-CN",
                                  reduced_motion="reduce", service_workers="block")
    issues = []
    # No external requests, business routes, original app modules or API traffic.
    def local_only(route):
        request = route.request
        url = urlsplit(request.url)
        if (url.netloc != urlsplit(base).netloc or request.method != "GET"
                or url.path.startswith(("/api/", "/v1/", "/payment/", "/src/"))
                or request.resource_type in ("xhr", "fetch")):
            issues.append("unexpected request")
            route.abort()
        else:
            route.continue_()

    context.route("**/*", local_only)
    context.add_init_script("""
        window.clipboardAccesses = 0;
        Object.defineProperty(navigator, 'clipboard', {get() {
            window.clipboardAccesses += 1;
            throw new Error("Clipboard access not allowed");
        }});
    """)
    page = context.new_page()
    page.clock.install()
    page.set_default_timeout(7000)
    page.on("pageerror", lambda _: issues.append("uncaught exception"))
    page.goto(base + "/topup/demo/", wait_until="networkidle")
    check_payment_copy(page)
    expect(page.locator(".starting-price")).to_have_text("¥139/月起")
    assert page.evaluate("scrollY") == 0
    expect(page.locator(".selected-plan")).to_have_attribute("data-plan", "plus")
    page.locator(".hero-art img").evaluate("img => img.decode()")
    if check_catalog and width == 1440:
        verify_plan_buttons(page)
    if check_catalog:
        verify_pro(page, base)
        verify_guides(page)
        verify_selection(page, width)
        verify_four_plans(page, base, width)
    else:
        page.get_by_role("link", name="选择套餐", exact=True).click()
        page.wait_for_url(base + "/topup/demo/#plans")
    page.get_by_role("button", name="选择 " + name, exact=True).click()
    page.get_by_role("link", name="立即购买", exact=True).click()
    page.wait_for_load_state("networkidle")
    assert page.url == base + "/topup/demo/checkout/?plan=" + plan_id
    expect(page.locator(".product-caption h2")).to_have_text("ChatGPT " + name)
    expect(page.locator(".product-art")).to_be_visible()
    if plan_id == "pro500":
        page.locator(".product-art").evaluate("""async el => {
            const image = new Image()
            image.src = getComputedStyle(el).backgroundImage.slice(5, -2)
            await image.decode()
            if (image.naturalWidth !== 320) throw Error("missing gold card")
        }""")
    else:
        position = {"plus": "0%", "pro100": "50%", "pro200": "100%"}[plan_id]
        expect(page.locator(".product-art")).to_have_css("background-position-x", position)
    expect(page.locator(".review-bill .total dd")).to_have_text(price)

    def click(label):
        page.get_by_role("button", name=label, exact=True).click()

    def check_privacy():
        assert not issues, issues
        assert len(context.pages) == 1
        assert page.evaluate("localStorage.length + sessionStorage.length") == 0
        assert not context.cookies()
        assert page.evaluate("window.clipboardAccesses") == 0
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")

    def check_bill(container):
        expect(container.locator(".order-plan dd")).to_have_text("ChatGPT " + name)
        expect(container.get_by_text("支付宝", exact=True)).to_be_visible()
        expect(container.locator(".total dd")).to_have_text(price)
        expect(container.get_by_text("¥0", exact=True)).to_be_visible()

    bill = page.locator(".order-bill")

    def check_order(heading, order_id):
        expect(page.get_by_role("heading", name=heading, exact=True)).to_be_visible()
        expect(bill.locator(".order-id")).to_have_text(order_id)
        check_bill(bill)
        if heading == "等待支付":
            expect(page.locator(".progress [aria-current]")).to_contain_text("模拟支付")
            check_alipay(page)
            expect(page.locator(".scan-channel")).to_contain_text("支付宝")
        else:
            expect(page.locator(".progress [aria-current]")).to_contain_text("支付结果")
            expect(page.get_by_text("未实际扣款，未开通会员。", exact=True)).to_be_visible()
        check_privacy()

    def new_order():
        expect(page.get_by_role("checkbox")).not_to_be_checked()
        expect(page.locator(".order-id")).to_have_count(0)
        check_alipay(page)
        paste_example(page, blocked=True)
        click("验证账号信息")
        # Skip the local animation delays for repeated expiry and reset orders.
        page.clock.fast_forward(810)
        expect(page.locator("#account-hint")).to_contain_text("验证成功")
        page.clock.fast_forward(500)
        click("确认此账号")
        page.get_by_role("checkbox").check()
        click("立即购买")
        return bill.locator(".order-id").inner_text()

    if width == 1440 and check_catalog:
        check_session_isolation(page, via_link)
    requests = []
    page.on("request", lambda r: requests.append((r.resource_type, urlsplit(r.url).path)))
    context.set_offline(True)
    check_review(page, check_bill, via_link, "Control" if plan_id == "pro100" else "Meta")
    order_id = bill.locator(".order-id").inner_text()
    check_order("等待支付", order_id)
    timer = page.locator(".time-left time")
    assert timer.inner_text() in ("02:00:00", "01:59:59")
    created = bill.locator(".created-at time").get_attribute("datetime")
    assert created
    expect(bill.locator(".paid-at")).to_have_count(0)
    expect(bill.locator(".order-count dd")).to_have_text("1 份 · 1 个月")
    expect(page.locator(".scan-art")).to_be_visible()
    if check_catalog:
        click("选中订单号")
        assert page.evaluate("getSelection().toString()") == order_id
        click("帮助与客服")
        support = page.get_by_role("dialog", name="订单帮助与客服")
        expect(support).to_contain_text("2 小时")
        link = support.get_by_role("link", name="查看客服微信")
        expect(link).to_have_attribute("href", "/topup/demo/#contact")
        expect(link).to_have_attribute("target", "_blank")
        page.keyboard.press("Escape")
        expect(page.get_by_role("button", name="帮助与客服")).to_be_focused()
    expect(page.locator(".scan-demo")).to_have_attribute("data-method", "alipay")
    expect(page.locator(".scan-art")).to_have_attribute("aria-label", re.compile("支付宝"))
    click("收起扫码示意图")
    expect(page.locator(".scan-art")).not_to_be_visible()
    expect(page.get_by_role("button", name="模拟扫码成功")).to_have_count(0)
    expect(page.get_by_role("button", name="模拟支付失败")).to_have_count(0)
    page.clock.fast_forward(61000)
    assert "01:58:50" <= timer.inner_text() <= "01:58:59"
    check_alipay(page)
    expect(bill.locator(".created-at time")).to_have_attribute("datetime", created)
    click("继续支付")
    expect(page.get_by_role("button", name="继续支付")).to_be_disabled()
    expect(page.locator(".scan-art")).to_have_count(0)
    expect(page.get_by_role("button", name="模拟扫码成功")).to_have_count(0)
    check_order("等待支付", order_id)
    click("模拟支付失败")
    check_order("模拟支付失败", order_id)
    page.clock.fast_forward(60000)
    page.get_by_role("button", name="重试支付").dblclick(delay=25)
    check_order("等待支付", order_id)
    assert "01:57:50" <= timer.inner_text() <= "01:57:59"
    click("模拟扫码成功")
    check_order("模拟支付成功", order_id)
    paid = bill.locator(".paid-at time").get_attribute("datetime")
    assert paid > created
    expect(timer).to_have_count(0)
    expect(page.get_by_role("button", name="模拟扫码成功")).to_have_count(0)
    countdown = page.locator(".view-order [role=timer]")
    expect(countdown).to_have_text("5 秒")
    expect(page.get_by_role("radio")).to_have_count(0)
    if plan_id == "plus":
        page.clock.fast_forward(3100)
        expect(countdown).to_have_text("2 秒")
        expect(page.locator(".receipt")).to_have_count(0)
        page.clock.fast_forward(2000)
    else:
        click("查看订单")
    receipt = page.locator(".receipt")
    expect(receipt.get_by_role("heading", name="订单详情")).to_be_visible()
    expect(receipt).to_contain_text("模拟支付成功")
    expect(page).to_have_url(base + "/topup/demo/checkout/?plan=" + plan_id + "#order")
    assert page.evaluate("getComputedStyle(document.querySelector('.fulfillment svg')).animationName") == "none"
    expect(bill.locator(".created-at time")).to_have_attribute("datetime", created)
    expect(bill.locator(".paid-at time")).to_have_attribute("datetime", paid)
    expect(receipt.get_by_role("status")).to_have_text("充值处理中")
    expect(receipt.locator(".notification")).to_have_count(0)
    expect(page.locator(".cashier, .submit, form")).to_have_count(0)
    page.clock.fast_forward(3500)
    progress = receipt.get_by_role("progressbar")
    expect(progress).to_have_attribute("value", re.compile(r"^(?:[4-7][0-9]|8[0-4])$"), timeout=2000)
    expect(receipt.locator(".notification")).to_have_count(0)
    page.clock.fast_forward(4500)
    expect(receipt.get_by_role("status")).to_have_text("模拟充值完成")
    expect(progress).to_have_attribute("value", "100")
    check_bill(bill)
    expect(bill.locator(".order-id")).to_have_text(order_id)
    expect(bill).to_contain_text("demo@example.com")
    for text in ("未发送邮件", "未实际扣款", "未开通会员", order_id, name, price):
        expect(receipt.locator(".notification")).to_contain_text(text)
    expect(page.locator(".cashier, .submit, form")).to_have_count(0)
    check_privacy()
    assert not requests, requests

    context.set_offline(False)
    page.reload(wait_until="networkidle")
    expect(receipt).to_have_count(0)
    assert page.url == base + "/topup/demo/checkout/?plan=" + plan_id
    expect(page.locator("main")).not_to_contain_text(order_id)
    for before_expiry in (None, "收起扫码示意图", "模拟支付失败"):
        expired_id = new_order()
        if before_expiry:
            click(before_expiry)
        page.clock.fast_forward(7200000)
        check_order("模拟订单已超时", expired_id)
        expect(page.locator(".scan-art, [role=timer], input[type=radio]")).to_have_count(0)
        for label in ("模拟扫码成功", "重试支付", "继续支付"):
            expect(page.get_by_role("button", name=label)).to_have_count(0)
        click("重新下单")
    cancel_id = new_order()
    assert cancel_id != expired_id and timer.inner_text() in ("02:00:00", "01:59:59")
    click("取消支付")
    check_order("模拟订单已取消", cancel_id)
    click("重新下单")
    new_id = new_order()
    assert new_id != cancel_id
    click("模拟支付失败")
    click("取消订单")
    check_order("模拟订单已取消", new_id)
    # Exercise reload at each intermediate state once per engine. Jump Date only
    # to mimic returning from sleep before delayed timer callbacks have fired.
    if width == 1440 and check_catalog:
        def reset():
            check_privacy()
            page.reload(wait_until="networkidle")
            expect(page.locator(".order-id, .cashier, .receipt, dialog[open]")).to_have_count(0)
            expect(page.get_by_role("checkbox")).not_to_be_checked()
            expect(page.get_by_role("button", name="去复制")).to_be_enabled()
            expect(page.get_by_role("button", name="粘贴")).to_be_disabled()
            expect(page.locator(".review-bill .total dd")).to_have_text(price)

        def jump_past_deadline():
            timestamp = page.evaluate("Date.now()") / 1000 + 7201
            page.clock.set_system_time(datetime.fromtimestamp(timestamp, timezone.utc))

        reset()
        source = get_session(page)
        source.get_by_role("button", name="复制示例", exact=True).click()
        return_from_session(page, source)
        click("立即购买")
        expect(page.get_by_role("button", name="粘贴")).to_be_focused()
        expect(page.locator(".order-id")).to_have_count(0)
        reset()
        paste_example(page)
        click("验证账号信息")
        reset()
        new_order()
        reset()
        new_order()
        click("模拟支付失败")
        reset()
        new_order()
        click("模拟扫码成功")
        reset()
        new_order()
        click("模拟扫码成功")
        click("查看订单")
        reset()
        # A late wake must never expire an already paid order.
        retried_id = new_order()
        click("模拟支付失败")
        click("重试支付")
        check_alipay(page)
        click("模拟扫码成功")
        jump_past_deadline()
        page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
        expect(receipt.get_by_role("status")).to_have_text("充值处理中")
        check_bill(bill)
        expect(bill.locator(".order-id")).to_have_text(retried_id)
        page.clock.fast_forward(8100)
        expect(receipt.get_by_role("status")).to_have_text("模拟充值完成")
        reset()
        late_id = new_order()
        jump_past_deadline()
        page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
        check_order("模拟订单已超时", late_id)
        reset()
        late_id = new_order()
        page.evaluate("""() => {
            const start = Date.now();
            Date.now = () => start + 7200000;
            document.querySelector('.cashier-options button:last-child').click();
        }""")
        check_order("模拟订单已超时", late_id)
        reset()
        # Run the late click in the same JS task as the clock change.
        late_id = new_order()
        expect(page.locator(".scan-art")).to_be_visible()
        page.evaluate("""() => {
            const start = Date.now();
            Date.now = () => start + 7200000;
            document.querySelector('.cashier .btn.primary').click();
        }""")
        check_order("模拟订单已超时", late_id)
        print("刷新各阶段、后台恢复及临界付款拦截通过", flush=True)

    page.get_by_role("link", name="重选套餐").click()
    page.wait_for_url(base + "/topup/demo/#plans", wait_until="networkidle")
    target = page.locator("#plans").bounding_box()
    assert page.locator("header").bounding_box()["height"] <= target["y"] < 150
    check_privacy()
    context.close()
    print(f"{width}px · {name} · 支付宝 通过", flush=True)


if __name__ == "__main__":
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--base", default="http://127.0.0.1:5173")
    parser.add_argument("--browser", choices=["chrome", "chromium", "webkit"], default="chrome")
    parser.add_argument("--full", action="store_true", help="Run each plan with Alipay at three widths")
    parser.add_argument("--payment-only", action="store_true", help="Use only the built-in example button. Skip separate source-link checks.")
    args = parser.parse_args()
    base = args.base.rstrip("/")
    if urlsplit(base).hostname not in {"localhost", "127.0.0.1", "::1"}:
        parser.error("Only local servers are supported.")
    with sync_playwright() as p:
        browser = (p.webkit.launch() if args.browser == "webkit" else
                   p.chromium.launch(channel=args.browser if args.browser == "chrome" else None))
        # Each run closes its context. Playwright handles final browser shutdown.
        plans = [("Plus", "plus", "¥139"), ("Pro 100", "pro100", "¥640"), ("Pro 200", "pro200", "¥1,300"), ("Pro 500", "pro500", "¥3,200")]
        if args.payment_only:
            print("仅测试内置示例按钮与支付流程，未检查账号外链", flush=True)
        for index, width in enumerate([1440, 390, 320]):
            for plan in (plans if args.full else [plans[index]]):
                verify(browser, base, width, *plan, via_link=not args.payment_only,
                       check_catalog=not args.full or plan == plans[0])
