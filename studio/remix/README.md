# 在线模板与照片同款

本机从 [AI 对话](http://127.0.0.1:4780/chat/) 登录并选择分组，进入「灵感 → 模板 → 为你推荐」。也可直接打开[在线同款](http://127.0.0.1:4780/chat/remix/templates?lang=zh-CN)或[作品历史](http://127.0.0.1:4780/chat/remix/history?lang=zh-CN)。登录引导在新标签打开对话。完成登录和选择分组后回到原标签即可继续此前模板。[逐屏对照](../../test-results/studio/remix/index.html)和[验收说明](../../test-results/studio/remix/README.md)可离线查看。

## 模块边界

- 原站固定提交 b6094a6c 的 Vue 工作台由 studioCatalog、FariStudioHomeTemplates、FariStudioTemplatePreview 和 FariStudioTemplateHistory 组成。浏览原有 578 个创作者模板时仍使用原清单。推荐模板从另一套接口分页获取，预览后把选中项通过窗口消息传给 Web 编辑器。本站用 [workbench.mjs](workbench.mjs) 接入同源目录和独立的作品表，保留 iframe 来源和账号核对。
- [build.cjs](build.cjs) 从固定 [Web 源码](../fari/services/web/src) 打包 TemplatesBrowser、StudioRemixFrame、CreatePage、History、ShareSheet、ShareHandoff、WatchPage 和 SafetyDialogs 等原组件。参照版和本站版共用本地服务，本站增加主题、登录引导、账号草稿、清空、撤销、删除与制作限制。原始文件不回写。[host.tsx](host.tsx) 处理导航和会话，[main.tsx](main.tsx) 控制页面分发与作者操作。
- [资料核验](../../test-results/remix/catalog.md)对应 2026-12-31 的 [Studio 公开目录](https://web.farivideo.com/api/v1/templates?view=studio&limit=24&offset=0) 与 [Web 目录](https://web.farivideo.com/api/v1/templates?limit=100&offset=0)。运行时读取本机数据，更新使用 [publicCatalog.py](publicCatalog.py) 独立复查公开目录、图片、视频轨和标识变化。目录不自动追踪原站后续增删。
- [routes.mjs](routes.mjs) 只对浏览媒体、模板定义和有效成片链接等必要读取开放。编辑、私有媒体、草稿上传和历史均校验本站登录及分组。账号变化时旧页面不得继续写入。[store.mjs](store.mjs) 在工作台数据目录保存 remix.sqlite。草稿按账号、模板、上传槽隔离。文件要通过媒体检查，同槽替换后原访问地址失效。举报留在本地，无外部投递。分享链接只有作者主动操作才创建，撤销或删除后不能再次请求。访客没有作者的分享接力、下载或编辑工具。已由浏览器取得的副本无法远程移除。
- 原版供应商链保持禁用。[逐项适配与依据](../../test-results/remix/recipes/README.md)核对 161 个配方，144 个可按条件使用本站人工确认的三步制作。17 个缺图、依赖专用配乐或源视频、使用旧流程，保留浏览和草稿。无分享奖励。
- [步骤规划](recipe.mjs)固定顺序与参考，首尾帧各需一次 GPT Image 编辑，输出按中心区域裁为 720 × 1280。MiniMax-H3 根据两张已核对的关键帧生成原配方秒数的 768P 竖屏视频。[成片处理](render.mjs)要求本机 FFmpeg 支持 fd 协议，限私有临时目录，移除音轨和元数据并核验格式、时长及帧数。构图、人物和动作可能不同。
- [费用预览](estimate.mjs)逐项检查当前分组允许的模型、图数上限、图片与视频单价、额度。组内无价或缺回执读取能力不开放订单。模拟服务中的单价只用于测试。按步重新核价，分组、用户、Key、照片版本及步骤均固定。[制作与恢复](workflow.mjs)沿用本站订单和结算记录，不会按原版策略自动切换供应商、重发或补单。离开页面后可通过作品历史继续。结算未明时只查原单，受理中的作品不能删除。历史页或编辑器打开时核对进度，浏览器关闭期间本模块不持续轮询。

## 本机复验

在独立工作区根目录执行，使用工作区已有 Node、Bun、Python Playwright、Chrome、Pillow、固定源码及 .local 缓存。React 构建依赖与市场共用相同锁版本。旧缓存中有本机系统移除的文件时，先检查 [.local 恢复记录](../../.local/remix-runtime-rescue/README.md)。

~~~sh
export PATH="$PWD/.local/bin:$PATH"
node studio/remix/catalog.cjs
node studio/remix/build.cjs
node studio/remix/recipeReport.mjs
node studio/remix/allChecks.mjs --local-check
node --test studio/remix/*.test.mjs studio/bridge/*.test.mjs studio/server.test.mjs
python3 -B studio/remix/catalogAudit.py
python3 -B studio/checks/repair-status.py
~~~

工作台本次已经构建。需要更新 Vue 时按[构建说明](../README.md)重新生成 reference-target，核对成功后保留前一版，再将新目录作为 .local/runtime/build/cheapbuddy。未启动时用 node studio/local.mjs --fixtures 启动本机 4780。原版及目标工作台分别在 4781、4782。按原有比较流程新建空标记 .local/test-remix 后向该模拟服务发送 SIGUSR2，进程内部传递短期测试会话。只有本地模拟模式可读取原样参照构建。

单独在另一个终端运行 node studio/remix/fixture.mjs --local-check，于 4790 建立空白测试库和隔离样例。每次完整重跑 flows.py 前重启该测试进程，测试会替换和删除自身的样例。以下脚本不使用真实账号、外部模型或第三方分享。查看器生成前需保留工作台的 8 份 run.txt，以及脚本生成的通过标记。

~~~sh
python3 -Bu studio/remix/flows.py > .local/logs/remix-flow.log 2>&1
python3 -Bu studio/remix/historyChecks.py > .local/logs/remix-history.log 2>&1
python3 -Bu studio/remix/matrix.py > .local/logs/remix-matrix.log 2>&1
python3 -Bu studio/remix/stepsChecks.py > .local/logs/remix-pairs.log 2>&1
python3 -Bu studio/remix/stepsChecks.py --integrated > .local/logs/remix-pairsInt.log 2>&1
python3 -B studio/remix/report.py --check-browser
~~~

matrix.py 按四份设备和语言记录断点复用已合格的编辑器对照。若需要全部重拍，先把 test-results/studio/remix 下四份对应的 jsonl 与图片目录移入独立备份。上游资源或编译版本变更时也应重验。
