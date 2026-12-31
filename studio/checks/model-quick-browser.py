"""Mount both original compiled Quick dialogs in isolated, networkless browser contexts."""
import argparse
import asyncio
import hashlib
import html
import json
from pathlib import Path
import re
import subprocess
from urllib.parse import urlsplit

from playwright.async_api import async_playwright
from PIL import Image, ImageChops


project = Path(__file__).resolve().parents[2]
output = project / 'test-results/studio/models34/browser'
builds = project / '.local/runtime/build'
host = 'http://127.0.0.1:49137'
project_id = '00b09461-00f2-4b37-8ff5-8d89ea2b6e45'
tool_anchor = dict(session='bc407c8e-4948-4ea4-b254-63cf7acbdcc8.jsonl', turn='turn-local')
extra_files = {
    '/assets/cb-studio.css': project / 'studio/theme.css',
    '/assets/cb-manrope.woff2': project / 'src/fonts/manrope-latin.woff2',
    '/assets/cb-dm-mono.woff2': project / 'src/fonts/dm-mono-400.woff2',
    '/_fari/studio-shell.css': project / 'studio/fari/services/web/toonflow/studio-shell.css'
}
variants = {'fari': 'web', 'cheapbuddy': 'cheapbuddy-verified'}
cases = {
    'T106-reference': ('references', None),
    'T105-opening': ('singleImage', None),
    'T106-wrong': ('singleImage', 'TEMPLATE_STYLE_REFERENCE_REQUIRED'),
    'T105-missing': ('text', 'TEMPLATE_OPENING_FRAME_REQUIRED'),
    'T530-missing': ('text', 'TEMPLATE_REFERENCE_REQUIRED'),
    'T545-disabled': ('text', 'TEMPLATE_STEP_DISABLED'),
    'T548-video': ('text', 'TEMPLATE_MODEL_UNAVAILABLE'),
    'T100-format': ('text', 'TEMPLATE_FORMAT_UNAVAILABLE')
}
layouts = ['zh-1366','zh-390','en-1366','en-390']


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def media_catalog():
    source = """
      import {installProduction} from './studio/bridge/runtime.mjs'
      import {modelTemplates,checkTemplateStep} from './studio/bridge/model-templates.mjs'
      const gateway={}
      const handle=installProduction({gateway,base:'http://127.0.0.1:1',request:async p=>{
        if(p!=='/identity')throw new Error(p)
        return Response.json({userId:1,keyId:1,groupId:1,mediaModels:['MiniMax-H3']})
      }})
      const outcomes={}
      for(const [name,[mode,expected]] of Object.entries(JSON.parse(process.argv[1]))){
        const tool=Object.keys(modelTemplates).find(id=>modelTemplates[id].code===name.slice(0,4))
        const context={project:'project',session:'a'.repeat(64),turn:'turn',tool}
        const assets=mode==='text'?[]:[{role:mode==='singleImage'?'first_frame':'reference_image'}]
        const payload={model:'MiniMax-H3',seconds:6,resolution:'768P',ratio:name==='T100-format'?'4:3':'16:9'}
        try{checkTemplateStep({context,assets,payload,source:'template'},true);outcomes[name]=null}
        catch(error){if(error.status!==422)throw error;outcomes[name]=error.code}
        if(outcomes[name]!==expected)throw Error(name)
      }
      try{console.log(JSON.stringify({models:await gateway.catalog(['video']),outcomes}))}finally{handle.uninstall()}
    """
    from os import environ
    return json.loads(subprocess.check_output(['node','--input-type=module','-e',source,json.dumps(cases)],
        cwd=project,env={'PATH':environ['PATH'],'CB_TEST_FIXTURES':'local-only'}))


def setup(bundle,locale):
    assets = bundle / 'assets'
    quick, = assets.glob('FariStudioQuick-*.js')
    entry, = assets.glob('index-*.js')
    vue, = [x for x in assets.glob('tabler-icons~*.js') if '.createApp(...e),{mount:n}' in x.read_text()]
    # Resolve createApp from the Vue runtime shipped with this exact component.
    code = vue.read_text()
    factory = re.search(r'([a-zA-Z_$0-9]+)=\(\(\.\.\.e\)=>\{let t=\w+\(\)\.createApp\(\.\.\.e\),\{mount:n\}', code)[1]
    alias = re.search(r'(?:,|\{)' + re.escape(factory) + r' as ([a-zA-Z_$0-9]+)[,}]',code.split('export{')[-1])[1]
    css = ['/assets/' + x.name for prefix in ['index-', 'FariStudioPage-', 'FariStudioChat-', 'FariStudioQuick-']
           for x in assets.glob(prefix + '*.css')]
    css.append('/_fari/studio-shell.css')
    target = bundle.name != 'web'
    if target:
        css.append('/assets/cb-studio.css')
    theme = 'dark' if target else 'light'
    lang = 'zh-CN' if locale == 'zh' else 'en'
    links = ''.join('<link rel="stylesheet" href="'+url+'">' for url in css)
    # No application code, markup or CSS is rewritten. Only provide a fixed-width
    # container for the same embedded approval card on both sides.
    page = f"""<!doctype html>
    <html lang="{lang}" theme-mode="{theme}" data-theme="{theme}" data-fari-preferred-locale="{lang}"
      data-fari-web-origin="{host}" data-fari-shared-studio="1" class="fari-tv-managed fari-studio-banner-dismissed">
    <head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">{links}
      <script type="module" src="/assets/{entry.name}"></script>
    </head>
    <body><div hidden id="app"></div>
      <main class="workspacePage fariStudio" style="width:100%;min-height:100vh;display:grid;place-items:center;">
        <div class="studioSurface" style="width:min(740px,100vw);padding:14px;box-sizing:border-box;">
          <div id="component"></div>
        </div>
      </main></body></html>"""
    return page,dict(component='/assets/'+quick.name,vue='/assets/'+vue.name,factory=alias,sha256=sha(quick))


mount = """async ({bundle,config,mode,file})=>{
  window.review?.unmount();
  sessionStorage.clear();
  const [{default:Quick},vue]=await Promise.all([import(bundle.component),import(bundle.vue)]);
  const create=vue[bundle.factory];
  if(!Quick || !create) throw Error('Missing compiled Quick or Vue factory');
  const key='farivideo:studio:quick:'+config.project.id+':'+config.anchor.session+':'+config.anchor.turn;
  if(mode==='singleImage')sessionStorage.setItem(key,JSON.stringify({kind:'video',intent:mode,
    modelId:'MiniMax-H3',duration:6,ratio:'16:9',resolution:'768P',chatAudioChoice:false,references:{image:file}}));
  window.review=create(Quick,config);
  window.review.mount('#component');
}"""


async def inspect(browser, side, layout, catalog, debug):
    bundle = builds / variants[side]
    lang, size = layout.split('-')
    html, identity = setup(bundle,lang)
    ctx = await browser.new_context(viewport={'width':int(size),'height':900 if size=='1366' else 844},
        locale='zh-CN' if lang=='zh' else 'en-US',color_scheme='light' if side=='fari' else 'dark',
        reduced_motion='reduce',service_workers='block',device_scale_factor=1)
    page = await ctx.new_page()
    page.set_default_timeout(3500)
    errors,unknown,calls,quotes,results = [],[],[],[],[]
    page.on('pageerror',lambda e:errors.append(str(e)[:250]))
    if debug:
        page.on('console',lambda e:print(side,e.type,e.text[:160]) if e.type=='error' else None)

    async def route(r):
        req = r.request
        path = urlsplit(req.url).path
        if not req.url.startswith(host+'/'):
            unknown.append('external')
            return await r.abort()
        if path=='/':
            return await r.fulfill(content_type='text/html',body=html)
        if path in extra_files:
            return await r.fulfill(path=extra_files[path])
        if path.startswith('/assets/'):
            file = (bundle / path[1:]).resolve()
            if file.is_file() and bundle in file.parents:
                return await r.fulfill(path=file)
        calls.append((req.method,path))
        if path=='/api/multiTenant/user/session':
            data=dict(publicWeb=True,user=None,host=False)
        elif path=='/api/ai/media/models':
            data=catalog['models']
        elif path=='/api/workspaces/files/read':
            return await r.fulfill(path=project/'test-results/studio/films/mock'/case[:4]/'0.jpg')
        elif path=='/api/faristudio/mediaEstimate':
            payload=req.post_data_json
            params=payload['parameters']
            quotes.append(dict(model=params.get('modelId'),mode=params.get('mode'),images=len(params.get('images',[])),
                               ratio=params.get('ratio'),duration=params.get('duration')))
            failure=catalog['outcomes'][case]
            if failure:
                return await r.fulfill(status=422,json=dict(code=422,message=failure))
            data=dict(label='MiniMax-H3',parameters=params,price=dict(credits=6,maximum=False,revision=1,
                expires=4102444800000,inputFingerprint='b'*64,comparisonCostUsd=0.006))
        elif path=='/api/faristudio/telemetry':
            data={}
        else:
            unknown.append(path)
            return await r.fulfill(status=404,json=dict(code=404,message='unknown fixture'))
        await r.fulfill(json=dict(code=200,data=data))

    await ctx.route('**/*',route)
    try:
        # The actual startup module finishes setLocale before public app mount.
        # Match that order so early API responses cannot race language setup.
        await page.goto(host+'/',wait_until='networkidle')
        await page.wait_for_selector('#app[data-v-app]',state='attached')
        for case,(mode,error) in cases.items():
            calls.clear()
            quotes.clear()
            reference=dict(path='assets/'+case[:4]+'.jpg',mimeType='image/jpeg',name=case[:4]+'.jpg')
            ratio='4:3' if case=='T100-format' else '16:9'
            config=dict(project=dict(id=project_id,directory='project',title='Local',mode='chat'),
                visible=True,inline=True,anchor=tool_anchor,reviewProposal=True,proposalKind='video',historyRuns=[],
                initialKind='video',requestedModel='MiniMax-H3',draft=dict(prompt='Local motion study'),
                outputRequirements=dict(duration=6,ratio=ratio,resolution='768P',generateAudio=False))
            if mode=='references':
                config['approvedReferences']=[reference]
            try:
                await page.evaluate(mount,dict(bundle=identity,config=config,mode=mode,file=reference))
                await page.wait_for_load_state('networkidle')
                await page.locator('.approval .notice' if error else '.approvalConfirm:enabled').wait_for()
            except Exception:
                print('DIAGNOSTIC',side,layout,case,errors,unknown,calls,quotes,
                    (await page.locator('#component').inner_text())[:520],flush=True)
                raise
            if debug: print(side,layout,case,quotes,(await page.locator('.approval').inner_text()).replace('\n','|')[:315],errors,unknown,flush=True)
            await page.evaluate('document.fonts.ready.then(()=>true)')
            state=await page.locator('.approval').evaluate("""a=>{
              const button=a.querySelector('.approvalConfirm')
              const notice=a.querySelector('.notice')
              const el=a.closest('.studioSurface')
              return {mode:a.querySelector('.reviewModePill').textContent, notice:notice?.innerText||'',
                actions:[...a.querySelectorAll('.notice button')].map(b=>b.innerText),
                disabled:button?.disabled, language:document.documentElement.lang, overflow:Math.max(0,el.scrollWidth-el.clientWidth),
                images:[...a.querySelectorAll('.reviewManifestThumb img')].map(i=>i.naturalWidth),
                controls:[...a.querySelectorAll('button')].every(b=>{const r=b.getBoundingClientRect();
                  return b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))})}
            }""")
            trace=(case,layout,side,state,quotes,calls,errors,unknown)
            modeSent=['imageReference:9','videoReference:3','audioReference:3'] if mode=='references' else mode
            assert quotes==[dict(model='MiniMax-H3',mode=modeSent,images=int(mode!='text'),duration=6,ratio=ratio)],trace
            assert not unknown and not errors and state['language'].split('-')[0]==lang,trace
            assert not state['overflow'] and state['controls'],trace
            assert len(state['images'])==int(mode!='text') and all(state['images']),trace
            assert state['disabled']==bool(error) and bool(state['notice'])==bool(error),trace
            if mode=='references':
                assert ('R2V' if side=='cheapbuddy' else 'I2V') in state['mode'],trace
            elif mode=='singleImage':assert 'I2V' in state['mode'],trace
            if error:
                if side=='fari':
                    assert error in state['notice'] and state['actions']==['重试' if lang=='zh' else 'Retry'],trace
                else:
                    assert error not in state['notice'] and bool(re.search('[一-龥]',state['notice']))==(lang=='zh'),trace
                    assert state['actions']==([] if case=='T545-disabled' else ['更换模型或规格' if lang=='zh' else 'Change model or settings']),trace
            name=case+'-'+layout+'-'+side+'.png'
            await page.screenshot(path=output/name,animations='disabled',full_page=True)
            if error and state['actions'] and side=='cheapbuddy':
                await page.locator('.approval .notice button').click()
                await page.locator('.approvalTop button[aria-expanded=true]').wait_for()
                state['adjustable']=True
            elif error and case!='T545-disabled':
                await page.locator('.approvalTop button[aria-expanded=false]').click()
                await page.locator('.approvalTop button[aria-expanded=true]').wait_for()
            if error and case!='T545-disabled':
                await page.evaluate('document.fonts.ready.then(()=>true)')
                await page.screenshot(path=output/('edit-'+name),animations='disabled',full_page=True)
            assert not unknown and not errors and not any(p.endswith('/run') for _,p in calls),trace
            results.append(dict(case=case,side=side,layout=layout,component=identity['component'],
                componentSHA256=identity['sha256'],quote=quotes[0],response=error or 'local preview',
                state=state,screenshot=name,sha256=sha(output/name)))
            print('PASS',case,layout,side,flush=True)
            if debug:break
    finally:
        await ctx.close()
    return results


def report(version,results):
    rows=[]
    page=['<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width">',
          '<title>模板报价卡复查</title><style>body{background:#07111f;color:#f2f7f8;font:16px/1.6 sans-serif;margin:30px auto;max-width:1550px;padding:0 16px}section{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}img{display:block;max-width:100%;margin-top:6px}a{color:#50e3a4}h2{margin-top:42px}@media(max-width:820px){section{grid-template-columns:1fr}}</style>',
          '<h1>模板报价卡复查</h1><p>在隔离页加载两套原编译组件和样式。两侧使用相同的本地模型目录和错误响应，金额为模拟值。没有真实派单或扣费。差异图将两张原截图左上对齐后比较。</p>']
    for case in cases:
        for layout in layouts:
            a,b=[next(r for r in results if r['case']==case and r['side']==s and r['layout']==layout) for s in variants]
            assert a['quote']==b['quote'] and a['response']==b['response']
            files=[Image.open(output/r['screenshot']).convert('RGB') for r in (a,b)]
            width,height=max(i.width for i in files),max(i.height for i in files)
            padded=[Image.new('RGB',(width,height)) for i in files]
            for layer,item in zip(padded,files):layer.paste(item)
            diff=ImageChops.difference(*padded)
            name=case+'-'+layout+'-diff.png'
            diff.save(output/name)
            rows.append(dict(case=case,layout=layout,fari=a,cheapbuddy=b,diff=name))
            page.append(f'<h2>{case} · {layout}</h2><section>')
            for title,row in zip(['Fari 原版','CheapBuddy 修复后'],[a,b]):
                src=row['screenshot']
                note=html.escape(row['state']['notice'] or row['state']['mode'])
                page.append(f'<div>{title}<a href="{src}"><img src="{src}" alt="{note}"></a></div>')
            page.append(f'</section><a href="{name}">查看差异图</a>')
    summary=dict(pairs=len(rows),beforeAfterImages=len(rows)*2,localOnly=True,dispatches=0,
        localizedFailures=sum(bool(r['cheapbuddy']['state']['notice']) for r in rows),
        settingsOpened=sum(bool(r['cheapbuddy']['state'].get('adjustable')) for r in rows))
    (output/'index.json').write_text(json.dumps(dict(version=version,summary=summary,pairs=rows),ensure_ascii=False,indent=2))
    (output/'index.html').write_text('\n'.join(page+['</html>']))
    print('PASS',summary)


async def run(debug):
    catalog=media_catalog()
    output.mkdir(parents=True,exist_ok=True)
    async with async_playwright() as driver:
        browser=await driver.chromium.launch(channel='chrome',headless=True)
        try:
            rows=await asyncio.gather(*(inspect(browser,side,l,catalog,debug) for l in (layouts[:1] if debug else layouts) for side in variants))
            if not debug:report(browser.version,[r for group in rows for r in group])
        finally:
            await browser.close()


if __name__ == '__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--debug',action='store_true')
    asyncio.run(run(parser.parse_args().debug))
