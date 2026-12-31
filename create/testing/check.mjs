// Exercise the real, memory-only HTTP handler on ephemeral loopback ports.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { startMock } from './mock.mjs'
import { createStudioHandler } from '../server/studio.mjs'

const mock = await startMock(0)
const origin = server => 'http://127.0.0.1:' + server.address().port
const relay = origin(mock)
let current = Date.now()
let handler
let api
let checks = 0

async function start() {
  handler = createStudioHandler({ accountBase: relay, relayBase: relay, now: () => current })
  api = createServer(handler)
  api.listen(0, '127.0.0.1')
  await once(api, 'listening')
}

async function stop(server) {
  if (!server) return
  await new Promise((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve())
    server.closeAllConnections()
  })
}

async function request(path, { name = 'alice', body, mime = 'application/json', status = 200, headers, method } = {}) {
  const response = await fetch(origin(api) + '/create/api/' + path, {
    method: method || (body ? 'POST' : 'GET'), headers: { Authorization: 'Bearer test-session-' + name, 'Content-Type': mime, ...headers },
    body: body && (Buffer.isBuffer(body) ? body : JSON.stringify(body)),
    redirect: 'error', signal: AbortSignal.timeout(15_000)
  })
  assert.equal(response.status, status, path + ' HTTP ' + response.status)
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
  checks++
  if (response.headers.get('content-type')?.startsWith('application/json')) return response.json()
  return Buffer.from(await response.arrayBuffer())
}
const make = (body, options) => request('tasks', { body, ...options })
const image = { id: randomUUID(), model: 'gpt-image-2.6', prompt: 'Test', kind: 'image' }
const video = { id: randomUUID(), model: 'MiniMax-H3', prompt: 'Test', kind: 'video', seconds: 6, mode: 'reference', ratio: 'adaptive', uploads: {} }
const stats = () => fetch(relay + '/__stats').then(r => r.json())

try {
  await start()
  const login = await fetch(relay + '/api/v1/auth/login', {
    method: 'POST', body: JSON.stringify({ email: 'alice@example.test', password: randomUUID() })
  }).then(r => r.json())
  assert.equal(login.data.user.id, 101)
  assert.equal(login.data.access_token, 'test-session-alice')
  await request('session', { name: 'guest', status: 401 })
  assert.equal((await request('session')).models.length, 3)
  assert.equal((await request('session', { name: 'nokey' })).hasKey, false)
  assert.deepEqual((await request('session', { name: 'blocked' })).models, [])
  await request('quote?model=MiniMax-H3', { name: 'limited', status: 403 })
  image.amount = (await request('quote?model=' + image.model)).amount
  for (const input of [image, { ...video, mode: 'text', ratio: '16:9', amount: 0.1 }]) {
    assert.equal((await make(input, { name: 'poor', status: 402 })).code, 'INSUFFICIENT_BALANCE')
  }
  for (const multiplier of [2, 1]) {
    await fetch(relay + '/__price', { method: 'POST', body: JSON.stringify({ multiplier }) })
    if (multiplier === 2) assert.equal((await make(image, { status: 409 })).code, 'QUOTE_CHANGED')
  }
  assert.equal((await stats()).attempts, 0)
  console.log('通过登录、授权、低余额、报价变化和提交前拦截检查')

  await request('tasks', { status: 404 })
  const concurrent = await Promise.all([make(image), make(image)])
  const originals = concurrent.filter(({ task }) => task.image)
  assert.equal(originals.length, 1, 'only the original successful POST carries image bytes')
  assert.equal(originals[0].task.status, 'succeeded')
  assert.deepEqual(Object.keys(originals[0].task.image).sort(), ['data', 'type'])
  assert.equal(originals[0].task.image.type, 'image/png')
  assert.deepEqual(Buffer.from(originals[0].task.image.data, 'base64'), await readFile('test-results/creation/fixtures/image.png'))
  assert.equal((await stats()).images, 1)
  const imagePath = 'tasks/' + image.id + '/content'
  await request(imagePath, { name: 'bob', status: 404 })
  await request(imagePath, { status: 404 })
  const imageReceipt = (await request('tasks/' + image.id)).task
  assert.equal(imageReceipt.status, 'succeeded')
  assert.equal(Object.hasOwn(imageReceipt, 'image'), false)
  assert.equal(Object.hasOwn(imageReceipt, 'prompt'), false)
  assert.equal(Object.hasOwn((await make(image)).task, 'image'), false)
  await request('tasks/' + image.id, { name: 'bob', status: 404 })
  const retry = { ...image, prompt: '[fail] retry' }
  for (const status of ['failed', 'succeeded']) {
    assert.equal((await make({ ...retry, id: randomUUID() })).task.status, status)
  }
  console.log('通过原始响应内联图片、无历史列表、并发去重、跨账号访问和失败重试检查')

  const uploadPaths = []
  for (const [kind, ext] of [['image','png'], ['video','mp4'], ['audio','wav']]) {
    const body = await readFile('test-results/creation/fixtures/' + kind + '.' + ext)
    const item = await request('uploads?kind=' + kind, { body, mime: kind + '/' + ext, status: 201 })
    const path = 'uploads/' + kind + '/' + item.id + '/content'
    uploadPaths.push(path)
    assert.ok(Date.parse(item.expiresAt) <= Date.now() + 30 * 60_000)
    assert.deepEqual(await request(path), body)
    await request(path, { name: 'bob', status: 400 })
    video.uploads['reference_' + kind] = [item.id]
  }
  video.amount = (await request('quote?model=MiniMax-H3&seconds=6')).amount
  await make(video, { name: 'bob', status: 400 })
  assert.equal((await make(video)).task.status, 'pending')
  const taskPath = 'tasks/' + video.id
  await request(taskPath, { name: 'bob', status: 404 })
  assert.equal((await stats()).polls, 0)
  assert.equal((await request(taskPath)).task.status, 'running')
  const completed = (await request(taskPath)).task
  assert.equal(completed.status, 'succeeded')
  assert.equal(Object.hasOwn(completed, 'prompt'), false)
  assert.equal((await stats()).polls, 2)
  const videoPath = 'tasks/' + video.id + '/content'
  const mp4 = await readFile('test-results/creation/fixtures/video.mp4')
  await request(videoPath, { name: 'bob', status: 404 })
  assert.deepEqual(await request(videoPath, { method: 'HEAD' }), Buffer.alloc(0))
  assert.deepEqual(await request(videoPath, { headers: { Range: 'bytes=0-15' }, status: 206 }), mp4.subarray(0, 16))
  await request(videoPath, { headers: { Range: 'bytes=' + mp4.length + '-' }, status: 416 })
  assert.deepEqual(await request(videoPath + '?download=1'), mp4)
  assert.deepEqual((await stats()).last.roles, Object.keys(video.uploads))
  console.log('通过三类素材、引用归属、视频轮询、分段读取和完整下载检查')

  const ambiguous = { ...image, id: randomUUID(), prompt: '[unknown]' }
  for (let i = 0; i < 2; i++) assert.equal((await make(ambiguous)).task.status, 'unknown')
  const counters = await stats()
  assert.equal(counters.keyCreates, 0)
  assert.equal(counters.attempts, 5)
  assert.equal(counters.replays, 0)
  console.log('通过受理不明确时的去重和禁止自动开通检查')

  await handler.close()
  await stop(api)
  await start()
  for (const id of [image.id, video.id, ambiguous.id]) await request('tasks/' + id, { status: 404 })
  for (const path of uploadPaths) await request(path, { status: 400 })
  await request('tasks', { status: 404 })
  await request(videoPath, { status: 404 })
  assert.equal((await stats()).attempts, counters.attempts, 'restart never replays a submission')

  const fresh = { ...image, id: randomUUID(), prompt: 'Receipt expiry' }
  assert.ok((await make(fresh)).task.image)
  const upload = await request('uploads?kind=image', {
    body: await readFile('test-results/creation/fixtures/image.png'), mime: 'image/png', status: 201
  })
  const expires = current + 30 * 60_000
  current = expires - 1
  assert.equal((await request('tasks/' + fresh.id)).task.status, 'succeeded')
  current = expires
  await request('tasks/' + fresh.id, { status: 404 })
  await request('uploads/image/' + upload.id + '/content', { status: 400 })
  assert.equal((await stats()).attempts, counters.attempts + 1)
  assert.equal((await stats()).keyCreates, 0)
  console.log('通过处理器重启丢失任务与素材回执、30 分钟到期及禁止自动补发检查')
  console.log('HTTP 检查通过：' + checks + ' 次响应断言；仅使用本机替身，无私有目录。')
} finally {
  await handler?.close()
  await Promise.all([stop(api), stop(mock)])
}
