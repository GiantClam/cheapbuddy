# CheapBuddy AI 对话入口

主站导航进入独立页面 `/chat/?lang=zh` 或 `/chat/?lang=en`。可附带一个 `project` 标识。登录前不读取模型目录。登录和注册复用主站弹窗，登录目标只传语言、模式和项目标识。外部 URL、重复参数、未授权项目均不能指定回跳位置。

## 身份与授权

1. 主站凭证只用于读取当前账户的可用分组和 API Key。Key 只保存在当前页面的内存状态，不写入 URL、LocalStorage 或服务端会话。
2. 用户选择分组和 Key 后，页面通过同源 `/v1` 代理访问 `https://api.cheapbuddy.cc/v1`。OpenAI 兼容模型使用 `/v1/chat/completions`，Claude 模型使用原生 Anthropic `/v1/messages`，并携带 `anthropic-version: 2023-06-01`。
3. 对话消息只保存在 React 当前页面状态。刷新、关闭或退出登录都会清空消息。页面不会创建服务端对话、附件或工作区记录。
4. 退出会清理 CheapBuddy 登录凭证，并中止当前请求。跨标签账号变化会重新读取当前账户的 Key 和模型目录。

## 本地复查

从本工作树根目录运行。主站使用 Node，原始历史组件的 TS 读取测试使用 Node 24，Studio 采用固定 Bun 工具链。Playwright 测试使用 Python、Chromium 和 Pillow。

- `npm run build`、`npm test` 后运行 `node --test chat/verify-routes.mjs`，在临时回环端口分别检查开发、预览和静态服务。
- 本地 API 联调时设置 `CHEAPBUDDY_RELAY_URL=https://api.cheapbuddy.cc`，启动开发服务后使用已登录账户打开 `/chat/`。先确认当前账户有可用 Key，再分别发送普通模型和 Claude 模型请求。测试使用当前账户额度，避免在脚本中写入真实 Key。

路由检查不需要外部供应商或生产账号；它使用本地 401 Relay 验证 `/v1` 代理的边界。
