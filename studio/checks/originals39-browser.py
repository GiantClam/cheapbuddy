"""Exercise all source pairs, mobile and desktop selectors, and the project viewers offline."""
from pathlib import Path
from playwright.sync_api import sync_playwright
from reference_catalog import save,load,report
from urllib.parse import urlsplit,unquote
if not __debug__:raise RuntimeError('Use assertions')
root=report/'originals39'
result=[]
with sync_playwright() as pw:
    browser=pw.chromium.launch(channel='chrome',headless=True,args=['--disable-sync','--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND'])
    for width in (1366,390):
        p=browser.new_page(viewport={'width':width,'height':900 if width==1366 else 844},offline=True)
        errors=[]
        p.on('pageerror',lambda e:errors.append(str(e)[:100]))
        p.on('requestfailed',lambda r:errors.append(r.url[-65:]))
        for kind in ('main','ledger','fleet','captions'):
            path=(root if kind=='main' else root/kind)/'index.html'
            p.goto(path.as_uri())
            p.wait_for_selector('#pairs img')
            for file in p.evaluate("Array.from(document.links,a=>a.href).filter(u=>u.startsWith('file:'))"):
                assert Path(unquote(urlsplit(file).path)).is_file(),file
            assert p.evaluate('document.documentElement.scrollWidth<=innerWidth+1')
            p.screenshot(path=root/f'{kind}-{width}.jpg',quality=90,full_page=True)
            p.locator('#next').click()
            p.locator('#prev').click()
            p.wait_for_function("Array.from(document.images).every(x=>x.complete&&x.naturalWidth>0)")
            if kind=='main':
                p.locator('#all button').last.click()
                assert p.locator('#item').input_value()=='39'
                count=p.evaluate("""async()=>{
                  const seen=new Set()
                  for (const layout of Array.from($('layout').options,o=>o.value)) {
                    $('layout').value=layout
                    for(let no=1;no<=39;no++){
                      $('item').value=no
                      for(let q of ['first','second']){
                        $(q).click()
                        const ims=Array.from(document.images)
                        if(ims.length!==3)throw Error('missing side')
                        await Promise.all(ims.map(x=>x.decode()))
                        if(ims.some(i=>!i.src.includes(layout)||i.naturalWidth!==Number(layout.split('-')[1])))throw Error('layout')
                        if(document.documentElement.scrollWidth>innerWidth+1)throw Error('horizontal overflow')
                        ims.forEach(i=>seen.add(i.src))
                      }
                    }
                  }
                  return seen.size
                }""")
                assert count==936,count
            else:
                p.locator('#peak').click()
                count=p.evaluate("""async()=>{
                    const all=new Set()
                    for(let i=0;i<frames.length;i++){
                      openFrame(i)
                      const ims=Array.from(document.images)
                      await Promise.all(ims.map(x=>x.decode()))
                      if(ims.length!==3||ims.some(x=>x.naturalWidth!==1280)||document.documentElement.scrollWidth>innerWidth+1)throw Error('images')
                      ims.forEach(x=>all.add(x.src))
                    }
                    return all.size
                }""")
                assert count==3*{'ledger':1300,'fleet':7,'captions':27}[kind]
            assert not errors,errors[:4]
            result.append(dict(page=kind,width=width,decoded=count,errors=0,browser=browser.version))
            print(result[-1],flush=True)
            save(root/'browser.json',result)
        p.context.close()
    browser.close()
