// A Relay media URL is a temporary bearer capability. Only the random,
// owner-scoped local id is safe to return to the editor.
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile, readdir, rename, rm, lstat } from 'node:fs/promises'
import { isIP } from 'node:net'
import { join } from 'node:path'
import { failure, readJson } from './studio-account.mjs'
import { inspectMedia, limits } from './media-validation.mjs'

const ttl = 30 * 60_000
export const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
let uploads = 0

function folder(dir, owner) {
  if (!Number.isSafeInteger(owner) || owner < 1) throw failure(400, 'INVALID_INPUT')
  if (!dir) throw failure(503, 'MEDIA_STORAGE_UNAVAILABLE')
  return join(dir, 'uploads', String(owner))
}

async function send(bytes, mime, relayBase, key, now) {
  try {
    const result = await fetch(relayBase + '/v1/media', {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(60_000),
      headers: { 'Content-Type': mime, Authorization: 'Bearer ' + key },
      body: bytes,
    })
    if (!result.ok) {
      await result.body?.cancel()
      if ([401, 403].includes(result.status)) throw failure(403, 'NO_KEY')
      throw failure(502, 'MEDIA_UPLOAD_FAILED')
    }
    const body = await readJson(result.body, 16_384)
    const url = new URL(body.url)
    // RELAY_PUBLIC_URL may differ from the server-to-server origin. Keep
    // local fixture URLs scoped to that exact origin, including the port.
    const local = url.origin === relayBase && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    const external =
      url.protocol === 'https:' &&
      !isIP(url.hostname) &&
      !url.hostname.includes(':') &&
      url.hostname.includes('.') &&
      !url.hostname.endsWith('.local')
    const expires = Math.min(Date.parse(body.expires_at), now() + ttl)
    if (
      (!local && !external) ||
      typeof body.id !== 'string' ||
      !/^[a-f0-9]{64}$/.test(body.id) ||
      body.url !== url.origin + '/v1/media/' + body.id ||
      body.content_type !== mime ||
      !(expires > now())
    ) {
      throw failure(502, 'MEDIA_UPLOAD_FAILED')
    }
    return { url: body.url, expiresAt: new Date(expires).toISOString() }
  } catch (error) {
    if (error.code === 'NO_KEY') throw error
    throw failure(502, 'MEDIA_UPLOAD_FAILED')
  }
}

async function readUpload(req, max) {
  const size = Number(req.headers['content-length'] ?? 0)
  if (size > max) throw failure(413, 'INVALID_MEDIA')
  if (!Number.isSafeInteger(size) || size < 0) throw failure(400, 'INVALID_MEDIA')
  const chunks = []
  let bytes = 0
  // Keep the socket alive for an error response if a chunked upload is too large.
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length
    if (bytes > max) {
      req.resume()
      throw failure(413, 'INVALID_MEDIA')
    }
    chunks.push(chunk)
  }
  if (!bytes || (req.headers['content-length'] !== undefined && bytes !== size))
    throw failure(400, 'INVALID_MEDIA')
  return Buffer.concat(chunks, bytes)
}

export async function uploadMedia(req, { kind, owner, dir, relayBase, key, now = Date.now }) {
  const parent = folder(dir, owner)
  const mime = (req.headers['content-type'] || '').trim().toLowerCase()
  if (typeof kind !== 'string' || !Object.hasOwn(limits, kind) || !limits[kind].types.includes(mime)) {
    throw failure(415, 'INVALID_MEDIA')
  }
  if (!key) throw failure(403, 'NO_KEY')
  if (uploads >= 2) throw failure(503, 'MEDIA_BUSY')
  uploads++
  try {
    const bytes = await readUpload(req, limits[kind].bytes)
    const inspection = await inspectMedia(bytes, mime)
    const id = randomUUID()
    const receipt = await send(bytes, mime, relayBase, key, now)
    const path = join(parent, id + '.json')
    try {
      await mkdir(parent, { recursive: true, mode: 0o700 })
      await writeFile(path + '.tmp', JSON.stringify({ id, owner, kind, inspection, ...receipt }), {
        mode: 0o600,
        flag: 'wx',
        flush: true,
      })
      await rename(path + '.tmp', path)
    } catch {
      throw failure(503, 'MEDIA_STORAGE_UNAVAILABLE')
    }
    return { id, expiresAt: receipt.expiresAt }
  } finally {
    uploads--
  }
}

export async function loadUpload({ dir, owner, now = Date.now }, kind, id) {
  const parent = folder(dir, owner)
  if (typeof id !== 'string' || !uuid.test(id)) throw failure(400, 'INVALID_MEDIA')
  const path = join(parent, id + '.json')
  let item
  try {
    item = JSON.parse(await readFile(path, 'utf8'))
  } catch {
    throw failure(400, 'MEDIA_UNAVAILABLE')
  }
  if (
    item?.id !== id ||
    item.owner !== owner ||
    item.kind !== kind ||
    !limits[kind].types.includes(item.inspection?.mime) ||
    typeof item.url !== 'string' ||
    !(Date.parse(item.expiresAt) > now())
  )
    throw failure(400, 'MEDIA_UNAVAILABLE')
  return item
}

async function entries(directory) {
  try {
    return await readdir(directory, { withFileTypes: true })
  } catch (error) {
    if (error.code === 'ENOENT') return []
    throw error
  }
}

export async function cleanupUploads(dir, now = Date.now) {
  const base = join(dir, 'uploads')
  for (const owner of await entries(base)) {
    if (!owner.isDirectory() || !/^[1-9]\d*$/.test(owner.name)) continue
    const parent = join(base, owner.name)
    for (const file of await entries(parent)) {
      if (!file.isFile() || !uuid.test(file.name.replace(/\.json(?:\.tmp)?$/, ''))) continue
      const path = join(parent, file.name)
      try {
        if (file.name.endsWith('.json.tmp')) {
          if ((await lstat(path)).mtimeMs + ttl > now()) continue
        } else if (file.name.endsWith('.json')) {
          const receipt = JSON.parse(await readFile(path, 'utf8'))
          if (Date.parse(receipt?.expiresAt) > now()) continue
        } else continue
      } catch (error) {
        if (error.code === 'ENOENT') continue
        if (!(error instanceof SyntaxError)) throw error
      }
      await rm(path, { force: true })
    }
  }
}
