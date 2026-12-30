# AI 创作本机验收

双击 `启动AI创作验收.command`，或在项目根目录运行 `bash create/testing/start.sh`。保持终端开启，访问 [本机创作页](http://127.0.0.1:5380/create/)。按 Ctrl+C 关闭两个服务。网页和替身仅监听 127.0.0.1 的 5380、5381 端口，端口冲突时不会替换已有服务。

使用下列虚构邮箱和任意 8 位以上的虚构文本登录。请勿输入真实资料或上传私人文件。

| 测试账号 | 适用场景 |
| --- | --- |
| alice@example.test、bob@example.test | 两个正常账号，分别检查跨浏览器同步和跨账号隔离 |
| nokey@example.test | 账号没有 Key |
| poor@example.test | 余额为零 |
| limited@example.test | 只授权 GPT Image 2.6 |
| blocked@example.test | 有 Key，未授权任何创作模型 |
| unknown@example.test | 单独测试未知受理，避免干扰其他账号的后续提交 |

## 可重复检查

- `bash create/testing/start.sh --prepare` 准备并检查 `test-results/creation/fixtures/` 中的 1024×1024 PNG、3 秒无声 H.264 MP4、3 秒 PCM WAV。可在页面上传这些文件。
- `bash create/testing/start.sh --check` 在随机环回端口连接真实创作服务和本机替身，检查登录、模型权限、余额、报价变化、三类上传、去重、失败恢复、归属、轮询与下载。检查结束后删除本次专用目录，不触碰人工验收记录。
- 提示词以 `[fail]` 开头时，每个账号使用该完整提示词的首次提交失败，确认失败后重新发起可成功。`[slow]` 延迟 900 毫秒，`[unknown]` 模拟受理不明确，`[gone]` 模拟视频文件过期。
- [查看本次替身计数](http://127.0.0.1:5381/__stats)。`attempts` 是发到替身的创建请求数，`replays` 是其中重复使用同一幂等键的数量，`images` 和 `videos` 是各类唯一请求数，包含模拟失败。测试重复点击时，预期仅增加一个创建请求，重复数与 `keyCreates` 保持不变。
- 测试报价变化时，可在页面显示预估金额后向本机替身的 `POST /__price` 发送 JSON `{"multiplier":2}`。测完以 `{"multiplier":1}` 还原。

测试使用固定样片和虚构报价，不联网生成，不执行实际扣款。重启后 `test-results/creation/private/` 的本人索引及有效期内的本机图片仍在。替身的账号状态、临时素材、任务、计数及视频连接只在进程内有效。重启后旧视频可能提示过期，未知受理的记录会继续保留。该环境仅供本机测试。

## 浏览器回归

需要 Python Playwright、Chrome 和 Playwright WebKit。在一个终端运行 `bash create/testing/start.sh --browser`，在另一个终端运行 `python3 -Bu create/testing/browser.py chrome`。第一轮结束后按 Ctrl+C 停止该测试服务，重新运行同一启动命令，改用 `python3 -Bu create/testing/browser.py webkit`。每轮使用新的测试账号数据，监听 5390、5391，独立于人工验收端口。截图写入 `test-results/creation/chrome/` 和 `test-results/creation/webkit/`。

## 运行条件

使用项目已安装的 Node 和 Vite，另需可执行的 FFmpeg 和 ffprobe。脚本先读取 `CHEAPBUDDY_FFMPEG_PATH`、`CHEAPBUDDY_FFPROBE_PATH` 指定的绝对路径，再查找本机 PATH 或测试目录。现有本机环境已具备这些工具。

在全新的 Apple Silicon Mac 上，若本机没有可用工具，可在项目根目录单独安装测试用二进制。以下安装操作需要联网，日常验收不会重复安装。

```bash
npm install --prefix "$PWD/test-results/creation/tools" --no-save --no-package-lock --no-audit --no-fund --ignore-scripts \
  @ffmpeg-installer/darwin-arm64@4.1.5 @ffprobe-installer/darwin-arm64@5.0.1
chmod u+x test-results/creation/tools/node_modules/@ffprobe-installer/darwin-arm64/ffprobe
```
