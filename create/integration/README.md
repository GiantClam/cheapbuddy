# CheapBuddy AI 创作联调说明

[查看四页 PDF 版](./CheapBuddy-AI-Studio-Integration.pdf)

请在 [GiantClam/cheapbuddy 的联调分支](https://github.com/GiantClam/cheapbuddy/tree/codex/h3-creation-studio) 验证 GPT Image 生图和 MiniMax-H3 视频。基准提交为 [2c37753](https://github.com/GiantClam/cheapbuddy/commit/2c37753b244ca491b14260c92cf88d80f8d8c07f)，本轮不合并 main、不部署。先跑本机模拟，再接测试环境。

## 1　拉取代码，跑通本机模拟

在已克隆仓库的独立工作区根目录操作。建议 Node.js 24、npm、Bash、FFmpeg（含 libx264）和 ffprobe。已有同名分支时，切换后用 `git pull --ff-only` 同步，记录实际测试的提交号。

```bash
git fetch origin
git switch codex/h3-creation-studio
git rev-parse --short HEAD
npm ci
npm test && npm run build
bash create/testing/start.sh --check
VITE_CHEAPBUDDY_CONSOLE_SSO_ENABLED=false bash create/testing/start.sh
```

保持终端运行，打开 [中文创作页](http://127.0.0.1:5380/create/?lang=zh) 或 [English AI Studio](http://127.0.0.1:5380/create/?lang=en)。仅模拟环境使用 `alice@example.test` 和任意 8 位以上虚构密码。样片和价格均为模拟数据。按 Ctrl+C 关闭本机服务。

## 2　切换到联调环境

请在启动 Node 的同一终端导出以下变量，替换两个示例域名。地址只填 HTTPS 源站，不带 `/api` 或 `/v1` 路径。本机回环地址可以用 HTTP。私有目录须可写、持久化且位于代码树之外。

```bash
export SUB2API_URL=https://account.example.test
export CHEAPBUDDY_RELAY_URL=https://relay.example.test
export CHEAPBUDDY_STUDIO_DIR="$HOME/.cheapbuddy/studio-test"
export CHEAPBUDDY_FFPROBE_PATH="$(command -v ffprobe)"
mkdir -p -m 700 "$CHEAPBUDDY_STUDIO_DIR"
test -x "$CHEAPBUDDY_FFPROBE_PATH" && \
  npm run dev -- --host 127.0.0.1 --port 5173 --strictPort
```

打开 [联调入口](http://127.0.0.1:5173/create/?lang=zh)，使用测试环境账号。`start.sh` 会覆盖上游地址，接入联调环境时请使用上面的开发命令。四个变量直接由服务端读取，勿加 `VITE_` 前缀。

远程联调请使用 HTTPS，主站与 `/create/` 必须同源。若服务启动后无响应，先确认 ffprobe 可执行。另开终端检查登录拦截，正常应返回 401。

```bash
curl -i http://127.0.0.1:5173/create/api/session
```

> **费用边界**　先验证登录、模型可见性和报价。接入真实 Relay 后，点击生成可能扣费。仅在明确授权、已确认测试账户和预算后，才执行真实生成及账单核对。异常和重复提交用本机模拟验证。

---

# 网关配置与上游接口

浏览器使用主站登录态访问同源创作服务。Node 以用户身份查询 Sub2API，选择本人有效 Key，再请求 Relay。无需配置公共模型 Key，缺少可用 Key 时由用户自行开通。

## 1　运行环境和路由

| 配置项 | 接入要求 |
| --- | --- |
| `SUB2API_URL` | 账号服务源站，与主站登录代理指向同一用户系统。 |
| `CHEAPBUDDY_RELAY_URL` | 媒体 Relay 源站，须能直达以下接口。避免重定向。 |
| `CHEAPBUDDY_STUDIO_DIR` | 单个 Node 进程独占的私有卷，存放任务索引、上传回执和临时图片。禁止公开访问或多副本共写。 |
| `CHEAPBUDDY_FFPROBE_PATH` | 可执行文件绝对路径，音视频校验必需。`CHEAPBUDDY_FFMPEG_PATH` 仅供本地脚本指定样片生成工具。 |

开发模式下 Vite 代理 `/api/`。如需验收构建产物，执行 `npm run build` 后运行 `npm start`，默认 `PORT=4173`，须保留 `scripts/start.mjs` 和 `create/server/`。网关将 `/create/` 及 `/create/api/*` 原路径交给 Node，将 `/api/v1/*` 单独代理至 Sub2API。直连 Node 的 `/api/*` 会返回 404。

主站 `VITE_API_BASE_URL` 默认 `/api/v1`。控制台单点登录为可选项。代理要保留认证头、用户校验头和 Range，支持至少 50 MB 上传和长请求，建议超时大于 180 秒。私有接口禁缓存。

## 2　账号服务与 Relay 约定

| 方法与路径 | 关键字段和预期结果 |
| --- | --- |
| `GET /api/v1/settings/public`<br>`POST /api/v1/auth/login` | 沿用主站设置和登录。按环境传邮箱、密码及所需验证信息，成功后由主站保存用户会话。 |
| `GET /api/v1/user/profile`<br>`GET /api/v1/keys?page=1&page_size=20` | 用户 Bearer 令牌。资料含正整数 `id` 和数值 `balance`。Key 列表支持分页，须能取到本人有效原值。过期、停用、IP 受限或额度不足的 Key 不可用。 |
| `GET /v1/models`<br>`GET /v1/pricing` | 用本人媒体 Key 请求。模型 ID 区分大小写。报价参数为 `model` 和图片 `n=1` 或视频 `seconds`。响应顶层 `model` 要匹配，美元金额 `cheapbuddy.reservation.estimated_amount_usd` 必须是数值。 |
| `POST /v1/media`<br>`GET /v1/media/{id}` | 上传原始文件。返回 64 位小写十六进制 `id`、`content_type`、ISO 时间 `expires_at` 和 `url`。联调 URL 须为 HTTPS 域名加对应媒体路径，不带查询串。H3 须能读取。 |
| `POST /v1/images/generations` | 图片请求传 `n=1`、`size=1024x1024` 和 `response_format=b64_json`。预期 `data` 仅一项，优先返回 `b64_json`。 |
| `POST /v1/videos`<br>`GET /v1/videos/{id}`<br>`GET /v1/videos/{id}/content` | 创建和查询返回上游 `id` 和 `status`。支持 `queued`、`in_progress`、`completed`、`failed`。视频内容支持完整 200 和分段 206。 |

---

# 创作页接口与请求样例

所有路径均以 `/create/api` 开头。请求带 `Authorization: Bearer <主站登录令牌>`。取得会话后，前端加 `X-CheapBuddy-User` 校验用户编号。该编号不能替代登录。浏览器无需接收媒体 Key 或临时素材 URL。

## 1　同源接口清单

| 方法与相对路径 | 请求与响应 |
| --- | --- |
| `GET /session` | 返回 `user.id`、`user.balance`、`hasKey` 和 `models`。缺 Key 与模型未授权应分别提示。 |
| `GET /quote?model=MiniMax-H3&seconds=6` | 返回数值 `amount`，单位 USD。图片只传 `model=gpt-image-2.6` 或 `gpt-image-2.5`。 |
| `POST /uploads?kind=image` | `kind` 可为 `image`、`video`、`audio`。请求体为单个文件的原始字节，Content-Type 匹配文件。成功返回 201、站内 `id` 及 `expiresAt`。 |
| `GET /uploads/{kind}/{id}/content` | 按归属和有效期取回素材。Node 向配置的 Relay 回读该媒体路径时不带 Bearer，应直接返回 200、相同 MIME，不压缩、不跳转。 |
| `POST /tasks` | JSON 提交，返回 `task`。即便 HTTP 200 也须核对 `task.status`。服务端复查报价和余额。 |
| `GET /tasks` | 返回本人最近 50 条 `tasks`，按时间倒序。读取时更新视频进度。活动任务在前台通常每 4 秒刷新。 |
| `HEAD /tasks/{id}/content`<br>`GET /tasks/{id}/content?download=1` | HEAD 核验可用性。GET 不带参数为预览，带 `download=1` 为下载。过期返回 410，非本人作品返回 404。 |

## 2　提交结构

以下为站内请求示意。实际提交时用新生成的小写 UUID v4 和最新报价的数值替换示例值。站内任务 ID 会作为 Relay 的 `Idempotency-Key`，与上游返回的视频 ID 分开保存。

```json
{
  "id": "3aa73b1f-a233-4f51-9123-bdba2737bf31", "amount": 0.092304,
  "kind": "video", "model": "MiniMax-H3", "prompt": "镜头沿海岸缓慢移动",
  "mode": "text", "seconds": 6, "ratio": "16:9", "uploads": {}
}
```

**视频**　4–15 整秒，固定 768P，提示词 1–7000 字。`text` 使用固定画幅。`frames` 使用 `first_frame` 和／或 `last_frame`，各限一张。`reference` 使用 `reference_image`、`reference_video`、`reference_audio`。各角色值均为站内上传 ID 数组。后两种模式还可用 `adaptive`。

**图片**　仅传 `id`、`amount`、`kind`、`model`、`prompt`。`kind` 为 `image`，提示词 1–10000 字，生成一张 1024 × 1024 图片。图片缓存 30 分钟，视频按上游有效期。保留记录不代表文件永久可用。

---

# 联调测试与反馈

先在本机跑完异常和重复提交场景。切到联调环境后，再核对真实权限、报价、回执和结算。请用非敏感样片，反馈中勿附令牌、Key、Cookie、临时素材地址或完整网络抓包。

## 1　本机验收清单

| 场景 | 操作与通过标准 |
| --- | --- |
| 登录与隔离 | 未登录直达 `/create/` 先登录，保留中英文。第二个浏览器登录同一账号能看到作品。换用 `bob@example.test`，不能读到前一账号的作品或素材。退出后旧标签不再展示作品。 |
| 模型与余额 | 测试账号统一加 `@example.test`。`nokey` 提示开通，`poor` 余额不足，`blocked` 无模型权限，`limited` 仅能用 GPT Image 2.6。不能自动建 Key。 |
| 图片与 H3 | 图片生成后预览、下载。视频依次测文生、首尾帧和混合参考。切模式不得夹带其他模式的素材。上传三类文件后刷新，预览应恢复。核对筛选、进度及手机布局。 |
| 防重复与恢复 | 用 `[slow]` 开头的提示词快速双击，对比 [本机计数](http://127.0.0.1:5381/__stats)，`attempts` 只增 1，`replays` 和 `keyCreates` 不增加。`[fail]` 首次明确失败后可重试，`[gone]` 视频过期后不能下载。 |
| 价格变化 | 页面显示报价后，对本机 `http://127.0.0.1:5381/__price` 发送 POST，JSON 为 `{"multiplier":2}`。立即用旧价提交应被拦截，完成后用 `{"multiplier":1}` 还原。 |
| 受理不明 | 用 `unknown@example.test` 和 `[unknown]` 前缀提交，刷新不补发。保留原任务核对用量。30 分钟后允许主动新建，新任务可能再次计费。 |

样片位于 `test-results/creation/fixtures/`。混合参考上限为 9 图、3 视频、3 音频。图片支持 JPG、PNG、WebP，单张 ≤30 MB。视频支持 MP4、MOV，单个 ≤50 MB，H.264 或 HEVC，23.976–60 fps。音频支持 MP3、PCM WAV，单个 ≤15 MB。音视频每段 2–15 秒，各类分别合计 ≤15 秒。图片和视频宽高均为 256–5760 像素，宽高比 0.4–2.5。

## 2　接入测试环境后的排查顺序

1. **路由**　访客访问 `GET /create/api/session` 应为 401。503 先查进程变量和目录，404 或 HTML 先查路径代理。401 只能证明登录拦截生效。登录后再确认余额、模型及报价。
2. **权限和价格**　403 查 Key、模型授权和额度，402 查余额，409 读取 `code`。`QUOTE_CHANGED` 需重新确认价格，`TASK_ACTIVE` 查原任务。遇到 `unknown` 先查 Relay 和用量记录，不要重复提交。
3. **获准后的真实验证**　按预算各选一次图片和短视频，核对请求 ID、进度、预览、下载及实际扣账。确认同一请求只结算一次。若出现明确失败，核对预留释放情况，未知受理不能视为退款。

**当前验证范围**　提交 `2c37753` 已通过本机 475 项自动化测试、构建和 37 项 HTTP 检查。Chrome 与 WebKit 各通过 8 组模拟流程，未验证真实出图、视频质量、扣费或实体手机。

**请回传**　环境、提交号、测试时间和时区、模型与模式、通过项、未测项。失败项附复现步骤、期望与实际、HTTP 状态和错误码、脱敏任务号及截图。真实调用另列预估、预留和最终结算差异。

[运行说明](https://github.com/GiantClam/cheapbuddy/blob/2c37753b244ca491b14260c92cf88d80f8d8c07f/create/README.md)　[浏览器回归及模拟账号](https://github.com/GiantClam/cheapbuddy/blob/2c37753b244ca491b14260c92cf88d80f8d8c07f/create/testing/README.md)　[分支验收记录](https://github.com/GiantClam/cheapbuddy/blob/2c37753b244ca491b14260c92cf88d80f8d8c07f/openspec/changes/add-h3-creation-studio/verification.md)
