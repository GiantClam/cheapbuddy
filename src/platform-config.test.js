import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildInstallPrompt,
  buildMediaMcpInstallPrompt,
  createPlatformArtifact,
  getMembershipModelsForPlatform,
  MEDIA_MCPB_DOWNLOAD_PATH,
  mediaMcpPlatformOptions,
  platformOptions,
} from './platform-config.js';
import mediaMcpPackage from '@cheapbuddy/media-mcp/package.json' with { type: 'json' };
import { getHomepageModels, localizeModels, modelCatalog } from './models.js';
import { getModelsForAccessMode } from './key-groups.js';
import * as platformHelpers from './platform-config.js';

test('membership models intersect the Key catalog with text and the selected client protocol', () => {
  const models = [
    { id: 'gpt-6-sol', modality: 'text', endpointPath: '/chat/completions' },
    { id: 'claude-sonnet-5-5', modality: 'text', protocols: ['anthropic', 'openai-compatible'] },
    { id: 'gemini-helium', modality: 'text', endpointPath: '/chat/completions' },
    { id: 'chat-only', modality: 'text', endpointPath: '/chat/completions' },
    { id: 'not-entitled', modality: 'text', endpointPath: '/chat/completions' },
    { id: 'gpt-image-2.6', modality: 'image', endpointPath: '/chat/completions' },
    { id: 'MiniMax-H3', modality: 'video' },
  ];
  const catalog = [
    { id: 'gpt-6-sol' }, { id: 'claude-sonnet-5-5' },
    { id: 'gemini-helium', supported_endpoint_types: ['openai-response'] },
    { id: 'chat-only' }, { id: 'gpt-image-2.6' }, { id: 'MiniMax-H3' }, { id: 'unknown' },
  ];
  const ids = (platform, protocol) => getMembershipModelsForPlatform(platform, models, catalog, protocol).map(({ id }) => id);
  assert.deepEqual(ids('workbuddy', 'openai-compatible'), ['gpt-6-sol', 'claude-sonnet-5-5', 'chat-only']);
  assert.deepEqual(ids('opencode', 'anthropic'), ['claude-sonnet-5-5']);
  assert.deepEqual(ids('claude', 'anthropic'), ['claude-sonnet-5-5']);
  assert.deepEqual(ids('codex', 'openai-compatible'), ['gpt-6-sol', 'gemini-helium']);
});

const selectedModels = [
  {
    id: 'glm-5.2',
    short: 'GLM 5.2',
    vendor: 'Zhipu',
    maxInputTokens: 128000,
    maxOutputTokens: 8192,
    temperature: 1,
    supportsToolCall: true,
    supportsImages: false,
    supportsReasoning: true,
    onlyReasoning: false,
    reasoning: { effort: 'max' },
  },
  {
    id: 'MiniMax-M3',
    short: 'MiniMax M3',
    vendor: 'MiniMax',
    maxInputTokens: 128000,
    maxOutputTokens: 8192,
    temperature: 1,
    supportsToolCall: true,
    supportsImages: true,
    supportsReasoning: true,
    onlyReasoning: false,
    reasoning: { effort: 'medium' },
  },
];

const generatedApiKey = ['test', 'api', 'key'].join('-');

const options = {
  apiKey: generatedApiKey,
  baseUrl: 'https://api.cheapbuddy.cc/v1/',
  models: selectedModels,
};

test('generates Nano Banana 3 image metadata with the Chat Completions endpoint', () => {
  const image = modelCatalog.find(({ id }) => id === 'gemini-nano-banana-3');
  assert.ok(image);
  for (const platformId of ['workbuddy', 'opencode', 'codex']) {
    assert.ok(platformHelpers.getModelsForPlatform(platformId, modelCatalog).includes(image));
    const artifact = createPlatformArtifact(platformId, { ...options, models: [selectedModels[0], image] });
    assert.deepEqual(artifact.mediaModels, [{ id: image.id, modality: 'image', endpointPath: '/chat/completions' }]);
    assert.match(buildInstallPrompt(artifact, 'zh'), /gemini-nano-banana-3.*\/chat\/completions/);
    assert.match(buildInstallPrompt(artifact, 'en'), /gemini-nano-banana-3.*\/chat\/completions/);
    const request = platformHelpers.buildConnectionTestRequest(platformId, { baseUrl: options.baseUrl, model: image });
    assert.equal(request.method, 'GET');
    assert.equal(request.isValid({ data: [{ id: image.id }] }), true);
  }
});
const singleModelOptions = { ...options, models: [selectedModels[0]] };
const grokModel = {
  id: 'grok-4.7',
  short: 'Grok 4.7',
  vendor: 'xAI',
  maxInputTokens: 500000,
  maxOutputTokens: 32768,
  temperature: 1,
  supportsToolCall: true,
  supportsImages: true,
  supportsReasoning: true,
  onlyReasoning: false,
  reasoning: { effort: 'high', supportedEfforts: ['low', 'medium', 'high', 'xhigh'] },
};
const gpt6AstraModel = {
  id: 'gpt-6-astra',
  short: 'GPT-6 Astra',
  vendor: 'OpenAI',
  maxInputTokens: 1050000,
  maxOutputTokens: 128000,
  temperature: 1,
  supportsToolCall: true,
  supportsImages: true,
  supportsReasoning: true,
  onlyReasoning: false,
  reasoning: { effort: 'high' },
};

test('publishes every supported target platform', () => {
  assert.deepEqual(platformOptions.map(({ id }) => id), ['workbuddy', 'claude', 'opencode', 'codex']);
  assert.deepEqual(platformOptions.map(({ maxModels }) => maxModels), [null, null, null, null]);
});

test('publishes the four Media MCP host targets with their user-level config paths', () => {
  assert.deepEqual(mediaMcpPlatformOptions.map(({ id }) => id), ['claude-desktop', 'claude', 'opencode', 'codex']);
  assert.equal(mediaMcpPlatformOptions.find(({ id }) => id === 'claude-desktop').windowsPath, '%APPDATA%\\Claude\\claude_desktop_config.json');
  assert.equal(mediaMcpPlatformOptions.find(({ id }) => id === 'claude').configPath, '~/.claude.json');
  assert.equal(mediaMcpPlatformOptions.find(({ id }) => id === 'opencode').configPath, '~/.config/opencode/opencode.json');
  assert.equal(mediaMcpPlatformOptions.find(({ id }) => id === 'codex').configPath, '~/.codex/config.toml');
});

test('does not offer native System One models to chat client config generators', () => {
  const jev = modelCatalog.find(({ id }) => id === 'jev-latest');
  assert.ok(jev);
  for (const platformId of ['workbuddy', 'claude', 'opencode', 'codex']) {
    assert.equal(platformHelpers.getModelsForPlatform(platformId, [jev]).length, 0);
  }
});

test('builds secret-free Media MCP install prompts with host-specific schemas', () => {
  const prompts = Object.fromEntries(['claude-desktop', 'claude', 'opencode', 'codex'].map((id) => [id, buildMediaMcpInstallPrompt(id, 'en')]));

  assert.match(prompts['claude-desktop'], /claude_desktop_config\.json/);
  assert.match(prompts['claude-desktop'], /mcpServers/);
  assert.match(prompts['claude-desktop'], /REPLACE_WITH_YOUR_CHEAPBUDDY_API_KEY/);
  assert.match(prompts['claude-desktop'], /does not reliably expand shell environment syntax/i);
  assert.match(prompts.claude, /\.claude\.json/);
  assert.match(prompts.claude, /CHEAPBUDDY_API_KEY.*\$\{CHEAPBUDDY_API_KEY\}/s);
  assert.match(prompts.opencode, /"mcp"/);
  assert.match(prompts.opencode, /"type": "local"/);
  assert.match(prompts.opencode, /\{env:CHEAPBUDDY_API_KEY\}/);
  assert.match(prompts.codex, /\[mcp_servers\.cheapbuddy_media\]/);
  assert.match(prompts.codex, /CHEAPBUDDY_API_KEY = "\$\{CHEAPBUDDY_API_KEY\}"/);

  for (const prompt of Object.values(prompts)) {
    assert.match(prompt, /registry=https:\/\/registry\.npmjs\.org/);
    assert.match(prompt, new RegExp(`@cheapbuddy/media-mcp@${mediaMcpPackage.version.replaceAll('.', '\\.')}`));
    assert.match(prompt, /CHEAPBUDDY_API_KEY/);
    assert.match(prompt, /backup/i);
    assert.match(prompt, /merge/i);
    assert.match(prompt, /restart/i);
    assert.match(prompt, /tools\/list/);
    assert.doesNotMatch(prompt, /sk-[A-Za-z0-9]|cb_live_[A-Za-z0-9]/);
  }

  assert.match(buildMediaMcpInstallPrompt('claude-code', 'en'), /\.claude\.json/);
  assert.match(prompts['claude-desktop'], /downloads\/cheapbuddy-media\.mcpb/);
  assert.match(prompts.claude, /npm view .*registry\.npmjs\.org/);
  assert.match(prompts.opencode, /returns 404|404/);
  assert.equal(MEDIA_MCPB_DOWNLOAD_PATH, '/downloads/cheapbuddy-media.mcpb');
  assert.throws(() => buildMediaMcpInstallPrompt('workbuddy'), /Unsupported media MCP platform/);
});

test('ships the Claude Desktop MCPB download asset', () => {
  const assetPath = path.resolve(process.cwd(), 'public', MEDIA_MCPB_DOWNLOAD_PATH.slice(1));
  assert.equal(fs.existsSync(assetPath), true);
  assert.ok(fs.statSync(assetPath).size > 100000);
});

test('builds the existing WorkBuddy models file', () => {
  const artifact = createPlatformArtifact('workbuddy', options);
  const config = JSON.parse(artifact.content);

  assert.equal(artifact.filename, 'models.json');
  assert.equal(artifact.configPath, '~/.workbuddy/models.json');
  assert.equal(config.models.length, 2);
  assert.equal(config.models[0].url, 'https://api.cheapbuddy.cc/v1/chat/completions');
  assert.equal(config.models[0].apiKey, options.apiKey);
  assert.equal(config.models[0].id, 'glm-5.2');
  assert.equal(config.models[0].name, 'CheapBuddy');
  assert.equal(config.models[0].vendor, 'Zhipu');
  assert.deepEqual(config.availableModels, ['glm-5.2', 'MiniMax-M3']);
  assert.match(buildInstallPrompt(artifact), /vendor 是普通字符串/);
});

test('requires reasoning with a high default for GPT-6 Astra and Sol in WorkBuddy exports', () => {
  const astra = modelCatalog.find(({ id }) => id === 'gpt-6-astra');
  const sol = modelCatalog.find(({ id }) => id === 'gpt-6-sol');
  const luna = modelCatalog.find(({ id }) => id === 'gpt-6-luna');
  const artifact = createPlatformArtifact('workbuddy', { ...options, models: [astra, sol, luna] });
  const [configuredAstra, configuredSol, configuredLuna] = JSON.parse(artifact.content).models;

  for (const [configured, original] of [[configuredAstra, astra], [configuredSol, sol]]) {
    assert.equal(configured.id, original.id);
    assert.equal(configured.supportsReasoning, true);
    assert.equal(configured.onlyReasoning, true);
    assert.deepEqual(configured.reasoning, {
      ...original.reasoning,
      effort: 'high',
      defaultEffort: 'high',
      supportedEfforts: ['low', 'medium', 'high', 'xhigh', 'max'],
      canDisableThinking: false,
    });
  }
  assert.equal(astra.reasoning.canDisableThinking, true);
  assert.equal(sol.reasoning.canDisableThinking, true);
  assert.equal(configuredLuna.onlyReasoning, luna.onlyReasoning);
  assert.deepEqual(configuredLuna.reasoning, {
    ...luna.reasoning,
    supportedEfforts: ['low', 'medium', 'high', 'xhigh', 'max'],
  });
  assert.ok(buildInstallPrompt(artifact).endsWith(artifact.content));
});

test('WorkBuddy Claude exports include the gateway-supported effort controls', () => {
  const manual = ['medium', 'high', 'max'];
  const adaptive = ['low', 'medium', 'high', 'xhigh', 'max'];
  const profiles = [
    ['claude-fable-5', 'high', manual, false],
    ['claude-fable-5-1', 'high', manual, false],
    ['claude-fable-5-2', 'high', adaptive, false],
    ['claude-opus-5', 'high', manual, false],
    ['claude-opus-5-5', 'medium', adaptive, false],
    ['claude-opus-5-5-MAX', 'medium', adaptive, false],
    ['claude-opus-5-6', 'medium', adaptive, false],
    ['claude-sonnet-5', 'high', manual, false],
    ['claude-sonnet-5-5', 'high', adaptive, true],
    ['claude-sonnet-5-6', 'medium', adaptive, false],
    ['claude-haiku-5-5', 'medium', adaptive, true],
  ];
  const models = profiles.map(([id]) => modelCatalog.find((model) => model.id === id));
  const artifact = createPlatformArtifact('workbuddy', { ...options, models });
  const exported = JSON.parse(artifact.content).models;
  assert.equal(exported.length, profiles.length);

  for (const [index, model] of exported.entries()) {
    const [id, effort, supportedEfforts, canDisableThinking] = profiles[index];
    assert.equal(model.id, id);
    assert.equal(model.url, 'https://api.cheapbuddy.cc/v1/chat/completions', id);
    assert.equal(model.supportsReasoning, true, id);
    assert.equal(model.onlyReasoning, !canDisableThinking, id);
    assert.deepEqual(model.reasoning, { effort, defaultEffort: effort, supportedEfforts, canDisableThinking }, id);
  }
  assert.ok(buildInstallPrompt(artifact).endsWith(artifact.content));
});

test('the full WorkBuddy catalog exports coherent reasoning controls', () => {
  const models = platformHelpers.getModelsForPlatform('workbuddy', modelCatalog);
  const artifact = createPlatformArtifact('workbuddy', { ...options, models });
  const config = JSON.parse(artifact.content);

  for (const model of config.models) {
    const levels = model.reasoning?.supportedEfforts ?? [];
    if (!levels.length) continue;

    assert.equal(model.supportsReasoning, true, model.id);
    assert.equal(model.onlyReasoning, model.reasoning.canDisableThinking === false, model.id);
    assert.equal(model.reasoning.effort, model.reasoning.defaultEffort, model.id);
    assert.ok(levels.includes(model.reasoning.defaultEffort), model.id);
    assert.ok(!levels.includes('none'), model.id);
    assert.equal(new Set(levels).size, levels.length, model.id);
    assert.equal(model.compat.thinkingFormat, 'openai', model.id);
    assert.equal(model.compat.supportsReasoningEffort, true, model.id);
    assert.deepEqual(model.thinkingLevelMap, {
      off: model.reasoning.canDisableThinking ? 'none' : null,
      minimal: null,
      low: null,
      medium: null,
      high: null,
      ...Object.fromEntries(levels.map((level) => [level, level])),
    }, model.id);
  }
  assert.deepEqual(config.availableModels, models.filter(({ modality }) => modality === 'text').map(({ id }) => id));
});

test('WorkBuddy exports audited provider effort levels without guessing Gemini supplier controls', () => {
  const models = platformHelpers.getModelsForPlatform('workbuddy', modelCatalog);
  const artifact = createPlatformArtifact('workbuddy', { ...options, models });
  const exported = new Map(JSON.parse(artifact.content).models.map((model) => [model.id, model]));
  const threeLevels = ['low', 'high', 'max'];
  const fullLevels = ['low', 'medium', 'high', 'xhigh', 'max'];
  const profiles = [
    ['gpt-6.1-sol', 'high', fullLevels, false],
    ['gpt-5.6-terra', 'high', fullLevels, true],
    ['glm-5.3', 'high', threeLevels, false],
    ['glm-5.3-flash', 'max', threeLevels, false],
    ['kimi-k3', 'max', threeLevels, false],
    ['kimi-k3.1-pro', 'max', threeLevels, false],
    ['deepseek-flash', 'high', threeLevels, true],
    ['deepseek-v4.1-flash-1017', 'high', threeLevels, true],
    ['grok-4.7', 'medium', ['low', 'medium', 'high', 'xhigh'], false],
    ['minimax-m4', 'max', fullLevels, false],
    ['qwen3.8-max', 'medium', ['low', 'medium', 'xhigh'], true],
  ];
  for (const [id, effort, supportedEfforts, canDisableThinking] of profiles) {
    const { reasoning } = exported.get(id);
    assert.equal(reasoning.defaultEffort, effort, id);
    assert.deepEqual(reasoning.supportedEfforts, supportedEfforts, id);
    assert.equal(reasoning.canDisableThinking, canDisableThinking, id);
  }

  const gemini = [...exported.values()].filter(({ id }) => id.startsWith('gemini-'));
  assert.ok(gemini.length > 0);
  for (const model of gemini) {
    assert.equal(model.reasoning, undefined, model.id);
    assert.equal(model.thinkingLevelMap, undefined, model.id);
  }
});

test('WorkBuddy setup prompts cover the conversation thinking setting', () => {
  const artifact = createPlatformArtifact('workbuddy', options);

  assert.match(buildInstallPrompt(artifact, 'zh'), /完整替换对应模型条目.*reasoning、compat 和 thinkingLevelMap/);
  assert.match(buildInstallPrompt(artifact, 'en'), /Replace each selected model entry in full.*reasoning, compat, and thinkingLevelMap/);
  assert.match(buildInstallPrompt(artifact, 'zh'), /会话.*思考强度.*思考模式.*reasoning\.defaultEffort/s);
  assert.match(buildInstallPrompt(artifact, 'en'), /conversation.*Thinking Intensity.*Thinking Mode.*reasoning\.defaultEffort/s);
  assert.doesNotMatch(buildInstallPrompt(createPlatformArtifact('opencode', options), 'en'), /Thinking Intensity/);
});

test('normalizes localized vendor objects for WorkBuddy', () => {
  const artifact = createPlatformArtifact('workbuddy', {
    ...singleModelOptions,
    models: [{ ...selectedModels[0], vendor: { zh: '智谱', en: 'Zhipu' } }],
  });

  assert.equal(JSON.parse(artifact.content).models[0].vendor, '智谱');
});

test('a stale membership catalog cannot restore GPT-5.6 Sol to generated configs', () => {
  const catalog = ['gpt-5.6-sol', 'gpt-5.6-terra'].map((id) => ({
    id, supported_endpoint_types: ['openai', 'openai-response'],
  }));
  const displayModels = localizeModels(modelCatalog, 'en');

  for (const platform of ['workbuddy', 'opencode', 'codex']) {
    const models = getMembershipModelsForPlatform(platform, displayModels, catalog, 'openai-compatible');
    assert.deepEqual(models.map(({ id }) => id), ['gpt-5.6-terra'], platform);
    const { content } = createPlatformArtifact(platform, { ...options, models });
    assert.match(content, /gpt-5\.6-terra/);
    assert.doesNotMatch(content, /gpt-5\.6-sol/i);
  }
});

test('builds a Claude Code user gateway config using the Messages endpoint base', () => {
  const claudeModel = modelCatalog.find(({ id }) => id === 'claude-sonnet-5-5');
  const artifact = createPlatformArtifact('claude', { ...options, models: [claudeModel] });
  const config = JSON.parse(artifact.content);

  assert.equal(artifact.filename, 'settings.json');
  assert.equal(artifact.configPath, '~/.claude/settings.json');
  assert.equal(config.env.ANTHROPIC_BASE_URL, 'https://api.cheapbuddy.cc/v1');
  assert.equal(config.env.ANTHROPIC_AUTH_TOKEN, options.apiKey);
  assert.equal(config.env.ANTHROPIC_MODEL, claudeModel.id);
  assert.equal(config.env.ANTHROPIC_DEFAULT_HAIKU_MODEL, undefined);
  assert.equal(config.env.CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY, '1');
  assert.match(buildInstallPrompt(artifact), /ANTHROPIC_BASE_URL.*原有.*\/v1/);
});

test('builds an OpenCode provider with all selected models', () => {
  const artifact = createPlatformArtifact('opencode', options);
  const config = JSON.parse(artifact.content);
  const provider = config.provider.cheapbuddy;

  assert.equal(artifact.filename, 'opencode.json');
  assert.equal(artifact.configPath, '~/.config/opencode/opencode.json');
  assert.equal(config.model, 'cheapbuddy/glm-5.2');
  assert.equal(provider.npm, '@ai-sdk/openai-compatible');
  assert.equal(provider.options.baseURL, 'https://api.cheapbuddy.cc/v1');
  assert.equal(provider.options.apiKey, options.apiKey);
  assert.deepEqual(Object.keys(provider.models), ['glm-5.2', 'MiniMax-M3']);
  assert.equal(provider.models['glm-5.2'].id, 'glm-5.2');
  assert.equal(provider.models['glm-5.2'].tool_call, true);
  assert.deepEqual(provider.models['glm-5.2'].modalities, {
    input: ['text'],
    output: ['text'],
  });
  assert.deepEqual(provider.models['glm-5.2'].interleaved, { field: 'reasoning_content' });
  assert.deepEqual(provider.models['MiniMax-M3'].modalities.input, ['text', 'image']);
  assert.equal(config.providers, undefined);
  assert.match(buildInstallPrompt(artifact), /provider.*npm.*options/);
  assert.match(buildInstallPrompt(artifact, 'en'), /obsolete.*providers.*package.*settings/);
});

test('builds a Codex Responses API provider with the first model as default', () => {
  const artifact = createPlatformArtifact('codex', { ...options, models: [selectedModels[0]] });

  assert.equal(artifact.filename, 'config.toml');
  assert.equal(artifact.configPath, '~/.codex/config.toml');
  assert.match(artifact.content, /^model = "glm-5\.2"/m);
  assert.match(artifact.content, /^model_provider = "cheapbuddy"/m);
  assert.match(artifact.content, /^base_url = "https:\/\/api\.cheapbuddy\.cc\/v1"/m);
  assert.match(artifact.content, /^wire_api = "responses"/m);
  assert.match(artifact.content, new RegExp(`^http_headers = \\{ Authorization = "Bearer ${generatedApiKey}" \\}$`, 'm'));
  assert.doesNotMatch(artifact.content, /experimental_bearer_token/);
  assert.match(buildInstallPrompt(artifact, 'en'), new RegExp(`Authorization.*Bearer ${generatedApiKey}`, 's'));
  assert.match(buildInstallPrompt(artifact, 'en'), /user-level.*config\.toml/);
});

test('keeps Grok 4.7 in generated platform configurations', () => {
  const grokOptions = { ...options, models: [grokModel] };

  const workbuddy = JSON.parse(createPlatformArtifact('workbuddy', grokOptions).content);
  const opencode = JSON.parse(createPlatformArtifact('opencode', grokOptions).content);
  const codex = createPlatformArtifact('codex', grokOptions).content;

  assert.equal(workbuddy.models[0].id, 'grok-4.7');
  assert.equal(workbuddy.models[0].maxInputTokens, 500000);
  assert.equal(opencode.provider.cheapbuddy.models['grok-4.7'].limit.context, 500000);
  assert.throws(() => createPlatformArtifact('claude', grokOptions), /Claude Code requires Claude models/i);
  assert.match(codex, /^model = "grok-4\.7"/m);
});

test('keeps GPT-6 Astra in every generated platform configuration', () => {
  const astraOptions = { ...options, models: [gpt6AstraModel] };

  const workbuddy = JSON.parse(createPlatformArtifact('workbuddy', astraOptions).content);
  const opencode = JSON.parse(createPlatformArtifact('opencode', astraOptions).content);
  const codex = createPlatformArtifact('codex', astraOptions).content;

  assert.equal(workbuddy.models[0].id, 'gpt-6-astra');
  assert.equal(workbuddy.models[0].name, 'CheapBuddy');
  assert.equal(opencode.provider.cheapbuddy.models['gpt-6-astra'].id, 'gpt-6-astra');
  assert.equal(opencode.provider.cheapbuddy.models['gpt-6-astra'].limit.context, 1050000);
  assert.throws(() => createPlatformArtifact('claude', astraOptions), /Claude Code requires Claude models/i);
  assert.match(codex, /^model = "gpt-6-astra"/m);
});

test('exports GPT-6.3 Astra with its public ID and token limits', () => {
  const id = 'gpt-6.3-astra';
  const model = modelCatalog.find((entry) => entry.id === id);
  const astraOptions = { ...options, models: [model] };

  const workbuddy = JSON.parse(createPlatformArtifact('workbuddy', astraOptions).content);
  const opencode = JSON.parse(createPlatformArtifact('opencode', astraOptions).content);
  const codex = createPlatformArtifact('codex', astraOptions).content;

  assert.deepEqual(workbuddy.availableModels, [id]);
  assert.equal(workbuddy.models[0].id, id);
  assert.equal(workbuddy.models[0].maxInputTokens, 922000);
  assert.equal(workbuddy.models[0].maxOutputTokens, 128000);
  assert.equal(opencode.model, `cheapbuddy/${id}`);
  assert.deepEqual(opencode.provider.cheapbuddy.models[id].limit, { context: 922000, output: 128000 });
  assert.match(codex, /^model = "gpt-6\.3-astra"$/m);
  assert.match(codex, /^wire_api = "responses"$/m);
  assert.deepEqual(platformHelpers.getModelsForPlatform('claude', [model]), []);
});

test('keeps GPT-6.1 Sol in every generated platform configuration', () => {
  const sol61Model = modelCatalog.find(({ id }) => id === 'gpt-6.1-sol');
  const sol61Options = { ...options, models: [sol61Model] };

  const workbuddy = JSON.parse(createPlatformArtifact('workbuddy', sol61Options).content);
  const opencode = JSON.parse(createPlatformArtifact('opencode', sol61Options).content);
  const codex = createPlatformArtifact('codex', sol61Options).content;

  assert.equal(workbuddy.models[0].id, 'gpt-6.1-sol');
  assert.equal(workbuddy.models[0].maxInputTokens, 922000);
  assert.equal(opencode.provider.cheapbuddy.models['gpt-6.1-sol'].id, 'gpt-6.1-sol');
  assert.equal(opencode.provider.cheapbuddy.models['gpt-6.1-sol'].limit.context, 922000);
  assert.throws(() => createPlatformArtifact('claude', sol61Options), /Claude Code requires Claude models/i);
  assert.match(codex, /^model = "gpt-6\.1-sol"/m);
});

test('GPT-6.1 Terra exports its public ID, limits and capabilities to supported clients', () => {
  const terra = modelCatalog.find(({ id }) => id === 'gpt-6.1-terra');
  assert.ok(terra, 'the generator must use the real public catalog entry');
  const terraOptions = { ...options, models: [terra] };
  const workbuddy = JSON.parse(createPlatformArtifact('workbuddy', terraOptions).content);
  const opencode = JSON.parse(createPlatformArtifact('opencode', terraOptions).content);
  const codex = createPlatformArtifact('codex', terraOptions).content;

  assert.deepEqual(workbuddy.availableModels, ['gpt-6.1-terra']);
  assert.equal(workbuddy.models[0].id, 'gpt-6.1-terra');
  assert.equal(workbuddy.models[0].url, 'https://api.cheapbuddy.cc/v1/chat/completions');
  assert.deepEqual([workbuddy.models[0].maxInputTokens, workbuddy.models[0].maxOutputTokens], [1050000, 128000]);
  assert.equal(workbuddy.models[0].supportsImages, true);
  assert.equal(workbuddy.models[0].supportsToolCall, true);
  assert.equal(workbuddy.models[0].reasoning.defaultEffort, 'medium');
  assert.deepEqual(workbuddy.models[0].reasoning.supportedEfforts, ['low', 'medium', 'high', 'xhigh', 'max']);
  assert.equal(workbuddy.models[0].thinkingLevelMap.off, 'none');
  assert.equal(opencode.model, 'cheapbuddy/gpt-6.1-terra');
  const openCodeModel = opencode.provider.cheapbuddy.models['gpt-6.1-terra'];
  assert.equal(openCodeModel.id, 'gpt-6.1-terra');
  assert.deepEqual(openCodeModel.limit, { context: 1050000, output: 128000 });
  assert.deepEqual(openCodeModel.modalities, { input: ['text', 'image'], output: ['text'] });
  assert.equal(openCodeModel.tool_call, true);
  assert.equal(openCodeModel.reasoning, true);
  assert.match(codex, /^model = "gpt-6\.1-terra"/m);
  assert.match(codex, /^model_context_window = 1050000/m);
  assert.match(codex, /^wire_api = "responses"/m);

  for (const platformId of ['workbuddy', 'opencode', 'codex']) {
    assert.ok(platformHelpers.getModelsForPlatform(platformId, modelCatalog).some(({ id }) => id === terra.id));
    const request = platformHelpers.buildConnectionTestRequest(platformId, { baseUrl: options.baseUrl, model: terra });
    assert.equal(request.body.model, 'gpt-6.1-terra');
    assert.equal(request.url, `https://api.cheapbuddy.cc/v1/${platformId === 'codex' ? 'responses' : 'chat/completions'}`);
  }
  assert.ok(!platformHelpers.getModelsForPlatform('claude', modelCatalog).some(({ id }) => id === terra.id));
  assert.throws(() => createPlatformArtifact('claude', terraOptions), /Claude Code requires Claude models/i);
});

test('Kimi K3.1 Pro exports its public ID and native capability limits', () => {
  const kimi = modelCatalog.find(({ id }) => id === 'kimi-k3.1-pro');
  assert.ok(kimi);
  const kimiOptions = { ...options, models: [kimi] };
  const workbuddy = JSON.parse(createPlatformArtifact('workbuddy', kimiOptions).content);
  const opencode = JSON.parse(createPlatformArtifact('opencode', kimiOptions).content);
  const codex = createPlatformArtifact('codex', kimiOptions).content;

  assert.deepEqual(workbuddy.availableModels, ['kimi-k3.1-pro']);
  assert.equal(workbuddy.models[0].id, 'kimi-k3.1-pro');
  assert.deepEqual([workbuddy.models[0].maxInputTokens, workbuddy.models[0].maxOutputTokens], [1000000, 131072]);
  assert.equal(workbuddy.models[0].supportsImages, true);
  assert.equal(workbuddy.models[0].supportsToolCall, true);
  assert.equal(opencode.model, 'cheapbuddy/kimi-k3.1-pro');
  assert.deepEqual(opencode.provider.cheapbuddy.models['kimi-k3.1-pro'].limit, { context: 1000000, output: 131072 });
  assert.deepEqual(opencode.provider.cheapbuddy.models['kimi-k3.1-pro'].modalities, { input: ['text', 'image'], output: ['text'] });
  assert.match(codex, /^model = "kimi-k3\.1-pro"/m);
  for (const platformId of ['workbuddy', 'opencode', 'codex']) {
    const request = platformHelpers.buildConnectionTestRequest(platformId, { baseUrl: options.baseUrl, model: kimi });
    assert.equal(request.body.model, 'kimi-k3.1-pro');
  }
});

test('exports MiniMax M4 and probes its exact public ID on compatible clients', () => {
  const id = 'minimax-m4';
  const model = modelCatalog.find((entry) => entry.id === id);
  assert.ok(model);
  const modelOptions = { ...options, models: [model] };
  const baseUrl = 'https://api.cheapbuddy.cc/v1';
  const workBuddy = JSON.parse(createPlatformArtifact('workbuddy', modelOptions).content);
  assert.deepEqual(workBuddy.availableModels, [id]);
  assert.equal(workBuddy.models[0].id, id);
  assert.equal(workBuddy.models[0].url, `${baseUrl}/chat/completions`);
  assert.deepEqual([workBuddy.models[0].maxInputTokens, workBuddy.models[0].maxOutputTokens], [1000000, 32768]);

  const openCode = JSON.parse(createPlatformArtifact('opencode', modelOptions).content);
  const provider = openCode.provider.cheapbuddy;
  assert.equal(openCode.model, `cheapbuddy/${id}`);
  assert.equal(provider.npm, '@ai-sdk/openai-compatible');
  assert.equal(provider.models[id].id, id);
  assert.deepEqual(provider.models[id].limit, { context: 1000000, output: 32768 });
  assert.deepEqual(provider.models[id].modalities, { input: ['text', 'image'], output: ['text'] });

  const codex = createPlatformArtifact('codex', modelOptions).content;
  assert.match(codex, /^model = "minimax-m4"$/m);
  assert.match(codex, /^model_context_window = 1000000$/m);
  assert.match(codex, /^wire_api = "responses"$/m);
  const codexModels = platformHelpers.getModelsForPlatform('codex', modelCatalog);
  const codexWithAllModels = createPlatformArtifact('codex', { ...options, models: codexModels });
  assert.equal(codexWithAllModels.defaultModelId, codexModels[0].id);
  assert.match(codexWithAllModels.content, /^# Selected CheapBuddy models .*"minimax-m4"/m);

  for (const platformId of ['workbuddy', 'opencode', 'codex']) {
    assert.ok(platformHelpers.getModelsForPlatform(platformId, modelCatalog).includes(model));
    const request = platformHelpers.buildConnectionTestRequest(platformId, { model, baseUrl });
    assert.equal(request.body.model, id);
    assert.equal(request.body.stream, true);
    assert.equal(request.url, `${baseUrl}${platformId === 'codex' ? '/responses' : '/chat/completions'}`);
  }
});

test('uses deepseek-flash in every generated client configuration and connection probe', () => {
  const deepseek = modelCatalog.find(({ id }) => id === 'deepseek-flash');
  assert.ok(deepseek);
  const deepseekOptions = { ...options, models: [{ ...deepseek, providerModelId: 'deepseek-v4.1-flash-1017' }] };

  const workbuddy = JSON.parse(createPlatformArtifact('workbuddy', deepseekOptions).content);
  const opencode = JSON.parse(createPlatformArtifact('opencode', deepseekOptions).content);
  const codex = createPlatformArtifact('codex', deepseekOptions).content;

  assert.equal(workbuddy.models[0].id, 'deepseek-flash');
  assert.deepEqual(workbuddy.availableModels, ['deepseek-flash']);
  assert.equal(opencode.model, 'cheapbuddy/deepseek-flash');
  assert.equal(opencode.provider.cheapbuddy.models['deepseek-flash'].id, 'deepseek-flash');
  assert.equal(opencode.provider.cheapbuddy.models['deepseek-flash'].name, 'DeepSeek Flash');
  assert.throws(() => createPlatformArtifact('claude', deepseekOptions), /Claude Code requires Claude models/i);
  assert.match(codex, /^model = "deepseek-flash"/m);
  for (const platform of ['workbuddy', 'opencode', 'codex']) {
    assert.doesNotMatch(createPlatformArtifact(platform, deepseekOptions).content, /deepseek\/deepseek-v4\.1-flash/);
  }
  assert.equal(platformHelpers.buildConnectionTestRequest('workbuddy', {
    baseUrl: options.baseUrl,
    model: deepseek,
  }).body.model, 'deepseek-flash');
});

test('publishes DeepSeek V4.1 Flash 1017 in every generated client configuration', () => {
  const deepseek1017 = modelCatalog.find(({ id }) => id === 'deepseek-v4.1-flash-1017');
  assert.ok(deepseek1017);
  const deepseekOptions = { ...options, models: [deepseek1017] };

  const workbuddy = JSON.parse(createPlatformArtifact('workbuddy', deepseekOptions).content);
  const opencode = JSON.parse(createPlatformArtifact('opencode', deepseekOptions).content);
  const codex = createPlatformArtifact('codex', deepseekOptions).content;

  assert.equal(workbuddy.models[0].id, 'deepseek-v4.1-flash-1017');
  assert.deepEqual(workbuddy.availableModels, ['deepseek-v4.1-flash-1017']);
  assert.equal(opencode.model, 'cheapbuddy/deepseek-v4.1-flash-1017');
  assert.equal(opencode.provider.cheapbuddy.models['deepseek-v4.1-flash-1017'].id, 'deepseek-v4.1-flash-1017');
  assert.throws(() => createPlatformArtifact('claude', deepseekOptions), /Claude Code requires Claude models/i);
  assert.match(codex, /^model = "deepseek-v4\.1-flash-1017"/m);
  assert.equal(platformHelpers.buildConnectionTestRequest('workbuddy', {
    baseUrl: options.baseUrl,
    model: deepseek1017,
  }).body.model, 'deepseek-v4.1-flash-1017');
});

test('copy configuration keeps public and canonical DeepSeek IDs in both languages', () => {
  for (const id of ['deepseek-v4.1-flash-1017', 'deepseek-flash']) {
    const deepseek = modelCatalog.find((model) => model.id === id);
    assert.ok(deepseek);
    for (const platformId of ['workbuddy', 'opencode', 'codex']) {
      const artifact = createPlatformArtifact(platformId, { ...options, models: [deepseek] });
      assert.equal(artifact.defaultModelId, id);
      for (const language of ['zh', 'en']) {
        const prompt = buildInstallPrompt(artifact, language);
        assert.ok(prompt.includes(id));
        assert.doesNotMatch(prompt, /deepseek-4\.1-flash-1017/);
        assert.doesNotMatch(prompt, /deepseek\/deepseek-v4\.1-flash/);
      }
      assert.equal(platformHelpers.buildConnectionTestRequest(platformId, {
        baseUrl: options.baseUrl, model: deepseek,
      }).body.model, id);
    }
  }
});

test('keeps media models selectable with their native endpoints and capabilities', () => {
  const textModel = { ...selectedModels[0] };
  const mediaModels = [
    {
      id: 'gpt-image-2.5', short: 'GPT Image 2.5', vendor: 'OpenAI', modality: 'image', endpointPath: '/images/generations',
      maxInputTokens: 128000, maxOutputTokens: 1, temperature: 1, supportsToolCall: false, supportsImages: true, supportsReasoning: false, onlyReasoning: false,
    },
    {
      id: 'MiniMax-H3', short: 'MiniMax H3', vendor: 'MiniMax', modality: 'video', endpointPath: '/videos',
      maxInputTokens: 128000, maxOutputTokens: 1, temperature: 1, supportsToolCall: false, supportsImages: true, supportsReasoning: false, onlyReasoning: false,
    },
  ];
  const optionsWithMedia = { ...options, models: [textModel, ...mediaModels] };
  const workbuddy = JSON.parse(createPlatformArtifact('workbuddy', optionsWithMedia).content);
  const opencode = JSON.parse(createPlatformArtifact('opencode', optionsWithMedia).content);
  const prompt = buildInstallPrompt(createPlatformArtifact('workbuddy', optionsWithMedia));

  assert.deepEqual(workbuddy.models.map(({ id }) => id), ['glm-5.2']);
  assert.deepEqual(workbuddy.availableModels, ['glm-5.2']);
  assert.doesNotMatch(JSON.stringify(workbuddy), /MiniMax-H3|gpt-image-2\.5/);
  assert.deepEqual(opencode.provider.cheapbuddy.models['gpt-image-2.5'].modalities.output, ['image']);
  assert.deepEqual(opencode.provider.cheapbuddy.models['MiniMax-H3'].modalities.output, ['video']);
  assert.match(prompt, /媒体模型不会写入 WorkBuddy 的文本模型配置/);
  assert.match(prompt, /gpt-image-2\.5.*\/images\/generations/);
  assert.match(prompt, /MiniMax-H3.*\/videos/);
});

test('verified model catalog entries are included in WorkBuddy text configuration by canonical ID', () => {
  const ids = ['glm-5.3-flash', 'gpt-6-sol', 'gpt-6.1-sol', 'gpt-6-luna', 'qwen3.8-max'];
  const models = modelCatalog.filter(({ id }) => ids.includes(id));
  const workbuddy = JSON.parse(createPlatformArtifact('workbuddy', { ...options, models }).content);

  assert.deepEqual(workbuddy.availableModels, ids);
  assert.deepEqual(workbuddy.models.map(({ id }) => id), ids);
  assert.ok(workbuddy.models.every(({ url }) => url === 'https://api.cheapbuddy.cc/v1/chat/completions'));
});

test('rejects a WorkBuddy configuration that contains only media models', () => {
  const mediaOnly = {
    ...options,
    models: [{
      id: 'MiniMax-H3', short: 'MiniMax H3', vendor: 'MiniMax', modality: 'video', endpointPath: '/videos',
      maxInputTokens: 128000, maxOutputTokens: 1, temperature: 1, supportsToolCall: false, supportsImages: true, supportsReasoning: false, onlyReasoning: false,
    }],
  };

  assert.throws(() => createPlatformArtifact('workbuddy', mediaOnly), /at least one text model/i);
});

test('rejects invalid generator inputs', () => {
  assert.throws(() => createPlatformArtifact('codex', { ...options, models: [] }), /model/i);
  assert.throws(() => createPlatformArtifact('unknown', options), /platform/i);
  assert.throws(() => createPlatformArtifact('codex', { ...singleModelOptions, baseUrl: 'not a URL' }), /URL/i);
  assert.throws(() => createPlatformArtifact('codex', { ...singleModelOptions, baseUrl: 'http://api.cheapbuddy.cc/v1' }), /HTTPS/i);
  assert.throws(() => createPlatformArtifact('codex', { ...singleModelOptions, models: [{ ...selectedModels[0], maxInputTokens: 0 }] }), /maxInputTokens/i);
  assert.throws(() => createPlatformArtifact('workbuddy', { ...options, models: [selectedModels[0], { ...selectedModels[0] }] }), /Duplicate/i);
  assert.doesNotThrow(() => createPlatformArtifact('codex', options));
  assert.throws(() => createPlatformArtifact('claude', options), /Claude Code requires Claude models/i);
});

test('allows a local HTTP gateway during development', () => {
  const artifact = createPlatformArtifact('workbuddy', { ...options, baseUrl: 'http://127.0.0.1:8080/v1' });
  assert.match(artifact.content, /http:\/\/127\.0\.0\.1:8080\/v1\/chat\/completions/);
});

const claudeModels = [
  { ...selectedModels[0], id: 'claude-opus-5-5', short: 'Claude Opus 5.5', family: 'opus', vendor: 'Anthropic', channelId: 'claude', endpointPath: '/messages', protocols: ['anthropic', 'openai-compatible'] },
  { ...selectedModels[1], id: 'claude-sonnet-5-5', short: 'Claude Sonnet 5.5', family: 'sonnet', vendor: 'Anthropic', channelId: 'claude', endpointPath: '/messages', protocols: ['anthropic', 'openai-compatible'] },
];
const claudeOptions = { ...options, models: claudeModels, apiKeyGroupId: 3 };

test('Claude 5.6 is selectable on the shared plan and exported under its public IDs', () => {
  const ids = ['claude-opus-5-6', 'claude-sonnet-5-6'];
  for (const language of ['zh', 'en']) {
    const catalog = localizeModels(modelCatalog, language);
    const shelf = getHomepageModels(catalog);
    assert.deepEqual(ids.map(id => shelf.find(m => m.id === id)?.short), ['Claude Opus 5.6', 'Claude Sonnet 5.6']);
    const shared = getModelsForAccessMode(catalog, 'shared');
    assert.ok(getModelsForAccessMode(catalog, 'gpt-promo').every(model => !ids.includes(model.id)));
    const models = platformHelpers.getModelsForPlatform('claude', shared);
    const config = JSON.parse(createPlatformArtifact('claude', { ...options, models }).content);
    assert.equal(config.env.ANTHROPIC_DEFAULT_OPUS_MODEL, 'claude-opus-5');
    assert.equal(config.env.ANTHROPIC_DEFAULT_SONNET_MODEL, 'claude-sonnet-5');
    for (const id of ids) assert.ok(config.availableModels.includes(id));
    const selected = models.filter(m => ids.includes(m.id));
    const { env } = JSON.parse(createPlatformArtifact('claude', { ...options, models: selected }).content);
    assert.equal(env.ANTHROPIC_DEFAULT_OPUS_MODEL, ids[0]);
    assert.equal(env.ANTHROPIC_DEFAULT_SONNET_MODEL, ids[1]);
    const workbuddy = JSON.parse(createPlatformArtifact('workbuddy', { ...options, models: selected }).content);
    assert.deepEqual(workbuddy.availableModels, ids);
    assert.ok(workbuddy.models.every(m => m.onlyReasoning && m.supportsReasoning));
  }
});

test('Claude stable uses each client protocol rather than the catalog native endpoint everywhere', () => {
  const workbuddy = JSON.parse(createPlatformArtifact('workbuddy', claudeOptions).content);
  assert.ok(workbuddy.models.every(({ url }) => url === 'https://api.cheapbuddy.cc/v1/chat/completions'));
  assert.deepEqual(workbuddy.availableModels, claudeModels.map(({ id }) => id));
  const claude = JSON.parse(createPlatformArtifact('claude', claudeOptions).content);
  assert.equal(claude.env.ANTHROPIC_BASE_URL, 'https://api.cheapbuddy.cc/v1');
  assert.equal(claude.env.ANTHROPIC_AUTH_TOKEN, generatedApiKey);
  assert.equal(claude.env.ANTHROPIC_DEFAULT_OPUS_MODEL, 'claude-opus-5-5');
  assert.equal(claude.env.ANTHROPIC_DEFAULT_SONNET_MODEL, 'claude-sonnet-5-5');
  assert.equal(claude.env.ANTHROPIC_DEFAULT_HAIKU_MODEL, undefined);
  const opencode = JSON.parse(createPlatformArtifact('opencode', claudeOptions).content);
  assert.equal(opencode.model, 'cheapbuddy/claude-opus-5-5');
  assert.equal(opencode.provider.cheapbuddy.npm, '@ai-sdk/openai-compatible');
  assert.equal(opencode.provider.cheapbuddy.options.baseURL, 'https://api.cheapbuddy.cc/v1');
  assert.equal(opencode.provider.cheapbuddy.models['claude-opus-5-5'].interleaved, undefined);
  const codex = createPlatformArtifact('codex', claudeOptions);
  assert.match(codex.content, /wire_api = "responses"/);
  assert.match(codex.content, /model_provider = "cheapbuddy"/);
  assert.match(codex.content, /\[model_providers\.cheapbuddy\]/);
  assert.equal(codex.apiKey, generatedApiKey);
  assert.deepEqual(codex.mediaModels, []);
});

test('a Fable-only Claude config does not invent Opus, Sonnet or Haiku role aliases', () => {
  const model = { ...claudeModels[0], id: 'claude-fable-5-1', family: 'fable' };
  const config = JSON.parse(createPlatformArtifact('claude', { ...claudeOptions, models: [model] }).content);
  assert.equal(config.env.ANTHROPIC_MODEL, model.id);
  assert.equal(config.env.ANTHROPIC_DEFAULT_FABLE_MODEL, model.id);
  assert.equal(config.env.ANTHROPIC_DEFAULT_OPUS_MODEL, undefined);
  assert.equal(config.env.ANTHROPIC_DEFAULT_SONNET_MODEL, undefined);
  assert.equal(config.env.ANTHROPIC_DEFAULT_HAIKU_MODEL, undefined);
});

test('selecting Haiku assigns its public ID to the Claude Code Haiku role', () => {
  const haiku = modelCatalog.find(({ id }) => id === 'claude-haiku-5-5');
  const config = JSON.parse(createPlatformArtifact('claude', { ...claudeOptions, models: [claudeModels[0], haiku] }).content);
  assert.equal(config.env.ANTHROPIC_DEFAULT_HAIKU_MODEL, 'claude-haiku-5-5');
  assert.equal(config.env.ANTHROPIC_MODEL, 'claude-opus-5-5');
});

test('generates mixed Claude and OpenAI selections with one shared key for every client', () => {
  const mixedModels = [modelCatalog.find(({ id }) => id === 'gpt-6.1-sol'), claudeModels[0]];
  for (const { id } of platformOptions) {
    if (id === 'claude') {
      assert.throws(() => createPlatformArtifact(id, { ...options, models: mixedModels }), /Claude Code requires Claude models/i);
      continue;
    }
    const artifact = createPlatformArtifact(id, { ...options, models: mixedModels });
    assert.equal(artifact.apiKey, generatedApiKey);
    assert.equal(artifact.defaultModelId, mixedModels[0].id);
    for (const model of mixedModels) assert.ok(artifact.content.includes(model.id));
    if (id === 'workbuddy') {
      const config = JSON.parse(artifact.content);
      assert.deepEqual(config.models.map(({ apiKey }) => apiKey), [generatedApiKey, generatedApiKey]);
      assert.ok(config.models.every(({ url }) => url.endsWith('/chat/completions')));
    }
    if (id === 'opencode') {
      const config = JSON.parse(artifact.content);
      assert.equal(config.provider.cheapbuddy.options.apiKey, generatedApiKey);
      assert.deepEqual(Object.keys(config.provider.cheapbuddy.models), mixedModels.map(({ id }) => id));
    }
  }
});

test('OpenCode can choose native Anthropic without changing the base URL or key', () => {
  const config = JSON.parse(createPlatformArtifact('opencode', { ...claudeOptions, protocol: 'anthropic' }).content);
  assert.equal(config.provider.cheapbuddy.npm, '@ai-sdk/anthropic');
  assert.equal(config.provider.cheapbuddy.options.baseURL, 'https://api.cheapbuddy.cc/v1');
  assert.equal(config.provider.cheapbuddy.options.apiKey, generatedApiKey);
  assert.equal(config.model, 'cheapbuddy/claude-opus-5-5');
  assert.equal(config.provider.cheapbuddy.models['claude-opus-5-5'].interleaved, undefined);
});

test('Claude Code preserves the provided root or v1 base URL rather than replacing it', () => {
  for (const baseUrl of ['https://api.cheapbuddy.cc', 'https://api.cheapbuddy.cc/v1', 'https://api.cheapbuddy.cc/v1/v1/']) {
    const artifact = createPlatformArtifact('claude', { ...claudeOptions, baseUrl });
    const config = JSON.parse(artifact.content);
    assert.equal(config.env.ANTHROPIC_BASE_URL, baseUrl.replace(/\/+$/, ''));
    assert.equal(config.env.ANTHROPIC_AUTH_TOKEN, generatedApiKey);
    assert.doesNotMatch(buildInstallPrompt(artifact, 'en'), /without.*\/v1|strip.*\/v1/);
  }
});

test('native OpenCode splits mixed adapters while sharing the key and preserving the default model', () => {
  const openai = modelCatalog.find(({ id }) => id === 'gpt-6.1-sol');
  for (const mixedModels of [[claudeModels[0], openai], [openai, claudeModels[0]]]) {
    const artifact = createPlatformArtifact('opencode', { ...options, models: mixedModels, protocol: 'anthropic' });
    const config = JSON.parse(artifact.content);
    assert.equal(config.provider.cheapbuddy.npm, '@ai-sdk/openai-compatible');
    assert.equal(config.provider['cheapbuddy-anthropic'].npm, '@ai-sdk/anthropic');
    for (const provider of Object.values(config.provider)) {
      assert.equal(provider.options.apiKey, generatedApiKey);
      assert.equal(provider.options.baseURL, 'https://api.cheapbuddy.cc/v1');
    }
    assert.deepEqual(Object.keys(config.provider.cheapbuddy.models), [openai.id]);
    assert.deepEqual(Object.keys(config.provider['cheapbuddy-anthropic'].models), [claudeModels[0].id]);
    const defaultProvider = mixedModels[0] === openai ? 'cheapbuddy' : 'cheapbuddy-anthropic';
    assert.equal(config.model, `${defaultProvider}/${mixedModels[0].id}`);
  }
});

test('connection probes follow the selected client protocol without unsupported Claude temperature', () => {
  for (const [platformId, protocol, endpoint] of [
    ['workbuddy', undefined, '/chat/completions'], ['claude', undefined, '/messages'],
    ['opencode', undefined, '/chat/completions'], ['opencode', 'anthropic', '/messages'],
    ['codex', undefined, '/responses'],
  ]) {
    const request = platformHelpers.buildConnectionTestRequest(platformId, { baseUrl: options.baseUrl, model: claudeModels[0], protocol });
    assert.equal(request.url, `https://api.cheapbuddy.cc/v1${endpoint}`);
    assert.equal(request.body.model, claudeModels[0].id);
    assert.equal(request.body.temperature, undefined);
    assert.equal(request.body.stream, true);
    assert.equal(request.headers.Accept, 'text/event-stream, application/json');
    assert.equal(request.isValid({}), false);
  }

  const glm53 = modelCatalog.find(({ id }) => id === 'glm-5.3');
  assert.throws(
    () => platformHelpers.buildConnectionTestRequest('claude', { baseUrl: options.baseUrl, model: glm53 }),
    /Claude Code requires Claude models/i,
  );
});

test('connection probes use the selected model temperature for provider-specific constraints', () => {
  const kimi = modelCatalog.find(({ id }) => id === 'kimi-k3');
  const request = platformHelpers.buildConnectionTestRequest('workbuddy', { baseUrl: options.baseUrl, model: kimi });

  assert.equal(request.url, 'https://api.cheapbuddy.cc/v1/chat/completions');
  assert.equal(request.body.model, 'kimi-k3');
  assert.equal(request.body.temperature, 1);
});

test('Claude Code only offers Claude models that use Anthropic Messages', () => {
  const claudeModelsForPlatform = platformHelpers.getModelsForPlatform('claude', modelCatalog);
  const glm53 = modelCatalog.find(({ id }) => id === 'glm-5.3');

  assert.ok(claudeModelsForPlatform.length > 0);
  assert.ok(claudeModelsForPlatform.every(({ protocols }) => protocols?.includes('anthropic')));
  assert.ok(platformHelpers.getModelsForPlatform('workbuddy', modelCatalog).some(({ id }) => id === 'glm-5.3'));
  for (const platformId of ['workbuddy', 'opencode']) {
    const request = platformHelpers.buildConnectionTestRequest(platformId, { baseUrl: options.baseUrl, model: glm53 });
    assert.equal(request.url, 'https://api.cheapbuddy.cc/v1/chat/completions');
  }
  assert.throws(() => platformHelpers.getModelsForPlatform('unknown', modelCatalog), /platform/i);
});

test('keeps MiniMax M4 on the compatible adapter when OpenCode uses native Claude', () => {
  const id = 'minimax-m4';
  const model = modelCatalog.find((entry) => entry.id === id);
  assert.ok(model);
  const mixedOptions = { ...options, models: [claudeModels[0], model], protocol: 'anthropic' };
  const { provider } = JSON.parse(createPlatformArtifact('opencode', mixedOptions).content);
  assert.equal(provider.cheapbuddy.models[id].id, id);
  assert.deepEqual(Object.keys(provider['cheapbuddy-anthropic'].models), [claudeModels[0].id]);
  const request = platformHelpers.buildConnectionTestRequest('opencode', { ...mixedOptions, model });
  assert.equal(request.url, 'https://api.cheapbuddy.cc/v1/chat/completions');

  assert.ok(!platformHelpers.getModelsForPlatform('claude', modelCatalog).includes(model));
  assert.throws(() => createPlatformArtifact('claude', { ...options, models: [model] }), /Anthropic Messages/);
  assert.throws(() => platformHelpers.buildConnectionTestRequest('claude', { ...options, model }), /Anthropic Messages/);
});

test('native connection probes keep non-Claude mixed-selection models on compatible OpenCode', () => {
  const request = platformHelpers.buildConnectionTestRequest('opencode', { baseUrl: options.baseUrl, model: selectedModels[0], protocol: 'anthropic' });
  assert.equal(request.url, 'https://api.cheapbuddy.cc/v1/chat/completions');
  assert.equal(request.isValid({ choices: [{ message: { content: 'OK' } }] }), true);
});

test('protocol metadata matches the actual client adapter and rejects unsupported overrides', () => {
  const compatible = createPlatformArtifact('opencode', { ...options, protocol: 'anthropic' });
  assert.equal(compatible.protocol, 'openai-compatible');
  for (const [id, protocol] of [['workbuddy', 'anthropic'], ['codex', 'anthropic'], ['claude', 'openai-compatible']]) {
    assert.throws(() => createPlatformArtifact(id, { ...claudeOptions, protocol }), /protocol/i);
  }
  assert.throws(() => createPlatformArtifact('opencode', { ...claudeOptions, protocol: 'invalid' }), /protocol/i);
});

test('connection probe validators accept only the corresponding model response shape', () => {
  const make = (id, model = claudeModels[0]) => platformHelpers.buildConnectionTestRequest(id, { baseUrl: options.baseUrl, model });
  assert.equal(make('claude').isValid({ content: [{ type: 'text', text: 'OK' }] }), true);
  assert.equal(make('codex').isValid({ output: [{ type: 'message' }] }), true);
  assert.equal(make('workbuddy').isValid({ choices: [] }), false);
  const media = make('workbuddy', { id: 'gpt-image-2.5', modality: 'image' });
  assert.equal(media.method, 'GET');
  assert.equal(media.body, undefined);
  assert.equal(media.isValid({ data: [{ id: 'gpt-image-2.5' }] }), true);
  assert.equal(media.isValid({ data: [{ id: 'different-model' }] }), false);
  assert.throws(() => make('unknown'), /platform/i);
  assert.throws(() => platformHelpers.buildConnectionTestRequest('claude', {}), /model/i);
});

test('connection probes parse and validate streaming SSE events', () => {
  const chat = platformHelpers.buildConnectionTestRequest('workbuddy', {
    baseUrl: options.baseUrl,
    model: selectedModels[0],
  });
  const chatEvent = platformHelpers.parseConnectionTestResponse('data: {"id":"chatcmpl-test","choices":[{"delta":{"content":"OK"}}]}\n\n');
  assert.equal(chat.isValid(chatEvent), true);

  const messages = platformHelpers.buildConnectionTestRequest('claude', {
    baseUrl: options.baseUrl,
    model: claudeModels[0],
  });
  const messageEvent = platformHelpers.parseConnectionTestResponse('event: message_start\ndata: {"type":"message_start","message":{"id":"msg_test"}}\n\n');
  assert.equal(messages.isValid(messageEvent), true);

  const responses = platformHelpers.buildConnectionTestRequest('codex', {
    baseUrl: options.baseUrl,
    model: selectedModels[0],
  });
  const responseEvent = platformHelpers.parseConnectionTestResponse('data: {"type":"response.created","response":{"id":"resp_test"}}\n\n');
  assert.equal(responses.isValid(responseEvent), true);
  assert.deepEqual(platformHelpers.parseConnectionTestResponse('{"id":"json-test"}'), { id: 'json-test' });
});

test('generated install prompts explain streaming behavior for every client', () => {
  const expected = {
    workbuddy: /stream: `?true|stream: true/i,
    claude: /stream: `?true|stream: true/i,
    opencode: /stream: `?true|stream: true/i,
    codex: /wire_api = .*responses.*stream/i,
  };
  for (const [platformId, pattern] of Object.entries(expected)) {
    const prompt = buildInstallPrompt(createPlatformArtifact(platformId, { ...options, models: [claudeModels[0]] }), 'en');
    assert.match(prompt, pattern);
  }
});

test('each Claude public ID is preserved by all four generators', () => {
  const claude = modelCatalog.filter(({ id }) => id.startsWith('claude-'));
  assert.equal(claude.length, 11);
  for (const model of claude) {
    for (const { id } of platformOptions) {
      const artifact = createPlatformArtifact(id, { ...claudeOptions, models: [model] });
      assert.equal(artifact.defaultModelId, model.id);
      assert.ok(artifact.content.includes(model.id));
      assert.deepEqual(artifact.mediaModels, []);
    }
  }
});

test('each Gemini Argon public ID is preserved by compatible config generators', () => {
  const geminiModels = modelCatalog.filter(({ id }) => id.startsWith('gemini-4-argon'));
  assert.equal(geminiModels.length, 4);
  for (const model of geminiModels) {
    for (const platformId of ['workbuddy', 'opencode', 'codex']) {
      const artifact = createPlatformArtifact(platformId, { ...options, models: [model] });
      assert.equal(artifact.defaultModelId, model.id);
      assert.ok(artifact.content.includes(model.id));
      assert.deepEqual(artifact.mediaModels, []);
    }
  }
});

test('preserves each new PPToken Gemini 4 ID in compatible config generators', () => {
  for (const id of ['gemini-helium', 'gemini-4-hydrogen', 'gemini-4-neon', 'gemini-4-carbon']) {
    const model = modelCatalog.find((entry) => entry.id === id);
    assert.ok(model, id);
    for (const platformId of ['workbuddy', 'opencode', 'codex']) {
      const artifact = createPlatformArtifact(platformId, { ...options, models: [model] });
      assert.equal(artifact.defaultModelId, id);
      assert.ok(artifact.content.includes(id));
      assert.deepEqual(artifact.mediaModels, []);
    }
  }
});
