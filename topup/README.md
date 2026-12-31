# CheapBuddy 订阅代充

在 CheapBuddy 根目录安装依赖并运行 `npm run dev -- --host 127.0.0.1`。以下链接使用默认端口 5173。访客可比较套餐，结账和订单使用 CheapBuddy 登录。独立演示可离线体验，无需登录。

| 页面 | 中文 | English |
| --- | --- | --- |
| 订阅代充 | [全部套餐](http://127.0.0.1:5173/topup/?lang=zh) | [Plans](http://127.0.0.1:5173/topup/?lang=en) |
| 四档权益 | [权益对比](http://127.0.0.1:5173/topup/?lang=zh#compare) | [Compare all plans](http://127.0.0.1:5173/topup/?lang=en#compare) |
| 核对 Plus 订单 | [人民币 / 支付宝](http://127.0.0.1:5173/topup/checkout/?lang=zh&plan=plus) | [USD / Stripe](http://127.0.0.1:5173/topup/checkout/?lang=en&plan=plus) |
| 核对 Pro 500 订单 | [人民币 / 支付宝](http://127.0.0.1:5173/topup/checkout/?lang=zh&plan=pro500) | [USD / Stripe](http://127.0.0.1:5173/topup/checkout/?lang=en&plan=pro500) |
| 本人订单 | [代充订单](http://127.0.0.1:5173/topup/orders/?lang=zh) | [My orders](http://127.0.0.1:5173/topup/orders/?lang=en) |

**默认关闭实际收款。** 当服务未连接、收款开关关闭或没有该币种的有效报价时，选购页仍支持比较套餐和咨询客服。正式页面不展示演示入口，可通过[独立演示地址](http://127.0.0.1:5173/topup/demo/)直接访问。四档使用同一收款和超管手动办理流程，演示金额不会补作后端报价。

## 接入方式

正式选购、结账和订单页与首页共用导航栏和页脚。套餐、权益对比、办理流程、常见问题和代充订单入口位于页面内容区。切换语言时保留所选套餐或订单，不改变首页语言偏好。

生产构建默认仅展示套餐和咨询。此时结账与订单链接展示未开放提示，前端不会请求代充报价或创建订单。后端就绪后，需在构建时设置 `VITE_CHEAPBUDDY_TOPUP_ENABLED=true` 才能启用订单页面和报价，实际收款仍由服务端开关控制。开发服务器保留本地联调流程。

控制台单点登录单独使用 `VITE_CHEAPBUDDY_CONSOLE_SSO_ENABLED=true`，默认沿用官网原有登录。

- 四档共用一个选购页。旧 `/topup/pro/` 地址在原标签页定位至选购页，保留语言和可识别的锚点。独立演示保留原 Pro 专区。对比表的模型和设备条件见 [Astra 发布说明](https://openai.com/index/introducing-gpt-6-3-astra/)、[Skydive 帮助](https://help.openai.com/en/articles/20001745-using-skydive-on-your-mac) 与 [Pro 档位说明](https://help.openai.com/en/articles/9793128-about-chatgpt-pro-tiers)。

- 前端 `live/` 负责双语选购、核对订单、收银和本人订单。复用主站 `src/api.js` 的请求、身份与查单能力，登录回跳只接受白名单内页。支付方式由服务器报价决定，已创建订单的币种、渠道、金额、单号和期限保持不变。改界面语言仅改变文案。
- 后端在独立 Git 仓库 `sub2api-bridge/`。[后端与 Vue 控制台累计补丁](backend/sub2api.patch)以 CheapBuddy 的 Sub2API 生产提交 `cd8a01caa9098d63dd55ff97e136435a804f54f2` 为基线。它包含人工直充、控制台和[异次元自动采购](#异次元自动采购)，复用原有收款和查付。两种订单都使用 `chatgpt_topup`，不增加 API 余额、开通站内套餐或发放返利。
- 主仓库忽略该子目录。在上述基线的干净副本中检查后应用一次。旧版补丁已应用的工作区请单独保留，避免叠加补丁。迁移依次为 254（加密目标、办理进度和通知）、255（站外全额退款凭据）、256（采购及加密交付）。先备份并核对已运行的迁移，尤其是用旧补丁做过测试的数据库。

```sh
git -C sub2api-bridge rev-parse HEAD
git -C sub2api-bridge apply --check --whitespace=error "$PWD/topup/backend/sub2api.patch"
git -C sub2api-bridge apply "$PWD/topup/backend/sub2api.patch"
```

Vite 将 `/api/` 转到 `SUB2API_URL`，默认是 `http://127.0.0.1:8080`。静态 `npm start` 本身不提供后端，需要同源 `/api/v1` 反向代理，或构建时设置 `VITE_API_BASE_URL`。下单返回地址由原模块核对来源，服务端固定回到 `/topup/orders/`。保持站点原始 Host 和来源信息。收银页需允许按需加载 Stripe.js 和 Stripe 托管表单。

### 用户控制台和登录互通

普通用户登录后，在控制台侧栏「我的订单」下方点击「订阅代充」或「代充订单」。页面跟随控制台语言，在当前标签打开主站。点击「返回控制台」可回到仪表盘。个人代充列表和进度按当前登录人过滤。仅指定的 CheapBuddy 超管可在「订单管理」下核对已付款的目标邮箱并登记办理进度。

- 主站 `cheapbuddy.cc`、`www.cheapbuddy.cc` 和 `console.cheapbuddy.cc` 需使用 HTTPS，连接相同的用户服务、JWT 校验配置和 Redis。控制台反向代理保留请求 Host、Origin、客户端地址和 User-Agent，放行相同路径的预检。主站的 `connect-src` 需允许 `https://console.cheapbuddy.cc`。请勿在网关或调试日志中记录认证头、Cookie、验证摘要或接口响应。
- 后端 `CHEAPBUDDY_CONSOLE_SSO_ENABLED=true` 才注册控制台域的 `POST /api/v1/auth/console-session/{link,resume,logout}`。关闭时继续使用两站各自的登录流程。登录开关和收款开关相互独立。测试用的 `VITE_CHEAPBUDDY_SSO_LOCAL` 不用于正式构建。
- 完成原登录验证后，用同一普通账号的有效登录和刷新凭据建立关联。服务端签发仅限控制台域的 `__Host-` Cookie，设置 `Secure`、`HttpOnly` 和 `SameSite=Strict`。浏览器经限定来源的接口恢复登录，跳转链接只携带语言、视图和必要的订单参数。管理员和未完成验证的登录不能通过关联获得权限。过期或缺少刷新凭据的旧登录可能需先按原流程重新登录一次。
- 两端账号不同时先选择账号。切换失败会停留在核对弹窗，可以重试。主动退出撤销当前浏览器关联的普通会话，其他设备和管理员不联动。已打开的页面在前台每 8 秒核验一次，切回时也核验。断网时先退出本机，恢复网络或下次访问退出端时重试撤销，服务端收到退出请求前其他已登录页面可能仍然有效。
- 主站 [登录模块](../src/customer-session.js) 和独立控制台 `frontend/src/utils/customer-session.js` 共用相同实现。更新后用 `cmp src/customer-session.js sub2api-bridge/frontend/src/utils/customer-session.js` 核对，并重建补丁。

### 后端报价与开关

| 变量 | 约定 |
| --- | --- |
| `CHEAPBUDDY_TOPUP_ENABLED` | 仅字面值 `true` 开启收款，默认关闭。原有支付总开关也必须开启。 |
| `CHEAPBUDDY_TOPUP_SUPER_ADMIN_ID` | 服务端指定的唯一现有 `admin` 账号的十进制正整数用户 ID，所有实例使用相同值。不要填写用户名、多账号列表或带前导零的编号。未配置、无效、停用或降权时不授予任何人办理权限。 |
| `CHEAPBUDDY_TOPUP_EMAIL_KEY` | 人工直充专用的稳定随机密钥，32 字节经标准 Base64 编码。未配置或格式无效时不提供人工直充报价。所有实例需使用同一密钥，请勿放入前端、日志或代码。更换密钥前需先处理仍在使用的加密地址，否则旧地址不可读。 |
| `CHEAPBUDDY_TOPUP_PRICES` | 按币种填写正整数的分或美分，允许的套餐键为 `plus`、`pro100`、`pro200`、`pro500`。不配置的套餐或币种无法下单。 |

启用前应先应用数据库迁移，配置原有 SMTP 服务和超管 ID，构建包含「订阅代充」的管理端。收款开关独立于办理授权。开放收款前应核实指定超管可登录并查看办理队列。关闭新增收款仍能处理历史已付款订单和执行保留期清理，需要保留解密配置。

本次月价按 2026 年 12 月 17 日确认的金额固定配置。

| 套餐 | 中文月价 | 英文月价 | 操作 |
| --- | ---: | ---: | --- |
| Plus | ¥139 | $21 | 可按后端报价下单 |
| Pro 100 · 5x | ¥640 | $95 | 可按后端报价下单 |
| Pro 200 · 20x | ¥1,300 | $194 | 可按后端报价下单 |
| Pro 500 · 50x | ¥3,200 | $477 | 可按后端报价下单 |

四档的服务端报价文件随[交付补丁](backend/sub2api.patch)提供，应用后位于 `sub2api-bridge/deploy/cheapbuddy-topup-prices.json`。本机浏览器测试从该文件加载整数分和美分。正常运行时仍需在服务端显式将文件中的 JSON 内容配置给 `CHEAPBUDDY_TOPUP_PRICES`，不自动加载或打开收款。改价不影响原订单金额。旧配置未包含 `pro500` 时，该档仍不可收款。启用前应核对人民币和美元报价分别为 `320000` 分与 `47700` 美分，检查对应支付渠道及全局单笔限额。三档 Pro 的倍数标识在 [tiers.js](tiers.js) 中维护。标识用于区分档位，实际额度以账号显示为准。

四档美元月价均按[定价时的人民币中间价](https://www.news.cn/20261217/ca33c9a47833499bb5dfbd29287a0f2e/c.html) 6.7087 换算并四舍五入至整数美元，下单时不再换算。Plus 新单为 $21（2,100 美分），已建的 $22 订单继续使用原金额。英文报价未额外加收通道费，手续费和汇率变动会影响商户实收。

中文站以人民币通过支付宝收款，易支付实例提交给上游的类型固定为支付宝。英文站通过 Stripe 以美元收款。CheapBuddy 建单时排除 Stripe 的微信子渠道，若仅配置了该子渠道则停止下单。已包含该方式的旧 Stripe 代充单不再重新提供收银入口，仍可查付和取消。微信仅用来联系客服。需已有可用的商户配置、对应回调和签名校验配置。Stripe 还需要对应实例的可发布密钥。配置由原支付模块管理，前端不会接触商户私钥。报价与建单均受币种、支付方式和金额限制。客户端回传金额只供后端核查报价是否已变更。订单手续费为零，钱包的充值倍率、折扣、赠金均不适用。

### 异次元自动采购

**直充**需要人工为目标账号办理，买家等开通结果。**自兑码**在验款后由 CheapBuddy 向异次元购买一张码，买家登录自己的订单取码，按说明自行兑换。订单完成只代表已发码，无法证明买家已经兑换。自兑码订单不收目标邮箱、登录会话、密码或验证码。

#### 上线准备

1. 在异次元 3.9.2 确认有授权的货源、有效库存、专用采购用户及其余额和共享接口权限。先核实最终兑换步骤、有效期、地区、续费条件、售后责任。仅支持默认规格、按张自动交付、人民币计价的单个文本码。要求提交登录会话、填写额外表单、选择规格，或返回链接、文件、账号密码的商品均不适用。示例商品不能当作真实库存。
2. 将补丁构建到同一 Railway 项目和环境中的 Sub2API 服务。采购端固定访问 `http://acg-faka.railway.internal:80/shared/`，不经过公网管理入口。无需额外队列服务。公网管理入口的 Basic Auth、商城管理员和采购用户各自独立。
3. 在 Sub2API 服务的私密变量中设置下表各项。保留主站和后端收款开关关闭，先用本地模拟联调，核准售价、币种、手续费、汇率及限额后再开放已验证的套餐。只有自兑码业务时，省略人工邮箱密钥并只配置对应套餐价格，可避免未映射套餐走人工流程。

| 服务端变量 | 用途 |
| --- | --- |
| `CHEAPBUDDY_ACG_ENABLED` | 默认关闭。仅 `true` 允许新采购。暂停时保留采购账号、密钥与映射，已提交的单仍可查单。 |
| `CHEAPBUDDY_ACG_USER_ID` / `CHEAPBUDDY_ACG_APP_KEY` | 异次元专用采购用户的十进制 ID 和接口密钥。处理完在途订单前不要切换用户。 |
| `CHEAPBUDDY_ACG_CODE_KEY` | 单独生成 32 字节随机值并做标准 Base64 编码。全实例一致，独立安全备份。退款会清除密文，其他已发码订单可重复查看。轮换前需迁移旧密文。 |
| `CHEAPBUDDY_ACG_PRODUCTS` | 按套餐配置商品共享编码、以人民币分为单位的采购限额和面向买家的纯文本兑换说明。只对提供了说明的币种开放。 |

以下为虚构配置，`8800` 表示人民币 88 元，仅用于本地测试。

```json
{
  "plus": {
    "shared_code": "DEMO001",
    "max_cost_minor": 8800,
    "instructions": {
      "CNY": "测试用码，请在指定平台自行兑换。",
      "USD": "Test code. Redeem it on the stated platform."
    }
  }
}
```

#### 对账和异常

- 建单前检查余额、库存、商品类型与实时估价，建单时固定商品、采购用户、限额、兑换说明及唯一请求号。付款前不扣采购款、不占库存。支付回跳无法触发采购。后台只处理已验款且有支付流水的订单。停用 `CHEAPBUDDY_TOPUP_ENABLED` 会停止新收款，已付款订单仍按原配置处理。
- 每笔订单最多提交一次购买。提交前写入 `checking`，进程中断或超时后只按原请求号查单。即使上游暂时查无此单也不重新扣款。12 次处理仍未确认、付款后预检失败、单号冲突或超限时转人工核对。异次元的[下单和查单接口](https://github.com/lizhipay/acg-faka/blob/3.9.2/app/Controller/Shared/Commodity.php)不提供原子锁价，超限时可能已扣款。丢失成交响应且查单未返回金额时，后台显示未知，须核对异次元账单。
- 在控制台的代充订单详情查看采购状态、请求号、上游单号、成交成本和错误码。遇到 `review` 先查异次元的订单和余额变动，核实后处理售后。自动订单禁止人工标记为已完成。仅 `queued`、`review`、`delivered` 可登记**已在支付渠道完成**的全额退款。登记后停止采购并关闭取码，已被买家复制的码无法自动撤回。
- 只有订单本人可以通过 `POST /api/v1/payment/chatgpt-topup/:id/reveal` 查看已交付的码。邮件、列表、常规详情和管理员界面不返回码。不要记录该接口响应或异次元响应。新配置回退时先关新收款，保留查单、取码及解密能力，勿回滚删除订单表。

在应用补丁后的 `backend/` 执行以下命令。测试使用本机模拟供货、支付及临时数据库，不读取真实采购密钥或消耗库存。

```sh
go test -cover ./internal/acgfaka
go test -tags unit ./internal/service ./internal/server/routes -run 'ACG|Topup|CheapBuddy'
```

### 人工直充订单处理

已登录时，「付款前确认」直接展示 ChatGPT 充值账号，付款人仍取自当前 CheapBuddy 登录身份。游客可先查看邮箱指引与购买须知，点击确认区顶部的「登录 CheapBuddy」后返回所选语言和套餐。登录状态核验失败时可重试，核验通过且有报价后才能填写目标邮箱。

1. 登录 CheapBuddy 并取得有效报价后，在「ChatGPT 充值账号」打开 [https://chatgpt.com/](https://chatgpt.com/)，从「设置 → 账号」复制目标邮箱，回到结账页粘贴。页面只接受一个普通邮箱，不接收手机号、密码、验证码或登录会话。点「验证账号信息」后，弹窗显示完整邮箱、套餐和当前报价。「返回修改」、关闭或按 Escape 均不会确认。「确认此账号」后显示「本人已核对」，分别勾选同意加密保存目标邮箱及购买须知后才能下单。中文使用支付宝，英文按需加载 Stripe Payment Element。

   这一步只检查格式，无法验证邮箱归属或会员状态。刷新、离开、切换语言或提交后清空页面输入。仅在用户确认下单时，随专用请求提交已核对邮箱和授权标记。更换账号、重新报价或重新填写均须再次确认两项同意。
2. 提交时生成本次请求的随机标识。若断网、响应丢失或刷新，先查原单。查无记录时重新确认报价，重试沿用同一请求标识。同一用户同套餐同目标有待支付订单时沿用原单。不同目标会提示先查看原单，原有邮箱不会被覆盖。只有后台确认取消或过期，才显示重新下单。客户端倒计时结束即隐藏收银，无法核对时保留原单并提示刷新或联系客户支持。
3. 通过后台验签或主动查付确认的订单显示「已支付，待客服处理」。超管在后台核对目标邮箱与套餐并手动办理。用户可在「代充订单」看到新进度提醒，打开订单后自动标记已读。订单状态不会自动变为已开通。关闭收款或撤下套餐后，不再向浏览器提供该套餐的付款入口，仍保留查单、取消和回调。已发出的外部收银链接按原渠道规则处理。

   若易支付没有返回明确交易状态，或 Stripe 交易仍在处理中、意图编号、订单号、币种或金额与本单不符，后端会阻止取消或过期重下。应先查原单，持续无法核实时凭单号咨询客服。
4. 购买页的金额、支付渠道和确认结果均以来自后端的订单为准。网关回跳只保留本地订单号和语言，浏览器地址中的成功标记不能证明收款。

### 支付宝订单页扫码

付款区在桌面右侧、手机的套餐明细上方。本人有效待支付订单的收银信息与本单一致时，浏览器在本地绘制渠道提供的 `qr_code`，同时显示应付金额和剩余时间。有可用码时不展示收银台链接。缺码或码无效时才允许用户手动打开单独返回的 `pay_url`。两者均不可用时显示提示，可查单或联系客服。易支付只返回网页链接的配置会走备用入口，不把链接自行转换成付款码。

前台待付页每次查询结束后约 6.5 秒再次读取本单，恢复联网或切回前台也会核对。连续查询失败时隐藏旧码，继续重试。仍可点「刷新支付状态」主动核对。订单到期、已取消或已收款时移除付款入口。确认到账后，原页自动进入人工办理进度。

| API 路径（相对 `/api/v1/payment`） | 行为 |
| --- | --- |
| `GET /public/chatgpt-topup` | 匿名取得有效报价，不返回商户配置 |
| `POST /chatgpt-topup` | 登录建单，提交套餐、报价、币种、支付方式、请求标识、受限回跳地址、`target_email` 与 `target_consent` |
| `GET /chatgpt-topup/attempt/:attempt` | 按本次请求标识定位本人订单 |
| `GET /chatgpt-topup/:id/checkout` | 恢复仍可付的原单，按渠道取得收银信息，不另建交易 |
| `GET /orders/my?order_type=chatgpt_topup`、`GET /orders/:id` | 本人代充订单列表和本单详情，默认钱包列表排除代充单 |
| `POST /orders/verify`、`POST /orders/:id/cancel` | 复用原查付和取消接口，未能确认上游状态时不放行重下 |
| `GET /chatgpt-topup/updates?ids=1,2` | 返回本人的未读数和指定代充单的办理进度，只传 ID，不传邮箱。省略 ids 时仅查询未读数 |
| `GET /chatgpt-topup/updates?ids=1&detail=1` | 单笔本人详情。已有退款凭据时，额外返回 `refund.reason` 分类和 `refund.last4` 后四位。只允许一个订单 ID |
| `POST /chatgpt-topup/:id/read` | 按当前显示的 `revision` 标记本人订单。迟到的已读请求不会清除后续提醒 |

### CheapBuddy 超管如何办理

在 **Sub2API → 订单管理 → 订阅代充**（`/admin/orders/chatgpt-topup`）中按单号或办理状态筛选。指定超管通过原管理员账号登录后即可操作。其他管理员、普通用户、匿名请求及机器密钥均无法读取办理数据。

授权检查沿用现有登录和管理员角色。后端逐次核对用户 ID，不根据用户名或管理员排序自动选人。其他管理员的通用订单、统计与操作审计不包含代充数据。用户仍可查询自己的订单和通知。历史记录保留原经办人，指定超管可继续办理未完成的旧单。同一浏览器其他后台标签页换号或退出时，已打开的订单、统计和办理审计页清空旧内容并重新验证身份。

1. 队列只显示已确认收款的代充单。列表显示脱敏邮箱。点「查看详情」核对完整目标邮箱、商户单号、套餐、实付金额、币种和付款时间。用户核对并同意保存的目标是一条邮箱地址，仅供本单办理。系统不保存粘贴原文、登录会话或附件，后台没有原始文件下载入口。读取详情及办理操作均进入管理端审计。
2. 核对订单，点「开始处理」并确认。实际代充在系统外手动办理。完成后，由同一超管重新打开详情，核对并点击「标记完成」。每步记录经办人和时间，旧页面重复提交将被拒绝，请重新打开详情。
3. **外部全额退款完成后**，待处理、处理中和已完成均可选择「登记已退款」。填写退款流水号，选择「用户申请」「无法办理」「重复支付」或「其他」。选「其他」时必须填写超管内部说明。在复核页比对原支付单号、渠道、实付金额及币种、退款流水号和原因，勾选已在外部全额退款，再确认。返回修改后需重新勾选。登记只记录事实，不调用渠道、不划款、不冲减钱包。已退款为终态，不能重新办理、重复登记或改回原状态。原收款单仍为 `PAID`，退款核对应查专用办理记录。
4. 缺少目标邮箱的历史单和清理后收到迟到付款的订单，按提示凭订单号人工核对。`user_email` 是 CheapBuddy 付款账号，不作为充值目标。不得索取或传递会话、密码、验证码等登录凭据。

| API 路径（相对 `/api/v1/admin/payment`） | 行为 |
| --- | --- |
| `GET /chatgpt-topup/access` | 已认证管理员仅获得当前账号的 `allowed` 布尔值，菜单和直达路由各自检查，不返回超管 ID |
| `GET /chatgpt-topup` | 按 `order_no`、`stage`、`page`、`page_size` 查询。列表仅返回脱敏值 |
| `GET /chatgpt-topup/:id` | 已付款订单详情及办理记录。包含支付渠道和已登记的完整退款凭据，带 `Cache-Control: private, no-store` |
| `POST /chatgpt-topup/:id/actions` | 提交目标状态、当前版本、确认标记、单号、实付最小货币单位、币种。经办人取自经过核验的超管登录身份。仅登记退款时须提交 `refund` 对象 |

#### 核对站外退款

- `refund.channel` 必须与原单一致，取 `alipay` 或 `stripe`。易支付的支付宝与直连支付宝归为同一渠道。`refund.reference` 去除首尾空白后为 5 至 128 个字符，以英文字母或数字开头，可含 `.`、`_`、`:`、`/` 和 `-`，区分大小写。同一渠道的流水号全局唯一。不同渠道可以使用相同号码。
- `refund.reason` 取 `requested`、`unavailable`、`duplicate` 或 `other`。仅 `other` 必须附加非空的 `refund.note`，最多 200 个字符，单行。请勿在说明中填写账号或登录资料。
- 凭据、办理状态和经办事件在同一事务中写入。提示流水重复时应对照原渠道退款记录，核实后修正录入内容。提交后遇到网络中断，先重新打开原单确认是否已登记，避免重复操作。
- 仅指定超管的单笔详情提供完整退款流水号和内部说明。下单人详情只展示原因分类与流水号后四位，选择「其他」时只显示「其他」。双方列表和进度邮件只提示退款状态。历史退款缺少凭据时显示「未记录」，不补造、不重开。

### 通知和保留期

- 用户「代充订单」页显示未读提醒和本单时间线。列表及详情在前台时每 8 秒同步，其他代充页导航每 30 秒同步。仅已显示的进度会标记已读，刷新保留。掉线时保留上次结果并可重试。
- 付款待处理、处理中、完成、登记退款按实际发生顺序写入。站内记录与邮件都跳过未经历的步骤。历史已付款单迁移时不补发旧收款邮件。邮件复用 `chatgpt_topup.progress` 模板，中文人民币订单发中文，英文美元订单发英文。收件人仅为下单时的 CheapBuddy 邮箱，正文含订单号、套餐和进度，不含充值目标。
- 后台独立任务和原查付任务一起启动，每分钟运行一次。邮件失败不回滚订单，按 1 分钟起、最长 1 小时的间隔退避重试。同单前一封成功后再发下一封，按订单和节点去重。SMTP 接受邮件后、投递记录落库前进程突然中断，仍有重复投递的可能。
- 目标邮箱用 AES-256-GCM 加密，并关联订单号和用户。办理中保留。完成或登记退款后最多保留 30 天，以先到期限为准。到期即不再提供解密，后台任务清除密文。未付款取消或过期满 24 小时由清理任务回收。订单和进度记录保留，已删除邮箱不会恢复。

### 用户端套餐卡

中英文介绍页、结账、待付款和订单详情共用 [PlanPass](live/plan-pass.jsx) 和[卡面样式](live/plan-pass.css)。卡面以分层矢量图、透视和两段光轨绘制。入场后悬浮，鼠标移入时轻微倾斜。触控用户无需操作，启用「减少动态效果」时显示同色静态卡片。

[套餐对比区](http://127.0.0.1:5184/topup/?lang=zh#plans)的四张卡按薄荷绿、蓝、紫、金依次入场。移出视口时暂停，回到视口后继续。整卡可点选，键盘使用下方按钮。Pro 500 和其他三档均可选中并查看合计。订单摘要按套餐展示对应卡面，查单和进度更新不会重播入场。订单列表和独立演示使用静态缩略图，Pro 500 为金色。

### 交互验收

构建主站和管理端后，可在项目根运行 `python3 -B topup/review_manual.py`，再打开[本地验收入口](http://127.0.0.1:5184/review)。脚本启动独立的 Go 测试进程，使用内存数据库、本地收款回调和本机收件箱。测试进程约 45 分钟自动退出，按 Control+C 可提前结束。每次启动都使用新的虚构订单和身份。请使用虚构邮箱。不要和下节的自动化服务同时启动。

- **办理**　用超管打开 Plus，核对目标邮箱并开始处理，在同一后台确认完成。打开用户订单核对时间线，回到验收入口点「刷新订单和收件箱」查看本地邮件。
- **退款**　面板上的「查看 Pro 500 退款样单」可对照用户端与超管端的可见范围。待处理的 Plus、处理中的 Pro 100、已完成的 Pro 200 均可模拟登记。使用不同的虚构流水号（如 `TEST-RF-10001`）并填写原因，确认后核对本单时间线与本地收件箱。已登记的样例不能重开。
- **从下单开始**　在验收面板点「新建 Pro 500」或「全部套餐」，使用 `demo@example.invalid`。人民币订单创建后，回到验收入口刷新并点「模拟本单收款」。美元订单可在本机测试订单页点击「Pay with Stripe」后确认模拟金额，无需卡号。测试回调验签通过后刷新管理队列。此入口不会向外部渠道划款或发送外部邮件。

预览仅绑定本机 127.0.0.1，5184 为用户与验收页，5185 为唯一超管入口，5187 为用户控制台。18082 和 18092 分别供测试后端和收件箱使用。预览程序独立于主站和管理端的构建产物，禁止将其作为正式服务使用。

### 本地联调

以下测试仅连接回环地址。请使用后端 `go.mod` 要求的 Go 工具链和前端 `package.json` 要求的 Node。浏览器检查使用 Python Playwright、Chrome 和 Playwright WebKit。

```sh
# 从 CheapBuddy 根运行。测试中自动创建 SQLite、测试用户及本地渠道替身。
(cd sub2api-bridge/backend && go test -mod=readonly -tags=unit ./internal/service ./internal/server/routes -run '^Test(ChatGPTTopup|CheapBuddy)' -count=1)
npm test
npm run build
```

可选的 PostgreSQL 并发及审计可见性回归使用一次性本机集群。测试只接受绝对路径的 Unix 套接字目录，固定端口 18599 和本机测试角色 `topup_local`，可创建及清理带随机后缀的独立测试数据库。用 `CHEAPBUDDY_TOPUP_TEST_PG_SOCKET` 指定临时集群的套接字目录后，再运行上述 Go 测试。审计检查使用独立连接的临时表。未指定时跳过这两项。

安装管理端锁文件所列依赖后，在四个终端分别执行以下步骤。测试服务器会在 45 分钟后自动退出，登录、订单、签名和网关均仅用于本地测试。浏览器脚本拦截外部访问，使用本地 Stripe 表单替身，不需要商户密钥、真实账号或银行卡。

```sh
# 终端 1。仅自动化拒绝访问测试启用无办理权的对照账号。
cd sub2api-bridge/backend
CHEAPBUDDY_TOPUP_BROWSER_TEST=1 CHEAPBUDDY_TOPUP_TEST_OTHER_ADMIN=1 go test -mod=readonly -tags=unit ./internal/server/routes -run '^TestChatGPTTopupLocalBrowser$' -count=1 -timeout=50m -v
```

```sh
# 终端 2，从项目根构建本地双站预览，同时保留一份验收页面
export OUT="$PWD/test-results/topup/super-admin"
VITE_CHEAPBUDDY_SSO_LOCAL=1 npm run build
VITE_CHEAPBUDDY_SSO_LOCAL=1 npm run build -- --outDir "$OUT/shop-dist"
SUB2API_URL=http://127.0.0.1:18082 npm run preview -- --host 127.0.0.1 --port 5174 --strictPort
```

```sh
# 终端 3，从项目根编译和预览用户和管理员控制台，不覆盖后端嵌入目录
export OUT="$PWD/test-results/topup/super-admin/admin-dist"
cd sub2api-bridge/frontend
node_modules/.bin/vue-tsc -b
VITE_CHEAPBUDDY_SSO_LOCAL=1 node_modules/.bin/vite build --outDir "$OUT"
VITE_DEV_PROXY_TARGET=http://127.0.0.1:18082 node_modules/.bin/vite preview --outDir "$OUT" --host 127.0.0.1 --port 5175 --strictPort
```

```sh
# 终端 4，在上述服务就绪后依次运行。邮件接收替身占用 127.0.0.1:18092
python3 -B topup/verify_console.py --browser chrome
python3 -B topup/verify_console.py --browser webkit
python3 -B topup/verify_payments.py --browser chrome
python3 -B topup/verify_payments.py --browser webkit
python3 -B topup/verify_manual.py --browser chrome
python3 -B topup/verify_manual.py --browser webkit
python3 -B topup/verify_refund.py --browser chrome
python3 -B topup/verify_refund.py --browser webkit
python3 -B topup/verify_pass.py --browser chrome
python3 -B topup/verify_pass.py --browser webkit
curl -fsS -X POST http://127.0.0.1:18082/__test/stop
```

[卡面测试](verify_pass.py)覆盖双语介绍页及结账页的四档套餐，检查 320 至 1440 像素视口、鼠标、触控模拟、滚动入场与暂停、光轨连续性、减少动态效果、选购和结账入口，以及套餐名称与金额的位置。办理测试同时检查结账、待付款和详情中的卡面与入场次数。

报价接口按来源地址每分钟最多接收 60 次请求。多套浏览器检查共用本机地址，建议依次运行。若出现 HTTP 429，检查页面应暂停下单，限流时间过后再手动获取报价。

完成后停止终端 2 和 3 的临时预览。联调截图在 `test-results/topup/manual/`。脚本使用虚构邮箱和本机支付替身，检查登录和报价门槛、账号核对、换号、页面清理、异常输入拦截、请求与浏览器存储、支付结果、超管独办、同账号多标签并发、其他管理员越权拦截、退款登记、未读进度和邮件顺序。覆盖范围及限制见[验收记录](../openspec/changes/add-subscription-topup/verification.md)。

### 手动验收和跨域检查

完成双站构建后，先停止其他测试后端和本地邮件接收器，再从项目根执行 `python3 -B topup/review_manual.py`。这会在本机启动独立测试服务，运行 45 分钟，重启重置为虚构订单。仅在本地使用测试资料。

1. 打开[验收面板](http://127.0.0.1:5184/review)，进入[用户控制台](http://127.0.0.1:5187/start)。从侧栏选择「订阅代充」，选择套餐，用 `demo@example.invalid` 完成核对并下单。
2. 原订单页应同时显示测试码、金额和倒计时。该码指向保留的 `.invalid` 地址，不可付款。保持订单页打开，在另一标签刷新验收面板，找到对应单号并点击「模拟本单收款」。切回原页，确认付款码消失并自动显示办理进度。在[CheapBuddy 超管](http://127.0.0.1:5185/start)检查已付款订单并开始处理，模拟站外办理后在同一页核对并标记完成。用户可从「代充订单」查看本人进度，面板显示本地收件箱。登记站外退款会记录关联凭据、更新办理状态并通知下单人，不发起转账。
3. 在验收服务运行期间，依次执行 `python3 -B topup/verify_review.py --browser chrome` 和 `python3 -B topup/verify_qr.py --browser chrome`，再用 `--browser webkit` 复测。前者检查免重复登录、原页到账、超管办理和通知，后者检查不同宽度、异常收银信息、断网重试、取消与过期。测试会创建本地虚构订单，用户手动验收前可重启服务。

[跨域测试](verify_origins.py)使用本地临时 HTTPS 服务和独立浏览器上下文。只向本机的 Go 测试服务请求数据，使用正式构建中的主机名规则，不更改系统代理、信任或 hosts。需要 OpenSSL 和已启动的本地测试后端。由命令创建的临时证书只用于本次浏览器测试，未验证线上证书、网关或生产配置。

```sh
unset VITE_CHEAPBUDDY_SSO_LOCAL
export OUT="$PWD/test-results/topup/super-admin"
npm run build -- --outDir "$OUT/shop-prod"
(cd sub2api-bridge/frontend && node_modules/.bin/vite build --outDir "$OUT/admin-prod")
python3 -B topup/verify_origins.py --browser chrome
python3 -B topup/verify_origins.py --browser webkit
```

## 独立中文演示

| 页面 | 可体验内容 |
| --- | --- |
| [订阅代充](http://127.0.0.1:5173/topup/demo/) | 查看四档套餐、选购合计、办理流程、常见问题和订单说明。「其他选择」提供自主注册指引、ChatGPT Go、Codex 额度和 Business 说明，后三项可咨询。 |
| [Pro 专区](http://127.0.0.1:5173/topup/demo/pro/) | 切换 Pro 100、200、500，同步查看选购案例、价格与操作。下方有档位对比、四类人群、升级流程和专属问答。 |
| [模拟结账](http://127.0.0.1:5173/topup/demo/checkout/?plan=plus) | 直接进入 Plus 的核对页。也支持 `?plan=pro100`、`?plan=pro200` 和 `?plan=pro500`。 |

### 演示验收

1. 介绍页默认选中 Plus，直接显示合计和购买入口。可点选整张套餐卡或底部按钮换档。Plus、Pro 100、Pro 200、Pro 500 的合计分别为 ¥139、¥640、¥1,300、¥3,200。桌面版右侧显示合计，手机上显示在所选卡片下方。点击「立即购买」进入独立结账页。Pro 专区的三档套餐也能进入同一流程。
2. 账号区下方固定显示支付宝，演示手续费为 ¥0。在「充值账号」区完成以下操作，无需手机号、密码或登录。
   - 点击「去复制」，在新标签打开本地虚构资料。离线也可操作，浏览器可能显示 `about:blank`。重复点击会回到已打开的示例，新标签受阻时在当前页展示。若从浏览器直接访问[本地示例地址](http://127.0.0.1:5173/topup/demo/checkout/?plan=plus#example)，则在该页面内查看示例。复制状态只在发起操作的结账页有效。
   - 点击「全选」和「复制示例」，或按 Ctrl / ⌘ + A 后按 Ctrl / ⌘ + C。点「返回结账页」后仍需手动「粘贴」，也可以在资料区按 Ctrl / ⌘ + V。以上只改变本次演示的状态，系统剪贴板不会被读取或写入。请勿使用真实 Session。
   - 资料显示后点「验证账号信息」，依次看到验证中和「模拟验证成功」。清空会中止验证并撤销复制，需重新获取。跳过复制或粘贴不能验证。
3. 在「确认订阅信息」弹窗核对示例邮箱、充值产品、订阅周期、渠道与费用，留意已有会员提示。点「返回修改」、关闭或按 Escape 均不会确认。「确认此账号」只把已核对的示例带回结账页。「重新填写」可撤销确认。
4. 阅读并勾选购买须知，再点账单里的「立即购买」，这时才会生成以 DEMO 开头的订单号。提前提交会指出缺项并定位。
5. 收银台从建单起倒计时 2 小时。待支付展示模拟单号、下单时间、数量和账单，短暂准备后出现无法付款的示意图。可收起再点「继续支付」。恢复后仍显示支付宝，单号、创建时间、金额和截止时间不变。使用「选中订单号」可选择编号，页面不访问剪贴板。通过「帮助与客服」可另开选购页查看客服微信，原页状态不变。模拟失败后在有效期内可同单重试，编号和截止时间保持不变。超时、取消后可重新下单或重选套餐。
6. 点「模拟扫码成功」，可立即点「查看订单」，也可等 5 秒自动进入详情。详情可核对下单时间和支付时间，先显示「充值处理中」与沙漏。进入详情后进度持续 8 秒，随后自动显示「模拟充值完成」与本单通知预览。已支付的订单无法再次付款。
7. `#order` 仅标识本单视图，不能作为查询链接。刷新立即清空本单，回到当前套餐的初始结账状态。介绍页与 Pro 专区的「订单说明」只提供查看指引，没有历史查询。

[Pro 500 演示](http://127.0.0.1:5173/topup/demo/checkout/?plan=pro500)沿用相同的示例账号、模拟支付与结果展示，不创建实际办理单。

### 演示模块

- 三个 HTML 入口分别加载 `intro.jsx`、`pro.jsx`、`checkout.jsx`。`shared.jsx` 包含演示导航和页脚，`ui.jsx` 提供共用的展示组件。`selection.jsx` 提供选购合计、咨询、流程和问答。
- `plans.js` 集中维护套餐、月度人民币演示价及资格。首屏取最低正数价格。缺少套餐参数时默认 Plus，未知或重复的套餐参数会被拒绝。地址中的金额与付款结果不生效。
- `account.js` 定义虚构资料和校验步骤。`sessionSource.jsx` 提供本地示例视图，支持点击和 `#example` 入口。`sessionField.jsx` 只显示固定示例和状态，不接收任何外部文本或文件。不同结账页不共享复制状态。
- `simulation.js` 负责校验和订单状态变化。订单包含模拟编号、套餐标识、渠道和创建时间，付款成功后记录支付时间。计时以本地时钟为准，后台恢复和操作时重新检查截止时间。账号为固定的虚构示例，不读取登录信息，不发邮件，不实际扣款或开通会员。原站账户、钱包、支付及回调不参与演示。
- 三页使用本地 `assets/four-passes.webp`、`assets/pro-passes.webp`、`assets/checkout-passes.webp`，结账页根据套餐显示对应卡面。按钮、价格与提示由网页渲染。
- 维护权益说明时核对 [OpenAI Pro 档位说明](https://help.openai.com/en/articles/9793128-about-chatgpt-pro-tiers) 和 [ChatGPT 订阅对比](https://chatgpt.com/pricing/)。人民币演示价与官方价格分开维护。

### 演示回归

在项目根目录运行以下命令。

```sh
openspec validate add-subscription-topup --strict
node --test src/subscription-topup.test.js
npm test
npm run build
```

界面检查使用 Python Playwright 和已安装的 Chrome 或 Playwright WebKit。启动本地服务后执行以下命令。测试构建产物时，可以在另一个终端运行 `python3 -m http.server 4173 --directory dist --bind 127.0.0.1`，把下面的端口改为 4173。

```sh
python3 topup/verify.py --base http://127.0.0.1:5173 --browser chrome --full --payment-only
python3 topup/verify.py --base http://127.0.0.1:5173 --browser webkit --full --payment-only
```

每种浏览器都在 1440、390、320 像素下检查四档套餐的支付宝模拟支付，共 12 组。`--payment-only` 只通过内置「去复制」按钮获取虚构示例，保留独立窗口、键盘、离线与资料隔离检查。去掉此选项还会验证账号链接是否仍指向本地示例，若已改为外部地址，检查会在访问前失败。省略 `--full` 可跑三组快速检查。覆盖默认选择与整卡换档、Pro 专区、说明与咨询、示例 Session 获取与模拟复制粘贴、键盘、阻止新标签、清空和验证反馈、表单错误、弹窗修改、双击、待支付与本单时间、失败重试、超时、成功、查看本单、刷新、取消和重新下单。用 Playwright 时钟检查支付宝与订单信息一致、2 小时期限、5 秒倒数和 8 秒进度变化，单测补充毫秒边界。

脚本只接受本机地址，拦截外站与原站业务接口访问。核对和支付期间切断测试浏览器上下文的网络，检查订单号、金额、结果及浏览器存储。不会更改系统网络。更多证据见[验收记录](../openspec/changes/add-subscription-topup/verification.md)。
