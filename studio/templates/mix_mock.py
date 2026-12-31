"""Mux the actual fixture provider video track with local narration after receipt verification."""
import batch,asyncio,json
from pathlib import Path

async def main():
    root=batch.out/'mock'
    items=json.loads((root/'ledger.json').read_text())
    assert len(items)==29
    for item in items:
        code=item['code']
        folder=root/code
        if item['model']!='MiniMax-H3':continue
        source=folder/'provider.mp4'
        assert item['fileDigest']==batch.digest(source)
        result=json.loads((folder/'result.json').read_text())
        assert result['digest']==item['fileDigest'] and result['receipt']['status']=='settled'
        original=folder/'film.mp4'
        mixed=folder/'test-clip.mp4'
        await batch.process(batch.bin_dir/'ffmpeg','-nostdin','-v','error','-y','-i',source,'-i',original,
            '-map','0:v:0','-map','1:a:0','-map','1:s:0','-c','copy','-metadata',f'title={code} 本地上游测试片，未调用真实模型',
            '-movflags','+faststart',mixed)
        tracks=await batch.streams(mixed)
        assert [i['codec_name'] for i in tracks]==['h264','aac','mov_text']
        video,audio,sub=tracks
        assert (int(video['nb_read_frames']),video['width'],video['height'])==(144,1366,768)
        assert 5.9<float(audio['duration'])<6.1 and int(sub['nb_read_frames'])>=1
        meta=json.loads((folder/'film.json').read_text())
        assert meta['sha256']==batch.digest(original) and meta['speechPeak']>500
        batch.save(folder/'mix.json',dict(code=code,providerFixtureSHA256=batch.digest(source),file=mixed.name,sha256=batch.digest(mixed),
            narrationFixtureSHA256=meta['sha256'],tracks=tracks,localOnly=True,realProviderRun=False))
        print(code,'local mock mixed and decoded',flush=True)
if __name__=='__main__':asyncio.run(main())
