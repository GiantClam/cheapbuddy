# onesagent 用户授权与原生月卡

## Purpose

用户在 onesagent 登录后连接自己的 CheapBuddy 账号。Gateway 根据本人授权读取原生月卡，在读写授权范围内保管专用文本 Key。

## ADDED Requirements

### Requirement: 现有登录与本人授权

onesagent SHALL 沿用现有登录会话，通过 CheapBuddy 原生 MCP OAuth 授权码、PKCE S256、固定回调和一次性 `state` 连接账号。Gateway SHALL 以该授权的 `user_get_profile` 返回的用户 ID 核验归属。邮箱、浏览器参数和订单均不得替代本人授权。

#### Scenario: 已有会话或首次登录

- **GIVEN** 用户已登录 onesagent 并主动发起连接
- **WHEN** 用户在 CheapBuddy 沿用会话或登录后同意授权
- **THEN** Gateway 核对发起会话和本人身份，保存加密委托并返回原账号的账单页
- **AND** 如需注册，用户在 CheapBuddy 完成注册后可重新发起连接

#### Scenario: 未完成授权或归属冲突

- **WHEN** 用户拒绝授权，回调已过期或重放，发起会话发生变化，或该原生身份已属于另一账号
- **THEN** Gateway 保留原有关联和凭据，本次操作不产生会员 Key

### Requirement: 原生购买和订阅回读

Gateway SHALL 仅通过当前用户的 `user_list_subscriptions` 读取本人原生订阅及其分组限额。系统 SHALL 校验 `user_id`、`group_id`、分组归属、状态和期限，按配置识别 Standard 组 8 和 Pro 组 9。购买、续期及订阅状态变更由 CheapBuddy 原生渠道处理。

#### Scenario: 已有月卡或购买后返回

- **WHEN** 用户已有有效卡，或从 CheapBuddy 的 `/purchase` 返回后刷新
- **THEN** Gateway 读取相符订阅的 `expires_at`、各周期用量和窗口起点，以及 `group.daily_limit_usd`、`group.weekly_limit_usd`、`group.monthly_limit_usd`
- **AND** 两档月限额预期分别为 5 和 10 USD，未返回的可选窗口或限额显示未知，浏览器返回标记仅触发回读

#### Scenario: 购买未生效或缺少可信数据

- **WHEN** 列表为空、用户或分组不符、缺少核验所需的分组信息、卡已停用或过期，或读取失败
- **THEN** 系统不为该记录创建 Key 或开放会员模型，区分无卡、失效和无法确认
- **AND** 设备订单、钱包余额、赠额和本地缓存均不能补足授权证据

#### Scenario: 同档重复或月限额缺失

- **WHEN** 同一配置组返回多张卡，或该组缺少有效的正数月限额
- **THEN** Gateway 将本次读取标为无法确认，不猜测目标卡，也不使用预期月额代替原生数据

#### Scenario: 两档同时可用

- **WHEN** 本人同时持有可用的 Standard 和 Pro 卡
- **THEN** 新请求优先选用 Pro，两个分组的原生额度分别计量

### Requirement: 读写授权与专用 Key

Gateway SHALL 在同一用户授权下核实身份、有效目标卡及 `tools/list` 中的写权限后，才可通过 `user_create_api_key` 为该组创建专用 Key。Gateway SHALL 加密保存 OAuth 凭据和专用 Key，按已核验用户及组隔离。浏览器、工作进程、日志和错误响应均不得获得这些明文凭据。

#### Scenario: 只读或授权失效

- **WHEN** 用户只有只读授权，或授权过期且无法刷新
- **THEN** 只读用户可查看授权范围内的订阅，缺少有效权限时提示重新授权
- **AND** 即使 OAuth scope 为 `mcp` 也不能据此写 Key

#### Scenario: 创建与重复刷新

- **GIVEN** 读写授权有效，目标卡属于当前用户且仍在有效期内
- **WHEN** 首次准备 Key 或再次刷新同一张卡
- **THEN** Gateway 仅为已验证的目标组创建或复用其登记的专用 Key，核对返回的 Key ID、用户、组及状态后加密保存
- **AND** 钱包、其他用户、其他组和用户自配 Key 均不参与复用

#### Scenario: 创建结果未知或关联改变

- **WHEN** 创建后响应丢失、返回归属错误、进程中断或等待过程中账号关联改变
- **THEN** 未确认的凭据不能用于推理，保留待核对记录，重复刷新不得重复创建或把旧凭据交给新账号
