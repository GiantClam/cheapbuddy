# onesagent 文本会员月卡

## Why

用户已经可以在 CheapBuddy 购买文本月卡。登录 onesagent 后，用户需要在工作站连接自己的 CheapBuddy 账号，查看同一张卡的用量并选择支持的文本模型，无需手工复制 Key。

## What Changes

- 沿用两站现有登录。用户从 onesagent 发起 CheapBuddy 原生 MCP OAuth 授权，在 CheapBuddy 登录或注册并同意。Gateway 以 `user_get_profile` 核验账号。
- 从工作站打开 CheapBuddy 原生购买页。用户返回后，Gateway 通过 `user_list_subscriptions` 读取已有或新购的有效卡、用量、期限和分组限额。Standard 组 8 每月窗口 5 USD，Pro 组 9 每月窗口 10 USD。
- 只读授权用于查看本人状态。用户同意读写且目标卡有效时，Gateway 才能通过 `user_create_api_key` 创建专用文本 Key 并加密保存。
- 官网、工作站和外部客户端共用同组原生额度。钱包、免费模型、自购的其他卡和媒体配置保持独立。现有媒体权限检查必须在冻结钱包前拒绝会员 Key。

## Capabilities

### New Capabilities

- [`onesagent-membership-oauth`](specs/onesagent-membership-oauth/spec.md) 规定本人授权、原生订阅回读和专用 Key 的保管。
- [`membership-text-access`](specs/membership-text-access/spec.md) 规定分组限额、模型访问、跨客户端计量和媒体隔离。

### Modified Capabilities

无已归档能力需要修改。

## Impact

CheapBuddy 使用现有 Sub2API 的登录、购买、订阅、MCP OAuth 和模型服务。现有 Relay 会员适配器不参与链路。onesagent 只需会员迁移 `117_cheapbuddy_membership_bindings.sql`，由 Gateway 保管凭据并为工作站转发授权文本请求。账号注册、购买、续期和订阅变更均留在 CheapBuddy。工作站不代用户开户或写订阅，不引入新的登录或收款系统。

[联调文档](../../../docs/onesagent-text-membership.md) 列出配置和待验收项。真实授权、购买、计费和媒体隔离仍待验证。
