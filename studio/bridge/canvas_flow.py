"""Native nodes on the local account. Cancel, requote, confirm and inspect the task."""
import json
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright
from manual_flow import open_studio, out, video, prompt

kind = '视频' if video else '图片'
prefix = 'canvas-video' if video else 'canvas-image'

def run(browser):
    page,w = open_studio(browser)
    page.set_default_timeout(14000)
    log,errors=[],[]
    page.on('response',lambda r: log.append(r) if urlsplit(r.url).path.startswith('/api/ai/media/') else None)
    page.on('response',lambda r: errors.append([r.status,urlsplit(r.url).path]) if r.status>=400 else None)
    def responses(suffix):
        return [r for r in log if urlsplit(r.url).path.endswith('/'+suffix)]
    def snap(stage):
        page.screenshot(path=str(out/(prefix+'-'+stage+'.png')),animations='disabled')
    def button(text):
        return w.get_by_role('button',name=text,exact=True).filter(visible=True).first
    button('返回工作台').click()
    w.get_by_text('画布模式',exact=True).filter(visible=True).first.click()
    w.get_by_text('生成'+kind,exact=True).filter(visible=True).first.click()
    w.locator('[contenteditable=true]:visible').first.fill('纯色画面，固定镜头，无声。' if video else prompt)
    button('生成'+kind).click()
    button('继续生成').wait_for()
    snap('01-cancel')
    button('取消').click()
    button('继续生成').wait_for(state='hidden')
    assert not responses('generate')
    button('生成'+kind).click()
    button('继续生成').wait_for()
    snap('02-review')
    fresh=[r.json()['data'] for r in responses('price') if r.request.post_data_json.get('fresh')]
    assert len(fresh)==2 and fresh[0]['revision'] != fresh[1]['revision']
    assert not responses('generate')
    with page.expect_response(lambda r:r.url.endswith('/api/ai/media/generate')) as pending:
        button('继续生成').click()
    sent=pending.value
    assert sent.status==200
    data=sent.request.post_data_json
    assert data['creditLimit']=={'maximum':fresh[-1]['totalAmount'],'revision':fresh[-1]['revision']}
    task=data['taskId']
    assert sent.json()['data']['taskId']==task
    result=None
    for _ in range(85):
        page.wait_for_timeout(250)
        states=[state for r in responses('tasks/status') for state in r.json()['data'] if state['taskId']==task]
        if states and states[-1]['state']=='succeeded':
            result=states[-1]['result']
            break
    assert result and result['code']==200
    assert len(responses('generate'))==1
    file=result['data'][0]
    assert file['mediaType']==('video' if video else 'image')
    page.wait_for_timeout(1000)
    snap('03-delivery')
    if not video:
        assert w.locator('img:visible').evaluate_all('xs=>xs.some(x=>x.naturalWidth===1024 && x.naturalHeight===1024)')
    summary={'service':'local fixtures only','entry':'native canvas','model':data['modelId'],
             'canceledBeforeSubmit':True,'distinctFreshRevisions':len(fresh),'submittedApprovedRevision':True,
             'units':data['creditLimit']['maximum'],'runsBeforeApproval':0,'runsAfterApproval':1,
             'taskState':'succeeded','mediaType':file['mediaType'],'mime':file['mimeType'],'httpErrors':errors}
    (out/(prefix+'-ui.json')).write_text(json.dumps(summary,indent=2,ensure_ascii=False))
    print(json.dumps(summary,ensure_ascii=False))

if __name__=='__main__':
    with sync_playwright() as engine:
        browser=engine.chromium.launch(headless=True)
        try:
            run(browser)
        except Exception:
            for page in browser.contexts[-1].pages:
                page.screenshot(path=str(out/(prefix+'-diagnostic.png')),animations='disabled')
                print(page.frames[-1].locator('body').inner_text()[:430])
            raise
        finally:
            browser.close()
