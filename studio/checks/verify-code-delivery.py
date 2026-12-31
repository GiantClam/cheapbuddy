"""Independently inspect 544 existing local samples. Never render or dispatch."""
import csv, hashlib, json, re, subprocess, sys
from array import array
from collections import Counter,defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2]
WORK=ROOT/'.local/runtime/apps/server/src/utils/workspace'
DIR=ROOT/'test-results/studio'
OUT=DIR/'code-delivery'
OUT.mkdir(exist_ok=True)
def read(p):return json.loads(p.read_text())
def save(p,obj):p.write_text(json.dumps(obj,ensure_ascii=False,indent=1)+'\n')
def digest(p):return hashlib.sha256(p.read_bytes()).hexdigest()
stage={r['code']:r for r in read(DIR/'template-stage.json') if r['engine']=='code'}
matrix={r['规格']:r for r in csv.DictReader((DIR/'templates.csv').open(encoding='utf-8-sig')) if r['引擎']=='code'}
assert len(matrix)==len(stage)==544 and set(stage)==set(matrix)
def cue(text):
    def time(v):
        v=v.split(':')
        return sum(float(s)*(60**i) for i,s in enumerate(reversed(v)))
    header,stamp,*lines=[line.strip() for line in text.splitlines() if line.strip()]
    assert header=='WEBVTT' and len(lines)==1
    start,end=map(time,stamp.split(' --> '))
    return [start,end,lines[0]]
def inspect(code):
    folder=DIR/'films'/code
    file=folder/'film.mp4'
    assert file.is_file() and file.resolve().parent==folder and file.stat().st_size<8*1024**2
    meta=read(folder/'film.json')
    inp=['-protocol_whitelist','file,pipe','-threads','1','-i',str(file)]
    info=subprocess.check_output([ROOT/'.local/bin/ffprobe','-v','error','-show_entries',
        'stream=index,codec_name,codec_type,width,height,duration,nb_frames,sample_rate,avg_frame_rate','-of','json',*inp],timeout=20)
    streams=json.loads(info)['streams']
    # Decode video to a null sink and audio to memory. Extract the embedded text
    # and independently hash Annex B packet bytes in the same pass.
    proc=subprocess.run([ROOT/'.local/bin/ffmpeg','-nostdin','-hide_banner','-v','error','-xerror',*inp,
        '-map','0:v','-f','null','-','-map','0:a','-c:a','pcm_s16le','-ac','1','-ar','22050','-f','s16le','pipe:1',
        '-map','0:s','-c:s','webvtt','-f','webvtt','pipe:2',
        '-map','0:v','-c:v','copy','-bsf:v','h264_mp4toannexb','-f','hash','-hash','sha256','pipe:2'],
        capture_output=True,timeout=25,check=True)
    text=proc.stderr.decode()
    h264=re.findall(r'SHA256=([0-9a-f]{64})',text)
    assert len(h264)==1
    sub=cue(re.sub(r'SHA256=[0-9a-f]{64}','',text))
    samples=array('h',proc.stdout)
    begin,end=[round(t*22050) for t in sub[:2]]
    pcm=samples[begin:end]
    return dict(code=code,fileSHA256=digest(file),streams=streams,h264=h264[0],embedded=sub,
        sidecar=cue((folder/'captions.vtt').read_text()),decodedSeconds=round(len(samples)/22050,6),
        peakDuringCue=max(max(pcm),-min(pcm)),pcmSHA256=hashlib.sha256(proc.stdout).hexdigest())
def capture():
    result={}
    with ThreadPoolExecutor(3) as pool:
        for code,item in zip(matrix,pool.map(inspect,matrix)):
            result[code]=item
            if len(result)%100==0:print(len(result),'decoded',flush=True)
    save(OUT/'streams.json',result)
if __name__=='__main__' and '--cached' not in sys.argv:
    capture()

def summarize():
    streams=read(OUT/'streams.json')
    records=read(DIR/'films/video-streams.json')
    catalog=read(WORK/'opuscar/official-catalog.json')+read(WORK/'motion/templates.json')
    demos=read(DIR/'frames/manifest.json')
    downloads=read(DIR/'clip-downloads.json')
    picks={(lang,w):read(DIR/'picker'/f'{lang}-{w}.json')for lang in ('en','zh') for w in (390,1366)}
    assert set(streams)==set(matrix)==set(records)
    document_index=defaultdict(list)
    documents=set()
    for row in stage.values():
        if row['family']=='opuscar':
            documents.update(WORK/'opuscar'/d['path'] for d in row['documents'])
    documents.update(p for p in (WORK/'motion/guides').rglob('*.md'))
    documents.add(WORK/'motion/runtime/anatomy/SKILL.md')
    for p in sorted(documents):
        if p.is_file() and p.stat().st_size<2**20:
            document_index[digest(p)].append(str(p.relative_to(WORK)))
    review=[]
    by_code={}
    for code,entry in matrix.items():
        row=stage[code]
        ident=row['id']
        source=catalog[int(code[1:])-1]
        native=demos.get(code,{})
        directory=DIR/'films'/code
        m=read(directory/'film.json')
        fixture=read(directory/'receipt.json')
        bill=fixture['receipt']
        download=downloads['verified'][code]
        media=streams[code]
        video,audio,sub=media['streams']
        start,end,caption=media['embedded']
        seconds=m['duration']
        projectFiles=row['documents']
        docHits=[d['path'] for d in projectFiles if d['sha256'] in document_index]
        checks={}
        checks['identity']=ident==entry['授权目录标识']==m['id']==fixture['id'] and m['code']==fixture['code']==code and (source.get('slug') or source['id'])==ident.split('.',1)[1]
        checks['picker']=all(group[f'{code}-{lang}-{w}']['ok'] and group[f'{code}-{lang}-{w}']['key']==ident for (lang,w),group in picks.items())
        checks['prepared']=row['prepared'] and bool(projectFiles) and len(projectFiles)==int(entry['文档数']) and len(row['prompts'])==2 and all(re.fullmatch('[a-f0-9]{64}',s) for s in row['prompts']+[d['sha256']for d in projectFiles])
        checks['files']=all(digest(directory/name)==m[field]for name,field in [('film.mp4','sha256'),('index.html','sourceSHA256'),('captions.vtt','captionsSHA256'),('TIMELINE.md','timelineSHA256')])
        checks['video']=media['fileSHA256']==records[code]['sha256']==m['sha256']==entry['样片 SHA256'] and media['h264']==records[code]['h264']==entry['视频轨 SHA256'] and video['codec_name']=='h264' and video['width']==m['width'] and video['height']==m['height'] and video['avg_frame_rate']=='24/1' and int(video['nb_frames'])==24*seconds and abs(float(video['duration'])-seconds)<.01
        checks['audio']=audio['codec_name']=='aac' and abs(float(audio['duration'])-seconds)<.05 and abs(media['decodedSeconds']-seconds)<.05 and media['peakDuringCue']>500
        checks['frameCountRecord']=int(video['nb_frames'])==int(m['streams'][0]['nb_read_frames'])==int(entry['帧数'])
        checks['subtitles']=sub['codec_name']=='mov_text' and media['embedded']==media['sidecar'] and caption==m['voice'] and 0<=start<end<=seconds and abs(start-m['voiceStart'])<=.001 and abs(end-start-m['localVoiceSeconds'])<=.001
        checks['receipt']=fixture['localOnly'] and not fixture['providerRun'] and fixture['workspaceRemoved'] and fixture['reviewTransport']=='local-hash-allowlist' and fixture['reviewed']==['video','text'] and fixture['sha256']==m['sha256'] and fixture['sourceSHA256']==m['sourceSHA256'] and bill['withAudio'] and bill['style']==ident.split('.',1)[1] and abs(bill['duration']-seconds)<.05 and bill['captions']==bill['video'].replace('film.mp4','captions.vtt')
        checks['downloadRecord']=download['mp4']==m['sha256'] and download['vtt']==m['captionsSHA256'] and download['ranges']==[206,206,416] and downloads['guest']==downloads['afterLogout']==401
        nativeFrames=native.get('frames',[])
        checks['referenceFrames']=not native or (native['id']==ident and all(digest(DIR/'frames'/f['file'])==f['sha256']for f in nativeFrames))
        raw=native.get('nativeExport',{})
        if raw:
            checks['nativeSilentVideo']=not raw['audio'] and digest(DIR/'frames'/raw['file'])==raw['sha256']==m.get('sourceVideoSHA256')
        nativeState='无原生帧记录'
        gap='没有原生双帧或原渲染导出证据'
        if native:
            nativeState='原生双帧变化' if native.get('motion') else '原生双帧未通过'
            gap='原生双帧只证明两个时点画面不同' if native.get('motion') else str(native.get('error') or '两个时间点画面相同')
            if raw:
                nativeState='原生静音视频'
                gap='原生视频无音轨，解说与字幕来自本地样片'
            if native.get('missing'):gap+='，缺失 '+str(len(set(native['missing'])))+' 项依赖'
            if native.get('fontFallback'):gap+='，存在替代字体'
        if source.get('referenceOnly'):gap+='，目录仅供参考，未获取外部影片'
        if code in ('T042','T056','T057'):gap+='，隔离制图与本地绘制不能证明原模板制图步骤'
        if code=='T063':gap+='，原默片要求与样片额外配音需分开验收'
        if row['family']=='newsdoc':gap+='，未复核原指定片长'
        if row['family']=='ecom':gap+='，未核对真实商品与授权素材'
        failures=[k for k,v in checks.items() if not v]
        item={'规格':code,'目录标识':ident,'系列':row['family'],'名称':entry['名称'],'四环境选择取消':checks['picker'],
            '工程准备记录':checks['prepared'],'工程文档哈希数':len(projectFiles),'本地源库相同哈希数':len(docHits),'工程阶段交付标志':row['delivered'],
            '原生阶段':nativeState,'原生成片验收':'未证明','原生缺口':gap,'原缺失项及报错':entry['缺失或报错示例'],
            '原生静音文件':('frames/'+raw['file'])if raw else '', '本地样片复查':'需复核' if failures else '通过',
            '本地源码及镜头表':checks['files'],'样片秒数':seconds,'宽':video['width'],'高':video['height'],'解码视频帧数':int(video['nb_frames']),
            '视频流校验':checks['video'],'视频轨SHA256':media['h264'],'音频编码':audio['codec_name'],'解码音频秒数':media['decodedSeconds'],
            '解说期间峰值':media['peakDuringCue'],'声音校验':checks['audio'],'内外字幕与口播文本及时间一致':checks['subtitles'],
            '本地回执校验':checks['receipt'],'回执来源':fixture['reviewTransport'],'供应商实际执行':fixture['providerRun'],
            '下载与Range原记录':checks['downloadRecord'],'补充测试':','.join(fixture['checks']),'样片路径':f'films/{code}/film.mp4',
            '外置字幕路径':f'films/{code}/captions.vtt','回执路径':f'films/{code}/receipt.json','本地检查问题':','.join(failures),'原记录说明':entry['依赖与验收边界']}
        review.append(item)
        by_code[code]={'id':ident,'checks':checks,'prepared':row['prepared'],'originalStageDelivered':row['delivered'],
            'originalFilmVerified':False,'nativeStage':nativeState,'gap':gap,'nativeFrames':nativeFrames,'nativeSilentVideo':raw,
            'documentsWithLocalHashMatch':docHits,'documentsWithOnlyStageHash':[d['path'] for d in projectFiles if d['path']not in docHits],
            'evidence':{'stage':'template-stage.json','frameManifest':'frames/manifest.json','localFilm':item['样片路径'],'localMetadata':f'films/{code}/film.json',
            'receipt':item['回执路径'],'download':'clip-downloads.json','probe':'code-delivery/streams.json'}}
    with (OUT/'checklist.csv').open('w',encoding='utf-8-sig',newline='') as fp:
        writer=csv.DictWriter(fp,fieldnames=list(review[0]))
        writer.writeheader()
        writer.writerows(review)
    save(OUT/'evidence.json',by_code)
    summary={'total':len(review),'stages':dict(Counter(r['原生阶段']for r in review)),
        'sampleChecks':dict(Counter(r['本地样片复查'] for r in review)),
        'failed':{r['规格']:r['本地检查问题']for r in review if r['本地检查问题']},
        'distinctAnnexB':len({x['h264'] for x in streams.values()}),'distinctPCM':len({x['pcmSHA256'] for x in streams.values()}),
        'frames':sum(r['解码视频帧数']for r in review),'seconds':sum(r['样片秒数']for r in review),
        'projectDocs':sum(r['工程文档哈希数']for r in review),'sourceDocsFound':sum(r['本地源库相同哈希数']for r in review),
        'originalStageDelivered':sum(r['工程阶段交付标志'] for r in review),'originalFilmVerified':0,'providerRun':sum(r['供应商实际执行']for r in review)}
    save(OUT/'summary.json',summary)
    print(str(summary)[:650])
    if summary['failed']:raise SystemExit(1)
if __name__=='__main__':summarize()
