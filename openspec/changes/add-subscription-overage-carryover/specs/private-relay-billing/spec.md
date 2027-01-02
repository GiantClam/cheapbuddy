# Relay 私网计费接口

## Purpose

让 Relay 在 Railway 私网中调用 Sub2API 的额度管理能力，同时保留现有 CheapBuddy 公网域名、模型调用协议和用户接口。

## ADDED Requirements

### Requirement: 额度操作仅在私网提供

Sub2API SHALL 只在 Railway 私网监听端口注册 Relay 的预留、结算和释放接口。私网请求仍须通过服务间鉴权和计费对象校验。公网入口 SHALL 保留现有用户 API 和模型 API。

#### Scenario: 公网访问内部计费路径

- **WHEN** 请求通过现有任一公网域名访问内部预留、结算或释放路径
- **THEN** 请求在进入计费处理器之前被拒绝，原有公网用户 API 和模型 API 继续响应

#### Scenario: 私网授权调用

- **WHEN** Relay 经私网使用有效服务凭据，为已核验的用户和 Key 提交合法的计费操作
- **THEN** Sub2API 按该 Key 的计费规则处理，返回可用于对账的结果

#### Scenario: 私网请求缺少有效凭据或身份不匹配

- **WHEN** 请求缺少有效服务凭据，或请求中的 Key 与计费用户不匹配
- **THEN** 拒绝操作，钱包和套餐用量均不变
