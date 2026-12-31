# CheapBuddy AI 创作

主站导航打开 `/create/?lang=zh` 或 `/create/?lang=en`。主站登录后使用。开发与正式启动进程共用同一个账号代理。浏览器只提交站内登录凭据、用户操作和素材编号。媒体 Key 不下发给创作页。缺少可用 Key 时用户可前往控制台自行开通。

## 联调起步

在独立工作区使用 Node 22.12 以上或 Node 24、FFmpeg 和 ffprobe。以下命令从仓库根目录运行，最后一步构建并启动本机账号和媒体替身，不启动文件监听。大型工作树请使用 `--built`，避免开发服务器扫描无关仓库。

```bash
npm ci
npm test
npm run build
bash create/testing/start.sh --check
bash create/testing/start.sh --built
```

打开 [中文创作页](http://127.0.0.1:5380/create/?lang=zh) 或 [English AI Studio](http://127.0.0.1:5380/create/?lang=en)，用 `alice@example.test` 和任意至少 8 位的虚构密码登录。本地生成结果为固定样片，构建时启用 `VITE_STUDIO_MOCK=true`，页面明确显示模拟费用。每次启动使用新的公开构建目录，不覆盖已有预览；Windows 无 Bash 启动方式见[验收说明](testing/README.md)。

接入联调环境时按下表设置 Node 进程环境变量，使用 `npm run dev` 或构建后的 `npm start`。本机替身脚本会覆盖上游地址。先检查访客访问 `/create/api/session` 返回 401，再核对账号服务的 `/api/v1/user/profile`、`/api/v1/keys`，以及 Relay 的 `/v1/models` 与 `/v1/pricing`。素材上传、生图与视频分别使用 `/v1/media`、`/v1/images/generations`、`/v1/videos`。连接真实上游后提交生成可能产生费用。

## 本地验收

见[本机脚本与样例](testing/README.md)。只用本地替身，执行 `bash create/testing/start.sh --check` 检查服务。使用项目根目录下的 `npm test`、`npm run build` 检查测试和构建。测试环境只使用虚构账号和非私人样例。

## 运行环境

构建使用根目录 Vite。应用运行时需随包保留 `scripts/start.mjs` 和 `create/server/`，以项目根为工作目录启动 Node（`npm start`），由同一进程提供 `/create/` 和 `/create/api/*`。只托管静态文件不能生成。主站已有 `/api/v1/*` 登录代理须与创作服务连接同一套用户系统。禁止缓存、记录请求体、授权头或临时媒体地址，反向代理允许至少 50 MB 单文件上传与长请求。无需修改钱包、订单、计费公式或上游插件。

|服务端环境变量|用途|
|---|---|
|`SUB2API_URL`|账号 origin，无路径，查本人资料和可用 Key。与 Vite 代理一致。|
|`CHEAPBUDDY_RELAY_URL`|现有媒体 Relay 的 origin，无 /v1 后缀。两类上游均使用 HTTPS，环回测试允许 HTTP。|
|`CHEAPBUDDY_FFPROBE_PATH`|受信任的可执行 ffprobe 绝对路径。缺失时禁止音视频上传。|

上游地址和 ffprobe 路径由服务端进程环境提供，不要加 VITE_ 前缀。缺少上游配置时创作服务返回 503。无需 `CHEAPBUDDY_STUDIO_DIR` 或持久卷。回执仅属于当前 Node 处理器，多进程之间不共享；当前任务的后续请求需回到原进程。现有旧私有文件不读取、不迁移、不删除。当前旧版网站在登录时使用本站会话，若启用控制台互通仍按原有配置处理。正式启用需另行核对账号访问权限、媒体定价、代理限额、许可与可回退版本。

## 数据与计费

- 本人登录每次由账号服务检查。服务端按模型授权选择本人有效 Key，查 `/v1/models` 和 `/v1/pricing`。预估值取 reservation，提交前复查，真实额度预留、失败释放和结算由 Relay 负责。
- 不自动持久化草稿、作品历史、提示词、图片或上传文件。上传时仅在内存保留归属、检查结果和上游临时 URL，最多 2,000 个回执，最迟 30 分钟到期，满额时淘汰最旧素材回执。前端不接收临时 URL。任务也仅在进程内保留约 30 分钟的最小回执，不构成作品历史。重启即丢失任务与素材回执。
- `POST /create/api/tasks` 返回 `{ task }`。成功图片仅在原始提交响应中包含 `task.image = { data: base64, type: MIME }`；重复提交和后续查询都不返回图片字节，图片内容 URL 返回 404。视频通过 `GET /create/api/tasks/:uuid` 查询当前本人任务，再经本人鉴权读取视频内容。`GET /create/api/tasks` 返回 404。
- 浏览器只在当前页面内保留提示词、素材及结果，不自动保存或恢复草稿、待处理任务和作品。刷新后面板为空，不补发生成请求。模板是唯一主动保存的创作内容：用户点击保存后写入当前浏览器的本人账号区域，仅含白名单提示词、模型及参数，不含任务号、素材号、生成结果或凭据；不同浏览器之间不自动同步。
- 调用生成前先在内存记录去重回执。回执有效期内，同编号重复请求只返回同一回执；未知受理应核对 Relay 用量，不自动重试。刷新不能恢复图片，且不得自动补发；处理器重启或回执到期后不再保证旧编号的本地去重，主动新建请求可能再次计费。
- Relay 的临时素材 URL 是短期访问凭据，需保护上游日志；视频有效期和上游留存由 Relay 决定。本服务不管理或删除既有私有文件，也不承诺永久保存。

## 代码来源

2026-12-29 从 [MedrixAI/tokvi e29057b7](https://github.com/MedrixAI/tokvi/tree/e29057b7b01eef43e37570d522fea84a80e2f946/workbench/client) 的 app/create、components/generation-panel、media-upload、h3-usage-help、lib/video-request 和 server/media-validation 移植或改编。重做 CheapBuddy 登录、媒体代理、费用校验、短期内存回执和视觉呈现。原有声明见 [NOTICE](NOTICE) 和 [LICENSE](LICENSE)。发布前仍需核实适用的第三方声明安排。

## 下载和重建对应源码

AI 创作页底部的“下载对应源码”指向 [studio-source.tar.gz](/studio-source.tar.gz?v=2)。下载不缓存，版本参数用于避开旧版共享缓存。解压到空目录后，在解压根目录使用 Node 22.12 以上或 Node 24 运行以下命令。

```bash
npm ci
npm run build
npm start
```

打开 [本机创作页](http://127.0.0.1:4173/create/?lang=zh)。默认端口为 4173。构建无需账号或密钥。登录和生成需要按上文配置账号代理、媒体服务和 ffprobe，无需私有目录。还原特定站点的公开功能开关时，需在构建前自行提供相应的 `VITE_*` 公开参数。

发布时在同一份源码上先执行 `node scripts/generate-llms-txt.mjs` 和 `node scripts/studio-source.mjs`，再由 Vite 构建。后者将白名单文件打包为 `public/studio-source.tar.gz`，Vite 将其复制到 `dist/studio-source.tar.gz`。发布时应保证该地址无需登录即可下载，随页面同步更新。

源码包包含多页构建入口、共享资源、创作服务源码和构建脚本。依赖由锁文件安装，`llms.txt` 由构建脚本生成。包内不含环境文件、账号数据、测试工具、其他仓库或独立插件下载包。上文“联调起步”和“本地验收”仅适用于完整仓库。新增构建输入时同步更新生成器的文件清单，并运行 `node --test src/creation-source.test.js`。
