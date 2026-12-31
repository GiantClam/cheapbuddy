"""Supplemental side-by-side user journeys on the private comparison host."""
import re
from urllib.parse import urlsplit
from playwright.sync_api import expect

def extra_states(env):
    pages,origins,case,tmp,out=(env[k] for k in ('pages','origins','case','tmp','out'))
    wait,click,submit,script,message,home_reset=(env[k] for k in ('wait','click','submit','script','message','home_reset'))
    focus,blocked,publish=(env[k] for k in ('focus','blocked','publish'))
    projects=[]
    editor=env['editor']
    def load():
        if not projects:
            home_reset()
            script(reply='# Harbor\n\nGrey sky, blue sea. **Two shots.**')
            for page in pages:page.locator(env['home']).first.fill('灯塔与海浪 · Harbor scenes')
            click('.promptCard .sendButton')
            wait('.messageList:visible .messageRow:not(.userMessage) p',18000)
            for page in pages:
                fragment=urlsplit(page.url).fragment
                assert fragment.startswith('/p/') and '/chat' in fragment
                projects.append(fragment)
            wait(editor)
        else:
            for p,origin,fragment in zip(pages,origins,projects):
                if urlsplit(p.url).fragment==fragment:p.reload(wait_until='domcontentloaded')
                else:
                    p.goto('about:blank')
                    p.goto(origin+'#'+fragment,wait_until='domcontentloaded')
            wait(editor,14000)
            wait('.messageList:visible .messageRow.userMessage',11800)
        pages[0].wait_for_timeout(380)
    def api(p,path,method='GET',body=None):
        result=p.context.request.fetch(p.url.split('/#')[0]+path,method=method,
                    headers={'origin':p.url.split('/#')[0],'x-toonflow-workspace':'1'},data=body)
        assert result.status==200,(path.split('?')[0],result.status)
        return result.json()['data']
    def remember():
        load()
        click('.conversationGroup summary:visible')
        click('.studioProjectBrief:visible')
        wait('.briefEditor textarea[name=goal]')
        for p in pages:
            p.locator('.briefEditor textarea[name=goal]').fill('海港灯塔 / Harbor lighthouse')
            p.locator('.briefEditor textarea[name=continuity]').fill('保留灰蓝色调 / Keep the blue-grey palette')
        message('V02-13','项目记忆 · 未保存编辑','.briefSave:visible','填入目标与跨轮连续性偏好，检查保存入口。')
        click('.briefSave:visible')
        for p in pages:p.locator('.briefEditor').wait_for(state='hidden')
        load()
        click('.conversationGroup summary:visible')
        click('.studioProjectBrief:visible')
        for p in pages:
            box=p.locator('.briefEditor textarea[name=goal]')
            expect(box).to_have_value('海港灯塔 / Harbor lighthouse')
            p_id=p.url.split('#/p/')[1].split('/')[0]
            url='/api/faristudio/projectBrief'
            current=api(p,url+'?projectId='+p_id)
            box.fill('本地草稿 / Local draft')
            payload=dict(projectId=p_id,baseRevision=current['revision'],brief=dict(current['brief'],goal='另一窗口 / Other tab'))
            api(p,url,'PUT',payload)
        click('.briefSave:visible')
        message('V02-14','项目记忆 · 并发冲突保护','.briefConflict:visible','保存后重开仍保留目标。另一窗口抢先更新，原草稿等待选择。')

    def settings(match):
        load()
        click('.conversationGroup summary:visible')
        for p in pages:
            p.locator('.conversationGroup .projectActions:visible button').filter(has_text=re.compile(match,re.I)).first.click()
            p.locator('.el-dialog:visible').first.wait_for()
    dialog='.el-dialog:visible'
    def mcp():
        settings('MCP')
        click(dialog+' .el-dialog__footer .el-button--primary')
        for p in pages:
            d=p.locator(dialog).first
            d.locator('input').first.fill('Harbor Frames')
            d.locator('input[type=url]').fill('https://mcp.cheapbuddy.test/mcp')
        message('V08-19','项目 MCP · 新建连接',dialog+' input[type=url]','内存 MCP，不填密钥。未批准工具前不能启用连接。')
        click(dialog+' .el-dialog__footer .el-button--primary')
        for p in pages:
            d=p.locator(dialog).first
            d.get_by_role('button',name=re.compile('读取工具|Discover tools|Read tools',re.I)).first.click(timeout=5000)
            d.locator('.el-select').last.click()
        message('V08-20','项目 MCP · 发现工具','.el-select-dropdown__item:visible','同一内存 MCP 端返回 shot_frames，等待人工批准。')
    def remote():
        settings('项目远端团队|Project remote teams')
        click(dialog+' .el-dialog__footer .el-button--primary')
        for p in pages:
            d=p.locator(dialog).first
            d.locator('input').first.fill('review-demo')
            d.locator('input[type=url]').fill('https://team.cheapbuddy.test/.well-known/agent-card.json')
        message('V08-21','远端团队 · 连接详情',dialog+' input[type=url]','预览项目别名、Agent Card 与访问令牌栏，令牌为空。')
        click(dialog+' .el-dialog__footer .el-button--primary')
        message('V08-22','远端团队 · 启用后的调用提示','.remoteRow:visible','向隔离内存对端注册完成，显示调用名称与费用提醒。')
    def docs():
        load()
        script(steps=[dict(name='write',args=dict(path='harbor.md',content='# Harbor\n\n## Route\n\n1. Lighthouse\n2. Seawall\n\n**Notes:** Keep the horizon level.\n'))])
        submit('生成一份 Markdown 文件 harbor.md')
        for p in pages:
            p.locator('.messageList:visible button').filter(has_text='Harbor').last.click(timeout=12300)
        message('V03-09','Markdown 文件 · 预览与下载','.docActionBtn:visible','实际 write 工具写入 Markdown，点击本轮文件打开阅读器。')
        for p in pages:
            with p.expect_download() as saved:p.locator('.docActionBtn:visible').nth(1).click()
            assert 'Seawall' in saved.value.path().read_text()
    def clip():
        projects.clear()
        load()
        script()
        submit('请生成一段 4 秒无声视频，画幅 16:9，单镜头，纯色画面。CB_LOCAL_VIDEO_42')
        for p in pages:
            p.get_by_role('button',name=re.compile('确认生成|Confirm generation|Confirm and generate',re.I)).filter(visible=True).first.click(timeout=10200)
        wait('.deliveredMedia .playCover:visible',27500)
        click('.deliveredMedia .studioCiteWork:visible')
        message('V03-10','视频作品 · 引用原片','.citationClip:visible','隔离报价、本机生成 4 秒无音轨纯色文件，点击引用作品。')
        click('.citationClip:visible')
        wait('.studioClipEditor .clipRangeEnd:visible',9600)
        for p in pages:
            for name,value in [('Start',500),('End',2500)]:
                p.locator('.studioClipEditor .clipRange'+name).evaluate("(el,v)=>{el.value=String(v);el.dispatchEvent(new Event('input',{bubbles:true}))}",value)
        message('V03-11','引用片段 · 指定起止时间','.clipApply:visible:enabled','选取 0.5 至 2.5 秒。仅操作本机生成的无声文件。')
        for p in pages:
            with p.expect_response(lambda r:r.url.endswith('/api/faristudio/video-trim'),timeout=24000) as resp:
                p.locator('.clipApply:visible').first.click()
            print('trim response',resp.value.status,resp.value.text()[:150] if resp.value.status!=200 else '',flush=True)
        wait('.citationClip.selected:visible,.clipError:visible',12000)
        if all(p.locator('.clipError:visible').count() for p in pages):
            message('V03-13','原片裁切 · 错误恢复','.clipError:visible','两侧裁切均未成功，选区保留，可重试。')
            raise AssertionError('原版和移植版引用片段裁切未成功。')
        message('V03-12','引用片段 · 返回输入栏','.citationClip.selected:visible','裁切请求已完成，在引用条显示所选时间段。')
    def branch():
        load()
        script()
        submit('本段不分支 / Exclude this turn')
        wait('.messageList:visible .messageRow:not(.userMessage) .replyTool:visible',9500)
        for p in pages:
            p.locator('.stopButton:visible').first.wait_for(state='hidden',timeout=7000)
            first=p.locator('.messageList:visible .messageRow:not(.userMessage)').first
            first.hover()
            first.get_by_role('button',name=re.compile('从此消息创建分支|Create a branch from this message',re.I)).click(timeout=5000)
            expect(p.locator('.chatThreadCount').first).to_have_text('2')
            expect(p.locator('.messageList:visible')).not_to_contain_text('Exclude this turn')
        click('.chatThreadTrigger:visible')
        for p in pages:
            items=p.locator('.threadList:visible li')
            expect(items).to_have_count(2)
            names=p.locator('.threadList:visible .threadName').all_inner_texts()
            suffix=max(names,key=len).split('·')[-1].strip()
            assert suffix and suffix not in min(names,key=len)
            p.locator('.threadSearchField input').fill(suffix)
            expect(items).to_have_count(1)
        message('V02-15','分支 · 搜索分支会话','.threadList:visible','从首条回答创建分支，确认两条会话同时存在。搜索分支名后只返回分支，且不含第二轮提问。')
        click('.chatThreadTrigger:visible')
        click('.conversationGroup summary:visible')
        click('.studioProjectBrief:visible')
        for p in pages:expect(p.locator('.briefEditor textarea[name=goal]')).to_have_value('另一窗口 / Other tab')
        message('V02-16','分支 · 项目记忆沿用','.briefSave:visible','分支继承项目最新已保存记忆。冲突窗口中的未保存稿未覆盖。')
    def script_versions():
        load()
        for p in pages:
            p.locator('.messageList:visible .replyTool').first.click()
            el=p.locator('.scriptEditor:visible textarea')
            el.wait_for()
            el.fill('镜头一 · 灯塔 / Shot 1. Lighthouse\n镜头二 · 海浪 / Shot 2. Waves')
        message('V05-11','脚本 · 编辑新版本','.scriptEditor:visible','将第一条回复保存为脚本，编辑前保留旧版本。')
        for p in pages:
            p.get_by_role('button',name=re.compile('保存新版|Save new version',re.I)).first.click()
            expect(p.locator('.scriptEditor:visible')).to_contain_text('v2')
        message('V05-12','脚本 · 版本 2','.scriptEditor:visible','实际保存后版本更新，继续制作与画布入口可用。')
    def reconnect():
        load()
        script(delay=1700)
        submit('重新打开后查询 · Resume this request')
        wait('.stopButton:visible',9000)
        for p in pages:p.reload(wait_until='domcontentloaded')
        wait('.messageList:visible .messageRow.userMessage',9800)
        message('V05-13','运行中刷新 · 重新接入任务','.stopButton:visible','页面重载后按会话找回进行中的轮次。未补发请求。')
        for p in pages:
            p.locator('.stopButton:visible').first.wait_for(state='hidden',timeout=19000)
            expect(p.locator('.messageList:visible .messageRow.userMessage').filter(has_text='Resume this request')).to_have_count(1)
            p.locator('.messageList:visible').get_by_text('Local Studio',exact=True).last.wait_for()
        message('V05-14','重新接入 · 原轮次完成','.messageList:visible','两侧会话中原轮次各出现一次，浏览器收回最终答复。')
    def denial(reason,key,title):
        projects.clear()
        load()
        script()
        before=(tmp/'events').read_text().count('quota-402')
        marker=tmp/reason
        marker.touch()
        try:
            submit('请继续 / Continue')
            diagnostics='.messageError:visible,.el-message--error:visible,.studioRecoveryError:visible'
            for p in pages:
                p.locator(diagnostics).first.wait_for(timeout=7300)
                print('local rejection',reason,p.locator(diagnostics).first.inner_text()[:115],flush=True)
            after=(tmp/'events').read_text().count('quota-402')
            if reason=='empty-account':assert after-before==2,after-before
            expected=('Insufficient funds or group quota' if case.startswith('en-') else '账户余额或当前分组额度不足') if reason=='empty-account' else ('Check the selected group and API key' if case.startswith('en-') else '请检查当前分组和 API Key')
            expect(pages[1].locator(diagnostics).first).to_contain_text(expected)
            message(key,title,diagnostics,
                    '账户余额零，隔离中继拒绝，两侧各收到一次 402。目标版以当前界面语言提示核对分组额度或余额。' if reason=='empty-account' else '模拟可用密钥列表变空。401 无法区分登录与授权失效，目标提示核对分组和 API Key 或重新登录。')
        finally:marker.unlink()
    def empty():denial('empty-account','V04-10','本轮余额不足')
    def revoked():denial('remove-key','V04-11','当前分组授权已撤销')
    def error():
        projects.clear()
        load()
        script(failure=True)
        submit('本地失败演练 · Reject the request')
        expect(pages[1].locator('.messageError:visible').first).to_contain_text(re.compile('model request failed',re.I) if case.startswith('en-') else '模型请求失败')
        message('V05-15','本地模型拒绝与错误反馈','.messageError:visible','合成模型返回 422，不发起付费请求。')
    for action in [remember,branch,mcp,remote,docs,script_versions,reconnect,empty,revoked,error,clip]:
        if focus and action.__name__ not in focus[case]:continue
        ident='supplement-'+action.__name__+'-'+case
        blocked[:]=[row for row in blocked if row['id']!=ident]
        try:action()
        except Exception as err:
            message_text=(str(err) or type(err).__name__).splitlines()[0][:120]
            print('supplement issue',case,action.__name__,str(err)[:210],flush=True)
            blocked.append(dict(id=ident,reason=message_text,role='user',path='#/p/:project/chat',proof=message_text))
            for p,side in zip(pages,['fari','cheapbuddy']):p.screenshot(path=out/(ident+'-'+side+'.png'))
            publish()
    script()
