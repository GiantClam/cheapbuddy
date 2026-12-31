import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import { syncBuiltinESMExports } from 'node:module'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { test } from 'node:test'
import { crc32, deflateSync } from 'node:zlib'
import { buildPayload, cleanupUploads, uploadMedia } from '../create/server/payload.mjs'
import { loadUpload } from '../create/server/media-store.mjs'
import { protocols, buildSubmitRequest } from '../newapi-plugin/ecophase_minimax_h3/plugin.js'

const video = {
  id: randomUUID(),
  kind: 'video',
  model: 'MiniMax-H3',
  amount: 0.1,
  prompt: ' 海边 ',
  mode: 'text',
  seconds: 6,
  ratio: '16:9',
}
const image = { id: randomUUID(), kind: 'image', model: 'gpt-image-2.5', amount: 0.01, prompt: ' 海边 ' }
const bad = { status: 400, code: 'INVALID_INPUT' }
const invalid = { status: 400, code: 'INVALID_MEDIA' }
const unavailable = { status: 400, code: 'MEDIA_UNAVAILABLE' }

function decode(value) {
  const parsed = protocols.openai_video.decodeRequest({ body: { kind: 'json', value } })
  return buildSubmitRequest(parsed)
}

function png(width = 256, height = 256) {
  function chunk(type, payload) {
    const bytes = Buffer.alloc(payload.length + 12)
    bytes.writeUInt32BE(payload.length)
    bytes.write(type, 4)
    payload.copy(bytes, 8)
    bytes.writeUInt32BE(crc32(bytes.subarray(4, -4)), bytes.length - 4)
    return bytes
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.alloc((width + 1) * height))),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

function request(bytes, mime, length = bytes.length) {
  const req = Readable.from([bytes])
  req.headers = { 'content-type': mime, 'content-length': String(length) }
  return req
}

async function fixture(t) {
  const calls = []
  const context = { uploads: new Map(), key: 'mock-only', owner: 9, now: () => 1_800_000_000_000 }
  const server = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    calls.push([req.method, req.url, req.headers.authorization, Buffer.concat(chunks)])
    const id = String(calls.length).padStart(64, '0')
    const body = {
      id,
      url: 'https://relay.invalid/v1/media/' + id,
      content_type: req.headers['content-type'],
      expires_at: new Date(context.now() + 300_000).toISOString(),
    }
    res.writeHead(201)
    res.end(JSON.stringify(context.response || body))
  })
  t.after(() => server.close())
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  context.relayBase = 'http://127.0.0.1:' + server.address().port
  return { calls, context }
}

test('single-image request limits, exact Relay fields, and unexpected inputs', async () => {
  for (const model of ['gpt-image-2.5', 'gpt-image-2.6']) {
    assert.deepEqual(await buildPayload({ ...image, model }), {
      model,
      n: 1,
      size: '1024x1024',
      prompt: '海边',
      response_format: 'b64_json',
    })
  }
  await buildPayload({ ...image, prompt: '字'.repeat(10000) })
  for (const change of [
    { model: 'other' },
    { id: 'bad' },
    { prompt: '   ' },
    { prompt: '字'.repeat(10001) },
    { amount: -1 },
    { amount: '0.1' },
    { uploads: {} },
    { n: 2 },
    { key: 'no' },
    { owner: 1 },
  ]) {
    await assert.rejects(buildPayload({ ...image, ...change }), bad)
  }
})

test('H3 text payload passes the installed plugin with exact duration, aspect and disabled extras', async () => {
  for (const ratio of ['16:9', '9:16', '21:9', '4:3', '3:4', '1:1']) {
    for (const seconds of [4, 6, 15]) {
      const { body, action } = decode(await buildPayload({ ...video, ratio, seconds }))
      assert.equal(action, 'text_to_video')
      assert.deepEqual(body, {
        model: 'MiniMax-H3',
        content: [{ type: 'text', text: '海边' }],
        duration: seconds,
        resolution: '768P',
        ratio,
        context_ir_enabled: false,
        aigc_watermark: false,
      })
    }
  }
  await buildPayload({ ...video, prompt: '🚲'.repeat(7000) })
  for (const change of [
    { seconds: 3 },
    { seconds: 16 },
    { seconds: 4.2 },
    { seconds: '4' },
    { resolution: '2K' },
    { prompt: '🚲'.repeat(7001) },
    { mode: 'other' },
    { model: image.model },
    { ratio: 'adaptive' },
    { context_ir_enabled: true },
    { content: [] },
    { uploads: { bad: [] } },
    { uploads: { first_frame: [video.id] } },
    { mode: 'frames', uploads: { first_frame: [video.id], reference_audio: [image.id] } },
    { mode: 'frames', uploads: { first_frame: [video.id, image.id] } },
    { mode: 'frames' },
    { mode: 'reference' },
  ]) {
    await assert.rejects(buildPayload({ ...video, ...change }), bad)
  }
  for (const [role, count] of [
    ['reference_image', 10],
    ['reference_video', 4],
    ['reference_audio', 4],
  ]) {
    await assert.rejects(
      buildPayload({ ...video, mode: 'reference', uploads: { [role]: Array(count).fill(video.id) } }),
      bad
    )
  }
})

test('type, dimensions, size and malformed header rejection precede all Relay uploads', async (t) => {
  const { calls, context } = await fixture(t)
  for (const [kind, mime, bytes] of [
    ['image', 'image/png', 30_000_000],
    ['video', 'video/mp4', 50_000_000],
    ['audio', 'audio/wav', 15_000_000],
  ]) {
    await assert.rejects(uploadMedia(request(Buffer.alloc(1), mime, bytes + 1), { ...context, kind }), {
      status: 413,
      code: 'INVALID_MEDIA',
    })
  }
  const ctx = { ...context, kind: 'image' }
  await assert.rejects(uploadMedia(request(png(), 'image/png'), { ...ctx, kind: 'other' }), {
    status: 415,
    code: 'INVALID_MEDIA',
  })
  await assert.rejects(uploadMedia(request(png(), 'image/png'), { ...ctx, key: '' }), {
    status: 403,
    code: 'NO_KEY',
  })
  await assert.rejects(uploadMedia(request(png(), 'video/mp4'), ctx), { status: 415, code: 'INVALID_MEDIA' })
  for (const bytes of [Buffer.alloc(0), png(255), png(700), png(5761), png().subarray(0, 33)]) {
    await assert.rejects(uploadMedia(request(bytes, 'image/png'), ctx), invalid)
  }
  await assert.rejects(uploadMedia(request(png(), 'image/webp'), ctx), invalid)
  for (const length of [-1, NaN, 1.5, png().length + 1]) {
    await assert.rejects(uploadMedia(request(png(), 'image/png', length), ctx), invalid)
  }
  const chunked = request(Buffer.alloc(30_000_001), 'image/png')
  delete chunked.headers['content-length']
  await assert.rejects(uploadMedia(chunked, ctx), { status: 413, code: 'INVALID_MEDIA' })
  assert.equal(calls.length, 0)
  assert.equal(context.uploads.size, 0)
})

test('private Relay receipt stays in memory, is owner-bound, loses state on restart and expires', async (t) => {
  const { calls, context } = await fixture(t)
  const bytes = png()
  const submit = () => uploadMedia(request(bytes, 'image/png'), { ...context, kind: 'image' })
  const a = await submit()
  const b = await submit()
  assert.deepEqual(calls[0], ['POST', '/v1/media', 'Bearer mock-only', bytes])
  assert.deepEqual(Object.keys(a).sort(), ['expiresAt', 'id'])
  assert.equal(a.expiresAt, new Date(context.now() + 300_000).toISOString())
  assert.equal(context.uploads.size, 2)
  assert.deepEqual(context.uploads.get(a.id), {
    id: a.id,
    owner: context.owner,
    kind: 'image',
    inspection: { mime: 'image/png', width: 256, height: 256 },
    url: 'https://relay.invalid/v1/media/' + '1'.padStart(64, '0'),
    expiresAt: a.expiresAt,
  })
  const receipts = JSON.stringify([...context.uploads])
  assert.ok(!receipts.includes(context.key))
  assert.ok(!receipts.includes(bytes.toString('base64')))
  const frames = {
    ...video,
    mode: 'frames',
    ratio: 'adaptive',
    uploads: { last_frame: [b.id], first_frame: [a.id] },
  }
  const payload = await buildPayload(frames, { uploads: context.uploads, owner: 9, now: context.now })
  assert.deepEqual(
    payload.content.map((item) => item.role),
    ['first_frame', 'last_frame']
  )
  assert.equal(decode(payload).action, 'image_to_video')
  const mixed = (ids) => ({ ...video, mode: 'reference', uploads: { reference_image: ids } })
  const reversed = await buildPayload(mixed([b.id, a.id]), context)
  assert.deepEqual(
    reversed.content.map((item) => item.image_url),
    payload.content.map((item) => item.image_url).reverse()
  )
  await assert.rejects(buildPayload(frames, { ...context, owner: 10 }), unavailable)
  await assert.rejects(buildPayload(frames, { ...context, uploads: new Map() }), unavailable)
  await assert.rejects(buildPayload(mixed([payload.content[0].image_url.url]), context), invalid)
  await assert.rejects(
    buildPayload({ ...video, mode: 'reference', uploads: { reference_audio: [a.id] } }, context),
    unavailable
  )
  await cleanupUploads(context.uploads, context.now)
  assert.equal(context.uploads.size, 2)
  context.now = () => Date.parse(a.expiresAt)
  await assert.rejects(buildPayload(frames, context), unavailable)
  await cleanupUploads(context.uploads, context.now)
  assert.equal(context.uploads.size, 0)
  context.response = { url: 'https://relay.invalid/unsafe' }
  await assert.rejects(submit(), { status: 502, code: 'MEDIA_UPLOAD_FAILED' })
  assert.equal(calls.length, 3)
  assert.equal(context.uploads.size, 0)
})

test('upload and receipt access reject invalid owners, kinds, IDs and mismatched inspected types', async (t) => {
  const { calls, context } = await fixture(t)
  const submit = (owner) => uploadMedia(request(png(), 'image/png'), { ...context, kind: 'image', owner })
  for (const owner of [undefined, 0, -1, 1.5, '9', Number.MAX_SAFE_INTEGER + 1]) {
    await assert.rejects(submit(owner), bad)
    await assert.rejects(loadUpload({ ...context, owner }, 'image', randomUUID()), bad)
  }
  assert.equal(calls.length, 0)
  const receipt = await submit(context.owner)
  for (const kind of ['other', '__proto__', undefined]) {
    await assert.rejects(loadUpload(context, kind, receipt.id), invalid)
  }
  for (const id of ['bad', '', undefined, context.uploads.get(receipt.id).url]) {
    await assert.rejects(loadUpload(context, 'image', id), invalid)
  }
  const stored = context.uploads.get(receipt.id)
  context.uploads.set(receipt.id, { ...stored, inspection: { ...stored.inspection, mime: 'video/mp4' } })
  await assert.rejects(loadUpload(context, 'image', receipt.id), unavailable)
})

test('temporary URL validation and the 30-minute receipt TTL remain enforced', async (t) => {
  const { context } = await fixture(t)
  const id = 'a'.repeat(64)
  const valid = {
    id,
    url: 'https://relay.invalid/v1/media/' + id,
    content_type: 'image/png',
    expires_at: new Date(context.now() + 60 * 60_000).toISOString(),
  }
  const submit = () => uploadMedia(request(png(), 'image/png'), { ...context, kind: 'image' })
  for (const change of [
    { url: 'http://relay.invalid/v1/media/' + id },
    { url: 'https://127.0.0.1/v1/media/' + id },
    { url: 'https://host.local/v1/media/' + id },
    { url: 'http://127.0.0.1:1/v1/media/' + id },
    { url: valid.url + '?token=private' },
    { url: 'https://user:password@relay.invalid/v1/media/' + id },
    { id: id.toUpperCase() },
    { content_type: 'video/mp4' },
    { expires_at: new Date(context.now()).toISOString() },
    { expires_at: 'invalid' },
  ]) {
    context.response = { ...valid, ...change }
    await assert.rejects(submit(), { status: 502, code: 'MEDIA_UPLOAD_FAILED' })
    assert.equal(context.uploads.size, 0)
  }
  context.response = valid
  const receipt = await submit()
  assert.equal(Date.parse(receipt.expiresAt), context.now() + 30 * 60_000)
  context.response = { ...valid, url: context.relayBase + '/v1/media/' + id }
  const local = await submit()
  assert.equal((await loadUpload(context, 'image', local.id)).url, context.response.url)
})

test('receipt cleanup prunes expired entries and concurrent uploads keep at most 2,000 receipts', async (t) => {
  const { context } = await fixture(t)
  const submit = () => uploadMedia(request(png(), 'image/png'), { ...context, kind: 'image' })
  const first = await submit()
  const stored = context.uploads.get(first.id)
  const expired = randomUUID()
  const malformed = randomUUID()
  context.uploads.set(expired, { ...stored, id: expired, expiresAt: new Date(context.now()).toISOString() })
  context.uploads.set(malformed, { ...stored, id: malformed, expiresAt: 'invalid' })
  await cleanupUploads(context.uploads, context.now)
  assert.deepEqual([...context.uploads.keys()], [first.id])

  for (let index = 1; index < 2000; index++) {
    const id = randomUUID()
    context.uploads.set(id, { ...stored, id })
  }
  const latest = await Promise.all([submit(), submit()])
  assert.equal(context.uploads.size, 2000)
  assert.equal(context.uploads.has(first.id), false)
  for (const receipt of latest) assert.ok(context.uploads.has(receipt.id))

  context.now = () => Date.parse(first.expiresAt)
  const renewed = await submit()
  assert.deepEqual([...context.uploads.keys()], [renewed.id])
})

test('only two uploads can be in flight and their slots are released when complete', async (t) => {
  const { calls, context } = await fixture(t)
  const bytes = png()
  const ctx = { ...context, kind: 'image' }
  await uploadMedia(request(bytes, 'image/png'), ctx)
  let release
  let entered
  let started = 0
  const gate = new Promise((resolve) => { release = resolve })
  const reading = new Promise((resolve) => { entered = resolve })
  const blocked = () => {
    const req = Readable.from((async function* () {
      if (++started === 2) entered()
      await gate
      yield bytes
    })())
    req.headers = { 'content-type': 'image/png', 'content-length': String(bytes.length) }
    return req
  }
  const pending = Promise.all([uploadMedia(blocked(), ctx), uploadMedia(blocked(), ctx)])
  try {
    await Promise.race([reading, pending])
    await assert.rejects(uploadMedia(request(bytes, 'image/png'), ctx), { status: 503, code: 'MEDIA_BUSY' })
  } finally {
    release()
  }
  await pending
  assert.equal(calls.length, 3)
  await uploadMedia(request(bytes, 'image/png'), ctx)
  assert.equal(context.uploads.size, 4)
})

test('ffprobe required, clips 2–15s, audio and video each total at most 15s, and 9+3+3 H3 roles', async (t) => {
  const { calls, context } = await fixture(t)
  const original = process.env.CHEAPBUDDY_FFPROBE_PATH
  t.after(() => {
    if (original === undefined) delete process.env.CHEAPBUDDY_FFPROBE_PATH
    else process.env.CHEAPBUDDY_FFPROBE_PATH = original
  })
  const upload = (kind, seconds) => {
    const bytes = Buffer.from(kind === 'audio' ? 'RIFFxxxxWAVE' : 'xxxxftypxxxx')
    bytes[kind === 'audio' ? 4 : 0] = seconds
    return uploadMedia(request(bytes, kind === 'audio' ? 'audio/wav' : 'video/mp4'), { ...context, kind })
  }
  process.env.CHEAPBUDDY_FFPROBE_PATH = 'relative'
  await assert.rejects(upload('audio', 3), { status: 503, code: 'MEDIA_INSPECTION_UNAVAILABLE' })
  // Exercise the pipe contract with deterministic packet timestamps. No system ffprobe required.
  const root = join(process.cwd(), 'test-results/creation/private')
  await mkdir(root, { recursive: true, mode: 0o700 })
  const dir = await mkdtemp(join(root, 'media-test-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const binary = join(dir, 'probe.cjs')
  await writeFile(
    binary,
    '#!' +
      process.execPath +
      '\n' +
      `
    const bytes = require('node:fs').readFileSync(0)
    const audio = bytes[0] === 82
    const seconds = audio ? bytes[4] : bytes[0]
    const rate = seconds === 9 ? '20/1' : '24/1'
    console.log(JSON.stringify(audio ? {
      format:{format_name:'wav'}, streams:[{index:0,codec_type:'audio',codec_name:'pcm_s16le',time_base:'1/1000'}],
      packets:[{stream_index:0,duration:seconds*1000}],
    } : {
      format:{format_name:'mov,mp4',duration:seconds},
      streams:[{codec_type:'video',codec_name:'h264',width:768,height:768,avg_frame_rate:rate}],
    }))
  `,
    { mode: 0o700 }
  )
  process.env.CHEAPBUDDY_FFPROBE_PATH = binary
  if (process.platform === 'win32') {
    // Windows does not execute shebang scripts. Only adapt the test probe.
    const exec = childProcess.execFile
    const stub = t.mock.method(childProcess, 'execFile', (file, args, ...options) =>
      file === binary ? exec(process.execPath, [binary, ...args], ...options) : exec(file, args, ...options))
    syncBuiltinESMExports()
    t.after(() => { stub.mock.restore(); syncBuiltinESMExports() })
  }
  await assert.rejects(upload('video', 9), invalid)
  for (const kind of ['video', 'audio']) {
    for (const seconds of [1, 16]) await assert.rejects(upload(kind, seconds), invalid)
  }
  assert.equal(calls.length, 0)
  const uploads = {
    reference_image: Array(9).fill(
      (await uploadMedia(request(png(), 'image/png'), { ...context, kind: 'image' })).id
    ),
  }
  for (const kind of ['video', 'audio']) {
    const a = await upload(kind, 2)
    const b = await upload(kind, 11)
    const c = await upload(kind, 15)
    const role = 'reference_' + kind
    await assert.rejects(
      buildPayload({ ...video, mode: 'reference', uploads: { [role]: [a.id, c.id] } }, context),
      invalid
    )
    uploads[role] = [a.id, b.id, a.id]
  }
  const requestBody = await buildPayload({ ...video, mode: 'reference', uploads, ratio: 'adaptive' }, context)
  const { body, action } = decode(requestBody)
  assert.equal(action, 'reference_to_video')
  assert.equal(body.content.length, 16)
  assert.deepEqual(
    body.content.slice(1).map((item) => item.role),
    [...Array(9).fill('reference_image'), ...Array(3).fill('reference_video'), ...Array(3).fill('reference_audio')]
  )
})
