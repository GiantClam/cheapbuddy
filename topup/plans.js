// 月度演示价以人民币元计。实际收款使用后端独立报价。
export const plans = [
  {
    id: 'plus',
    name: 'Plus',
    price: 139,
    audience: '日常使用',
    summary: '适合日常问答、写作和学习',
    features: ['整理文稿与长文要点', '分析文件，创作图片', '用 Codex 写小工具'],
  },
  {
    id: 'pro100',
    name: 'Pro 100',
    price: 640,
    audience: '专业进阶',
    summary: '适合日常开发、研究和分析',
    features: ['使用 Pro 模型推理', '多文档分析与研究', '用 Codex 审查代码'],
    pro: {
      workload: '日常开发', usage: '基础用量', speed: '不包含',
      example: '每天写代码、改测试，偶尔需要分析长文档。想用 Pro 模型，先从这一档开始。',
    },
  },
  {
    id: 'pro200',
    name: 'Pro 200',
    price: 1300,
    audience: '高频使用',
    summary: '适合长时间开发和密集任务',
    features: ['含 Pro 100 核心功能', '周用量高于 Pro 100', '指定模型可用超高速'],
    pro: {
      workload: '高频长任务', usage: '高于 Pro 100', speed: '限 GPT-6.2 Sol',
      example: '白天重构项目，晚上跑长任务。如果 Pro 100 经常在一周结束前用完，可以考虑这一档。',
    },
  },
  {
    id: 'pro500',
    name: 'Pro 500',
    price: 3200,
    audience: '超高用量',
    summary: '适合持续高强度开发与研究',
    features: ['Pro 中周用量最高', '更多模型可用超高速', '适合多项目并行开发'],
    pro: {
      workload: '多项目并行', usage: '三档中最高', speed: '多款指定模型',
      example: '同时维护多个代码库，频繁切换调试、研究和文档任务。若 Pro 200 仍不够用，可考虑 Pro 500。',
    },
  },
];

export const proPlans = plans.filter(plan => plan.pro);

// 演示只认本地目录中的套餐及价格，忽略链接传入的金额。
export function pricedPlan(id) {
  return plans.find(plan => plan.id === id && plan.price > 0) ?? null;
}

export function checkoutUrl(plan) {
  if (!pricedPlan(plan.id)) return null;
  return '/topup/demo/checkout/?plan=' + encodeURIComponent(plan.id);
}

export function planFromSearch(search) {
  const ids = new URLSearchParams(search).getAll('plan');
  if (!ids.length) return plans[0];
  if (ids.length !== 1) return null;
  return pricedPlan(ids[0]);
}

export function priceText(plan) {
  return '¥' + plan.price.toLocaleString('zh-CN');
}
