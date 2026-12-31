# 本地输入与队列支持表

固定 Fari 版本为 b6094a6，上游 Toonflow 为 2112d7c。账号、审核结果和模型回执均为本机替身。原版 Vue 控件、受管文件、消息流和队列服务运行在本机工作台。详细记录可查看[按界面分类的截图](../../test-results/entry/boundaries/index.md)和[完整 MIME 列表](../../test-results/entry/boundaries/formats.json)。

| 规格 | 已验证能力 | 验证边界 |
| --- | --- | --- |
| F03 两处编辑器 | 首页和会话内多选、文件拖放、粘贴、移除、保留文字，单独发 TXT 和文字混合发 TXT、PNG | 上传至本地测试账号。输入框内大件只验添加和拒绝，未转发大件 |
| F03 长文本 | 2,000 字符或 30 行未转附件，2,001 字符或 31 行转为 TXT。恢复正文后可编辑 | 100,000 字符可转附件，再多一个拒绝。字符计数沿用前端 JS 字符串长度 |
| F04 分批上传 | 前 12 件加后 9 件会保留前 20 件。拒绝空文件。CSV 在 100 MiB 可添加，多 1 字节拒绝 | 纯文本在 400,000 字节可添加，400,001 字节拒绝，提交时还须符合字符数 |
| F04 编码 | UTF-8、带 BOM 的 UTF-16LE、UTF-16BE 可解码。乱码、空字符及截断字节拒绝 | 在两个真实输入框核对乱码提示和 UTF-16 文本还原 |
| F04 文档 | doc、docx、docm、xls、xlsx、xlsm、xlsb、ppt、pps、pot、pptx、pptm、ppsx、ppsm、odt、ods、odp、rtf、epub、csv、pdf | 21 个扩展均通过文件选择器声明与服务端 MIME 匹配。DOCX 另验实际提取。其他 Office 变体、扫描件、真实加密件、宏和 EPUB 仍需逐件复核 |
| F04 文本 | 原版 84 个扩展及部分无后缀文件名，含源码、标记语言、配置、字幕、日志和差异文件 | 逐项验证前后端登记，实际传输与跨浏览器回读使用 TXT |
| F05 审核与图集 | 上传 PNG 用本机审核，模拟审核 422 拒绝时保留有效 TXT 和原文字。图集缺图保留原序号 | 未连接真实审核或验证所有超时、重选及视频预览路径 |
| F06 文档及模型限制 | [DOCX 预算](../../test-results/entry/deep/docs.log)、[原生 PDF](../../test-results/entry/deep/checkpdf.log)、[PNG、WAV 和 MP4](../../test-results/entry/deep/media.log)实测到达回环替身，[异常文件和冲突模型](../../test-results/entry/deep/invalid.log)预留前拒绝 | 未接真实付费模型或审核，未验证供应商理解质量 |
| F07 素材用途 | 原版测试验证手动优先、排除、恢复、重试及槽位编号。[个人库与内联提及](../../test-results/entry/deep/mention.log)、[项目素材](../../test-results/entry/deep/refs.log)、[片段及过期版本](../../test-results/entry/deep/trim.log)实测 | 未穷举全部角色的组合操作，画布内联引用使用合成节点输出 |
| F08 听写 | 首页点击预览、取消、光标回填，会话点击取消和长按松开回填。拒绝权限时保留草稿 | 仅在浏览器合成识别事件，禁用麦克风。听写未触发自动发送 |
| F12 运行中补充和队列 | 补充模式禁附件，排下一轮可选 4 件，5 件拒绝，取回编辑保留完整草稿，自动切手动与同组切模型均生效 | 两个模拟模型分别为 demo 和 demo2。当前轮未被切换中断 |
| F12 版本与容量 | 4 份 8 MiB 文件合计 32 MiB 可入队，超出 1 字节、重复路径、同长度替换、删除和账号授权变化时拒绝 | 文件测试使用原版文件核验和交付准备模块，项目登记及身份由隔离测试提供 |

## 复现

从工作树根目录完成主站与 Studio 构建，使用 Node 24、Bun 1.4.5。先按下列顺序运行，前两项会读取构建副本。队列文件测试单独启动，使用专门的测试身份和项目映射。

```sh
node --test studio/checks/input.test.mjs
.local/bin/bun test --tsconfig-override .local/runtime/apps/server/tsconfig.json studio/checks/queue-files.test.ts
node --test studio/fari/services/web/toonflow/{studio-queue-attachments,studio-queue-journal,studio-attachment-roles}.test.mjs
node studio/checks/history.mjs
.local/bin/bun test studio/checks/retention.test.ts
```

在[入口说明](../../chat/README.md)指定的本地模拟服务已就绪并向测试进程提供本机模拟口令后，运行以下 Playwright 脚本。每项会使用新浏览器上下文，测试数据只写本机模拟账号。

```sh
python3 studio/checks/composer.py
python3 studio/checks/voice_ui.py
python3 studio/checks/queue_ui.py
python3 studio/checks/queued_model.py
python3 studio/checks/queued_model.py --second
```

## 隔离复核

在工作树根目录执行 `python3 -B studio/checks/isolated-host.py --context --worker --review`。此夹具固定使用本机 4870 至 4874、14888 和 14889，独立创建临时用户目录。模型、凭证及审核均为本机替身，视频裁剪运行受限的本地 FFmpeg。测试脚本从进程环境读取模拟口令。不要传入真实用户或生产凭证。

- 依次运行 `python3 -B studio/checks/details.py <场景>`。场景顺序为 after、checkpdf、media、markdown、docs、invalid、refs、mention、trim、scripts、question、actions、html、boards、captions。before 仅在未适配的基线上运行。
- 给经过 PID 和目录校验的隔离夹具父进程发送 SIGUSR2，即可将一次性会话在内存中交给 `review.py`，生成 4871 原包及 4872 目标包配对。不要与上述用例并行运行，二者共享合成模型状态。
- `node --test studio/server.test.mjs studio/checks/admissions.test.mjs` 覆盖准入、失败释放、恢复路径及认证。功能结果与边界见[本地报告](../../test-results/entry/report.md)。

## 排空与回退演练

适用于本机单写入实例。操作命令的最后一个参数为该实例的私有账务目录，隔离夹具对应其临时根下的 `.local/fixture-journal`。不要用临时目录的控制开关管理其他实例。

1. 运行 `python3 -B studio/checks/rollback.py purchase`，仅创建一张本地测试色卡和模拟账单。用 `rollback.py drain` 创建在途文字请求并关闭入口。手工演练的入口命令为 `node studio/checks/admissions.mjs pause <账务目录>`。新派单和内容写入返回 503。保留登录、读取、已有问题回答、停止、账务复核与已发起提款推进。既有内部执行器的结算和收尾请求不经外部准入关口。
2. 检查 `node studio/checks/admissions.mjs status <账务目录>` 的 paused 为 true 且 inFlight 归零。对当前实例的私有执行器调用 POST /fari-studio-feature-drain，再用 GET /fari-studio-drain-status 核对总数为零。检查文字执行登记、制作订单和独立回执。入口计数只反映用户请求，脱离请求继续执行的任务和未核销订单要分别核对。异常退出残留租约、待结算、授权变化或回执缺失时，停止切换，按原单号复核。不要直接清空租约、绕过核账或丢弃凭证。
3. 原进程完全停止并确认所有私有监听器关闭后，在上述夹具参数后追加 `--restart --refresh-server --previous`。仅隔离副本指向留档的旧前端。运行 `rollback.py old`，核对跨进程持久只读、旧包资源、同会话及同回执。
4. 再次停止夹具。运行 `.local/bin/bun studio/checks/drill-restore.ts`，核对隔离账簿并使用 SQLite 备份 API 与工作区清单构造恢复候选。错误删除水位必须拒绝。只对本轮合成 TXT 模拟缺失并恢复。账簿保留当前值，不得从旧工作区快照覆盖。真实故障恢复还需独立保存且可信的最新登记、水位及备份副本。
5. 用 `--restart --refresh-server` 和最初的夹具参数启动现包，运行 `rollback.py resume`。确认历史、附件和回执后恢复执行器，再运行入口的 `resume`。同账号、项目、分组和原请求核对通过后才重新接单。此演练没有触及生产或真实结算。
