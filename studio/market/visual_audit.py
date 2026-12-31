"""Save independent DOM measurements and revision screenshots without touching earlier evidence."""
from pathlib import Path
import os,json
root=Path(__file__).resolve().parents[2]
audit=os.getenv('MARKET_A16')=='1'
out=root/'test-results/market/review'
js=Path(__file__).with_name('visual-audit.js').read_text()
def measure(page,group,name,origin,dialog=False):
    if not audit:return False
    if os.getenv('MARKET_A16_PROBE') and name!=os.environ['MARKET_A16_PROBE']:return True
    if name.startswith('V09-10'):
        page.wait_for_function('''() => [...document.querySelectorAll(".skGithubModal")].some(e=>{
           if(!e.offsetWidth)return false
           for(;e;e=e.parentElement)if(Number(getComputedStyle(e).opacity)<.98)return false
           return true})''')
        page.wait_for_timeout(300)
    if name.startswith('V09-21'):
        page.get_by_text('8500 积分' if 'zh-CN' in name else '8500 credits',exact=False).first.wait_for()
    if group=='screens':
        page.mouse.move(0,0)
        page.wait_for_timeout(250)
    if os.getenv('MARKET_SEGMENTS')=='1':
        from segments import capture
        return capture(page,name,origin,group)
    folder=out/group
    folder.mkdir(parents=True,exist_ok=True)
    side='source' if origin else 'target'
    report=page.evaluate(js)
    (folder/(name+'-'+side+'.json')).write_text(json.dumps(report,ensure_ascii=False))
    if not origin:
        page.screenshot(path=folder/(name+'.png'),animations='disabled',caret='hide',full_page=not dialog)
        print('REVIEW',group,name,report['documentWidth'],report['warnings'],report['critical'],flush=True)
    return True
