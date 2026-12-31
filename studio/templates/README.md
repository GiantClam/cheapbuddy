# 本机模板验收

同一套编号对应 [固定规格](../../../openspec/changes/add-fari-text-chat/input/templates.md)、原生目录、工程文档、两种语言和两种宽度的操作记录。[本机索引](../../test-results/studio/films/index.html)可筛选、播放、下载文件和查看每项的截图。字幕在画面下方独立显示。播放器支持播放、暂停、调整时间、音量、倍速及键盘操作。系统全屏不可用时可铺满当前窗口，按 Esc 退出。浏览器用内嵌 WebVTT 切换中文字幕，直接以 `file://` 打开不依赖本地 Web 服务。原片素材、商业分发授权和真实计费需要另行验证。此目录的程序只接受本项目测试输入，不接收生产用户上传。

## 当前验证结果

[578 个模板逐项状态](../../test-results/studio/outcomes.csv)关联 11 个系列、7,124 组画面和实际交付或拒绝凭证。[模型步骤](../../test-results/studio/models34/README.md)按本机新建的 26 笔隔离订单复验。旧 29 笔含 3 个独立代码模板的试单，不能重复计算。[544 份新回执](../../test-results/studio/code-delivery/deliveries/)通过原版新工程核对 4,739 个文档摘要和本地音视频文件。复验命令为 `CB_TEST_FIXTURES=local-only .local/bin/bun --no-env-file studio/templates/receipts.mjs --recheck 1 578`。原始演示依赖和[双帧兼容检查](../../test-results/studio/code-delivery/retest/README.md)另计。

## 首轮验证分层

| 记录 | 含义 |
| --- | --- |
| [总表](../../test-results/studio/templates.csv)和[摘要](../../test-results/studio/films/summary.json) | 578 个项目逐个按目录完整标识匹配，保留最初示例抽帧的错误和缺件。这些错误不代表新建工程必然失败。 |
| [代码模板](../../test-results/studio/films/index.html#T144) | 544 份编码视频，其中 22 份沿用原生 Science3D 静音画面，另 522 份按各风格和镜头说明编排原创测试场景。系统普通话朗读，外挂 VTT 和嵌入 mov_text。没有背景音乐。 |
| [画面复核](../../test-results/studio/films/quality.md) | 10 组抽查、三轮共 79 条重画及[62 组逐镜对比](../../test-results/studio/films/quality/review.md)。元数据和不同码流不能独立证明风格保真。 |
| [模型模板](../../test-results/studio/films/mock/matrix.csv) | 34 条逐项记录技术条件、说明文件、哈希与适配边界。25 条仅测 H3 六秒静音视觉请求，1 条仅测 GPT Image 的首图编辑，8 条缺少前置条件。 |
| [模拟账本](../../test-results/studio/films/mock/ledger.json) | 共 29 笔隔离测试，含上述 26 笔及 3 笔 Opuscar 独立图像请求。每笔从原始会话绑定模板，经 Studio 预估、正式报价、模拟批准、原生任务、审核替身及本机账本，复核相同批准重放和跨用户拒绝。模拟账户使用固定测试单位，不能用作业务单价。 |
| [拒绝记录](../../test-results/studio/films/mock/blocked.json) | 95 次不支持的媒体类型、模型或规格核验。身份读取后阻断，未进入后续询价和派单。只覆盖媒体入口。 |
| [离线播放复测](../../test-results/studio/films/quality/browser.json) | 544 份内嵌字幕逐字节核对。79 条重画样片在两种宽度下分别检查播放、画幅、下载、字幕和控件边界，另有[三种宽度最大化回退检查](../../test-results/studio/films/quality/player.json)。可查看[竖屏截图](../../test-results/studio/films/quality/T552-browser-390.jpg)。 |
| [浏览器记录](../../test-results/studio/films/browser.json) | 在 Chrome 1366 × 900 和 390 × 844 下验证筛选、详情、播放与阻断显示。按固定编号核对 6,936 个对照文件存在且非空，未逐图人工签字。 |

## 运行顺序

在独立工作树根目录运行。需要既有固定版本 Studio 运行时、FFmpeg、FFprobe、Bun、Node、Chrome、Python Playwright、Pillow、NumPy 及 macOS 本地普通话语音。先按 [上一轮说明](../../test-results/studio/baseline.md)完成目录、原生项目和 Science3D 抽帧采集。最后的目录校验读取原有本机测试站的 4780、4782 端口。

```bash
export PATH="/opt/homebrew/bin:$PATH"
export CB_TEST_FIXTURES=local-only
export PYTHONDONTWRITEBYTECODE=1
python3 studio/templates/batch.py --jobs 2
.local/bin/bun --no-env-file studio/templates/receipts.mjs
python3 studio/templates/video_audit.py
python3 studio/templates/mock_assets.py
node studio/templates/model-bridge.mjs
node studio/templates/model-gates.mjs
python3 studio/templates/mix_mock.py
python3 studio/checks/templates.py
python3 studio/templates/test_gallery.py
python3 studio/templates/test_revised.py
python3 studio/templates/test_player.py
python3 studio/templates/quality_frames.py
```

只调整离线图册时，用 `python3 studio/templates/report.py` 读取现有清单和字幕并重建图册，之后运行上述浏览器测试。不需重出样片或更新摘要。

第一轮七项重画可用 `python3 studio/templates/batch.py --only 14 115 119 137 165 393 518` 单独渲染，之后按顺序刷新回执、码流清单、目录、浏览器核验和抽帧对比。修改其他代码镜头后，可以用 `batch.py --start 144 --end 144` 和 `receipts.mjs 144 144` 单独重测。改过程序或计划时按输入指纹重新生成。每个样片目录包含当次使用的可编辑 HTML 和镜头表，原生运行时导入依赖准备好的同一版本 Studio 工程。建议运行完整校验后再使用总表。查询阶段只读既有证据，避免反复重新生成。

本批三轮固定复核记录以各轮保存的改前摘要为基准。使用当前数据复核时，按顺序运行 `python3 studio/templates/shared_shots.py --third`、`python3 studio/templates/review_strips.py | tee test-results/studio/films/quality/third/strips.log` 和 `python3 studio/templates/review_changes.py`。这三步用于本批档案核对，新增样片后需要另存基准，不能复用历史结论。

## 能证明的范围

代码模板按各自的画面和镜头方案抽样验证，存在共享绘制组件。OpenMotion 的 59 项仅供参考条目没有拉取外部样片。缺少商品实拍、人物授权、受限品牌、外部音乐或完整版素材的项目使用原创图形。6 至 15 秒测试片不证明指定长片、原始字体、逐帧风格一致、模型质量或完整原素材授权。独立原生工程使用测试账号和临时目录，图像和视频完成交付时按哈希核对，之后删除临时工程副本。回执中的原工程路径用于追溯。可下载文件在每个编号目录内。

原交付函数的审核测试替身只认可当次核验过的成片和字幕。未接审核服务时另测拒绝与清理。模型模板的上游替身使用程序化画面，H3 测试视频的声轨在取得模拟回执后由本地后期另加，不代表原生有声生成。未把被禁模型改写成其他模型。模型请求只核对可复用的视觉或单图接口，未批准或执行真实报价、真人营销、未授权动作、外部发布或付费调用。
