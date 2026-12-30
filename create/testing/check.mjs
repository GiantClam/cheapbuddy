// Run against the real HTTP handler using isolated storage and ephemeral loopback ports.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { resolve } from 'node:path'
import { startMock } from './mock.mjs'
import { createStudioHandler } from '../server/studio.mjs'

const root = resolve('test-results/creation/private')
await mkdir(root, { recursive: true, mode: 0o700 })
const dir = await mkdtemp(resolve(root, 'trial-'))
const mock = await startMock(0)
const origin = server => 'http://127.0.0.1:' + server.address().port
const relay = origin(mock)
const handler = createStudioHandler({ accountBase: relay, relayBase: relay, dir })
const api = createServer(handler)
api.listen(0, '127.0.0.1')
await once(api, 'listening')

async function request(path, { name = 'alice', body, mime = 'application/json', status = 200, headers } = {}) {
  const response = await fetch(origin(api) + '/create/api/' + path, {
    method: body ? 'POST' : 'GET', headers: { Authorization: 'Bearer test-session-' + name, 'Content-Type': mime, ...headers },
    body: body && (Buffer.isBuffer(body) ? body : JSON.stringify(body))
  })
  assert.equal(response.status, status, path + ' HTTP ' + response.status)
  if (response.headers.get('content-type').startsWith('application/json')) return response.json()
  return Buffer.from(await response.arrayBuffer())
}
const make = (body, options) => request('tasks', { body, ...options })
const image = { id: randomUUID(), model: 'gpt-image-2.6', prompt: 'Test', kind: 'image' }
const video = { id: randomUUID(), model: 'MiniMax-H3', prompt: 'Test', kind: 'video', seconds: 6, mode: 'reference', ratio: 'adaptive', uploads: {} }
const stats = () => fetch(relay + '/__stats').then(r => r.json())

try {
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

  await Promise.all([make(image), make(image)])
  assert.equal((await stats()).images, 1)
  const imagePath = 'tasks/' + image.id + '/content'
  await request(imagePath, { name: 'bob', status: 404 })
  assert.deepEqual(await request(imagePath), await readFile('test-results/creation/fixtures/image.png'))
  const retry = { ...image, prompt: '[fail] retry' }
  for (const status of ['failed', 'succeeded']) {
    assert.equal((await make({ ...retry, id: randomUUID() })).task.status, status)
  }
  console.log('通过图片并发去重、文件内容、跨账号访问和失败重试检查')

  for (const [kind, ext] of [['image','png'], ['video','mp4'], ['audio','wav']]) {
    const body = await readFile('test-results/creation/fixtures/' + kind + '.' + ext)
    const item = await request('uploads?kind=' + kind, { body, mime: kind + '/' + ext, status: 201 })
    const path = 'uploads/' + kind + '/' + item.id + '/content'
    assert.deepEqual(await request(path), body)
    await request(path, { name: 'bob', status: 400 })
    video.uploads['reference_' + kind] = [item.id]
  }
  video.amount = (await request('quote?model=MiniMax-H3&seconds=6')).amount
  await make(video, { name: 'bob', status: 400 })
  assert.equal((await make(video)).task.status, 'pending')
  assert.equal((await request('tasks')).tasks[0].status, 'running')
  assert.equal((await request('tasks')).tasks[0].status, 'succeeded')
  const videoPath = 'tasks/' + video.id + '/content'
  const mp4 = await readFile('test-results/creation/fixtures/video.mp4')
  assert.deepEqual(await request(videoPath, { headers: { Range: 'bytes=0-15' }, status: 206 }), mp4.subarray(0, 16))
  assert.deepEqual(await request(videoPath + '?download=1'), mp4)
  assert.deepEqual((await stats()).last.roles, Object.keys(video.uploads))
  console.log('通过三类素材、引用归属、视频轮询、分段读取和完整下载检查')

  const ambiguous = { ...image, id: randomUUID(), prompt: '[unknown]' }
  for (let i = 0; i < 2; i++) assert.equal((await make(ambiguous)).task.status, 'unknown')
  const counters = await stats()
  assert.equal(counters.keyCreates, 0)
  assert.equal(counters.attempts, 5)
  assert.equal(counters.replays, 0)
  console.log('通过受理不明确时的去重和禁止自动开通检查', counters)
} finally {
  for (const server of [api, mock]) {
    server.close()
    server.closeAllConnections()
  }
  await handler.close()
  await rm(dir, { recursive: true, force: true })
}
