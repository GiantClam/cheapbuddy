# CheapBuddy Studio 服务接入

Node 24 负责登录态核验、模型授权、转发和制作回执。Bun 1.4.5 通过启动时安装的适配器连接原 Fari 制作卡。两端只连接选定用户的服务，原 Relay 独立负责钱包预留、核销与释放。

## 接口

`createBridge(options)` 返回异步 `handle(req,res,identity)`。只接管 `/chat/api/bridge/` 前缀，其他路径返回 false。入口应先验证登录、来源和 CSRF。服务端从当前会话传入 `userId`、`token`、已选 `groupId` 与 `keyId`，有已核实的项目时再传 `projectId`。调用 `await handle.close()` 关闭账务日志。

| 相对路径 | 准入和结果 |
| --- | --- |
| GET groups | 拉取本人组与分页 Key，返回组状态和 Key 编号。未开通或没有有效 Key 的组不可执行 |
| GET models | 按 groupId、keyId 筛选发布配置与实时目录的交集。支持 q、current、preference，返回全量与最多五个推荐 |
| GET v1/models | 按当前组返回兼容的文本模型 |
| POST v1/chat/completions | 兼容 Chat Completions 消息与函数工具，转发原始响应或流式事件 |
| POST v1/responses | 兼容 Responses input、函数调用增量和结束事件 |
| POST v1/messages | 兼容 Messages 的输入、工具和消息增量，使用 Relay 支持的 Anthropic 版本头 |
| POST chat | 通用文本请求，含 model、messages、groupId、keyId，可选 preference、params。返回统一的 start、text、usage、done 或 error 事件 |
| POST quotes | 按 operationId、groupId、keyId、model、prompt、来源 source、可选 context 询价。图片传 n，视频传 seconds 和 ratio，可传已审批 assets 记录 |
| POST tasks | 必须提交原 quoteId、approved 为 true 和原 amount。服务端重读本人授权、余额、费率与素材版本，满足时只派单一次 |
| GET tasks/{operationId} | 按本人原业务 ID 读取任务、计量、原组、原 Key 编号、预留估算和账务状态，只有已核实回执才含 actual |
| GET tasks/{operationId}/content | 图片按 index 返回，视频使用原授权流式转发。本接口不接受客户端指定下载 URL |

原生协议使用服务端会话选择，或由 `X-CheapBuddy-Group`、`X-CheapBuddy-Key-ID` 指定同一选择。不会把登录令牌或上游密钥写入提示词、响应、数据库或浏览器。文本透传保留工具调用事件，原生托管产图、音频生成与未经审核的公开搜索入口均被阻止。实际使用的协议、能力与价格由按组核实的 `routes` 提供，示例仅说明字段。

```js
const bridge = createBridge({
  accountBase, relayBase, dir, membershipGroupIds,
  routes: [{ id, groupId, protocol, label, tools, modalities, parameters,
    family, supplier, inputPerMillion, outputPerMillion, contextWindow, observation }],
  billingReceipt: relayReceiptReader(readOnlyQuery),
  confirmRetry, resolveAsset
})
```

- `accountBase` 对应 Sub2API，`relayBase` 对应 CheapBuddy Relay。配置必须为 HTTPS 源，开发时支持 HTTP 本机回环。密钥仅从服务端身份和本人授权接口获取。目录匹配只按实际 ID。
- `dir` 为独立私有数据目录的绝对路径，`dir/bridge` 仅允许所属用户访问。SQLite 写入报价快照、任务和图片，账务以原 Relay 为准。测试可使用 `:memory:`。旧单沿用原服务，派单使用服务端唯一请求 ID 作为 Relay 幂等键。
- `protocol` 为 chat、responses 或 messages。单价按选中组的实际美元每百万 Token 传入。缺可比较价格时禁止自动换模。比较按 2,000 输入和 512 输出计价，备选上限取三倍原价和原价加 0.01 美元中的较大值。优先级、搜索与近期统计使用固定版本 Fari 的排序函数。
- `confirmRetry({requestId,userId,keyId,model,status})` 必须从可信服务确认原请求。仅原 ID、billing 为 released 或 uncharged、reason 为 transient、output 与 sideEffect 均为 false 时可在未输出前有限重试。回调缺失、用户取消、已输出、限流、权限失败、用量未知均阻断自动重发。切换前重新核验同组同 Key。
- `billingReceipt` 可传入 `relayReceiptReader(readOnlyQuery)`。参数化查询只读现有 Relay 的 media_requests 表并校验请求、用户、Key、原幂等键、型号及预留。未接入可信回执时保留待核对。禁止从任务成功状态推算扣费结果。
- `resolveAsset({userId,context,id,version,role})` 应核实项目归属与已批准版本，返回 approved、version、kind、url 以及音视频的 seconds。仅接受同一 Relay 的受控素材引用，未接入则拒绝带参考素材的派单。

## 原工作台接入

Bun 启动原共享服务后调用 `installProduction({gateway,request,getUserId})`。服务端 request 走进程内已认证的回环入口。原 Studio 的 `/quote` 与 `/run` 持有报价编号、版本、任务和项目归属。适配器只认用户确认的 creditLimit，在原媒体任务审核后交由 VM 执行。报价字段 credits 使用原 Relay 的整数配额，实际美元金额与换算比例在报价和最终回执中，不增设充值、余额或独立积分账簿。

原卡片支持 GPT Image 2.5、2.6 单张 1024 方图，以及 MiniMax-H3 的 4–15 秒 768P 文生视频。暂未接通的参数、带参考素材的原卡片和缺少计费依据的供应商直接拒绝。原卡片要求正整数，明确零费用的 Relay 报价仅在 Node 直连接口可用。Bun 重启后待批准的报价须重新获取，已派单的任务可按原 operationId 查询，恢复路径只读原任务。原卡片等待可信结算后取回文件。

### 确认、报价和核销

- 画布通过 `build.mjs` 的 `installCanvasRoute(runtime)` 和 `buildTarget.mjs` 的 `buildCanvas(runtime,adapt)` 安装。后者在构建过程中临时改写两处节点输入文件，在 finally 中恢复，输出在 `build/cheapbuddy-nodes`。原 `build/nodes` 仍可对照。需要先完成目标构建，再启动启用了 `CB_BRIDGE_ORIGIN` 的本机工作台。
- 原生图片和视频节点在确认框中逐项获取 fresh 报价。取消不派单。重新确认使用新版本，并由工作区、身份、请求快照、费率、金额上限和幂等检查共同约束。普通预估和比价不能代替确认。
- Bun 的 `TOONFLOW_DATA_DIR/cb-production-receipts.sqlite` 仅保存原工作台用户、主站用户、原运行编号和桥接业务编号之间的唯一映射。原 `/api/faristudio/receipt` 通过现有会话回查对应业务，终态与金额均使用桥接核实的原始回执。无绑定或身份不符返回空值，未核实状态不能变成实扣或返还。旧版没有映射的记录未自动回填。

### 未接入的付费路径与人工核对

原 Fari 供应商层的非文本直调、候补供应商、旧版报价及旧版冻结均拒绝。已接入的制作继续通过 Studio 提案或画布确认，调用受控的 `quoteRequest`、`reserveSnapshot` 和桥接供应商。文本文档、图像输入与本地函数声明仍按选定模型能力判断。原生托管媒体生成、未核实的插件或绕过桥接的工具选项不能走文本路由。判断依据是实际服务端身份和调用路径，浏览器传来的来源标签不赋予额外权限。

客服核对由现有后台的 `/chat/api/market/api/v1/admin/operations/production-reviews` 调用。下述服务端方法只接受从可信会话提取的 `actor.userId`。配置 `authorizeProductionReview(actor, action)` 需为相应操作明确返回 true，否则返回 403。原用户接口没有核对入口。人工操作不会携带客户的密钥，也不接受手填金额、状态或交易流水。

```js
const {items, nextBefore} = await bridge.list(actor, {status:'pending',limit:20})
const {userId,operationId,revision} = items[0]
const query = {userId,operationId,revision,reason:'missing_receipt',reviewId:crypto.randomUUID()}
const result = await bridge.reconcile(actor,query)
```

- `list` 支持 pending 或 all，limit 为 1 至 100 的整数。下一页传 `before: nextBefore`。返回任务、报价、业务号、分组与 Key 编号、原金额、结算结果和最近核对，不含用户输入、素材、上游凭据或供应商任务号。
- `reconcile` 可用原因是 missing_receipt、amount_mismatch、late_result、refund_check、manual_review。只调用可信的原账单读取服务，按原用户、Key、申请、型号、预留和计价上限核验。原服务返回完成或释放后才同步结果。无法核实、旧决定相反或终态冲突时不产生任何追加支付、退款或派单。实际账务动作仍属于原 Relay。
- 返回 `{item,reviewId,outcome,duplicate}`。updated 代表原始回执更新了本地记录，unchanged 代表核对一致，pending 代表等待回执，conflict 代表不一致或并发写入。无配置或原服务异常返回 503。冲突和超预留需保留给有权操作原系统的人员调查。重复执行使用同一个 reviewId，开展新一次核对先重读 revision。上线前应验证实际数据库查询主体及其只读权限。
- 私有 SQLite 的 `production_reviews` 表记录核对人、时间、原因、原申请、前后快照和结果。已批准并派单的业务独立于五分钟报价缓存保存。重复确认已办订单只能取原结果，不能再派单。

## 隔离测试

在 `studio/` 下执行，日志保存到 `../test-results/bridge/`。需要本项目已构建的原 Fari 运行目录和本地已缓存的 Go 依赖。Bun 验证脚本会创建并清理测试目录中的空白工作区。用于本地界面的 fixtures 只有显式导入后才生效，输出测试图并使用合成金额。

```sh
mkdir -p ../test-results/bridge
node --test bridge/bridge.test.mjs > ../test-results/bridge/node-tests.log 2>&1
../.local/bin/bun --no-install bridge/verify-provider.mjs > ../test-results/bridge/provider.log 2>&1
node bridge/verify-task.mjs > ../test-results/bridge/task.log 2>&1
bash bridge/check-relay.sh
```

已有测试主站显式启用 fixtures 且监听 127.0.0.1 的 4780 端口时，在 studio 下可执行以下浏览器测试。脚本限制回环请求，使用隔离 Chromium 和本地模拟账号，不启动或重启服务。截图、断言及实际下载文件保存至 `../test-results/bridge/`。

```sh
python3 -B bridge/manual_flow.py gpt-image-2.5
python3 -B bridge/manual_flow.py gpt-image-2.6
python3 -B bridge/manual_flow.py MiniMax-H3
python3 -B bridge/canvas_flow.py
python3 -B bridge/canvas_flow.py MiniMax-H3
python3 -B bridge/inline_flow.py
python3 -B bridge/inline_flow.py MiniMax-H3
```

工具替身只对带专用测试标记的提问返回原 `studio_plan_image` 或 `studio_plan_video` 函数调用，需原 Agent 确实声明对应工具。原工具、报价、任务和展示路径继续执行。视频替身用项目内 FFmpeg 生成 4–15 秒无声纯色 H.264。仅在 `CB_TEST_FIXTURES=local-only` 标记无声能力。真实 H3 的音轨要求未经核准，要求有声或无声的内联卡不应据此认定可用于真实服务。快速模式可按原 H3 文生视频参数询价。

## 本轮检索和参数授权

检索只接受内部 POST /search。服务端再次核对调用者、分组、Key、模型授权、文字费率与 searchStudioWeb 工具权限。服务端从当前回合验证公开查询词，独立组装支持 Chat Completions、Responses 或 Messages 的检索请求。不会拼接历史、工具输出、项目文件或账号信息。禁止联网、后台任务、缺少来源或未获授权时，不生成已检索标记。普通文本代理拒绝夹带供应商原生联网参数。手动采样、输出上限、工具选择、并行调用和输出格式均按服务器声明与协议开放。

## 批量制作和界面

整片同一轮、同分组、同授权用户、同产品与同计价规则的报价可共享界面上的费率版本。各镜头仍保留各自的审批标识、请求指纹、素材版本及结算上限。画布采用原版文件变更和批量审批，当前允许两个已发布图片型号。未计价表单使用原 Quick 输入处理器，保留通用参数编辑，不创建虚构模型、价格或提交权限。

[逐项矩阵及测试边界](../../test-results/bridge/production.md)和[截图配对](../../test-results/bridge/review/index.json)包含人工复核路径。以下测试在项目根目录运行，使用独立回环端口及临时账号库。多项浏览器测试应顺序执行。

~~~sh
python3 -B studio/bridge/production_flow.py
python3 -B studio/bridge/search_flow.py
python3 -B studio/bridge/previs_flow.py --worker
for layout in zh-1366 en-1366 zh-390 en-390
do
  python3 -B studio/bridge/review_flow.py --worker --pair-case="$layout" --pair-methods --pair-cards --pair-confirm --pair-white --pair-variants --pair-film --pair-edit
done
python3 -B studio/bridge/check_review.py
(cd studio && node bridge/verify-film.mjs)
~~~
