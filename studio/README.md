# CheapBuddy 对话与创作工作台

## 独立分支接入

本分支包含主站入口、对话和制作工具的集成代码、技能市场、结算后台适配、模板流程以及检查脚本。主站使用 Node 24，执行 `npm ci`、`npm run build`。工作台另需按固定版本导入授权依赖。私有上游、模板素材、账号数据、本机数据库与截图不随公开仓库分发。下方 test-results 链接供已有验收档案的开发者使用。

在仓库根目录导入有权限使用的开发工作区。也可按[导入脚本](checks/prepare-upstreams.py)说明指定本地 Git 源和模板目录。

~~~sh
python3 -B studio/checks/prepare-upstreams.py --workspace /path/to/authorized-workspace
python3 -B studio/checks/prepare-upstreams.py --check
~~~

本地复核中，5 个演示仍缺 8 份完整视频输入和 29 张原画。原工程可绘制 2,507 / 7,395 帧，网页对照另计 312 组。

[逐屏验收](../test-results/index.html) · [入口与会话](../test-results/entry/report.md) · [计费核对](../test-results/bridge/report.md) · [技能市场](../test-results/market/index.html) · [原模块联调](../test-results/studio/smoke.log) · [OpenSpec](../../openspec/changes/add-fari-text-chat/proposal.md)

## 在线同款

[使用与复验](remix/README.md) · [800 组对照及 35 张本站步骤](../test-results/studio/remix/index.html) · [目录与费率](../test-results/remix/catalog.md) · [演示工程核验](../test-results/studio/remix/README.md)

2026-12-31 工作台「灵感 → 模板」和独立同款页接入公开快照 161 项。可登录后按组进入、预览、上传与替换照片、编辑草稿、管理作品和分享。没有完整本站费率的制作均禁用。144 个模板可用本站模型适配，保留竖屏和配方时长，交付无声视频。须按所选组核价、逐步确认，另外 17 项禁用。参见[模型核验](../test-results/remix/recipes/README.md)和[模拟结算报告](../test-results/remix/transactions/README.md)。只有作者主动分享才生成链接，撤销或删除后链接失效。访客只看成片，分享奖励关闭。

## 原版模板复验与本机重放

[452 项查看器](../test-results/studio/reference/index.html) · [原版入口和验收边界](../test-results/studio/reference/README.md) · [29 项工程状态](../test-results/studio/reference/projects-latest.csv) · [逐屏明细](../test-results/studio/reference/comparison.csv)

原有 578 项创作者模板单独验收。452 项动态或静态展示保留真实双帧或两次静态记录。29 项演示工程中 24 项已能在常规时点运行原入口，5 项仍限镜头。完整工程、音画及计费不能从截图推定。见[当前缺件表](../test-results/studio/reference/inputs-needed.csv)。

### 六个演示的详情与原工程

[播放截图](../test-results/studio/reference/site-player/index.html) · [故障复验](../test-results/studio/reference/site-fallback/pairs.html) · [取材](../test-results/studio/reference/site-origins/README.md) · [蜂场镜头](../test-results/studio/reference/site-authors/README.md) · [档案解说波形](../test-results/studio/reference/site-speech/README.md)

仅启用 --local-references 的本机验收构建在详情中使用六条已验证的无声影片。素材放在 .local/fari-reference/full，校验记录在 test-results/studio/reference/site-tracks。缺少文件或记录时保留原有短预览，校验不一致时中止打包。已打包的正片在播放时出错会显示提示并降为卡片短片。没有运行时外部回源或计费操作。未改变创作工具的本地测试片。

在已有离线缓存和测试环境中，先运行 site-tracks-verify.py，完成组件编译后用 site-player.py 生成当前六项对照。工作台只在本机隔离服务用 fullExamples 为 true 的截图配置执行。运行 site-access.py 核对授权，再执行 site-fallback.py、site-fallback-pairs.py、site-fullscreen.py 和 site-player-report.py --strict，最后用 site-status.py 更新原工程状态。这些脚本均在 studio/checks 下。编译工作台期间不要并发编译组件或读取临时替换的基线源码。上一版 repair-current.csv 和 missing-inputs.csv 是本轮查缺基线，保留用于复核。


本次工作区已保留原缓存及编译产物。使用本机固定版本的 Vue、Chrome、Bun 1.4.5 和 FFmpeg。先在本目录的上一级工作区内执行下列离线核验，所有来源和截图留在 .local 与 test-results。重新取公共素材的脚本单独执行，工作台运行时不会代取外部整片。

~~~sh
python3 -B studio/checks/motion-frames.py --check-chrome
python3 -B studio/checks/motion-art.py
python3 -B studio/checks/motion-art-report.py
python3 -B studio/checks/opus-official.py --offline --browser
python3 -B studio/checks/scene-replay.py
python3 -B studio/checks/illustrated-scenes.py
node studio/checks/reference-ui.mjs
python3 -B studio/checks/paired-reference.py zh-1366,zh-390,en-1366,en-390
.local/opus-repair/venv/bin/python -B studio/checks/scene-audit.py
python3 -B studio/checks/reference-report.py
~~~

已有成绩且无告警的组件截图可断点复用。为最后一条截图命令追加空格分隔的编号可强制重拍。完整页面验证和模板套用检查只使用 studio/local.mjs --fixtures 提供的进程内授权。将核对配置写入 .local/test-reference 后按已有截图流程启动对比。配置使用 layouts 数组指定布局，only 数组指定编号，或用 entry 字段值 true 测试首页套用。不要在普通运行环境传入账号凭据。工作台启动后可用 python3 -B studio/checks/verify-reference.py 核对查看器、访客拦截、媒体摘要和分段读取。

重新建立原版缓存用 reference_catalog.py 核对 git 固定版本，reference_grid.py 校验公开无声视频，reference_posters.py 和 motion-art.py --fetch 校验海报与图集。Opuscar 复跑见[补件记录](../test-results/studio/reference/opus-repair/README.md)和[绘制片段](../test-results/studio/reference/illustrated/README.md)。scene-inputs.py 只为 T003、T006 准备指定原镜头的输入。

本机构建用 node studio/buildTarget.mjs --stage --replay-samples --local-references，PATH 包含 .local/bin。先运行 python3 -B studio/checks/film-replay.py，按已有回执哈希从可读取的本机副本恢复 544 套短片、字幕与封面，输出在 .local/film-replay。该构建写入 .local/runtime/build/reference-target。普通构建可以独立启用 --local-references，未选择该参数时不会将原版预览带入包。对照组件编译与应用编译依次执行，应用编译会临时适配并恢复源文件。确认构建完成后再切换本机测试目录。

## 本轮复核入口

- [工作台与截图总览](../test-results/index.html) · [925 项规格索引](../test-results/matrix.csv) · [逐屏对照](../test-results/screens.html) · [长页与弹窗](../test-results/scroll.html)
- [49 种输入与当前分组](../test-results/bridge/round3/matrix.csv) · [原站成本和本站计量](../test-results/bridge/rates/README.md) · [单图、多图与白模复测](../test-results/bridge/round3/README.md)
- [本地样片与交付回执](../test-results/studio/films/index.html) · [画面复核](../test-results/studio/films/quality.md) · [模型模板的分步核对](../test-results/studio/models34/README.md)
- [原入口参照逐屏复查](../test-results/context/index.html) · [逐项改动和分母](../test-results/context/README.md) · [578 个模板逐项状态](../test-results/studio/outcomes.csv)

登录后在对话页选择有媒体权限的分组。「灵感 → 模板」可以打开原生模板介绍。34 个模型模板在「打开草稿」后保留模板选择和提示词，发送前不占用对话额度。25 个允许按当前分组询价单个无声镜头，T548 只允许编辑商品首图，其余 8 个仅准备方案和素材。首次派单和未执行的审批重试会复核分组授权和报价。重复确认已执行的审批只取回原任务。单图和多图编辑在手动制作的图片面板内。通过「工具 → 技能与连接器 → 视频模板」搜索完整模板编号对应的目录名，如 `opuscar.caption-news`，点击「试播」可播放本机短样片并下载。模型模板显示「要求」，可先选择并准备素材。首页 8 个推荐条目可播放本机固定版本的原片。34 个模型模板有各自的制作条件说明，其中 7 个可播放原目录指定的本地示例。

## 本机运行

当前工作区为 `codex/cheapbuddy-studio`。在已装好依赖的本机可双击[启动本地工作台.command](启动本地工作台.command)，也可在此独立工作区根目录运行 `node studio/local.mjs --fixtures`，访问 [AI 对话](http://127.0.0.1:4780/chat/)，使用本地测试账号走主站表单。账号生成规则仅见 [local.mjs](local.mjs)，不要输入真实资料。测试账号 1、2、3 普通，3 留作空白体验。42、43 可复核市场，42 另有运营权限。选择本人的组和 Key 编号后进入工作台。[创作者中心](http://127.0.0.1:4780/chat/api/market/creator/earnings)、[市场管理](http://127.0.0.1:4780/chat/api/market/admin/skill-market)、[运营](http://127.0.0.1:4780/chat/api/market/admin/operations) 都需先登录。

使用 macOS arm64，Node 24.3，Bun 1.4.5。请先完成上方的本机依赖导入。主站先执行 `npm ci` 和 `npm run build`。需要重建时，在本机隔离目录 `.local/bin/` 提供 Bun、FFmpeg 与 FFprobe。初次运行 `node studio/build.mjs`，再运行 `node studio/buildTarget.mjs` 生成本机目标目录。按下文恢复已有原片，接着运行 `node studio/buildTarget.mjs --local-samples` 和 `bash studio/market/build.sh`。已存在完整 overlay 时使用 `node studio/build.mjs --resume`。主站构建、工作台构建和市场构建互相独立。构建期间不要刷新正在运行的工作台，前端分包的文件名可能变化。

`studio/local.mjs` 由本地父进程管理工作台和市场子进程。主站 4780、原适配器 4781、目标页 4782、模拟账户与 Relay 4783、主站静态资源 4784、Go 市场 4726、共享工作台 10888/10889 只监听本机。市场 PostgreSQL 独立存储。测试环境使用已知模拟账号，按本地单用户开发机设计，禁止代理到公网。`.local/fixture-data/local-demo` 为当前稳定测试数据目录，早期独立样例目录仍保留，重启后需重新登录。退出将撤销授权并中断代理连接。仅测试目标应用内配置可启用模拟审核和供应商，常规服务需配置稳定的工作台实例、映射和管理凭据。禁止复用测试身份处理真实数据。

离线样片由 `--local-samples` 显式装入，本地测试可使用已生成的 `test-results/studio/films`。装配时核对模板编号、元数据、MP4、字幕摘要和声画轨，未选择此参数的常规构建不加载样片目录。样片仅供核查模板与播放器，用户实际制作仍须按账号确认报价、素材和审核。该开关不添加任何费率。同步更新静态资源时保留旧的带摘要文件，保证已打开的会话可读。

## 来源、版本和声明

| 输入 | 本机用途 | 授权及随附声明 |
|---|---|---|
| CheapBuddy `89c39b3a3d85995f656a5faeb0c44b6cb904ede2` | 冻结的主站基线和 Relay，源分支不动 | 按用户指示仅在项目内开发，沿用主站标识、Manrope 和 DM Mono。 |
| [MedrixAI/farivideo](https://github.com/MedrixAI/farivideo/tree/b6094a6c5fb87e6472a0ae2e2e6e549ed54c2692) | `studio/fari/services` 含原版工作台、前端、网关与管理端相关树。`public/fari` 复用工作台素材，仅加载本地副本。 | 原工程声明 private，未见仓库级公开分发许可。用户指定在本地迁入。保留源码与组件内声明，未核准对外分发。下载站未作为代码来源。 |
| [Toonflow](https://github.com/HBAI-Ltd/Toonflow-app/tree/2112d7cd65374d11ce67f64790705618c261f597) | 按 `upstream.rev` 恢复完整上游副本，2,923 个文件 | [MIT，© 2026 HBAI-Ltd](toonflow/LICENSE)，保留原版权与许可。 |
| 模板、依赖及字体 | 原模板和运行时、样例封面、图标和字体 | 保留 Motion 子目录许可、Opuscar 来源声明、[字体与图标声明](../public/fari/design/)。特定素材及第三方服务权利仍需逐项审核。 |
| 本机测试工具 | 仅供开发机使用，依赖在 `.local/` | `@oven/bun-darwin-aarch64@1.4.5` 和 `@cherrystudio/ffmpeg-darwin-arm64@8.1.3-2` 后者附 GPL-3.0-or-later 声明，未将二进制放入分发目录。 |

使用 `python3 studio/checks/sources.py` 与本机 Git 树按 blob 验证。[源清单](../test-results/studio/sources.json)列出实际文件及排除项。5,287 个工作台文件、391 个 Web 源文件、1,169 个网关文件、155 个管理端文件和相关资源与源版本匹配。49 个工作台 MP4 已从本地固定版本的 Git 对象库单独核验。运行 `CB_VERIFY_LOCAL_FRAMES=1 python3 studio/checks/local-originals.py` 只在忽略提交的 `.local` 目录装配本机预览。脚本禁止联网补取。其他宣传片、音频和未获发布许可的素材仍排除在代码之外。详见[原片与回归](../test-results/studio/original-media/README.md)。

## 装配与复查

1. 先用固定锁安装依赖，仅按原 Dockerfile 修正两个镜像地址。在 `.local/runtime` 中依次应用 web、agent、assets、3d、adventure、safety 六个原版脚本。为本机限制监听，补上可信图片能力和锁定类型的兼容处理。编译节点、工具、扩展共 26 包，以及服务端与网页。`build/web` 保留 Fari 界面，`build/cheapbuddy` 是目标包。工作台前端构建完成后恢复临时源修改。
2. 对照主站 [入口](../chat/README.md)、[模型桥](bridge/README.md) 与 `codex/h3-creation-studio` 的 `0560b55c`。沿用主站登录、分组和 Key 授权。该创作分支的图像、视频参数与原账务作对照，不引入其独立历史容量限制。工作台保留项目、会话、私有附件和队列，删除按引用重新核对。旧版路由与存储使用原适配器隔离。
3. 文字请求交给选定组的本站协议服务。`cb-text-replay.sqlite` 为本地执行状态，记录请求标识、摘要、主体与终态，不存凭据或消息正文。原 Fari 文字保留额为零，禁止二次扣款。制作报价使用本站 Relay 的整数配额与上限，市场使用独立权益、订单和分录。无可信报价时不派单。主站余额与市场测试积分不可混用。
4. 市场按原 Go 处理器及 React/Vue 组件迁入本地宿主，结算仅使用隔离回执。没有真实付款、收款资料、云审核凭证或生产密钥。后台与主站全量运营数据同步不在已验结果中。
5. 复查后加载目标专用 [theme.css](theme.css)，继承主站深蓝、薄荷绿和字体。原界面不加载该文件。主站新登录、分组、品牌、创作者中心和计费文案均须独立检查。studio/compare.py` 只通过受控测试进程从标准输入取得临时会话，在同一测试主体下对比独立来源。先保留上一批证据，再向已确认是该模拟服务的进程发送 SIGUSR2 触发重拍。禁止用真实登录资料运行。
6. 原工作区本地 `main` 为 `a3ff8f7`，与规划指定的 `89c39b3` 有分叉。`src/main.jsx`、`src/api.js`、`src/SiteLayout.jsx`、启动与 Vite 入口均有差异。原 H3、图片预留文件无差异。未合并、重置或改写主工作区的业务文件，未覆盖其他开发分支。将来若合并，须在实际目标提交重跑入口与迭代中的主站流程。

## 复测与限制

| 本机核查 | 路径与说明 |
|---|---|
| 工具和入口 | 在 `/chat/` 登录，选 Local Studio 和本人的 Key 编号。点「工具」选择技能与模板。依次运行 `python3 studio/checks/templates.py`、`python3 studio/checks/catalogs.py` 和 `.local/bin/bun --no-env-file studio/checks/inventory.mjs`，对照[登记表](../test-results/studio/inventory.csv)与[三类账号目录](../test-results/studio/catalogs.json)。|
| 制作 | 进入「快速模式」，或在对话输入带 `CB_LOCAL_IMAGE_42` 或 `CB_LOCAL_VIDEO_42` 的请求，触发对应模拟提案。确认前核对价格和参数，确认后在作品页查看。一般文本使用固定模拟回答。模拟供应商回执单独持久化，不从制作结果推算旧回执。|
| 市场与运营 | 登录后从「创作者中心」进入。已有制作记录时，执行 `python3 studio/checks/live-pages.py` 和 `python3 studio/checks/reviews.py`。只有运营账号能按原请求核对回执。操作写入审计，不派单、不扣款。|
| 数据与回退 | [恢复说明](../test-results/entry/report.md)列出停写、快照、删除标记与回执保护。空闲时在专用夹具执行 `node studio/checks/drain.mjs`，校验进程归属后暂停受理并恢复。|
| 逐屏对照 | `python3 studio/checks/evidence.py` 从本地测试结果生成[对照索引](../test-results/index.html)。首页示例已核实双语、桌面和窄屏播放。缺原片时回退到封面与介绍，见[复测前页面](../test-results/studio/poster-only/showcase/index.html)。|

- `node --test studio/server.test.mjs`，再按 [入口](../chat/README.md) 和 [计费](bridge/README.md) 的指引运行。服务启动后运行 `python3 studio/checks/templates.py`，核对账号授权目录与静态 578 个标识。
- 以本地工具加入 PATH，运行 `bun --no-env-file studio/fari/services/web/toonflow/dedicated-smoke.mjs --run-local "$PWD/.local/runtime"`。本次在 macOS 阻止外网，仅允许本机回环和 Unix socket。与原工作台源码单测分开统计。`CB_TEST_FIXTURES=local-only .local/bin/bun --no-env-file studio/checks/worker.mjs` 检查隔离处理。
- 已在隔离目录演练暂停写入、旧版只读、文件缺失修复、账簿校验与恢复，见[回退和恢复记录](../test-results/entry/report.md)。保留原目录和账务日志，未决请求只能核对原单。未经生产环境或跨主机演练。
- 运行环境和核对入口详见[固定版本及本机复测](../test-results/studio/baseline.md)。本地工作进程限制权限、网络、并行数和排队数。仅本机模拟环境启用固定测试连接，不导入真实账号凭证。
- [复拍条件与报告重建顺序](../test-results/context/README.md)列出编号、滚动分段及本机隔离测试范围。原版委派在制作记录中展开。主表保留当前操作、本站新增状态和 Q15 前的旧表单。
- 此为本地迁移工作区。导入后台源树、目录可见、隔离测试通过和每个功能已在目标环境逐屏验收是不同进度。以 [OpenSpec 任务](../../openspec/changes/add-fari-text-chat/tasks.md) 与证据为准，未完成项继续保留。
