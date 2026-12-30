# AI 创作本地验收

2026-12-29 首轮在 CheapBuddy 原工作区按[五项验收条件](input/acceptance.md)验证。账号、媒体和费用服务全部使用本机替身，浏览器生成操作返回固定样片。未使用真实凭据，未调用付费服务、推送或部署。

## 原工作区验收结果

| 检查 | 实测结果 | 本机证据 |
| --- | --- | --- |
| 回归和生产构建 | 改动前 283 项通过。改动后 `npm test` 304 项全通过，无跳过。`npm run build -- --outDir test-results/creation/build` 成功，独立输出避免更改原 dist。 | [测试](../../../test-results/creation/tests.log) · [构建](../../../test-results/creation/build.log) |
| 本人身份与作品 | 访客 401，登录保留语言，切换账号、跨标签注销、无权限、无 Key 和余额不足均受保护。服务测试覆盖第 51 条写入后的截断、重启、过期和素材归属。独立浏览器上下文验证同账号读回。 | [服务测试](../../../src/creation-service.test.js) · [入口测试](../../../src/creation-entry.test.js) |
| 生成与费用 | `bash create/testing/start.sh --check` 通过。验证预估和变价拦截、三类上传与回读、防重复提交、明确失败重试、受理结果未知、任务轮询和下载。 | [服务日志](../../../test-results/creation/mock-check.log) · [素材测试](../../../src/creation-media.test.js) |
| 构建后 Node 入口 | 本机环回检查 37 个响应符合预期，含有无尾斜杠、前端资源、401 和缺配置 503、跨账号隔离、视频分段 206、完整文件比对及重启保留。主站登录代理单独提供。 | [HTTP 记录](../../../test-results/creation/production/report.txt) |
| 桌面和移动视口 | Chrome、WebKit 分别通过 8 组流程，覆盖双语、图片、H3 三种模式、刷新预览、筛选、下载、换号与异常。各自发出 3 次图片和 5 次视频模拟创建，包含预设失败。重复提交和自动建 Key 均为 0。 | [Chrome](../../../test-results/creation/chrome.log) · [WebKit](../../../test-results/creation/webkit.log) |

WebKit 首轮发现原生播放器遮挡下载按钮，已将控件和操作栏分开。修复后两种浏览器均完成下载检查。参考[中文混合参考](../../../test-results/creation/chrome/mixed.png)、[英文手机视口](../../../test-results/creation/chrome/mobile-en.png)、[WebKit 视频结果](../../../test-results/creation/webkit/video-result.png)。

## 独立分支复测

用户后续要求将代码交给协助方联调。在 `codex/h3-creation-studio` 以远端 `main` 的 `c82e491` 为基线复测。原有订阅、首页预渲染和控制台登录配置保留。创作登录回跳独立于订阅开关，未配置控制台互通时使用主站登录。

- `npm ci` 后的原基线通过 454 项。接入创作页后 `npm test` 通过 475 项，失败与跳过均为零。Vite 构建、OpenSpec strict、本机服务检查和构建后 Node 入口的 37 项 HTTP 检查通过。
- Chrome 与 WebKit 各通过 8 组流程。测试脚本适配了新版首页公告和 1120px 以下的折叠菜单。首轮并行检查期间上传音频时页面发生刷新，分开运行后，两种浏览器均完成三类上传、刷新预览和生成下载，无重复请求和自动建 Key。
- 额外使用 Chrome 访问构建产物，关闭订阅和控制台登录互通，英文访客登录后返回创作页并拿到模拟报价。
- 日志和图片只留在本机，不纳入 Git。协助方可按[运行说明](../../../create/README.md)和[复测步骤](../../../create/testing/README.md)重现检查。

## 验证边界

参见[本机复测说明](../../../create/testing/README.md)与[运行环境](../../../create/README.md)。手机使用浏览器视口模拟，跨设备使用独立上下文模拟。未验证实体手机、生产代理、真实模型输出、真实计费及生产文件有效期。当前存储要求单个 Node 进程独占私有持久目录。图片缓存 30 分钟，视频以媒体服务实际有效期为准。对外发布前须另行核对上游配置、代理、权限和源码许可安排。
