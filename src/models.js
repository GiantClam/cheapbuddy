import { USD_TO_CNY_RATE } from './payment.js';
import { getModelRetailPricing, HOMEPAGE_PROMOTION } from './pricing.js';

const imageApiMetadata = {
  input: '按任务', output: '按图片', showPricing: false,
  billingUnit: { zh: '图片 API', en: 'Image API' },
};

const claude56Launch = {
  launchedAt: '2026-12-22T00:00:00+08:00',
  priceCheckedAt: '2026-12-22',
  featured: true,
  onlyReasoning: true,
  availability: { zh: '试用', en: 'Preview' },
  guidePath: '/blog/claude-5-6',
  description: {
    zh: '试用期间请求可能超时。建议先用一条简短消息测试连接。',
    en: 'Preview requests may time out. Test with a short message first',
  },
};

/** @type {[string, string, string, [number, number, number, number, number], (typeof claude56Launch)?][]} */
const claudeStableRates = [
  ['claude-fable-5', 'Claude Fable 5', 'fable', [10, 50, 12.5, 20, 1]],
  ['claude-fable-5-2', 'Claude Fable 5.2', 'fable', [8, 40, 10, 16, 0.2]],
  ['claude-fable-5-1', 'Claude Fable 5.1', 'fable', [10, 50, 12.5, 20, 0.25]],
  ['claude-opus-5', 'Claude Opus 5', 'opus', [5, 25, 6.25, 10, 0.5]],
  ['claude-opus-5-5', 'Claude Opus 5.5', 'opus', [4, 20, 5, 8, 0.2]],
  ['claude-opus-5-6', 'Claude Opus 5.6', 'opus', [4, 20, 5, 8, 0.2], claude56Launch],
  ['claude-sonnet-5', 'Claude Sonnet 5', 'sonnet', [2, 10, 2.5, 4, 0.2]],
  ['claude-sonnet-5-5', 'Claude Sonnet 5.5', 'sonnet', [2, 10, 2.5, 4, 0.1]],
  ['claude-sonnet-5-6', 'Claude Sonnet 5.6', 'sonnet', [2, 10, 2.5, 4, 0.1], claude56Launch],
  ['claude-haiku-5-5', 'Claude Haiku 5.5', 'haiku', [0.1, 0.5, 0.125, 0.2, 0.01]],
];
const claudeStableModels = claudeStableRates.map(([id, short, family, rates, launch]) => ({
  id, short, family, vendor: { zh: 'Anthropic', en: 'Anthropic' },
  ...(id === 'claude-opus-5-5' ? { seoPath: '/model/claude-opus-5-5/', seoPathEn: '/en/model/claude-opus-5-5/' } : {}),
  description: family === 'haiku'
    ? { zh: '低延迟分类、信息提取与路由', en: 'Low latency for classification, extraction, and routing' }
    : { zh: '编程、推理与 Agent；与 OpenAI 共用统一 Key，任选 Anthropic 或 OpenAI-compatible', en: 'Coding, reasoning, and agents; share one key with OpenAI using Anthropic or OpenAI-compatible' },
  input: `$${rates[0].toFixed(2)}`, output: `$${rates[1].toFixed(2)}`,
  officialPricing: { input: rates[0], output: rates[1], cacheWrite5m: rates[2], cacheWrite1h: rates[3], cacheRead: rates[4] },
  ...(family === 'haiku' ? { longContextPricing: { inputThreshold: 100000, inputMultiplier: 5, outputMultiplier: 5 } } : {}),
  pricingScope: 'sub2api-group', priceStatus: 'verified', priceCheckedAt: ({ 'claude-fable-5-2': '2026-11-10', 'claude-haiku-5-5': '2026-12-02' })[id] ?? '2026-10-13',
  priceSourceUrl: 'https://platform.claude.com/docs/en/about-claude/pricing',
  priceUnit: family === 'haiku' ? {
    zh: '美元 / 百万 Token；5m 缓存写入 $0.125，1h 缓存写入 $0.20，缓存读取 $0.01；输入超过 100,000 Token 时整笔费率为 5 倍',
    en: 'USD / MTok; 5m cache write $0.125, 1h cache write $0.20, cache read $0.01; all rates are 5x above 100,000 input tokens',
  } : {
    zh: `美元 / 百万 Token；5m 缓存写入 $${rates[2].toFixed(2)}，1h 缓存写入 $${rates[3].toFixed(2)}，缓存读取 $${rates[4].toFixed(2)}`,
    en: `USD / MTok; 5m cache write $${rates[2].toFixed(2)}, 1h cache write $${rates[3].toFixed(2)}, cache read $${rates[4].toFixed(2)}`,
  },
  accent: 'orange', mark: { fable: 'CF', opus: 'CO', sonnet: 'CS', haiku: 'CH' }[family],
  featured: id === 'claude-sonnet-5-5', modality: 'text', channelId: 'claude', endpointPath: '/messages',
  protocols: ['anthropic', 'openai-compatible'], billingUnit: { zh: 'Token 计费', en: 'Token billing' },
  maxInputTokens: 1000000, maxOutputTokens: 128000,
  modelSourceUrl: id.endsWith('-5-6') || family === 'haiku' ? `https://platform.claude.com/docs/en/models/${id.slice('claude-'.length)}/overview`
    : `https://platform.claude.com/docs/en/models/${family}-${id.slice(`claude-${family}-`.length).replaceAll('-', '.')}/overview`,
  supportsToolCall: true, supportsImages: true, supportsReasoning: true, onlyReasoning: !['sonnet', 'haiku'].includes(family),
  ...launch,
}));

const claudeOpusMaxModel = {
  ...claudeStableModels.find(({ id }) => id === 'claude-opus-5-5'),
  id: 'claude-opus-5-5-MAX',
  short: 'Claude Opus 5.5 MAX',
  description: {
    zh: 'Claude Opus 5.5 对比通道，可与标准通道对比输出',
    en: 'Compare Claude Opus 5.5 outputs with the standard route',
  },
  seoPath: undefined,
  seoPathEn: undefined,
  apiKeyGroupId: 4,
  featured: false,
  showInUsageExample: false,
  mark: 'CO+',
};

const geminiArgonModels = [
  ['gemini-4-argon', 'Gemini 4 Argon', 'GA', 'base'],
  ['gemini-4-argon-high', 'Gemini 4 Argon High', 'GAH', 'high'],
  ['gemini-4-argon-low', 'Gemini 4 Argon Low', 'GAL', 'low'],
  ['gemini-4-argon-medium', 'Gemini 4 Argon Medium', 'GAM', 'medium'],
].map(([id, short, mark, profile]) => ({
  id,
  short,
  vendor: { zh: 'Google Gemini', en: 'Google Gemini' },
  description: {
    zh: `Gemini 4 Argon 文本生成（${profile} 配置）`,
    en: `Gemini 4 Argon text generation (${profile} profile)`,
  },
  input: '待核验',
  output: '待核验',
  priceStatus: 'unverified',
  priceCheckedAt: '2026-11-08',
  priceUnit: { zh: '价格待核验', en: 'Pricing not yet verified' },
  accent: 'cyan',
  mark,
  showOnHomepage: false,
  modality: 'text',
  endpointPath: '/chat/completions',
  billingUnit: { zh: 'Token 计费', en: 'Token billing' },
  maxInputTokens: 128000,
  maxOutputTokens: 32768,
  temperature: 1,
  supportsToolCall: false,
  supportsImages: false,
  supportsReasoning: false,
  onlyReasoning: false,
}));

/** @type {[string, string, string, number, number, string, boolean][]} */
const gemini4PreviewRates = [
  ['hydrogen', 'Hydrogen', 'GH', 1.5, 7.5, '0.075', true],
  ['neon', 'Neon', 'GN', 3, 15, '0.15', true],
  ['carbon', 'Carbon', 'GC', 4, 20, '0.20', false],
];
const gemini4PreviewModels = gemini4PreviewRates.map(([name, label, mark, input, output, cacheRead, preview]) => ({
  id: `gemini-4-${name}`,
  short: `Gemini 4 ${label}`,
  vendor: { zh: 'Google Gemini', en: 'Google Gemini' },
  description: preview
    ? { zh: '文本生成（试用）。同步请求可能超时，流式响应可能为空。', en: 'Text generation (preview). Requests may time out or return an empty stream.' }
    : { zh: 'Gemini 4 Carbon 文本生成', en: 'Gemini 4 Carbon text generation' },
  input: `$${input.toFixed(2)}`,
  output: `$${output.toFixed(2)}`,
  pricingScope: 'sub2api-group',
  priceStatus: 'verified',
  priceSourceUrl: `https://aistudio.google.com/docs/pricing#gemini-4-${name}`,
  priceCheckedAt: '2026-12-02',
  officialPricing: { input, output, cacheRead: Number(cacheRead) },
  groupPriceUnit: {
    zh: `常规组，美元 / 百万 Token，缓存读取 $${cacheRead}`,
    en: `Standard group, USD per million tokens, cache read $${cacheRead}`,
  },
  priceUnit: {
    zh: `Google AI Studio Standard 参考价，美元 / 百万 Token；缓存读取 $${cacheRead}；实际扣费按 API Key 分组`,
    en: `Google AI Studio Standard reference in USD per million tokens; cache read $${cacheRead}; actual charges depend on the API key group`,
  },
  accent: 'cyan',
  mark,
  modality: 'text',
  endpointPath: '/chat/completions',
  billingUnit: { zh: 'Token 计费', en: 'Token billing' },
  maxInputTokens: 128000,
  maxOutputTokens: 32768,
  temperature: 1,
  supportsToolCall: false,
  supportsImages: false,
  supportsReasoning: false,
  onlyReasoning: false,
}));

/** @type {[string, string, number, number, number, number, number, string, string, { zh: string, en: string }, string?, boolean?][]} */
const gptReasoningRates = [
  ['gpt-6.3-astra', 'GPT-6.3 Astra', 8, 40, 0.4, 10, 20, 'violet', 'A63',
    { zh: '复杂编程、视觉设计与研究', en: 'Complex coding, visual design, and research' }, '2026-12-12', true],
  ['gpt-6.2-astra', 'GPT-6.2 Astra', 8, 40, 0.4, 10, 20, 'violet', 'A62',
    { zh: '复杂推理、编程与多步工作流', en: 'Advanced reasoning, coding, and multistep workflows' }],
  ['gpt-6.2-sol', 'GPT-6.2 Sol', 2, 10, 0.1, 2.5, 5, 'orange', 'S62',
    { zh: '日常推理、编程与 Agent 工作流', en: 'Everyday reasoning, coding, and agent workflows' }],
];
const gptReasoningModels = gptReasoningRates.map(([id, short, input, output, cacheRead, cacheWrite30m, cacheWrite12h, accent, mark, description, priceCheckedAt = '2026-12-02', supportsToolCall = false]) => ({
  id, short, description, vendor: { zh: 'OpenAI', en: 'OpenAI' },
  input: `$${input.toFixed(2)}`, output: `$${output.toFixed(2)}`,
  priceStatus: 'verified', priceSourceUrl: `https://developers.openai.com/api/docs/models/${id}`, priceCheckedAt,
  officialPricing: { input, output, cacheRead, cacheWrite30m, cacheWrite12h },
  longContextPricing: { inputThreshold: 272000, inputMultiplier: 2, outputMultiplier: 1.5 },
  priceUnit: {
    zh: `美元 / 百万 Token；缓存读取 $${cacheRead.toFixed(2)}，30m 缓存写入 $${cacheWrite30m.toFixed(2)}，12h 缓存写入 $${cacheWrite12h.toFixed(2)}；输入超过 272,000 Token 时，整笔输入和缓存 2 倍、输出 1.5 倍`,
    en: `USD / MTok; cache read $${cacheRead.toFixed(2)}, 30m cache write $${cacheWrite30m.toFixed(2)}, 12h cache write $${cacheWrite12h.toFixed(2)}; above 272,000 input tokens, input and cache are 2x and output is 1.5x for the full request`,
  },
  accent, mark, modality: 'text', endpointPath: '/chat/completions', billingUnit: { zh: 'Token 计费', en: 'Token billing' },
  maxInputTokens: 922000, maxOutputTokens: 128000,
  supportsToolCall, supportsImages: true, supportsReasoning: true, onlyReasoning: true,
  reasoning: { effort: 'medium', defaultEffort: 'medium', supportedEfforts: ['low', 'medium', 'high', 'xhigh', 'max'], summary: 'auto', canDisableThinking: false },
}));

export const modelCatalog = [
  ...gptReasoningModels,
  {
    id: 'gemini-helium', short: 'Gemini Helium', vendor: { zh: 'Google Gemini', en: 'Google Gemini' },
    description: { zh: '通过对话接口整理长文、提取信息或改写文稿', en: 'Summarize documents, extract details, and rewrite drafts through Chat Completions' },
    input: '$1.50', output: '$7.50',
    officialPricing: { input: 1.5, output: 7.5, cacheRead: 0.075 },
    pricingScope: 'sub2api-group', priceStatus: 'verified', priceCheckedAt: '2026-12-21',
    priceSourceUrl: 'https://cheapbuddy.cc/blog/gemini-helium',
    priceUnit: { zh: '美元 / 百万 Token，缓存读取 $0.075', en: 'USD / MTok, cache read $0.075' },
    accent: 'cyan', mark: 'He', featured: true, launchedAt: '2026-12-21T00:00:00+08:00',
    modality: 'text', endpointPath: '/chat/completions', billingUnit: { zh: 'Token 计费', en: 'Token billing' },
    maxInputTokens: 128000, maxOutputTokens: 32768,
    supportsToolCall: false, supportsImages: false, supportsReasoning: false, onlyReasoning: false,
  },
  {
    id: 'glm-5.3', short: 'GLM 5.3', vendor: { zh: '智谱', en: 'Zhipu' }, description: { zh: '编程、推理与 Agent 工作流', en: 'Coding, reasoning, and Agent workflows' }, input: '$1.40', output: '$4.40', priceStatus: 'verified', priceSourceUrl: 'https://open.bigmodel.cn/pricing', priceCheckedAt: '2026-12-21', priceUnit: { zh: '美元 / 百万 Token，缓存读取 $0.26，缓存写入免费', en: 'USD / MTok, cache read $0.26, cache write free' }, officialPricing: { input: 1.4, output: 4.4, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0.26 }, accent: 'blue', mark: 'G53', showInUsageExample: true, modality: 'text', endpointPath: '/chat/completions', billingUnit: { zh: 'Token 计费', en: 'Token billing' },
    maxInputTokens: 1000000, maxOutputTokens: 32768, temperature: 1,
    supportsToolCall: true, supportsImages: false, supportsReasoning: true, onlyReasoning: false,
    reasoning: { effort: 'high', defaultEffort: 'high', supportedEfforts: ['low', 'medium', 'high', 'xhigh', 'max'], summary: 'auto', canDisableThinking: true },
  },
  {
    id: 'glm-5.3-flash', short: 'GLM 5.3 Flash', vendor: { zh: '智谱', en: 'Zhipu' }, description: { zh: '多模态理解、编程与 Agent 工作流', en: 'Multimodal understanding, coding, and Agent workflows' }, input: '$0.15', output: '$0.50', priceStatus: 'verified', priceSourceUrl: 'https://open.bigmodel.cn/pricing', priceCheckedAt: '2026-12-21', priceUnit: { zh: '美元 / 百万 Token，缓存读取 $0.03，缓存写入免费', en: 'USD / MTok, cache read $0.03, cache write free' }, officialPricing: { input: 0.15, output: 0.5, cacheWrite5m: 0, cacheWrite1h: 0, cacheRead: 0.03 }, accent: 'cyan', mark: 'G53F', modality: 'text', endpointPath: '/chat/completions', billingUnit: { zh: 'Token 计费', en: 'Token billing' },
    maxInputTokens: 1000000, maxOutputTokens: 128000, temperature: 1,
    supportsToolCall: true, supportsImages: true, supportsReasoning: true, onlyReasoning: true,
    reasoning: { effort: 'max', defaultEffort: 'max', supportedEfforts: ['high', 'max'], summary: 'auto', canDisableThinking: false },
  },
  {
    id: 'kimi-k3', short: 'Kimi K3', vendor: { zh: 'Kimi', en: 'Kimi' }, description: { zh: '知识工作与软件工程', en: 'Knowledge work and software engineering' }, input: '$3.00', output: '$15.00', priceStatus: 'verified', priceSourceUrl: 'https://platform.kimi.ai/docs/pricing/chat', priceCheckedAt: '2026-11-11', priceUnit: { zh: '美元 / 百万 Token；缓存读取 $0.30，缓存写入 $3.00', en: 'USD / MTok; cache read $0.30, cache write $3.00' }, officialPricing: { input: 3, output: 15, cacheWrite5m: 3, cacheWrite1h: 3, cacheRead: 0.3 }, accent: 'pink', mark: 'K3', modality: 'text', endpointPath: '/chat/completions', billingUnit: { zh: 'Token 计费', en: 'Token billing' },
    maxInputTokens: 1000000, maxOutputTokens: 131072, temperature: 1,
    supportsToolCall: true, supportsImages: true, supportsReasoning: true, onlyReasoning: true,
    reasoning: { effort: 'max', defaultEffort: 'max', supportedEfforts: ['low', 'high', 'max'], summary: 'auto', canDisableThinking: false },
  },
  {
    id: 'kimi-k3.1-pro', short: 'Kimi K3.1 Pro', vendor: { zh: 'Kimi', en: 'Kimi' },
    description: { zh: '百万上下文、视觉理解、深度推理与 Agent 工具调用', en: 'Million-token context, vision understanding, deep reasoning, and Agent tool use' },
    input: '$2.00', output: '$10.00', priceStatus: 'verified', priceSourceUrl: 'https://platform.kimi.ai/docs/pricing/chat', priceCheckedAt: '2026-10-29',
    priceUnit: {
      zh: '美元 / 百万 Token；缓存写入 $2.00，缓存读取 $0.20',
      en: 'USD / MTok; cache write $2.00, cache read $0.20',
    },
    accent: 'pink', mark: 'K31', showInUsageExample: true, modality: 'text', endpointPath: '/chat/completions', billingUnit: { zh: 'Token 计费', en: 'Token billing' },
    maxInputTokens: 1000000, maxOutputTokens: 131072, temperature: 1,
    supportsToolCall: true, supportsImages: true, supportsReasoning: true, onlyReasoning: true,
    reasoning: { effort: 'max', defaultEffort: 'max', supportedEfforts: ['low', 'high', 'max'], summary: 'auto', canDisableThinking: false },
  },
  {
    id: 'grok-4.7', short: 'Grok 4.7', vendor: { zh: 'xAI', en: 'xAI' }, description: { zh: '代码、Agent 与知识工作', en: 'Coding, Agent workflows, and knowledge work' }, input: '$2.00–$4.00', output: '$6.00–$12.00', priceStatus: 'verified', priceSourceUrl: 'https://docs.x.ai/developers/models/grok-4.7', priceCheckedAt: '2026-09-26', priceUnit: { zh: '美元 / 百万 Token；缓存输入 $0.50 / 百万，超过 200K 上下文费率更高', en: 'USD / MTok; cached input $0.50 / MTok; higher rates above 200K context' }, accent: 'blue', mark: 'GX', featured: true, showOnHomepage: false, showInUsageExample: true, modality: 'text', endpointPath: '/chat/completions', billingUnit: { zh: 'Token 计费', en: 'Token billing' },
    maxInputTokens: 500000, maxOutputTokens: 8192, temperature: 1,
    supportsToolCall: true, supportsImages: true, supportsReasoning: true, onlyReasoning: false,
    reasoning: { effort: 'medium', defaultEffort: 'medium', supportedEfforts: ['low', 'medium', 'high', 'xhigh'], summary: 'auto', canDisableThinking: true },
  },
  {
    id: 'gpt-6-astra', short: 'GPT-6 Astra', vendor: { zh: 'OpenAI', en: 'OpenAI' }, description: { zh: '复杂推理、编程与 Agent 工作流', en: 'Advanced reasoning, coding, and Agent workflows' }, input: '$10.00', output: '$50.00', priceStatus: 'verified', priceSourceUrl: 'https://developers.openai.com/api/docs/pricing', priceCheckedAt: '2026-09-26', priceUnit: { zh: '美元 / 百万 Token；缓存 $1.00，缓存写入 $12.50；超过 272K 输入的长上下文加价', en: 'USD / MTok; cached $1.00, cache write $12.50; higher rates above 272K input tokens' }, accent: 'violet', mark: 'A6', showInUsageExample: true, modality: 'text', endpointPath: '/chat/completions', billingUnit: { zh: 'Token 计费', en: 'Token billing' },
    maxInputTokens: 1050000, maxOutputTokens: 128000, temperature: 1,
    supportsToolCall: true, supportsImages: true, supportsReasoning: true, onlyReasoning: false,
    reasoning: { effort: 'high', defaultEffort: 'high', supportedEfforts: ['low', 'medium', 'high', 'xhigh', 'max'], summary: 'auto', canDisableThinking: true },
  },
  {
    id: 'gpt-6-sol', short: 'GPT-6 Sol', vendor: { zh: 'OpenAI', en: 'OpenAI' }, description: { zh: '高质量编程、推理与 Agent 工作流', en: 'High-quality coding, reasoning, and Agent workflows' }, input: '$2.00', output: '$10.00', priceStatus: 'verified', priceSourceUrl: 'https://developers.openai.com/api/docs/pricing', priceCheckedAt: '2026-09-26', priceUnit: { zh: '美元 / 百万 Token；缓存 $0.20，缓存写入 $2.50；超过 272K 输入的长上下文加价', en: 'USD / MTok; cached $0.20, cache write $2.50; higher rates above 272K input tokens' }, accent: 'orange', mark: 'S6', showInUsageExample: true, modality: 'text', endpointPath: '/chat/completions', billingUnit: { zh: 'Token 计费', en: 'Token billing' },
    maxInputTokens: 1050000, maxOutputTokens: 128000, temperature: 1,
    supportsToolCall: true, supportsImages: true, supportsReasoning: true, onlyReasoning: false,
    reasoning: { effort: 'high', defaultEffort: 'high', supportedEfforts: ['none', 'low', 'medium', 'high', 'xhigh', 'max'], summary: 'auto', canDisableThinking: true },
  },
  {
    id: 'gpt-6.1-sol', short: 'GPT-6.1 Sol', vendor: { zh: 'OpenAI', en: 'OpenAI' }, description: { zh: '高质量编程、推理与 Agent 工作流', en: 'High-quality coding, reasoning, and Agent workflows' }, input: '$2.00', output: '$10.00', priceStatus: 'verified', priceSourceUrl: 'https://developers.openai.com/api/docs/pricing', priceCheckedAt: '2026-09-30', priceUnit: { zh: '美元 / 百万 Token；缓存读取 $0.10，缓存写入 $2.50；超过 272K 输入的长上下文加价', en: 'USD / MTok; cached input $0.10, cache write $2.50; higher rates above 272K input tokens' }, accent: 'orange', mark: 'S61', showInUsageExample: true, modality: 'text', endpointPath: '/chat/completions', billingUnit: { zh: 'Token 计费', en: 'Token billing' },
    maxInputTokens: 922000, maxOutputTokens: 128000, temperature: 1,
    supportsToolCall: true, supportsImages: true, supportsReasoning: true, onlyReasoning: false,
    reasoning: { effort: 'high', defaultEffort: 'high', supportedEfforts: ['low', 'medium', 'high', 'xhigh', 'max'], summary: 'auto', canDisableThinking: false },
  },
  {
    id: 'gpt-6.1-terra', short: 'GPT-6.1 Terra', vendor: { zh: 'OpenAI', en: 'OpenAI' },
    description: { zh: '编程、视觉理解、电脑操作与 Agent 工作流', en: 'Coding, vision, computer use, and Agent workflows' },
    input: '$1.00', output: '$5.00', priceStatus: 'verified', priceSourceUrl: 'https://developers.openai.com/api/docs/models/gpt-6.1-terra', priceCheckedAt: '2026-10-29',
    priceUnit: {
      zh: '美元 / 百万 Token；缓存读取 $0.05，30m 缓存写入 $1.25，12h 缓存写入 $2.50；超过 272K 输入 Token：输入及缓存价格 2 倍，输出价格 1.5 倍',
      en: 'USD / MTok; cache read $0.05, 30m cache write $1.25, 12h cache write $2.50; above 272K input tokens: input/cache 2x, output 1.5x',
    },
    accent: 'yellow', mark: 'T61', showInUsageExample: true, modality: 'text', endpointPath: '/chat/completions', billingUnit: { zh: 'Token 计费', en: 'Token billing' },
    maxInputTokens: 1050000, maxOutputTokens: 128000, temperature: 1,
    supportsToolCall: true, supportsImages: true, supportsReasoning: true, onlyReasoning: false,
    reasoning: { effort: 'medium', defaultEffort: 'medium', supportedEfforts: ['none', 'low', 'medium', 'high', 'xhigh', 'max'], summary: 'auto', canDisableThinking: true },
  },
  {
    id: 'gpt-6-luna', short: 'GPT-6 Luna', vendor: { zh: 'OpenAI', en: 'OpenAI' }, description: { zh: '高性价比日常任务与高频调用', en: 'Efficient everyday tasks and high-volume workloads' }, input: '$0.10', output: '$0.50', priceStatus: 'verified', priceSourceUrl: 'https://developers.openai.com/api/docs/pricing', priceCheckedAt: '2026-09-26', priceUnit: { zh: '美元 / 百万 Token；缓存 $0.01，缓存写入 $0.125；超过 272K 输入的长上下文加价', en: 'USD / MTok; cached $0.01, cache write $0.125; higher rates above 272K input tokens' }, accent: 'yellow', mark: 'L6', modality: 'text', endpointPath: '/chat/completions', billingUnit: { zh: 'Token 计费', en: 'Token billing' },
    maxInputTokens: 1050000, maxOutputTokens: 128000, temperature: 1,
    supportsToolCall: true, supportsImages: true, supportsReasoning: true, onlyReasoning: false,
    reasoning: { effort: 'medium', defaultEffort: 'medium', supportedEfforts: ['none', 'low', 'medium', 'high', 'xhigh', 'max'], summary: 'auto', canDisableThinking: true },
  },
  {
    id: 'gpt-5.6-sol', short: 'GPT-5.6 Sol', vendor: { zh: 'OpenAI', en: 'OpenAI' }, description: { zh: '高质量编程、推理与 Agent 工作流', en: 'High-quality coding, reasoning, and Agent workflows' }, input: '$5.00', output: '$30.00', priceStatus: 'verified', priceSourceUrl: 'https://developers.openai.com/api/docs/pricing', priceCheckedAt: '2026-12-21', priceUnit: { zh: '美元 / 百万 Token，缓存读取 $0.50，缓存写入 $6.25', en: 'USD / MTok, cache read $0.50, cache write $6.25' }, accent: 'orange', mark: 'S56', showInUsageExample: true, modality: 'text', endpointPath: '/chat/completions', billingUnit: { zh: 'Token 计费', en: 'Token billing' },
    maxInputTokens: 1050000, maxOutputTokens: 128000, temperature: 1,
    supportsToolCall: true, supportsImages: true, supportsReasoning: true, onlyReasoning: false,
    reasoning: { effort: 'high', defaultEffort: 'high', supportedEfforts: ['low', 'medium', 'high', 'xhigh', 'max'], summary: 'auto', canDisableThinking: true },
  },
  {
    id: 'gpt-5.6-terra', short: 'GPT-5.6 Terra', vendor: { zh: 'OpenAI', en: 'OpenAI' }, description: { zh: '高性价比长上下文与推理', en: 'Efficient long-context reasoning and coding' }, input: '$2.00', output: '$12.00', priceStatus: 'verified', priceSourceUrl: 'https://developers.openai.com/api/docs/models/gpt-5.6-terra', priceCheckedAt: '2026-09-26', priceUnit: { zh: '美元 / 百万 Token；缓存 $0.20，缓存写入 $2.50；超过 272K 输入的长上下文加价', en: 'USD / MTok; cached $0.20, cache write $2.50; higher rates above 272K input tokens' }, accent: 'yellow', mark: 'T56', showInUsageExample: true, modality: 'text', endpointPath: '/chat/completions', billingUnit: { zh: 'Token 计费', en: 'Token billing' },
    maxInputTokens: 1050000, maxOutputTokens: 128000, temperature: 1,
    supportsToolCall: true, supportsImages: true, supportsReasoning: true, onlyReasoning: false,
    reasoning: { effort: 'high', defaultEffort: 'high', supportedEfforts: ['low', 'medium', 'high', 'xhigh', 'max'], summary: 'auto', canDisableThinking: true },
  },
  {
    id: 'deepseek-flash', short: 'DeepSeek Flash', vendor: { zh: 'DeepSeek', en: 'DeepSeek' }, description: { zh: '百万上下文、多模态理解与 Agent 工具调用', en: 'Million-token context, multimodal understanding, and Agent tool calling' }, input: '$0.003–$0.006 cached · $0.15–$0.30 uncached', output: '$0.60–$1.20', priceStatus: 'verified', priceSourceUrl: 'https://api-docs.deepseek.com/zh-cn/quick_start/pricing/', priceCheckedAt: '2026-12-21', priceUnit: { zh: '美元 / 百万 Token，缓存命中 $0.003/$0.006，未命中 $0.15/$0.30，输出 $0.60/$1.20。工作日高峰时段按 2 倍计费', en: 'USD / MTok, off-peak/peak cache hits $0.003/$0.006, uncached input $0.15/$0.30, output $0.60/$1.20. Weekday peak rates are 2x.' }, accent: 'mint', mark: 'D41', showInUsageExample: true, modality: 'text', endpointPath: '/chat/completions', billingUnit: { zh: 'Token 计费', en: 'Token billing' },
    maxInputTokens: 1000000, maxOutputTokens: 384000, temperature: 1,
    supportsToolCall: true, supportsImages: true, supportsReasoning: true, onlyReasoning: false,
    reasoning: { effort: 'high', defaultEffort: 'high', supportedEfforts: ['low', 'high', 'max'], summary: 'auto', canDisableThinking: true },
  },
  {
    id: 'deepseek-v4.1-flash-1017', short: 'DeepSeek V4.1 Flash 1017', vendor: { zh: 'DeepSeek', en: 'DeepSeek' }, description: { zh: '百万上下文、多模态理解与 Agent 工具调用', en: 'Million-token context, multimodal understanding, and Agent tool calling' }, input: '$0.003–$0.006 cached · $0.15–$0.30 uncached', output: '$0.60–$1.20', priceStatus: 'verified', priceSourceUrl: 'https://api-docs.deepseek.com/zh-cn/quick_start/pricing/', priceCheckedAt: '2026-12-21', priceUnit: { zh: '美元 / 百万 Token，缓存命中 $0.003/$0.006，未命中 $0.15/$0.30，输出 $0.60/$1.20。工作日高峰时段按 2 倍计费', en: 'USD / MTok, off-peak/peak cache hits $0.003/$0.006, uncached input $0.15/$0.30, output $0.60/$1.20. Weekday peak rates are 2x.' }, seoPath: '/model/deepseek-v4-1-flash-1017/', seoPathEn: '/en/model/deepseek-v4-1-flash-1017/', accent: 'mint', mark: 'D417', homepageFeatured: true, showInUsageExample: true, modality: 'text', endpointPath: '/chat/completions', billingUnit: { zh: 'Token 计费', en: 'Token billing' },
    maxInputTokens: 1000000, maxOutputTokens: 384000, temperature: 1,
    supportsToolCall: true, supportsImages: true, supportsReasoning: true, onlyReasoning: false,
    reasoning: { effort: 'high', defaultEffort: 'high', supportedEfforts: ['low', 'high', 'max'], summary: 'auto', canDisableThinking: true },
  },
  {
    id: 'qwen3.8-max', short: 'Qwen 3.8 Max', vendor: { zh: '通义千问', en: 'Qwen' }, description: { zh: '旗舰推理、视觉理解与 Agent 工具调用', en: 'Flagship reasoning, vision, and Agent tool use' }, input: '¥12.00', output: '¥36.00', priceStatus: 'verified', priceSourceUrl: 'https://help.aliyun.com/zh/model-studio/qwen3-8-max', priceCheckedAt: '2026-11-24', priceUnit: { zh: '人民币 / 百万 Token；北京地域缓存命中 ¥1.50，显式缓存创建 ¥15.00，显式缓存命中 ¥1.00', en: 'CNY / MTok; Beijing cached input ¥1.50, explicit cache creation ¥15.00, explicit cache hit ¥1.00' }, accent: 'blue', mark: 'Q38', showInUsageExample: true, modality: 'text', endpointPath: '/chat/completions', billingUnit: { zh: 'Token 计费', en: 'Token billing' },
    maxInputTokens: 991808, maxOutputTokens: 131072, temperature: 1,
    supportsToolCall: true, supportsImages: true, supportsReasoning: true, onlyReasoning: false,
    reasoning: { effort: 'medium', defaultEffort: 'medium', supportedEfforts: ['low', 'medium', 'high'], summary: 'auto', canDisableThinking: true },
  },
  {
    id: 'minimax-m4', short: 'MiniMax M4', vendor: { zh: 'MiniMax', en: 'MiniMax' },
    description: { zh: '编程、视觉理解与工具调用', en: 'Coding, visual understanding, and tool calling' },
    input: '¥5.00', output: '¥20.00', priceStatus: 'verified', priceCheckedAt: '2026-12-04',
    priceSourceUrl: 'https://platform.minimaxi.com/docs/pricing/overview',
    priceUnit: { zh: '人民币 / 百万 Token；缓存读取 ¥0.30', en: 'CNY / MTok; cache read ¥0.30' },
    accent: 'violet', mark: 'M4', featured: true, modality: 'text', endpointPath: '/chat/completions',
    billingUnit: { zh: 'Token 计费', en: 'Token billing' },
    modelSourceUrl: 'https://platform.minimax.io/docs/api-reference/text-openai-api',
    maxInputTokens: 1000000, maxOutputTokens: 32768, temperature: 1,
    supportsToolCall: true, supportsImages: true, supportsReasoning: true, onlyReasoning: true,
    reasoning: { effort: 'low', defaultEffort: 'max', supportedEfforts: ['low', 'medium', 'high', 'xhigh', 'max'], canDisableThinking: false },
  },
  ...geminiArgonModels,
  ...gemini4PreviewModels,
  {
    id: 'jev-latest', short: 'Jev Latest', vendor: { zh: 'TypeSafe', en: 'TypeSafe' },
    description: { zh: '结构化决策、分类与评分；使用原生 System One 接口', en: 'Structured decisions, classification, and scoring through the native System One API' },
    input: '$0.042', output: '$0.00', priceStatus: 'verified', priceSourceUrl: 'https://api.typesafe.ai/docs', priceCheckedAt: '2026-10-30',
    priceUnit: { zh: '美元 / 百万输入 Token；输出免费；不生成自由文本', en: 'USD / MTok input; output is free; does not generate free-form text' },
    accent: 'violet', mark: 'JEV', showInUsageExample: false, modality: 'text', endpointPath: '/systemone', protocols: ['typesafe'],
    apiKeyGroupId: 4, supportedPlatforms: [], billingUnit: { zh: '输入 Token 计费', en: 'Input-token billing' },
    maxInputTokens: 64000, maxOutputTokens: 1, temperature: 1,
    supportsToolCall: false, supportsImages: false, supportsReasoning: false, onlyReasoning: false,
  },
  {
    id: 'gemini-nano-banana-3', short: 'Gemini Nano Banana 3', vendor: { zh: 'Google Gemini', en: 'Google Gemini' },
    description: { zh: '通过 OpenAI 兼容 Chat Completions 接口输出图片', en: 'Image output via OpenAI-compatible Chat Completions' },
    ...imageApiMetadata, accent: 'yellow', mark: 'NB3', modality: 'image', endpointPath: '/chat/completions',
    maxInputTokens: 128000, maxOutputTokens: 1, temperature: 1,
    supportsToolCall: false, supportsImages: true, supportsReasoning: false, onlyReasoning: false,
  },
  {
    id: 'gpt-image-2.5', short: 'GPT Image 2.5', vendor: { zh: 'OpenAI', en: 'OpenAI' }, description: { zh: '图片生成与编辑，使用独立图片接口', en: 'Image generation and editing through the image API' }, ...imageApiMetadata, accent: 'violet', mark: 'IMG', modality: 'image', endpointPath: '/images/generations',
    maxInputTokens: 128000, maxOutputTokens: 1, temperature: 1,
    supportsToolCall: false, supportsImages: true, supportsReasoning: false, onlyReasoning: false,
  },
  {
    id: 'gpt-image-2.6', short: 'GPT Image 2.6', vendor: { zh: 'OpenAI', en: 'OpenAI' }, description: { zh: '图片生成与编辑，使用独立图片接口', en: 'Image generation and editing through the image API' }, ...imageApiMetadata, accent: 'violet', mark: 'I26', featured: true, modality: 'image', endpointPath: '/images/generations',
    launchedAt: '2026-11-05T00:00:00+08:00',
    seoPath: '/model/gpt-image-2-6/', seoPathEn: '/en/model/gpt-image-2-6/',
    maxInputTokens: 128000, maxOutputTokens: 1, temperature: 1,
    supportsToolCall: false, supportsImages: true, supportsReasoning: false, onlyReasoning: false,
  },
  {
    id: 'MiniMax-H3', short: 'MiniMax H3', vendor: { zh: 'MiniMax', en: 'MiniMax' }, description: { zh: '异步视频生成：文生、图生与参考素材生成', en: 'Async text-to-video, image-to-video, and reference-to-video generation' }, input: '$0.08 / 秒', output: '768P', priceStatus: 'verified', priceSourceUrl: 'https://platform.minimax.io/subscribe/token-plan?tab=api-enterprise', priceCheckedAt: '2026-09-26', priceUnit: { zh: '官网 API 参考价：768P 输出；2K 官网价 $0.13/秒。本模型卡展示官网价，不代表本站最终扣款。', en: 'Official API reference: 768P output; 2K is $0.13/sec. This card shows the official rate, not CheapBuddy’s final charge.' }, accent: 'orange', mark: 'H3', featured: true, homepageFeatured: false, modality: 'video', endpointPath: '/videos', billingUnit: { zh: '视频生成 · 官网 768P 参考价', en: 'Video generation · official 768P reference rate' },
    maxInputTokens: 128000, maxOutputTokens: 1, temperature: 1,
    supportsToolCall: false, supportsImages: true, supportsReasoning: false, onlyReasoning: false,
  },
  ...claudeStableModels,
  claudeOpusMaxModel,
].map((model) => ({
  ...model,
  ...(model.modality === 'text' && model.priceStatus === 'verified'
    ? { priceMultiplier: HOMEPAGE_PROMOTION.multiplier }
    : {}),
}));

const monetaryAmountPattern = /([$¥])\s*(\d+(?:\.\d+)?)/g;

function formatConvertedAmount(amount) {
  const rounded = Math.round((amount + Number.EPSILON) * 10000) / 10000;
  const [integer, fraction] = rounded.toFixed(4).split('.');
  return `${integer}.${fraction.replace(/0+$/, '').padEnd(2, '0')}`;
}

function getPriceCurrency(model) {
  if (model.priceStatus !== 'verified') return null;
  const symbols = new Set(`${model.input || ''} ${model.output || ''}`.match(/[$¥]/g) || []);
  if (symbols.size !== 1) return null;
  return symbols.has('$') ? 'USD' : 'CNY';
}

function convertMoneyText(value, fromCurrency, toCurrency) {
  if (!value || !fromCurrency || fromCurrency === toCurrency) return value;
  const fromSymbol = fromCurrency === 'USD' ? '$' : '¥';
  const toSymbol = toCurrency === 'USD' ? '$' : '¥';
  const exchange = fromCurrency === 'USD' ? USD_TO_CNY_RATE : 1 / USD_TO_CNY_RATE;
  return value.replace(monetaryAmountPattern, (match, symbol, amount) => {
    if (symbol !== fromSymbol) return match;
    return `${toSymbol}${formatConvertedAmount(Number(amount) * exchange)}`;
  });
}

function localizePriceText(value, locale) {
  if (!value) return value;
  return locale === 'en'
    ? value.replace(/未缓存/g, 'uncached').replace(/缓存/g, 'cached').replace(/\/\s*秒/g, '/ sec')
    : value.replace(/\/\s*sec\b/g, '/ 秒').replace(/\buncached\b/g, '未缓存').replace(/\bcached\b/g, '缓存');
}

function localizePriceUnit(value, locale, fromCurrency, toCurrency) {
  if (!value || !fromCurrency || fromCurrency === toCurrency) return value;
  // Only CNY -> USD conversion remains: the wallet settles in USD, so model
  // cards must quote USD or the customer rate cannot be compared with the balance.
  const localized = convertMoneyText(value, fromCurrency, toCurrency)
    .replace(/\bCNY\b/g, 'USD')
    .replace(/人民币/g, '美元');
  const note = locale === 'en'
    ? `Reference conversion: 1 USD = ${USD_TO_CNY_RATE} CNY`
    : `参考汇率：1 USD = ${USD_TO_CNY_RATE} CNY`;
  return `${localized}${locale === 'en' ? '; ' : '；'}${note}`;
}

export function getHomepageModels(models = modelCatalog) {
  return models.filter((model) => (!('showOnHomepage' in model) || model.showOnHomepage !== false)
    && (!('supportedPlatforms' in model) || !Array.isArray(model.supportedPlatforms) || model.supportedPlatforms.length > 0));
}

export function isModelRecentlyLaunched(model, now = new Date()) {
  const launchedAt = Date.parse(model?.launchedAt);
  const timestamp = now instanceof Date ? now.getTime() : Date.parse(now);
  return Number.isFinite(launchedAt) && Number.isFinite(timestamp)
    && timestamp >= launchedAt && timestamp < launchedAt + 30 * 24 * 60 * 60 * 1000;
}

export function getHomepageFeaturedModels(models = modelCatalog, limit = 4) {
  const visibleModels = getHomepageModels(models);
  const isFeatured = (model) => model.homepageFeatured ?? model.featured;
  const featuredModels = visibleModels.filter(isFeatured);
  const otherModels = visibleModels.filter((model) => !isFeatured(model));
  return [...featuredModels, ...otherModels].slice(0, limit);
}

// Every balance on CheapBuddy settles in USD, so published model prices are
// quoted in USD in both locales. Native CNY list prices are converted and carry
// a reference-rate note.
const SETTLEMENT_CURRENCY = 'USD';

export function localizeModel(model, language = 'zh') {
  const locale = language === 'en' ? 'en' : 'zh';
  const vendor = typeof model.vendor === 'object' ? model.vendor[locale] || model.vendor.zh : model.vendor;
  const description = typeof model.description === 'object' ? model.description[locale] || model.description.zh : model.description;
  const billingUnit = typeof model.billingUnit === 'object' ? model.billingUnit[locale] || model.billingUnit.zh : model.billingUnit;
  const sourcePriceUnit = typeof model.priceUnit === 'object' ? model.priceUnit[locale] || model.priceUnit.zh : model.priceUnit;
  const fromCurrency = getPriceCurrency(model);
  const input = localizePriceText(convertMoneyText(model.input, fromCurrency, SETTLEMENT_CURRENCY), locale);
  const output = localizePriceText(convertMoneyText(model.output, fromCurrency, SETTLEMENT_CURRENCY), locale);
  const priceUnit = localizePriceUnit(sourcePriceUnit, locale, fromCurrency, SETTLEMENT_CURRENCY);
  const localized = { ...model, vendor, description, billingUnit, input, output, priceUnit };
  // Apply the discount in the source currency before rounding the USD display.
  const retail = getModelRetailPricing({ ...model, priceUnit: model.groupPriceUnit?.[locale] ?? sourcePriceUnit });
  if (!retail) return localized;
  return {
    ...localized,
    retailInput: localizePriceText(convertMoneyText(retail.input, fromCurrency, SETTLEMENT_CURRENCY), locale),
    retailOutput: localizePriceText(convertMoneyText(retail.output, fromCurrency, SETTLEMENT_CURRENCY), locale),
    retailPriceUnit: localizePriceUnit(retail.priceUnit, locale, fromCurrency, SETTLEMENT_CURRENCY),
  };
}

export function localizeModels(models, language = 'zh') {
  return models.map((model) => localizeModel(model, language));
}
