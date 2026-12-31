"""Original Fari cards with fixture tool calls. No generator or remote service."""
import json
import re
from urllib.parse import urlsplit
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
from recovery_flow import OUT,ROOT,host,login

SCREENS=OUT/'production'
SCREENS.mkdir(exist_ok=True)
CASES={
  'image':['studio_plan_image','生成一张湖畔台灯的图片',{'prompt':'湖畔台灯和日落。','output':{'ratio':'1:1'}}],
  'video':['studio_plan_video','生成 4 秒单镜头视频，无声，16:9',{'prompt':'固定镜头湖面，纯色画面，无声。','output':{'duration':4,'ratio':'16:9','generateAudio':False}}],
  'film':['studio_plan_film_sequence','制作一段 16 秒的整片，分两镜各 8 秒，台灯亮起后拉远。',{'prompt':'台灯照亮墙面，拉远到全景。','output':{'duration':16},'filmDesign':{'beats':[{'seconds':8,'action':'灯亮起'},{'seconds':8,'action':'拉远到全景'}]}}],
  'audio':['studio_plan_audio','把这一句话做成配音，声音轻柔。',{'kind':'audio','prompt':'山间的傍晚很安静。'}],
  'space':['studio_plan_3d_world','制作一盏台灯的 3D 模型。',{'kind':'3d','prompt':'低多边形台灯。'}],
  'world':['studio_plan_3d_world','设计可行走的交互世界。',{'kind':'world','prompt':'图书馆，安静的长廊和书架。'}]
}

def fixture(tmp):
    local=tmp/'studio/local.mjs'
    text=local.read_text()
    # Only the provider fixture changes. The real native tool definitions,
    # execution, estimate, quote, review and approval routes remain active.
    response=(ROOT/'studio/bridge/fixtures.mjs').read_text().split("  const call={type:'function',id:")[1]
    text+= """\nfunction proposeFixture(body,res) {
      const i=body.messages?.findLastIndex(m=>m.role==='user')
      if(!(i>=0)||body.messages.slice(i+1).some(m=>m.role==='tool'||m.tool_calls?.length))return false
      const code=JSON.stringify(body.messages[i].content).match(/CB_CHECK_([a-z]+)_/)?.[1]
      const item=fixtureCases[code]
      if(!item)return false
      const [name,_,args]=item
      const active=body.tools?.some(t=>t.function?.name===name)
      appendFileSync('events',code+(active?' enabled':' hidden')+'\\n')
      if(!active)return false
      const call={type:'function',id:"""+response
    text=text.replace('    if(proposal(body,res))return','    if(proposeFixture(body,res))return\n    if(proposal(body,res))return')
    text="const fixtureCases="+json.dumps(CASES,ensure_ascii=False)+"\n"+text
    text=text.replace("  if(path.startsWith('/v1/')&&await media(req,res))return","""  if(['/v1/videos','/v1/images/generations'].includes(path)&&req.method==='POST')appendFileSync('events','dispatch\\n')
  if(path.startsWith('/v1/')&&await media(req,res))return""")
    text=text.replace('setTimeout(r,650)','setTimeout(r,80)')
    local.write_text(text)

def screen(page,stage):
    page.screenshot(path=SCREENS/(stage+'.png'),animations='disabled',caret='hide')

def visit(page):
    requests=[]
    page.on('request',lambda r:requests.append(urlsplit(r.url).path) if r.method=='POST' else None)
    frame=login(page)
    return frame,requests

def methods(page,records):
    frame,requests=visit(page)
    frame.get_by_text('快速模式',exact=True).first.click(timeout=20000)
    frame.get_by_role('button',name='图片创作',exact=True).first.click()
    frame.wait_for_load_state('networkidle')
    for category,label in [('image','图片创作'),('video','视频创作'),('audio','音频创作'),('3d','3D 创作')]:
        frame.locator('nav.tools').get_by_role('button',name=label,exact=True).first.click()
        panel=frame.locator('details.cbMethods:visible').first
        panel.wait_for()
        if panel.get_attribute('open') is None:
            panel.locator('summary').click()
        page.wait_for_timeout(320)
        buttons=panel.locator('button')
        count=buttons.count()
        assert count>0
        for i in range(count):
            row=buttons.nth(i)
            key=row.get_attribute('data-cb-method')
            active=row.get_attribute('data-available')=='true'
            result=[category,row.locator('span').inner_text(),row.locator('small').inner_text(),active]
            records.setdefault(key,[]).append(result)
            if i%8==0:
                row.scroll_into_view_if_needed()
                row.evaluate("el=>el.scrollIntoView({block:'start'})")
                screen(page,'methods-'+category+'-'+str(i//8+1))
        print('METHODS',category,count,flush=True)
    assert len(records)==49
    assert not any(x.endswith('/run') for x in requests)
    assert {key for key,rows in records.items() if any(r[-1] for r in rows)}=={'text','singleImage','startEndRequired','endFrameOptional','startFrameOptional','references'}
    print('PASS 49 distinct native input methods, checks per current model and category, zero runs',flush=True)

def proposal(page,kind,tmp):
    frame,requests=visit(page)
    tool,prompt,_=CASES[kind]
    frame.locator('.promptCard textarea').first.fill(prompt+' CB_CHECK_'+kind+'_42')
    with page.expect_response(lambda r:urlsplit(r.url).path=='/api/agent',timeout=26000) as sent:
        frame.locator('.sendButton').first.click()
    assert sent.value.ok
    frame.wait_for_function("window.cbLogs?.some(x=>x.type==='done')",timeout=25000)
    events=frame.evaluate('window.cbLogs')
    assert events[-1]['type']=='done', [e['type'] for e in events][-4:]
    tools=[e['tool'] for e in events if e['type']=='tool' and e.get('tool',{}).get('name')==tool]
    frame.locator('.stopButton:visible').first.wait_for(state='hidden')
    page.wait_for_timeout(1100)
    text=frame.locator('body').inner_text()
    print(kind,'tools',[(e.get('name'),e.get('status')) for e in tools], 'text',text[:200].replace('\n',' '),flush=True)
    screen(page,'offer-'+kind)
    assert dict(image='生成这张图片',video='生成这段视频',film='2 镜',audio='生成配音',space='生成 3D 模型',world='生成可交互世界')[kind] in text
    if kind in ('audio','space','world'):
        assert '当前没有可用模型，尚未报价' in text and '确认生成' not in text
    if kind in ('image','video'):
        print('funding',frame.locator('.cbFunding:visible').first.inner_text(),flush=True)
        assert ('媒体钱包 · $0.001' if kind=='image' else '媒体钱包 · $0.004') in text
        assert '确认生成' in text
    assert kind+' enabled' in (tmp/'events').read_text().splitlines()
    assert not any(x.endswith('/run') for x in requests)
    assert 'dispatch' not in (tmp/'events').read_text().splitlines()

def page_for(browser):
    page=browser.new_page(viewport={'width':1440,'height':950},locale='zh-CN',service_workers='block',reduced_motion='reduce')
    page.route('**/*',lambda route:route.continue_() if urlsplit(route.request.url).hostname=='127.0.0.1' and urlsplit(route.request.url).port in (4890,4892) else route.abort())
    page.add_init_script("""const nativeFetch=window.fetch; window.cbLogs=[];
    window.fetch=async function(...args){
      const response=await nativeFetch.apply(this,args)
      if(response.url&&new URL(response.url).pathname==='/api/agent'){
        response.clone().text().then(body=>{window.cbLogs=body.split('\\n').filter(Boolean).map(JSON.parse)
          .map(event=>({type:event.type,tool:event.tool&&{name:event.tool.name,status:event.tool.status}}))})
      }
      return response
    }""")
    page.set_default_timeout(9500)
    return page

if __name__=='__main__':
    with host(fixture) as tmp,sync_playwright() as p:
        browser=p.chromium.launch(headless=True)
        records={}
        try:
            page=page_for(browser)
            try:
                methods(page,records)
            except Exception:
                print(page.frames[-1].locator('body').inner_text()[:400],flush=True)
                raise
            finally:
                (SCREENS/'methods.json').write_text(json.dumps(records,ensure_ascii=False,indent=2))
                page.close()
            for kind in CASES:
                page=page_for(browser)
                try:
                    proposal(page,kind,tmp)
                finally:
                    page.close()
            print('PASS proposed only, no dispatch',flush=True)
        finally:
            browser.close()
