"""Prepare deterministic upstream fixtures. No test pattern is added to the code-render count."""
import batch
import asyncio
from playwright.async_api import async_playwright
from pathlib import Path
import json
async def main():
    out=batch.out/'mock'
    out.mkdir(exist_ok=True)
    batch.out=out
    gate=asyncio.Semaphore(2)
    async with async_playwright() as pw:
        browser=await pw.chromium.launch(channel='chrome',headless=True,args=['--mute-audio','--disable-background-networking'])
        async def work(line):
            value,rest=line.split(' ',1)
            i=int(value)
            palette,title,voice,cuts=rest.split('|')
            stage=batch.stage[i]
            detail=batch.motion[i-100]
            assert stage['engine']=='model' and stage['id']=='motion.'+detail['id']
            code=stage['code']
            plan=dict(code=code,id=stage['id'],family=stage['family'],engine='model',title=title,palette=palette,voice=voice,
                cuts=cuts.split(),notes='本地程序化模拟上游单镜头。未调用真实模型。',mock=True)
            async with gate:
                print(code,await batch.render(browser,i,plan,False),flush=True)
                folder=out/code
                assert json.loads((folder/'film.json').read_text())['duration']==6
                await batch.process(batch.bin_dir/'ffmpeg','-nostdin','-v','error','-y','-i',folder/'film.mp4','-map','0:v',
                    '-an','-vf','scale=1366:768,setsar=1','-c:v','libx264','-pix_fmt','yuv420p','-threads','2',
                    '-preset','veryfast','-crf','24','-movflags','+faststart',folder/'provider.mp4')
        await asyncio.gather(*[work(line) for line in (batch.src/'model-plans.tsv').read_text().splitlines() if line.strip()])
        await browser.close()
    for i,source in [(42,42),(56,56),(57,57),(548,551)]:
        folder=out/f'T{i:03d}'
        folder.mkdir(exist_ok=True)
        await batch.process(batch.bin_dir/'ffmpeg','-nostdin','-v','error','-y','-i',out.parent/f'T{source:03d}/1.jpg',
            '-vf','crop=270:270,scale=1024:1024','-frames:v','1',folder/'sample.png')
if __name__=='__main__':asyncio.run(main())
