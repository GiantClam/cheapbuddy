"""Check that the running request and queued request keep separate model choices."""
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect
from composer import login, shot
import argparse
import re

args=argparse.ArgumentParser()
args.add_argument('--second',action='store_true',help='require two fixture models instead of auto/manual selection')
dual=args.parse_args().second
tag='A07-two-models' if dual else 'A07-automatic-to-manual'
records=[]


def record(req):
    if urlsplit(req.url).path!='/api/agent' or req.method!='POST':
        return
    data=req.post_data_json
    records.append({'auto':bool(data.get('studioAuto')), 'model':data.get('modelId'),
                    'behavior':data.get('streamingBehavior'), 'queued':bool(data.get('expectedRunId'))})
    print('local agent',records[-1],flush=True)


def verify(page):
    frame=login(page)
    page.on('request',record)
    frame.locator('.promptCard textarea').first.fill('排队时选择模型')
    frame.locator('.sendButton').first.click()
    frame.get_by_text(re.compile('本地模型回执.*1')).first.wait_for(timeout=16500)
    frame.locator('.stopButton:visible').first.wait_for(state='hidden')
    editor=frame.locator('.messageInput:visible [contenteditable=true]').first
    trigger=frame.locator('.messageInput:visible .modelButton').first
    selector=frame.locator('.agentModels:visible').first
    trigger.click()
    selector.wait_for()
    options=selector.locator('.agentModelList button:visible')
    labels=options.all_inner_texts()
    print('model choices',labels,flush=True)
    assert len(labels)>=1
    if dual:
        options.first.evaluate('button=>button.click()')
    else:
        switch=selector.locator('.autoChoice input')
        if not switch.is_checked():
            switch.evaluate('input=>input.click()')
    editor.click(position={'x':14,'y':8})
    page.keyboard.insert_text('这轮继续生成')
    editor.press('Enter')
    frame.locator('.studioQueueMode:visible').first.wait_for()
    frame.locator('.queueFollowUp').first.evaluate('radio=>radio.click()')
    trigger.evaluate('btn=>btn.click()')
    selector.locator('.runningScopeHint').wait_for()
    shot(page,tag+'-menu')
    if dual and len(labels)<2:
        selector.locator('.moreModels').evaluate('button=>button.click()')
        more=selector.locator('.additionalModels')
        more.locator('.otherSearch').fill('demo2')
        expected=more.locator('button:visible').first.inner_text()
        print('filtered model',expected,flush=True)
        shot(page,tag+'-search')
    else:
        expected=labels[1 if dual else 0]
    options.filter(has=frame.get_by_text(expected.split('\n')[0],exact=True)).first.evaluate('button=>button.click()')
    editor.click(position={'x':14,'y':8})
    page.keyboard.insert_text('使用选中的模型排下一轮')
    editor.press('Enter')
    row=frame.locator('.queueMessage:visible').filter(has_text='使用选中的模型排下一轮')
    row.wait_for()
    expect(row.locator('.queueModelBadge')).not_to_contain_text('自动')
    shot(page,tag+'-queued')
    frame.get_by_text(re.compile('本地模型回执.*3')).first.wait_for(timeout=17000)
    frame.locator('.stopButton:visible').first.wait_for(state='hidden')
    assert len(records)==3
    initial,queued=records[1:]
    assert initial['queued'] is False and queued['queued'] is True and queued['behavior']=='followUp'
    assert queued['auto'] is False and queued['model']
    if dual:
        assert initial['model']!=queued['model']
    else:
        assert initial['auto'] is True
    shot(page,tag+'-complete')
    page.locator('.entry-header .text-button').click()
    page.locator('.entry-card h1').wait_for()


with sync_playwright() as p:
    browser=p.chromium.launch(headless=True)
    ctx=browser.new_context(viewport={'width':1366,'height':800},locale='zh-CN',service_workers='block',reduced_motion='reduce')
    ctx.route('**/*',lambda route:route.continue_() if urlsplit(route.request.url).hostname=='127.0.0.1' else route.abort())
    page=ctx.new_page()
    page.set_default_timeout(5500)
    try:
        verify(page)
    except Exception:
        if not page.locator('input[type=password]').count():
            shot(page,tag+'-diagnostic')
        raise
    finally:
        browser.close()
