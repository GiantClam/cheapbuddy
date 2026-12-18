# 订阅代充本地验收记录

## 2026-12-18 · 邮箱版提交核验

- 本次提交对应 12 月 17 日验收的邮箱流程。正式结账只核对目标邮箱并征得保存授权，不采集第三方登录会话。独立演示继续使用内置虚构资料。
- 主站通过 275 项测试和构建。剔除未接入邮箱流程的会话解析器及其两项测试，并核对建单字段白名单。此次生成的 59 个前端文件均与 12 月 17 日验收构建的对应文件逐字节一致。
- Sub2API 提交 `0048b1e73a1fa0ba95e09ad2f9a046c137732037` 对应 65 个文件，与 [后端补丁](../../../topup/backend/sub2api.patch)逐字节一致。40 项 Go 专项测试含临时 PostgreSQL 并发测试，279 项原支付服务用例通过。控制台 27 项测试、类型检查及构建通过。
- 本次沿用下方 Chrome 与 WebKit 的本地联调记录。文中指向 `test-results/` 的截图和日志仅保存在验收机器上。未连接真实支付渠道或发布。

## 2026-12-17 · 简化付款前确认（验收项 85–86）

- **85　登录后直接核对充值账号**　[中文桌面](../../../test-results/topup/checkout-signin-20261217/live/signed-chrome-zh-1341.png)和[英文手机](../../../test-results/topup/checkout-signin-20261217/live/signed-chrome-en-390.png)均移除 CheapBuddy 付款账号、用户编号和对应分隔线。标题到目标区域间距为 18 像素。确认目标邮箱前，两项授权和下单按钮均不可用。登录身份、报价和订单归属校验保持原样。
- **86　游客先登录**　[桌面](../../../test-results/topup/checkout-signin-20261217/live/guest-chrome-zh-1341.png)与[窄屏](../../../test-results/topup/checkout-signin-20261217/live/guest-chrome-zh-320.png)均只有一个置顶登录按钮。下方保留邮箱查找指引与须知，无邮箱输入框、授权或下单按钮。Chrome 和 WebKit 覆盖 320、390、1341、1440 像素下四档套餐的[键盘登录及返回](../../../test-results/topup/checkout-signin-20261217/live-screens.log)，未创建验收订单。另在 5284 无响应拦截复测[本地登录、刷新和测试账号入口](../../../test-results/topup/checkout-signin-20261217/links.log)，从[控制台登录后直达](../../../test-results/topup/checkout-signin-20261217/resume.log)和英文选套餐均未闪现登录按钮。
- **付款流程**　在单独的 5294 本地测试站运行 [Chrome](../../../test-results/topup/checkout-signin-20261217/payments-chrome.log)和[WebKit](../../../test-results/topup/checkout-signin-20261217/payments-webkit.log) 各四组中英文、桌面及手机结账测试。覆盖延迟、断网重试、登录失效、无报价、邮箱核对及授权、同单恢复、模拟收款、取消和过期。初次并发检查触发报价限流。分开执行后，仅在模拟身份接口状态时重用本页刚取得的报价，未调整后端限流。[本地测试服务](../../../test-results/topup/checkout-signin-20261217/auto-api.log)通过，已关闭该独立测试实例。
- **构建与验收**　[主站测试](../../../test-results/topup/checkout-signin-20261217/npm-test.log)通过 277 项，[生产模式构建](../../../test-results/topup/checkout-signin-20261217/production.log)及本地构建成功。只[更新](../../../test-results/topup/checkout-signin-20261217/updated.log) 5284 结账及订单页入口与共用静态资源，保留原测试订单。[已登录 Plus](http://127.0.0.1:5284/new?plan=plus)使用虚构账号。未登录效果可在独立的空白浏览器会话打开[普通结账地址](http://127.0.0.1:5284/topup/checkout/?lang=zh&plan=plus)。仅限本机，未接真实支付或发布。验收服务退出后可使用[启动脚本](../../../test-results/topup/refund-proof-20261217/启动订阅代充.command)重新生成样单。

## 2026-12-17 · 站外全额退款登记（验收项 81–84）

**本机验收**　[启动退款验收.command](../../../test-results/topup/refund-proof-20261217/启动退款验收.command) 使用 5284 用户端、5285 用户控制台和 5286 超管后台。启动后从[本地面板](http://127.0.0.1:5284/review)打开 Pro 500 已退款样单，用同一单号在超管「订单管理 → 订阅代充」中查看。测试服务约 45 分钟退出。重新启动会重置虚构订单。Plus 待处理、Pro 100 处理中和 Pro 200 已完成，均可用新的虚构流水号模拟登记。

- **81　录入及二次确认**　[超管办理队列](../../../test-results/topup/refund-proof-20261217/captures/chrome/queue-zh-1440.png)脱敏显示目标邮箱。[已付订单详情](../../../test-results/topup/refund-proof-20261217/captures/chrome/operator-zh-1440.png)可核对完整目标邮箱、原单号、套餐、支付渠道、金额及币种。用户只提交本人核对并授权保存的单个邮箱，没有粘贴原文、会话文件或附件下载。查看[退款录入](../../../test-results/topup/refund-proof-20261217/captures/chrome/refund-input-zh-1440.png)、[中文复核](../../../test-results/topup/refund-proof-20261217/captures/chrome/record-refund-zh-1440.png)和[英文手机复核](../../../test-results/topup/refund-proof-20261217/captures/webkit/record-refund-en-390.png)。验证必填、选择其他后必须说明、修改后重新确认、取消清空及非法原单、金额、币种和渠道拦截。
- **82　关联、权限与重复登记**　[40 项 Go 测试](../../../test-results/topup/refund-proof-20261217/go-tests.log)包含 SQLite、临时 PostgreSQL、接口、指定超管、通知和支付隔离。PostgreSQL 同单 8 路并发每次状态变化仅一笔成功。两笔不同原单并发登记同渠道同流水号也仅一笔成功，另一笔状态、事件与凭据保持原样。不同渠道可使用相同号码。登记前后比对原支付记录全部持久化字段，钱包余额、站内订阅与原业务保持不变。旧退款按真实迁移验证，不伪造凭据。
- **83　两端展示和通知**　[Chrome](../../../test-results/topup/refund-proof-20261217/manual-chrome.log)和[WebKit](../../../test-results/topup/refund-proof-20261217/manual-webkit.log)共八组办理，覆盖中英文、320 / 390 / 1280 / 1440 像素、四种退款原因和从待处理、处理中、已完成三个状态登记退款。核对未读与已读、超管并发、权限隔离、刷新、办理时间线和本机邮件顺序。查询列表、审计正文和邮件不含退款凭据。对照同一笔 Pro 500 的[下单人详情](../../../test-results/topup/refund-proof-20261217/sample-customer-chrome.png)与[超管详情](../../../test-results/topup/refund-proof-20261217/sample-operator-chrome.png)，本人只见「其他」与尾号 4Z7Q，内部说明和全号仅超管可见。[两端核对记录](../../../test-results/topup/refund-proof-20261217/preview-final.log)。
- **异常恢复**　[Chrome](../../../test-results/topup/refund-proof-20261217/refund-chrome.log)与[WebKit](../../../test-results/topup/refund-proof-20261217/refund-webkit.log)各验证关闭清空、[重复流水号拒绝](../../../test-results/topup/refund-proof-20261217/duplicate-chrome.png)、改正重提和提交成功后网络丢失响应。重新查看只有一条退款事件、一封退款通知。浏览器模拟缺失凭据的旧响应，核对[本人未记录](../../../test-results/topup/refund-proof-20261217/legacy-user-chrome.png)和[超管未记录](../../../test-results/topup/refund-proof-20261217/legacy-admin-chrome.png)。旧单数据迁移由后端测试独立覆盖。
- **84　原业务和交付**　[原支付服务 279 项](../../../test-results/topup/refund-proof-20261217/payment-regression.log)、[主站 277 项](../../../test-results/topup/refund-proof-20261217/npm-test.log)、[控制台 27 项](../../../test-results/topup/refund-proof-20261217/vitest.log)、Vue 类型检查、[主站构建](../../../test-results/topup/refund-proof-20261217/release-shop.log)及[控制台构建](../../../test-results/topup/refund-proof-20261217/release-admin.log)通过。[补丁](../../../test-results/topup/refund-proof-20261217/patch-validation.log)基于 Sub2API 6e934d64 正向应用还原 65 个文件，逐个字节一致，反向检查也通过。[严格规格校验](../../../test-results/topup/refund-proof-20261217/validate.log)通过。
- **验收入口回归**　[Chrome](../../../test-results/topup/refund-proof-20261217/review-chrome.log)和[WebKit](../../../test-results/topup/refund-proof-20261217/review-webkit.log)走通控制台登录、原订单和钱包、支付宝原页测试码、Stripe 替身、超管处理、通知及用户退出后后台隔离。另测[Chrome 收银异常](../../../test-results/topup/refund-proof-20261217/qr-chrome.log)和[WebKit 收银异常](../../../test-results/topup/refund-proof-20261217/qr-webkit.log)，覆盖缺码回退、断网恢复、取消和到期撤码。

仅本机模拟支付回调、测试数据和本地 SMTP。站外全额退款由超管另行办理并核实，系统只登记结果。本次未连接真实付款或退款渠道，未外发邮件、写入生产数据或发布。控制台构建保留非阻断的包大小提示。

## 2026-12-17 · Plus 美元月价更新为 $21（验收项 80）

- [双币配置检查](../../../test-results/topup/plus-usd21-20261217/price-check.log)确认唯一差异为 Plus 的美元报价从 2,200 改到 2,100 美分。新回归在原报价下先复现了仍可按 $22 新建订单的情况。调价后在本机 Stripe 替身中恢复旧单，原 $22 付款与超管金额不变，尝试用旧价创建新单返回 409。其他七项报价不变。
- [后端 37 项测试](../../../test-results/topup/plus-usd21-20261217/go-tests.log)包含 PostgreSQL 临时库检查。[补丁校验](../../../test-results/topup/plus-usd21-20261217/patch-validation.log)从 Sub2API 基线还原 62 个文件，与工作目录逐个比对，只更新报价表和路由测试。[主站 277 项测试](../../../test-results/topup/plus-usd21-20261217/npm-test.log)和[构建](../../../test-results/topup/plus-usd21-20261217/regular-build.log)通过。
- [Chrome](../../../test-results/topup/plus-usd21-20261217/plans-chrome.log) 和 [WebKit](../../../test-results/topup/plus-usd21-20261217/plans-webkit.log) 共 12 组选购页检查覆盖中英文和 320、390、1440 像素宽度。[Chrome 逐笔核对四档八个报价](../../../test-results/topup/plus-usd21-20261217/plus-chrome.log)及 [WebKit 复核两个 Plus 报价](../../../test-results/topup/plus-usd21-20261217/plus-webkit.log)通过。首次 WebKit 检查在买家登录跳转后过早离开页面，产生两条请求错误。让验收脚本等首屏请求结束再导航，保留全部断言，两种语言复测通过。Plus 两个币种均完成模拟收款、超管受理、标记完成和买家进度检查。
- [手机付款页](../../../test-results/topup/plus-usd21-20261217/stripe-webkit.png)、[超管实付金额](../../../test-results/topup/plus-usd21-20261217/total-en-plus-chrome.png)、[本人订单结果](../../../test-results/topup/plus-usd21-20261217/completed-en-chrome.png)。仅使用本地虚构账号、支付和邮件服务。未改生产配置、未实付、未上线。
- 为保留正在进行的 5204 验收，该进程未重启，仍使用启动时的原价。清理独立回归服务后从[本地启动脚本](../../../test-results/topup/plus-usd21-20261217/启动Plus验收.command)在 5274 和 5276 分别打开新价选购、付款与超管页面。5204 下次启动也会读取新配置。

## 2026-12-17 · 统一选购与套餐徽章（验收项 76–79）

**76–77 选购与权益**　中英文原 Pro 链接保留语言与目标，选购、对比、案例、适用人群、其他选择、办理指引及常见问题共用一个页面。[Chrome](../../../test-results/topup/order-summary-motion-20261217/store-chrome-repeat.log) 和 [WebKit](../../../test-results/topup/order-summary-motion-20261217/store-webkit.log) 分别覆盖两种语言、320、390、731、981、1440 像素宽度，共 20 组。使用本地报价样本检查选档、键盘操作、切语言、下单地址、空报价与请求失败拦截。[首屏](../../../test-results/topup/order-summary-motion-20261217/5204-zh-home.png)突出 Astra，[桌面权益表](../../../test-results/topup/order-summary-motion-20261217/5204-zh-compare.png)与[手机权益表](../../../test-results/topup/order-summary-motion-20261217/5204-en-compare.png)区分 Skydive、超高速和用量。购买后仍由管理员人工办理，模型可用性以账号为准。

**78 订单合计**　[Chrome](../../../test-results/topup/order-summary-motion-20261217/motion-final-chrome.log) 和 [WebKit](../../../test-results/topup/order-summary-motion-20261217/motion-final-webkit.log) 各完成 4 组选购区和 16 组结账页检查。覆盖首见入场、重复选择、换档、滚动暂停和恢复、触控、金额及按钮位置、减少动态和原套餐卡片。修复 WebKit 下背面遮挡文字的绘制问题，加入浏览器截图像素检查。[四档切换视频](../../../test-results/topup/order-summary-motion-20261217/订单合计四档徽章.mp4)按页面动画时间线采样，时长 8.8 秒。[金色皇冠 50x](../../../test-results/topup/order-summary-motion-20261217/plans-pro500.png)与紫色双箭头 20x 的轮廓和标识均不同。

**79 订单与支付**　[本人订单](../../../test-results/topup/storefront-check-20261217/order-badges-chrome.png)四档均为静态徽章。[两种浏览器、两种语言各 9 种宽度](../../../test-results/topup/order-summary-motion-20261217/orders.log)验证无横向溢出。使用独立本机测试服务完成 [Chrome](../../../test-results/topup/storefront-check-20261217/final-chrome.log) 和 [WebKit](../../../test-results/topup/storefront-check-20261217/final-webkit.log) 的 Pro 500 回归。中文支付宝模拟扫码后原页更新，指定超管开始处理并完成，核对站内已读和本地邮件。英文 Stripe 本地回调验证至已支付待处理。钱包和普通订单保持独立。没有向真实支付渠道下单、对外发邮件或部署。

**构建与预览**　[主站 277 项测试](../../../test-results/topup/order-summary-motion-20261217/node.log)、[主站构建](../../../test-results/topup/order-summary-motion-20261217/regular-build.log)、[后台 11 项测试](../../../test-results/topup/storefront-check-20261217/vue-tests.log)、后台类型检查和[后台构建](../../../test-results/topup/storefront-check-20261217/vue-build.log)通过。独立演示在 [Chrome](../../../test-results/topup/order-summary-motion-20261217/demo-chrome.log) 和 [WebKit](../../../test-results/topup/order-summary-motion-20261217/demo-webkit.log) 上完成四档三种屏宽共 24 组支付流程。仅更新 5204 上的订阅代充页面，保留已有会话、订单与演示入口。[本机预览复查](../../../test-results/topup/order-summary-motion-20261217/5204.log)使用在运行的验收接口核对价格和旧链接，[导航定位](../../../test-results/topup/order-summary-motion-20261217/anchors.log)在两个浏览器逐一检查四个分区标题未被顶栏覆盖。OpenSpec 严格校验与改动空白检查通过。

## 2026-12-17 · Pro 500 开放购买（验收项 72–75）

本次变更取代此前仅咨询的规则。四档共用后端报价、下单、查单和手动办理，独立演示仍不写入后台。中文 Pro 500 为 ¥3,200，英文为 $477。中文版走支付宝，英文版走 Stripe。

- 72　[中文四档](../../../test-results/topup/pro500-sale-20261217/cards-zh.png)、[英文四档](../../../test-results/topup/pro500-sale-20261217/cards-en.png)和 [Pro 专区](../../../test-results/topup/pro500-sale-20261217/picker-en-320.png)均可选择 Pro 500。Chrome 与 WebKit 的[中文及英文登录回跳](../../../test-results/topup/pro500-sale-20261217/guardrails-chrome.log)和[旧三档配置检查](../../../test-results/topup/pro500-sale-20261217/guardrails-webkit.log)确认缺少该档报价时不下单，原三档仍可购买。下单需登录并核对、授权保存目标邮箱。实单沿用上次验收的邮箱核对界面，演示只用内置示例。[浏览器构建输入校验](../../../test-results/topup/pro500-sale-20261217/source-checks.log)核对源文件和本机端口替换，验收资源不含第三方登录会话链接。
- 73　[逐笔核价](../../../test-results/topup/pro500-sale-20261217/all-amounts.log)覆盖两个币种的四档，共八笔。核对前台账单、目标确认、提交的分或美分、待付款、已付款和超管实付。见 [¥3,200](../../../test-results/topup/pro500-sale-20261217/total-zh-pro500.png) 与 [$477](../../../test-results/topup/pro500-sale-20261217/total-en-pro500.png)。[Chrome](../../../test-results/topup/pro500-sale-20261217/verify_payments-chrome.log) 和 [WebKit](../../../test-results/topup/pro500-sale-20261217/verify_payments-webkit.log)验证无付款码时的支付宝收银入口、Stripe 本地组件、同单恢复、过期与取消。[额外测试](../../../test-results/topup/pro500-sale-20261217/fixtures/guardrails.py)在同一套餐重复下单、尝试跨买家查单、取消后重下、过期后返回原套餐。测试脚本切出旧配置后需重新取价，已修正并复测。连续重测曾触发本机报价限流 HTTP 429，当时页面不允许付款。保留原限流，恢复后单独重跑的 [Chrome](../../../test-results/topup/pro500-sale-20261217/recheck-checkout-chrome.log) 和 [WebKit](../../../test-results/topup/pro500-sale-20261217/recheck-checkout-webkit.log) 记录单独保留。
- 74　[Chrome](../../../test-results/topup/pro500-sale-20261217/verify_manual-chrome.log) 和 [WebKit](../../../test-results/topup/pro500-sale-20261217/verify_manual-webkit.log) 共八组办理。Pro 500 的中英文案例从待处理、处理中、完成至登记站外全额退款。未付款单不进入办理队列，已付款列表脱敏。[指定超管](../../../test-results/topup/pro500-sale-20261217/operator-zh-1440.png)可核对套餐、目标邮箱与实付。另一管理员无入口、数据和操作权限。验证冲突与过期页面操作、通知未读和已读、登记退款后终止操作。八组共核对 29 封本地模拟邮件，其中四笔 Pro 500 各 4 封，按状态先后发给下单人，不含目标邮箱，重复回调不重复通知。
- 75　[Chrome 演示](../../../test-results/topup/pro500-sale-20261217/verify-chrome.log)和 [WebKit 演示](../../../test-results/topup/pro500-sale-20261217/verify-webkit.log)各通过四档 × 1440、390、320 像素共 12 组，含示例链接、复制粘贴、确认与模拟结果。[Chrome 动效](../../../test-results/topup/pro500-sale-20261217/verify_pass-chrome.log)和 [WebKit 动效](../../../test-results/topup/pro500-sale-20261217/verify_pass-webkit.log)共 40 组覆盖四档卡面、触控、桌面、稳定布局和减少动态效果。

在最终前后台联调环境中，[Chrome](../../../test-results/topup/pro500-sale-20261217/verify_review-chrome.log) 和 [WebKit](../../../test-results/topup/pro500-sale-20261217/verify_review-webkit.log) 都从用户控制台用同一用户进入选购页。创建 Pro 500 后，支付宝订单页确认付款时不跳转或新开窗口，原单自动变为待办理。指定超管受理并标记完成，买家查看三条通知并标为已读。普通订单记录和钱包余额不变，用户退出不影响超管。英文验收页仅在本地服务内加载 [Stripe 模拟组件](../../../test-results/topup/pro500-sale-20261217/local-stripe-chrome.png)，按确认按钮走本机付款回调。正式构建不携带测试脚本。

[Chrome 扫码检查](../../../test-results/topup/pro500-sale-20261217/verify_qr-chrome.log)和 [WebKit 扫码检查](../../../test-results/topup/pro500-sale-20261217/verify_qr-webkit.log)覆盖语言切换、缺码及无效码回退、号价不匹配时禁止付款、断网与前后台切换、取消、超时和服务端关闭。两个引擎各拍摄 320、390、731、1440 像素宽度的本地测试二维码，[8 张均能解码](../../../test-results/topup/pro500-sale-20261217/decoded.log)。测试码无法付款。

[验收统计](../../../test-results/topup/pro500-sale-20261217/results.log)包含 [277 项主站测试](../../../test-results/topup/pro500-sale-20261217/npm-test.log)、[11 项控制台测试](../../../test-results/topup/pro500-sale-20261217/vue-tests.log)和 [36 项 Go 测试](../../../test-results/topup/pro500-sale-20261217/go-tests.log)，含一次性 PostgreSQL 并发和审计验证。Vue 类型检查、[默认主站构建](../../../test-results/topup/pro500-sale-20261217/regular-build.log)、[验收主站构建](../../../test-results/topup/pro500-sale-20261217/build.log)、[控制台构建](../../../test-results/topup/pro500-sale-20261217/vue-build.log)和 [OpenSpec 严格校验](../../../test-results/topup/pro500-sale-20261217/openspec.log)通过。隔离构建首次缺失引用的法务文档，按源目录补齐后重新构建。后端补丁在 6e934d64 基线上 [62 份文件一致](../../../test-results/topup/pro500-sale-20261217/patch-validation.log)，正向及反向应用检查通过。未发布或配置线上收款，未实际付款、退款、发出外部邮件或开通会员。

18:02 启动独立本机验收。在 Chrome 中已打开[四档套餐](http://127.0.0.1:5204/topup/?lang=zh#pro500)、[中文结账](http://127.0.0.1:5204/new?plan=pro500)、[模拟收款与本机收件箱](http://127.0.0.1:5204/review)和[超管办理](http://127.0.0.1:5206/start)。[英文结账](http://127.0.0.1:5204/new?lang=en&plan=pro500)可单独进入。新实例仅预置原三档示例，未创建待支付单。用户控制台端口为 5205。使用虚构邮箱 `demo@example.invalid`，不需要提供银行卡或真实登录信息。实例约 45 分钟后自动关闭。[启动脚本](../../../test-results/topup/pro500-sale-20261217/启动Pro500验收.command)可在项目内重新启动，重启时重置测试数据。见[启动检查](../../../test-results/topup/pro500-sale-20261217/ready.log)和[验收面板](../../../test-results/topup/pro500-sale-20261217/ready-hub.png)。

## 2026-12-17 · 代充报价（验收项 70–71）

- 70　[中文套餐](../../../test-results/topup/pro-pricing-20261217/cards-zh.png)与[英文套餐](../../../test-results/topup/pro-pricing-20261217/cards-en.png)分别展示 Plus ¥139 / $22、Pro 100（5x）¥640 / $95、Pro 200（20x）¥1,300 / $194、Pro 500（50x）¥3,200 / $477。[中文手机对比表](../../../test-results/topup/pro-pricing-20261217/table-zh-390.png)与[英文窄屏选择器](../../../test-results/topup/pro-pricing-20261217/picker-en-320.png)均显示对应标识和月价。Pro 500 仅咨询，模拟下单链接、伪造金额和服务端报价不能将其变为可购套餐。
- 71　[六笔金额检查](../../../test-results/topup/pro-pricing-20261217/all-amounts.log)逐一核对中英文前三档的结账合计、邮箱确认弹窗、下单请求中的分或美分、待付、付款后详情与超管实付金额。[Chrome](../../../test-results/topup/pro-pricing-20261217/verify_payments-chrome.log)和 [WebKit](../../../test-results/topup/pro-pricing-20261217/verify_payments-webkit.log) 共 20 组，覆盖 1440、390、320 像素、中英文报价、中文支付宝、英文 Stripe 本地替身、报价失效、断网恢复、重复提交、历史单、取消及过期。独立演示 [Chrome](../../../test-results/topup/pro-pricing-20261217/verify-chrome.log) 和 [WebKit](../../../test-results/topup/pro-pricing-20261217/verify-webkit.log) 各 9 组通过。
- 办理和通知　[Chrome](../../../test-results/topup/pro-pricing-20261217/verify_manual-chrome.log) 和 [WebKit](../../../test-results/topup/pro-pricing-20261217/verify_manual-webkit.log) 共 8 组通过。验证超管查看付款金额和目标邮箱、同一超管多标签并发、其他管理员无权访问、重复付款回调、站内未读和已读、待处理／处理中／完成后登记站外退款。共核对 29 封本机 SMTP 提醒，顺序正确且未重复，未外发。
- 构建与配置　[276 项前端测试](../../../test-results/topup/pro-pricing-20261217/npm-test.log)、[28 项 Go 测试](../../../test-results/topup/pro-pricing-20261217/go-tests.log)、[本地构建](../../../test-results/topup/pro-pricing-20261217/build.log)及[补丁正向和反向检查](../../../test-results/topup/pro-pricing-20261217/patch-validation.log)均通过。旧订单恢复保留原金额，缺少报价时禁用收款。补丁基于 Sub2API 6e934d64，62 个文件与本地一致。

- 动效和扫码　[Chrome](../../../test-results/topup/pro-pricing-20261217/verify_pass-chrome.log) 和 [WebKit](../../../test-results/topup/pro-pricing-20261217/verify_pass-webkit.log) 共 32 组卡面、触控和减少动态效果检查通过。[桌面订单](../../../test-results/topup/pro-pricing-20261217/ready.png)和[手机订单](../../../test-results/topup/pro-pricing-20261217/qr-mobile-webkit.png)均显示 ¥139。[8 张截图](../../../test-results/topup/pro-pricing-20261217/decoded.log)解码通过。[Chrome](../../../test-results/topup/pro-pricing-20261217/verify_qr-chrome.log) 和 [WebKit](../../../test-results/topup/pro-pricing-20261217/verify_qr-webkit.log) 覆盖缺码回退、连续故障恢复、取消、到期、切换语言保留人民币金额。[Chrome](../../../test-results/topup/pro-pricing-20261217/verify_review-chrome.log) 和 [WebKit](../../../test-results/topup/pro-pricing-20261217/verify_review-webkit.log) 从控制台登录到下单、模拟收款、原标签自动更新、超管办理、站内消息及本机邮件均通过。普通订单列表和钱包余额不受影响。

首次重叠执行使本机报价触发 HTTP 429，另有 Chrome 驱动退出超时。保留应用限流，调整本机测试浏览器启动选项并分套串行重跑，按正常退出结果计入[验收汇总](../../../test-results/topup/pro-pricing-20261217/results.log)。[严格校验](../../../test-results/topup/pro-pricing-20261217/openspec.log)通过。

本机 5184 由其他进程占用。新验收用 5194、5195、5196，测试后端与 SMTP 用 18282、18292。17:20 已在 Chrome 打开套餐、测试单和面板。[可重新启动独立验收](../../../test-results/topup/pro-pricing-20261217/启动调价验收.command)。[14 个调价、收银和卡面源文件](../../../test-results/topup/pro-pricing-20261217/source-check.log)与验收构建输入一致。验收包另行映射本机登录端口，并沿用仅核对邮箱与内置示例的账号组件，未覆盖工作区另行变动的三个账号文件。未进行外部登录、真实付款、外发邮件或部署。

## 2026-12-17 · 代充订单页内扫码（验收项 67–69）

- 67　[Chrome](../../../test-results/topup/inline-qr-20261217/verify_qr-chrome.log) 和 [WebKit](../../../test-results/topup/inline-qr-20261217/verify_qr-webkit.log) 在 320、390、731、1440 像素宽度下均能直接查看付款码、金额和倒计时。对照[桌面截图](../../../test-results/topup/inline-qr-20261217/ready.png)和[手机截图](../../../test-results/topup/inline-qr-20261217/qr-mobile-webkit.png)，[8 张截图均解出本地测试码](../../../test-results/topup/inline-qr-20261217/decoded.log)。双字段优先展示二维码，缺码或无效码仅显示可用链接。无可用信息或单号、状态、金额不符时不显示付款入口。
- 68　保持买家页打开，另页模拟收款，买家无需点击或跳转即进入待处理。订单号、地址、页面实例和标签数保持不变。连续两次请求失败后自动恢复同一订单，联网、回前台重新核对。取消或到达期限后付款码消失，后台确认关闭后才能重下。首次检查缺码提示时同时匹配了隐藏的取消对话框，已限定为付款区直属提示并重新通过。
- 69　[Chrome 端到端](../../../test-results/topup/inline-qr-20261217/verify_review-chrome.log)和 [WebKit 端到端](../../../test-results/topup/inline-qr-20261217/verify_review-webkit.log) 从控制台登录到买家下单、[确认收款](../../../test-results/topup/inline-qr-20261217/local-qr-paid-chrome.png)、超管办理、三次站内更新与本机邮件、标记已读和登出隔离。普通订单不混入代充，测试钱包仍为 37。中英文共 20 组套餐、缺码收银、Stripe 替身及结账检查通过，见 [Chrome](../../../test-results/topup/inline-qr-20261217/verify_payments-chrome.log) 和 [WebKit](../../../test-results/topup/inline-qr-20261217/verify_payments-webkit.log)。[前端 276 项](../../../test-results/topup/inline-qr-20261217/node-tests.log)、[Go 27 项](../../../test-results/topup/inline-qr-20261217/go-tests.log)、[验收包构建](../../../test-results/topup/inline-qr-20261217/build.log)及[严格校验](../../../test-results/topup/inline-qr-20261217/openspec-before-pricing.log)通过。

5184 已被另一进程占用，保留其订单。本次在 5174、5175、5176 隔离验收，测试后端和 SMTP 使用 18182、18192。订单页四个源文件与验收包构建输入逐一比对一致。验收包沿用先前已确认的仅邮箱核对组件和本地示例入口，保留工作区另行修改的账号相关文件。Chrome 已打开本人待付单和验收面板。测试码不可付款，未使用真实收款、外发邮件、商户配置或生产数据。正式网关能否提供二维码取决于其返回数据。

## 2026-12-17 · CheapBuddy 超管独办（验收项 64–66）

已合并原管理员甲乙入口。[本地验收面板](http://127.0.0.1:5184/review)、[用户控制台](http://127.0.0.1:5187/start)和[超管办理](http://127.0.0.1:5185/start)使用本地虚构身份。旧记录中的双管理员交接仅代表当时的验收结果。本次权限规则以[修订后的规格](specs/subscription-topup/spec.md)为准。

| 检查 | 实际结果 | 本机证据 |
| --- | --- | --- |
| 64　身份与授权 | 仅服务端指定 ID 的有效 admin 登录能核对已付款目标、套餐及更新进度。未配置、非法或多 ID、停用、降权、机器密钥和其他管理员均无办理权。权限探测仅返回布尔值。更换浏览器账号后旧详情和列表关闭，退出回登录页，同一超管正常刷新登录时保留操作。 | [后端测试](../../../test-results/topup/super-admin/backend.jsonl) · [手机详情](../../../test-results/topup/super-admin/webkit/terminal-zh-320.png) |
| 65　通用入口与历史 | 其他管理员看不到菜单，直接打开返回原仪表盘。专用接口拒绝访问，通用详情、取消、重试、退款、查询退款与缺失单据的响应一致。列表、关键词、用户筛选、分页及支付统计均排除代充单，普通订单保留。临时 PostgreSQL 验证了办理审计分页、搜索和详情隔离。旧经办事件保留原 ID，新动作记录超管。 | [通用页面换号与权限服务不可用](../../../test-results/topup/super-admin/generic-access.log) · [服务端用例](../../../sub2api-bridge/backend/internal/server/routes/payment_topup_super_admin_test.go) |
| 66　单人办理 | Chrome、WebKit 分别使用中文和英文共 8 组，覆盖 320、390、1280、1440 像素。未付款不入队，列表脱敏，详情核对，两个标签页重复开始被拒绝，超管可独立完成。三个合法节点均可登记站外全额退款，退款为终态。站内未读及已读按实际节点更新，测试收件箱核对 29 封有序邮件，无重复、无目标邮箱。 | [Chrome](../../../test-results/topup/super-admin/manual-chrome.log) · [WebKit](../../../test-results/topup/super-admin/manual-webkit.log) · [英文手机](../../../test-results/topup/super-admin/chrome/terminal-en-390.png) |
| 66　端到端验收 | 两个浏览器各从控制台登录一次，进入套餐、核对邮箱、同意保存、下单、模拟收款。一个超管开始并完成，买家收到三条进度及本机邮件。买家退出不影响后台，普通订单隔离，测试钱包仍为 37。重启后仅保留待处理、处理中和已完成样例各一笔。确认 5186 未监听、对照账号不能在验收模式登录。 | [Chrome](../../../test-results/topup/super-admin/review-chrome.log) · [WebKit](../../../test-results/topup/super-admin/review-webkit.log) · [面板](../../../test-results/topup/super-admin/review-ready.png) · [办理队列](../../../test-results/topup/super-admin/super-admin-ready.png) · [重置检查](../../../test-results/topup/super-admin/review-ready.log) |
| 66　原业务 | 双向登录、异号确认、登录失效和退出等 22 组，主站、www 与控制台本机 HTTPS 各浏览器共 6 组。套餐、咨询、登录、付款、断网恢复、取消与过期共 20 组。 | [控制台 Chrome](../../../test-results/topup/super-admin/console-chrome.log) · [WebKit](../../../test-results/topup/super-admin/console-webkit.log) · [HTTPS Chrome](../../../test-results/topup/super-admin/origins-chrome.log) · [WebKit](../../../test-results/topup/super-admin/origins-webkit.log) · [结账 Chrome](../../../test-results/topup/super-admin/payments-chrome.log) · [WebKit](../../../test-results/topup/super-admin/payments-webkit.log) |
| 66　编译与交付 | 主站 272 项、Vue 29 个文件 275 项、Go 相关顶层 132 项通过。并发与重复提交另各 5 轮。Vue 类型检查和变更源文件 lint、Go 服务编译、两站构建和默认主站构建通过。补丁从 6e934d64 正向应用后与工作区 61 个文件一致，反向检查通过。 | [主站](../../../test-results/topup/super-admin/unit.log) · [控制台](../../../test-results/topup/super-admin/vue-extended.log) · [并发](../../../test-results/topup/super-admin/pg-test.log) · [构建检查](../../../test-results/topup/super-admin/artifacts-check.log) · [补丁](../../../test-results/topup/super-admin/patch-validation.log) · [严格校验](../../../test-results/topup/super-admin/openspec.log) |

复测发现另一个标签切换管理员账号后，旧页面可能显示已加载的目标邮箱。已修正为先卸载旧内容、再重新鉴权，原复现步骤和两种浏览器的换号、退出检查均通过。初版降权用例遗漏虚构账号邮箱，导致原登录校验先判为失效。改用同一身份只变更角色，停用返回 401、降权返回 403。浏览器中止已被隔离代理拒绝的连接时，代理现可正常关闭该连接。测试未放宽网络限制。

本地服务启动后运行约 45 分钟。按[配置与启动说明](../../../topup/README.md)复现。上线前需为所有后端实例设置相同的 `CHEAPBUDDY_TOPUP_SUPER_ADMIN_ID`，并核对所选账号有有效 admin 角色。本次未部署、未修改正式账号、未实付、未向外发信、未执行实际充值或退款。Vue 构建仍有既有分块体积和浏览器数据更新提示。独立演示的历史验收项 43 链接差异维持原记录，未访问该外链。

## 2026-12-17 · 控制台入口、双向登录和管理员权限（验收项 59–63）

本地入口为[验收面板](http://127.0.0.1:5184/review)和[用户控制台](http://127.0.0.1:5187/start)。服务自动停止后可按[本地联调说明](../../../topup/README.md)重新启动。这里的登录、渠道回调、目标邮箱和本地邮件均使用测试数据。

| 项目 | 核验结果 | 本机证据 |
| --- | --- | --- |
| 59　用户侧栏 | 两个入口紧随「我的订单」，在当前标签打开相应语言的套餐和本人订单。检查了 320、390、1280、1440 像素及返回控制台。窄屏内保持套餐名称和价格完整。 | [中文桌面](../../../test-results/topup/console-sso/chrome/console-zh-1440.png) · [英文手机](../../../test-results/topup/console-sso/chrome/console-en-390.png) · [320 像素](../../../test-results/topup/console-sso/chrome/from-console-zh-320.png) |
| 60　双向复用 | 两端分别从原登录入口进入，另一站直达、刷新、往返均无第二次登录。独立 HTTPS 测试用正式构建和本机 Go 路由验证主站、www 和控制台三个入口、仅主机的安全 Cookie 及注销。地址不携带认证资料。 | [HTTPS Chrome](../../../test-results/topup/console-sso/origins-chrome.log) · [HTTPS WebKit](../../../test-results/topup/console-sso/origins-webkit.log) |
| 61　账号与退出 | 两种浏览器各 11 组。覆盖关联退出、断网重试、其他设备保留、异号读取前提示、保留原账号、切换失败重试、失效旧标签遇到新账号时拒绝或确认。后端验证禁用、改密、升为管理员、过期、撤销全部、不可信来源和非空请求。 | [Chrome](../../../test-results/topup/console-sso/console-chrome.log) · [WebKit](../../../test-results/topup/console-sso/console-webkit.log) · [异号提示](../../../test-results/topup/console-sso/chrome/different-accounts-zh.png) · [接口](../../../test-results/topup/console-sso/go-sso.log) |
| 62　用户与经办人 | 用两个普通账号检查付款前后列表、详情、请求标识查单、恢复收银台和取消权限。访客和普通账号对管理接口分别得到 401 和 403。用户退出后两位管理员仍能独立办理。在同一浏览器从控制台下单，检查原订单列表与钱包，再模拟付款、管理员甲接单、乙接手完成、本人读取三条进度和核对本机收件箱。 | [完整路径 Chrome](../../../test-results/topup/console-sso/review-chrome.log) · [WebKit](../../../test-results/topup/console-sso/review-webkit.log) · [完成页](../../../test-results/topup/console-sso/chrome/local-review-chrome.png) |
| 62　业务回归 | 中英文选购与结账各浏览器 10 组，覆盖访客回跳、错误输入、并发、断网、重新查单、支付、取消及过期。人工办理各 4 组，覆盖未付排除、详情授权、交接、冲突、三个阶段登记站外全额退款、终态限制、已读重试、有序站内和本地 SMTP 通知。钱包测试余额保持 37，普通订单列表不返回代充单。 | [选购与支付 Chrome](../../../test-results/topup/console-sso/payments-chrome.log) · [WebKit](../../../test-results/topup/console-sso/payments-webkit.log) · [办理 Chrome](../../../test-results/topup/console-sso/manual-chrome.log) · [WebKit](../../../test-results/topup/console-sso/manual-webkit.log) |
| 63　构建与测试 | 主站 272 项、Vue 6 个测试文件 48 项、Go 相关 129 个顶层测试通过。一次性本机 PostgreSQL 并发和重复提交各追加 5 轮。两个前端正式构建、Vue 类型和变更文件静态检查、Go 服务编译均通过。Vue 构建报告已有的大分块和 Browserslist 数据提醒。 | [主站](../../../test-results/topup/console-sso/unit.log) · [Vue](../../../test-results/topup/console-sso/vue-test.log) · [Go](../../../test-results/topup/console-sso/backend-summary.log) · [数据库](../../../test-results/topup/console-sso/pg-test.log) · [主站构建](../../../test-results/topup/console-sso/shop-prod.log) · [控制台构建](../../../test-results/topup/console-sso/admin-prod.log) |
| 63　交付核对 | 在独立 Git 索引以 `6e934d64` 检查并应用[完整补丁](../../../topup/backend/sub2api.patch)，与嵌套仓库的 52 个变更文件逐一一致，反向检查通过。两端登录模块字节相同。 | [补丁校验](../../../test-results/topup/console-sso/patch-validation.log) · [严格校验](../../../test-results/topup/console-sso/strict.log) |

- 复测中发现窄屏标题折行、过期标签页可能恢复另一身份以及切号失败时回到原账号页面的问题，已修正。测试脚本改用正确的请求失败事件和页面状态等待。并行跑多套浏览器时出现过等待超时和一次切换未成功，分套重跑通过。WebKit 的请求拦截替身未带回登录 Cookie，改为本机 HTTPS 监听器让浏览器自行处理后，三个入口在两种浏览器中均通过。没有连接或修改线上服务，也未检查线上 TLS 证书、反向代理、真实商户、外部邮件和实体手机。
- 介绍页与订单卡各浏览器 16 组动效回归通过，见 [Chrome](../../../test-results/topup/console-sso/pass-chrome.log)和 [WebKit](../../../test-results/topup/console-sso/pass-webkit.log)。
- 旧演示的本地虚构示例付款路径各浏览器 9 组通过，见 [Chrome](../../../test-results/topup/console-sso/demo-chrome.log)和 [WebKit](../../../test-results/topup/console-sso/demo-webkit.log)。原验收项 43 仍有单独的差异。两个浏览器均检查到[现有账号链接](../../../test-results/topup/console-sso/demo-link-chrome.log)指向外部，未访问该链接或修改其行为。此项不计为通过。代充订单和人工办理只使用经同意提交的目标邮箱。
- 实际环境需同时更新两站、启用后端登录开关并满足[域名与代理条件](../../../topup/README.md)。已关联用户主动退出时，服务端确认撤销后旧登录即不可使用。其他前台页面在切回或最多约 8 秒后更新。退出端断网时本地先清除，再联网或重新访问时重试服务端撤销。管理员的站外操作和实际资金流不属于测试内容。

## 2026-12-17 · 介绍页四档套餐动效（验收项 56–58）

[启动验收后直达四档套餐](http://127.0.0.1:5184/topup/?lang=zh#plans) · [6.8 秒浏览器动效回放](../../../test-results/topup/intro-motion/四档套餐卡动效.mp4) · [手机金卡](../../../test-results/topup/intro-motion/check-webkit-zh-390.png)

- **56　展示**　中英文介绍页套餐区复用订单卡面。检查了[四卡同排](../../../test-results/topup/intro-motion/check-chrome-zh-1440.png)、[窄屏英文](../../../test-results/topup/intro-motion/chrome-en-981.png)、[平板双列](../../../test-results/topup/intro-motion/check-chrome-en-731.png)和[手机单列](../../../test-results/topup/intro-motion/chrome-zh-390.png)。按主题色错开入场，暂停与继续沿用原动画。通过浏览器逐帧取样录制 [204 帧](../../../test-results/topup/intro-motion/video.log)，实际播放和指针交互另以实时浏览器检查。
- **57　交互**　[Chrome](../../../test-results/topup/intro-motion/pass-chrome.log) 和 [WebKit](../../../test-results/topup/intro-motion/pass-webkit.log) 各通过 4 组介绍页和 12 组订单卡测试。覆盖滚动、光点连续移动、鼠标、模拟触控、320 至 1440 像素的分栏断点及减少动态效果。选购原有的自动滚动会改变屏幕坐标，改用卡内相对位置核实标题、价格、按钮稳定。[Chrome 选购](../../../test-results/topup/intro-motion/store-chrome.log)、[WebKit 选购](../../../test-results/topup/intro-motion/store-webkit.log)共 12 组通过，含报价失效、悬停、键盘聚焦、Pro 专区和咨询。前三档进入对应结账链接，金卡只打开现有客服图。[直达、键盘操作、触控及可见性观察不可用时的回退](../../../test-results/topup/intro-motion/direct-5174.log)均通过。
- **58　回归**　[前端 267 项](../../../test-results/topup/intro-motion/unit.log)、[构建](../../../test-results/topup/intro-motion/build.log)和[严格校验](../../../test-results/topup/intro-motion/strict.log)通过。使用本机 Go 测试后端、收款和邮件替身，[Chrome](../../../test-results/topup/intro-motion/manual-chrome.log) 与 [WebKit](../../../test-results/topup/intro-motion/manual-webkit.log) 共 8 组办理回归通过，覆盖建单、待支付、付款回调、订单详情、人工交接、登记退款、站内通知及本地邮件顺序。已在 [Chrome 打开本机介绍页](../../../test-results/topup/intro-motion/opened.log)，另用[双浏览器检查验收地址](../../../test-results/topup/intro-motion/direct-5184.log)。

本次功能变更仅涉及主站介绍页的套餐区与共用卡面样式。首屏合图、订单合计和独立演示保持原样。画面为本地测试报价，移动端使用浏览器模拟，未使用实体手机、真实付款、外发邮件或生产服务。

## 2026-12-16 · 订阅代充订单套餐卡动效（验收项 53–55）

[三档动效预览，13.5 秒](../../../test-results/topup/pass-motion/三档套餐卡动效.mp4) · [本机 Plus 结账](http://127.0.0.1:5184/new) · [验收入口和模拟收款](http://127.0.0.1:5184/review) · [复测说明](../../../topup/README.md)

用户确认动效 Q1、Q2。结账、待付款和订单详情共用 [PlanPass](../../../topup/live/plan-pass.jsx) 及[卡面样式](../../../topup/live/plan-pass.css)。卡面按套餐分为[薄荷绿 Plus](../../../test-results/topup/pass-motion/plus-frame-77.png)、[蓝色 Pro 100](../../../test-results/topup/pass-motion/pro100-frame-77.png)和[紫色 Pro 200](../../../test-results/topup/pass-motion/pro200-frame-77.png)。动效预览在本地构建的 731 × 785 页面上按动画时钟逐帧采集订单摘要，1320 × 1030，30 帧每秒，405 帧[解码验证](../../../test-results/topup/pass-motion/video.log)。金额均为本地测试报价。

| 验收项 | 实测结果 |
| --- | --- |
| 53　视觉和交互 | 原批注窗口的装饰区由 165 像素增至 318 像素。核对[结账](../../../test-results/topup/pass-motion/chrome/plus-731-checkout.png)、[进入待付页](../../../test-results/topup/pass-motion/chrome/plus-731-pending.png)、[确认收款](../../../test-results/topup/pass-motion/chrome/plus-731-waiting.png)、[接手](../../../test-results/topup/pass-motion/chrome/plus-731-processing.png)、[完成](../../../test-results/topup/pass-motion/chrome/plus-731-completed.png)。卡片透视入场、悬浮、扫光、光点绕行，指针移出复位。修正了 Chrome 透视合成文字模糊、环绕光点在端点跳变及窄屏标题间距。[双浏览器轨迹采样](../../../test-results/topup/pass-motion/orbit.log)在相同动画时间前后弧段偏移一致。 |
| 54　布局与减少动效 | [Chrome](../../../test-results/topup/pass-motion/motion-chrome.log) 与 [WebKit](../../../test-results/topup/pass-motion/motion-webkit.log) 各 12 组，覆盖中英双语、三档、触控模拟和鼠标。每个套餐与语言合计检查 320、375、376、390、520、521、731、860、861、1024、1440 像素宽度。套餐名与卡面间距、账单及操作位置、禁用动态效果、无额外焦点与装饰请求、无横向溢出均通过。 |
| 55　完整流程 | 267 项[前端测试](../../../test-results/topup/pass-motion/unit.log)及[构建](../../../test-results/topup/pass-motion/build.log)通过。[本机 Go 服务](../../../test-results/topup/pass-motion/go-browser.log)接收本地签名回调。下方分别列出支付、后台与演示的回归记录。 |

- [中英文支付 Chrome](../../../test-results/topup/pass-motion/payments-chrome.log)和 [WebKit](../../../test-results/topup/pass-motion/payments-webkit.log) 共 20 组。含访客、登录、Pro 500 咨询、三档报价、邮箱同意、支付宝和 Stripe、本单查询、丢失响应、报价变化、取消、重复提交与超时。
- 开启动效运行[管理员联调 Chrome](../../../test-results/topup/pass-motion/manual-chrome.log)和 [WebKit](../../../test-results/topup/pass-motion/manual-webkit.log)，8 单覆盖已付款显示、管理员交接、旧状态冲突、三种外部退款登记路径和站内未读。逐单核对 29 封本机邮件。
- 另在原批注 731 × 785 窗口用[Chrome](../../../test-results/topup/pass-motion/live-chrome.log)和 [WebKit](../../../test-results/topup/pass-motion/live-webkit.log)各走一笔 Plus。等待自动查付及进度更新，后台由两位管理员先后操作。进入每页播放一次入场，后续查单、收到付款以及办理更新复用同一张卡。两单合计另核对 6 封邮件。见[专项脚本](../../../test-results/topup/pass-motion/live_plus.py)。
- 独立演示使用内置虚构示例，执行 [Chrome](../../../test-results/topup/pass-motion/demo-chrome.log) 和 [WebKit](../../../test-results/topup/pass-motion/demo-webkit.log) 的支付宝流程各 9 组。既有外部账号链接仍未访问，原同源链接验收项 43 不计为通过。

已复查重启后的本地入口，[Chrome 截图](../../../test-results/topup/pass-motion/verified-chrome.png)和 [WebKit 截图](../../../test-results/topup/pass-motion/verified-webkit.png)均为原批注的 731 × 785 尺寸。两位管理员和买家测试身份可进入，[入口检查](../../../test-results/topup/pass-motion/review.log)未提交新单。

本轮改动限用户端的订单卡片、文档和测试。没有变更收款渠道、订单状态或后台处理规则。全部交易均为本地替身，未向外部发信或转账，未给真实账号开通服务，未部署。移动端覆盖使用浏览器模拟视口和触控，未使用实体手机。

## 2026-12-16 · 管理员手动办理、交接、退款登记与通知（验收项 46–52）

[本地交互验收](http://127.0.0.1:5184/review) · [离线截图](../../../test-results/topup/manual/验收截图.html) · [接入与重启说明](../../../topup/README.md) · [后端和管理端补丁](../../../topup/backend/sub2api.patch)

本轮采用用户确认的手动办理 Q1–Q8。客户主动授权后才随单加密保存目标邮箱，已付款订单有独立办理进度。早先「仅本页核对、不保存目标、付款后停止」的记录只说明当时的版本。代充业务只接收目标邮箱，不接收真实会话、密码或验证码。

### 操作与证据

| 验收项 | 实测结果 |
| --- | --- |
| 46　下单授权 | [邮箱核对弹窗](../../../test-results/topup/manual/confirm-zh-1440.png)和[独立同意项](../../../test-results/topup/manual/review-zh-320.png)均有前置校验。无授权、非邮箱、缺失密钥、写入失败时不能建新单。同套餐改目标重试不会覆盖原单。检查了加密密文与订单绑定、换号、报价变化、请求丢失和浏览器存储。 |
| 47　后台查看 | [管理端列表](../../../test-results/topup/manual/preview-admin.png)按单号与状态筛选，仅列后台已确认付款的代充单。订单列表脱敏，[专用详情](../../../test-results/topup/manual/operator-zh-1440.png)可核对完整目标和实付套餐。未付订单、未登录或普通用户被拒绝。[审计测试](../../../test-results/topup/manual/manual-audit.log)记录实际查看人及办理人，核对审计内容不含目标。 |
| 48　交接 | [两人接手](../../../test-results/topup/manual/preview-handoff.png)和[本人详情](../../../test-results/topup/manual/completed-zh-320.png)。管理员甲开始，乙旧页面提交收到 409，刷新并确认后能接手完成。重复回调不推进进度。PostgreSQL 本地测试中 8 个请求同时建单、开始、完成和登记退款，每一步恰有一条写入成功。[重复 5 轮](../../../test-results/topup/manual/pg-test.log)，临时集群已停止并清理。 |
| 49　消息与邮件 | [未读状态](../../../test-results/topup/manual/new-update-zh-1440.png)刷新保留。已读提交断网后再打开仍能重试，旧读回执不吞掉新提醒。进度断网仍显示最后一次结果。[邮件和工作任务测试](../../../test-results/topup/manual/manual-hardening.log)验证失败重试、服务重启、去重及下单人随后改邮箱。原支付任务被其他实例占用时，代充任务仍能独立投递。 |
| 50　保留期 | [时间边界与历史单](../../../test-results/topup/manual/manual-hardening.log)用测试时间验证取消或过期未满 24 小时保留、满 24 小时清除、处理中持续保留、完成或登记退款满 30 天清除。已清除不恢复。迟到付款分别覆盖清理前和清理后，缺失目标时人工核对。 |
| 51　外部全额退款 | [二次确认](../../../test-results/topup/manual/record-refund-zh-1440.png)勾选前禁止登记。分别从待处理、处理中、已完成登记。[用户看到已退款](../../../test-results/topup/manual/preview-refunded.png)，[后台终态](../../../test-results/topup/manual/terminal-zh-320.png)无后续操作。支付单仍为 PAID，退款金额、原钱包和站内订阅不变。[通用退款拦截](../../../test-results/topup/manual/gateway-guard.log)覆盖外部退款保护与异常历史状态。 |
| 52　浏览器与回归 | 下表列出两套站点构建、用户与管理员交接、原有业务和交互验收入口检查。独立测试服务仅监听本机，使用不同身份和本地渠道回调。 |

### 测试覆盖

- [Chrome 办理流程](../../../test-results/topup/manual/manual-chrome.log)和 [WebKit 办理流程](../../../test-results/topup/manual/manual-webkit.log)各 4 组，分别为中文 1440、320 和英文 1280、390。8 个订单共收取并逐封核对 29 封测试邮件。6 单经全部四步，1 单待处理直接登记退款，1 单处理中登记退款。检查顺序、语言、收件人、单号、套餐、状态、不含目标邮箱和再次投递不重复。
- [Chrome 选购与支付](../../../test-results/topup/manual/chrome-production.log)和 [WebKit 选购与支付](../../../test-results/topup/manual/webkit-production.log)各 10 组。覆盖访客、登录、三档下单、Pro 500 只咨询、中文支付宝、英文 Stripe、报价与身份变化、取消、超时、重试和本人查单。另跑[支付宝演示 Chrome](../../../test-results/topup/manual/chrome.log)、[支付宝演示 WebKit](../../../test-results/topup/manual/webkit.log)各 9 组。
- [验收入口 Chrome](../../../test-results/topup/manual/review-chrome.log)和 [WebKit](../../../test-results/topup/manual/review-webkit.log)在同一浏览器里分别打开三种测试身份。核对接手、用户详情自动更新、退款、手动下单、本机收款回调和本地收件箱。测试过程中修正了导航未读角标溢出、预览代理来源端口与验收表单同源设置。[截图导航检查](../../../test-results/topup/manual/gallery.log)覆盖 48 种选择。
- [CheapBuddy 测试](../../../test-results/topup/manual/node.log) 267 项及[打包](../../../test-results/topup/manual/build.log)通过。[原生管理端](../../../test-results/topup/manual/native-tests.log) 75 项通过，覆盖侧栏、路由、原订单页面、中英文键。变动文件 ESLint、Vue 类型检查、[独立构建](../../../test-results/topup/manual/admin-build.log)通过。Vite 仍提示部分包较大。
- [Go 定向回归](../../../test-results/topup/manual/backend-summary.txt) 7 个包 243 个顶层用例通过，覆盖付款、原钱包与站内订阅、返利隔离、退款、邮件、审计等。两个需显式开启的测试已另跑 [PostgreSQL](../../../test-results/topup/manual/pg-test.log) 与 [Go 浏览器服务](../../../test-results/topup/manual/fixture.log)。[Go vet](../../../test-results/topup/manual/vet.log)、[竞态检查](../../../test-results/topup/manual/race.log)和[服务端构建](../../../test-results/topup/manual/go-build.log)通过。
- [补丁复现](../../../test-results/topup/manual/patch-check.log)以 Sub2API `6e934d64` 为基线，37 个文件正向应用、逐文件比对及反向检查通过，包含数据库迁移、Go 接口和 Vue 管理端。工作区已包含修改，不要重复应用。

### 验证边界

使用本机 Go 处理器和权限校验、SQLite、独立 PostgreSQL 并发测试、临时账号、本机支付替身和 SMTP 收件箱。支付宝和 Stripe 回调均使用测试签名。未连接真实商户或外部收件人，未扣款、未实际退款、未开通会员、未部署。邮件由系统去重并失败重试，SMTP 已接受但成功记录写入前的进程中断仍存在重复投递窗口。正式启用需数据库迁移、稳定的服务端加密密钥及有效的收款、报价和 SMTP 配置。

**历史差异**　验收项 43 要求演示账号链接指向同源示例。工作区已有的外部账号链接与该项不符，未修改、未访问，不能把该项列为通过。演示付款回归通过内置示例按钮执行。下方旧记录保留当时的规格和测试背景。

## 2026-12-16 · 中文支付宝与英文 Stripe（验收项 44–45）

[本地中文站](http://127.0.0.1:5173/topup/?lang=zh) · [英文站](http://127.0.0.1:5173/topup/?lang=en) · [支付宝演示](http://127.0.0.1:5173/topup/demo/checkout/?plan=plus) · [汇总](../../../test-results/topup/payment-routing/checks.log)

最新要求覆盖下文较早版本的双渠道演示与待支付切换。中文站新单走人民币支付宝，英文站新单走美元 Stripe。中文演示仅显示模拟支付宝，保留微信客服咨询。既有订单仍按原单核对和处理。

| 范围 | 验证与结果 |
| --- | --- |
| 演示支付 | [Chrome](../../../test-results/topup/payment-routing/chrome.log) 和 [WebKit](../../../test-results/topup/payment-routing/webkit.log) 各 9 组，使用 `--full --payment-only`。三档套餐 × 1440、390、320 像素，内置示例、弹窗核对、须知、收起和继续、失败同单重试、取消、到期、刷新、成功、5 秒跳转和 8 秒进度通过。无外部请求。 |
| 开发页 | [四种宽度](../../../test-results/topup/payment-routing/dev.log) 包括 731 × 785。地址传入旧微信参数，核对、确认和待支付仍仅显示支付宝。查看[原窗口支付方式](../../../test-results/topup/payment-routing/alipay-731.png)、[桌面收银](../../../test-results/topup/payment-routing/cashier-1440.png)和[手机收银](../../../test-results/topup/payment-routing/cashier-390.png)。 |
| 双语实单代码路径 | 本地 Go 服务、数据库和支付渠道替身。[Chrome](../../../test-results/topup/payment-routing/chrome-production.log) 和 [WebKit](../../../test-results/topup/payment-routing/webkit-production.log) 各 6 组选购、4 组结账，合计 20 组通过。验证中英文渠道及币种、登录和账号核对、丢失响应、重新查付、重复下单、已付待客服处理、取消和过期。截图为[支付宝](../../../test-results/topup/payment-routing/pending-zh-320.png)与[Stripe](../../../test-results/topup/payment-routing/pending-en-390.png)，金额仅供测试。 |
| 网关与原站隔离 | [服务与路由](../../../test-results/topup/payment-routing/go.log) 13 项定向检查通过。覆盖主站和代充。易支付提交支付宝类型，别名改投微信时拒绝报价。Stripe 测试实例配置银行卡、微信和 Link，实际 SDK 请求只发银行卡与 Link。仅有微信时不创建订单。既有代充 Stripe 支付意图含微信时拒绝重新发放收银入口，仍可查单。独立验证其他来源仍沿用原渠道。 |
| 构建与回归 | [前端 267 项](../../../test-results/topup/payment-routing/npm.log)、[构建](../../../test-results/topup/payment-routing/build.log)、[Go 六个包 211 项支付相关测试](../../../test-results/topup/payment-routing/backend.jsonl) 通过。两个可选测试单独跑完，[本地浏览器服务](../../../test-results/topup/payment-routing/fixture.log)和[PostgreSQL 并发与 SQLite 重复提交各 5 轮](../../../test-results/topup/payment-routing/pg-test.log)通过。[竞态检查](../../../test-results/topup/payment-routing/race.log)、[Go vet](../../../test-results/topup/payment-routing/vet.log)、[后端构建](../../../test-results/topup/payment-routing/go-build.log)、[补丁应用与反向检查](../../../test-results/topup/payment-routing/patch-check.log)和[OpenSpec 严格校验](../../../test-results/topup/payment-routing/validation.log)通过。 |

**独立检查未通过**　工作区原有账号链接已指向外部会话接口，和验收项 43 预期的同源示例不符。单独运行包含链接检查的 Chrome 测试，在点击前的地址断言停止。保留该改动，未访问外部接口，未使用真实会话数据。付款测试用「去复制」打开本地虚构示例。未实付、未部署、未变更线上商户设置，已发到外部的历史付款链接不能由本次本地修改撤回。

## 2026-12-16 · 演示链接点击跳转（验收项 43）

[打开本地 Plus 演示](http://127.0.0.1:5173/topup/demo/checkout/?plan=plus) · [14 秒操作录屏](../../../test-results/topup/example-link/local-demo-link.mp4) · [录屏校验](../../../test-results/topup/example-link/verify-video.log)

只更新独立演示页。标注位置的本地链接现可与「去复制」共用一个独立示例标签。出现弹窗拦截时沿用结账页内的只读示例。从地址栏直接打开本地示例网址的标签按新的演示会话处理。只展示虚构资料，不包含真实会话接口跳转，也不采集第三方登录凭据。未改实单、支付模块或原站业务。

- [Chrome 入口](../../../test-results/topup/example-link/chrome-link-731.png) · [新标签示例](../../../test-results/topup/example-link/chrome-mouse-sample.png) · [确认弹窗](../../../test-results/topup/example-link/chrome-review-731.png) · [受阻时的回退](../../../test-results/topup/example-link/webkit-blocked-sample.png)。
- [点击与键盘检查](../../../test-results/topup/example-link/target.log) 8 组通过。Chrome 的 731 × 785 窗口实测点击原批注位置 (289, 530)。WebKit 同尺寸下链接向上偏移约 14 像素，最初的固定坐标落在链接外，按实际元素中心复测通过。另有 390 × 844 触控、1440 × 900 键盘 Enter、320 × 680 新窗口受阻。均检查模拟复制后返回、手动粘贴、确认账号不自动下单，未读系统剪贴板或调用原站 API。触控为 Playwright 模拟。
- 生产构建回归在 [Chrome](../../../test-results/topup/example-link/chrome.log) 和 [WebKit](../../../test-results/topup/example-link/webkit.log) 分别跑三档套餐、两种支付方式、三种窗口宽度，共 36 组。含独立直达、重复打开、跨页隔离、离线、清空、验证、核对、模拟支付和订单结果。
- [前端单测](../../../test-results/topup/example-link/npm.log) 265 项通过，[构建](../../../test-results/topup/example-link/build.log) 和 [严格校验](../../../test-results/topup/example-link/validation.log) 通过。未接入任何真实外部账号、支付或发布流程。

## 2026-12-16 · 付款前核对账号和付款后客服交接（Q7–Q9）

本节覆盖本次调整。下方 Q1–Q6 的旧录屏、截图和补丁校验值仅保留作历史记录。当前 [中文结账](http://127.0.0.1:5173/topup/checkout/?lang=zh&plan=plus)、[英文结账](http://127.0.0.1:5173/topup/checkout/?lang=en&plan=plus) 和 [中文独立演示](http://127.0.0.1:5173/topup/demo/checkout/?plan=plus) 仍相互隔离。当前 5173 开发服务没有接入报价后端，实际订单入口不能收款。下方实单流程仅使用 5174 上的本机生产构建、临时测试用户、Go 后端和渠道替身，测试金额与演示价不同。

- [中文桌面录屏](../../../test-results/topup/account-review/zh-alipay-desktop.mp4) 约 49 秒。约第 18 秒核对邮箱、套餐和应付金额，约第 37 秒展示订单号与客服入口。
- [英文手机录屏](../../../test-results/topup/account-review/en-stripe-mobile.mp4) 约 49 秒。约第 16 秒核对 Pro 200，约第 38 秒打开客服弹窗。编码跳过一帧页面跳转时尺寸不一致的画面，流程中的交互均保留。两段视频共抽查 25 帧，[可播放性检查](../../../test-results/topup/account-review/verify-videos.log)通过。

### 客户与管理员分别能看到什么

- **客户**在有效报价下登录 CheapBuddy，按 [官网入口与说明](../../../test-results/topup/account-review/account-zh-1440.png) 复制本人想充值的邮箱。[确认弹窗](../../../test-results/topup/account-review/probe-chrome-zh-390-dialog.png) 显示完整目标邮箱、套餐与报价。确认后只在本页看到[本人已核对](../../../test-results/topup/account-review/review-zh-1440.png)，不能据此证明邮箱归属或会员状态。切换账号需要重新核对并确认须知。
- **付款确认后**显示[已支付，待客服处理](../../../test-results/topup/account-review/paid-zh-320.png)。[联系客服弹窗](../../../test-results/topup/account-review/support-zh-320.png) 提供可选中的订单号和微信咨询二维码。客户与客服另行确认目标账号，禁止传递登录会话、密码、令牌或验证码。网站不自动代登录、开通会员或派发工单。
- **管理员**可按单号在管理端订单接口核对付款人、套餐、币种、金额和状态。`user_email` 是 CheapBuddy 付款人资料。客户核对的 ChatGPT 邮箱仅在结账页暂存，订单与管理员均收不到。覆盖了列表和详情的后端处理函数，本次未新增管理端页面，未登录生产管理后台。
- **演示**使用 [本地示例地址](http://127.0.0.1:5173/topup/demo/checkout/?plan=plus#example) 与虚构资料。[模拟验证成功](../../../test-results/topup/account-review/probe-chrome-zh-390-demo-dialog.png) 后可回到结账页，示例只在本页生效。实际收款流程没有模拟完成状态。

### 验收项 38–42

| 范围 | 实测结果 |
| --- | --- |
| 38 直接打开与模拟复制 | [Chrome](../../../test-results/topup/account-review/demo-chrome.log) 与 [WebKit](../../../test-results/topup/account-review/demo-webkit.log) 各 18 组，三档、两渠道、1440 / 390 / 320 像素。额外检查独立窗口、受阻回退、示例 URL、复制粘贴、离线、刷新、超时、取消、失败重试、5 秒跳转和 8 秒处理。最终构建对三个演示页面及其引用的带哈希文件名复核一致。 |
| 39 输入边界 | [可购条件](../../../test-results/topup/account-review/probe.log) 和 [后端不可用](../../../test-results/topup/account-review/dev-state.log) 场景通过。未登录或没有报价时无输入框和下单按钮。已登录仅接受单个邮箱，空白、多地址、网址、对象、非邮箱文本及超长内容不能通过。测试只用虚构邮箱、页面粘贴事件和本地模拟服务，未读取系统剪贴板或真实 ChatGPT 账户。 |
| 40 核对与修改 | [英文手机弹窗](../../../test-results/topup/account-review/confirm-en-390.png) 与 [确认后摘要](../../../test-results/topup/account-review/review-en-390.png)。核对整段长邮箱、金额与套餐，实测关闭、Escape、返回修改、按键、触控、更换、重载和语言切换，均没有误下单。先核对再同意须知，建单失败或报价改变须重新核对。 |
| 41 提交与交接 | 浏览器检查请求、控制台、URL、历史状态、可见 Cookie、localStorage 和 sessionStorage 中没有测试邮箱标记。建单请求严格匹配六个允许字段。Go 路由单测另验额外邮箱、会话、令牌字段返回 400，不回显。主动查单、回调和重复通知保持订单与 API 业务隔离。[320 像素调整前](../../../test-results/topup/account-review/support-zh-320-before.png) 与 [调整后](../../../test-results/topup/account-review/support-zh-320.png) 对比确认，订单号单行、整段可选。 |
| 42 中英联调 | [Chrome](../../../test-results/topup/account-review/chrome-production.log) 与 [WebKit](../../../test-results/topup/account-review/webkit-production.log) 各 6 组选购和 4 组收银链路。覆盖微信客服入口、Pro 500 咨询、登录回跳、报价、两渠道、本单恢复、响应丢失、重复提交、取消与后端过期。此次 20 组联调与 36 组演示共 56 组，未重复计算补跑。 |

### 报价失败与恢复

一次 [WebKit 复测](../../../test-results/topup/account-review/webkit-missing-quote.log) 在并行进行截图检查时，英文 Pro 200 结账页未取得有效报价。页面隐藏了邮箱输入和下单入口。单独跑完整 WebKit 10 组通过。补充状态诊断后，[并行重现](../../../test-results/topup/account-review/parallel-verify.log) 捕获到本机报价请求 HTTP 429，购买按钮按预期消失，依赖按钮的脚本中止。该轮失败保留为诊断证据，不计入通过组数。报价接口有每个来源每分钟 60 次的上限，浏览器套件与多组额外截图共用本机地址。首次异常没有记录状态码，复现时触发限流的步骤也与首次略有差异。没有改变后端限流。限流窗口结束后，本地六个报价恢复，额外[复查 WebKit 四组结账](../../../test-results/topup/account-review/webkit-recheck.log)均通过。另在两个浏览器、两种语言分别模拟 HTTP 429 和恢复，[四组均确认](../../../test-results/topup/account-review/quote-recovery.log) 失败时不接受邮箱或订单，手动刷新取得报价后再要求登录。

### 自动化与边界

- [前端 265 项](../../../test-results/topup/account-review/npm.log) 全过，无跳过。[生产构建](../../../test-results/topup/account-review/build.log)、[严格校验](../../../test-results/topup/account-review/validation.log) 和 [后端补丁校验](../../../test-results/topup/account-review/patch-check.log) 通过。后端补丁基于 6e934d64，18 个路径可在基线上应用，与工作副本逐字节相同。本轮后端仅补测试，收款逻辑未变。
- [Go 定向测试](../../../test-results/topup/account-review/go.log) 8 项通过，两个可选项分别通过 [浏览器服务](../../../test-results/topup/account-review/fixture.log) 和 [PostgreSQL 17.12](../../../test-results/topup/account-review/pg-test.log) 独立运行。一次性本机 PostgreSQL 仅监听本地套接字，8 个标签竞争与 SQLite 重复提交各跑 5 轮，均只生成一笔订单。另通过 [竞态检查](../../../test-results/topup/account-review/go-race.log) 与 [go vet](../../../test-results/topup/account-review/go-vet.log)。
- 支付界面使用本地易支付链接、二维码示例和 Stripe 表单替身，Go 后端使用测试签名和本地网关。未连接真实商户、真实账号或生产库，未实付、发信、充值、推送或上线。复测方法见[接入说明](../../../topup/README.md)。

## 2026-12-16 · 复用收款模块与独立代充单（Q1–Q6）

[中文入口](http://127.0.0.1:5173/topup/?lang=zh) · [English](http://127.0.0.1:5173/topup/?lang=en) · [Pro 专区](http://127.0.0.1:5173/topup/pro/?lang=zh) · [本人订单](http://127.0.0.1:5173/topup/orders/?lang=zh) · [免登录演示](http://127.0.0.1:5173/topup/demo/) · [配置与复测](../../../topup/README.md)

**验收范围为本机代码、测试库和渠道替身。** 收款开关默认关闭。未接后端、缺少有效报价或支付渠道配置时保留套餐浏览、咨询与演示，无法收费。录屏中显示的是测试库的临时报价和本地测试账号，验证过程中没有外部收款、使用真实商户信息、发邮件、开通会员、推送代码或部署。

- [中文支付宝桌面流程](../../../test-results/topup/payment/zh-alipay-desktop.mp4)（1440 × 900，37.92 秒）从 Plus 选购、登录到打开本地易支付链接，演示本单收款码、签名回调、客服入口和刷新查单。
- [英文 Stripe 手机流程](../../../test-results/topup/payment/en-stripe-mobile.mp4)（780 × 1688，38.51 秒）从 Pro 200 选购、登录到本地 Stripe 表单、支付确认和订单详情。编码时略去一帧导航过渡中高度不一致的画面，未略去交互步骤。[可播放性检查](../../../test-results/topup/payment/verify-videos.log)通过。
- [中文报价](../../../test-results/topup/payment/plans-zh-1440.png) · [英文 Pro 专区](../../../test-results/topup/payment/pro-en-390.png) · [核对订单](../../../test-results/topup/payment/review-zh-1440.png) · [英文待付款](../../../test-results/topup/payment/pending-en-390.png) · [中文收款确认](../../../test-results/topup/payment/paid-zh-1440.png) · [英文收款确认](../../../test-results/topup/payment/paid-en-390.png)

### 验收项 33–37

| 验收项 | 本地验证结果 |
| --- | --- |
| 33 双语访客与咨询 | 从原站中英文导航进入选购、Pro、结账和订单。对比套餐、切换 Pro、显示报价、禁购、微信客服和登录回跳都已检查。Pro 500 仅可咨询，直接访问结账也不能购买。两种语言各检查了 320–1920 像素内的 23 种导航宽度。 |
| 34 服务器定价 | 仅允许 Plus、Pro 100 和 Pro 200。测试了总开关、代充开关、缺价、篡改金额、过期报价、无效套餐、币种、渠道、限额、缺少商户配置、未登录与非法字段。报价变化要求重新确认。实收模式不接受手机号或第三方会话资料。 |
| 35 本单与支付 | 使用与演示不同的测试报价、23 分钟期限，中文走人民币支付宝，英文走美元 Stripe。检查了断网、请求未到、响应丢失、重试、双标签重复下单、切换语言、刷新、取消、截止时间和后端确认过期。未核准关单时保留原单。易支付状态缺失或无法识别、Stripe 处理中或交易信息不符时，查付和取消都无法释放订单。修正前后见[失败复现](../../../test-results/topup/payment/incomplete-before.log)、[修正后](../../../test-results/topup/payment/incomplete-after.log)。 |
| 36 订单隔离 | 测试客户端使用本地用户，后端走实际 JWT 中间件、支付路由、SQLite、测试 Redis 与本机网关。验证签名无效、有效与重复回调、错误金额、商户与订单归属、原单恢复、本人列表和旧查单路径的访问限制。后台确认付款后保留 `PAID`，显示单号、已支付待客服处理及微信入口。钱包、站内订阅、兑换码和返利均不增加。 |
| 37 构建和回归 | 结果见下表。未连接生产后端或外部网关。Stripe.js 表单和支付宝打开、扫码过程仅在本地模拟，未覆盖真实商户配置、渠道外部跳转或实际到账。 |

### 最终回归证据

| 项目 | 结果 |
| --- | --- |
| 前端 | [npm test](../../../test-results/topup/payment/npm-final.log) 263 项通过，无失败或跳过。[生产构建](../../../test-results/topup/payment/build-final.log)通过。 |
| 后端 | [定向回归](../../../test-results/topup/payment/backend-final.jsonl)通过 304 项及 377 个子用例。[涉及的六个包](../../../test-results/topup/payment/backend-regression.jsonl)全量单测通过 10,159 项及 10,273 个子用例，12 项原有测试跳过，失败 0 项。与定向回归有重合，分开统计。浏览器测试服务另行运行。[详细计数和跳过项](../../../test-results/topup/payment/checks.json)。 |
| 并发与构建 | PostgreSQL 17.12 仅经本地 Unix 套接字访问，每轮建立和清理独立测试库。同一用户同一套餐 8 次并发请求和 SQLite 同标识 5 次并发提交（事务忙时沿用同一标识重试），最终均只有 1 单。[各 15 轮](../../../test-results/topup/payment/pg-test.log)、[竞态检测](../../../test-results/topup/payment/race.log)、[go vet](../../../test-results/topup/payment/vet.log) 和 [Go 服务构建](../../../test-results/topup/payment/go-build.log)通过。 |
| 双语页面 | 生产构建在 [Chrome](../../../test-results/topup/payment/chrome-production.log) 和 [WebKit](../../../test-results/topup/payment/webkit-production.log) 分别通过 6 组双语选购和 4 组下单全流程，共 20 组。浏览器外站访问已拦截。 |
| 离线演示 | [Chrome](../../../test-results/topup/payment/demo-final-chrome.log) 和 [WebKit](../../../test-results/topup/payment/demo-final-webkit.log) 分别通过 18 组，覆盖 3 档、2 种渠道、1440 / 390 / 320 三种宽度。保留虚构示例获取、复制粘贴、验证、失败重试、同单换渠道、2 小时截止、5 秒进入详情、8 秒模拟完成、刷新清空。 |
| 路由 | [开发与预览](../../../test-results/topup/payment/local-qa.log)、[原站静态服务](../../../test-results/topup/payment/static-final.log)均检查 7 个入口带或不带尾斜杠的访问。静态服务另检查 22 个引用资源。 |
| 交付 | [OpenSpec 严格校验](../../../test-results/topup/payment/openspec-final.log)和两仓库的差异格式检查通过。后端单独位于被主仓库忽略的 `sub2api-bridge/`。已导出 [18 个文件的补丁](../../../topup/backend/sub2api.patch)，以 `6e934d6401ceafca529fcfaad0863cace6320871` 为基线，[校验了应用、内容一致和反向检查](../../../test-results/topup/payment/patch-check.log)。 |

测试截图、日志和录像位于项目本地的 `test-results/topup/payment/`，该目录不纳入 Git。后续真实收款需要目标后端包含该变更，配置有效商户、回调和分币种报价并明确开启代充收款。没有配置时不会回退到演示价或钱包充值。渠道已经发出的链接受渠道自身有效期与取消规则限制。

以下记录保留各阶段的实现背景。旧版演示的本地链接已改到 `/topup/demo/`，早期记录里的历史路径和约束以本节及最新规格为准。

## 2026-12-16 · 充值账号改为分步模拟 Session

[本地结账入口](http://127.0.0.1:5173/topup/demo/checkout/?plan=plus) · [从套餐开始](http://127.0.0.1:5173/topup/demo/#plans) · [Pro 专区](http://127.0.0.1:5173/topup/demo/pro/)

原片 36–47 秒展示获取、全选复制、返回、粘贴和验证。根据用户的验收反馈移除了两处一键填入。新版本只模拟操作，使用内置的虚构 JSON，未从原片提取任何账号值或会话数据。打开示例时浏览器可能显示 `about:blank`，这是结账页在本机创建并填充的临时标签。浏览器阻止打开时，原页会显示同样的示例视图。

### 本次验收录像

- [桌面 Chrome](../../../test-results/topup/session/checkout-desktop.mp4)约 49 秒。第 8–22 秒可看到「去复制 → 全选 → 复制示例 → 返回结账页 → 粘贴 → 验证账号信息 → 确认充值」。后续为购买须知、付款、5 秒自动查看及模拟完成。[点击时间](../../../test-results/topup/session/desktop-final.log)
- [手机触控模拟](../../../test-results/topup/session/pro-retry-mobile.mp4)约 44 秒。第 5–17 秒可看到示例 Session 核对。随后使用 Pro 200 演示同单换渠道、失败重试、手动查看与 8 秒处理。[点击时间](../../../test-results/topup/session/mobile-final.log)
- 两段均为无声本机演示，临时光圈仅用于标记点击。已检查[播放与抽帧结果](../../../test-results/topup/session/check-video.log)。原先的录屏见下方历史记录。

### 逐项核对

| 操作 | 通过条件 | 本机证据 |
| --- | --- | --- |
| 进入结账 | 账号区在支付方式上方，默认微信，未复制前不可粘贴、不可验证 | [初始状态](../../../test-results/topup/session/final-review-1440.png) |
| 获取和复制 | 仅展示固定示例。可全选复制，未复制返回、取消或关闭不会填入。支持页内回退 | [资料页](../../../test-results/topup/session/final-sample-390.png) · [复制反馈](../../../test-results/topup/session/final-copied-390.png) |
| 返回后粘贴 | 不会自动填入。点击「粘贴」或在账号区用 Ctrl / ⌘ + V 显示示例后，才能点「验证账号信息」 | [待粘贴](../../../test-results/topup/session/final-before-paste-390.png) · [已粘贴](../../../test-results/topup/session/final-filled-390.png) |
| 验证后核对 | 验证中可清空中止。弹窗确认只核对账号和套餐，单独购买才建单。清空、重新填写、刷新后重走获取流程 | [验证中](../../../test-results/topup/session/final-validating-1440.png) · [窄屏确认](../../../test-results/topup/session/final-confirm-320.png) |
| 隔离 | 离线可完成，不读写系统剪贴板，不接收输入、文件或外部粘贴。两张结账页不共享复制进度，刷新会清空。原站业务和套餐配置无新增改动 | [Chrome](../../../test-results/topup/session/isolate-chrome.log) · [WebKit](../../../test-results/topup/session/isolate-webkit.log) · [原站回归](../../../test-results/topup/session/routes.log) |

### 测试与边界

- [严格校验](../../../test-results/topup/session/strict.log)、[专项 19 项](../../../test-results/topup/session/unit.log)、[全量 255 项](../../../test-results/topup/session/test.log)和[生产构建](../../../test-results/topup/session/build.log)均通过。原站主包 500.93 kB 的既有体积提示保留。
- 在 [Chrome](../../../test-results/topup/session/chrome-build.log) 与 [WebKit](../../../test-results/topup/session/webkit-build.log) 对 1440、390、320 像素和三档两种支付方式交叉测试，共 36 组完整流程。另跑[直接成功 12 组](../../../test-results/topup/session/direct-build.log)、[连击 18 组](../../../test-results/topup/session/repeat-build.log)、[键盘](../../../test-results/topup/session/keyboard-build.log)、[触控模拟](../../../test-results/topup/session/touch-build.log)。本地开发地址另跑 [Chrome](../../../test-results/topup/session/chrome-dev.log) 与 [WebKit](../../../test-results/topup/session/webkit-dev.log) 各 3 组。
- [三页布局 300 组](../../../test-results/topup/session/layout-build.log)和[结账 13 种状态 650 组](../../../test-results/topup/session/state_layout-build.log)通过。另测[按钮悬停](../../../test-results/topup/session/pointer-build.log)、[选购和咨询](../../../test-results/topup/session/selection-build.log)、[待支付和重试](../../../test-results/topup/session/pending-build.log)、[详情与刷新](../../../test-results/topup/session/detail-build.log)。
- [真实计时](../../../test-results/topup/session/live_timing-build.log)显示桌面 Chrome 与窄屏 WebKit 分别在 5001 和 5002 毫秒后自动进入详情，随后分别在 8002 和 8001 毫秒完成处理。另测[手动查看](../../../test-results/topup/session/shots-build.log)，用可控时钟模拟 2 小时边界。
- 全程在本地完成。手机使用浏览器触控模拟，未在实体手机上测试。没有访问真实 Session、收款、开通订阅、发送通知邮件或发布。

下方为历史记录，示例账号操作以上方流程为准。


## 2026-12-16 · 仅补齐充值流程

沿用用户确认的演示价格。支付成功后可立即查看订单，等待 5 秒会自动进入详情。默认使用微信，待支付时可以在同一笔订单里更换渠道。本轮只调整独立订阅内页的充值流程。测试均在本机运行，未登录真实账号，未实际扣款、开通、发信或发布。

参考用户提供的录屏第 24–62 秒，按[改版前的逐段对照](../../../test-results/topup/flow/comparison/report.md)补齐操作，保留内置示例和购买须知。原片 24.6 秒选中的是「自助充值」，旁边的「代充」标签没有展开。现版从「订阅代充」进入，模拟视频中实际展示的自助下单路径。

### 验收入口

- [套餐选择](http://127.0.0.1:5173/topup/demo/#plans) · [Plus 结账](http://127.0.0.1:5173/topup/demo/checkout/?plan=plus) · [Pro 专区](http://127.0.0.1:5173/topup/demo/pro/)
- [桌面实测录像](../../../test-results/topup/recharge/checkout-desktop.mp4)展示默认 Plus、微信切换至支付宝、预览示例、核对、购买须知、待支付、收起和继续、模拟成功及 5 秒倒数自动进入详情。1440 × 900，约 42.8 秒。
- [手机实测录像](../../../test-results/topup/recharge/pro-retry-mobile.mp4)展示 Pro 200 待支付时由微信切换至支付宝、模拟失败、同单重试、手动提前查看订单和完成通知。Chrome 触控模拟，780 × 1688，约 36.9 秒。
- 录像只包含本地测试界面和临时点击光圈，均无声。已用 AVFoundation 校验可播放性并抽帧复核。见[视频检查](../../../test-results/topup/recharge/check-video.log)。

### 按录屏核对

| 原片时段 | 现版操作及差异 | 本机证据 |
| --- | --- | --- |
| 24–30 秒 | 初始 Plus 已选，直接显示本地合计和购买按钮。首页保留四档切换和 Pro 500 仅咨询。 | [选择检查](../../../test-results/topup/recharge/selection-build.log) |
| 31–47 秒 | 账号区在支付方式上方，默认微信，可切换支付宝。预览和填入只提供虚构示例，空态禁止验证，等待时可清空中止，先看到成功再核对。 | [示例](../../../test-results/topup/recharge/final-sample-1440.png) · [验证中](../../../test-results/topup/recharge/final-validating-390.png) |
| 47–53 秒 | 核对充值账号、产品、周期、已有会员提示和账单。确认后回结账，同意须知并另点立即购买才建单。 | [桌面确认](../../../test-results/topup/recharge/final-confirm-1440.png) · [短屏确认](../../../test-results/topup/recharge/final-confirm-320.png) |
| 53–55 秒 | 等待支付展示编号、下单时间、数量、费用和客服。准备完成后显示模拟扫码，可收起或继续，切换渠道后刷新示意图并保留原单和支付期限。支持选中单号手动复制，页面不读写剪贴板。客服微信单独打开，不传订单。 | [准备](../../../test-results/topup/recharge/final-preparing-1440.png) · [收银](../../../test-results/topup/recharge/final-cashier-390.png) · [恢复与帮助](../../../test-results/topup/recharge/pending-build.log) |
| 55–62 秒 | 付款成功后可手动立即查看或等待 5 秒自动进入本单详情，显示下单及支付时间、最终渠道、沙漏与进度。8 秒后显示模拟完成状态与通知预览。地址仅有 #order 视图标记，刷新或直接打开不能复原订单。 | [进度](../../../test-results/topup/recharge/final-processing-1440.png) · [通知预览](../../../test-results/topup/recharge/final-receipt-390.png) |

原片无法确定是否会自动跳转，也没有演示待支付时换渠道。这两项按[用户确认的 Q8 和 Q9](input/decisions.md)实现。可查看[切换准备](../../../test-results/topup/recharge/chrome-switching.png)、[5 秒倒数](../../../test-results/topup/recharge/webkit-auto-countdown.png)、[自动进入详情](../../../test-results/topup/recharge/chrome-auto-processing.png)和[完成状态](../../../test-results/topup/recharge/webkit-auto-complete.png)。

### 测试范围与结果

- [专项单测](../../../test-results/topup/recharge/unit.log) 16 项，[全量测试](../../../test-results/topup/recharge/test.log) 252 项通过。OpenSpec [严格校验](../../../test-results/topup/recharge/strict.log)和 [生产构建](../../../test-results/topup/recharge/build.log)通过。原站主包 500.93 kB 触发原有体积提示。
- [Chrome](../../../test-results/topup/recharge/chrome-build.log) 和 [WebKit](../../../test-results/topup/recharge/webkit-build.log) 各在 1440、390、320 像素下执行三档两渠道，共 36 组。离线核对、确认和模拟支付期间要求零请求，检测表单类型、剪贴板、存储、错误、刷新、重复操作、连续换渠道、切换后失败重试、取消、重下单、到期、后台恢复与通知。另用开发服务器跑了 [Chrome](../../../test-results/topup/recharge/chrome-dev.log) 与 [WebKit](../../../test-results/topup/recharge/webkit-dev.log) 各三组快速检查。另测[直接成功与返回](../../../test-results/topup/recharge/direct-build.log) 12 组。
- 通过[三页面 300 组](../../../test-results/topup/recharge/layout-build.log)及[结账九个状态 450 组](../../../test-results/topup/recharge/state_layout-build.log)布局检查。复测了短屏确认窗口、操作按钮与进度标题。发现确认按钮底边悬停可引起 2 像素往复位移，保留高亮并取消结账页按钮位移。两种动效偏好下各连续测量 22 帧，见[复测](../../../test-results/topup/recharge/pointer-build.log)。另查[双击](../../../test-results/topup/recharge/repeat-build.log)、[纯键盘](../../../test-results/topup/recharge/keyboard-build.log)和[触控模拟](../../../test-results/topup/recharge/touch-build.log)。手机测试使用模拟视口，未使用物理设备。
- 用可控时钟检查 2 小时边界。用真实时钟记录成功后依次出现 5、4、3、2、1，桌面 Chrome 与移动视口 WebKit 均在 5001 毫秒后自动进入详情，随后各用 8000 毫秒完成演示。见[自动进入计时](../../../test-results/topup/recharge/live_timing-build.log)。手动进入时，1440、390、320 像素分别测得处理状态持续 8000、7997、8000 毫秒。见[计时](../../../test-results/topup/recharge/shots-build.log)。已检查[直访视图标记与刷新清空](../../../test-results/topup/recharge/detail-build.log)。
- [原站回归](../../../test-results/topup/recharge/routes-dev.log)覆盖原首页导航、语言、旧支付结果路由及三内页直访。三档演示价为 ¥179、¥879、¥1,569，两渠道手续费均 ¥0。Pro 500 不可进入收银。对比本轮开始时的校验值，套餐文件和原站已有的导航、样式及构建配置均未发生变化。

以下保留历史验收记录，当前行为以上方最新记录为准。

## 2026-12-16 · 录屏复核后的订阅代充流程

本轮以用户复核后确认的流程和 Q6、Q7 为准。演示不要求手机号。选套餐、确认示例账号、提交订单、模拟付款、模拟充值是可单独核对的步骤。测试基于本机开发服务和构建产物，未发布。

### 直接查看

- [套餐介绍](http://127.0.0.1:5173/topup/demo/#plans) · [Pro 专区](http://127.0.0.1:5173/topup/demo/pro/) · [Pro 200 结账](http://127.0.0.1:5173/topup/demo/checkout/?plan=pro200)
- [桌面录屏](../../../test-results/topup/flow/checkout-desktop.mp4)展示从 Plus 切换到 Pro 200、右栏合计、选择微信、填入示例、弹窗确认、阅读须知、下单、收起和恢复扫码、付款成功、查看本单及 8 秒充值过程。1440 × 900，约 40 秒。
- [手机录屏](../../../test-results/topup/flow/pro-retry-mobile.mp4)展示 Pro 专区选购、支付宝模拟失败、同单重试成功、进度及通知预览。Chrome 触控模拟 390 × 844，成片 780 × 1688，约 33 秒。
- 两段视频只录本地测试页，点击光圈只在录制时使用，不含原录屏画面、登录资料或真实付款码。用本机 AVFoundation 检查播放并分别抽取 9 和 8 帧检查。视频无声。见 `check-video.log`。

### 对照原录屏

| 时间 | 已实现和验证的操作 |
| --- | --- |
| 25–30 秒 | 点击套餐正文或按钮更新所选档位和合计。桌面右侧显示账单，手机在所选套餐下方购买。Pro 500 只显示咨询，未定价且无购买链接。 |
| 31–47 秒 | 选择支付宝或微信，手续费 ¥0。「填入示例」只显示虚构账号，点「验证账号信息」打开弹窗。无文本框、手机号、外部登录、真实会话或粘贴入口。 |
| 48–53 秒 | 核对邮箱、套餐、渠道、月价、手续费及合计。关闭、返回修改和 Escape 均不确认。「确认充值」回到结账页后仍未建单。须知默认未勾选，勾选后再次点击「立即购买」才生成编号。 |
| 53–55 秒 | 订单明细、2 小时倒计时、模拟扫码图。收起或同单重试不延长时间，超时后关闭支付并提示重新下单。 |
| 55–62 秒 | 「模拟支付成功」后点「查看订单」进入本单详情。先显示「充值处理中」和进度，8 秒后更新为「模拟充值完成」并显示通知预览。只显示本单，不外发邮件。 |

### 测试结果

复现步骤见[模块说明](../../../topup/README.md)。日志、截图和录屏均保存在项目的 `test-results/topup/flow/`，该目录按仓库已有规则仅留本机。

| 检查 | 结果 | 本机记录 |
| --- | --- | --- |
| 规格、代码与构建 | 严格校验通过，12 条要求、31 个场景。专项 13 项、全量 249 项均通过。Vite 成功生成三页。原站 JS 500.93 kB 的分包提示仍在。 | `spec.log`、`unit.log`、`full-test.log`、`build.log` |
| 开发环境 | Chrome、WebKit 各 3 组完整开发页检查通过。桌面 Chrome 另打开三页，确认 Pro 200 对应 ¥1,569 及 ¥0 手续费。 | `chrome-dev.log`、`webkit-dev.log` |
| 构建版 | Chrome 与 WebKit × 1440、390、320 像素 × 三档有价套餐 × 两渠道，36 组全部通过。覆盖整卡、按钮、Pro 专区、其他选择、常见问题、说明、咨询与禁止对 Pro 500 下单。覆盖清空、修改、换渠道、须知校验、失败后同单重试、取消后重新下单或重选、付款后查看订单与通知。另有 12 组直接成功路径通过。 | `chrome-build.log`、`webkit-build.log`、`direct-build.log` |
| 时间与刷新 | 用受控时钟检查等待、收起扫码、支付失败三个状态的 2 小时到期。覆盖后台恢复、到期瞬间点付款、付款成功后不再过期，以及弹窗、待支付、失败、取消、已付款、处理中、完成和到期后的刷新清空。单测检查截止前 1 毫秒和 7999、8000 毫秒临界值。真实时钟下三个宽度实测进度可见约 8 秒。 | `unit.log`、`chrome-build.log`、`webkit-build.log`、`shots-build.log` |
| 键盘、触控和重复点击 | 两种浏览器分别在 9 种宽度双击操作，18 组通过。纯键盘从介绍页经 Pro 专区到通知并返回。模拟 Pixel 5 和 iPhone 13 触控通过。曾复现 Android 快速点击同一位置误触发双击保护，现将填入与验证分成独立按钮，已重测。 | `repeat-build.log`、`keyboard-build.log`、`touch-build.log` |
| 页面布局 | 修正卡片装饰越界。两浏览器 × 三页 × 50 种宽度（320 至 1920 像素）共 300 次检查通过，留存 48 张流程截图。第一次并行静态测试资源未完整加载，增加本机测试服务器连接队列后复测布局与截图通过。 | `layout-build.log`、`shots-build.log`、`final-*.png` |
| 原站与数据隔离 | 原站首页、语言、静态路径、支付结果路由及 8 种宽度的导航往返通过。构建依赖检查确认原站与代充内页互不导入业务模块。原站入口、样式、Vite 配置的差异摘要与本轮开始时一致。只允许本机静态请求，离线完成下单、重试和查看通知。未检测到剪贴板访问、业务请求、Cookie 或本地及会话存储写入。 | `routes.log`、`unit.log`、`topup/verify.py` |

手机检查使用浏览器设备模拟。未做实体手机、真实支付、第三方登录、会员开通、邮件投递或线上部署。2 小时到期用浏览器测试时钟推进，8 秒过程另用真实时钟测试。

---

## 2026-12-16 · 早期版本记录（已由上方流程取代）

此处保留当时的测试依据。旧版手机号、确认下单和详情弹窗已移除。

- `openspec validate add-subscription-topup --strict` 通过，覆盖 11 条要求、26 个场景。
- 专项 `node --test src/subscription-topup.test.js` 通过 10 项。全量 `npm test` 通过 246 项，无失败、取消或跳过。包含目录资格、拒绝重复参数、示例账号校验、订单数据、状态转换和三页构建依赖隔离。
- `npm run build` 成功输出 `dist/topup/index.html`、`dist/topup/pro/index.html` 和 `dist/topup/checkout/index.html`。三个页面专属 JS 文件分别为 10.14、7.54 和 14.93 kB，未计共享代码。原站主包 500.93 kB，Vite 仍提示超过 500 kB。
- `git diff --check` 通过。与本轮开始时相比，原站 `src/main.jsx` 和 `src/styles.css` 的差异摘要一致。保留此前的导航链接和适配，新增的 Pro 构建入口及目录地址规则限于代充内页。未修改账户、余额、真实支付、回调、语言业务和静态服务器，未增加运行依赖。

### 浏览器检查

复现命令见[模块说明](../../../topup/README.md)。本轮日志、截图和辅助脚本存放在项目的 `test-results/topup/pro/`，仅作本地证据。浏览器测试的目标均为回环地址。

| 检查 | 范围与结果 | 本机记录 |
| --- | --- | --- |
| 开发入口 | 5173 开发服务，Chrome 与 WebKit 各跑 3 组快速流程。三个内页均能加载，Pro 和结账也验证了无末尾斜杠的地址。 | `chrome-dev.log`、`webkit-dev.log` |
| 介绍页和 Pro 专区 | 检查四档按钮默认及悬停、焦点色，选购合计及重选，四个其他选择，注册外链、使用指引及咨询，三档 Pro 联动、对比表、四类人群、流程、两页问答与订单说明。Pro 500 仅显示咨询。微信联系图与首页原图 SHA-256 一致，手动拼接 Pro 500 和伪造金额、成功参数不能付款。 | `first-intro.log`、`first-pro.log`、`chrome-build.log`、`webkit-build.log` |
| 完整结账 | 构建版运行两次 `topup/verify.py --full`，Chrome 和 WebKit 各 18 组。按 1440、390、320 像素组合三档有价套餐与两渠道，36 组全通过。覆盖错误和空号码、未验证账号、未勾须知、返回修改及换渠道、弹窗关闭、确认后创建、等待支付、收起与展开示意图、失败同单重试、成功详情与通知预览、刷新清空、取消后重下单及失败后取消重选。每次核对演示价和手续费 ¥0。 | `chrome-build.log`、`webkit-build.log` |
| 直接成功 | 从介绍页选择 Plus、从 Pro 专区分别选择 Pro 100 与 Pro 200，两种浏览器各跑两种渠道，12 组均可直接成功、查收本单和返回。 | `direct-build.log` |
| 防重复操作 | 两种浏览器分别在 320、390、768、851、1024、1280、1366、1440、1920 像素下双击核对、确认下单、重试，18 组均停留在目标步骤。 | `repeat-build.log` |
| 触控与键盘 | Chrome 模拟 Pixel 5、WebKit 模拟 iPhone 13 触屏选购、咨询、失败重试和订单详情通过。两种浏览器纯键盘操作从介绍页进入 Pro 专区、切换、打开与关闭咨询、结账、重试、查看详情通过。 | `touch-build.log`、`keyboard-build.log` |
| 响应式与视觉 | 修正倾斜标题、价格及小屏标签的局部越界。两种浏览器分别检查三页各 46 种宽度（320 至 1920 像素），276 次检查无布局异常。三种屏宽下共留存 39 张截图，人工抽查介绍、Pro 及咨询档、移动表单、确认弹窗、收银和详情。 | `layout-build.log`、`shots-build.log`、`final-*.png` |
| 原站兼容 | 使用项目现有 `scripts/start.mjs` 在隔离进程内仅监听本机临时端口。三个内页目录、显式 index、无斜杠与带参访问通过，原首页和支付结果路由仍返回同一首页文档。两浏览器检查 8 个宽度的原站导航、手机进 Pro 后返回保留语言、桌面进结账后返回套餐锚点。 | `routes.py`、`routes.log` |
| 数据边界 | 代充流程只允许本机静态资源。账单确认前将测试上下文离线，仍能模拟下单、失败重试、成功和查看本单。未发现接口请求、示例手机号出现在结果或地址中、浏览器本地存储或 Cookie 写入。 | `topup/verify.py`、`chrome-build.log`、`webkit-build.log`、`node.log` |

### 录屏复核

录制范围只含本地构建页，点击处的光圈为录制时的临时标记。第一次录制在手机右侧留白且裁切底部，改用实际浏览器视口重录。两份最终 MP4 均已由本机 AVFoundation 解码，各抽取 6 帧核查，可见首屏、弹窗、收银、结果和通知预览。录屏均无声音。

- [桌面端选购与微信模拟支付](../../../test-results/topup/pro/checkout-desktop.mp4)（1440 × 900，约 28 秒）。切换 Plus 与 Pro 200、查看合计、阅读须知、确认下单、直接成功和查收本单。
- [手机端 Pro 专区与支付宝模拟重试](../../../test-results/topup/pro/pro-retry-mobile.mp4)（780 × 1688，约 21 秒）。切换 Pro 200、确认下单、失败、同单重试和成功通知预览。使用 Chrome 模拟 390 × 844 触控视口，像素比为 2。
- 编码及播放检查见 `desktop-final.log`、`mobile-final.log`、`check-video.log`。录制时验证账单、订单号、通知和无外部请求。未使用用户原视频的画面、订单或个人信息。

### 验证边界

仅测试本机和模拟设备，未使用实体手机。公开的微信联系图只检查加载和显示，未扫码或联系。没有读取真实账号、发邮件、付款、开通、修改钱包、推送或部署。演示价格与支付方式来自用户确认。档位说明参考 [OpenAI Pro 档位说明](https://help.openai.com/en/articles/9793128-about-chatgpt-pro-tiers) 和 [官方订阅对比](https://chatgpt.com/pricing/)，实际可用能力随官方调整。

---

## 2026-12-15 · 历史记录

### 结果

- `openspec validate add-subscription-topup --strict` 通过。含四档套餐、海报改版和双击回归，共 8 条要求、19 个场景。
- `npm test` 通过 244 项，无失败、跳过或取消。包含 8 项订阅代充测试，覆盖目录及金额、咨询限制、参数、输入校验、数据最小化、状态转换、取消与依赖隔离。
- `npm run build` 成功，输出 `dist/topup/index.html` 和 `dist/topup/checkout/index.html`。原站主包约 501 kB，Vite 保留超过 500 kB 的体积提示。使用原始入口和 HEAD 源码在内存中重建的基线主包约 692 kB。新内页不加载原站主包。
- 首页组件仅增加一行普通链接，原有导航样式作宽度适配，Vite 新增两个构建入口及只匹配这两个目录的开发访问规则。未改动原有账户、API、钱包、价格计算、支付、回调、语言方法与静态服务器，未新增运行依赖。

### 四档改版后的测试

可复现命令见 [模块说明](../../../topup/README.md)。下列日志、复现脚本与截图位于项目内的 `test-results/topup/redesign/`，仅作本地测试证据。

| 检查 | 结果 | 本地证据 |
| --- | --- | --- |
| 完整流程 | 修复后在本地构建产物运行两次 `topup/verify.py --full`，Chrome、WebKit 各 18 组。1440、390、320 像素分别组合 Plus、Pro 100、Pro 200 和支付宝、微信支付。36 组全部通过，包括未填或错误号码、未勾须知、双击提交、失败后双击重试、同一订单成功、刷新清空、主动取消、重新下单、失败后取消和重选。另在开发服务每种浏览器各跑 3 组。 | `chrome-build.log`、`webkit-build.log`、`chrome-dev.log`、`webkit-dev.log` |
| 主图和卡面 | 主图 270.51 kB、支付卡面 211.30 kB，使用本地 WebP，构建包含两个 HTML 入口及这两张图片。核对了卡片名称、价格、首屏和手机截图。 | `build.log`、`chrome-intro-1440.png`、`webkit-intro-390.png`、`desktop-review.png`、`mobile-review.png` |
| 响应式布局 | Chrome 和 WebKit 各检查 32 个宽度，范围从 320 至 1920 像素。介绍页与 Pro 200 核对页合计 128 次。已修正斜体价格与标题超出内部内容框 3 至 5 像素的问题，复测无溢出。 | `layout.py`、`layout-build.log` |
| 介绍页和 Pro 500 | 四、二、一列分别检查，颜色依次为绿、蓝、紫、金。鼠标、键盘和模拟触控打开联系弹窗，可用关闭按钮或 Escape 返回。联系图片加载通过，构建产物与首页源文件哈希一致。直接打开咨询套餐、无效与重复参数链接都没有下单控件。 | `chrome-gold.png`、`webkit-wechat-contact.png`、`touch-build.log`、`chrome-direct-pro500.png` |
| 双击误触 | 初测同一双击的第二次点击可能落在新出现的失败按钮上。WebKit 在 1280、1366、1440 像素，Chrome 在 1024 像素复现。修复后 2 种浏览器各 6 个宽度均停在收银步骤。两种浏览器分别验证三档各两渠道双击提交、直接支付成功与返回介绍页，共 12 组。 | `double-click-reproduction.log`、`double-click-after.log`、`direct-build.log` |
| 导航和触控 | 检查首页导航及原有语言保留。Chrome 键盘完成问答、下单、须知和支付。WebKit 模拟 iPhone 13、Chrome 模拟 Pixel 5，均完成 Pro 500 咨询和 Pro 200 微信模拟支付、返回选购。 | `navigation.log`、`touch-build.log`、`webkit-touch.png` |
| 数据隔离 | 独立上下文阻断外部及原业务请求，支付步骤断网仍可走通。三次额外检查中业务请求与页面异常均为零。主站入口、导航样式和构建配置相对本轮开始时的差异未变化。 | `extended-build.log`、`node.log` |

仅验证联系图与首页公开资源一致并能加载。未扫描二维码、添加联系人、发送消息或验证客服响应。测试使用本机浏览器及设备模拟，未在实体手机或生产环境执行。

### 首版三档的历史检查

| 验收 | 操作与实际结果 |
| --- | --- |
| 独立内页 | 在开发服务和构建静态服务验证 `/topup/`、`/topup/checkout/`，有无尾斜线均能直达。检查首页、文档、博客和原支付回调路径能返回页面，静态服务缺失资源和未挂载 API 仍返回 404。 |
| 套餐选择 | 三个按钮分别带入 Plus ¥179、Pro 100 ¥879、Pro 200 ¥1,569。直达默认 Plus，未知或重复标识不能下单，篡改金额或结果参数不影响演示。流程、问答、重选入口可用。 |
| 选择按钮 | Chrome 与 WebKit 分别在开发页和构建页检查。默认与悬停卡片正文时三个按钮均为深色。悬停按钮时依次显示薄荷绿、蓝、紫，其他按钮保持深色。移出即恢复。按钮下边缘悬停时位置稳定。Chrome 用 Tab、本机 WebKit 用 Option+Tab 验证链接焦点、同色焦点圈和失焦恢复。复测 1440、390、320 像素宽的选购和模拟收银，另用 iPhone 13 与 Pixel 5 触控模拟复测，均通过。 |
| 表单校验 | 未填或格式错误、未确认须知均被拦截。焦点落到对应控件，购买须知支持打开、关闭和 Escape。选择示例和渠道后进入收银台。 |
| 模拟收银 | 支付宝、微信支付两种演示均覆盖成功、失败、重试和取消。订单号在重试时保持，取消后重新下单或刷新回到空白表单。成功不含再次支付入口。 |
| 独立运行 | Chrome 和 WebKit 运行 `python3 topup/verify.py` 及 `--browser webkit`，分别针对开发和构建产物测试。禁止外部网络及原业务请求，加载后断网仍能提交、模拟失败重试并完成。完整流程另查网络、控制台、结果、地址及浏览器存储，未发现示例输入外传或持久化。 |
| 设备与交互 | 介绍页检查 320 至 1440 像素的 12 个宽度。复测平板导航、手机菜单和英文首页偏好保留。Chrome 键盘操作完成问答、选择、须知和付款。WebKit 模拟 iPhone 13、Chrome 模拟 Pixel 5 触控通过。修复并回归了返回套餐锚点定位和小屏支付结果遮挡。 |

### 证据和边界

- 按钮补充验收的本机截图为 `test-results/topup/buttons-{default,plus,pro100,pro200,keyboard}.png`。同目录 `hover-*.log` 记录浏览器检查、243 项单测和构建结果。
- 本机截图及日志在项目 `test-results/topup/`，包括 `intro-1440.png`、`intro-390.png`、`desktop-review.png`、`mobile-review.png`、`webkit-touch.png`、`mobile-success.png`、`node-tests.log`、`build.log` 和 `production.log`。复测步骤见 [模块说明](../../../topup/README.md)。
- 仅在本机浏览器和移动设备模拟环境执行，未使用实体手机。未接入真实支付、开通或原站后端，未部署、推送。
