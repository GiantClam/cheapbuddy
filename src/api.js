// Keep user-facing account and announcement requests on the CheapBuddy origin.
// Deployments can override this for a separate console, but the default remains same-origin.
import { publicMessage } from './public-copy.js';
import { normalizeAffiliateCode } from './affiliate.js';
import { CLAUDE_API_KEY_GROUP_ID, GPT_PROMO_MODEL_IDS, OPENAI_API_KEY_GROUP_ID } from './key-groups.js';

const API_BASE_URL = String(import.meta.env?.VITE_API_BASE_URL || '/api/v1').replace(/\/+$/, '');
const STRIPE_PAYMENT_BASE_URL = String(import.meta.env?.VITE_SUB2API_STRIPE_PAYMENT_URL || '').trim().replace(/\/+$/, '');
const MEDIA_USAGE_API_BASE_URL = String(import.meta.env?.VITE_MEDIA_USAGE_API_BASE_URL || import.meta.env?.VITE_WORKBUDDY_BASE_URL || 'https://api.cheapbuddy.cc')
  .replace(/\/+$/, '')
  .replace(/\/v1$/, '');
export const API_REQUEST_TIMEOUT_MS = 20_000;
const pendingSharedApiKeys = new Map();
const pendingGptPromoApiKeys = new Map();
const pendingMembershipKeys = new Map();

function memberGroupId(value) {
  const configured = String(value ?? '').trim();
  const id = Number(configured);
  return /^[1-9]\d*$/.test(configured) && Number.isSafeInteger(id) ? id : null;
}

const standardMemberGroupId = memberGroupId(import.meta.env?.VITE_CHEAPBUDDY_MEMBER_STANDARD_GROUP_ID);
const proMemberGroupId = memberGroupId(import.meta.env?.VITE_CHEAPBUDDY_MEMBER_PRO_GROUP_ID);
const membershipGroupIds = new Map([
  ['member-standard', standardMemberGroupId],
  ['member-pro', proMemberGroupId],
]);
const configuredMembershipModes = standardMemberGroupId === proMemberGroupId
  ? [] : [...membershipGroupIds.keys()].filter((mode) => membershipGroupIds.get(mode));
const protectedMembershipGroupIds = new Set([...membershipGroupIds.values()].filter(Boolean));
const isMembershipGroupId = (id) => protectedMembershipGroupIds.has(Number(id));

export const isMembershipAccessMode = (mode) => membershipGroupIds.has(mode);

export class ApiRequestError extends Error {
  constructor(message, details = {}) {
    super(publicMessage(message));
    this.name = 'ApiRequestError';
    this.status = details.status;
    this.code = details.code;
    this.reason = details.reason;
    this.metadata = details.metadata;
  }
}

export function getApiBaseUrl() {
  return API_BASE_URL;
}

export function getAuthToken() {
  return window.localStorage.getItem('cheapbuddy_auth_token');
}

export function getSavedUser() {
  try {
    const raw = window.localStorage.getItem('cheapbuddy_auth_user');
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function saveSession(data) {
  window.localStorage.setItem('cheapbuddy_auth_token', data.access_token);
  window.dispatchEvent?.(new Event('cheapbuddy:session-change'));
  if (data.refresh_token) window.localStorage.setItem('cheapbuddy_refresh_token', data.refresh_token);
  if (data.user) window.localStorage.setItem('cheapbuddy_auth_user', JSON.stringify(data.user));
}

export function clearSession() {
  // Revoke the HttpOnly workspace grant too, even when the chat tab is closed.
  if (getAuthToken()) {
    void fetch('/chat/api/session', { method: 'DELETE', credentials: 'same-origin', keepalive: true }).catch(() => {});
  }
  window.localStorage.removeItem('cheapbuddy_auth_token');
  window.dispatchEvent?.(new Event('cheapbuddy:session-change'));
  window.localStorage.removeItem('cheapbuddy_refresh_token');
  window.localStorage.removeItem('cheapbuddy_auth_user');
}

async function request(path, options = {}) {
  const { timeoutMs = API_REQUEST_TIMEOUT_MS, signal: callerSignal, authToken = getAuthToken(), ...fetchOptions } = options;
  const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
  if (authToken) headers.Authorization = `Bearer ${authToken}`;

  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  let timeoutId;
  let timedOut = false;
  let removeCallerAbortListener;

  if (controller) {
    if (callerSignal) {
      if (callerSignal.aborted) controller.abort(callerSignal.reason);
      else {
        const abortCallerRequest = () => controller.abort(callerSignal.reason);
        callerSignal.addEventListener('abort', abortCallerRequest, { once: true });
        removeCallerAbortListener = () => callerSignal.removeEventListener('abort', abortCallerRequest);
      }
    }
    if (!controller.signal.aborted && timeoutMs > 0) {
      timeoutId = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeoutMs);
    }
    fetchOptions.signal = controller.signal;
  } else if (callerSignal) {
    fetchOptions.signal = callerSignal;
  }

  try {
    const response = await fetch(`${API_BASE_URL}${path}`, { ...fetchOptions, headers });
    const body = await response.json().catch(() => ({}));
    if (!response.ok || (typeof body.code === 'number' && body.code !== 0)) {
      const errorBody = body.error && typeof body.error === 'object' ? body.error : body;
      throw new ApiRequestError(
        body.message || errorBody.message || `请求失败（${response.status}）`,
        {
          status: response.status,
          code: body.code || errorBody.code,
          reason: body.reason || errorBody.reason,
          metadata: body.metadata || errorBody.metadata,
        },
      );
    }
    return Object.prototype.hasOwnProperty.call(body, 'data') ? body.data : body;
  } catch (error) {
    if (timedOut) {
      throw new ApiRequestError('请求超时，请刷新返利数据后重试，避免重复转账', {
        status: 408,
        code: 'REQUEST_TIMEOUT',
        reason: 'REQUEST_TIMEOUT',
      });
    }
    throw error;
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
    removeCallerAbortListener?.();
  }
}

export function loginUser(email, password, turnstileToken = '') {
  return request('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password, turnstile_token: turnstileToken || undefined }),
  });
}

export function sendVerificationCode(email, turnstileToken = '') {
  return request('/auth/send-verify-code', {
    method: 'POST',
    body: JSON.stringify({ email, turnstile_token: turnstileToken || undefined }),
  });
}

export function verifyAdminAccess() {
  return request('/admin/users?page=1&page_size=1');
}

export function registerUser(email, password, turnstileToken = '', affiliateCode = '', verificationCode = '') {
  const affCode = normalizeAffiliateCode(affiliateCode);
  return request('/auth/register', {
    method: 'POST',
    body: JSON.stringify({
      email,
      password,
      verify_code: String(verificationCode || '').trim() || undefined,
      turnstile_token: turnstileToken || undefined,
      aff_code: affCode || undefined,
    }),
  });
}

export function getPublicSettings() {
  return request('/settings/public');
}

export function getProfile() {
  return request('/user/profile');
}

export function getAffiliateDetail() {
  return request('/user/aff');
}

export function transferAffiliateQuota(options = {}) {
  return request('/user/aff/transfer', { method: 'POST', ...options });
}

export function getUsageDashboardStats() {
  return request('/usage/dashboard/stats');
}

export function getUsageDashboardModels(params) {
  const query = new URLSearchParams(params).toString();
  return request(`/usage/dashboard/models${query ? `?${query}` : ''}`);
}

export function getUsageRecords(params) {
  const query = new URLSearchParams(params).toString();
  return request(`/usage${query ? `?${query}` : ''}`);
}

export async function getMediaUsageDashboardModels(apiKey, params) {
  if (!apiKey) return { models: [], summary: {} };
  const query = new URLSearchParams(params).toString();
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timeoutId = controller ? setTimeout(() => controller.abort(), API_REQUEST_TIMEOUT_MS) : null;
  let response;
  try {
    response = await fetch(`${MEDIA_USAGE_API_BASE_URL}/v1/usage/dashboard/media${query ? `?${query}` : ''}`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: controller?.signal,
    });
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const errorBody = body.error && typeof body.error === 'object' ? body.error : body;
    throw new ApiRequestError(errorBody.message || `请求失败（${response.status}）`, { status: response.status, code: errorBody.code });
  }
  return body.data ?? body;
}

export async function listAnnouncements() {
  const result = await request('/announcements');
  const candidates = [result, result?.items, result?.announcements, result?.data, result?.data?.items];
  return candidates.find(Array.isArray) || [];
}

export async function listApiKeys() {
  const result = await request('/keys?page=1&page_size=20');
  return result?.items || result?.data || [];
}

export function createApiKey(name, groupId, authToken = getAuthToken()) {
  return request('/keys', { method: 'POST', body: JSON.stringify({ name, group_id: groupId }), authToken });
}

export function findApiKeyForGroup(keys, groupId) {
  const targetGroupId = Number(groupId);
  if (!Array.isArray(keys) || !Number.isSafeInteger(targetGroupId) || targetGroupId <= 0) return undefined;
  const inGroup = (item) => Number(item?.group_id) === targetGroupId;
  return keys.find((item) => inGroup(item) && item.status === 'active')
    || keys.find(inGroup);
}

export async function getOrCreateApiKey(groupId = OPENAI_API_KEY_GROUP_ID) {
  const targetGroupId = Number(groupId);
  if (!Number.isSafeInteger(targetGroupId) || targetGroupId <= 0) {
    throw new ApiRequestError('无效的 API Key 分组');
  }
  const keys = await listApiKeys();
  const existing = findApiKeyForGroup(keys, targetGroupId);
  const name = targetGroupId === CLAUDE_API_KEY_GROUP_ID ? 'CheapBuddy Claude' : 'CheapBuddy WorkBuddy';
  const key = existing || await createApiKey(name, targetGroupId);
  return key?.key || '';
}

async function listAllApiKeys(authToken) {
  let keys = [];
  for (let page = 1; page <= 1000; page += 1) {
    const result = await request(`/keys?page=${page}&page_size=20`, { authToken, cache: 'no-store' });
    const items = Array.isArray(result) ? result : result?.items || result?.data;
    if (!Array.isArray(items)) {
      throw new ApiRequestError('无法读取 API Key 列表', { code: 'INVALID_API_KEY_LIST' });
    }
    keys = [...keys, ...items];
    if (Array.isArray(result)) return keys;
    const total = Number(result.total);
    const hasTotal = result.total != null && Number.isSafeInteger(total) && total >= 0;
    if (hasTotal && keys.length >= total) return keys;
    if (items.length === 0 && hasTotal) break;
    const pageSize = Number(result.page_size) || 20;
    if (!hasTotal && items.length < pageSize) return keys;
  }
  throw new ApiRequestError('API Key 列表分页不完整，请刷新后重试', { code: 'INVALID_API_KEY_LIST' });
}

function requireUsableSharedKey(key) {
  const expired = key?.expires_at && Date.parse(key.expires_at) <= Date.now();
  const exhausted = Number(key?.quota) > 0 && Number(key?.quota_used) >= Number(key.quota);
  const groupId = Number(key?.group?.id);
  const invalidGroup = key?.group && (key.group.status !== 'active'
    || !Number.isSafeInteger(groupId) || groupId <= 0 || Number(key.group_id) !== groupId);
  if (!key?.key || key.status !== 'active' || invalidGroup || expired || exhausted) {
    throw new ApiRequestError('当前统一 API Key 已禁用、过期或额度不足，请在账户中心检查', { code: 'API_KEY_UNAVAILABLE' });
  }
  return key.key;
}

export async function rotateApiKey(apiKey, authToken = getAuthToken()) {
  if (!apiKey || !authToken || getAuthToken() !== authToken) {
    throw new ApiRequestError('请重新加载当前 API Key', { code: 'STALE_API_KEY_REQUEST' });
  }
  const keys = await listAllApiKeys(authToken);
  const current = keys.find((item) => item?.key === apiKey);
  const id = Number(current?.id);
  const groupId = Number(current?.group_id);
  if (!Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(groupId) || groupId <= 0) {
    throw new ApiRequestError('未找到当前 API Key', { code: 'API_KEY_UNAVAILABLE' });
  }
  if (isMembershipGroupId(groupId) || current.group?.subscription_type === 'subscription') {
    throw new ApiRequestError('请通过发放会员 Key 的入口管理该 Key', { code: 'MEMBER_API_KEY_ROTATION_UNAVAILABLE' });
  }
  requireUsableSharedKey(current);

  // Bind the write to the displayed value so a stale tab cannot replace a newer key.
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(apiKey));
  const fingerprint = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  if (getAuthToken() !== authToken) {
    throw new ApiRequestError('登录状态已变更', { code: 'STALE_API_KEY_REQUEST' });
  }
  const rotated = await request(`/keys/${id}/rotate`, {
    method: 'POST', authToken, body: JSON.stringify({ group_id: groupId, current_key_sha256: fingerprint }),
  });
  if (Number(rotated?.id) !== id || Number(rotated?.group_id) !== groupId
    || typeof rotated?.key !== 'string' || !rotated.key.trim() || rotated.key === apiKey
    || (rotated.status != null && rotated.status !== 'active')) {
    throw new ApiRequestError('无法确认 API Key 已更新', { code: 'INVALID_API_KEY_ROTATION' });
  }
  return rotated.key;
}

function isGptPromoGroup(group) {
  const configuredGroupId = Number(import.meta.env?.VITE_CHEAPBUDDY_GPT_PROMO_GROUP_ID);
  return (Number.isSafeInteger(configuredGroupId) && configuredGroupId > 0 && Number(group?.id) === configuredGroupId)
    || (Number(group?.rate_multiplier) === 0.1 && /gpt/i.test(String(group?.name || '')));
}

function hasGroupPricingMetadata(group) {
  const multiplier = String(group?.rate_multiplier ?? '').trim();
  return multiplier !== '' && Number.isFinite(Number(multiplier))
    && (Number(multiplier) !== 0.1 || String(group?.name || '').trim() !== '');
}

async function listAvailableGroups(authToken) {
  // Sub2API includes subscription groups here only for the user's active cards.
  const groups = await request('/groups/available', { authToken, cache: 'no-store' });
  return Array.isArray(groups) ? groups : Array.isArray(groups?.items) ? groups.items : [];
}

function isWalletGroup(group) {
  return group?.subscription_type === 'standard' && !isMembershipGroupId(group.id);
}

async function resolveSharedApiKey(authToken, apiKey) {
  const configured = String(import.meta.env?.VITE_CHEAPBUDDY_SHARED_GROUP_ID || '').trim();
  const configuredGroupId = configured ? Number(configured) : null;
  if (configured && (!Number.isSafeInteger(configuredGroupId) || configuredGroupId <= 0)) {
    throw new ApiRequestError('统一 API Key 分组配置无效', { code: 'INVALID_SHARED_API_KEY_GROUP' });
  }
  const keys = await listAllApiKeys(authToken);
  const candidates = apiKey ? keys.filter((item) => item?.key === apiKey) : keys;
  const compositeKeys = candidates.filter((item) => item?.group?.platform === 'composite'
    && (!item.group.subscription_type || isWalletGroup(item.group))
    && !isMembershipGroupId(item.group_id)
    && !isGptPromoGroup(item.group)
    && !isGptPromoGroup({ id: item.group_id })
    && (!configuredGroupId || Number(item.group_id) === configuredGroupId));
  const existing = compositeKeys.find((item) => item.status === 'active') || compositeKeys[0];
  if (existing && compositeKeys.every((item) => hasGroupPricingMetadata(item.group) && isWalletGroup(item.group))) {
    return requireUsableSharedKey(existing);
  }

  const available = await listAvailableGroups(authToken);
  const resolvedKeys = compositeKeys.flatMap((item) => {
    if (hasGroupPricingMetadata(item.group) && isWalletGroup(item.group)) return [item];
    const group = available.find((candidate) => Number(candidate?.id) === Number(item.group_id));
    if (group?.platform !== 'composite' || !isWalletGroup(group) || !hasGroupPricingMetadata(group) || isGptPromoGroup(group)) return [];
    return [{ ...item, group: {
      ...group, ...item.group,
      status: group.status !== 'active' ? group.status : item.group.status ?? group.status,
    } }];
  });
  const resolvedExisting = resolvedKeys.find((item) => item.status === 'active') || resolvedKeys[0];
  if (resolvedExisting) return requireUsableSharedKey(resolvedExisting);

  const group = available.find((item) => item?.platform === 'composite' && item.status === 'active'
    && isWalletGroup(item) && hasGroupPricingMetadata(item) && !isGptPromoGroup(item)
    && Number.isSafeInteger(Number(item.id)) && Number(item.id) > 0
    && (!apiKey || candidates.some((key) => Number(key.group_id) === Number(item.id)))
    && (!configuredGroupId || Number(item.id) === configuredGroupId));
  if (!group) {
    if (apiKey) throw new ApiRequestError('当前 API Key 不属于可用的统一钱包组，请重新加载', { code: 'API_KEY_UNAVAILABLE' });
    throw new ApiRequestError('当前账户没有可用的统一模型分组，请联系管理员配置 OpenAI 和 Claude 共享分组', {
      code: 'SHARED_API_KEY_GROUP_UNAVAILABLE',
    });
  }
  const matching = candidates.filter((item) => Number(item?.group_id) === Number(group.id));
  const matchingKey = matching.find((item) => item.status === 'active') || matching[0];
  if (matchingKey) {
    const keyGroup = { ...group, ...matchingKey.group };
    if (keyGroup.platform !== group.platform || !isWalletGroup(keyGroup) || isGptPromoGroup(keyGroup)) {
      throw new ApiRequestError('统一 API Key 的分组类型不一致，请重新加载', { code: 'API_KEY_UNAVAILABLE' });
    }
    return requireUsableSharedKey({ ...matchingKey, group: keyGroup });
  }
  const created = await createApiKey('CheapBuddy Shared', group.id, authToken);
  // The create endpoint may omit status; it never omits the newly issued key.
  return requireUsableSharedKey({ status: 'active', group_id: group.id, ...created, group });
}

async function readApiKeyModelCatalog(apiKey, baseUrl) {
  const endpoint = String(baseUrl || `${MEDIA_USAGE_API_BASE_URL}/v1`).replace(/\/+$/, '');
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timeoutId = controller ? setTimeout(() => controller.abort(), API_REQUEST_TIMEOUT_MS) : null;
  let response;
  let body;
  try {
    response = await fetch(`${endpoint}/models`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      cache: 'no-store',
      signal: controller?.signal,
    });
    body = await response.json().catch(() => ({})) || {};
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
  if (!response.ok || (typeof body.code === 'number' && body.code !== 0)) {
    const errorBody = body.error && typeof body.error === 'object' ? body.error : body;
    throw new ApiRequestError(errorBody.message || `模型权限检查失败（${response.status}）`, {
      status: response.status, code: errorBody.code ?? errorBody.type, reason: errorBody.reason,
    });
  }
  const catalog = Array.isArray(body.data) ? body.data : body.data?.data;
  if (!Array.isArray(catalog)) {
    throw new ApiRequestError('模型目录响应无效，无法确认 API Key 权限', { code: 'INVALID_MODEL_CATALOG' });
  }
  return catalog;
}

async function verifyApiKeyModels(apiKey, baseUrl, models) {
  const catalog = await readApiKeyModelCatalog(apiKey, baseUrl);
  const visibleModels = new Set(catalog.map((item) => String(item?.id || '').trim()));
  // Client configurations export the public ID; provider aliases are translated downstream.
  const selectedIds = (models || []).map((model) => String(model?.id || '').trim());
  const missingModels = [...new Set(selectedIds.filter((id) => !visibleModels.has(id)))];
  if (missingModels.length > 0) {
    throw new ApiRequestError(`当前 API Key 无法访问所选模型：${missingModels.join('、')}`, {
      code: 'API_KEY_MODELS_UNAVAILABLE', metadata: { missingModels },
    });
  }
}

export async function getOrCreateSharedApiKey({ baseUrl, models = [], apiKey, validateModels = true } = {}) {
  const authToken = getAuthToken();
  let key = String(apiKey || '').trim();
  if (key) key = await resolveSharedApiKey(authToken, key);
  else {
    let pending = pendingSharedApiKeys.get(authToken);
    if (!pending) {
      pending = resolveSharedApiKey(authToken).finally(() => {
        if (pendingSharedApiKeys.get(authToken) === pending) pendingSharedApiKeys.delete(authToken);
      });
      pendingSharedApiKeys.set(authToken, pending);
    }
    key = await pending;
  }
  if (validateModels !== false) await verifyApiKeyModels(key, baseUrl, models);
  return key;
}

async function resolveGptPromoGroup(authToken) {
  const configured = String(import.meta.env?.VITE_CHEAPBUDDY_GPT_PROMO_GROUP_ID || '').trim();
  const configuredGroupId = configured ? Number(configured) : null;
  if (configured && (!Number.isSafeInteger(configuredGroupId) || configuredGroupId <= 0)) {
    throw new ApiRequestError('GPT 活动分组配置无效', { code: 'INVALID_GPT_PROMO_API_KEY_GROUP' });
  }
  const available = await listAvailableGroups(authToken);
  const matching = available.filter((group) => group?.status === 'active'
    && isWalletGroup(group)
    && ['openai', 'composite'].includes(group.platform) && Number(group.rate_multiplier) === 0.1
    && Number.isSafeInteger(Number(group.id)) && Number(group.id) > 0
    && (configuredGroupId ? Number(group.id) === configuredGroupId : /gpt/i.test(String(group.name || ''))));
  if (matching.length === 0) {
    throw new ApiRequestError('当前账户没有可用的 GPT 0.1 活动分组，请联系管理员确认活动权限', {
      code: 'GPT_PROMO_API_KEY_GROUP_UNAVAILABLE',
    });
  }
  if (matching.length > 1) {
    throw new ApiRequestError('存在多个 GPT 0.1 活动分组，请配置 VITE_CHEAPBUDDY_GPT_PROMO_GROUP_ID 明确选择', {
      code: 'GPT_PROMO_API_KEY_GROUP_AMBIGUOUS',
    });
  }
  return matching[0];
}

async function resolveGptPromoApiKey(authToken, apiKey) {
  const group = await resolveGptPromoGroup(authToken);
  const keys = await listAllApiKeys(authToken);
  const matching = keys.filter((key) => Number(key?.group_id) === Number(group.id));
  const withGroup = (key) => {
    const keyGroup = { ...group, ...key.group };
    if (Number(keyGroup.id) !== Number(group.id) || keyGroup.status !== 'active'
      || keyGroup.platform !== group.platform || !isWalletGroup(keyGroup) || Number(keyGroup.rate_multiplier) !== 0.1) {
      throw new ApiRequestError('GPT 0.1 活动 API Key 分组信息不一致或已停用', { code: 'API_KEY_UNAVAILABLE' });
    }
    return { ...key, group: keyGroup };
  };
  if (apiKey) {
    const supplied = matching.find((key) => key.key === apiKey);
    if (!supplied) {
      throw new ApiRequestError('当前 API Key 不属于已授权的 GPT 0.1 活动分组，请使用活动专属 Key', {
        code: 'GPT_PROMO_API_KEY_GROUP_MISMATCH',
      });
    }
    return requireUsableSharedKey(withGroup(supplied));
  }
  for (const key of matching) {
    try {
      return requireUsableSharedKey(withGroup(key));
    } catch (error) {
      if (error.code !== 'API_KEY_UNAVAILABLE') throw error;
    }
  }
  // Do not replace an exhausted or disabled credential to bypass its limits.
  if (matching.length) return requireUsableSharedKey(withGroup(matching[0]));
  const created = await createApiKey('CheapBuddy GPT Promo', group.id, authToken);
  return requireUsableSharedKey({ status: 'active', group_id: group.id, ...created, group });
}

export async function getOrCreateGptPromoApiKey({ baseUrl, models = [], apiKey, validateModels = true } = {}) {
  const selectedIds = Array.isArray(models) ? models.map((model) => String(model?.id || '').trim()) : [];
  const invalidModels = selectedIds.filter((id) => !GPT_PROMO_MODEL_IDS.includes(id));
  if (!Array.isArray(models) || invalidModels.length || (validateModels !== false && !selectedIds.length)) {
    throw new ApiRequestError(`GPT 0.1 活动仅支持 ${GPT_PROMO_MODEL_IDS.join('、')}，请选择活动模型`, {
      code: 'GPT_PROMO_MODELS_UNAVAILABLE', metadata: { invalidModels: [...new Set(invalidModels)] },
    });
  }
  const authToken = getAuthToken();
  let key = String(apiKey || '').trim();
  if (key) key = await resolveGptPromoApiKey(authToken, key);
  else {
    let pending = pendingGptPromoApiKeys.get(authToken);
    if (!pending) {
      pending = resolveGptPromoApiKey(authToken).finally(() => {
        if (pendingGptPromoApiKeys.get(authToken) === pending) pendingGptPromoApiKeys.delete(authToken);
      });
      pendingGptPromoApiKeys.set(authToken, pending);
    }
    key = await pending;
  }
  if (validateModels !== false) await verifyApiKeyModels(key, baseUrl, models);
  return key;
}

function findMembershipGroup(groups, mode) {
  const id = membershipGroupIds.get(mode);
  return groups.find((group) => Number(group?.id) === id && group.status === 'active'
    && group.platform === 'composite' && group.subscription_type === 'subscription');
}

export async function listMembershipAccessModes(authToken = getAuthToken()) {
  if (!authToken || !configuredMembershipModes.length) return [];
  const groups = await listAvailableGroups(authToken);
  return configuredMembershipModes.filter((mode) => findMembershipGroup(groups, mode));
}

function requireCurrentAccount(authToken) {
  if (!authToken || getAuthToken() !== authToken) {
    throw new ApiRequestError('登录状态已变更', { code: 'STALE_API_KEY_REQUEST' });
  }
}

function requireMembershipKey(key, group) {
  const keyGroup = { ...group, ...key?.group };
  if (keyGroup.platform !== 'composite' || keyGroup.subscription_type !== 'subscription'
    || Number(keyGroup.id) !== Number(group.id) || Number(key?.group_id) !== Number(group.id)) {
    throw new ApiRequestError('当前 API Key 不属于本档会员组', { code: 'MEMBER_API_KEY_GROUP_MISMATCH' });
  }
  if (typeof key.key !== 'string' || !key.key.trim() || (key.expires_at && !Number.isFinite(Date.parse(key.expires_at)))) {
    throw new ApiRequestError('会员 API Key 已不可用，请重新加载', { code: 'API_KEY_UNAVAILABLE' });
  }
  return requireUsableSharedKey({ ...key, group: keyGroup });
}

async function resolveMembershipKey(authToken, mode, apiKey, createIfMissing) {
  requireCurrentAccount(authToken);
  const group = configuredMembershipModes.includes(mode)
    ? findMembershipGroup(await listAvailableGroups(authToken), mode) : null;
  if (!group) {
    throw new ApiRequestError('当前账户没有本档可用的会员订阅', { code: 'MEMBER_API_KEY_GROUP_UNAVAILABLE' });
  }
  requireCurrentAccount(authToken);
  const keys = await listAllApiKeys(authToken);
  const matching = keys.filter((key) => Number(key?.group_id) === Number(group.id));
  if (apiKey) return requireMembershipKey(matching.find((key) => key.key === apiKey), group);

  for (const key of matching) {
    try {
      return requireMembershipKey(key, group);
    } catch (error) {
      if (!['API_KEY_UNAVAILABLE', 'MEMBER_API_KEY_GROUP_MISMATCH'].includes(error.code)) throw error;
    }
  }
  if (matching.length) return requireMembershipKey(matching[0], group);
  if (!createIfMissing) {
    throw new ApiRequestError('会员 API Key 已不可用，请重新加载', { code: 'API_KEY_UNAVAILABLE' });
  }
  requireCurrentAccount(authToken);
  const created = await createApiKey('CheapBuddy Website Membership', group.id, authToken);
  return requireMembershipKey(created, group);
}

export async function getMembershipTextAccess({
  mode, baseUrl, apiKey, createIfMissing = true, authToken = getAuthToken(),
} = {}) {
  const slot = JSON.stringify([authToken, mode]);
  let key;
  if (apiKey || !createIfMissing) {
    if (!createIfMissing && !apiKey) await pendingMembershipKeys.get(slot);
    key = await resolveMembershipKey(authToken, mode, apiKey, false);
  } else {
    let pending = pendingMembershipKeys.get(slot);
    if (!pending) {
      const resolve = () => resolveMembershipKey(authToken, mode, '', true);
      const locks = globalThis.navigator?.locks;
      // Re-read keys under the same-origin lock before deciding to create one.
      pending = (locks ? locks.request(`cheapbuddy-membership-key-${membershipGroupIds.get(mode)}`, resolve) : resolve())
        .finally(() => pendingMembershipKeys.delete(slot));
      pendingMembershipKeys.set(slot, pending);
    }
    key = await pending;
  }
  requireCurrentAccount(authToken);
  const catalog = await readApiKeyModelCatalog(key, baseUrl);
  requireCurrentAccount(authToken);
  return { apiKey: key, catalog };
}

export function getCheckoutInfo() {
  return request('/payment/checkout-info');
}

// The subscription storefront uses the same authenticated transport and order lifecycle.
// Its catalog is public, and its creation endpoint can never default to a balance order.
export const subscriptionPayments = {
  quotes: () => request('/payment/public/chatgpt-topup', { authToken: null, cache: 'no-store' }),
  create: async ({ plan, currency, payment_type, amount_minor, request_id, return_url,
    delivery, offer_id, code_consent, target_email, target_consent }) => {
    const purchase = { plan, currency, payment_type, amount_minor, request_id, return_url };
    if (delivery === 'code') {
      if (code_consent !== true || typeof offer_id !== 'string' || !/^[0-9a-f]{32}$/.test(offer_id)) {
        throw new Error('Confirm the code offer first');
      }
    } else if (delivery !== undefined || target_consent !== true || !target_email) {
      throw new Error('Confirm the target email first');
    }
    return request('/payment/chatgpt-topup', {
      method: 'POST', cache: 'no-store',
      body: JSON.stringify(delivery === 'code' ? { ...purchase, delivery, offer_id, code_consent }
        : { ...purchase, target_email, target_consent }),
    });
  },
  reveal: async (id, signal) => {
    const authToken = getAuthToken();
    if (!authToken || signal?.aborted || !['number', 'string'].includes(typeof id)
      || !/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id))) throw new Error('Invalid reveal request');
    const deadline = Date.now() + API_REQUEST_TIMEOUT_MS;
    const result = await request('/payment/chatgpt-topup/' + encodeURIComponent(id) + '/reveal', {
      method: 'POST', cache: 'no-store', signal, authToken,
    });
    if (signal?.aborted || Date.now() >= deadline || authToken !== getAuthToken()
      || (result?.order_id !== Number(id) && result?.order_id !== String(id))
      || typeof result.code !== 'string' || !result.code.trim()) throw new Error('Invalid reveal response');
    return { order_id: result.order_id, code: result.code };
  },
  updates: (ids = [], detail = false) => {
    const query = ids.length ? '?ids=' + ids.join(',') : '';
    return request('/payment/chatgpt-topup/updates' + query + (detail && ids.length === 1 ? '&detail=1' : ''), { cache: 'no-store' });
  },
  read: (id, revision) => request('/payment/chatgpt-topup/' + encodeURIComponent(id) + '/read', {
    method: 'POST', cache: 'no-store', body: JSON.stringify({ revision }),
  }),
  attempt: id => request('/payment/chatgpt-topup/attempt/' + encodeURIComponent(id), { cache: 'no-store' }),
  checkout: id => request('/payment/chatgpt-topup/' + encodeURIComponent(id) + '/checkout', { cache: 'no-store' }),
  order: id => request('/payment/orders/' + encodeURIComponent(id), { cache: 'no-store' }),
  verify: outTradeNo => request('/payment/orders/verify', { method: 'POST', body: JSON.stringify({ out_trade_no: outTradeNo }) }),
};

export function createPaymentOrder(payload) {
  return request('/payment/orders', { method: 'POST', body: JSON.stringify(payload) });
}

export function buildStripePaymentUrl({ orderId, clientSecret, resumeToken = '' }) {
  if (!orderId || !clientSecret) return '';
  const fallbackOrigin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost';
  const baseUrl = STRIPE_PAYMENT_BASE_URL || new URL(API_BASE_URL, fallbackOrigin).origin;
  const url = new URL('/payment/stripe', baseUrl);
  url.searchParams.set('order_id', String(orderId));
  url.searchParams.set('client_secret', String(clientSecret));
  if (resumeToken) url.searchParams.set('resume_token', String(resumeToken));
  return url.toString();
}

export function listPaymentOrders(params = {}) {
  const query = new URLSearchParams({ page: '1', page_size: '50', ...params }).toString();
  return request(`/payment/orders/my?${query}`);
}

export function cancelPaymentOrder(orderId) {
  return request(`/payment/orders/${encodeURIComponent(orderId)}/cancel`, { method: 'POST' });
}
