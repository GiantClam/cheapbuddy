# onesagent 接入 CheapBuddy 文本会员：修改方案与上线指南

**交付状态（2026-12-29）：** onesagent 已完成本地实现和隔离联调，尚未部署这版接入。CheapBuddy 的 Standard、Pro 月卡已有上架记录。生产环境上次检查时，OAuth 发现接口返回 HTTP 503，须先完成配置，再验收真实购买和模型调用。

## 用户如何使用

1. **登录工作站。** 新老用户照常登录 onesagent。注册时不自动创建 CheapBuddy 账号，不同步密码，也不按邮箱自动绑定。未连接的用户可以继续使用原来的模型和付费方式。
2. **连接账号。** 用户在账单页发起连接，前往 CheapBuddy 确认授权。已有登录会话时直接确认；首次使用时在 CheapBuddy 登录或注册，必要时注册后回到工作站重新连接。
3. **查看或购买月卡。** 返回账单页后，已有月卡的用户可查看档位、剩余额度和到期时间。无卡或需续期时，前往 [CheapBuddy 购买页](https://console.cheapbuddy.cc/purchase) 完成支付。回到工作站后自动刷新，也可手动刷新。
4. **使用会员模型。** 有有效月卡并授予读写权限后，Gateway 准备专用 Key。用户在受管 Linux 或 macOS Web 工作站的模型菜单中明确选择会员模型，使用 Codex 或 Claude Code，无需手动复制 Key。图片和视频继续使用用户单独配置的服务。

| 用户看到的状态 | 实际含义与操作 |
| --- | --- |
| 没有会员入口 | Gateway 未启用会员配置。既有登录、免费模型、钱包和自定义模型仍走原流程。 |
| 已连接，但无有效卡 | 已验证账号归属。只有成功读取订阅后才能判断无卡、未生效、停用或已过期。按状态购买、续期或等待生效。 |
| 有卡，但需重新授权 | 只读授权可查看月卡，不能创建 Key。授权过期或权限不足时重新连接并确认读写权限。 |
| 暂时无法读取 | 保留原关联，允许重试。不要引导用户重复购买，也不要重新签发结果未明的 Key。 |
| 额度耗尽 | 该卡暂停使用，等待对应额度窗口恢复。既有任务不换卡，不改扣钱包。 |
| 可以使用 | Gateway 已核对有效卡、专用 Key、模型目录和请求协议。仅用户选定的会员文本请求使用该卡。 |

## 系统分工

onesagent 继续负责工作站登录、设备套餐和自己的 Stripe 收款。CheapBuddy 负责本人授权、月卡收款、开卡、续期、限额与扣费。onesagent 不代收月卡款，不根据 Stripe 事件开卡，也不向 Sub2API 写入订阅。

| 调用方 → 接收方 | 凭据 | 用途 |
| --- | --- | --- |
| 浏览器 → onesagent Gateway | 现有登录会话；写操作另带 CSRF 令牌 | 连接账号、查看或刷新会员、选择模型 |
| Gateway → CheapBuddy 原生 MCP | 用户本人授予的 OAuth 访问令牌 | 核验身份、读取订阅、在允许时管理会员专用 Key |
| Worker → Gateway | 仅当前任务租约有效的凭据 | 发起指定模型的文本请求 |
| Gateway → CheapBuddy 模型接口 | 本人、指定分组的专用 API Key | 查询模型目录、转发推理；由原生订阅计量 |

MCP 只用于账号和 Key 管理，文本推理走模型 API。复用 Sub2API 内置能力，无需修改其源码、部署 OIDC 或新增会员适配服务，也不需要会员管理员 Key。现有 Relay 会员适配器不参与该流程。

## onesagent 修改清单

以下路径相对 onesagent 仓库，开发分支为 `codex/onesagent-cheapbuddy-provider`。

| 模块 | 主要文件 | 修改内容 |
| --- | --- | --- |
| Web 账单页 | `apps/chat-web/components/auth/account-billing-page.jsx`、`cheapbuddy-membership-section.jsx` | 展示连接、授权、购买、额度和到期状态，处理授权回跳、购买返回和手动刷新。 |
| Web 模型菜单与客户端 | `apps/chat-web/components/zola/composer-model-menu.jsx`、`apps/chat-web/lib/` 下的 `auth-client.js`、`cheapbuddy-membership.js`、`i18n.js` | 探测入口是否启用，解析会员状态，提供模型选择及提示文案。 |
| Gateway 授权 | `apps/chat-gateway/src/` 下的 `cheapbuddy-membership-authorization.js`、`cheapbuddy-membership-authorization-oauth.js`、`cheapbuddy-membership-authorization-keys.js` | 处理 OAuth、身份绑定、刷新令牌、权限检查、专用 Key 去重和加密托管。 |
| Gateway 推理 | 同目录下的 `cheapbuddy-membership-runtime.js`、`index.js`、`cloud-managed-model.js`、`workstation-free-inference.js` | 选择可用月卡，校验模型和协议，将任务与绑定版本、分组及 Key 关联。 |
| Worker | `apps/worker-cluster/src/` 下的 `cloud-managed-model.js`、`direct-worker-lease.js`、`direct-worker-server.js` | 用任务凭据访问 Gateway，按指定模型执行，不持有用户长期凭据。 |
| 数据层 | `packages/shared/src/` 下的 `file-runtime-repository.js`、`postgres-runtime-repository.js`；`storage/sql/117_cheapbuddy_membership_bindings.sql` | 用 `cheapbuddy_membership_bindings` 保存账号关联，用 `cheapbuddy_membership_key_custody` 保存专用 Key 的加密记录和操作状态。 |

## Gateway 接口

接口前缀为 `/v1/cheapbuddy/membership`，均使用现有 onesagent 浏览器会话。两个 POST 请求都要求 `X-CSRF-Token`。

| 方法与相对路径 | 触发时机 | 返回或处理 |
| --- | --- | --- |
| `GET ?view=availability` | 页面检查是否显示入口 | 仅返回 `{enabled}`，不代表某个用户已获授权或模型可用。 |
| `POST /connect` | 点击连接或重新授权 | 返回 `{authorizationUrl}`，浏览器前往 CheapBuddy。 |
| `GET /callback` | CheapBuddy 完成或拒绝授权 | 校验会话和一次性状态，回到 `/account/billing/?cheapbuddyMembership=connected` 或 `incomplete`。 |
| `GET`（前缀本身） | 查看账单 | 返回启用状态、绑定、订阅、购买地址和异常提示；不创建 Key。 |
| `POST /refresh` | 授权完成、购买返回或手动刷新 | 重新读取本人订阅，满足条件时复用或创建专用 Key。不改变原生订阅。 |

## 套餐与计费

下表是 2026-12-29 的生产回读记录。**套餐 ID 用于购买，分组 ID 用于核验权益和创建专用 Key**。用户支付的价格与可用额度是两个独立字段。

| 档位 | 套餐 ID | 分组 ID | 售价 / 30 天 | 月窗口限额 | 倍率 |
| --- | --- | --- | --- | --- | --- |
| Standard | 1 | 8 | 5 USD | 5 USD | 0.5× |
| Pro | 2 | 9 | 10 USD | 10 USD | 0.5× |

两档白名单均为 `gpt-6-sol` 和 `claude-sonnet-5-6`。不同客户端和厂商使用同一张卡时应累计到同一原生订阅。两组额度分开计算，不叠加。月卡到期时间与额度窗口重置时间分别展示，不能用其中一个推算另一个。

## 上线配置

### CheapBuddy

1. 在 Sub2API 配置 `MCP_PUBLIC_URL=https://admin.cheapbuddy.cc/api/v1/mcp`。检查资源和授权服务器发现文档能正常返回，记录签发方、授权页实际来源和令牌端点。若仍返回 503，先排查服务配置。
2. 登记公开 OAuth 客户端，使用 `token_endpoint_auth_method=none`、授权码、PKCE S256 和 `mcp` 权限范围。拟用回调为 `https://api.onesagent.com/v1/cheapbuddy/membership/callback`。先核对该域名能收到发起连接时的会话 Cookie，再逐字登记并同步给 Gateway。
3. 核对购买页已上架的两个套餐和分组。CheapBuddy 官网对应配置为 `VITE_CHEAPBUDDY_MEMBER_STANDARD_GROUP_ID=8` 和 `VITE_CHEAPBUDDY_MEMBER_PRO_GROUP_ID=9`。

### onesagent Gateway

本功能只应用迁移 `storage/sql/117_cheapbuddy_membership_bindings.sql`。两组 ID 必须为不同的正整数，缺失或重复时关闭入口。下面是生产配置模板，尖括号内容须在部署时替换，密钥由服务端密钥管理系统注入。

```dotenv
AGENT_RUNTIME_CHEAPBUDDY_MEMBERSHIP_MCP_URL=https://admin.cheapbuddy.cc/api/v1/mcp
AGENT_RUNTIME_CHEAPBUDDY_MEMBERSHIP_OAUTH_CLIENT_ID=<已登记的公开客户端ID>
AGENT_RUNTIME_CHEAPBUDDY_MEMBERSHIP_OAUTH_REDIRECT_URI=https://api.onesagent.com/v1/cheapbuddy/membership/callback
AGENT_RUNTIME_CHEAPBUDDY_MEMBERSHIP_OAUTH_AUTHORIZATION_ORIGIN=<实际授权页的HTTPS来源>
AGENT_RUNTIME_CHEAPBUDDY_MEMBERSHIP_ENCRYPTION_SECRET=<独立且稳定的服务端加密密钥>
AGENT_RUNTIME_CHEAPBUDDY_MEMBERSHIP_STANDARD_GROUP_ID=8
AGENT_RUNTIME_CHEAPBUDDY_MEMBERSHIP_PRO_GROUP_ID=9
AGENT_RUNTIME_CHEAPBUDDY_MEMBERSHIP_MODEL_URL=<原生文本模型服务的HTTPS地址>
```

下表列出配置约束及可选项。变量名均加前缀 `AGENT_RUNTIME_CHEAPBUDDY_MEMBERSHIP_`。

| 变量后缀 | 配置 |
| --- | --- |
| `MCP_URL` | 原生 MCP 的完整 HTTPS 资源地址，通常以 `/api/v1/mcp` 结尾。 |
| `OAUTH_CLIENT_ID`、`OAUTH_REDIRECT_URI` | 登记的客户端 ID 和使用原会话域名的完整 Gateway 回调地址，路径为 `/v1/cheapbuddy/membership/callback`。 |
| `OAUTH_ISSUER`、`OAUTH_AUTHORIZATION_ORIGIN` | 签发方默认使用资源来源。同意页另有域名时显式指定准确来源。 |
| `OAUTH_CLIENT_SECRET` | 仅保密客户端使用。公开客户端采用 PKCE，不配置此项。 |
| `ENCRYPTION_SECRET` | 至少 32 个字符的独立服务端加密密钥，各实例和重启前后保持一致。 |
| `PURCHASE_URL`、`MODEL_URL` | 原生购买地址默认 `https://console.cheapbuddy.cc/purchase`。模型服务使用原生 HTTPS 地址，可带 `/v1` 后缀。 |
| `CODEX_MODEL`、`CLAUDE_CODE_MODEL` | 工作站默认候选为 `gpt-6-sol` 和 `claude-sonnet-5-6`，实际可用性由 Key 目录及协议决定。 |

## 发布与回退

1. **核对目标。** 在 Railway 中按项目、环境和服务 ID 核实部署目标。曾有两个同名 onesagent 项目，工作树也可能继承 CheapBuddy 的生产关联，不能仅凭目录或项目名发布。
2. **准备环境。** 完成 CheapBuddy 侧的发现和客户端登记，确认购买地址、模型地址与同意页来源。核对 `AGENT_RUNTIME_AUTH_WEB_ORIGIN` 指向返回账单页的 Web 站点。
3. **发布代码。** 在 onesagent 数据库应用迁移 117，依次更新现有 Worker、Gateway 和 Web。先保持会员入口关闭，回归已有登录、钱包、设备和模型功能。完成配置后启用入口，在登录态下确认可用性接口返回 `enabled: true`。
4. **验收。** 使用独立测试账号执行下方真实验收清单。入口可见只表示配置已加载，不能证明 OAuth、支付或推理可用。
5. **回退。** 出现跨账号关联、异常扣费或重复发 Key 时，先停止受理新的会员请求。可移除 Gateway 的会员分组配置并重启以关闭入口，必要时回退服务版本。保留加密密钥、迁移 117 的两张表、待核对记录和原生月卡；在途媒体任务沿用原计费身份。

## 授权与计费判定规则

1. 已登录用户通过带 `X-CSRF-Token` 的 `POST /v1/cheapbuddy/membership/connect` 取得授权地址。Gateway 使用授权码、PKCE S256 和一次性 `state`。用户在 CheapBuddy 登录并同意。需要注册时可完成原生注册后重新连接。
2. Gateway 校验回调与原浏览器会话，换取本人委托，通过 `user_get_profile` 核验原生用户 ID。拒绝、过期、回调重放或身份冲突均保留原关联。账单页收到的 `connected` 或 `incomplete` 只说明连接结果。
3. `GET /v1/cheapbuddy/membership` 展示连接状态和可用的订阅信息。已有卡直接回读。用户也可打开原生购买页，返回后通过带 CSRF 校验的 `POST /v1/cheapbuddy/membership/refresh` 重新核验。页面回跳、同邮箱、设备订单和钱包余额均不能证明有卡。
4. Gateway 用本人委托执行 `user_list_subscriptions`。匹配 `user_id`、`group_id` 和嵌套 `group.id`，按状态、起止时间识别有效卡。两档同时有效时优先 Pro。分别读取 `group.daily_limit_usd`、`group.weekly_limit_usd`、`group.monthly_limit_usd` 和订阅上的 `*_usage_usd`、`*_window_start`、`expires_at`。未激活窗口保留未知。同档记录重复、月限额缺失或非正数、分组证据不足时均不发 Key，读取失败不显示为已确认无卡。
5. 只读和读写授权的 scope 都可能是 `mcp`。Gateway 在同一用户授权下以 `tools/list` 核实读写同意，复核身份和有效卡。已有同用户同组专用 Key 时复用，否则调用 `user_create_api_key`，传入 `idempotency_key` 和 `body: {name, group_id}`。核对 Key ID、用户、分组和状态后加密保存。拒绝或缺少写权限时提示重新授权。写入结果未知时保留待核对状态并阻止重复创建。
6. Gateway 用专用 Key 查询 `/v1/models` 并转发当前任务允许的文本协议和模型。OAuth 凭据和模型 Key 均加密保管，不交给浏览器或工作进程。会员超限不得改扣钱包。媒体走独立配置，现有原生媒体权限检查须在冻结钱包和建任务前拒绝会员 Key。

## 本次隔离验证

2026-12-29，onesagent Gateway 在本机直连 Sub2API 隔离实例，使用临时 PostgreSQL 和 Redis，注册公共 OAuth 客户端并完成 S256 授权。测试用户预先持有两档月卡。只读同意时读到 Pro 月限额 10 USD、已用 0，创建 Key 次数为 0。再次授予读写权限并重复刷新后，只创建一把专用 Key。网关业务请求使用用户授权。测试数据由隔离实例预置，没有发生真实支付或模型消费。

本地通过 60 项专项测试和 19 项使用模拟接口的浏览器测试，包含 PostgreSQL 迁移 117、两实例并发绑定、令牌刷新、Key 去重、授权回跳与购买返回。前端生产构建、TypeScript 检查及 OpenSpec 严格校验已通过。扩大网关测试范围后有 4 项 Mac 传输清理和直接上传转发相关失败，在基线也能复现。

隔离实例还验证了空月窗口、同请求重放、Key 查询脱敏和撤销。旧方案的自动建号、订阅写入和私网适配器实验不计入本方案验收。

## 真实验收清单

以下编号对应 [OpenSpec 验收任务](../openspec/changes/add-onesagent-text-membership/tasks.md)。1.3 已通过本地验证，发布时仍需核对生产配置。使用独立验收账号记录实际环境、版本、日期和脱敏结果。保留请求标识、状态码及错误类别，排除令牌、授权码、Key 和用户详细资料。

| 任务 | 需要取得的证据 |
| --- | --- |
| 1.1–1.3 | 核实原生 discovery、登记回调、两组启用状态、实际限额、费率和白名单。核对 Gateway 使用迁移 117 及指定组 ID。 |
| 2.1–2.2 | 在浏览器完成现有会话和首次登录的同意流程。验证拒绝、回调重放、会话不匹配、读写差异、授权过期与重新授权。 |
| 2.3–2.4 | 验证已有卡、无卡、取消购买、两档真实成交和返回刷新。按本人列表核对有效期、分组限额、用量、窗口、超限、失效及缺失字段。 |
| 3.1 | 验证只读不写、读写仅签发一次、加密保存、日志脱敏、并发及重启。未确认结果和账号切换均不得造成重复创建或跨账号使用。 |
| 3.2–3.3 | 用两个客户端和两家厂商核对同组订阅计量、协议、SSE 和工具调用。核对媒体拒绝在冻结前发生，回归免费、钱包、自购和独立媒体路径。 |
| 3.4 | 关闭会员连接和新请求入口后，保留已有原生权益、加密记录、待核对操作和在途媒体任务。 |

## 生产核查记录

2026-12-29 只读核查时，Railway 的 Sub2API 报告版本为 `0.2.32+cheapbuddy.20261224`，时区为 `Asia/Shanghai`。镜像提交字段为 `docker`，无法确认与本地参考提交 `cd8a01caa9098d63dd55ff97e136435a804f54f2` 一致。当时未配置 `MCP_PUBLIC_URL`，发现接口返回 HTTP 503。Relay 已启用原生媒体权限检查，尚无真实拒绝和费用证据。发布前须重新核实。

相关规范：[变更范围](../openspec/changes/add-onesagent-text-membership/proposal.md) · [授权场景](../openspec/changes/add-onesagent-text-membership/specs/onesagent-membership-oauth/spec.md) · [文本访问与媒体隔离](../openspec/changes/add-onesagent-text-membership/specs/membership-text-access/spec.md)
