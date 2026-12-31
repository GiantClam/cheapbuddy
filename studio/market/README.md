# 技能市场、创作者中心与运营后台

本目录供 CheapBuddy 本地联调使用。基线为 FariVideo 的 `b6094a6c5fb87e6472a0ae2e2e6e549ed54c2692`。使用同一份市场仓储和处理器、工作台 Vue 组件、创作者和管理端 React 页面。所有脚本均以项目根目录为起点。构建只写入 `.local/market`，测试材料在 `test-results/market`。

## 本地启动

在 Apple Silicon Mac 上使用项目现有的 Node 24、Bun、Python 3、Playwright、Pillow 和 Chrome。工作台构建需先生成 `.local/runtime/apps` 并提供 `public/fari/studio/skills` 或 `.local/entry-assets` 的原始封面。运行 `bash studio/market/build.sh` 编译本地服务，初次需下载校验过的 Go 1.26.12、项目依赖和嵌入式 PostgreSQL 16。前端工具及本地数据库安装在工作区内。

按项目联调入口启动 `node studio/local.mjs --fixtures`。该入口生成内存中的 `CB_MARKET_SECRET` 并执行 `bash studio/market/start.sh`。不要重复启动另一个 4726 进程。没有密钥时拒绝启动，密钥错误或没有有效本站账号时拒绝请求。监听地址固定为 127.0.0.1。PostgreSQL 只开放私有 Unix 套接字 `.local/market/s`，使用专库 `cb_market_local`，不接收外部 DSN。

| 页面 | 本地路径 | 权限 |
| --- | --- | --- |
| 技能目录、个人技能和购买 | `/chat/#/home?fariSection=skills` | 已认证且选好工作台分组的用户 |
| 创作者、账簿、提现和买家订单 | `/chat/api/market/creator/earnings` | 已认证用户，仅本人 |
| 发布、退款和提现复核 | `/chat/api/market/admin/skill-market` | 服务端 `CB_MARKET_ADMINS` 逗号分隔名单 |
| 模型、任务、用量、审核、审计和制作回执 | `/chat/api/market/admin/operations` | 单独的 `CB_OPERATIONS_ADMINS` 名单 |

`proxyMarket` 使用服务端已认证的整数账号进行映射，浏览器不能指定他人身份或传入授权令牌。后台按页面和 API 分别检查权限。换号后老页面的数据写入附上原账号标记，不一致时返回 409。工作台通过 `marketMethods` 调用原 K03–K08 接口。只有服务端允许解析私有指令和上报首次交付。运营接口由本地网关再次验证权限并使用独立管理名单。

## 账务边界

- 新本站账号在隔离表 `cb_market_identities` 建立映射并创建零余额市场账户。文本会员、制作钱包、本站普通余额都不会增加市场可购积分。缺乏可核验来源时，解锁将被拒绝。测试只在一次性数据库内构造原版月付、年付和 Web V2 批次，交易及模拟回执不会进入联调用户的日常工作区。
- 购买核对 5 分钟报价、版本、单账号许可、幂等、销售限额与模型等级。执行制作以 CheapBuddy 的分组授权和制作报价为准。技能作者给出的运行积分仅为估算。
- 首条技能消息受理时先同步写入私有队列 `.local/market/delivery`，再发出服务请求。受理记录绑定解析时的原账号和订单，禁止把旧记录补发给重购者。立即交付失败会重试三次。Go 服务启动时、每 30 秒和自退前核查队列，先登记 `cb_market_delivery`，再更新原订单，成功才清理队列文件。未确认时暂停该订单自退。错单隔离在 `.json.held` 中并显示在运营核对页。运行日志 `events.ndjson` 仅含时间、事件编号与状态。若本地磁盘与服务同时失效，不能承诺受理持久化，应停用新交易并核查 `MARKET_DELIVERY_SPOOL_FAILED` 和 `MARKET_DELIVERY_UNCONFIRMED`。
- 付费订单未交付且不超过 14 天可以自退。已交付遇到异常可提交争议并冻结权益，驳回时恢复，批准时原路冲正。已提现后的短款进入追偿，后续成熟收入先抵扣。审核把付费改为免费时按原规则检查 14 天内的付费单。
- 结算按原账簿核对可提、待结、冻结、在途、实付、代扣税和追偿。提现门槛为 20 美元，收款变更后等待 48 小时。制单和批准必须由不同账号执行。批准要有与金额和提现单均匹配的 `cb_market_mock_receipts` 记录。只有测试构造隔离凭证，页面填入一个参考号不能创造资金流水。默认禁止放款。
- 公开浏览、提交、免费添加、付费解锁、到期结转、提现申请与放款七个开关在管理界面分开控制。每次切换必须提供原因，缺少配置时拒绝放行。管理员应先暂停相应入口，再查审计、争议和未完成的交付。保留原始流水，禁止通过重复提交来恢复未决请求。

## 运营核对与恢复

运营页装配原模型中心、渠道健康、统一日志、用量、审核与审计页面。政策写入、熔断和版本回退作用于本地网关副本，不会更改 CheapBuddy 正式路由或计费策略。未授权访问以 403 结束。本地安全服务沿用固定源码的可控测试提供者，仅用于测试结果和拦截分支。它不保证实际内容审核有效。云端审核库与任务重发、删除均未连接。

本站制作账单只读打开 `options.dir/bridge/receipts.sqlite`，按字段白名单读取最近 200 条，不读取图片、模型输入、鉴权信息或账户余额。记录请求号、所属组、预留、核销、任务状态及账单凭证。释放金额非零、核销超出预留或预留标识不匹配均提示异常。回执缺失先在原任务按原请求号查证，不能猜测失败、重新发起任务或手工扣费。账单库缺失时显示不可用。该视图无法替代 Relay 与外部支付账本核对。

退出联调时先停止工作台入口及其 4726 子进程，确认未决交付有凭据。需要停库再执行 `bash studio/market/db.sh stop`。恢复时启动原入口，核对运营页待交付、未决争议、缺失凭证和市场对账。原应用构建不参与数据库回滚。不要对正在服务的数据库执行测试迁移或外部支付操作。

## 证据和复测

- `bash studio/market/verify-source.sh` 跑原 Go 钱包与市场测试。构建副本剔除独立模板媒体嵌入，保持市场逻辑不变。新增保护在 `adapt.py` 中逐段校验后只应用到运行副本。
- `bash studio/market/check-studio.sh` 跑原工作台市场测试。 `bash studio/market/check.sh` 在一次性 PostgreSQL 数据库中测试 K01–K31、账务规则、七项开关、交付恢复、Go 授权与运营路由。Bun 测试从工作台源码提取原 Express 路由和消息事件，使用原本地个人技能存储，仅替换外层会话、遥测和未使用的画布宿主。
- `bash studio/market/verify-all.sh` 重新构建并逐批重拍，最后执行 `python3 studio/market/report.py`。该流程会刷新本地证据。仅重建索引可直接运行报告脚本。截图使用 Chrome、上海时区、1 倍缩放、简中和英文环境，分别为 1440×1000 与 390×844。V09 预览视频地址为不可出网的虚构地址，使用本地封面。原有中英文混排及未翻译的原文仍可能出现。
- 在 `test-results/market/delivery.log` 查看断线、跨进程交付和恢复的独立回执。浏览 `test-results/market/index.html` 查看 V09–V12，按语言和视口筛选。 `routes.md` 列出方法、角色所属入口、对应处理器及回执行号。 `report.json` 含每张图的尺寸、摘要、状态和参照。修正复拍记录优先于初拍图，首轮仍有链接。V12 第 19–21 项为本站新增核对页面，左侧保留原任务或审计入口。
- 以上是隔离宿主组件与服务验证。原页面外壳、正式登录、完整站内多服务联调、真实会员权益映射、外部支付、云审核、付费模型和全部动态分支均不能据此认定已通过。尚未对每屏逐项人工核准。

### 主站分享和审核复查

使用正在运行的本机 4780 演示服务与环境变量 `CB_ENTRY_FIXTURE_PASSWORD`，执行 `python3 studio/market/check-sharing.py`。脚本仅访问 4780、4782，使用本地虚构账号。第一次以 43 导入 JSON 并提交免费技能，以 42 通过管理接口批准。重复执行复用已提交的同一条目，核对私有原文和审核快照。再用 1 号新访客登录选组，在 390 像素宽度上打开同一详情，检查私有正文和未下单状态。分享仅传递 `/chat/?listingId=skills` 或 `/chat/?listingId=mkt.<24 位小写十六进制>`。剪贴板使用浏览器内测试接收器，不改变本机剪贴板。

首轮联调发现本地 HTTP 的默认封面触发网关 422。构建副本现在只将本机已打包的 4780 预设封面映射为不可外连的模拟审核标识。用户自定义 URL、非预置路径、附加查询参数和视频地址沿用原 HTTPS 检查。首轮导入记录为 `sharing/01-import.png`，修复后通过原草稿续交并保存后续截图。模拟内容审核服务只验证流程，不能据此判断实际内容合规。

A15.1 的 `TestPresetReviewAndVersionAccess` 验证待审时既有买家继续使用上一版，批准后使用新版并保留原订单。停售阻断新报价，既有买家仍可调用。执行停用后原买家也不能运行。`TestMarketOriginAndUTC` 验证无来源的余额拒扣、永久包 FIFO、重复提交、销售暂停和 UTC 日界。合格来源比例、合并账号自购、等级和订阅批次顺序见原服务测试。真实本站会员付款来源映射、实际云审核、真实线上 GitHub 仓库导入和付费制作未打通，本地用例不代替其验收。

异常订单页已追加按原请求号核对回执的入口及原因选择。复拍保存在 `recheck/operations/V12-20-*`。此处截图复核该入口的显示，实际核对与恢复由制作服务的独立联调测试验证。

## 本机授权、模型和审核值守

- 运营人员使用 `/chat/api/market/admin/operations?view=controls`。仅在服务端 `CB_OPERATIONS_ADMINS` 名单中的本站账号可调用 `GET/POST /chat/api/market/api/v1/admin/operations/controls`。市场审核员名单不附带该权限。变更只接受固定原因、操作对象和当前版本号。更换账号或遇到 409 时刷新后重新检查范围，禁止自动重放。最近 100 项操作展示版本、操作人、原因和作用范围。当前暂停状态单独查询完整历史。
- 指定范围撤权输入本站数字账号和数字分组。恢复同一账号及同一分组只解除本机限制，仍须持有本站有效分组和密钥。发生大面积异常时先“暂停新任务”，再查制作回执与原订单。该开关拒绝经本机模型授权的新请求，不取消已提交任务。存量异常按原请求核对，恢复前复核未完成回执和交付队列。切勿再次派单或根据界面提示补扣。
- 模型中心由原 Go 接口保存本地策略、价格与路由快照。变更请求须带读取时得到的 `X-Cheapbuddy-Model-Revision`。旧版本写入返回 409。单实例串行执行模型变更。紧急停用后刷新目录确认目标模型消失。需回退时检查确认抽屉的版本和原因，提交后应产生新版本，核对目录与审计记录。回退覆盖本机整个模型与路由快照。供应商页读取渠道和健康快照，无生产凭据。站内生效范围限于当前授权集合的收窄，授权不能因模型发布而增加，价格版本不会覆盖本站正式报价和历史费用。
- `studioPolicy` 供本站服务端和工作台进程使用。目录查询和模型调用按已验证身份与所选分组收窄。未接通的高等级模型拒绝。技能制作对同一账号、条目和订单在报价与派单前重验，拒绝冻结、退款、权限失效或订单已更换的情况。已结算回执仍可按原请求号核对，在制作回执页另列关联技能订单编号。
- 私有 `/api/v1/internal/studio/models` 和 `/api/v1/internal/studio/review` 只能由具备内部工作台身份的本机服务调用。上传内容由原工作台安全检查接口交给隔离 Go 网关。不得把本机分类夹具当作真实审核服务。未支持的外部下载、对象存储和审核超时均拒绝继续。审核反馈仅显示案件号前缀、模态、输入或输出、决定和处理状态。运营可标记确认或待复查，均不能直接放行、取回敏感原文或代为重新提交。改写前复核原文资格，固定中性示例经二次审核再返回。
- 可购来源按原版执行。可核验 Web V2 标准充值净额和合格 Web 月付发放量按 100%，年付逐月发放量按 80%。优先扣最近到期订阅，随后按永久包入账顺序。排除赠送、原生内购、宽限和未知来源。没有已确认的本站等价商品、实收净额、订阅周期和退款撤销账源时禁止转换。制作费和可购解锁额度分别核对。真实缺口在具体制作工具选定、本站报价后方能确定。测试订单没有真实支付效力。

## 本轮联测和截图

工作台与市场已构建、首轮基线在 `test-results/market` 时执行 `bash studio/market/verify-next.sh`。脚本构建模型及报价页面，在一次性数据库中运行 Go、Bun 和 Node 联测，循环访问本机临时端口，重建 `test-results/market/next` 的日志与图册。不会重启共享服务，首轮图册保留。单独执行 `python3 studio/market/next-report.py` 仅重建差异图、索引及方法表。脚本验证三份制作流水一致、35 个方法均有成功响应、每个画面有四组环境、目标无整页横向溢出、图册链接和筛选可用。

[本轮验收记录](../../test-results/market/next/acceptance.md) 列明各任务的验证边界。[图册](../../test-results/market/next/index.html) 附报价、模型中心、运行控制和带技能订单的制作回执。并排图左侧为源组件或原入口，差异图采用各卡片注明的参照。来自同一状态的多张不同环境截图不能替代逐项签收。

## 分屏复核和结果图册

[原有逐行记录](../../test-results/market/review/index.html)、[操作结果](../../test-results/market/extra/index.html) 和 [覆盖边界](../../test-results/market/review/coverage.md) 共同对应 A16 的 V09–V12。已有一次性 Postgres 和本地工具链时，在项目工作区加载环境，先编译匹配当前代码的测试程序。只有本机回环地址会被请求。以下命令会重建 E 批图册，不重启共用网关。

~~~bash
source studio/market/env.sh
python3 "$HERE/prepare.py" runtime
node "$HERE/build-ui.cjs"
node "$HERE/build-skills.cjs"
(cd "$MKT/runtime/cmd/cheapbuddy-market" && go test -c -o "$MKT/audit-test" .)
bash "$HERE/extra.sh" creator
bash "$HERE/extra.sh" admin
bash "$HERE/extra.sh" operations
MKT_EXTRA_WIDTH=390 bash "$HERE/extra.sh" skills
MKT_EXTRA_WIDTH=1440 bash "$HERE/extra.sh" skills
python3 "$HERE/extra-report.py"
PYTHONDONTWRITEBYTECODE=1 python3 "$HERE/extra-sheets.py" | tee "$EVIDENCE/extra/validation.log"
~~~
