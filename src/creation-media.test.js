import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import { syncBuiltinESMExports } from 'node:module'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { test } from 'node:test'
import { crc32, deflateSync } from 'node:zlib'
import { buildPayload, cleanupUploads, uploadMedia } from '../create/server/payload.mjs'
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
  const root = join(process.cwd(), 'test-results/creation/private')
  await mkdir(root, { recursive: true, mode: 0o700 })
  const dir = await mkdtemp(join(root, 'media-test-'))
  const calls = []
  const context = { dir, key: 'mock-only', owner: 9, now: () => 1_800_000_000_000 }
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
  t.after(async () => {
    server.close()
    await rm(dir, { recursive: true, force: true })
  })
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
  await assert.rejects(uploadMedia(request(png(), 'video/mp4'), ctx), { status: 415, code: 'INVALID_MEDIA' })
  for (const bytes of [Buffer.alloc(0), png(255), png(700), png(5761), png().subarray(0, 33)]) {
    await assert.rejects(uploadMedia(request(bytes, 'image/png'), ctx), invalid)
  }
  await assert.rejects(uploadMedia(request(png(), 'image/webp'), ctx), invalid)
  assert.equal(calls.length, 0)
})

test('private Relay receipt is owner-bound, restart-safe, ordered by role and expires before cleanup', async (t) => {
  const { calls, context } = await fixture(t)
  const bytes = png()
  const submit = () => uploadMedia(request(bytes, 'image/png'), { ...context, kind: 'image' })
  const a = await submit()
  const b = await submit()
  assert.deepEqual(calls[0], ['POST', '/v1/media', 'Bearer mock-only', bytes])
  assert.deepEqual(Object.keys(a).sort(), ['expiresAt', 'id'])
  assert.equal(a.expiresAt, new Date(context.now() + 300_000).toISOString())
  const folder = join(context.dir, 'uploads', String(context.owner))
  assert.ok(!(await readFile(join(folder, a.id + '.json'), 'utf8')).includes(context.key))
  const frames = {
    ...video,
    mode: 'frames',
    ratio: 'adaptive',
    uploads: { last_frame: [b.id], first_frame: [a.id] },
  }
  const payload = await buildPayload(frames, { dir: context.dir, owner: 9, now: context.now })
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
  await assert.rejects(buildPayload(mixed([payload.content[0].image_url.url]), context), invalid)
  await assert.rejects(
    buildPayload({ ...video, mode: 'reference', uploads: { reference_audio: [a.id] } }, context),
    unavailable
  )
  await cleanupUploads(context.dir, context.now)
  assert.equal((await readdir(folder)).length, 2)
  context.now = () => Date.parse(a.expiresAt)
  await assert.rejects(buildPayload(frames, context), unavailable)
  await cleanupUploads(context.dir, context.now)
  assert.deepEqual(await readdir(folder), [])
  context.response = { url: 'https://relay.invalid/unsafe' }
  await assert.rejects(submit(), { status: 502, code: 'MEDIA_UPLOAD_FAILED' })
  assert.equal(calls.length, 3)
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
  const binary = join(context.dir, 'probe.cjs')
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
