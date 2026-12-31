"""Per-guide compatibility with already priced CheapBuddy media methods, from local evidence only."""
import json,csv,hashlib

def sha(file):return hashlib.sha256(file.read_bytes()).hexdigest()
def load(file):return json.loads(file.read_text())
reason={
100:'经典黑白 A1。按主人物动作做单镜，样例采用横屏文字转视频。',
101:'潮酷 A2。沿用 A1 的导演流程，颜色和节奏由脚本限定。',
102:'洞穴 A3。沿用 A1 的导演流程，岩壁与动作连续性需人工检查。',
103:'治愈 A4。沿用 A1 的导演流程，复用角色设定，跨镜连续性未测。',
104:'历史 A5。沿用 A1 的导演流程，服饰和场景要求需另审。',
105:'A6 的 Veo 3.1 Fast 是历史示例，允许按实际模型能力重排。只测自制首帧接视频，指定 Gemini Puck 独立旁白未计价。',
106:'A7 按四段提示中前两个固定段落及图片参考测试。保留插画参考用途，不作首帧。外部旁白未接。',
107:'A8 首段纯文生，原示例默认 Flow。只测 H3 文生入口，未把它当 Flow 服务或续拍验收。',
108:'A9 固定角色描述和无附图的动作脚本。只测 H3 文生入口，未验整段 15 秒连贯性。',
530:'商业剪纸，以齿轮和建筑为画面参照。',
531:'美式复古，以剪贴画报为画面参照。',
532:'瑞士网格，以图文分区和几何色块为参照。',
533:'水墨拼贴，以纸纹和山景剪贴为参照。',
534:'朋克独立志，以撕边拼字和撞色图形为参照。',
535:'报纸头版，以新闻纸和旧城剪影为参照。',
536:'七十年代复古，以暖色版画和街区为参照。',
537:'照片锚定，仅使用原创模拟画面。未做真实纪实照片或人像锁定。',
538:'电影微缩。仅测场景参考接视觉片段，独立旁白和配乐未计价。',
539:'数据解说。仅测图表样例接视觉片段，未做事实核验、模型旁白或配乐。',
540:'发布片。只测商品示意接视觉片段，完整 30 秒结构、旁白和配乐未验。',
541:'创作者广告。只测横屏视觉接口，默认竖屏真人手持、原生口播与口型未验。',
542:'短剧。只测横屏视觉接口，默认竖屏对白、反转及人物跨镜一致性未验。',
543:'奇幻叙事。只测原创场景参考接视觉片段，模型旁白与配乐未计价。',
544:'动画叙事。只测原创场景参考接视觉片段，原生对白与口型未验。',
545:'剧情植入需剧本盲审、干净的 9:16 2K 参考组和原声分段。本站静图限正方形 1024，未授权指定独立评审模型。',
546:'沉浸短剧继承剧情植入的技术要求，含四份视觉锚点。9:16 2K 参考图及盲审链路不具备。',
547:'翻拍还需已获准的参考原片、商品原件与分镜盲评。未提供原片，不用其他模板或示例替代。',
548:'试投套图中 M1 正方形产品首图具备参考编辑路径。仅测商品图替身输入。S1 竖屏关键帧和原生有声视频未接。',
549:'达人口播先过四项剧本审查，再锁定竖版人物与商品同框图。正方形图片接口不满足 9:16，H3 测试接口不接受原生音频选项。',
550:'商品微距允许 16:9 横版。仅以自制样品画面验证独立视觉段，真实商品、长镜头、原始拍摄素材和品牌落版未验。',
575:'胰腺写实 B，需先核对三维锚点与无字临床提示。',
576:'膝关节写实 B，需先核对三维锚点与微距视角。',
577:'眼球写实 B，需先核对三维锚点与光学示意。',
578:'神经元写实 B，需先核对三维锚点与局部放大。',
}
def add_models(films,workspace,records,catalogue):
    mock=films/'mock'
    ops={r['code']:r for r in load(mock/'ledger.json')}
    blocked={r['code']:r for r in load(mock/'blocked.json')}
    assert len(ops)==29 and len(blocked)==len(reason)==34
    matrix=[]
    for code,row in records.items():
        pos=int(code[1:])
        operation=ops.get(code)
        result=None
        if operation:
            folder=mock/code
            result=load(folder/'result.json')
            assert result['id']==operation['tool']==row['id']
            assert result['foreignDenied'] and result['replaySameTask'] and result['localFixtureOnly']
            assert result['receipt']['status']==operation['billing']=='settled'
            assert result['receipt']['charged']==operation['deliveredQuota']>0
            assert operation['source']=='template' and operation['localOnly']
            shot=operation['model']=='MiniMax-H3'
            assert result['digest']==operation['fileDigest']==sha(folder/('provider.mp4' if shot else 'sample.png'))
            row.update(mockModel=operation['model'],mockMode=result['mode'],mockAsset='test-clip.mp4' if shot else 'sample.png',
                       mockReceipt=f'mock/{code}/ledger.json',mockStatus='模拟视觉片段' if shot else '模拟首图' if pos==548 else '模拟制图')
            if shot:
                mixed=load(folder/'mix.json')
                assert mixed['providerFixtureSHA256']==result['digest'] and mixed['sha256']==sha(folder/'test-clip.mp4')
                row['mockFilmSHA256']=mixed['sha256']
        if row['engine']!='model':
            if operation:row['note']='本地程序化短片。独立验证一份模拟文生图报价、批准与结算，未验证真实生成图或与成片的画面一致性。'
            continue
        refs=blocked[code]
        assert refs['id']==row['id']
        note=reason[pos]
        family=row['family']
        guide=catalogue[pos-1]['guide']
        if family=='stick':
            source='guides/stick/studio.md:5'
            note+=' A 模式可按可用模型时长拆镜，6 秒仅测视觉环节。'
        elif family=='vox':
            source='guides/vox/studio.md:20–37'
            note+=' 假设已有已审的横屏海报，接 6 秒镜头。自绘参照只验连通。横屏海报生成、独立旁白与配乐未接。'
        elif family=='factory':
            source='guides/factory/studio.md:22–50'
            note+=' 以已有横向关键帧为测试前提，未接原比例静帧生成。'
        elif family=='science3d':
            source='guides/science3d/engine-b-photoreal.md:11–31'
            note+=' 两款图片模型均不提供 2K 横竖屏锚点，说明列出的 Seedance、Veo、Kling 没有本站授权费率。未擅自替换成 H3。'
        else:
            source='guides/ecom/story-drama.md:37–51' if pos<=547 else 'guides/ecom/studio.md:49–63'
        if not operation:row['mockStatus']='前置条件未满足'
        row.update(note=note+' 无真实派单。',guide=guide,guideSHA256=sha(workspace/'motion'/guide),
            routeGuide=source,blockedQuotes=len(refs['blocked']))
        matrix.append([code,row['id'],row['mockStatus'],row.get('mockModel',''),row.get('mockMode',''),guide,
            row['guideSHA256'],source,row['note'],row['blockedQuotes'],row.get('mockReceipt','')])
    with (mock/'matrix.csv').open('w',encoding='utf-8-sig') as f:
        w=csv.writer(f)
        w.writerow(['编号','模板','本地分步状态','模拟模型','输入方式','模板指南','指南 SHA256','共用流程依据','实际边界','拦截数','隔离账本'])
        w.writerows(matrix)
    assert len(matrix)==34
