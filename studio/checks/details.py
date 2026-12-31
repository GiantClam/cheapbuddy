"""Browser tests on the isolated 4870 user only."""
from pathlib import Path
import importlib.util,sys,re,os,json
import hashlib,struct,wave,io,subprocess,zipfile,uuid
from urllib.parse import urlsplit,parse_qs,urlencode
from playwright.sync_api import sync_playwright,expect
s=importlib.util.spec_from_file_location('ctx',Path(__file__).with_name('context-ui.py'))
c=importlib.util.module_from_spec(s)
s.loader.exec_module(c)
c.out=Path('test-results/entry/deep').resolve()
c.out.mkdir(exist_ok=True)
def shot(tag): c.shot(sys.argv[1]+'-'+tag)
digest=lambda b:hashlib.sha256(b).hexdigest()[:16]

def pdf(label,size=0):
    source=('BT /F1 13 Tf 48 670 Td ('+label+') Tj ET').encode()
    objs=[b'<< /Type /Catalog /Pages 2 0 R >>',b'<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
        b'<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 4 0 R >> >> /MediaBox [0 0 595 842] /Contents 5 0 R >>',
        b'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',b'<< /Length %d >>\nstream\n'%len(source)+source+b'\nendstream']
    content=b'%PDF-1.4\n'
    offsets=[]
    for i,raw in enumerate(objs):
        offsets.append(len(content))
        content+=(b'%d 0 obj\n'%(i+1))+raw+b'\nendobj\n'
    trailer=b'xref\n0 6\n0000000000 65535 f \n'+b''.join(b'%010d 00000 n \n'%n for n in offsets)
    trailer+=b'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n'
    pad=max(0,size-len(content)-len(trailer)-len(str(size))-7)
    end=content+b'\n'*pad
    result=end+trailer+str(len(end)).encode()+b'\n%%EOF\n'
    assert not size or len(result)==size
    return result

def file(name,mime,content):
    return {'name':name,'mimeType':mime,'buffer':content}

def projectfile(name,mime,data,case='PDF'):
    root=Path(c.cases[case]['directory'])
    assert c.data.resolve() in root.resolve().parents
    path='assets/chat/'+str(uuid.uuid4())+Path(name).suffix
    (root/path).parent.mkdir(exist_ok=True,parents=True)
    (root/path).write_bytes(data)
    return dict(path=path,mimeType=mime,name=name)

def run(name,files=None,case='PDF',reject=False,steps=None,**options):
    request=dict(directory=c.cases[case]['directory'],providerId='multiTenant',modelId='demo',
                 prompt='请读取本轮文件。',runId=str(uuid.uuid4()))
    if files:request['attachments']=files
    request.update(options)
    start=script(name,steps=steps or [])
    status,body=c.frame.evaluate("""async body=>{
      const r=await fetch('/api/agent',{method:'POST',headers:{'x-toonflow-workspace':'1','content-type':'application/json'},body:JSON.stringify(body)})
      return [r.status,(await r.text()).slice(0,180)]
    }""",request)
    captures=c.records()[start[0]:]
    events=c.host['events']()-start[1]
    print(name,status,dict(events),[t['markers'] for t in captures],body[:125] if status>=400 or not captures else '',flush=True)
    if reject:
        assert (status>=400 or '"type":"error"' in body) and not captures and not events['reserve']
    else: assert status==200 and captures
    return captures

def invalid():
    c.login(c.cases['PDF']['project'])
    as_pdf=lambda b:projectfile('sample.pdf','application/pdf',b)
    run('five',[as_pdf(pdf(str(n))) for n in range(5)],reject=True)
    run('oversize',[as_pdf(pdf('test',5*1024*1024+1))],reject=True)
    run('damaged',[as_pdf(b'%PDF-1.4\nUnreadable')],reject=True)
    run('encrypt-marker',[as_pdf(pdf('test').replace(b'/Root ',b'/Encrypt 6 0 R /Root '))],reject=True)
    run('image-signature',[projectfile('file.png','image/png',b'invalid image')],reject=True)
    run('damaged-docx',[projectfile('file.docx',docx_mime,b'broken')],reject=True)
    run('no-audio-model',case='Media',sessionFile=c.cases['Media']['session'],modelId='demo2',reject=True)

docx_mime='application/vnd.openxmlformats-officedocument.wordprocessingml.document'
def word(text,size=0):
    from docx import Document
    document=Document()
    document.add_paragraph(text)
    buf=io.BytesIO()
    document.save(buf)
    if size:
        name='word/pad.xml'
        count=size-len(buf.getvalue())-30-46-len(name)*2
        with zipfile.ZipFile(buf,'a') as part:
            part.writestr(name,b'<empty/>'+b' '*(count-8),compress_type=zipfile.ZIP_STORED)
        assert len(buf.getvalue())==size
    return buf.getvalue()

def docs():
    c.login(c.cases['PDF']['project'])
    for label,chars,size,inline in [('SMALL',100,0,True),('LIMIT',16000,0,True),('LONG',16001,0,False),
                                    ('EIGHT',100,8*1024*1024,True),('BEYOND',100,8*1024*1024+1,False)]:
        marker='A05_'+label
        # The native Markdown renderer always appends one newline.
        f=projectfile('sample.docx',docx_mime,word(marker+' '+'z'*(chars-len(marker)-2),size))
        steps=[] if inline else [dict(name='read',args={'path':f['path'],'offset':1,'limit':2})]
        traces=run(label,[f],steps=steps)
        assert (marker in traces[0]['markers'])==inline
        if not inline:assert marker in traces[-1]['toolResult']
    shares=[projectfile('note.docx',docx_mime,word(('A05_'+tag+' ').ljust(8500,'z'))) for tag in ['ALPHA','BETA']]
    traces=run('budget',shares,steps=[dict(name='read',args={'path':shares[1]['path']})])
    assert traces[0]['markers']==['A05_ALPHA'] and traces[-1]['toolResult']==['A05_BETA']

def script(name,**settings):
    (c.tmp/'scripted').write_text(json.dumps(dict(name=name,**settings),ensure_ascii=False))
    return len(c.records()),c.host['events']()

def first(text,name,files=None,**settings):
    c.login()
    frame=c.frame
    frame.locator('.promptCard textarea').first.fill(text)
    start=script(name,**settings)
    if files:
        frame.locator('.promptCard input[type=file]').first.set_input_files(files)
        c.page.wait_for_timeout(620)
    shot(name+'-before')
    frame.locator('.sendButton').first.click()
    frame.locator('.chatThreadTrigger').first.wait_for(timeout=14500)
    frame.locator('.messageList .messageRow:not(.userMessage)').first.wait_for(timeout=13800)
    traces,events=c.finish(name,start)
    shot(name+'-after')
    project,session=c.current()
    status,row=c.api('/api/faristudio/project?id='+project)
    assert status==200 and c.data.resolve() in Path(row['directory']).resolve().parents
    c.cases[name]=dict(project=project,session=session,directory=row['directory'])
    c.state.write_text(json.dumps(c.cases))
    return traces,events

def checkpdf():
    files=[file('page'+str(i)+'.pdf','application/pdf',pdf('A05_ORIGINAL'+str(i),5*1024*1024 if not i else 0)) for i in range(4)]
    traces,_=first('','PDF',files,steps=[dict(name='getStudioWorkContext',args={})])
    source=[digest(f['buffer']) for f in files]
    delivered=[[p['digest'] for p in t['parts'] if p['type']=='file'] for t in traces]
    assert delivered==[source,[]],delivered
    print('4 PDFs including exact 5 MiB sent byte-identically, no repeat PDF on tool response',flush=True)

def markdown():
    body='# 海角记录\n\n以下数据用于本地演示。\n\n| 标识 | 数量 |\n| --- | ---: |\n| 甲 | 17 |\n\n'+'~'*3+'js\nconst count = 17\n'+'~'*3
    first('输出标题、表格与示例','Markdown',reply=body,schemas=['askUser','write','read'])
    print('Rendered tables',c.frame.locator('.messageList table:visible').count(),'code blocks',c.frame.locator('.messageList pre:visible').count(),flush=True)
    c.frame.locator('.messageList .messageRow:not(.userMessage)').last.hover()
    shot('actions')

def reply():
    return c.frame.locator('.messageList:visible .messageRow:not(.userMessage)').last

def actions():
    first('沿海公路 A06_OLD','Actions')
    frame=c.frame
    editor=frame.locator('.messageInput:visible [contenteditable=true]').first
    user=frame.locator('.messageList:visible .messageRow.userMessage').first
    frame.evaluate("""()=>Object.defineProperty(navigator.clipboard,'writeText',{value:async text=>{window.localCopied=text}})""")
    user.hover()
    user.locator('[aria-label="复制消息"]').click()
    assert frame.evaluate('window.localCopied')=='沿海公路 A06_OLD'
    print('copy button sent exact text to isolated clipboard stub',flush=True)
    editor.click()
    c.page.keyboard.insert_text('保留的草稿')
    user.hover()
    user.locator('[aria-label="编辑消息"]').click()
    expect(editor).to_contain_text('A06_OLD')
    shot('editing')
    frame.locator('.editingBanner button').click()
    expect(editor).to_contain_text('保留的草稿')
    print('cancel edit restored original unsent draft',flush=True)
    editor.fill('')
    c.send('第二轮 A06_LATER','later')
    firstreply=frame.locator('.messageList .messageRow:not(.userMessage)').first
    firstreply.hover()
    firstreply.locator('button[aria-label="从此消息创建分支"]').click()
    expect(frame.locator('.chatThreadCount').first).to_have_text('2')
    c.page.wait_for_timeout(500)
    shot('branch')
    orig=c.cases['Actions']
    p,child=c.current()
    assert child!=orig['session'] and p==orig['project']
    expect(frame.locator('.messageList:visible')).not_to_contain_text('A06_LATER')
    childdata=dict(directory=orig['directory'],sessionFile=child)
    originaldata=dict(childdata,sessionFile=orig['session'])
    def read(q):
        status,data=c.api('/api/agent/get?'+urlencode(q))
        assert status==200
        return [msg.get('content') for msg in data['messages']]
    old=read(childdata)
    prior=read(originaldata)
    user.hover()
    user.locator('[aria-label="编辑消息"]').click()
    expect(editor).to_contain_text('A06_OLD')
    editor.fill('海岸线 A06_NEW')
    c.page.route('**/api/agent',lambda route:route.fulfill(status=503,json=dict(message='本地测试暂不可用，请保留草稿')))
    editor.press('Enter')
    c.page.wait_for_timeout(800)
    shot('failed')
    expect(editor).to_contain_text('A06_NEW')
    assert old==read(childdata) and prior==read(originaldata)
    print('503 failed resend: branch, original and editable draft preserved',flush=True)
    c.page.unroute('**/api/agent')
    start=script('edited')
    editor.press('Enter')
    traces,events=c.finish('edited',start)
    assert traces[-1]['markers']==['A06_NEW'] and events['reserve']==1
    assert '海岸线 A06_NEW' in read(childdata) and prior==read(originaldata)
    shot('sent')
    response=reply()
    response.hover()
    with c.page.expect_response(lambda r:r.request.method=='DELETE' and urlsplit(r.url).path=='/api/agent/message') as result:
        response.locator('[aria-label="删除消息"]').click()
    assert result.value.status==200
    expect(frame.locator('.messageList:visible .messageRow:not(.userMessage)')).to_have_count(0)
    assert read(childdata)==['海岸线 A06_NEW'] and prior==read(originaldata)
    shot('deleted')
    print('successful resend replaced only selected branch, single delete removed only assistant reply',flush=True)

def scripts():
    c.login(c.cases['Markdown']['project'])
    frame=c.frame
    reply().hover()
    shot('before')
    def request(r):
        return urlsplit(r.url).path=='/api/faristudio/chatScripts' and r.method=='PUT'
    with c.page.expect_request(request) as created:
        reply().locator('.replyTool').first.click()
    base=created.value.post_data_json
    text=frame.locator('.scriptEditor textarea')
    expect(text).to_have_value(re.compile('海角记录'))
    shot('opened')
    text.fill('本地剧本 第二版')
    save=frame.get_by_role('button',name='保存新版')
    save.click()
    expect(frame.locator('.scriptEditor')).to_contain_text('v2')
    shot('v2')
    print('saved v1 + v2',flush=True)
    text.fill('我未保存的草稿')
    status,third=c.api('/api/faristudio/chatScripts','PUT',dict(base,baseRevision=2,text='旁'*50000))
    assert status==200 and len(third['text'])==50000 and third['revision']==3
    with c.page.expect_response(lambda r:request(r.request)) as stale:save.click()
    assert stale.value.status==409
    expect(text).to_have_value('我未保存的草稿')
    shot('conflict')
    assert c.api('/api/faristudio/chatScripts','PUT',dict(base,baseRevision=3,text='长'*50001))[0]==400
    assert c.api('/api/faristudio/chatScripts','PUT',dict(base,baseRevision=3,text=' '))[0]==400
    rc,scripts=c.api('/api/faristudio/chatScripts?'+urlencode(dict(projectId=base['projectId'],session=base['anchor']['session'])))
    assert rc==200 and len(scripts)==3 and any(len(row['text'])==50000 for row in scripts)
    print('50,000 accepted, stale 409 preserving draft, empty and 50,001 rejected, 3 versions readable',flush=True)

def question():
    c.login(c.cases['Markdown']['project'])
    frame=c.frame
    prompt=frame.locator('.messageInput:visible [contenteditable=true]').first
    prompt.click()
    c.page.keyboard.insert_text('拍摄地点先让我确认')
    start=script('question',steps=[dict(name='askUser',args=dict(title='选择取景地',question='你更喜欢在哪里拍摄？',options=['海滩','山谷'],confirmBeforeSubmit=True))])
    prompt.press('Enter')
    option=frame.locator('label.choice:visible').filter(has_text='海滩').first
    option.wait_for(timeout=12000)
    shot('before')
    option.click()
    c.page.wait_for_timeout(1600)
    shot('selected')
    assert len(c.records())==start[0]+1
    frame.get_by_role('button',name='提交回答').first.click()
    traces,events=c.finish('question',start)
    assert len(traces)==2 and events['tool.dispatch askUser']==1
    shot('answered')
    print('required confirmation withheld second model request until explicit submit',flush=True)

def boards():
    c.login(c.cases['HTML']['project'])
    project=c.cases['HTML']['project']
    api='/api/faristudio/storyboard'
    params={'projectId':project}
    rc,prior=c.api(api+'?'+urlencode(params))
    base=prior['revision']
    shots=[dict(id=str(uuid.uuid4()),body=f'第 {i+1} 镜，拍摄海边灯塔，日光从左侧缓慢上升。',durationMs=112500) for i in range(64)]
    def save(data,revision=base):
        return c.api(api,'PUT',dict(**params,baseRevision=revision,board=dict(title='灯塔记事',shots=data)))
    rc,result=save(shots)
    assert rc==200 and result['board']['shots']==shots and result['history'][0]['durationMs']==7200000
    print('64 shots, 7200s saved with all original IDs, order and text intact',flush=True)
    assert save(shots)[0]==409
    assert save(shots+[dict(shots[-1],id=str(uuid.uuid4()),durationMs=100)],base+1)[0]==400
    assert save(shots[:-1]+[dict(shots[-1],durationMs=112501)],base+1)[0]==400
    assert save(shots[:-1]+[shots[-2]],base+1)[0]==400
    edits=[dict(s) for s in shots]
    edits[1]['body']='局部改动 · 远处出现航船'
    edits[63]['body']='局部改动 · 灯塔特写'
    edits[0],edits[1]=edits[1],edits[0]
    saved=save(edits,base+1)
    assert saved[0]==200 and saved[1]['board']['shots']==edits
    assert c.api(api+'?'+urlencode(dict(params,revision=base+1)))[1]['board']['shots']==shots
    assert c.api(api+'?'+urlencode(dict(projectId=c.cases['Media']['project'],revision=base+1)))[0]==404
    print('65th shot, +1 ms and duplicate shot IDs rejected, stale edit 409, history unchanged after partial update, project isolation 404',flush=True)
    script_url='/api/faristudio/script'
    rv=c.api(script_url+'?'+urlencode(params))[1]
    current=rv[0]['revision'] if rv else 0
    draft=dict(**params,text='A06_SCRIPT 海岛剧本',baseRevision=current)
    assert c.api(script_url,'PUT',draft)[0]==200
    assert c.api(script_url,'PUT',draft)[0]==409
    print('project script saved, concurrent stale version rejected 409',flush=True)

def captions():
    p=c.cases['HTML']
    c.login(p['project'])
    src=projectfile('final.mp4','video/mp4',(c.tmp/'example.mp4').read_bytes(),case='HTML')
    api='/api/faristudio/captions'
    params=dict(projectId=p['project'],source=src['path'])
    rc,snap=c.api(api+'?'+urlencode(params))
    print('captions',rc,list(snap or {}),flush=True)
    assert rc==200
    cues=[dict(id=str(uuid.uuid4()),text=text,startMs=n*800,endMs=n*800+700) for n,text in enumerate(['海风','月光'])]
    request=dict(params,sourceVersion=snap['sourceVersion'],baseRevision=0,cues=cues)
    status,out=c.api(api,'PUT',request)
    print('saved',status,list(out or {}),flush=True)
    assert status==200 and out['cues']==cues
    assert c.api(api,'PUT',request)[0]==409
    assert c.api(api,'PUT',dict(request,baseRevision=1,cues=[cues[0],dict(cues[1],startMs=500)]))[0]==400
    modified=[dict(cues[0],text='风声'),cues[1]]
    assert c.api(api,'PUT',dict(request,baseRevision=1,cues=modified))[1]['cues']==modified
    assert c.api(api+'?'+urlencode(dict(params,revision=1)))[1]['cues']==cues
    path=Path(p['directory'])/src['path']
    assert c.data.resolve() in path.resolve().parents
    path.touch()
    status=c.api(api,'PUT',dict(request,baseRevision=2))[0]
    assert status in [409,412]
    print('rejected overlap, concurrent save and changed source',status,'previous revision readable before source change',flush=True)

def html():
    source='<!doctype html><html lang="zh"><meta charset="utf-8"><h1>海岛记事</h1><p>独立 HTML 预览</p></html>'
    t,e=first('请写一个独立网页 island.html 并交付文件。','HTML',steps=[dict(name='write',args=dict(path='island.html',content=source))])
    assert e['tool.dispatch write']==1
    print('reply buttons',reply().locator('button').all_inner_texts()[:12],flush=True)
    doc=c.frame.locator('iframe.htmlPreview')
    if not doc.is_visible():reply().get_by_text('island.html',exact=False).first.click()
    doc.wait_for()
    assert doc.get_attribute('sandbox')=='allow-scripts' and doc.get_attribute('referrerpolicy')=='no-referrer'
    wrapper=doc.element_handle().content_frame()
    inner=wrapper.locator('iframe')
    assert inner.get_attribute('sandbox')=='allow-scripts'
    assert "connect-src 'none'" in wrapper.locator('meta[http-equiv]').first.get_attribute('content')
    body=inner.element_handle().content_frame()
    expect(body.locator('h1')).to_have_text('海岛记事')
    assert body.evaluate("self.origin")=='null'
    shot('preview')
    c.frame.locator('.htmlDocument').get_by_role('button',name='源码').click()
    assert source==c.frame.locator('.htmlSource').inner_text().strip()
    shot('source')
    with c.page.expect_download() as dl:c.frame.get_by_role('button',name='下载 HTML 文件').first.click()
    assert dl.value.path().read_text()==source
    print('sandbox opaque origin, source and download exact',flush=True)

def media():
    audio=io.BytesIO()
    with wave.open(audio,'wb') as wav:
        wav.setparams((1,2,16000,0,'NONE','not compressed'))
        wav.writeframes(b'\0'*32000)
    clip=c.tmp/'example.mp4'
    subprocess.run(['.local/bin/ffmpeg','-loglevel','error','-y','-f','lavfi','-i','color=c=0x00a477:s=320x180:r=12:d=2','-an','-vcodec','libx264','-pix_fmt','yuv420p',str(clip)],check=True)
    photos=[file('square.png','image/png',c.png(1))]
    attachments=photos+[file('quiet.wav','audio/wav',audio.getvalue()),file('clip.mp4','video/mp4',clip.read_bytes())]
    traces,_=first('请逐个描述已附素材','Media',attachments)
    expected=[digest(f['buffer']) for f in attachments]
    actual=[p['digest'] for p in traces[-1]['parts'] if p.get('digest')]
    print('expected',expected,'delivered',actual,flush=True)
    assert set(actual)==set(expected)

def projects():
    for key,msg in [('left','日出计划 A02_SUN'),('right','日落计划 A02_MOON')]:
        if key not in c.cases:
            c.create(key,msg)
            c.page.context.close()
    c.login(c.cases['left']['project'])
    page,frame=c.page,c.frame
    failures=[]
    def track(r):
        parsed=urlsplit(r.url)
        if parsed.path!='/api/agent/get':return
        q=parse_qs(parsed.query)
        snap=[]
        for field,p in [('directory','directory'),('sessionFile','session')]:
            if field in q:
                snap.append(field+'='+str([key for key,entry in c.cases.items() if entry[p]==q[field][0]]))
        print('get',r.status,*snap,'latest' in q,flush=True)
        if r.status>=400:failures.append(r.status)
    page.on('response',track)
    for owner,tag,expected in [('right','日落计划','A02_MOON'),('left','日出计划','A02_SUN')]:
        frame.locator('.chatThreadTrigger').first.focus()
        page.keyboard.press('Meta+k' if frame.evaluate('navigator.platform.includes("Mac")') else 'Control+k')
        frame.locator('.studioCommandPalette:visible input').fill(tag)
        frame.locator('section[aria-labelledby="palette-group-projects"] .paletteRow').filter(has_text=tag).first.click()
        frame.wait_for_url('**/p/'+c.cases[owner]['project']+'/**')
        expect(frame.locator('.messageList:visible').first).to_contain_text(expected)
        page.wait_for_timeout(400)
        shot(owner)
    print('404 responses',len(failures),flush=True)
    if sys.argv[1]=='after':assert failures==[]

def refs():
    p=c.cases['Media']
    c.login(p['project'])
    for i in range(7):projectfile('part.png','image/png',c.png(i),case='Media')
    rc,items=c.api('/api/faristudio/projectMentions?'+urlencode(dict(directory=p['directory'])))
    print('project inventory',rc,len(items or []),flush=True)
    refs=[row['ref'] for row in items if row['ref']['kind']=='asset']
    assert len(refs)>=7
    run('six',case='Media',studioMentions=refs[:6])
    run('seven',case='Media',studioMentions=refs[:7],reject=True)
    run('foreign-project',studioMentions=refs[:1],reject=True)
    run('foreign-owner',case='Media',studioMentions=[dict(refs[0],ownerId=str(uuid.uuid4()))],reject=True)
    run('not-new',case='Media',studioMentions=refs[:1],resendFrom='not-new',sessionFile=p['session'],reject=True)
    path=Path(p['directory'])/refs[0]['file']
    if c.data.resolve() in path.resolve().parents and path.name.endswith('png'):
        old=path.read_bytes()
        try:
            path.unlink()
            run('missing',case='Media',studioMentions=refs[:1],reject=True)
        finally:path.write_bytes(old)

def mention():
    c.login(c.cases['Media']['project'])
    name='local-'+str(uuid.uuid4())+'.png'
    code,data=c.frame.evaluate("""async([name,b])=>{
      const path='?path='+encodeURIComponent(name)
      const saved=await fetch('/api/assets/save'+path,{method:'PUT',headers:{'content-type':'application/octet-stream'},body:Uint8Array.from(b)})
      const read=await fetch('/api/assets/read'+path)
      return [saved.status,Array.from(new Uint8Array(await read.arrayBuffer()))]
    }""",[name,list(c.png(5))])
    assert code==200 and bytes(data)==c.png(5)
    print('personal asset PUT + GET byte-identical',flush=True)
    refs=[dict(id=str(uuid.uuid4()),label='彩色卡片',source=dict(kind='asset',path=name),dataType='IMAGE',
               value=dict(url=name,mimeType='image/png'))]
    for n in range(20):
        source=dict(kind='canvas',canvasId='scene.canvas',canvasName='场景',nodeId=str(n),nodeName='段落',
                    outputId='text',outputName='文案')
        refs.append(dict(id=str(uuid.uuid4()),label='段落',source=source,dataType='STRING',value='A05_TITLE'+str(n)))
    tokens=lambda n:' '.join('{{mention:'+ref['id']+'}}' for ref in refs[:n])
    result=run('twenty',case='Media',prompt=tokens(20),mentions=refs[:20])
    assert 'A05_TITLE' in result[0]['markers'] and digest(c.png(5)) in [p.get('digest') for p in result[0]['parts']]
    run('twenty-one',case='Media',prompt=tokens(21),mentions=refs,reject=True)
    run('missing-token',case='Media',prompt=tokens(1),mentions=refs[:2],reject=True)
    run('duplicate-id',case='Media',prompt=tokens(1),mentions=[refs[0],refs[0]],reject=True)

def trim():
    case=c.cases['Media']
    c.login(case['project'])
    src=projectfile('source.mp4','video/mp4',(c.tmp/'example.mp4').read_bytes(),case='Media')
    params=dict(projectId=case['project'],source=src['path'])
    rc,source=c.api('/api/faristudio/video-clip-source','POST',params)
    print('video source',rc,'trim available',source and source.get('trim'),flush=True)
    assert rc==200 and source['trim']
    request=dict(**params,outputId=str(uuid.uuid4()),startMs=500,durationMs=1000,sourceVersion=source['sourceVersion'])
    rc,clip=c.api('/api/faristudio/video-trim','POST',request)
    print('video trim',rc,list(clip or {}),flush=True)
    assert rc==200
    status=dict(request)
    del status['source']
    rc,entry=c.api('/api/faristudio/video-clip-status','POST',status)
    assert rc==200 and entry['path']==clip['path']
    info=dict(name='裁剪.mp4',path=entry['path'],mimeType='video/mp4')
    args=dict(studioClipRanges=[dict(path=entry['path'],startMs=500,endMs=1500)])
    traces=run('clip',[info],case='Media',**args)
    root=Path(case['directory'])
    result=root/entry['path']
    assert c.data.resolve() in result.resolve().parents
    hashes=[p['digest'] for p in traces[0]['parts'] if p.get('digest')]
    assert hashes==[digest(result.read_bytes())] and digest((c.tmp/'example.mp4').read_bytes()) not in hashes
    print('received trimmed file only',hashes[0],flush=True)
    assert c.api('/api/faristudio/video-trim','POST',request)[0]==409
    assert c.api('/api/faristudio/video-clip-status','POST',dict(status,startMs=505))[0]==409
    (root/src['path']).touch()
    assert c.api('/api/faristudio/video-trim','POST',dict(request,outputId=str(uuid.uuid4())))[0]==412
    result.touch()
    assert c.api('/api/faristudio/video-clip-status','POST',status)[0]==412
    run('changed-clip',[info],case='Media',reject=True,**args)
    print('cross-interval/replay 409; stale source and stale output 412',flush=True)

if __name__=='__main__':
    with sync_playwright() as play:
        c.browser=play.chromium.launch(headless=True)
        try:
            if sys.argv[1] in ['before','after']:projects()
            else:globals()[sys.argv[1]]()
        except Exception:
            if hasattr(c,'page') and not c.page.is_closed() and not c.page.locator('input[type=password]').count():shot('diagnostic')
            raise
        finally:c.browser.close()
