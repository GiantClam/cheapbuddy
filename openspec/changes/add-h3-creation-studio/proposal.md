# Proposal

## Why

CheapBuddy 用户此前需要自行调用 API 才能完成 H3 视频和独立生图。用户确认复用 Tokvi 的创作流程，接入本人已拥有的权限和余额。

## What Changes

- 主站加入双语 AI 创作入口、登录回跳和独立 /create/ 页面。
- 移植图片与 H3 三种视频模式、媒体检查、报价确认、任务跟踪和最近作品预览下载。
- 服务端对接现有身份和 Relay，提供限量、私有、跨设备的记录，不新增计费规则。

## Capabilities

### New Capabilities

- `media-creation` 登录后的账号创作与作品管理。

### Modified Capabilities

无。

## Impact

主站导航、Vite 入口、Node 启动服务、私有存储和音视频探测。仅该入口例外于早期仅 API 范围。不改原站或供应商。按后续交付要求仅推送独立联调分支，不合并、不部署。决定与验收见 input/。
