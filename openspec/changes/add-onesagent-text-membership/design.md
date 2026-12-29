# Design

## Context

CheapBuddy 已有 Sub2API 原生用户、Key、分组和订阅接口。文本 Relay 透传原生计费，NewAPI 媒体任务通过 Relay 冻结与结算钱包费用。网页端已用注册或登录返回的用户令牌查询和创建 Key。本地 `sub2api-coworkany@597bfd5` 另有 MCP OAuth 与本人 Key 管理工具。生产镜像、授权功能和选用的媒体权限路径需实测。[网页登录和创建 Key](../../../src/api.js#L117) · [已有订阅路由](../../../sub2api-coworkany/backend/internal/server/routes/admin.go#L691) · [原生订阅计费](../../../sub2api-coworkany/backend/internal/service/gateway_usage_billing.go#L330)

## Goals / Non-Goals

- 用户和运营能用已有身份与凭据完成对应操作，CheapBuddy 当前 Sub2API 代码和版本原样使用。
- 原生订阅决定用量与期限。onesagent 保存账号关联、权益义务、后续任务和 Key 版本。
- 变更只涉及原生配置、轻量的私网适配、onesagent、官网与必要的 Relay 媒体提交检查。新的 SSO、额度算法、账本、支付、模型路由和媒体业务功能不在范围内。

## Decisions

### 管理 REST 与用户授权各自使用原生接口

用户从 onesagent 的「连接 CheapBuddy」进入 CheapBuddy 的授权页面，可用弹窗或系统浏览器承载。已有有效 CheapBuddy 会话时继续到同意页，其他用户先在 CheapBuddy 登录。成功回调自动返回当前 onesagent 账号的连接流程，服务端核验授权主体，再检查资格、开卡和发放 Key，用户无需复制凭据。用户取消、拒绝或回调校验失败时，onesagent 显示连接未完成，保留原有绑定状态。绑定仍有效时，定期同档续期由服务端执行。已有 Key 保持可用时，用户授权过期只影响后续依赖该授权的 Key 写操作。

| 调用方及凭据 | 现有接口或工具 | 职责 |
| --- | --- | --- |
| onesagent 后端至 CheapBuddy 私网适配层，使用部署现有的服务身份 | 仅允许固定的开户、订阅读写及状态操作 | 适配层按服务端已验证绑定解析用户，核对订阅归属，再按档位映射两组 ID。 |
| 适配层至 Sub2API，`x-api-key` 管理凭据 | `/api/v1/admin/subscriptions/assign`、`/:id/extend`、`/:id/revoke`、`/:id/restore`，用户订阅列表、订阅详情及进度，已有用户查询 | 订阅操作按动作发放凭据。原生订阅权限是全局的，适配层验证已绑定用户、允许组和目标订阅，拒绝透传任意路径和字段。 |
| 用户本人委托给 onesagent | MCP OAuth 与 `/api/v1/mcp` 的 `user_get_profile`、`user_list_groups`、Key 查询/创建/撤销工具 | 本分支的默认跨站路径。使用部署 discovery、授权码、PKCE S256、一次性 `state` 与固定回调，服务端验明授权对应的用户。明确选择用户读写后才写 Key。 |
| CheapBuddy 网页用户会话或已有受支持的用户 REST 委托，用户 JWT | `GET /api/v1/auth/me`、`GET /api/v1/user/profile`、`GET/POST /api/v1/keys`、`GET/PUT/DELETE /api/v1/keys/:id` | 官网同域继续使用原有 REST。如果部署已经提供安全的用户 REST 委托，onesagent 可复用。MCP token 的调用范围为 MCP。 |
| 公开推理客户端，指定会员组的模型 Key | `/v1/models`、经验证的文本推理接口 | 访问套餐允许的模型，计入该用户和会员组的原生订阅。 |

交接单的自动开户由可信服务端在用户启动连接后，以已验证邮箱触发 `POST /api/v1/admin/users`。响应提供 `user_id` 和账户状态，首次设密走当前部署已有流程。开户用的管理权限与订阅凭据隔离，因为现有 `adm_sc_` 订阅动作范围不包含创建用户。初始密码只用于开户，onesagent 不保存或用作后续登录。用户也可通过 CheapBuddy 页面注册。由于普通注册不会保留 OAuth 回跳，用户注册后回 onesagent 重新授权。用户身份证据以真实会话或委托的主体为准。对未绑定用户，授权缺失时暂停绑定、开卡和发 Key。对已绑定用户，用户委托到期时暂停依赖委托的 Key 写操作。

开卡后向用户授权的入口提交专用 Key 创建。MCP 参数为 `{idempotency_key, body: {name, group_id}}`，返回内容解析出 `result.data` 并核对 `user_id`、`group_id`、`id`、状态。Key 明文只在受保护创建流程交付。普通原生 REST `GET /keys` 响应可能有明文，适配对外只投影元数据，MCP 列表本身脱敏。模型 Key、用户/服务 token 均禁止写入 URL、日志、追踪和普通响应，持久化凭据使用既有安全存储。MCP 刷新序列化处理，失效时提示重新授权。删除/停用前检查 Key ID 是否属于登记版本及对应用户、组。[管理鉴权和作用域](../../../sub2api-coworkany/backend/internal/server/middleware/admin_auth.go#L27) · [权限目录](../../../sub2api-coworkany/backend/internal/pkg/adminaccess/catalog.go#L65) · [MCP 接口与脱敏](../../../sub2api-coworkany/backend/internal/managementmcp/server.go#L163)

### 以原生卡状态为准履行固定的业务目标

onesagent 持久化实例、关联用户、绑定版本、唯一权益义务、目标档位和截止期。将开卡、续期、切档按绑定序列化，写前保存请求身份、订阅快照、固定参数和请求键。与已有账号、会员订单、任务和凭据存储结合，CheapBuddy 保留原生记录与审计。任务重启时从待确认状态恢复。用户的原免费入口和手动配置的自购权益仍独立可用。

| 回读状态 | 原生选择 |
| --- | --- |
| 当前档位有效且已覆盖目标 | 记录已覆盖，结束。 |
| 当前档位有效且期末不足 | 以服务身份从原 `expires_at` 按部署时区向上补最少整天，使用 `extend` 并回读有效期，无需发起用户授权。 |
| 初开或同档过期后重新符合条件 | 用原生 `assign` 开卡或重开，读取实际窗口和到期状态。 |
| 有效期间出现档位变化 | 保持当前组。到期后重新评估最高有效资格，确保新组原生卡及专用 Key 可用后切换新请求。 |
| 撤销、暂停、绑定不一致或结果未知 | 保持待核对，运营撤销与恢复限目标组和卡。 |

有效期按原生日期规则，月窗口按原生 30 天机制，与付款期独立。续期不调用 `reset-quota`。使用详情、分组和进度组合身份、用量、期限和窗口快照，读取失败或窗口未激活时不合成限额状态。各协议若回传相同 429 错误码，使用响应和原生状态区分额度与限流，证据不足展示泛化类别。[原生期限与窗口](../../../sub2api-coworkany/backend/internal/service/subscription_service.go#L654)

`extend` 和 MCP Key 创建采用稳定请求键。部署实测启用与保存期，本地默认 24 小时。MCP 创建受同一授权记录约束，已保存的成功结果可以回放含 Key 的受保护响应。`assign` 的复用语义和邮箱唯一检查不替代本地去重。遇到提交后断连、存储故障、授权变化或窗口过期，先查询目标状态并保存脱敏证据，只在证实有重放保证时重放。必要时由运营确认原写入结果，主动发起新的操作使用新的义务或明确的恢复记录。[续期幂等入口](../../../sub2api-coworkany/backend/internal/handler/admin/subscription_handler.go#L207) · [幂等保存与回放](../../../sub2api-coworkany/backend/internal/service/idempotency.go#L340)

### 会员文本流量沿用原生计量，媒体入口按凭据拒绝

使用两个 `composite`、`subscription` 分组，共同维护一份明确的文本模型白名单，月额分别 5 和 10 USD。日周默认留空，初始倍率建议为 1.0，部署记录实际限制和价格。关闭会员组回退和图片生成，会员组排除在新用户全站默认订阅和公开售卖配置之外。以真实组 ID 固化匹配；官网默认统一组和 GPT 活动入口保留各自的组选择，会员文本入口从当前有效的目标组获取专用 Key。目录和配置同时校验协议与 Key 实际授权。[网页共享组选择](../../../src/api.js#L310)

先验证已部署的媒体权限接口与 Relay 开关是否能在收费前拒绝会员组。若可用，复用当前部署配置并回归老媒体组。若不可用，在 Relay 的媒体提交分流处增加拒绝检查。内部适配层用已存在的私有身份接口解析 `user_id/api_key_id`，再以受控管理读取分页核对该 Key 的真实 `group_id`。仅回传是否允许，验证失败则阻断新媒体提交。Key 列表凭据只在受控适配层，关闭请求体记录与自动回退。覆盖直接媒体入口和 Chat Completions 媒体模型分流，已受理任务继续原有结算。`sub2api-coworkany` 工作区新增的未提交媒体权限接口不是交付依赖。[Relay 分流与校验](../../../relay/internal/app/app.go#L290) · [现有身份调用](../../../relay/internal/upstream/upstream.go#L45) · [按用户读取 Key](../../../sub2api-coworkany/backend/internal/handler/admin/user_handler.go#L440)

## Risks / Trade-offs

- **用户 REST 委托尚未证实在生产存在。** 先验证部署原生 MCP OAuth 的开关、授权页面与回跳。两条授权路径均不可用时，将跨站绑定与自动发 Key 标为部署缺口，保留原有运营路径。服务端只有管理查询和开户结果时保持待核验状态。
- **高权限凭据可能触及全站用户或 Key。** 只允许可信服务器按绑定和两个组访问订阅。严格后台开户和媒体查询需要的高权限读取/写入留在隔离适配层，客户或浏览器无法持有该凭据。
- **媒体保护可能影响已有媒体请求。** 有现成权限接口时先回归已部署的老分组。需要 Relay 补充检查时只在新增付费提交前校验，控制内部读超时和请求量，未知鉴权结果拒绝提交。
- **生产行为可能和本地源码不同。** 冻结实际版本，记录响应样本、原生时区、幂等窗口和限额配置后再通过隔离账号放量。

## Migration Plan

1. 核对当前生产部署，隔离环境配置两组，验证授权、原生订阅、模型和媒体分流。双方逐项回填 CB-01～CB-10 的部署结论、真实接口路径、鉴权、权限、参数、错误与脱敏样本。可用时留存原生请求标识或审计引用，并交付实际组 ID。
2. 先完成服务端限权封装与媒体拒绝条件，再启用官网与 onesagent 会员入口。以隔离账号执行 A01～A13，然后按功能开关逐步放量。
3. 回退时暂停会员开卡、自动续期、切档和 Key 发放入口。已有订阅按照原有付费承诺运营，保留媒体拒绝边界以及存量任务的结算。待核对操作继续保留供后续对账。
