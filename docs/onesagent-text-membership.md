# onesagent 文本会员联调

Standard 与 Pro 分别使用两个 CheapBuddy 原生月卡组。产品与验收范围见 [OpenSpec](../openspec/changes/add-onesagent-text-membership/proposal.md)。此页是接口合同和联调记录，组 ID、凭据用各环境的真实值。

## 部署核查

2026-12-29 生产只读核查。Railway 的 Sub2API 返回 `0.2.32+cheapbuddy.20261224`，镜像内 commit 字段为 `docker`，运行在 `standard` 模式，时区 `Asia/Shanghai`。对应版本的本地参考源码为 `cd8a01caa9098d63dd55ff97e136435a804f54f2`，不能据镜像版本字符串确认源提交。生产 `MCP_PUBLIC_URL` 未配置，授权 discovery 返回 `503`。`relay-prod` 已启用 `RELAY_ENFORCE_MEDIA_MODEL_PERMISSIONS`，独立会员适配开关尚未配置。Railway 的现有 staging 环境没有服务实例。

首次只读核查时，生产尚无会员分组。MCP 开关、两档有效渠道、各协议实测和原生错误样本以部署验收为准。

同日已在生产原生后台创建并上架两档 30 天订阅。Standard 使用分组 `8`、套餐 `1`，售价及额度均为 5 USD。Pro 使用分组 `9`、套餐 `2`，售价及额度均为 10 USD。两组沿用 0.5× 费率，白名单均为 `gpt-6-sol`、`claude-sonnet-5-6`，配置了各自的精确路由。后台及原生购买页已完成价格与上下架结果回读，实际扣款和回调仍待验收。原生购买按用户支付结果开卡。

隔离验证使用对应版本源码本地构建的 Sub2API、临时 Postgres 和 Redis。验证了 5/10 USD 两组原生首开、月窗口初始为空、加 2 天并用同一幂等键重放后期限只变化一次。通过原生 MCP API 对比了只读和读写同意，两者的 OAuth scope 均为 `mcp`，读写工具权限由实际 grant 决定。用读写同意创建并撤销了匹配会员组的 Key，同一幂等键重放返回同一 Key ID，普通 MCP 查询省略明文。以上为隔离实例证据，未调用收费模型或真实用户数据。

私网适配器在同一隔离实例上也通过了真实受限管理 Key 的首开、快照读取、续期、幂等重放、撤销和恢复。原生空订阅页可返回 `pages: 0`，须和 `total: 0` 一并确认。旧绑定版本、未绑定用户和跨组写入分别返回 `409`、`403`、`403`。独立开户凭据创建了隔离普通用户，重复邮箱返回 `409`。原生邮件送达、浏览器首次设密、两个真实模型厂商和生产费用归集仍待联调。

## 服务与配置

使用 `relay/Dockerfile.membership` 构建私网服务。只有 onesagent 后端、Relay 和运营通道可以访问对应接口，连接跨私网时须通过既有受信任的服务网络。服务无数据库，按请求读取绑定和原生权限。不要将私网端点接入公网域名。`GET /healthz` 只表示服务进程健康。

| 私网服务配置 | 使用范围 |
| --- | --- |
| `SUB2API_INTERNAL_URL` | 当前部署的原生管理 API 私网地址，使用 HTTP(S) origin。 |
| `MEMBERSHIP_BINDING_URL` / `MEMBERSHIP_BINDING_TOKEN` | onesagent 的受保护绑定读取 origin 和专用凭据。只返回已验证的当前绑定元数据。 |
| `MEMBERSHIP_PARTNER_TOKEN` | onesagent 履约使用的 Bearer 凭据。 |
| `MEMBERSHIP_SUBSCRIPTION_ADMIN_KEY` | 原生受限 `x-api-key`，授予 `groups.read`、`subscriptions.read`、`subscriptions.assign`、`subscriptions.extend`。启用运营接口时增加 `subscriptions.revoke`、`subscriptions.restore`。 |
| `MEMBERSHIP_STANDARD_GROUP_ID` / `MEMBERSHIP_PRO_GROUP_ID` | 两个不同且大于零的原生组。配置错误、分组停用、限额不匹配、回退开启或缺少可用白名单时拒绝订阅写操作。 |
| `MEMBERSHIP_PROVISION_ADMIN_KEY` | 可选独立开户凭据。匹配版本的受限权限目录未提供专用开户权限，隔离实例使用限制来源 IP 的独立全权管理员 Key 验证 `POST /api/v1/admin/users`。采用原生注册时可省略。 |
| `MEMBERSHIP_OPERATIONS_TOKEN` | 执行撤销或恢复的独立运营 Bearer 凭据。留空时这些接口对调用方不可用。 |
| `MEMBERSHIP_MEDIA_TOKEN` / `MEMBERSHIP_MEDIA_ADMIN_KEY` | 需要备用 Relay 验证路径时配对配置，用于媒体检查和原生 Key 元数据读取。生产原生媒体权限已开启，备用凭据的最小可用权限尚待部署核验。 |

onesagent 的 `GET /internal/cheapbuddy-membership/bindings/{account}` 以独立 Bearer 鉴权，返回 `account_id`、已绑定时的 `user_id` 和 `binding_version`、可用时的 `verified_email`。绑定版本在换绑时改变。浏览器和非授权调用方无法访问内部接口。

现有媒体权限检查已满足上线验收时，保持原生配置。若需要增加备用检查，将私网适配 origin 写入 `RELAY_MEMBERSHIP_INTERNAL_URL`，并将相同的媒体专用凭据配置为 `RELAY_MEMBERSHIP_MEDIA_TOKEN`。两项需同时设置。新媒体提交的鉴权失败或结果不明时拒绝任务，已有任务的轮询、下载和结算继续使用原有路径。

官网使用 `VITE_CHEAPBUDDY_MEMBER_STANDARD_GROUP_ID` 和 `VITE_CHEAPBUDDY_MEMBER_PRO_GROUP_ID` 启用对应文本配置。两组都需配置实际路由及严格的文本白名单，各承诺协议使用相同会员组的 Key 实测。上线前核对旧钱包/活动分组和手动媒体 Key 的兼容性。

onesagent 先应用 `055_cheapbuddy_membership_bindings.sql` 和 `056_cheapbuddy_membership_fulfillment.sql`。授权配置使用 `AGENT_RUNTIME_CHEAPBUDDY_MEMBERSHIP_` 前缀，填写 `MCP_URL`、`OAUTH_CLIENT_ID`、`OAUTH_REDIRECT_URI`、`ENCRYPTION_SECRET`。回调地址为 Gateway 的 `/v1/cheapbuddy/membership/callback`。独立前端域通过 `OAUTH_AUTHORIZATION_ORIGIN` 显式配置。接入适配器时填写 `ADAPTER_URL`、`PARTNER_TOKEN`、`BINDINGS_TOKEN`；原生邮件设密验证后可启用 `PROVISION_ENABLED=true`。`MODEL_URL` 指向承接会员文本的原生网关，onesagent 用当前会员 Key 查询 `/v1/models`。运行时配置的模型 ID 同时出现在该目录中时，才提供显式会员选项。

开通自动履约前，权益系统以 `SOURCE_URL` 提供含一个 `{accountId}` 占位符的可信查询，使用独立 `SOURCE_TOKEN`。已生效的最高会员档返回 `200`，例如 `{"accountId":"demo-account","tier":"standard","paidThrough":"2027-01-31T00:00:00Z","obligationId":"demo-term"}`。无有效权益返回 `204`。设备租金、时长包和旧赠额不产生该响应。配置 `NATIVE_TIMEZONE=Asia/Shanghai` 与线上原生部署一致。缺少真实权益来源时保留 `FULFILLMENT_ENABLED=false`。回退时可关闭该开关暂停自动发放并保留原生消费路径，具体演练仍需在部署环境完成。

## 私网接口合同

基址下的 `/internal/membership/accounts/{account}` 中，`account` 是可信 onesagent 账号 ID。`{tier}` 是 `standard` 或 `pro`，服务端映射为对应分组。调用方通过 `Authorization: Bearer <凭据>` 鉴权。对档位的写请求须带 `X-Membership-Binding-Version`，值需等于当前已验证绑定版本。

| 方法与相对路径 | 请求 | 返回 |
| --- | --- | --- |
| `POST /provision` | 空 JSON 对象。绑定来源须提供已验证邮箱。 | `201` 与 `user_id`、`status`。邮箱冲突留给原生账户核验，查询到邮箱不构成归属。 |
| `GET /tiers/{tier}` | 无请求体。 | 分组限额、倍率及 `observed_at`，另有 `subscription` 与 `progress`，无值时为 `null`。 |
| `POST /tiers/{tier}/assign` | `{"days":30}` | 首开或过期重开，回读订阅和用量。有效卡须使用续期，实际天数由目标期限计算。 |
| `POST /tiers/{tier}/extend` | `{"days":3,"subscription_id":123}`，带 `Idempotency-Key`。 | 写后回读的订阅和用量。只对有效同组卡接受正整天。 |
| `POST /tiers/{tier}/revoke` 或 `/restore` | `{"subscription_id":123}`，使用运营 token。 | 行为完成后的订阅与进度。恢复前检查被撤销记录的真实归属。 |
| `POST /internal/membership/media-authorization` | `{"user_id":42,"api_key_id":100}`，使用媒体 token。路径相对于基址。 | `204` 表示已确认不是会员分组 Key，`403` 表示会员组禁用媒体。`502` 表示无法核验。 |

不可信身份返回 `401/403`，无效参数返回 `400`，绑定变化返回 `409 MEMBERSHIP_BINDING_CHANGED`。可能已提交但回读失败时返回 `502 MEMBERSHIP_WRITE_RESULT_UNKNOWN`。写请求超时或返回不明确的结果时，先回读原生状态，再按真实幂等能力决定如何核对。接口仅投影核验所需的数据，不传递原生 Key 列表明文或任意上游错误体。

## CB-01～CB-10 对照

| 编号 | 使用方式 | 验收边界 |
| --- | --- | --- |
| CB-01 | 管理 `POST /api/v1/admin/users` 或 CheapBuddy 原生注册。 | 自动开户后的首次设密、邮箱冲突和写入丢响应需联调。用户靠本人授权完成绑定。 |
| CB-02 | 保留用户 REST 委托接口，默认使用现有 MCP OAuth 和 `user_get_profile`。 | 生产 MCP 尚未启用。连接授权需返回发起操作的同一 onesagent 账号。 |
| CB-03 | 用户 REST `/api/v1/keys` 或 MCP 本人 Key 工具。 | 公开列表只展示元数据。管理员凭据仅用于管理操作。 |
| CB-04 | 现有管理组与 composite 路由配置，用户侧读取可用组。 | 记录生效费率、日周限额、文本模型和协议，核对两档月限额。 |
| CB-05 | `POST /api/v1/admin/subscriptions/assign`。 | 目标用户、组和身份均从服务端校验。 |
| CB-06 | `POST /api/v1/admin/subscriptions/:id/extend`。 | 已验证范围内可重放，过期后或结果未知先核对。 |
| CB-07 | 已有用户订阅、订阅详情及进度接口。 | 读不到窗口保持空值，未激活时不能显示伪造重置时间。 |
| CB-08 | 会员模型 Key 调用原生 `/v1/models` 和相应文本协议。 | 厂商、协议、流式、工具调用和实际结算需在隔离账户验证。 |
| CB-09 | `POST /api/v1/admin/subscriptions/:id/revoke` 或 `/restore`。 | 查到指定用户与组的原生记录才执行。 |
| CB-10 | 使用 HTTP 状态、已知原生错误码及现有审计。 | 以脱敏样本和部署实际结果交付，避免记录 Key、令牌和用户详细数据。 |
