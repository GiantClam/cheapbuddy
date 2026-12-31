"""Join coverage by exact spec identifier. Do not count a smoke log, a draft or a model proposal as a film."""
import hashlib, json, base64
from pathlib import Path
from model_matrix import add_models

src=Path(__file__).resolve().parent
def read(path):return json.loads(path.read_text())
def digest(path):return hashlib.sha256(path.read_bytes()).hexdigest()
def conditions(index, item, t):
    if item['engine']=='model':
        needs={
            'stick':'A 模式需角色参考、分镜图及图生视频方案',
            'vox':'拼贴阶段需授权图片与模型生成的剪贴素材',
            'factory':'需选定镜头模型、角色或商品参考与整片方案',
            'ecom':'需真实商品和使用授权，再确认图生视频或真人素材',
            'science3d':'写实 B 模式需相应的写实视频模型与解剖参考',
        }[item['family']]
        if index==547:needs='翻拍需上传获准的原片与商品素材'
        if index==537:needs='照片锚定需确认使用权的纪实照片'
        return f'{needs}。本批无已确认的完整制作报价和授权，未派单。未明确计价的模型禁用，保留原生工程准备记录。'
    note='本地原创短片，按风格说明重画。'
    if item['family']=='science3d':note='固定版本的 Three.js 原生示例逐帧合成，另加原创解说和字幕。'
    if item['family']=='openmotion':
        note=('仅参考条目，未获取外部视频。' if t.get('referenceOnly') else '按目录运动说明编写原创镜头。')+'保留运动时钟、镜头表与源码，用自绘素材代替外部界面及品牌。'
    if index in [42,56,57]:note+='用原创程序绘图测渲染，未验证原风格要求的图像生成步骤。'
    if index==63:note+='原风格为默片，测试另外加了解说轨。'
    if item['family']=='newsdoc':note+='虚构报道样本，仅供本机非商业验证，未复核指定的完整片长。'
    if item['family']=='ecom':note+='商品、价格和参数仅作示意，未验实拍图和真实商品合规。'
    return note

def audit(out,expected,stage):
    films=out/'films'
    inventory=read(films/'video-streams.json')
    workspace=src.parents[1]/'.local/runtime/apps/server/src/utils/workspace'
    catalogue=read(workspace/'opuscar/official-catalog.json')+read(workspace/'motion/templates.json')
    summary,seen={},set()
    for code,name in expected.items():
        pos=int(code[1:])
        item=stage[name]
        t=catalogue[pos-1]
        assert item['code']==code and name.split('.')[1]==(t.get('slug') or t['id'])
        entry=summary[code]=dict(code=code,id=name,family=item['family'],engine=item['engine'],
            name=t.get('cn') or t.get('names',{}).get('zh-CN') or t.get('name'),
            note=conditions(pos,item,t),description=t.get('descriptionZh') or t.get('cn') or t.get('description'),
            referenceOnly=t.get('referenceOnly',False),documents=len(item['documents']),prepared=item['prepared'],
            film=False,receipt=False,sourceModelRun=False)
        if item['engine']=='model':
            assert code not in inventory
            continue
        folder=films/code
        if not (folder/'film.json').exists():
            entry['note']='未找到该模板的完整编码记录。'
            continue
        m=read(folder/'film.json')
        assert m['code']==code and m['id']==name and m['engine']=='code' and m['family']==item['family']
        for filename,hashKey in [('film.mp4','sha256'),('index.html','sourceSHA256'),('captions.vtt','captionsSHA256'),('TIMELINE.md','timelineSHA256')]:
            assert digest(folder/filename)==m[hashKey],(code,filename)
        visual=inventory[code]
        assert visual['sha256']==m['sha256'] and visual['h264'] not in seen,code
        seen.add(visual['h264'])
        video,audio,sub=m['streams']
        assert [x['codec_name'] for x in m['streams']]==['h264','aac','mov_text']
        assert m['speechPeak']>500 and int(video['nb_read_frames'])==24*m['duration']
        assert (m.get('backwardSeek') or m.get('sourceVideoSHA256')) and m['distinct']>=8*m['duration']
        assert m['voice'] in (folder/'captions.vtt').read_text()
        for i in range(2 if m.get('sourceVideoSHA256') else 3):assert (folder/f'{i}.jpg').stat().st_size>500
        entry.update({k:m[k] for k in ['duration','width','height','title','voice','cuts','sha256','distinct','bytes','localVoiceSeconds']})
        entry.update(film=True,videoSHA256=visual['h264'],frames=int(video['nb_read_frames']))
        if (folder/'receipt.json').exists():
            result=read(folder/'receipt.json')
            receipt=result['receipt']
            assert result['code']==code and result['id']==name and result['sourceSHA256']==m['sourceSHA256']
            assert result['sha256']==m['sha256'] and result['localOnly'] and not result['providerRun']
            assert result['reviewed']==['video','text'] and receipt['withAudio']
            assert receipt['style']==name.split('.')[1] and abs(receipt['duration']-m['duration'])<.05
            assert receipt['captions']==receipt['video'].replace('film.mp4','captions.vtt')
            entry.update(receipt=True,checks=result.get('checks',[]))
    add_models(films,workspace,summary,catalogue)
    return summary

def publish(out,records,summary):
    films=out/'films'
    rows=list(records.values())
    count=sum(r['film'] for r in rows)
    code=sum(r['engine']=='code' for r in rows)
    receipts=sum(r['receipt'] for r in rows)
    attr=dict(codeTemplates=code,modelTemplates=len(records)-code,codeFilms=count,
        remainingWithoutMP4=len(records)-count,localReceipts=receipts,
        referenceOnly=sum(r['referenceOnly'] for r in rows),localAAC=count,movText=count,webVTT=count,
        distinctH264=len({r['videoSHA256'] for r in rows if r['film']}),
        renderedSeconds=sum(r.get('duration',0) for r in rows),decodedFrames=sum(r.get('frames',0) for r in rows),
        bytes=sum(r.get('bytes',0) for r in rows),modelDispatches=0,syntheticApprovals=sum('mockModel' in r for r in rows),
        modelVisualSamples=sum('mockFilmSHA256' in r for r in rows),
        modelImageSamples=sum(r.get('mockStatus')=='模拟首图' for r in rows),
        modelPrerequisitesBlocked=sum(r.get('mockStatus')=='前置条件未满足' for r in rows),
        deniedModelOptions=sum(r.get('blockedQuotes',0) for r in rows),
        scope='本机原生工程、代码短片、系统朗读、字幕与测试回执。未核准原始素材、全部风格保真度、生产报价、真实审核或外部服务。')
    summary.update(attr)
    attr['byFamily']={}
    for family in sorted({r['family'] for r in rows}):
        subset=[r for r in rows if r['family']==family]
        attr['byFamily'][family]={'count':len(subset),'films':sum(r['film'] for r in subset),
            'receipts':sum(r['receipt'] for r in subset),'model':sum(r['engine']=='model' for r in subset)}
    (films/'summary.json').write_text(json.dumps(attr,ensure_ascii=False,indent=2)+'\n')
    (films/'manifest.json').write_text(json.dumps(rows,ensure_ascii=False,indent=1)+'\n')
    write_gallery(films,rows)
    return summary

def write_gallery(films,rows):
    template=(src/'gallery.html').read_text()
    captions={r['code']:base64.b64encode((films/r['code']/'captions.vtt').read_bytes()).decode('ascii')
              for r in rows if r['film']}
    template=template.replace('/*__VTT__*/',json.dumps(captions))
    (films/'index.html').write_text(template.replace('/*__INVENTORY__*/',json.dumps(rows,ensure_ascii=False).replace('<','\\u003c')))

if __name__=='__main__':
    films=src.parents[1]/'test-results/studio/films'
    write_gallery(films,read(films/'manifest.json'))
