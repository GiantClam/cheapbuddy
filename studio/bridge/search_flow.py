"""Local-only Studio Agent search controls and actual scoped search body."""
import sys
from urllib.parse import urlsplit
from recovery_flow import host,login,OUT
from production_flow import page_for,screen,fixture,CASES
from playwright.sync_api import sync_playwright

def configure(tmp):
    if '--stage' in sys.argv:
        server=tmp/'studio/server.mjs'
        server.write_text(server.read_text().replace('build/cheapbuddy/', 'build/cheapbuddy-previs/'))
    CASES.clear()
    for code in ['public','private','offline','manual','off','missing']:
        CASES[code]=['searchStudioWeb','',{'query':'星海代号' if code=='private' else '月球公转周期'}]
    fixture(tmp)
    local=tmp/'studio/local.mjs'
    src=local.read_text()
    assert "webSearch:true" in src and "body.web_search_options" in src
    src=src.replace('      const annotations=allowed?',r"""      const isolated=allowed&&!JSON.stringify(body).includes('星海')
      appendFileSync('events',isolated?'public-only\n':'unsafe\n')
      const annotations=allowed?""")
    src=src.replace("    if(proposeFixture(body,res))return",r"""    const receipt=body.messages?.slice(body.messages.findLastIndex(m=>m.role==='user')+1).find(m=>m.role==='tool')
    const cited=JSON.stringify(receipt??{}).includes('sources.example.org/lunar-period')
    if(cited)appendFileSync('events','structured-evidence\n')
    if(body.temperature===0.3)appendFileSync('events','temperature-0.3\n')
    if(proposeFixture(body,res))return""")
    src=src.replace("content:'本地模型回执 · '","content:cited?'[月球轨道资料](https://sources.example.org/lunar-period)':'本地模型回执 · '")
    local.write_text(src)
    runtime=tmp/'studio/runtimeEntry.mjs'
    assert 'textControls(' in runtime.read_text(),'Runtime integration pending'

def verify(page,tmp):
    log=lambda:(tmp/'events').read_text().splitlines()
    frame=login(page)
    def done(path):
        frame.locator('.stopButton:visible').first.wait_for(state='hidden')
        page.wait_for_timeout(650)
        screen(page,'search-'+path)
        print(path,log()[-9:],frame.locator('body').inner_text()[:150].replace('\n',' '),flush=True)
    def send(code,prompt,first=False):
        text=prompt+' CB_CHECK_'+code+'_42'
        if first:
            frame.locator('.promptCard textarea').first.fill(text)
            submit=lambda:frame.locator('.sendButton').first.click()
        else:
            editor=frame.locator('.messageInput:visible [contenteditable=true]').first
            editor.click(position={'x':14,'y':8})
            page.keyboard.insert_text(text)
            submit=lambda:editor.press('Enter')
        frame.evaluate("window.cbLogs=[]")
        with page.expect_response(lambda r:urlsplit(r.url).path=='/api/agent',timeout=26000) as req:
            submit()
        print('turn status',code,req.value.status,req.value.request.post_data_json.get('studioAtlasOptions'),flush=True)
        assert req.value.ok
        frame.wait_for_function("window.cbLogs?.some(x=>x.type==='done')",timeout=30000)
        done(code)
    send('offline','不要联网，仅本地记住星海代号。',True)
    assert 'offline hidden' in log() and 'public-only' not in log()
    send('private','请联网核实月球公转周期。')
    assert 'private enabled' in log() and 'public-only' not in log() and 'unsafe' not in log()
    send('public','请联网查证月球公转周期，注明来源。')
    assert log().count('public-only')==1 and 'structured-evidence' in log()
    assert frame.locator('a[href="https://sources.example.org/lunar-period"]').count()>=1
    frame.locator('.messageInput:visible .modelButton').first.click()
    selector=frame.locator('.agentModels:visible').first
    options=selector.locator('.agentModelList button:visible')
    print('manual options',options.all_inner_texts(),flush=True)
    options.filter(has=frame.get_by_text('Local Test',exact=True)).first.evaluate('button=>button.click()')
    def settings(online):
        frame.locator('.atlasSettingsButton:visible').first.click()
        panel=frame.locator('.atlasSettings:visible').first
        panel.wait_for()
        page.wait_for_timeout(450)
        panel.locator('select').first.select_option('on' if online else 'off')
        print('controls',panel.inner_text()[:200].replace('\n',' '),flush=True)
        panel.locator('.atlasNumbers input').first.fill('0.3')
        screen(page,'search-controls-'+('on' if online else 'off'))
        panel.get_by_role('button',name='应用',exact=True).click()
        frame.locator('.atlasSettingsDot:visible').first.wait_for()
        page.wait_for_timeout(420)
    settings(False)
    send('off','请联网查证月球公转周期。')
    assert 'off hidden' in log() and log().count('public-only')==1
    settings(True)
    send('manual','月球公转周期。')
    assert log().count('public-only')==2 and 'temperature-0.3' in log()
    assert 'unsafe' not in log()
    print('PASS offline and manual off, real Agent private history excluded, explicit search, controlled sampler, supplier citation and working link target',flush=True)

if __name__=='__main__':
    with host(configure) as tmp,sync_playwright() as playwright:
        browser=playwright.chromium.launch(headless=True)
        page=page_for(browser)
        try:
            verify(page,tmp)
        except Exception:
            screen(page,'search-failure')
            print('diagnostic',[(x[:170]) for x in (tmp/'temp.log').read_text().splitlines() if 'Error' in x][-6:],flush=True)
            raise
        finally:
            browser.close()
