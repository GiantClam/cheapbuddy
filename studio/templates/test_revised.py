"""Verify all revised MP4s and the exact WebVTT tracks embedded in the offline review gallery."""
import json,hashlib,base64,re
from pathlib import Path
from playwright.sync_api import sync_playwright
out=Path(__file__).resolve().parents[2]/'test-results/studio/films'
quality=out/'quality'
def read(p):return json.loads(p.read_text())
changes={**read(quality/'updated.json'),**read(quality/'changed.json')}
records={r['code']:r for r in read(out/'manifest.json')}
assert len(changes)==79
inline=json.loads(re.search(r'^const captions=(.+)$',(out/'index.html').read_text(),re.M)[1])
assert set(inline)=={k for k,r in records.items() if r['film']} and len(inline)==544
verified={}
for code,value in inline.items():
    data=base64.b64decode(value,validate=True)
    digest=hashlib.sha256(data).hexdigest()
    assert data==(out/code/'captions.vtt').read_bytes()
    assert digest==read(out/code/'film.json')['captionsSHA256']
    verified[code]=digest
(quality/'inline-captions.json').write_text(json.dumps(verified,indent=1)+'\n')
print('PASS',len(verified),'inline WebVTT records',flush=True)
checks=[]
with sync_playwright() as pw:
    browser=pw.chromium.launch(channel='chrome',headless=True,args=['--mute-audio'])
    for width,height in [(1366,900),(390,844)]:
        page=browser.new_page(viewport={'width':width,'height':height},offline=True)
        errors=[]
        page.on('pageerror',lambda err:errors.append(str(err)))
        page.set_default_timeout(7000)
        page.goto((out/'index.html').as_uri()+'#T341')
        for code in sorted(changes):
            row=records[code]
            page.fill('#search',code)
            assert page.locator('#list button').count()==1
            assert page.locator('#tag').text_content().startswith(code)
            video=page.locator('#stage video').first
            media=out/code/'film.mp4'
            assert hashlib.sha256(media.read_bytes()).hexdigest()==changes[code]['after']
            assert video.get_attribute('src')==code+'/film.mp4'
            assert page.locator('#stage .links a[download]').first.get_attribute('href')==code+'/film.mp4'
            raw=video.locator('track').get_attribute('src')
            assert base64.b64decode(raw.split(',')[1],validate=True)==(out/code/'captions.vtt').read_bytes()
            player=page.locator('#stage .player').first
            assert video.evaluate("v=>!v.controls&&v.textTracks[0].mode==='hidden'")
            player.locator('.play').press('Enter')
            page.wait_for_function("""()=>{const v=document.querySelector('#stage video');
                return v.currentTime>0&&v.textTracks[0].cues?.length===1}""")
            player.locator('.play').press('Space')
            assert video.evaluate('v=>v.paused')
            state=video.evaluate("""v=>{const r=v.getBoundingClientRect(),cue=v.textTracks[0].cues[0];
              const text=cue.text;v.currentTime=(cue.startTime+cue.endTime)/2;
              return {width:v.videoWidth,height:v.videoHeight,duration:v.duration,fit:getComputedStyle(v).objectFit,
                 left:r.left,right:r.right,overflow:document.documentElement.scrollWidth>innerWidth,text}}""")
            assert state['width']==row['width'] and state['height']==row['height']
            assert abs(state['duration']-row['duration'])<.1
            assert state['fit']=='contain' and state['left']>=0 and state['right']<=width and not state['overflow'],(code,state)
            assert state['text']==row['voice']
            page.wait_for_function("""()=>{const v=document.querySelector('#stage video');
              return !v.seeking&&v.textTracks[0].activeCues.length===1}""")
            page.wait_for_function("""()=>document.querySelector('#stage .player .cue').textContent.length>0""")
            assert player.locator('.cue').text_content()==row['voice']
            dimensions=player.evaluate("""p=>{
               const rect=s=>p.querySelector(s).getBoundingClientRect()
               const v=rect('video'),sub=rect('.subtitles'),cue=rect('.cue'),a=rect('.actions')
               const parts=[...p.querySelectorAll('.actions button,.actions input,.actions select')].filter(el=>!el.hidden)
               return {nativeControls:p.querySelector('video').controls,
                 frameHeight:v.height,subtitleHeight:sub.height,captionBelow:sub.top>=v.bottom-.1,
                 actionsBelow:a.top>=sub.bottom-.1,withInsets:cue.top>=sub.top&&cue.bottom<=sub.bottom,
                 controlsWithinPlayer:parts.every(el=>{const x=el.getBoundingClientRect();return x.top>=a.top&&x.left>=a.left-.1&&x.right<=a.right+.1}),
                 captionUnclipped:p.querySelector('.cue').scrollWidth<=p.querySelector('.cue').clientWidth}
            }""")
            assert not dimensions.pop('nativeControls') and all(dimensions.values()),(code,dimensions)
            state.update(dimensions)
            if code in ['T341','T487','T551','T552']:
                player.screenshot(path=quality/f'{code}-browser-{width}.jpg',quality=90)
                player.locator('.cc').press('Enter')
                assert player.locator('.cue').text_content()==''
                assert player.locator('.subtitles').bounding_box()['height']==dimensions['subtitleHeight']
                player.locator('.cc').press('Space')
                assert player.locator('.cue').text_content()==row['voice']
                player.locator('.mute').press('Enter')
                assert video.evaluate('v=>v.muted')
                page.wait_for_function("()=>document.querySelector('#stage .volume').value==='0'")
                player.locator('.volume').press('ArrowRight')
                assert video.evaluate('v=>!v.muted&&v.volume>0')
                player.locator('.rate').select_option('1.5')
                assert video.evaluate('v=>v.playbackRate===1.5')
                original=video.evaluate('v=>v.currentTime')
                player.locator('.seek').press('ArrowRight')
                assert video.evaluate('v=>v.currentTime')>original
            checks.append(dict(code=code,viewport=width,**state))
        assert not errors,errors
        page.close()
    browser.close()
assert len(checks)==158
(quality/'browser.json').write_text(json.dumps(checks,ensure_ascii=False,indent=1)+'\n')
print('PASS',len(checks),'revised movie, frame fit, subtitle and download cases')
