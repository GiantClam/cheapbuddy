import { getAuthToken, listApiKeys, listAvailableGroups } from './api.js';

export const CHEAPBUDDY_CHAT_BASE_URL = String(
  import.meta.env?.VITE_CHEAPBUDDY_CHAT_API_BASE_URL || '/v1',
).replace(/\/+$/, '');

const STREAM_HEADERS = { Accept: 'text/event-stream, application/json' };

function chatError(message, status, code) {
  return Object.assign(new Error(message), { status, code });
}

function usableKey(key, group) {
  return key?.status === 'active'
    && typeof key.key === 'string'
    && key.key.trim()
    && Number(key.group_id) === Number(group.id)
    && (!key.expires_at || Date.parse(key.expires_at) > Date.now())
    && (!group.status || group.status === 'active');
}

export async function listChatAccess(authToken = getAuthToken()) {
  if (!authToken) return [];
  const [groups, keys] = await Promise.all([
    listAvailableGroups(authToken),
    listApiKeys(authToken),
  ]);
  const rows = [];
  for (const group of groups) {
    if (!Number.isSafeInteger(Number(group?.id)) || Number(group.id) < 1) continue;
    const available = keys.filter(key => usableKey(key, group));
    if (!available.length) continue;
    rows.push({
      id: Number(group.id),
      name: String(group.name || `Group #${group.id}`).slice(0, 120),
      type: group.subscription_type === 'subscription' ? 'subscription' : 'wallet',
      platform: group.platform || '',
      keys: available.map(key => ({
        id: Number(key.id),
        name: String(key.name || `Key #${key.id}`).slice(0, 80),
        secret: key.key,
      })),
    });
  }
  return rows;
}

function authHeaders(secret, protocol) {
  return protocol === 'anthropic'
    ? { 'x-api-key': secret, 'anthropic-version': '2023-06-01' }
    : { Authorization: `Bearer ${secret}` };
}

export function chatProtocol(model) {
  return /^claude(?:[-/]|$)/i.test(String(model || '')) ? 'anthropic' : 'openai';
}

export function chatModelsUrl(baseUrl = CHEAPBUDDY_CHAT_BASE_URL) {
  return `${String(baseUrl).replace(/\/+$/, '')}/models`;
}

export async function listChatModels(secret, baseUrl = CHEAPBUDDY_CHAT_BASE_URL, { signal } = {}) {
  if (!secret) throw chatError('没有可用的 CheapBuddy API Key', 401, 'API_KEY_REQUIRED');
  let response = await fetch(chatModelsUrl(baseUrl), {
    headers: { ...authHeaders(secret, 'openai'), ...STREAM_HEADERS },
    cache: 'no-store',
    signal,
  });
  if (response.status === 401 || response.status === 403) {
    response = await fetch(chatModelsUrl(baseUrl), {
      headers: { ...authHeaders(secret, 'anthropic'), ...STREAM_HEADERS },
      cache: 'no-store',
      signal,
    });
  }
  const body = await response.json().catch(() => null);
  if (!response.ok) throw chatError(body?.error?.message || body?.message || '无法读取模型目录', response.status, body?.error?.code);
  const rows = Array.isArray(body?.data) ? body.data : Array.isArray(body) ? body : [];
  return rows.filter(row => typeof row?.id === 'string' && row.id.trim() && (!row.type || !/image|video|audio|speech|music|embedding/i.test(row.type))
    && !/^(?:gpt-image|dall-e|MiniMax-H3|sora|veo|whisper|tts|audio|music|embedding)/i.test(row.id)).map(row => ({
    id: row.id,
    label: String(row.name || row.id),
    protocol: chatProtocol(row.id),
  }));
}

export function buildChatRequest({ secret, model, messages, protocol = chatProtocol(model), stream = true, baseUrl = CHEAPBUDDY_CHAT_BASE_URL }) {
  if (!secret || !model || !Array.isArray(messages) || !messages.length) throw chatError('聊天请求参数无效', 400, 'INVALID_CHAT_REQUEST');
  const endpoint = protocol === 'anthropic' ? '/messages' : '/chat/completions';
  const body = protocol === 'anthropic'
    ? {
      model,
      max_tokens: 4096,
      stream,
      system: messages.filter(item => item.role === 'system').map(item => String(item.content || '')).join('\n') || undefined,
      messages: messages.filter(item => item.role !== 'system').map(item => ({ role: item.role, content: item.content })),
    }
    : { model, messages, stream };
  return {
    url: `${String(baseUrl).replace(/\/+$/, '')}${endpoint}`,
    protocol,
    headers: { 'Content-Type': 'application/json', ...STREAM_HEADERS, ...authHeaders(secret, protocol) },
    body,
  };
}

function readSseFrame(frame, protocol, onText) {
  const data = frame.split('\n').filter(line => line.startsWith('data:')).map(line => line.slice(5).trim()).join('\n');
  if (!data || data === '[DONE]') return false;
  let event;
  try { event = JSON.parse(data); } catch { return false; }
  const text = protocol === 'anthropic'
    ? event.delta?.type === 'text_delta' ? event.delta.text : event.content_block?.type === 'text' ? event.content_block.text : ''
    : event.choices?.[0]?.delta?.content || '';
  if (text) onText(text);
  if (event.type === 'error' || event.error) throw chatError(event.error?.message || event.message || '模型请求失败', 502, event.error?.type);
  return Boolean(text);
}

export async function streamChat(request, onText, { signal } = {}) {
  const response = await fetch(request.url, {
    method: 'POST',
    headers: request.headers,
    body: JSON.stringify(request.body),
    signal,
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw chatError(body?.error?.message || body?.message || '模型请求失败', response.status, body?.error?.type || body?.code);
  }
  if (!response.body) throw chatError('模型没有返回内容', 502, 'EMPTY_RESPONSE');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  while (true) {
    const { value, done } = await reader.read();
    buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
    const frames = buffer.split(/\r?\n\r?\n/);
    buffer = frames.pop() || '';
    for (const frame of frames) readSseFrame(frame, request.protocol, onText);
    if (done) break;
  }
  if (buffer.trim()) readSseFrame(buffer, request.protocol, onText);
}
