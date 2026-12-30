import { createHash } from 'node:crypto'
import { isAbsolute } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { uploadMedia, buildPayload, cleanupUploads } from './payload.mjs'
import { loadUpload } from './media-store.mjs'
import { limits } from './media-validation.mjs'
import { failure, authenticate, catalog, quote, readJson, receiptKey } from './studio-account.mjs'
import { decodeImage } from './studio-image.mjs'
import { createIndex } from './studio-index.mjs'

const imageLifetime = 30 * 60_000
const submissionWindow = 30 * 60_000
const videoStatus = new Map([
  ['queued', 'pending'], ['in_progress', 'running'], ['completed', 'succeeded'], ['failed', 'failed']
])
const active = new Set(['pending', 'running', 'unknown'])
const videoID = /^[a-zA-Z0-9_-]{1,191}$/

function trustedOrigin(value) {
  if (!value) return
  try {
    const url = new URL(value)
    if ((url.protocol === 'https:' || (url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))) &&
        url.pathname === '/' && !url.search && !url.hash && !url.username && !url.password) return url.origin
  } catch {}
}

function send(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(value))
}

function relay(context, path, key, options = {}) {
  return fetch(context.relayBase + '/v1/' + path, {
    ...options, redirect: 'error', signal: AbortSignal.timeout(options.method === 'POST' ? 330_000 : path.endsWith('/content') ? 120_000 : 15_000),
    headers: { Authorization: 'Bearer ' + key, ...options.headers }
  })
}

function videoReceipt(task, body, now) {
  if (typeof body?.id !== 'string' || !videoID.test(body.id) || (task.upstream && task.upstream !== body.id)) throw Error()
  task.upstream = body.id
  task.status = videoStatus.get(body.status) ?? 'unknown'
  const expires = typeof body.expires_at === 'number' ? body.expires_at * 1000 : Date.parse(body.expires_at)
  if (Number.isFinite(expires) && expires > 0) task.expiresAt = new Date(expires).toISOString()
  if (task.status === 'succeeded' && Date.parse(task.expiresAt) <= now()) task.status = 'expired'
}

function blocking(task, now) {
  // A timeout releases only the editor. Preserve the original receipt and
  // idempotency key even after a user may intentionally start another task.
  return active.has(task.status) && now() < Date.parse(task.createdAt) + submissionWindow
}

function view(task, now) {
  const { id, model, kind, prompt, status, createdAt, amount, seconds, ratio, expiresAt } = task
  return { id, model, kind, prompt, status, createdAt, amount, seconds, ratio, expiresAt, blocking: blocking(task, now) }
}

async function createTask(input, context) {
  const { dir, user: { id: owner }, now, store } = context
  const { id, model, kind, prompt } = input
  const fingerprint = createHash('sha256').update(JSON.stringify(input)).digest('hex')
  let submission
  const task = await store.run(owner, async tasks => {
    const previous = tasks.find(item => item.id === id)
    if (previous) {
      if (previous.fingerprint !== fingerprint) throw failure(409, 'ID_CONFLICT')
      return previous
    }
    if (tasks.some(item => blocking(item, now))) throw failure(409, 'TASK_ACTIVE')
    let body = await buildPayload(input, { owner, dir, now })
    // An empty wallet can make /v1/models return 403 even for a valid key.
    // Check only new submissions so an existing paid receipt stays accessible.
    if (context.user.balance <= 0) throw failure(402, 'INSUFFICIENT_BALANCE')
    const { amount, key, keyId } = await quote(context, model, body.seconds)
    if (input.amount !== amount) throw failure(409, 'QUOTE_CHANGED')
    if (context.user.balance < amount) throw failure(402, 'INSUFFICIENT_BALANCE')
    // Key discovery and pricing may have taken longer than the remaining
    // lifetime of a reference. Recheck before the paid request is committed.
    if (body.content) body = await buildPayload(input, { owner, dir, now })
    // A crash between the durable write and the response is ambiguous. Never
    // start another POST to discover whether the first one was accepted.
    const record = { id, model, kind, prompt: prompt.trim(), amount, fingerprint, status: 'unknown', createdAt: new Date(now()).toISOString() }
    if (kind === 'video') Object.assign(record, { seconds: body.seconds, ratio: body.ratio, keyId })
    tasks.unshift(record)
    submission = { key, body }
    return record
  })
  if (!submission) return view(task, now)

  // Keep the original request alive for the relay's full submission window, even
  // if the browser/proxy disconnects. Never make a second billable request.
  const { jobs, responseWaitMs } = context
  const jobKey = owner + ':' + id
  const work = finishSubmission(task, submission, context).finally(() => jobs.delete(jobKey))
  jobs.set(jobKey, work)
  let timeout
  try {
    const early = new Promise(resolve => {
      timeout = setTimeout(() => resolve({ ...view(task, now), status: 'pending' }), responseWaitMs)
    })
    return await Promise.race([work, early])
  } finally {
    clearTimeout(timeout)
  }
}

async function finishSubmission(task, submission, context) {
  const { store, now, user: { id: owner } } = context
  const { id, kind } = task
  const isImage = kind === 'image'
  let image
  let rejection
  try {
    const response = await relay(context, isImage ? 'images/generations' : 'videos', submission.key, {
      method: 'POST', body: JSON.stringify(submission.body),
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': id }
    })
    if (!response.ok) {
      if (response.status === 402) {
        // Relay can also return 402 when the reservation service is unavailable.
        const detail = await readJson(response.body, 16 * 1024).catch(() => null)
        const code = detail?.error?.code ?? detail?.code
        rejection = failure(402, code === 'INSUFFICIENT_BALANCE' ? code : 'RESERVATION_FAILED')
      } else {
        await response.body?.cancel()
      }
      // HTTP 409 includes accepted_unknown from Relay. An unconfirmed
      // submission is never presented as a failed or refunded generation.
      if (response.status >= 400 && response.status < 500 && ![408, 409].includes(response.status)) {
        task.status = 'failed'
        if (response.status === 401) rejection = failure(403, 'NO_KEY')
        if (response.status === 403) rejection = failure(403, 'MODEL_UNAVAILABLE')
      }
    } else if (isImage) {
      image = await decodeImage(await readJson(response.body, 30 * 1024 * 1024))
    } else {
      videoReceipt(task, await readJson(response.body), now)
    }
  } catch {
    task.status = 'unknown'
  }
  await store.run(owner, async tasks => {
    const entry = tasks.find(item => item.id === id)
    if (!entry) throw failure(503, 'UNAVAILABLE')
    if (image) {
      await store.writeImage(owner, id, image.bytes)
      task.status = 'succeeded'
      task.extension = image.extension
      task.expiresAt = new Date(now() + imageLifetime).toISOString()
    }
    Object.assign(entry, task)
  })
  if (rejection) throw rejection
  return view(task, now)
}

async function listTasks(context) {
  const { store, user, now } = context
  const history = await store.run(user.id, tasks => tasks)
  const display = task => task.status === 'unknown' && context.jobs.has(user.id + ':' + task.id)
    ? { ...view(task, now), status: 'pending' } : view(task, now)
  const pending = history.filter(task => task.upstream && active.has(task.status))
  if (!pending.length) return history.map(display)

  // Do not hold the storage queue open while polling slow video jobs. A
  // concurrent refresh that has already reached a terminal state wins.
  let key
  try { key = await receiptKey(context, pending[0].keyId) }
  catch (error) {
    if (error.status === 401) throw error
    return history.map(display)
  }
  const updates = new Map()
  await Promise.allSettled(pending.map(async task => {
    const response = await relay(context, 'videos/' + task.upstream, key)
    if (response.ok) videoReceipt(task, await readJson(response.body), now)
    else {
      await response.body?.cancel()
      if (response.status !== 410) return
      task.status = 'expired'
    }
    updates.set(task.id, task)
  }))
  return store.run(user.id, tasks => {
    for (const entry of tasks) {
      const update = updates.get(entry.id)
      if (update && entry.upstream === update.upstream && active.has(entry.status)) {
        if (entry.status === 'running' && update.status === 'pending') continue
        Object.assign(entry, update)
      }
    }
    return tasks.map(display)
  })
}

async function expire(context, id) {
  await context.store.run(context.user.id, tasks => {
    const task = tasks.find(item => item.id === id)
    if (task) task.status = 'expired'
  })
  throw failure(410, 'EXPIRED')
}

async function uploadContent(res, { dir, user, now, relayBase }, kind, id) {
  const receipt = await loadUpload({ dir, owner: user.id, now }, kind, id)
  // The public URL is a bearer capability. Use only its validated path on
  // our configured Relay, with no forwarded authorization or cookies.
  const path = new URL(receipt.url).pathname
  if (!/^\/v1\/media\/[a-f0-9]{64}$/.test(path)) throw failure(400, 'MEDIA_UNAVAILABLE')
  const response = await fetch(relayBase + path, {
    headers: { 'Accept-Encoding': 'identity' }, redirect: 'manual', signal: AbortSignal.timeout(60_000)
  })
  const mime = response.headers.get('content-type')?.trim().toLowerCase()
  const length = response.headers.get('content-length')
  const max = limits[kind].bytes
  if (response.status !== 200 || mime !== receipt.inspection.mime || response.headers.has('content-encoding') ||
      (length !== null && !(Number(length) > 0 && Number(length) <= max)) || Date.parse(receipt.expiresAt) <= now()) {
    await response.body?.cancel()
    throw failure(400, 'MEDIA_UNAVAILABLE')
  }
  const headers = { 'Content-Type': mime, 'Content-Security-Policy': "default-src 'none'" }
  if (length !== null) {
    // Relay supplies an exact content length. Stream without buffering up to
    // 15 simultaneous references in the studio's memory.
    res.writeHead(200, { ...headers, 'Content-Length': length })
    return pipeline(Readable.fromWeb(response.body), res)
  }
  // A proxy may use chunked transfer. Bound the actual bytes before serving.
  const chunks = []
  let size = 0
  for await (const chunk of response.body) {
    size += chunk.length
    if (size > max) throw failure(400, 'MEDIA_UNAVAILABLE')
    chunks.push(chunk)
  }
  if (!size || Date.parse(receipt.expiresAt) <= now()) throw failure(400, 'MEDIA_UNAVAILABLE')
  res.writeHead(200, { ...headers, 'Content-Length': size })
  res.end(Buffer.concat(chunks, size))
}

async function content(req, res, context, id, download) {
  const { store, user } = context
  const task = await store.run(user.id, tasks => tasks.find(item => item.id === id))
  if (!task) throw failure(404, 'NOT_FOUND')
  if (task.status === 'expired') throw failure(410, 'EXPIRED')
  if (task.status !== 'succeeded') throw failure(409, 'TASK_ACTIVE')
  const headers = { 'Content-Security-Policy': "default-src 'none'" }
  if (download) headers['Content-Disposition'] = 'attachment; filename="cheapbuddy-' + id + '.' + (task.extension || 'mp4') + '"'
  if (task.kind === 'image') {
    let bytes
    try { bytes = await store.readImage(user.id, id) }
    catch (error) {
      if (error.code === 'ENOENT') return expire(context, id)
      throw error
    }
    const type = task.extension === 'jpg' ? 'image/jpeg' : 'image/' + task.extension
    res.writeHead(200, { ...headers, 'Content-Type': type, 'Content-Length': bytes.length })
    return res.end(req.method === 'HEAD' ? undefined : bytes)
  }
  const key = await receiptKey(context, task.keyId)
  const upstream = await relay(context, 'videos/' + task.upstream + '/content', key, {
    headers: { 'Accept-Encoding': 'identity', ...(req.headers.range ? { Range: req.headers.range } : {}) }
  })
  if (upstream.status === 404 || upstream.status === 410) {
    await upstream.body?.cancel()
    return expire(context, id)
  }
  if (upstream.status === 416) {
    await upstream.body?.cancel()
    const range = upstream.headers.get('content-range')
    if (range) res.setHeader('Content-Range', range)
    throw failure(416, 'INVALID_INPUT')
  }
  if (![200, 206].includes(upstream.status) || !/^(?:video\/mp4|application\/octet-stream)(?:\s*;|$)/i.test(upstream.headers.get('content-type'))) {
    await upstream.body?.cancel()
    if (upstream.status === 401 || upstream.status === 403) throw failure(403, 'NO_KEY')
    throw failure(503, 'UNAVAILABLE')
  }
  for (const name of ['accept-ranges', 'content-range', 'content-length']) {
    const value = upstream.headers.get(name)
    if (value && !(name === 'content-length' && upstream.headers.has('content-encoding'))) headers[name] = value
  }
  res.writeHead(upstream.status, { ...headers, 'Content-Type': 'video/mp4' })
  if (req.method === 'HEAD') {
    await upstream.body?.cancel()
    return res.end()
  }
  await pipeline(Readable.fromWeb(upstream.body), res)
}

export function createStudioHandler({ accountBase, relayBase, dir, now = Date.now, responseWaitMs = 8000 } = {}) {
  const jobs = new Map()
  accountBase = trustedOrigin(accountBase)
  relayBase = trustedOrigin(relayBase)
  const store = accountBase && relayBase && dir && isAbsolute(dir) ? createIndex(dir, now) : null
  let sweeping
  const cleanup = () => {
    if (!sweeping) {
      sweeping = Promise.allSettled([store.cleanup(), cleanupUploads(dir, now)]).finally(() => { sweeping = null })
    }
    return sweeping
  }
  const timer = store && setInterval(cleanup, 60_000)
  timer?.unref?.()
  if (store) cleanup()

  async function handler(req, res) {
    res.setHeader('Cache-Control', 'private, no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    try {
      if (!store) throw failure(503, 'UNAVAILABLE')
      const url = new URL(req.url, 'http://localhost')
      const path = url.pathname
      const identity = await authenticate(req, accountBase)
      const context = { accountBase, relayBase, dir, now, store, jobs, responseWaitMs, ...identity }
      if (req.method === 'GET' && path === '/create/api/session') return send(res, 200, await catalog(context))
      if (req.method === 'GET' && path === '/create/api/quote') {
        const seconds = url.searchParams.get('seconds')
        const { amount } = await quote(context, url.searchParams.get('model'), seconds === null ? 6 : Number(seconds))
        return send(res, 200, { amount })
      }
      if (req.method === 'POST' && path === '/create/api/uploads') {
        const { key } = await catalog(context, 'MiniMax-H3')
        const result = await uploadMedia(req, { kind: url.searchParams.get('kind'), owner: identity.user.id, dir, relayBase, key, now })
        return send(res, 201, result)
      }
      const preview = /^\/create\/api\/uploads\/(image|audio|video)\/([a-f0-9-]{36})\/content$/.exec(path)
      if (req.method === 'GET' && preview) return await uploadContent(res, context, preview[1], preview[2])
      if (path === '/create/api/tasks' && req.method === 'POST') {
        if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'])) throw failure(415, 'INVALID_INPUT')
        const input = await readJson(req, 128 * 1024).catch(error => {
          if (error.status === 413) throw error
          throw failure(400, 'INVALID_INPUT')
        })
        if (!input || typeof input !== 'object' || Array.isArray(input)) throw failure(400, 'INVALID_INPUT')
        return send(res, 200, { task: await createTask(input, context) })
      }
      if (path === '/create/api/tasks' && req.method === 'GET') return send(res, 200, { tasks: await listTasks(context) })
      const match = /^\/create\/api\/tasks\/([a-f0-9-]{36})\/content$/i.exec(path)
      if (match && ['GET', 'HEAD'].includes(req.method)) return await content(req, res, context, match[1], url.searchParams.get('download') === '1')
      throw failure(404, 'NOT_FOUND')
    } catch (error) {
      if (res.headersSent) return res.destroy()
      if (error.status >= 400 && error.status < 600 && /^[A-Z_]+$/.test(error.code)) return send(res, error.status, { code: error.code })
      return send(res, 503, { code: 'UNAVAILABLE' })
    }
  }
  handler.close = () => { clearInterval(timer); return Promise.allSettled([sweeping, ...jobs.values()]) }
  return handler
}
