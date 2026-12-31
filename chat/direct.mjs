import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const allowed = new Set(['/v1/models', '/v1/chat/completions', '/v1/messages']);
const defaultRelay = 'https://api.cheapbuddy.cc';

function relayOrigin() {
  const value = process.env.CHEAPBUDDY_RELAY_URL || defaultRelay;
  const url = new URL(value);
  if (url.protocol !== 'https:' && !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) throw new Error('Invalid CheapBuddy relay origin');
  return url.origin;
}

async function readBody(request, limit = 8 * 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > limit) throw Object.assign(new Error('PAYLOAD_TOO_LARGE'), { status: 413 });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export async function handleDirectApi(request, response) {
  const path = new URL(request.url || '/', 'http://localhost').pathname;
  if (!allowed.has(path)) return false;
  if (!['GET', 'POST'].includes(request.method || 'GET')) {
    response.writeHead(405, { Allow: 'GET, POST', 'Cache-Control': 'no-store' });
    response.end();
    return true;
  }
  try {
    const headers = {};
    for (const name of ['authorization', 'x-api-key', 'anthropic-version', 'content-type', 'accept']) {
      if (request.headers[name]) headers[name] = request.headers[name];
    }
    if (!headers.authorization && !headers['x-api-key']) {
      response.writeHead(401, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify({ error: { message: 'API key required', code: 'API_KEY_REQUIRED' } }));
      return true;
    }
    const upstream = await fetch(relayOrigin() + path, {
      method: request.method,
      headers,
      body: request.method === 'POST' ? await readBody(request) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(request.method === 'POST' ? 330_000 : 20_000),
    });
    const outgoing = {
      'Cache-Control': 'no-store',
      'Content-Type': upstream.headers.get('content-type') || 'application/json',
    };
    for (const name of ['content-length', 'x-request-id', 'anthropic-ratelimit-input-tokens', 'anthropic-ratelimit-output-tokens']) {
      const value = upstream.headers.get(name);
      if (value) outgoing[name] = value;
    }
    response.writeHead(upstream.status, outgoing);
    if (upstream.body) await pipeline(Readable.fromWeb(upstream.body), response);
    else response.end();
  } catch (error) {
    if (!response.headersSent) {
      response.writeHead(error.status || 502, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify({ error: { message: error.status === 413 ? 'Request is too large' : 'CheapBuddy API unavailable', code: error.code || 'UPSTREAM_UNAVAILABLE' } }));
    } else response.destroy();
  }
  return true;
}
