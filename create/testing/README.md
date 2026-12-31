# AI 创作本机验收

在项目根目录运行 `bash create/testing/start.sh --built`。脚本使用 `VITE_STUDIO_MOCK=true` 构建到新的 `test-results/creation/built.*` 目录，再用 Vite preview 提供构建产物。页面显示模拟费用；启动不监听文件，适合包含大型临时仓库的工作树。已有构建预览不会被覆盖。

保持终端开启，访问 [本机创作页](http://127.0.0.1:5380/create/)。按 Ctrl+C 关闭本次两个服务。网页和替身仅监听 127.0.0.1 的 5380、5381 端口，端口冲突时不会替换已有服务。省略 `--built` 或双击旧 `.command` 入口会启动开发服务器，带文件监听，仅适合小型工作树。

使用下列虚构邮箱和任意 8 位以上的虚构文本登录。请勿输入真实资料或上传私人文件。

| 测试账号 | 适用场景 |
| --- | --- |
| alice@example.test、bob@example.test | 两个正常账号，检查当前任务、素材和模板的跨账号隔离；不提供跨浏览器作品同步 |
| nokey@example.test | 账号没有 Key |
| poor@example.test | 余额为零 |
| limited@example.test | 只授权 GPT Image 2.6 |
| blocked@example.test | 有 Key，未授权任何创作模型 |
| unknown@example.test | 单独测试未知受理，避免干扰其他账号的后续提交 |

## 可重复检查

- `bash create/testing/start.sh --prepare` 准备并检查 `test-results/creation/fixtures/` 中的 1024×1024 PNG、3 秒无声 H.264 MP4、3 秒 PCM WAV。可在页面上传这些文件。
- `bash create/testing/start.sh --check` 在随机环回端口连接真实创作服务和本机替身，检查登录、模型权限、余额、报价变化、三类上传、去重、失败恢复、归属、当前任务轮询、Range 与下载。还会解码原始 POST 的内联图片、确认历史列表和图片内容 URL 返回 404、重建处理器验证回执丢失，并推进时钟验证 30 分钟到期。不创建或清理任何私有目录；仅关闭本次监听器。
- 提示词以 `[fail]` 开头时，每个账号使用该完整提示词的首次提交失败，确认失败后重新发起可成功。`[slow]` 延迟 900 毫秒，`[unknown]` 模拟受理不明确，`[gone]` 模拟视频文件过期。
- [查看本次替身计数](http://127.0.0.1:5381/__stats)。`attempts` 是发到替身的创建请求数，`replays` 是其中重复使用同一幂等键的数量，`images` 和 `videos` 是各类唯一请求数，包含模拟失败。测试重复点击时，预期仅增加一个创建请求，重复数与 `keyCreates` 保持不变。
- 测试报价变化时，可在页面显示预估金额后向本机替身的 `POST /__price` 发送 JSON `{"multiplier":2}`。测完以 `{"multiplier":1}` 还原。

测试使用固定样片和虚构报价，不联网生成，不执行实际扣款。浏览器只在当前页面保留草稿、素材和结果，刷新后面板为空，不恢复或补发任务。用户主动保存的模板仅把白名单提示词、模型和参数写入当前浏览器本人账号的 localStorage；不含媒体编号、生成结果或凭据，不跨浏览器同步。

创作服务不写入草稿、历史、图片或上传文件，无需 `CHEAPBUDDY_STUDIO_DIR` 或持久卷。任务及素材回执仅在当前处理器内存中有效，约 30 分钟过期，重启即丢失；素材回执最多 2,000 条。成功图片仅在原始 `POST /create/api/tasks` 响应的 `task.image = { data: base64, type: MIME }` 中提供。重复 POST 和 `GET /create/api/tasks/:uuid` 仅返回本人回执，`GET /create/api/tasks` 为 404。视频按当前任务编号查询并鉴权下载。替身的状态、计数和媒体也仅在内存中有效。

既有 `test-results/creation/private/` 或其他旧私有文件保持原样，不读取、不迁移、不删除。刷新、重启或收到不明确受理后不得自动重放生成请求；主动新建任务可能再次计费。

## 浏览器回归

需要 Python Playwright、Chrome 和 Playwright WebKit。在一个终端运行 `bash create/testing/start.sh --browser`，在另一个终端运行 `python3 -Bu create/testing/browser.py chrome`。`--browser` 自动选择构建模式，同样在构建时启用模拟标记，监听 5390、5391，独立于人工验收端口。若这些端口已有隔离预览运行，直接使用该服务，不再启动或停止它。

需要全新替身状态时，先按 Ctrl+C 关闭自己启动的测试服务，再重新运行同一启动命令，并改用 `python3 -Bu create/testing/browser.py webkit`。每轮新处理器的任务和素材回执为空；浏览器本地显式模板的隔离由测试上下文负责。截图写入 `test-results/creation/chrome/` 和 `test-results/creation/webkit/`。浏览器回归的断言以当前 `browser.py` 为准。

## Windows 直接启动

无需 Bash 启动预览。先确认 `test-results/creation/fixtures/` 中三个非私人样例已备好、项目依赖已安装，再从仓库根目录在 PowerShell 运行。`CHEAPBUDDY_FFPROBE_PATH` 必须是本机可信可执行文件的绝对路径。

```powershell
$env:CHEAPBUDDY_FFPROBE_PATH = 'D:\soft\ffmpeg\bin\ffprobe.exe'
node create/testing/check.mjs
if ($LASTEXITCODE -ne 0) { throw 'HTTP checks failed' }

$env:PORT = '5380'
$env:SUB2API_URL = 'http://127.0.0.1:5381'
$env:CHEAPBUDDY_RELAY_URL = $env:SUB2API_URL
$env:VITE_STUDIO_MOCK = 'true'
$env:VITE_API_BASE_URL = '/api/v1'
$env:VITE_MEDIA_USAGE_API_BASE_URL = $env:SUB2API_URL
$env:VITE_WORKBUDDY_BASE_URL = "$env:SUB2API_URL/v1"
$env:VITE_TURNSTILE_REQUIRED = 'false'
$env:VITE_TURNSTILE_SITE_KEY = ''
$env:VITE_CHEAPBUDDY_SSO_LOCAL = '0'
$env:VITE_CHEAPBUDDY_CONSOLE_SSO_ENABLED = 'false'
$env:STUDIO_MOCK_DIST = Join-Path (Resolve-Path 'test-results/creation').Path ('built.' + [guid]::NewGuid().ToString('N'))
node node_modules/vite/bin/vite.js build --outDir $env:STUDIO_MOCK_DIST
if ($LASTEXITCODE -ne 0) { throw 'Mock build failed' }
node create/testing/preview.mjs --built
```

该命令使用当前仓库配置构建，随后仅用 `vite.preview` 提供产物；`/api/` 由预览代理到本机替身，`/create/api/*` 使用真实创作处理器。不要用未启用 `VITE_STUDIO_MOCK=true` 的正式构建冒充模拟环境。`STUDIO_MOCK_DIST` 仅指定公开构建输出，不能指向旧私有目录。直接启动允许修改 `PORT` 和两个相同的环回替身地址；不要占用已有服务端口。

## 运行条件

使用项目已安装的 Node 和 Vite，另需可执行的 FFmpeg 和 ffprobe。脚本先读取 `CHEAPBUDDY_FFMPEG_PATH`、`CHEAPBUDDY_FFPROBE_PATH` 指定的绝对路径，再查找本机 PATH 或测试目录。现有本机环境已具备这些工具。

在全新的 Apple Silicon Mac 上，若本机没有可用工具，可在项目根目录单独安装测试用二进制。以下安装操作需要联网，日常验收不会重复安装。

```bash
npm install --prefix "$PWD/test-results/creation/tools" --no-save --no-package-lock --no-audit --no-fund --ignore-scripts \
  @ffmpeg-installer/darwin-arm64@4.1.5 @ffprobe-installer/darwin-arm64@5.0.1
chmod u+x test-results/creation/tools/node_modules/@ffprobe-installer/darwin-arm64/ffprobe
```
