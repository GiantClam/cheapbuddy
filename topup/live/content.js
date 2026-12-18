import { t } from './ui.jsx';
import { products } from './catalog.js';
import { officialPlans } from '../ui.jsx';

const descriptions = {
  plus: {
    intro: t('日常写作、问答与学习', 'Everyday writing and study'),
    features: [
      t('写作、读图与文件分析', 'Writing, files and images'),
      t('用 Codex 写小工具', 'Light coding with Codex'),
    ],
    workload: t('写作与学习', 'Writing and study'),
    usage: t('5 小时及每周限额', '5-hour and weekly limits'),
    speed: t('不含', 'Not included'),
    skydive: t('暂不支持', 'Not included'),
    example: t('平时用 ChatGPT 整理课堂录音、润色报告，偶尔让 Codex 写一段脚本，Plus 就可以起步。', 'Start with Plus to turn lecture recordings into notes, polish a report or write an occasional script with Codex.'),
  },
  pro100: {
    intro: t('日常开发与专业研究', 'Daily coding and research'),
    features: [
      t('用 Pro 模型分析难题', 'Reason with Pro models'),
      t('按周使用，适合日常开发', 'Weekly usage for coding'),
    ],
    workload: t('日常开发', 'Daily work'),
    usage: t('Pro 基础档', 'Base Pro tier'),
    speed: t('不含', 'Not included'),
    skydive: t('默认速度', 'Default'),
    example: t('每天写代码、补测试，偶尔要梳理长文档。想用 Pro 模型处理复杂问题，可以先看这一档。', 'You write code and tests each day and sometimes dig through long documents. Start here if you need Pro reasoning for harder tasks.'),
  },
  pro200: {
    intro: t('高频编程与长时间任务', 'Longer, frequent tasks'),
    features: [
      t('每周用量高于 Pro 100', 'More usage than Pro 100'),
      t('Sol Work 支持超高速', 'Ultrafast for Sol Work'),
    ],
    workload: t('高频长任务', 'Long tasks'),
    usage: t('高于 Pro 100', 'Above Pro 100'),
    speed: 'GPT-6.2 Sol Work',
    skydive: t('默认速度', 'Default'),
    example: t('白天重构代码，晚上继续跑长任务。如果一周还没结束就经常用完 Pro 100 的额度，可以考虑 Pro 200。', 'You refactor a large project and run long tasks between reviews. Consider Pro 200 if you often reach your weekly Pro 100 limit early.'),
  },
  pro500: {
    intro: t('并行项目与持续高用量', 'Multiple active projects'),
    features: [
      t('Pro 三档中用量最高', 'Highest weekly usage'),
      t('更多模型支持超高速', 'More Ultrafast options'),
    ],
    workload: t('多项目并行', 'Parallel projects'),
    usage: t('三档中最高', 'Highest'),
    speed: t('Sol Work 等多款模型', 'Sol Work and more'),
    skydive: t('默认及 Fastest', 'Default and Fastest'),
    example: t('同时维护多个代码库，频繁切换开发、研究和文档任务。如果 Pro 200 仍不够用，可选择 Pro 500。', 'You switch between development, research and documentation across several repositories. Consider Pro 500 if Pro 200 still falls short.'),
  },
};

export const plans = Object.entries(products).map(([id, name]) => ({ id, name, ...descriptions[id] }));
export const monthly = t('单次 1 个月', 'One month');
export const support = t('咨询客服', 'Contact us');
export const waiting = t('已支付，待客服处理', 'Paid · Awaiting support');
export const disclaimer = t('付款后由客服处理，支付成功不代表会员已开通。', 'Support handles your order after payment. Payment alone does not activate a membership.');
export const steps = [
  [t('选套餐，看合计', 'Compare plans'), t('选择套餐，核对月度报价和币种，点击「立即购买」。', 'Choose a plan, check the monthly price and currency, then select Buy now.')],
  [t('登录并核对订单', 'Sign in and review'), t('核对 ChatGPT 目标邮箱、套餐和支付宝金额，授权保存邮箱后下单。', 'Check the ChatGPT email, plan and Stripe total in USD. Approve email storage before ordering.')],
  [t('查看办理进度', 'Track your order'), t('付款后由管理员手动办理。在「代充订单」查看进度，下单邮箱也会收到提醒。', 'After payment, an administrator handles your order. Follow progress in My orders and your CheapBuddy email.')],
];

const orderQuestions = [
  [t('订阅代充会增加 API 余额吗？', 'Does this add API credit?'), t('不会。代充订单只用于 ChatGPT 个人订阅。需要充值 API 钱包时，请返回 CheapBuddy 首页。', 'No. Subscription orders are separate from your API wallet. Visit the CheapBuddy home page for API credit.')],
  [t('需要提供账号或登录凭据吗？', 'What account details do I need?'), t('只需核对 ChatGPT「设置 → 账号」里的邮箱。同意下单后，邮箱加密保存，管理员在确认收款后查看。请勿提供密码、验证码或登录会话。', 'Check the email shown under Settings → Account in ChatGPT. With your consent, we save it encrypted. An administrator can view it after payment. Never share passwords, codes or session data.')],
  [t('为什么有些套餐暂时不能购买？', 'Why is a plan unavailable?'), t('只有当前有报价且通道可用的套餐才能下单。你可以稍后刷新报价，或联系微信客服。模拟体验中的金额仅作演示。', 'Checkout requires a current quote and an available payment method. Refresh later or ask support. Demo prices apply to the demo only.')],
  [t('支付后怎么查单？断网了怎么办？', 'Where can I check a payment after a lost connection?'), t('用原 CheapBuddy 账号进入「代充订单」，打开本单并刷新状态。待确认期间请勿重复付款，原单确认已取消或已过期后再下单。', 'Open My orders with the same CheapBuddy account. Refresh the original order before paying again. Only reorder once it is confirmed canceled or expired.')],
  [t('付款成功后会员会自动开通吗？', 'Does payment activate my membership?'), t('付款成功后先进入待处理。管理员手动办理，进度会显示在「代充订单」。如需帮助，请凭订单号联系客服。', 'Your paid order enters the queue for manual processing. See My orders for updates. If you need help, contact support with the order number.')],
];
export const planQuestions = [
  [t('我该选 Plus 还是 Pro？', 'Should I choose Plus or Pro?'), t('写作、学习和轻量编程可以从 Plus 开始。经常做长文档研究、长时间使用 Codex，或想在 Mac 上使用 Skydive，可查看上方权益对比。', 'Try Plus for writing, study and light coding. Compare the Pro tiers above for frequent research, extended Codex tasks or Skydive on Mac.')],
  [t('能用哪种方式付款？', 'How can I pay?'), t('中文站使用支付宝，以人民币结算。创建订单后应付金额和渠道固定。', 'The English store uses Stripe and charges in USD. Your amount and payment method are fixed when you place the order.')],
  [t('Pro 100 和 Pro 200 怎么选？', 'How do Pro 100 and Pro 200 differ?'), t('先看近几周的实际用量。如果经常在重置前用到上限，优先比较更高用量档。每项任务的消耗随模型和复杂度变化。', 'Review your usage over the past few weeks. If you frequently reach the limit early, look at the higher tier. Usage varies by model and task.')],
  [t('Pro 500 怎么办理？', 'How do I get Pro 500?'), t('选择 Pro 500，点击「立即购买」，登录后核对充值邮箱和金额。付款确认后由管理员手动办理，可在「代充订单」查看进度。', 'Select Pro 500 and Buy now. Sign in and confirm your target email and total. After payment, an administrator handles your order. Track progress in Orders.')],
  [t('已有 Plus，如何升级？', 'I already have Plus. Can I upgrade?'), t('请先在 ChatGPT 核对当前订阅和到期日，向客服确认现有订阅如何处理，再决定是否购买。', 'Check your current subscription and renewal date in ChatGPT. Ask support how your remaining time would be handled before ordering.')],
  ...orderQuestions,
];
export const audiences = [
  ['code', t('编程开发', 'Software development'), t('日常修复和测试可先看 Pro 100。长时间重构和跨仓库调试，可重点比较 Pro 200。', 'Consider Pro 100 for regular fixes and tests, or Pro 200 for long refactors across repositories.')],
  ['search', t('学术研究与分析', 'Research and analysis'), t('按每周精读论文、分析文件和交叉验证数据的频率选择用量。', 'Estimate how often you read papers, analyze files and cross-check datasets each week.')],
  ['pen', t('专业内容创作', 'Editorial work'), t('短稿润色可以先选 Plus。反复梳理访谈记录和长篇材料时，建议比较 Pro 各档。', 'Plus may cover short edits. Compare Pro plans for repeated work on long interviews and source documents.')],
  ['flow', t('自动化与智能体开发', 'Automation and agents'), t('多个项目持续运行 Codex 任务，Pro 200 用量仍不够时，可考虑 Pro 500。', 'If ongoing Codex tasks across projects exceed Pro 200, consider Pro 500.')],
];
export const alternatives = [
  ['person', t('注册 ChatGPT 账号', 'Create your account'), t('没有账号？自主注册', 'New to ChatGPT?'), t('在 ChatGPT 官网使用自己的邮箱注册，按页面提示完成验证。本站不出售账号。', 'Create your own account on ChatGPT and follow the verification steps. CheapBuddy does not sell accounts.'), 'https://chatgpt.com/'],
  ['bolt', 'ChatGPT Go', t('轻量使用与预算选择', 'Light usage on a budget'), t('如果主要进行日常问答，可先核对 Go 在所在地区的可用性、价格和功能。', 'For occasional questions, check local Go availability, pricing and features first.'), officialPlans],
  ['code', t('Codex 额度', 'Codex usage'), t('用量不足时如何选择', 'Understand your limits'), t('先查看账号内的用量和重置时间，再比较订阅档位。充值 CheapBuddy API 钱包不会补充 ChatGPT 订阅用量。', 'Check usage and reset times in your account, then compare tiers. Adding API credit to CheapBuddy does not change ChatGPT limits.'), 'https://chatgpt.com/codex/settings/usage'],
  ['team', 'ChatGPT Business', t('团队协作与工作区', 'Team workspaces'), t('团队使用可先整理成员数量、管理和协作需求，再比较 Business 与个人方案。', 'List your team size, administration and collaboration needs before comparing Business with individual plans.'), officialPlans],
];
