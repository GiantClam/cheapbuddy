import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createStudioHandler } from '../create/server/studio.mjs'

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

async function setup(t) {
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
      if (!reference.equals(Buffer.concat(chunks))) return send({}, 400)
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
      return send({ id: state.pollID ?? 'task_remote', status: state.poll, expires_at: state.expires }, state.pollStatus)
    }
    if (path === '/v1/videos/task_remote/content') {
      if (state.gone) return send({}, 410)
      const partial = req.headers.range === 'bytes=1-2'
      res.writeHead(partial ? 206 : 200, {
        'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes', 'Set-Cookie': 'should-never-reach-browser',
        ...(partial ? { 'Content-Range': 'bytes 1-2/5' } : {})
      })
      return res.end(partial ? 'id' : 'video')
    }
    return send({}, 404)
  })

  const options = { accountBase: origin, relayBase: origin, dir, now: () => state.time }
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
  state.tasks = async token => (await (await state.get('tasks', token)).json()).tasks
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
  assert.deepEqual(await s.tasks(), [])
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
  assert.deepEqual(await s.tasks(), [])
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
  assert.deepEqual(await (await s.post(input)).json(), first)
  await errorOf(await s.post(video()), 402, 'INSUFFICIENT_BALANCE')
  assert.equal(s.submitted.length, 1)
})

test('relay wallet errors distinguish a depleted wallet from an ambiguous reservation failure', async t => {
  const s = await setup(t)
  s.rejected = 402
  s.relayError = { type: 'billing_error', message: 'Insufficient balance or reservation unavailable' }
  await errorOf(await s.post(video()), 402, 'RESERVATION_FAILED')
  s.relayError = { code: 'INSUFFICIENT_BALANCE' }
  await errorOf(await s.post(image()), 402, 'INSUFFICIENT_BALANCE')
  assert.equal(s.submitted.length, 2)
  assert.ok((await s.tasks()).every(task => task.status === 'failed'))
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
  await s.restart()
  const path = 'tasks/' + input.id + '/content?download=1'
  assert.deepEqual(await s.tasks('bob'), [])
  await errorOf(await s.get(path, 'bob'), 404, 'NOT_FOUND')
  let [task] = await s.tasks('same-owner')
  assert.equal(task.status, 'running')
  assert.equal(task.blocking, true)
  assert(!JSON.stringify(task).includes('task_remote'))
  s.pollStatus = 503
  assert.equal((await s.tasks())[0].status, 'running')
  s.pollStatus = 200
  s.poll = 'completed'
  s.pollID = 'task_wrong'
  assert.equal((await s.tasks())[0].status, 'running')
  s.pollID = undefined
  assert.equal((await s.tasks())[0].status, 'succeeded')
  const clip = await s.get(path, 'same-owner', { headers: { Range: 'bytes=1-2' } })
  assert.equal(clip.status, 206)
  assert.equal(clip.headers.get('content-range'), 'bytes 1-2/5')
  assert.equal(clip.headers.get('set-cookie'), null)
  assert.match(clip.headers.get('content-disposition'), /^attachment;/)
  assert.equal(await clip.text(), 'id')
  s.gone = true
  await errorOf(await s.get(path), 410, 'EXPIRED')
  assert.equal((await s.tasks())[0].status, 'expired')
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
  await s.restart()
  assert.equal((await s.tasks())[0].status, 'succeeded')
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

test('a slow submission returns a pending receipt and saves its final result exactly once', async t => {
  const s = await setup(t)
  await s.restart({ responseWaitMs: 15 })
  for (const input of [image(), video()]) {
    let finish
    s.delayReceipt = new Promise(resolve => { finish = resolve })
    const release = setTimeout(finish, 450)
    try {
      const result = await (await s.post(input)).json()
      assert.equal(result.task.status, 'pending')
      assert.equal(result.task.blocking, true)
      assert.equal((await (await s.post(input)).json()).task.id, input.id)
      await errorOf(await s.post(video()), 409, 'TASK_ACTIVE')
    } finally {
      clearTimeout(release)
      finish()
    }
    await s.restart({ responseWaitMs: 15 })
    s.poll = 'completed'
    assert.equal((await s.tasks())[0].status, 'succeeded')
    assert.equal((await s.get('tasks/' + input.id + '/content')).status, 200)
    assert.equal(s.submitted.filter(item => item.key === input.id).length, 1)
  }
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

test('studio retains uncertain submissions across restarts; only a new request can proceed after the wait', async t => {
  const s = await setup(t)
  for (const error of [409, 502, 'disconnect']) {
    const input = video()
    s.abort = error === 'disconnect'
    s.rejected = error
    const { task } = await (await s.post(input)).json()
    assert.equal(task.status, 'unknown')
    assert.equal(task.blocking, true)
    const count = s.submitted.length
    await s.restart()
    s.time += 30 * 60_000 - 1
    await errorOf(await s.post(video()), 409, 'TASK_ACTIVE')
    s.time++
    const previous = (await (await s.post(input)).json()).task
    assert.equal(previous.status, 'unknown')
    assert.equal(previous.blocking, false)
    assert.equal(s.submitted.length, count)
  }
  s.rejected = 400
  s.abort = false
  assert.equal((await (await s.post(video())).json()).task.status, 'failed')
  s.rejected = 0
  s.poll = 'failed'
  await s.post(video())
  assert.equal((await s.tasks())[0].status, 'failed')
  assert.equal((await (await s.post(video())).json()).task.status, 'pending')
  assert.equal(s.submitted.length, 6)
})

test('studio stores one private image for 30 minutes, with no keys, provider URLs or base64 in history', async t => {
  const s = await setup(t)
  const input = image()
  const { task } = await (await s.post(input)).json()
  assert.equal(task.status, 'succeeded')
  assert.equal(task.blocking, false)
  assert.equal(Date.parse(task.expiresAt) - s.time, 30 * 60_000)
  assert.deepEqual(s.submitted[0].body, { prompt: input.prompt, model: input.model, size: '1024x1024', n: 1, response_format: 'b64_json' })
  assert(s.requested.some(([, url]) => url === '/v1/pricing?model=gpt-image-2.6&n=1'))
  const path = 'tasks/' + input.id + '/content'
  await s.restart()
  const disk = await readFile(join(s.dir, 'tasks', '1.json'), 'utf8')
  assert.doesNotMatch(disk, /fixture-media|alice|iVBORw|https?:/)
  assert.deepEqual(await s.tasks('same-owner'), [task])
  const result = await s.get(path)
  assert.equal(result.headers.get('content-type'), 'image/png')
  assert.equal(Buffer.from(await result.arrayBuffer()).toString('base64'), png)
  await errorOf(await s.get(path, 'bob'), 404, 'NOT_FOUND')
  s.time += 30 * 60_000
  assert.equal((await s.tasks())[0].status, 'expired')
  await errorOf(await s.get(path), 410, 'EXPIRED')
  assert.equal((await readdir(join(s.dir, 'tasks'))).filter(f => f.endsWith('.image')).length, 0)
  assert.equal(s.submitted.length, 1)
})

test('studio keeps only the latest 50 tasks and prunes evicted files', async t => {
  const s = await setup(t)
  const ids = []
  for (let i = 0; i < 51; i++) {
    const input = image()
    s.time += 1_000
    ids.unshift(input.id)
    assert.equal((await s.post(input)).status, 200)
  }
  await s.restart()
  assert.deepEqual((await s.tasks()).map(task => task.id), ids.slice(0, 50))
  assert.equal((await readdir(join(s.dir, 'tasks'))).filter(f => f.endsWith('.image')).length, 50)
  await errorOf(await s.get('tasks/' + ids.at(-1) + '/content'), 404, 'NOT_FOUND')
})

test('studio does not expose malformed image responses or follow arbitrary private URLs', async t => {
  const s = await setup(t)
  for (const result of [{ b64_json: 'invalid' }, { url: 'https://127.0.0.1/internal' }]) {
    s.image = { data: [result] }
    const input = image()
    const { task } = await (await s.post(input)).json()
    assert.equal(task.status, 'unknown')
    await errorOf(await s.get('tasks/' + input.id + '/content'), 409, 'TASK_ACTIVE')
    s.time += 30 * 60_000
  }
  assert.equal(s.requested.filter(([, url]) => url === '/internal').length, 0)
})

test('studio checks upload ownership and expiration again after awaiting the price', async t => {
  const s = await setup(t)
  const file = randomUUID()
  const folder = join(s.dir, 'uploads', '1')
  await mkdir(folder, { recursive: true })
  await writeFile(join(folder, file + '.json'), JSON.stringify({
    id: file, owner: 1, kind: 'image', inspection: { mime: 'image/png' },
    url: 'https://media.invalid/v1/media/' + 'a'.repeat(64), expiresAt: new Date(s.time + 1000).toISOString()
  }))
  const input = { ...video(), mode: 'frames', uploads: { first_frame: [file] } }
  await errorOf(await s.post(input, 'bob'), 400, 'MEDIA_UNAVAILABLE')
  s.quoteDelay = 1001
  await errorOf(await s.post(input), 400, 'MEDIA_UNAVAILABLE')
  assert.equal(s.submitted.length, 0)
})

test('studio unlocks a stale video without losing it and honors upstream artifact expiry', async t => {
  const s = await setup(t)
  const first = video()
  await s.post(first)
  s.pollStatus = 503
  s.time += 30 * 60_000
  assert.equal((await s.tasks())[0].blocking, false)
  assert.equal((await s.post(first)).status, 200)
  assert.equal((await s.post(image())).status, 200)
  assert.equal(s.submitted.length, 2)
  s.pollStatus = 200
  s.poll = 'completed'
  s.expires = s.time / 1000 + 30
  assert.equal((await s.tasks())[1].status, 'succeeded')
  s.time += 30_000
  await errorOf(await s.get('tasks/' + first.id + '/content'), 410, 'EXPIRED')
  assert.equal((await s.tasks())[1].status, 'expired')
  assert.equal(s.requested.some(([, url]) => url.endsWith('/content')), false)
})

test('oversized JSON is rejected and a corrupted account index never becomes an empty history', async t => {
  const s = await setup(t)
  await errorOf(await s.post({ ...image(), prompt: 'x'.repeat(140_000) }), 413, 'INVALID_INPUT')
  await s.tasks()
  await writeFile(join(s.dir, 'tasks', '1.json'), '[')
  await errorOf(await s.post(video()), 503, 'UNAVAILABLE')
  assert.equal(s.submitted.length, 0)
  assert.deepEqual(await s.tasks('bob'), [])
})

test('private upload preview survives refresh, never forwards credentials and checks owner, role and expiry', async t => {
  const s = await setup(t)
  const created = await s.get('uploads?kind=image', 'alice', {
    method: 'POST', headers: { 'Content-Type': 'image/png' }, body: reference
  })
  assert.equal(created.status, 201)
  const receipt = await created.json()
  assert.deepEqual(Object.keys(receipt).sort(), ['expiresAt', 'id'])
  const path = 'uploads/image/' + receipt.id + '/content'
  await s.restart()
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
})

test('private video and audio previews reject oversized files, changed MIME and redirects', async t => {
  const s = await setup(t)
  const folder = join(s.dir, 'uploads', '1')
  await mkdir(folder, { recursive: true })
  for (const [kind, mime, limit] of [['video', 'video/mp4', 50_000_000], ['audio', 'audio/mpeg', 15_000_000]]) {
    const id = randomUUID()
    const path = 'uploads/' + kind + '/' + id + '/content'
    await writeFile(join(folder, id + '.json'), JSON.stringify({
      id, owner: 1, kind, inspection: { mime }, url: 'https://media.invalid/v1/media/' + 'a'.repeat(64),
      expiresAt: new Date(s.time + 60_000).toISOString()
    }))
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
    assert(!s.requested.some(([, url]) => url === '/private'))
  }
})
