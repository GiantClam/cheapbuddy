// Offline Sub2API and Relay fixtures. No calls, secrets or mutable configuration outside this process.
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'

const h3 = 'MiniMax-H3'
const models = ['gpt-image-2.6', 'gpt-image-2.5', h3]
const accounts = ['alice', 'bob', 'nokey', 'poor', 'limited', 'blocked', 'unknown'].map((name, i) => ({
  id: 101 + i, username: name, email: name + '@example.test', status: 'active',
  role: 'user', balance: name === 'poor' ? 0 : 50
}))
const access = user => 'test-session-' + user.username
const credential = user => 'test-relay-' + user.username
const visible = user => user.username === 'limited' ? models.slice(0, 1) : user.username === 'blocked' ? [] : models

async function read(req, raw = false) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > (raw ? 50_000_000 : 200_000)) throw Error()
    if (!raw) chunks.push(chunk)
  }
  return raw ? size : JSON.parse(Buffer.concat(chunks).toString())
}

function price(model, seconds, multiplier) {
  const video = model === h3
  const count = video ? seconds : 1
  const quota = 7692 * count * multiplier
  const reservation = video
    ? { basis: 'requested_seconds', estimated_seconds: seconds, default_seconds: 6, min_seconds: 4, max_seconds: 15 }
    : { basis: 'requested_images', estimated_images: 1, default_n: 1 }
  return {
    object: 'cheapbuddy.pricing', model, data: { model_name: model }, group_ratio: { default: 1 },
    cheapbuddy: {
      billing_mode: 'paid', media_multiplier: multiplier, quota_per_usd: 500000,
      reservation: { ...reservation, estimated_quota: quota, estimated_amount_usd: quota / 500000 }
    }
  }
}

function renderVideo(task) {
  const { id, status } = task
  return {
    id, object: 'video', model: h3, status,
    ...(status === 'failed' ? { error: { code: 'video_generation_failed', message: 'Local trial failed' } } : {})
  }
}

export async function startMock(port = 5381) {
  const image = readFileSync(new URL('../../test-results/creation/fixtures/image.png', import.meta.url), 'base64')
  const video = readFileSync(new URL('../../test-results/creation/fixtures/video.mp4', import.meta.url))
  const samples = { image: Buffer.from(image, 'base64'), video, audio: readFileSync(new URL('../../test-results/creation/fixtures/audio.wav', import.meta.url)) }
  const tasks = new Map(), uploads = new Map(), submitted = new Map(), failedOnce = new Set()
  const stats = { attempts: 0, images: 0, videos: 0, replays: 0, keyCreates: 0, uploads: 0, polls: 0, downloads: 0, quotes: 0 }
  let multiplier = 1

  async function respond(req, res) {
    const origin = 'http://127.0.0.1:' + server.address().port
    const { pathname: path, searchParams: params } = new URL(req.url, origin)
    const method = req.method
    const route = method + ' ' + path
    res.setHeader('Cache-Control', 'no-store')
    function send(value, status = 200) {
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(value))
    }
    const account = data => send({ code: 0, data })
    const reject = (status, type) => send({ error: { type, message: 'Local test response' } }, status)

    if (route === 'GET /__stats') return send(stats)
    if (route === 'POST /__price') {
      const body = await read(req)
      if (![1, 2].includes(body.multiplier)) return reject(400, 'bad_multiplier')
      multiplier = body.multiplier
      return send({ multiplier })
    }
    if (route === 'GET /api/v1/settings/public') return account({ turnstile_enabled: false, registration_enabled: false })
    if (route === 'POST /api/v1/auth/login') {
      const { email, password } = await read(req)
      const user = accounts.find(u => u.email === email)
      if (!user || !password) return send({ code: 401, message: '仅允许本机测试账号。' }, 401)
      return account({ user, access_token: access(user), token_type: 'Bearer', expires_in: 7200 })
    }
    if (method === 'GET' && path.startsWith('/v1/media/')) {
      const upload = uploads.get(origin + path)
      if (!upload || upload.expires <= Date.now()) return reject(404, 'not_found')
      const sample = samples[upload.type]
      res.writeHead(200, { 'Content-Type': upload.contentType, 'Content-Length': sample.length })
      return res.end(sample)
    }
    const isAccount = path.startsWith('/api/v1/')
    const user = accounts.find(u => req.headers.authorization === 'Bearer ' + (isAccount ? access(u) : credential(u)))
    if (!user || (!isAccount && user.username === 'nokey')) return reject(401, 'authentication_error')

    if (route === 'GET /api/v1/user/profile') return account(user)
    if (route === 'GET /api/v1/keys') {
      const items = user.username === 'nokey' ? [] : [{
        id: user.id + 1000, user_id: user.id, key: credential(user), status: 'active', expires_at: null,
        quota: 0, quota_used: 0, group_id: 3, group: { id: 3, platform: 'composite', status: 'active' }
      }]
      return account({ items, page: 1, page_size: 20, total: items.length })
    }
    if (route === 'POST /api/v1/keys') { stats.keyCreates++; return reject(403, 'key_creation_disabled') }
    if (route === 'GET /api/v1/announcements') return account([])
    if (route === 'GET /api/v1/usage/dashboard/stats') return account({})
    if (route === 'GET /api/v1/usage/dashboard/models') return account({ models: [] })
    if (route === 'GET /api/v1/usage') return account({ items: [], total: 0 })
    if (route === 'GET /v1/models' && user.balance <= 0) return reject(403, 'permission_error')
    if (route === 'GET /v1/models') return send({ object: 'list', data: visible(user).map(id => ({ object: 'model', id })) })
    if (route === 'GET /v1/pricing') {
      stats.quotes++
      const model = params.get('model')
      const seconds = Number(params.get('seconds') || 6)
      if (!visible(user).includes(model) || !Number.isInteger(seconds) || seconds < 4 || seconds > 15 ||
          Number(params.get('n') || 1) !== 1) return reject(400, 'invalid_request_error')
      return send(price(model, seconds, multiplier))
    }
    if (route === 'POST /v1/media') {
      const content_type = req.headers['content-type']
      if (!/^(image|video|audio)\//.test(content_type) || !(await read(req, true))) return reject(400, 'invalid_media')
      const id = randomBytes(32).toString('hex')
      const url = origin + '/v1/media/' + id
      const expires = Date.now() + 1800000
      uploads.set(url, { owner: user.id, type: content_type.split('/')[0], contentType: content_type, expires })
      stats.uploads++
      return send({ object: 'media', id, url, content_type, expires_at: new Date(expires).toISOString() }, 201)
    }

    const match = /^\/v1\/videos\/([\w-]+)(\/content)?$/.exec(path)
    if (method === 'GET' && match) {
      const task = tasks.get(match[1])
      if (!task || task.owner !== user.id) return reject(404, 'not_found')
      if (!match[2]) {
        stats.polls++
        task.status = task.polls++ === 0 ? 'in_progress' : task.fail ? 'failed' : 'completed'
        return send(renderVideo(task))
      }
      if (task.status !== 'completed' || task.gone) return reject(404, 'not_found')
      stats.downloads++
      const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '')
      const start = range ? Number(range[1]) : 0
      const end = range?.[2] ? Math.min(Number(range[2]), video.length - 1) : video.length - 1
      res.setHeader('Accept-Ranges', 'bytes')
      if (start > end) {
        res.setHeader('Content-Range', 'bytes */' + video.length)
        return reject(416, 'invalid_range')
      }
      if (range) res.setHeader('Content-Range', 'bytes ' + start + '-' + end + '/' + video.length)
      res.writeHead(range ? 206 : 200, { 'Content-Type': 'video/mp4', 'Content-Length': end - start + 1 })
      return res.end(video.subarray(start, end + 1))
    }

    const isVideo = route === 'POST /v1/videos'
    if (!isVideo && route !== 'POST /v1/images/generations') return reject(404, 'not_found')
    stats.attempts++
    const body = await read(req)
    const { model, prompt, content = [], seconds, ratio } = body
    if (!visible(user).includes(model) || isVideo !== (model === h3)) return reject(403, 'model_unavailable')
    if (!user.balance) return reject(402, 'billing_error')
    if (!prompt?.trim() || !req.headers['idempotency-key']) return reject(400, 'invalid_request_error')
    if (isVideo) {
      if (!Number.isInteger(seconds) || seconds < 4 || seconds > 15 || body.resolution !== '768P' ||
          !['16:9','9:16','1:1','21:9','4:3','3:4', ...(content.length ? ['adaptive'] : [])].includes(ratio)) {
        return reject(400, 'invalid_request_error')
      }
      for (const item of content) {
        const media = uploads.get(item[item.type]?.url)
        if (!media || media.owner !== user.id || media.expires <= Date.now() || item.type !== media.type + '_url') {
          return reject(400, 'invalid_media')
        }
      }
    } else if (body.size !== '1024x1024' || Number(body.n ?? 1) !== 1 || body.response_format !== 'b64_json') {
      return reject(400, 'invalid_request_error')
    }

    const identity = user.id + ':' + req.headers['idempotency-key']
    const request = JSON.stringify(body)
    const previous = submitted.get(identity)
    if (previous) {
      stats.replays++
      if (previous.request !== request) return reject(409, 'idempotency_conflict')
      if (!previous.task) return reject(409, 'accepted_unknown')
      return send(renderVideo(previous.task))
    }
    const firstTry = user.id + ':' + prompt
    const fail = prompt.startsWith('[fail]') && !failedOnce.has(firstTry)
    if (fail) failedOnce.add(firstTry)
    stats[isVideo ? 'videos' : 'images']++
    stats.last = { user: user.id, model, seconds, ratio, roles: content.map(item => item.role) }
    const task = isVideo ? {
      id: 'video_' + randomBytes(12).toString('hex'), owner: user.id, status: 'queued',
      polls: 0, fail, gone: prompt.startsWith('[gone]')
    } : null
    submitted.set(identity, { request, task })
    if (task) tasks.set(task.id, task)
    if (prompt.startsWith('[unknown]')) return reject(409, 'accepted_unknown')
    if (prompt.startsWith('[slow]')) await sleep(900)
    if (task) return send(renderVideo(task))
    if (fail) return reject(400, 'invalid_request_error')
    return send({ created: Math.floor(Date.now() / 1000), data: [{ b64_json: image }] })
  }

  const server = createServer((req, res) => {
    respond(req, res).catch(() => { res.writeHead(400); res.end() })
  })
  server.listen(port, '127.0.0.1')
  await once(server, 'listening')
  return server
}
