import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import childProcess from 'node:child_process'
import { syncBuiltinESMExports } from 'node:module'
import { PassThrough } from 'node:stream'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createStudioHandler } from '../create/server/studio.mjs'
import { createIndex } from '../create/server/studio-index.mjs'

const receiptLifetime = 30 * 60_000

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const reference = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAQAAAAEAAQAAAAB0CZXLAAAAH0lEQVR4nO3BAQ0AAADCoPdPbQ43oAAAAAAAAAAAvg0hAAAB8Wch7gAAAABJRU5ErkJggg==', 'base64')
const image = () => ({ id: randomUUID(), kind: 'image', model: 'gpt-image-2.6', prompt: 'A boat', amount: 0.05 })
const video = () => ({
  id: randomUUID(), kind: 'video', mode: 'text', model: 'MiniMax-H3', prompt: 'A film',
  seconds: 6, ratio: '16:9', amount: 0.05, uploads: {}
})

async function local(t, listener) {
  const server = createServer(listener)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise(resolve => {
    server.close(resolve)
    server.closeAllConnections()
  }))
  return 'http://127.0.0.1:' + server.address().port
}

async function setup(t, { diskFixture = false } = {}) {
  const folder = resolve('test-results/creation/private')
  await mkdir(folder, { recursive: true })
  const dir = await mkdtemp(join(folder, 'service-'))
  const state = {
    dir, balance: 1, amount: 0.05, time: Date.parse('2026-12-29T00:00:00Z'),
    models: ['MiniMax-H3', 'gpt-image-2.6', 'gpt-image-2.5', 'other'],
    keys: [{ id: 1, key: 'fixture-media', status: 'active' }],
    requested: [], submitted: [], status: 'queued', poll: 'in_progress',
    image: { data: [{ b64_json: png }] }
  }
  const origin = await local(t, async (req, res) => {
    const url = new URL(req.url, 'http://localhost')
    const path = url.pathname
    const auth = req.headers.authorization
    const send = (body, status = 200) => {
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(body))
    }
    state.requested.push([req.method, req.url, auth])
    if (path.startsWith('/api/v1/')) {
      const id = { 'Bearer alice': 1, 'Bearer same-owner': 1, 'Bearer bob': 2 }[auth]
      if (!id) return send({}, 401)
      if (path === '/api/v1/user/profile') return send({ code: 0, data: { id, balance: state.balance, status: 'active' } })
      if (path === '/api/v1/keys' && req.method === 'GET') {
        const page = Number(url.searchParams.get('page'))
        const items = state.keys.slice(20 * (page - 1), 20 * page).map(k => ({ user_id: id, ...k }))
        return send({ code: 0, data: { items, total: state.keys.length } })
      }
      return send({}, 404)
    }
    const mediaPath = '/v1/media/' + 'a'.repeat(64)
    if (path === mediaPath && req.method === 'GET') {
      state.previewHeaders = req.headers
      res.writeHead(state.previewStatus ?? 200, {
        'Content-Type': state.previewMime ?? 'image/png', 'Set-Cookie': 'never-forward',
        Location: '/private', ...(state.chunked ? {} : { 'Content-Length': state.previewLength ?? reference.length })
      })
      return res.end(reference)
    }
    if (auth !== 'Bearer fixture-media') return send({}, 401)
    if (path === '/v1/media' && req.method === 'POST') {
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      if (!(state.uploadBytes ?? reference).equals(Buffer.concat(chunks))) return send({}, 400)
      return send({ id: 'a'.repeat(64), url: 'https://media.invalid' + mediaPath,
        content_type: req.headers['content-type'], expires_at: new Date(state.time + 60_000).toISOString() }, 201)
    }
    if (path === '/v1/models') return send({ data: state.models.map(id => ({ id })) }, state.catalogStatus)
    if (path === '/v1/pricing') {
      state.time += state.quoteDelay ?? 0
      return send({
        model: url.searchParams.get('model'),
        cheapbuddy: { reservation: { estimated_amount_usd: state.amount } }
      }, state.quoteStatus)
    }
    if (path === '/v1/videos' || path === '/v1/images/generations') {
      let data = ''
      for await (const chunk of req) data += chunk
      state.submitted.push({ key: req.headers['idempotency-key'], body: JSON.parse(data) })
      if (state.delayReceipt) await state.delayReceipt
      if (state.abort) return req.socket.destroy()
      if (state.rejected) return send({ error: state.relayError ?? { type: 'accepted_unknown', message: 'private upstream data' } }, state.rejected)
      if (path.endsWith('/generations')) return send(state.image)
      return send({ id: 'task_remote', status: state.status })
    }
    if (path === '/v1/videos/task_remote') {
      if (state.delayPoll) await state.delayPoll
      return send({ id: state.pollID ?? 'task_remote', status: state.poll, expires_at: state.expires }, state.pollStatus)
    }
    if (path === '/v1/videos/task_remote/content') {
      if (state.gone) return send({}, 410)
      if (req.headers.range === 'bytes=99-') {
        res.writeHead(416, { 'Content-Range': 'bytes */5' })
        return res.end()
      }
      const partial = req.headers.range === 'bytes=1-2'
      res.writeHead(partial ? 206 : 200, {
        'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes', 'Set-Cookie': 'should-never-reach-browser',
        ...(partial ? { 'Content-Range': 'bytes 1-2/5' } : {})
      })
      return res.end(partial ? 'id' : 'video')
    }
    return send({}, 404)
  })

  const options = { accountBase: origin, relayBase: origin, ...(diskFixture ? { dir } : {}), now: () => state.time }
  let handler = createStudioHandler(options)
  state.restart = async (changes = {}) => {
    await handler.close()
    handler = createStudioHandler({ ...options, ...changes })
  }
  const root = await local(t, (req, res) => handler(req, res))
  t.after(async () => {
    await handler.close()
    await rm(dir, { recursive: true, force: true })
  })
  state.get = (path, token = 'alice', options = {}) => fetch(root + '/create/api/' + path, {
    ...options, headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...options.headers }
  })
  state.post = (input, token) => state.get('tasks', token, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input)
  })
  state.task = async (id, token) => {
    const response = await state.get('tasks/' + id, token)
    const body = await response.json()
    assert.equal(response.status, 200, JSON.stringify(body))
    assert.deepEqual(Object.keys(body), ['task'])
    return body.task
  }
  state.upload = async () => {
    const response = await state.get('uploads?kind=image', 'alice', {
      method: 'POST', headers: { 'Content-Type': 'image/png' }, body: reference
    })
    assert.equal(response.status, 201, JSON.stringify(await response.clone().json()))
    return response.json()
  }
  return state
}

async function errorOf(response, status, code) {
  const body = await response.json()
  assert.equal(response.status, status, JSON.stringify(body))
  assert.deepEqual(body, { code })
}

test('studio rejects anonymous access, stale credentials and expected-account mismatch; config fails closed', async t => {
  const s = await setup(t)
  for (const path of ['session?tokvi_user=1', 'quote', 'tasks', 'uploads', 'tasks/' + randomUUID() + '/content']) {
    await errorOf(await s.get(path, '', { method: path === 'uploads' ? 'POST' : 'GET' }), 401, 'LOGIN_REQUIRED')
  }
  assert.equal(s.requested.length, 0)
  await errorOf(await s.get('session', 'expired'), 401, 'LOGIN_REQUIRED')
  await errorOf(await s.get('tasks', 'bob', { headers: { 'X-CheapBuddy-User': '1' } }), 409, 'ACCOUNT_CHANGED')
  await s.restart({ relayBase: undefined })
  await errorOf(await s.get('session'), 503, 'UNAVAILABLE')
  await s.restart({ accountBase: 'http://example.invalid' })
  await errorOf(await s.get('session'), 503, 'UNAVAILABLE')
})

test('studio never creates a key, skips disabled, restricted, foreign and exhausted keys across pages', async t => {
  const s = await setup(t)
  const key = s.keys[0]
  s.keys = [
    { ...key, status: 'disabled' }, { ...key, expires_at: '2026-01-01' },
    { ...key, user_id: 8 }, { ...key, group: { status: 'disabled' } },
    { ...key, ip_whitelist: ['192.0.2.1'] }, { ...key, quota: 1, quota_used: 1 },
    { ...key, rate_limit_5h: 1, usage_5h: 1 }
  ]
  assert.deepEqual(await (await s.get('session')).json(), { user: { id: 1, balance: 1 }, hasKey: false, models: [] })
  await errorOf(await s.post(video()), 403, 'NO_KEY')
  assert(s.requested.every(([method, path]) => method === 'GET' && path.startsWith('/api/v1/')))
  s.keys = [...Array(20).fill(s.keys[0]), key]
  const session = await s.get('session')
  assert.match(session.headers.get('cache-control'), /no-store/)
  assert.deepEqual(await session.json(), {
    user: { id: 1, balance: 1 }, hasKey: true, models: ['gpt-image-2.6', 'gpt-image-2.5', 'MiniMax-H3']
  })
  assert(s.requested.some(([, path]) => path.includes('page=2&')))
  s.catalogStatus = 401
  await errorOf(await s.post(video()), 403, 'NO_KEY')
  assert.equal(s.submitted.length, 0)
})

test('studio checks model, duration, amount, key quota and available balance immediately before submission', async t => {
  const s = await setup(t)
  const input = video()
  const path = 'quote?model=MiniMax-H3&seconds=6'
  assert.deepEqual(await (await s.get(path)).json(), { amount: 0.05 })
  assert(s.requested.some(([, url]) => url === '/v1/pricing?model=MiniMax-H3&seconds=6'))
  await errorOf(await s.get('quote?model=MiniMax-H3&seconds=16'), 400, 'INVALID_INPUT')
  await errorOf(await s.get('quote?model=other'), 400, 'INVALID_INPUT')
  await errorOf(await s.post({ ...input, seconds: 3 }), 400, 'INVALID_INPUT')
  await errorOf(await s.post({ ...input, prompt: ' ' }), 400, 'INVALID_INPUT')
  s.models = ['gpt-image-2.5']
  await errorOf(await s.post(input), 403, 'MODEL_UNAVAILABLE')
  s.models.push(input.model)
  s.amount = 0.07
  await errorOf(await s.post(input), 409, 'QUOTE_CHANGED')
  s.amount = null
  await errorOf(await s.post(input), 503, 'QUOTE_UNAVAILABLE')
  s.amount = input.amount
  s.keys[0].quota = 0.03
  await errorOf(await s.post(input), 403, 'NO_KEY')
  s.keys[0].quota = 0
  s.balance = 0.01
  await errorOf(await s.post(input), 402, 'INSUFFICIENT_BALANCE')
  await errorOf(await s.get('tasks/' + input.id), 404, 'NOT_FOUND')
  assert.equal(s.submitted.length, 0)
})

test('empty wallets report insufficient balance even when the model catalog would deny access', async t => {
  const s = await setup(t)
  s.catalogStatus = 403
  for (const balance of [0, -0.01]) {
    s.balance = balance
    for (const input of [image(), video()]) {
      await errorOf(await s.post(input), 402, 'INSUFFICIENT_BALANCE')
    }
  }
  assert.equal(s.submitted.length, 0)
  await errorOf(await s.get('tasks'), 404, 'NOT_FOUND')
  assert.ok(s.requested.every(([, path]) => path === '/api/v1/user/profile'))
})

test('new tasks check the current wallet while a duplicate returns the paid receipt', async t => {
  const s = await setup(t)
  const input = image()
  const { amount } = await (await s.get('quote?model=' + input.model)).json()
  s.balance = amount - 0.01
  await errorOf(await s.post(input), 402, 'INSUFFICIENT_BALANCE')
  assert.equal(s.submitted.length, 0)
  s.balance = amount
  const first = await (await s.post(input)).json()
  assert.equal(first.task.status, 'succeeded')
  s.balance = 0
  const { image: output, ...receipt } = first.task
  assert.deepEqual(output, { data: png, type: 'image/png' })
  assert.deepEqual(await (await s.post(input)).json(), { task: receipt })
  await errorOf(await s.post(video()), 402, 'INSUFFICIENT_BALANCE')
  assert.equal(s.submitted.length, 1)
})

test('polling one receipt never polls other tasks and listing cannot trigger relay reads', async t => {
  const s = await setup(t)
  const first = video()
  await s.post(first)
  s.poll = 'completed'
  await s.task(first.id)
  s.poll = 'in_progress'
  const second = video()
  await s.post(second)
  const polls = () => s.requested.filter(([, path]) => path === '/v1/videos/task_remote').length
  const count = polls()
  await errorOf(await s.get('tasks'), 404, 'NOT_FOUND')
  await errorOf(await s.get('tasks/' + randomUUID()), 404, 'NOT_FOUND')
  await errorOf(await s.get('tasks/' + first.id, 'bob'), 404, 'NOT_FOUND')
  assert.equal(polls(), count)
  assert.equal((await s.task(second.id)).id, second.id)
  assert.equal(polls(), count + 1)
  assert.equal((await (await s.post(first)).json()).task.status, 'succeeded')
  assert.equal(s.submitted.length, 2)
})

test('video content keeps HEAD, range errors and owner checks after completion', async t => {
  const s = await setup(t)
  const input = video()
  await s.post(input)
  s.poll = 'completed'
  await s.task(input.id)
  const path = 'tasks/' + input.id + '/content'
  const head = await s.get(path, 'same-owner', { method: 'HEAD', headers: { Range: 'bytes=1-2' } })
  assert.equal(head.status, 206)
  assert.equal(head.headers.get('content-type'), 'video/mp4')
  assert.equal(head.headers.get('content-range'), 'bytes 1-2/5')
  assert.equal(await head.text(), '')
  const invalid = await s.get(path, 'alice', { headers: { Range: 'bytes=99-' } })
  assert.equal(invalid.headers.get('content-range'), 'bytes */5')
  await errorOf(invalid, 416, 'INVALID_INPUT')
  const count = s.requested.filter(([, path]) => path.endsWith('/content')).length
  assert.equal((await s.get(path, 'bob', { method: 'HEAD' })).status, 404)
  assert.equal(s.requested.filter(([, path]) => path.endsWith('/content')).length, count)
})

test('malformed video polling cannot partially replace a valid receipt', async t => {
  const s = await setup(t)
  const input = video()
  await s.post(input)
  assert.equal((await s.task(input.id)).status, 'running')
  s.poll = 'completed'
  s.expires = 1e30
  assert.equal((await s.task(input.id)).status, 'running')
  s.expires = undefined
  assert.equal((await s.task(input.id)).status, 'succeeded')
})

test('relay wallet errors distinguish a depleted wallet from an ambiguous reservation failure', async t => {
  const s = await setup(t)
  s.rejected = 402
  s.relayError = { type: 'billing_error', message: 'Insufficient balance or reservation unavailable' }
  const clip = video()
  const picture = image()
  await errorOf(await s.post(clip), 402, 'RESERVATION_FAILED')
  s.relayError = { code: 'INSUFFICIENT_BALANCE' }
  await errorOf(await s.post(picture), 402, 'INSUFFICIENT_BALANCE')
  assert.equal(s.submitted.length, 2)
  for (const input of [clip, picture]) assert.equal((await s.task(input.id)).status, 'failed')
})

test('studio sends a single paid request under concurrency; only its owner may retrieve the result', async t => {
  const s = await setup(t)
  const input = video()
  const responses = await Promise.all([s.post(input), s.post(input), s.post(input)])
  for (const response of responses) assert.equal((await response.json()).task.id, input.id)
  assert.equal(s.submitted.length, 1)
  assert.equal(s.submitted[0].key, input.id)
  assert.deepEqual(s.submitted[0].body, { model: input.model, prompt: input.prompt, resolution: '768P', seconds: 6,
    ratio: '16:9', context_ir_enabled: false, aigc_watermark: false })
  await errorOf(await s.post({ ...input, prompt: 'different' }), 409, 'ID_CONFLICT')
  await errorOf(await s.post(video()), 409, 'TASK_ACTIVE')
  const path = 'tasks/' + input.id + '/content?download=1'
  const polls = () => s.requested.filter(([, url]) => url === '/v1/videos/task_remote').length
  await errorOf(await s.get('tasks/' + input.id, 'bob'), 404, 'NOT_FOUND')
  assert.equal(polls(), 0)
  await errorOf(await s.get(path, 'bob'), 404, 'NOT_FOUND')
  const task = await s.task(input.id, 'same-owner')
  assert.equal(task.status, 'running')
  assert.equal(task.blocking, true)
  assert(!JSON.stringify(task).includes('task_remote'))
  s.pollStatus = 503
  assert.equal((await s.task(input.id)).status, 'running')
  s.pollStatus = 200
  s.poll = 'completed'
  s.pollID = 'task_wrong'
  assert.equal((await s.task(input.id)).status, 'running')
  s.pollID = undefined
  assert.equal((await s.task(input.id)).status, 'succeeded')
  const clip = await s.get(path, 'same-owner', { headers: { Range: 'bytes=1-2' } })
  assert.equal(clip.status, 206)
  assert.equal(clip.headers.get('content-range'), 'bytes 1-2/5')
  assert.equal(clip.headers.get('set-cookie'), null)
  assert.match(clip.headers.get('content-disposition'), /^attachment;/)
  assert.equal(await clip.text(), 'id')
  s.gone = true
  await errorOf(await s.get(path), 410, 'EXPIRED')
  assert.equal((await s.task(input.id)).status, 'expired')
  assert.equal(s.submitted.length, 1)
})

test('paid video reads survive depleted credit without admitting restricted keys or another owner', async t => {
  const s = await setup(t)
  const input = video()
  s.balance = input.amount
  await s.post(input)
  s.balance = 0
  s.catalogStatus = 403
  s.poll = 'completed'
  s.keys[0].quota = s.keys[0].quota_used = 1
  const path = 'tasks/' + input.id + '/content'
  assert.equal((await s.task(input.id)).status, 'succeeded')
  await errorOf(await s.get(path, 'bob'), 404, 'NOT_FOUND')
  assert.equal(await (await s.get(path)).text(), 'video')
  await errorOf(await s.post(video()), 402, 'INSUFFICIENT_BALANCE')
  const key = s.keys[0]
  s.keys = [{ ...key, key: 'spent', status: 'quota_exhausted' }, { ...key, id: 2 }]
  assert.equal(await (await s.get(path)).text(), 'video')
  for (const banned of [{ status: 'disabled' }, { user_id: 2 }, { ip_whitelist: ['127.0.0.1'] },
    { expires_at: new Date(s.time - 1).toISOString() }]) {
    s.keys = [{ ...key, ...banned }]
    await errorOf(await s.get(path), 403, 'NO_KEY')
  }
  assert.equal(s.submitted.length, 1)
})

test('slow images await the original response; concurrent duplicates never receive generated bytes', async t => {
  const s = await setup(t)
  await s.restart({ responseWaitMs: 15 })
  const input = image()
  let finish
  s.delayReceipt = new Promise(resolve => { finish = resolve })
  t.after(() => finish())
  let settled = false
  const original = s.post(input).then(response => { settled = true; return response })
  try {
    for (let i = 0; i < 100 && !s.submitted.length; i++) await new Promise(resolve => setTimeout(resolve, 5))
    assert.equal(s.submitted.length, 1)
    await new Promise(resolve => setTimeout(resolve, 40))
    assert.equal(settled, false)
    const duplicate = (await (await s.post(input)).json()).task
    assert.equal(duplicate.id, input.id)
    assert.equal(duplicate.blocking, true)
    assert.equal(duplicate.image, undefined)
    assert.equal((await s.task(input.id)).image, undefined)
    await errorOf(await s.post(video()), 409, 'TASK_ACTIVE')
  } finally {
    finish()
  }
  const result = (await (await original).json()).task
  assert.equal(result.status, 'succeeded')
  assert.deepEqual(result.image, { data: png, type: 'image/png' })
  assert.equal((await (await s.post(input)).json()).task.image, undefined)
  assert.equal((await s.task(input.id)).image, undefined)
  assert.equal(s.submitted.length, 1)
})

test('slow video submissions may return early and finish without a second paid request', async t => {
  const s = await setup(t)
  await s.restart({ responseWaitMs: 15 })
  const input = video()
  let finish
  s.delayReceipt = new Promise(resolve => { finish = resolve })
  t.after(() => finish())
  try {
    const { task } = await (await s.post(input)).json()
    assert.equal(task.status, 'pending')
    assert.equal(task.blocking, true)
    assert.equal((await (await s.post(input)).json()).task.id, input.id)
    await errorOf(await s.post(video()), 409, 'TASK_ACTIVE')
  } finally {
    finish()
  }
  s.poll = 'completed'
  let task
  for (let i = 0; i < 100; i++) {
    task = await s.task(input.id)
    if (task.status === 'succeeded') break
    await new Promise(resolve => setTimeout(resolve, 5))
  }
  assert.equal(task.status, 'succeeded')
  assert.equal((await s.get('tasks/' + input.id + '/content')).status, 200)
  assert.equal(s.submitted.length, 1)
})

test('mock UI cannot reach live upstreams', async t => {
  const { studioRoute } = await import('../create/server/route.mjs')
  const original = process.env
  t.after(() => { process.env = original })
  process.env = { ...original, VITE_STUDIO_MOCK: 'true', SUB2API_URL: 'https://cheapbuddy.cc',
    CHEAPBUDDY_RELAY_URL: 'https://api.cheapbuddy.cc', CHEAPBUDDY_STUDIO_DIR: resolve('test-results/creation/private') }
  const handler = studioRoute()
  t.after(() => handler.close())
  const url = await local(t, handler)
  await errorOf(await fetch(url + '/create/api/session'), 503, 'UNAVAILABLE')
})

test('route starts without directory configuration and still authenticates requests', async t => {
  const { studioRoute } = await import('../create/server/route.mjs')
  const original = process.env
  t.after(() => { process.env = original })
  process.env = { ...original, VITE_STUDIO_MOCK: 'true', SUB2API_URL: 'http://127.0.0.1:1',
    CHEAPBUDDY_RELAY_URL: 'http://127.0.0.1:2' }
  delete process.env.CHEAPBUDDY_STUDIO_DIR
  const handler = studioRoute()
  t.after(() => handler.close())
  const url = await local(t, handler)
  await errorOf(await fetch(url + '/create/api/session'), 401, 'LOGIN_REQUIRED')
})

test('studio deduplicates uncertain submissions throughout the TTL and expiry never replays a paid request', async t => {
  const s = await setup(t)
  for (const error of [409, 502, 'disconnect']) {
    const input = video()
    s.abort = error === 'disconnect'
    s.rejected = error
    const { task } = await (await s.post(input)).json()
    assert.equal(task.status, 'unknown')
    assert.equal(task.blocking, true)
    const count = s.submitted.length
    s.time += receiptLifetime - 1
    await errorOf(await s.post(video()), 409, 'TASK_ACTIVE')
    const previous = (await (await s.post(input)).json()).task
    assert.equal(previous.status, 'unknown')
    assert.equal(previous.blocking, true)
    s.time++
    await errorOf(await s.get('tasks/' + input.id), 404, 'NOT_FOUND')
    assert.equal(s.submitted.length, count)
  }
  s.rejected = 400
  s.abort = false
  assert.equal((await (await s.post(video())).json()).task.status, 'failed')
  s.rejected = 0
  s.poll = 'failed'
  const failed = video()
  await s.post(failed)
  assert.equal((await s.task(failed.id)).status, 'failed')
  assert.equal((await (await s.post(video())).json()).task.status, 'pending')
  assert.equal(s.submitted.length, 6)
})

test('images exist only in the original response; receipts contain no content and expire without disk writes', async t => {
  const s = await setup(t, { diskFixture: true })
  const input = image()
  const { task } = await (await s.post(input)).json()
  assert.equal(task.status, 'succeeded')
  assert.equal(task.blocking, false)
  assert.equal(Date.parse(task.expiresAt) - s.time, receiptLifetime)
  assert.deepEqual(task.image, { data: png, type: 'image/png' })
  assert.equal(task.prompt, undefined)
  assert.deepEqual(s.submitted[0].body, { prompt: input.prompt, model: input.model, size: '1024x1024', n: 1, response_format: 'b64_json' })
  assert(s.requested.some(([, url]) => url === '/v1/pricing?model=gpt-image-2.6&n=1'))
  const path = 'tasks/' + input.id + '/content'
  const { image: output, ...receipt } = task
  assert.deepEqual(await s.task(input.id, 'same-owner'), receipt)
  assert.doesNotMatch(JSON.stringify(receipt), /A boat|fixture-media|alice|iVBORw|https?:/)
  assert.deepEqual(await (await s.post(input)).json(), { task: receipt })
  await errorOf(await s.get('tasks'), 404, 'NOT_FOUND')
  for (const method of ['GET', 'HEAD']) assert.equal((await s.get(path, 'alice', { method })).status, 404)
  await errorOf(await s.get(path, 'bob'), 404, 'NOT_FOUND')
  assert.deepEqual(await readdir(s.dir), [])
  s.time += receiptLifetime
  await errorOf(await s.get('tasks/' + input.id), 404, 'NOT_FOUND')
  assert.deepEqual(await readdir(s.dir), [])
  assert.equal(s.submitted.length, 1)
})

test('more than 50 generations are allowed; the 1,000-receipt cap rejects before a paid POST and expires', async t => {
  const s = await setup(t)
  const ids = []
  for (let i = 0; i < 1000; i++) {
    const input = image()
    s.time += 1_000
    ids.push(input)
    assert.equal((await s.post(input)).status, 200)
  }
  await errorOf(await s.post(image()), 503, 'UNAVAILABLE')
  assert.equal((await s.task(ids[0].id)).id, ids[0].id)
  assert.equal((await s.post(ids[0])).status, 200)
  assert.equal(s.submitted.length, 1000)
  assert.deepEqual(await readdir(s.dir), [])
  s.time += receiptLifetime
  assert.equal((await s.post(image())).status, 200)
})

test('studio does not expose malformed image responses or follow arbitrary private URLs', async t => {
  const s = await setup(t)
  for (const result of [{ b64_json: 'invalid' }, { url: 'https://127.0.0.1/internal' }]) {
    s.image = { data: [result] }
    const input = image()
    const { task } = await (await s.post(input)).json()
    assert.equal(task.status, 'unknown')
    assert.equal(task.image, undefined)
    await errorOf(await s.get('tasks/' + input.id + '/content'), 404, 'NOT_FOUND')
    s.time += 30 * 60_000
  }
  assert.equal(s.requested.filter(([, url]) => url === '/internal').length, 0)
})

test('studio checks upload ownership and expiration again after awaiting the price', async t => {
  const s = await setup(t)
  const { id: file } = await s.upload()
  const input = { ...video(), mode: 'frames', uploads: { first_frame: [file] } }
  await errorOf(await s.post(input, 'bob'), 400, 'MEDIA_UNAVAILABLE')
  s.quoteDelay = 60_001
  await errorOf(await s.post(input), 400, 'MEDIA_UNAVAILABLE')
  assert.equal(s.submitted.length, 0)
})

test('video receipts honor upstream artifact expiry and disappear after the local TTL', async t => {
  const s = await setup(t)
  const first = video()
  await s.post(first)
  s.pollStatus = 503
  s.time += receiptLifetime - 31_000
  assert.equal((await s.task(first.id)).blocking, true)
  assert.equal((await s.post(first)).status, 200)
  s.pollStatus = 200
  s.poll = 'completed'
  s.expires = s.time / 1000 + 30
  assert.equal((await s.task(first.id)).status, 'succeeded')
  s.time += 30_000
  await errorOf(await s.get('tasks/' + first.id + '/content'), 410, 'EXPIRED')
  assert.equal((await s.task(first.id)).status, 'expired')
  assert.equal(s.requested.some(([, url]) => url.endsWith('/content')), false)
  assert.equal((await s.post(image())).status, 200)
  s.time += 1000
  await errorOf(await s.get('tasks/' + first.id), 404, 'NOT_FOUND')
  assert.equal(s.submitted.length, 2)
})

test('oversized JSON is rejected; legacy private files are neither read nor changed', async t => {
  const s = await setup(t, { diskFixture: true })
  await errorOf(await s.post({ ...image(), prompt: 'x'.repeat(140_000) }), 413, 'INVALID_INPUT')
  await mkdir(join(s.dir, 'tasks'), { recursive: true })
  await writeFile(join(s.dir, 'tasks', '1.json'), '[')
  const input = image()
  assert.equal((await s.post(input)).status, 200)
  await s.restart()
  await errorOf(await s.get('tasks/' + input.id), 404, 'NOT_FOUND')
  assert.equal(await readFile(join(s.dir, 'tasks', '1.json'), 'utf8'), '[')
  assert.deepEqual(await readdir(join(s.dir, 'tasks')), ['1.json'])
  assert.equal(s.submitted.length, 1)
})

test('private upload previews stay in memory, never forward credentials and check owner, role and expiry', async t => {
  const s = await setup(t)
  const created = await s.get('uploads?kind=image', 'alice', {
    method: 'POST', headers: { 'Content-Type': 'image/png' }, body: reference
  })
  assert.equal(created.status, 201)
  const receipt = await created.json()
  assert.deepEqual(Object.keys(receipt).sort(), ['expiresAt', 'id'])
  const path = 'uploads/image/' + receipt.id + '/content'
  await errorOf(await s.get(path, ''), 401, 'LOGIN_REQUIRED')
  await errorOf(await s.get(path, 'bob'), 400, 'MEDIA_UNAVAILABLE')
  await errorOf(await s.get(path.replace('/image/', '/audio/')), 400, 'MEDIA_UNAVAILABLE')
  assert.equal(s.previewHeaders, undefined)
  s.keys = []
  for (const chunked of [false, true]) {
    s.chunked = chunked
    const response = await s.get(path, 'same-owner', { headers: { Cookie: 'private-test' } })
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('cache-control'), 'private, no-store')
    assert.equal(response.headers.get('content-type'), 'image/png')
    assert.equal(response.headers.get('set-cookie'), null)
    assert.equal(response.headers.get('location'), null)
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), reference)
    assert.equal(s.previewHeaders.authorization, undefined)
    assert.equal(s.previewHeaders.cookie, undefined)
  }
  s.time += 60_000
  await errorOf(await s.get(path), 400, 'MEDIA_UNAVAILABLE')
  assert.equal(s.requested.filter(([, url]) => url.startsWith('/v1/media/')).length, 2)
  assert.deepEqual(await readdir(s.dir), [])
})

test('private previews reject oversized files, changed MIME and redirects', async t => {
  const s = await setup(t)
  for (const chunked of [false, true]) {
    const { id } = await s.upload()
    const path = 'uploads/image/' + id + '/content'
    s.chunked = chunked
    s.previewStatus = 200
    s.previewMime = 'image/png'
    if (!chunked) {
      s.previewLength = 30_000_001
      await errorOf(await s.get(path), 400, 'MEDIA_UNAVAILABLE')
    }
    s.previewLength = reference.length
    s.previewMime = 'text/html'
    await errorOf(await s.get(path), 400, 'MEDIA_UNAVAILABLE')
    s.previewMime = 'image/png'
    s.previewStatus = 302
    await errorOf(await s.get(path), 400, 'MEDIA_UNAVAILABLE')
    assert(!s.requested.some(([, url]) => url === '/private'))
  }
})

test('private video and audio previews validate actual uploads before proxying', async t => {
  const s = await setup(t)
  const original = process.env.CHEAPBUDDY_FFPROBE_PATH
  process.env.CHEAPBUDDY_FFPROBE_PATH = process.execPath
  const stub = t.mock.method(childProcess, 'execFile', (_file, args, _options, done) => {
    const audio = args[args.indexOf('-f') + 1] === 'wav'
    const stdin = new PassThrough()
    stdin.resume()
    stdin.once('finish', () => done(null, JSON.stringify(audio ? {
      format: { format_name: 'wav' },
      streams: [{ index: 0, codec_type: 'audio', codec_name: 'pcm_s16le', time_base: '1/1000' }],
      packets: [{ stream_index: 0, duration: 3000 }]
    } : {
      format: { format_name: 'mov,mp4', duration: 3 },
      streams: [{ codec_type: 'video', codec_name: 'h264', width: 768, height: 768, avg_frame_rate: '24/1' }]
    })))
    return { stdin }
  })
  syncBuiltinESMExports()
  t.after(() => {
    stub.mock.restore()
    syncBuiltinESMExports()
    if (original === undefined) delete process.env.CHEAPBUDDY_FFPROBE_PATH
    else process.env.CHEAPBUDDY_FFPROBE_PATH = original
  })
  for (const [kind, mime, bytes, limit] of [
    ['video', 'video/mp4', Buffer.from('xxxxftypxxxx'), 50_000_000],
    ['audio', 'audio/wav', Buffer.from('RIFFxxxxWAVE'), 15_000_000]
  ]) {
    s.uploadBytes = bytes
    const uploaded = await s.get('uploads?kind=' + kind, 'alice', {
      method: 'POST', headers: { 'Content-Type': mime }, body: bytes
    })
    assert.equal(uploaded.status, 201)
    const { id } = await uploaded.json()
    const path = 'uploads/' + kind + '/' + id + '/content'
    await errorOf(await s.get(path, 'bob'), 400, 'MEDIA_UNAVAILABLE')
    s.previewStatus = 200
    s.previewMime = mime
    s.previewLength = limit + 1
    await errorOf(await s.get(path), 400, 'MEDIA_UNAVAILABLE')
    s.previewLength = reference.length
    s.previewMime = 'text/html'
    await errorOf(await s.get(path), 400, 'MEDIA_UNAVAILABLE')
    s.previewMime = mime
    s.previewStatus = 302
    await errorOf(await s.get(path), 400, 'MEDIA_UNAVAILABLE')
    assert(!s.requested.some(([, path]) => path === '/private'))
  }
  assert.deepEqual(await readdir(s.dir), [])
})

test('handler restart loses image, video and upload receipts without replaying paid requests', async t => {
  const s = await setup(t)
  const picture = image()
  const clip = video()
  await s.post(picture)
  await s.post(clip)
  const upload = await s.upload()
  await s.restart()
  for (const input of [picture, clip]) {
    await errorOf(await s.get('tasks/' + input.id), 404, 'NOT_FOUND')
    await errorOf(await s.get('tasks/' + input.id + '/content'), 404, 'NOT_FOUND')
  }
  await errorOf(await s.get('uploads/image/' + upload.id + '/content'), 400, 'MEDIA_UNAVAILABLE')
  await errorOf(await s.get('tasks'), 404, 'NOT_FOUND')
  assert.equal(s.submitted.length, 2)
  assert.deepEqual(await readdir(s.dir), [])
})

test('receipt index retains only minimal metadata, expires all statuses and bounds total memory', async () => {
  let time = Date.parse('2026-12-29T00:00:00Z')
  const store = createIndex(() => time)
  const record = status => ({ ...image(), fingerprint: 'fingerprint', status,
    createdAt: new Date(time).toISOString(), expiresAt: new Date(time + receiptLifetime).toISOString(),
    image: { data: png }, key: 'secret', bytes: Buffer.from(png, 'base64'), url: 'https://private.invalid' })
  for (const status of ['unknown', 'pending', 'running', 'succeeded', 'failed', 'expired']) {
    await store.run(1, tasks => tasks.push(record(status)))
  }
  const receipts = await store.run(1, tasks => tasks)
  assert.equal(receipts.length, 6)
  for (const receipt of receipts) {
    assert.deepEqual(Object.keys(receipt).sort(), ['amount', 'createdAt', 'expiresAt', 'fingerprint', 'id', 'kind', 'model', 'status'])
  }
  assert.doesNotMatch(JSON.stringify(receipts), /A boat|secret|iVBOR|private/)
  // Returned snapshots cannot modify the stored duplicate protection.
  receipts[0].fingerprint = 'changed'
  assert.equal((await store.run(1, tasks => tasks[0])).fingerprint, 'fingerprint')
  for (let owner = 2; owner <= 10; owner++) {
    await store.run(owner, tasks => tasks.push(...Array.from({ length: 1000 }, () => record('unknown'))))
  }
  await store.run(11, tasks => tasks.push(...Array.from({ length: 994 }, () => record('unknown'))))
  await assert.rejects(store.run(12, tasks => tasks.push(record('unknown'))), { status: 503, code: 'UNAVAILABLE' })
  time += receiptLifetime
  await store.cleanup()
  assert.deepEqual(await store.run(1, tasks => tasks), [])
  assert.deepEqual(await store.run(11, tasks => tasks), [])
  await store.run(12, tasks => tasks.push(record('unknown')))
  assert.equal((await store.run(12, tasks => tasks)).length, 1)
})

test('expiry during an awaited index update frees capacity without restoring expired receipts', async () => {
  let time = Date.parse('2026-12-29T00:00:00Z')
  const store = createIndex(() => time)
  const record = () => ({ id: randomUUID(), status: 'unknown', createdAt: new Date(time).toISOString() })
  await store.run(1, tasks => tasks.push(...Array.from({ length: 1000 }, record)))
  await store.run(1, async tasks => {
    await Promise.resolve()
    time += receiptLifetime
    tasks.push(record())
  })
  assert.equal((await store.run(1, tasks => tasks)).length, 1)
})
