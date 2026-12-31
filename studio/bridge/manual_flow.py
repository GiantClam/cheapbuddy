"""Local fixtures only. Drive the existing site through the manual production flow."""
import json
import re
import sys
import subprocess
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[2]
out = root / "test-results/bridge"
out.mkdir(parents=True, exist_ok=True)
base = "http://127.0.0.1:4780/chat/"
prompt = "本地测试图案，方形构图，暖色圆形和蓝绿色色块。"


def open_studio(browser):
    page = browser.new_page(locale="zh-CN", viewport={"width": 1440, "height": 960},
                            reduced_motion="reduce", service_workers="block")
    page.set_default_timeout(9000)
    page.route("**/*", lambda route: route.continue_() if urlsplit(route.request.url).hostname == "127.0.0.1" or
               urlsplit(route.request.url).scheme in ("data", "blob") else route.abort())
    page.goto(base, wait_until="networkidle")
    page.get_by_text("登录后继续", exact=True).click()
    page.locator("input[type=email]").fill("tester42@example.invalid")
    # The existing local test launcher publishes its own synthetic login.
    value = re.search(r"login.password!=='([^']+)'", (root / "studio/local.mjs").read_text()).group(1)
    page.locator("input[type=password]").fill(value)
    page.locator("input[type=password]").press("Enter")
    page.locator("select").first.select_option(label="Local Studio · 钱包")
    page.get_by_text("进入对话", exact=True).click()
    page.locator("iframe").first.wait_for()
    workbench = page.frame_locator("iframe").first
    workbench.get_by_text("快速模式", exact=True).first.click(timeout=30000)
    workbench.get_by_role("button", name="视频创作" if video else "图片创作", exact=True).first.click()
    page.wait_for_load_state("networkidle")
    return page, workbench


model = sys.argv[1] if len(sys.argv)>1 else "gpt-image-2.5"
assert model in ("gpt-image-2.5","gpt-image-2.6","MiniMax-H3")
video = model == "MiniMax-H3"
prefix = {"gpt-image-2.5":"manual", "gpt-image-2.6":"image26", "MiniMax-H3":"h3"}[model]

def capture(page, name):
    page.screenshot(path=str(out / (prefix + "-" + name + ".png")), animations="disabled")


def test_flow(browser):
    page, workbench = open_studio(browser)
    responses = []
    failures = []
    page.on("response", lambda r: responses.append(r) if urlsplit(r.url).path in
            ("/api/faristudio/quote", "/api/faristudio/run") else None)
    page.on("response", lambda r: failures.append([r.status, urlsplit(r.url).path]) if r.status >= 400 else None)
    workbench.get_by_text("自动推荐", exact=True).first.click()
    choose=workbench.get_by_role("button",name=re.compile(re.escape(model)+(r"\s+文生视频" if video else r"\s+文生图"))).first
    choose.wait_for()
    capture(page, "01-models")
    choose.click()
    workbench.locator("textarea:visible").first.fill("本地测试视频，固定纯色画面，无声。" if video else prompt)
    button = workbench.get_by_role("button", name=re.compile("^生成 · 最多")).first
    button.wait_for()
    capture(page, "02-prompt")
    notes = workbench.get_by_text("计费说明", exact=True).first
    notes.click()
    capture(page, "03-quoted")
    notes.click()
    assert not [r for r in responses if r.url.endswith("/run")]
    with page.expect_response(lambda r: r.url.endswith("/api/faristudio/run"), timeout=10000) as pending:
        button.click()
    assert pending.value.status == 200
    capture(page, "04-submitted")
    output = workbench.locator(".output .detail video" if video else
                               ".output .detail .resultMedia img, .output .detail .mediaSurface img").first
    output.wait_for(timeout=20000)
    if video:
        output.evaluate("el => { el.muted = true; return el.play() }")
        page.wait_for_timeout(450)
        size = output.evaluate("el => [el.videoWidth, el.videoHeight]")
        assert output.evaluate("el => el.currentTime > 0")
    else:
        output.evaluate("el => el.decode()")
        size = output.evaluate("el => [el.naturalWidth, el.naturalHeight]")
        assert size == [1024, 1024]
    capture(page, "05-delivery")
    with page.expect_download(timeout=8000) as download:
        workbench.locator(".output .detail a[download]").first.click()
    filename = out / (prefix + ("-06-video.mp4" if video else "-06-image.png"))
    download.value.save_as(filename)
    data = filename.read_bytes()
    if video:
        metadata = json.loads(subprocess.check_output([str(root/".local/bin/ffprobe"), "-v", "error",
            "-show_entries", "stream=codec_name,width,height,duration", "-of", "json", str(filename)]))
        assert len(metadata["streams"]) == 1
        stream = metadata["streams"][0]
        assert stream["codec_name"] == "h264" and [stream["width"],stream["height"]] == size
    else:
        assert data[:8] == bytes.fromhex("89504e470d0a1a0a")
        assert [int.from_bytes(data[i:i+4], "big") for i in (16, 20)] == size

    quotes = [(r.request.post_data_json, r.json()["data"]) for r in responses if r.url.endswith("/quote")]
    preview = [answer for params, answer in quotes if params.get("preview")][-1]
    firm = [answer for params, answer in quotes if not params.get("preview")][-1]
    assert preview["credits"] > 0 and preview["credits"] == firm["credits"]
    assert preview["revision"] == firm["revision"]
    runs = [r for r in responses if r.url.endswith("/run")]
    assert len(runs) == 1 and runs[0].request.post_data_json["quoteId"] == firm["id"]
    assert runs[0].json()["data"]["taskId"]
    assert quotes[-1][0]["parameters"]["modelId"] == model
    summary = {
        "service": "local fixtures only", "model": quotes[-1][0]["parameters"]["modelId"],
        "previewUnits": preview["credits"], "confirmedUnits": firm["credits"],
        "unchangedRevision": True, "runsBeforeApproval": 0, "runsAfterApproval": len(runs),
        "taskReceiptReceived": True, "download": filename.name, "pixels": size,
        "httpFailuresAfterOpen": failures,
    }
    if video:
        seconds = quotes[-1][0]["parameters"]["duration"]
        assert float(stream["duration"]) == seconds
        summary.update(seconds=seconds, streams=1, codec=stream["codec_name"], played=True)
    (out / (prefix + "-ui.json")).write_text(json.dumps(summary, indent=2, ensure_ascii=False))
    print(json.dumps(summary, ensure_ascii=False))


if __name__ == "__main__":
    with sync_playwright() as engine:
        browser = engine.chromium.launch(headless=True)
        try:
            test_flow(browser)
        except Exception:
            for page in browser.contexts[-1].pages:
                capture(page, "diagnostic")
                print(page.frames[-1].locator("body").inner_text()[:600])
            raise
        finally:
            browser.close()
