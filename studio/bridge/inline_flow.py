"""Exercise the local streamed tool fixture and the original inline production card."""
import json
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright
from manual_flow import open_studio, out, video

prefix='inline-video' if video else 'inline-image'
query=('请生成一段 4 秒无声视频，画幅 16:9，单镜头，纯色画面。CB_LOCAL_VIDEO_42' if video
       else '请生成一张正方形图片，色块与圆形的抽象构图。CB_LOCAL_IMAGE_42')

def run(browser):
    page,w=open_studio(browser)
    page.set_default_timeout(15000)
    responses,errors=[],[]
    def onresponse(r):
        path=urlsplit(r.url).path
        if r.status>=400:
            errors.append([r.status,path])
        if path.startswith('/api/faristudio/') and path.rsplit('/',1)[1] in ['mediaEstimate','quote','run','receipt']:
            responses.append(r)
    page.on('response',onresponse)
    def calls(name):
        return [r for r in responses if urlsplit(r.url).path.endswith('/'+name)]
    def snap(stage):
        page.screenshot(path=str(out/(prefix+'-'+stage+'.png')),animations='disabled')
    def button(text):
        return w.get_by_role('button',name=text,exact=True).filter(visible=True).first
    def click(text):
        w.get_by_text(text,exact=True).filter(visible=True).first.click()

    button('返回工作台').click()
    click('对话模式')
    editor=w.locator('[contenteditable=true]:visible').first
    editor.wait_for()
    page.wait_for_load_state('networkidle')
    editor.fill(query)
    with page.expect_response(lambda r:urlsplit(r.url).path=='/api/agent') as sent:
        button('发送消息').click()
    assert sent.value.status==200

    w.get_by_text('预计最多消耗',exact=False).filter(visible=True).first.wait_for()
    snap('01-offer')
    assert not calls('run')
    estimated=calls('mediaEstimate')[-1].json()['data']
    with page.expect_response(lambda r:r.url.endswith('/api/faristudio/run')) as run:
        button('确认生成').click()
    assert run.value.status==200
    quote=calls('quote')[-1].json()['data']
    assert estimated['price']['revision']==quote['revision']
    assert estimated['price']['credits']==quote['credits']
    assert run.value.request.post_data_json['quoteId']==quote['id']
    snap('02-approved')
    w.get_by_text('任务完成',exact=True).filter(visible=True).first.wait_for(timeout=25000)
    click('参数与制作配额')
    w.get_by_text('已结算',exact=False).filter(visible=True).first.wait_for()
    page.wait_for_timeout(300)
    snap('03-receipt')
    if video:
        w.locator('.deliveredMedia .playCover:visible').first.click()
        result=w.locator('.deliveredMedia video:visible').first
        for _ in range(36):
            page.wait_for_timeout(160)
            if result.evaluate('el=>el.currentTime>0.35'):
                break
        snap('04-playback')
        dimensions=result.evaluate('el=>[el.videoWidth,el.videoHeight]')
        seconds=result.evaluate('el=>el.duration')
        assert seconds==4 and result.evaluate('el=>el.currentTime>0')
    else:
        dimensions=[1024,1024]
        assert w.locator('img:visible').evaluate_all('xs=>xs.some(x=>x.naturalWidth===1024 && x.naturalHeight===1024)')
    assert len(calls('run'))==1
    receipt=calls('receipt')[-1].json()['data']
    assert receipt=={'status':'settled','reserved':quote['credits'],'charged':quote['credits']}
    summary={'service':'local fixtures only','entry':'inline chat','tool':'studio_plan_video' if video else 'studio_plan_image',
             'model':estimated['parameters']['modelId'],'previewUnits':estimated['price']['credits'],'confirmedUnits':quote['credits'],
             'unchangedRevision':True,'runsBeforeApproval':0,'runsAfterApproval':1,'receipt':receipt,
             'pixels':dimensions,'httpErrors':errors}
    if video:
        summary.update(seconds=seconds,played=True)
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
                print(page.frames[-1].locator('body').inner_text()[:490])
            raise
        finally:
            browser.close()
