"""Verify local file import, review and the actual share/deep link via the main site."""
import json
import os
import re
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
from playwright.sync_api import sync_playwright, expect

root=Path(__file__).resolve().parents[2]
out=root / 'test-results/market/sharing'
out.mkdir(parents=True, exist_ok=True)
origin='http://127.0.0.1:4780'
studio='http://127.0.0.1:4782'
api=origin+'/chat/api/market/api/v1/'
work=studio+'/api/faristudio/'
password=os.environ['CB_ENTRY_FIXTURE_PASSWORD']
title='本地示例 · 分享三镜头分镜'
fields=dict(name=title,summary='一段素材拆成三个连续镜头',scenario='本地分镜演示',tags=['脚本'],instructions='先询问内容主题，再输出三个镜头的脚本。仅使用文字。')
log=[]
def record(key,**kw):
    log.append(dict(event=key,**kw))
    print(key,kw,flush=True)

def context(browser, width):
    ctx=browser.new_context(viewport={'width':width,'height':860},locale='zh-CN',timezone_id='Asia/Shanghai',service_workers='block')
    ctx.route('**/*',lambda r: r.continue_() if r.request.url.startswith((origin+'/',studio+'/')) else r.abort())
    # Avoid touching the user's real clipboard. Capture exactly what the button writes.
    ctx.add_init_script('''Object.defineProperty(navigator,"clipboard", {value:{async writeText(value){
      if(window.rejectCopy)throw new Error("clipboard blocked"); window.copyAttempt=value;
    }}})''')
    return ctx

def signed_in(ctx, actor):
    r=ctx.request.post(origin+'/api/v1/auth/login',data=dict(email='tester%d@example.invalid'%actor,password=password),max_redirects=0)
    assert r.status==200 and r.json()['data']['user']['id']==actor
    s=ctx.request.post(origin+'/chat/api/session',headers={'Origin':origin,'Authorization':'Bearer '+r.json()['data']['access_token']},data={},max_redirects=0)
    assert s.status==200 and s.json()['userId']==actor

def get(ctx, url, body=None, expected=200):
    assert url.startswith((api,work))
    h={'Origin':studio if url.startswith(work) else origin,'x-toonflow-workspace':'1'}
    r=ctx.request.fetch(url,method='GET' if body is None else 'POST',data=body,headers=h,max_redirects=0)
    assert r.status==expected,(urlsplit(url).path,r.status,expected)
    if r.ok:return r.json()['data']

def enter(page, actor, link):
    page.goto(link,wait_until='networkidle')
    assert not page.locator('iframe').count()
    page.locator('.entry-card a.button').click()
    page.locator('.auth-modal input[type=email]').fill('tester%d@example.invalid'%actor)
    page.locator('.auth-modal input[type=password]').fill(password)
    page.locator('.auth-modal button.full-width').click()
    page.locator('.group-picker select').first.select_option(index=1)
    expected=parse_qs(urlsplit(link).query)['listingId'][0]
    assert parse_qs(urlsplit(page.url).query)['listingId']==[expected]
    page.locator('.group-picker button[type=submit]').click()
    page.locator('.workspace iframe').wait_for(timeout=98000)
    frame=page.locator('.workspace iframe').element_handle().content_frame()
    frame.wait_for_url(studio+'/**',timeout=20000)
    frame.wait_for_load_state('networkidle',timeout=30000)
    assert urlsplit(frame.url).fragment=='/home?fariSection=skills'+('' if expected=='skills' else '&listingId='+expected),urlsplit(frame.url).fragment[:90]
    record('guest-login-and-group',actor=actor,selector=expected)
    return frame

def share(frame, expected):
    frame.evaluate('window.copyAttempt=null')
    frame.locator('.skDetailHeroBtns .skSubtleOutlineBtn').first.click()
    frame.wait_for_function('window.copyAttempt !== null')
    value=frame.evaluate('window.copyAttempt')
    assert value==origin+'/chat/?listingId='+expected,(urlsplit(value).netloc,urlsplit(value).path)
    record('share-link',target=value)
    return value

def shot(page,name):
    page.screenshot(path=out/(name+'.png'),animations='disabled',caret='hide')
    record('screenshot',image=name+'.png')

def latest(ctx):
    rows=get(ctx,api+'admin/skill-market/overview')['reviews'] or []
    return next((r for r in rows if r['title']==title and r['is_free']), None)

def publish(ctx,page,frame):
    matches=[x for x in get(ctx,work+'personalSkills') if x['name']==title]
    if matches:
        assert len(matches)==1
        saved=get(ctx,work+'personalSkills?id='+matches[0]['id'])
        assert fields['instructions'] in saved['instructions']
        frame.locator('.skTab').nth(1).click()
        frame.locator('.skMineCard').filter(has_text=title).locator('.skMiniBtn.accent').first.click()
        record('resume-saved-fixture',actor=43)
    else:
        frame.locator('.skNewBtn').click()
        frame.get_by_role('menuitem',name=re.compile('上传技能|Upload skill')).click()
        file=dict(name='local-storyboard.json',mimeType='application/json',buffer=json.dumps(fields,ensure_ascii=False).encode('utf-8'))
        with page.expect_response(work+'personalSkills/importFile') as response:
            frame.locator('.skUploadModal input[type=file]').set_input_files(file)
        assert response.value.ok
        frame.locator('.skEditorHeroActions .skSubtleOutlineBtn').wait_for()
        shot(page,'01-import')
        with page.expect_response(lambda r:r.url==work+'personalSkills' and r.request.method=='POST') as response:
            frame.locator('.skEditorHeroActions .skSubtleOutlineBtn').click()
        assert response.value.ok
        assert response.value.json()['data']['name']==title
    frame.locator('.skFreeToggle input').check()
    frame.locator('select:has(option[value=script_only])').select_option('script_only')
    frame.locator('.skLicenseCheck input').check()
    expect(frame.locator('.skSafetyHint')).to_contain_text('本地模拟')
    shot(page,'02-before-review')
    with page.expect_response(work+'marketSkills/publish') as result:
        frame.locator('.skEditorBottomBar button[type=submit]').click()
    if not result.value.ok:
        err=result.value.json()
        raise AssertionError((result.value.status, err.get("code"),err.get("message","")[:90]))
    expect(frame.locator('.skNoticeBanner')).to_contain_text('等待管理员审核')
    shot(page,'03-submitted')
    record('import-save-publish',actor=43)

def main(browser):
    author,admin,viewer=[context(browser,width) for width in (1440,1440,390)]
    try:
        signed_in(admin,42)
        p=author.new_page()
        p.set_default_timeout(15000)
        f=enter(p,43,origin+'/chat/?listingId=skills')
        f.locator('.skExploreCard').first.wait_for()
        review=latest(admin)
        if not review:
            # A rerun must never submit unrelated or duplicate drafts.
            publish(author,p,f)
            review=latest(admin)
        assert review and fields['instructions'] in review['instructions']
        lid=review['listing_id']
        assert re.fullmatch(r'mkt\.[a-f0-9]{24}',lid)
        if review['decision']=='pending':
            path=api+'admin/skill-market/reviews/'+str(review['review_id'])
            get(admin,path,{'decision':'approved','feedback':'本机免费分享技能验证'})
            record('approved',actor=42,listing=lid)
        assert latest(admin)['decision']=='approved'
        record('approved-listing-verified',listing=lid,actor=42)
        saved=next(r for r in get(author,work+'personalSkills') if r['name']==title)
        actual=get(author,work+'personalSkills?id='+saved['id'])
        assert actual['instructions']==review['instructions']
        record('private-source-matches-review',revision=saved['revision'])
        p.goto(origin+'/chat/?listingId=skills',wait_until='networkidle')
        f=p.locator('.workspace iframe').element_handle().content_frame()
        f.locator('.skExploreCard').first.wait_for()
        f.locator('.skExploreCard').filter(has_not_text=title).first.click()
        share(f,'skills')
        f.locator('.skBackNav').first.click()
        f.locator('.skSearchInput').fill(title)
        f.locator('.skSearchInput').press('Enter')
        f.locator('.skExploreCard').filter(has_text=title).first.click()
        expected=share(f,lid)
        shot(p,'04-copy')
        f.evaluate('window.rejectCopy=true')
        f.locator('.skDetailHeroBtns .skSubtleOutlineBtn').first.click()
        expect(f.locator('.skDetailPage .skNoticeBanner span')).to_have_text(expected)
        expect(f.locator('.skDetailHeroBtns .skSubtleOutlineBtn').first).to_have_text(re.compile('^分享$|^Share$'),timeout=900)
        shot(p,'05-manual-link')
        peer=viewer.new_page()
        peer.set_default_timeout(15000)
        dest=enter(peer,1,expected)
        expect(dest.locator('.skDetailTitleBlock h1')).to_have_text(title)
        dest.locator('.skQuoteStack').wait_for()
        assert fields['instructions'] not in dest.locator('body').inner_text()
        assert fields['instructions'] not in json.dumps(get(viewer,work+'marketSkills'),ensure_ascii=False)
        shot(peer,'06-shared-view')
        assert not any(row['listing_id']==lid for row in (get(viewer,api+'me/skill-orders') or []))
        record('new-viewer-detail',actor=1,privateInstructionsVisible=False,unlocked=False)
    finally:
        for ctx in [viewer,admin,author]:
            ctx.request.delete(origin+'/chat/api/session',headers={'Origin':origin},max_redirects=0)
            ctx.close()
with sync_playwright() as pw:
    browser=pw.chromium.launch(channel='chrome',headless=True)
    try:
        main(browser)
        record('passed',browser=browser.version)
        (out/'sharing.json').write_text(json.dumps(log,ensure_ascii=False,indent=2))
    finally:
        browser.close()
