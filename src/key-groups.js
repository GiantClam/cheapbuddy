const DEFAULT_OPENAI_GROUP_ID = 2;
const DEFAULT_CLAUDE_GROUP_ID = 3;

export const GPT_PROMO_MODEL_IDS = Object.freeze(['gpt-6-astra', 'gpt-6.2-astra', 'gpt-6.2-sol', 'gpt-6.3-astra']);

export function getModelsForAccessMode(models, accessMode = 'shared') {
  if (accessMode === 'shared') return models;
  if (accessMode === 'gpt-promo') return models.filter((model) => GPT_PROMO_MODEL_IDS.includes(model?.id));
  throw Object.assign(new Error('Unknown model access mode'), { code: 'INVALID_ACCESS_MODE' });
}

function configuredGroupId(value, fallback) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export const OPENAI_API_KEY_GROUP_ID = configuredGroupId(
  import.meta.env?.VITE_CHEAPBUDDY_GROUP_ID,
  DEFAULT_OPENAI_GROUP_ID,
);
export const CLAUDE_API_KEY_GROUP_ID = configuredGroupId(
  import.meta.env?.VITE_CLAUDE_GROUP_ID,
  DEFAULT_CLAUDE_GROUP_ID,
);

export function getModelApiKeyGroupId(model) {
  const configured = Number(model?.apiKeyGroupId);
  if (Number.isSafeInteger(configured) && configured > 0) return configured;
  if (model?.channelId === 'claude' || String(model?.id || '').startsWith('claude-')) {
    return CLAUDE_API_KEY_GROUP_ID;
  }
  return OPENAI_API_KEY_GROUP_ID;
}

export function resolveApiKeyGroupId(models) {
  if (!Array.isArray(models) || models.length === 0) return null;
  const groupIds = new Set(models.map(getModelApiKeyGroupId));
  if (groupIds.size > 1) {
    throw Object.assign(new Error('Selected models require different API key groups'), { code: 'API_KEY_GROUP_MISMATCH' });
  }
  return [...groupIds][0];
}
