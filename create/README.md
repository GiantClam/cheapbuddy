# CheapBuddy AI 创作

主站导航打开 `/create/?lang=zh` 或 `/create/?lang=en`。主站登录后使用。开发与正式启动进程共用同一个账号代理。浏览器只提交站内登录凭据、用户操作和素材编号。媒体 Key 不下发给创作页。缺少可用 Key 时用户可前往控制台自行开通。

## 联调起步

独立分支 `codex/h3-creation-studio` 基于 `c82e491`。在干净的工作区使用 Node 22.12 以上或 Node 24、FFmpeg 和 ffprobe。以下命令从仓库根目录运行，最后一步启动本机账号和媒体替身。

```bash
npm ci
npm test
npm run build
bash create/testing/start.sh --check
bash create/testing/start.sh
```

打开 [中文创作页](http://127.0.0.1:5380/create/?lang=zh) 或 [English AI Studio](http://127.0.0.1:5380/create/?lang=en)，用 `alice@example.test` 和任意至少 8 位的虚构密码登录。本地生成结果为固定样片。运行浏览器测试时请另开独立的测试服务，避免同时执行构建触发页面刷新。

接入联调环境时按下表设置 Node 进程环境变量，使用 `npm run dev` 或构建后的 `npm start`。本机替身脚本会覆盖上游地址。先检查访客访问 `/create/api/session` 返回 401，再核对账号服务的 `/api/v1/user/profile`、`/api/v1/keys`，以及 Relay 的 `/v1/models` 与 `/v1/pricing`。素材上传、生图与视频分别使用 `/v1/media`、`/v1/images/generations`、`/v1/videos`。连接真实上游后提交生成可能产生费用。

## 本地验收

见[本机脚本与样例](testing/README.md)。只用本地替身，执行 `bash create/testing/start.sh --check` 检查服务。使用项目根目录下的 `npm test`、`npm run build` 检查测试和构建。测试环境只使用虚构账号和非私人样例。

## 运行环境

构建使用根目录 Vite。应用运行时需随包保留 `scripts/start.mjs` 和 `create/server/`，以项目根为工作目录启动 Node（`npm start`），由同一进程提供 `/create/` 和 `/create/api/*`。只托管静态文件不能生成。主站已有 `/api/v1/*` 登录代理须与创作服务连接同一套用户系统。禁止缓存、记录请求体、授权头或临时媒体地址，反向代理允许至少 50 MB 单文件上传与长请求。无需修改钱包、订单、计费公式或上游插件。

|服务端环境变量|用途|
|---|---|
|`SUB2API_URL`|账号 origin，无路径，查本人资料和可用 Key。与 Vite 代理一致。|
|`CHEAPBUDDY_RELAY_URL`|现有媒体 Relay 的 origin，无 /v1 后缀。两类上游均使用 HTTPS，环回测试允许 HTTP。|
|`CHEAPBUDDY_STUDIO_DIR`|单进程专用私有持久目录，正式环境使用代码树以外的绝对路径，不能置于任何静态或共享下载目录。项目内仅本机验收允许 `test-results/creation/private` 及其子目录，Vite 禁止访问。|
|`CHEAPBUDDY_FFPROBE_PATH`|受信任的可执行 ffprobe 绝对路径。缺失时禁止音视频上传。|

上游地址和目录由服务端进程环境提供，不要加 VITE_ 前缀。缺少配置时创作服务返回 503。支持一个 Node 进程独占持久卷，多副本部署前须另做事务和存储协调。当前旧版网站在登录时使用本站会话，若启用控制台互通仍按原有配置处理。正式启用需另行核对账号访问权限、媒体定价、代理限额、存储权限、许可与可回退版本。

## 数据与计费

- 本人登录每次由账号服务检查。服务端按模型授权选择本人有效 Key，查 `/v1/models` 和 `/v1/pricing`。预估值取 reservation，提交前复查，真实额度预留、失败释放和结算由 Relay 负责。
- 上传只保留短期地址、检查结果和归属，前端不拿临时地址。任务按本人保留最近 50 条，包含提示词、模型、时间、预估值、状态和必要回执。同步图片私有缓存 30 分钟，视频经本人鉴权请求上游内容，上游过期后停止提供。启动及定时清理过期文件。草稿放在当前标签的本人会话存储中。
- 保存任务编号后才调用生成。重复请求返回同一记录，序列化更新。原记录未知时不重新扣费提交，提示核对用量。30 分钟后允许主动新建，新建按新请求处理。超过 50 条后极旧的同编号重放由 Relay 在原 Key 范围内去重。
- 申请媒体时使用 Relay 临时地址，地址持有者在时效内可读。需保护服务端私有卷及上游日志。临时素材约 30 分钟，不承诺永久保存。

## 代码来源

2026-12-29 从 [MedrixAI/tokvi e29057b7](https://github.com/MedrixAI/tokvi/tree/e29057b7b01eef43e37570d522fea84a80e2f946/workbench/client) 的 app/create、components/generation-panel、media-upload、h3-usage-help、lib/video-request 和 server/media-validation 移植或改编。重做 CheapBuddy 登录、媒体代理、费用校验、私有存储和视觉呈现。原有声明见 [NOTICE](NOTICE) 和 [LICENSE](LICENSE)。发布前仍需核实适用的第三方声明安排。

## 下载和重建对应源码

AI 创作页底部的“下载对应源码”指向 [studio-source.tar.gz](/studio-source.tar.gz)。解压到空目录后，在解压根目录使用 Node 22.12 以上或 Node 24 运行以下命令。

```bash
npm ci
npm run build
npm start
```

打开 [本机创作页](http://127.0.0.1:4173/create/?lang=zh)。默认端口为 4173。构建无需账号或密钥。登录和生成需要按上文配置账号代理、媒体服务、私有目录和 ffprobe。还原特定站点的公开功能开关时，需在构建前自行提供相应的 `VITE_*` 公开参数。

发布时在同一份源码上先执行 `node scripts/generate-llms-txt.mjs` 和 `node scripts/studio-source.mjs`，再由 Vite 构建。后者将白名单文件打包为 `public/studio-source.tar.gz`，Vite 将其复制到 `dist/studio-source.tar.gz`。发布时应保证该地址无需登录即可下载，随页面同步更新。

源码包包含多页构建入口、共享资源、创作服务源码和构建脚本。依赖由锁文件安装，`llms.txt` 由构建脚本生成。包内不含环境文件、账号数据、测试工具、其他仓库或独立插件下载包。上文“联调起步”和“本地验收”仅适用于完整仓库。新增构建输入时同步更新生成器的文件清单，并运行 `node --test src/creation-source.test.js`。
