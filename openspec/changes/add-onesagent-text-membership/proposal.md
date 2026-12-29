# onesagent 文本会员月卡

## Why

onesagent 需要按平台会员资格给关联的 CheapBuddy 用户发放文本模型额度。复用 Sub2API 原生订阅可让用户在 onesagent、CheapBuddy 官网和第三方客户端共用同一张卡，并独立保留自购权益。

## What Changes

- 配置 Standard 和 Pro 两个原生 `composite` 订阅分组，按原生月窗口分别提供 5 USD 和 10 USD。两档授权相同的文本模型，实际可用范围以协议和分组授权为准。
- 在 onesagent 提供「连接 CheapBuddy」入口。用户在 CheapBuddy 完成身份验证和同意后自动返回 onesagent，符合资格且已授予用户写权限时自动开卡并发放会员 Key。用户已有 CheapBuddy 登录会话时可进入同意页。绑定有效时，同档续期使用受保护的管理 API，用户无需按月重新授权。
- onesagent 维护账号关联、会员资格、目标期限及履约记录。续期保留当前用量，到期后按实际资格切档。基于原生订阅状态展示余额度、用量窗口、期限及错误。
- 官网明确选择会员文本 Key，已有钱包 Key 和自购 Key 保持独立。图片和视频由用户单独配置。会员 Key 进入媒体提交时，在钱包冻结前拒绝请求。
- 保持当前 Sub2API 代码和版本。业务逻辑在 onesagent，CheapBuddy 侧使用原生配置、已有接口及必要的私网校验和 HTTP 适配。媒体计费仍走现有流程。

## Capabilities

### New Capabilities

- `onesagent-membership-fulfillment` — 账号核验与开户、受限服务身份、订阅发放和续期、Key 委托、状态查询和未知结果处理。
- `membership-text-access` — 会员文本分组、跨厂商和客户端共享月额、官网配置与媒体计费隔离。

### Modified Capabilities

当前 OpenSpec 根目录没有已归档的对应能力。

## Impact

- CheapBuddy 需配置分组、渠道和授权，并在可信服务端薄封装现有管理操作。官网涉及 `src/api.js`、`src/main.jsx`、`src/i18n.js`。若当前 Relay 缺少兼容的媒体权限检查，修改 `relay/internal/app`，沿用已有身份和账户读取接口。
- onesagent 负责其后端和客户端的联动实现、持久化和测试。其源码不在当前工作区。该仓库的提案保留双方接口与验收约定，onesagent 任务由对应仓库交付。
- 保留原交接单的服务端自动开户要求。使用已有管理开户接口，前提是验证邮箱、受控管理凭据和可用的首次设密流程。原生注册后返回 onesagent 继续授权也可使用。两条路径都需本人首次授权才能自动签发会员 Key。
- 真实分组 ID、生产版本、授权入口、实际模型目录和媒体拒绝行为属于上线前验收。不会新增 Sub2API 业务表、跨组额度转移、计费和模型路由规则，也不会改变现有默认免费模型、钱包和自购卡的使用方式。
