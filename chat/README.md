# CheapBuddy AI 对话入口

主站导航进入独立页面 `/chat/?lang=zh` 或 `/chat/?lang=en`。可附带一个 `project` 标识。登录前不挂载工作台。登录和注册复用主站弹窗，登录目标只传语言、模式和项目标识。外部 URL、重复参数、未授权项目均不能指定回跳位置。

## 身份与授权

1. 主站凭证仅用于同源 `POST /chat/api/session`，返回用户标识、已授权分组和工作台来源。工作台凭证使用 HttpOnly Cookie。主站每分钟和恢复可见时检查一次授权状态。
2. `GET /chat/api/bridge/groups` 返回当前账号可用分组和 Key 编号。用户选择后，`POST /chat/api/group` 只接收 `groupId` 和 `keyId`。切换成功时重建工作台，失败保留已选分组并显示提示。
3. `/chat/studio/` 经服务器校验后跳到隔离的 Studio 来源。仅服务端确认项目归属时打开项目。主站仅接受当前嵌入窗口、指定来源发出的过期通知。
4. 退出触发 `DELETE /chat/api/session`。跨标签的账号变化会取消未完成的入口请求，清空旧工作台并重新检查新账号。用户原有 Key 的明文、登录凭证、会话内容不进入回跳地址。

## 本地复查

从本工作树根目录运行。主站使用 Node，原始历史组件的 TS 读取测试使用 Node 24，Studio 采用固定 Bun 工具链。Playwright 测试使用 Python、Chromium 和 Pillow。

- `npm run build`、`npm test` 后运行 `node --test chat/verify-routes.mjs`，在临时回环端口分别检查开发、预览和静态服务。
- 使用原主站版本 `89c39b3` 的静态产物作为本地基线，端口 4832。目标 `npm start` 绑定 127.0.0.1 的 4831 端口，运行 `python3 chat/verify-entry.py`。浏览器为身份、分组和工作台接口提供本地替身，输出 V01 的原图、目标图、并排对照图和 HTML 索引。
- 完成 Studio 构建后，用 `node studio/local.mjs --fixtures` 启动集成本地环境。只向测试进程传入 `CB_ENTRY_FIXTURE_PASSWORD`，值取本地账号替身的固定口令。运行 `python3 chat/verify-workspace.py` 和 `python3 chat/verify-conversation.py`。它们操作真实登录表单和工作台，账号与模型均由本地环境模拟。后者只删除本次合成并核对标识的对话。拒绝麦克风权限使用浏览器模拟事件。
- `node studio/checks/history.mjs` 用隔离目录加载原版会话读写、列表与删除逻辑，验证数量、跨日、冷启动及中途写满。`.local/bin/bun test studio/checks/retention.test.ts` 验证迁移后引用保护、回滚及进程退出恢复。

截图、请求状态和结果索引位于 `test-results/entry/`。入口对照沿用 CheapBuddy 主站基线，Studio 既有界面仍需对应 Fari 原图进行对比。测试不需要外部供应商或生产账号。

## 删除恢复

`studio/checks/retention-build.mjs` 在 Fari 叠加完成后向构建副本安装会话删除逻辑。预览阶段读取受管上传和私有图片缓存，检查同项目其他会话、画布文件和项目数据库引用。确认时重新校验，遇到执行中的工作、已绑定自动化或文件互锁冲突会拒绝删除。选择保留作品时只移除对话及关联记录。

删除先将意图记录到同一 Studio 数据库，并把文件移至用户访问范围外。数据库级联和提交标记在同一事务内处理。首次打开数据库时，未提交的意图会将文件还原，已提交的意图继续清理。恢复时须保持私有项目目录、SQLite 数据库及其 WAL 和同目录删除暂存区一致。不要移除待恢复的暂存区或只回滚其中一部分。
