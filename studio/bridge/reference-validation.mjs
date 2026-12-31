// Adapted from MedrixAI/tokvi e29057b7, workbench/client/server/media-validation.mjs
// (AGPL-3.0, QuantumNous and contributors). CheapBuddy checks the same bounded
// upload buffer that it forwards, without persisting the raw file.
import { execFile } from 'node:child_process'
import { isAbsolute } from 'node:path'
// Shared H3 Studio rules, copied with bridge-specific error and executable bindings.
import { BridgeError } from './account.mjs'
import { fileURLToPath } from 'node:url'
const failure=(status,code)=>new BridgeError(status,code)

export const limits = {
  image: { bytes: 30_000_000, types: ['image/png', 'image/jpeg', 'image/webp'] },
  video: { bytes: 50_000_000, types: ['video/mp4', 'video/quicktime'] },
  audio: { bytes: 15_000_000, types: ['audio/mpeg', 'audio/wav', 'audio/x-wav'] },
}

function check(ok) {
  if (!ok) throw failure(400, 'INVALID_MEDIA')
}

function dimensions(width, height) {
  check(
    Number.isInteger(width) &&
      Number.isInteger(height) &&
      width >= 256 &&
      width <= 5760 &&
      height >= 256 &&
      height <= 5760 &&
      width / height >= 0.4 &&
      width / height <= 2.5
  )
  return { width, height }
}

function imageSize(bytes, mime) {
  const end = bytes.length
  if (mime === 'image/png') {
    check(
      end > 45 &&
        bytes.toString('hex', 0, 16) === '89504e470d0a1a0a0000000d49484452' &&
        bytes.toString('hex', end - 12) === '0000000049454e44ae426082' &&
        bytes.includes('IDAT', 33)
    )
    return dimensions(bytes.readUInt32BE(16), bytes.readUInt32BE(20))
  }
  if (mime === 'image/jpeg') {
    check(end > 10 && bytes.readUInt16BE(0) === 0xffd8 && bytes.readUInt16BE(end - 2) === 0xffd9)
    let offset = 2
    while (offset + 4 <= end) {
      check(bytes[offset++] === 255)
      while (bytes[offset] === 255) offset++
      const marker = bytes[offset++]
      if (marker === 217 || marker === 218) break
      if (marker === 216 || marker === 1 || (marker >= 208 && marker <= 215)) continue
      check(offset + 2 <= end)
      const length = bytes.readUInt16BE(offset)
      check(length >= 2 && offset + length <= end)
      if ([192, 193, 194, 195, 197, 198, 199, 201, 202, 203, 205, 206, 207].includes(marker)) {
        check(length >= 8 && bytes.indexOf(Buffer.from([255, 218]), offset + length) !== -1)
        return dimensions(bytes.readUInt16BE(offset + 5), bytes.readUInt16BE(offset + 3))
      }
      offset += length
    }
  }
  if (mime === 'image/webp') {
    check(
      end >= 20 &&
        bytes.toString('latin1', 0, 4) === 'RIFF' &&
        bytes.toString('latin1', 8, 12) === 'WEBP' &&
        bytes.readUInt32LE(4) + 8 === end
    )
    let canvas
    for (let offset = 12; offset + 8 <= end;) {
      const type = bytes.toString('latin1', offset, offset + 4)
      const size = bytes.readUInt32LE(offset + 4)
      const start = offset + 8
      check(start + size <= end && type !== 'ANIM' && type !== 'ANMF')
      let frame
      if (type === 'VP8X') {
        check(size === 10 && !(bytes[start] & 2))
        canvas = dimensions(1 + bytes.readUIntLE(start + 4, 3), 1 + bytes.readUIntLE(start + 7, 3))
      } else if (type === 'VP8 ') {
        check(size > 10 && bytes.toString('hex', start + 3, start + 6) === '9d012a')
        frame = dimensions(bytes.readUInt16LE(start + 6) & 16383, bytes.readUInt16LE(start + 8) & 16383)
      } else if (type === 'VP8L') {
        check(size > 5 && bytes[start] === 47)
        const bits = bytes.readUInt32LE(start + 1)
        frame = dimensions(1 + (bits & 16383), 1 + ((bits >>> 14) & 16383))
      }
      if (frame) {
        check(!canvas || (canvas.width === frame.width && canvas.height === frame.height))
        return frame
      }
      offset = start + size + (size % 2)
    }
  }
  throw failure(400, 'INVALID_MEDIA')
}

function container(bytes, mime) {
  check(bytes.length >= 12)
  if (mime.startsWith('video/')) {
    const marker = bytes.toString('latin1', 4, 8)
    check(marker === 'ftyp' || (mime === 'video/quicktime' && ['moov', 'mdat', 'wide', 'free'].includes(marker)))
    return 'mov'
  }
  if (mime === 'audio/mpeg') {
    check(bytes.toString('latin1', 0, 3) === 'ID3' || (bytes[0] === 255 && (bytes[1] & 224) === 224))
    return 'mp3'
  }
  check(bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WAVE')
  return 'wav'
}

function probe(bytes, format) {
  const binary = process.env.CHEAPBUDDY_FFPROBE_PATH ?? fileURLToPath(new URL('../../.local/bin/ffprobe',import.meta.url))
  if (!binary || !isAbsolute(binary)) throw failure(503, 'MEDIA_INSPECTION_UNAVAILABLE')
  // No filenames, network protocols, inherited secrets or user-selected arguments.
  const args = [
    '-v',
    'error',
    '-protocol_whitelist',
    'pipe',
    '-f',
    format,
    '-probesize',
    '50000000',
    '-analyzeduration',
    '16000000',
    ...(format === 'mov' ? [] : ['-show_packets']),
    '-show_entries',
    'stream=index,codec_type,codec_name,width,height,avg_frame_rate,r_frame_rate,duration,time_base:format=format_name,duration:packet=stream_index,duration',
    '-of',
    'json',
    '-i',
    'pipe:0',
  ]
  return new Promise((resolve, reject) => {
    const child = execFile(
      binary,
      args,
      {
        timeout: 8000,
        killSignal: 'SIGKILL',
        maxBuffer: 256 * 1024,
        encoding: 'utf8',
        env: { LANG: 'C', LC_ALL: 'C', AV_LOG_FORCE_NOCOLOR: '1' },
      },
      (err, stdout) => {
        if (err) {
          if (['ENOENT', 'EACCES', 'ENOTDIR'].includes(err.code))
            return reject(failure(503, 'MEDIA_INSPECTION_UNAVAILABLE'))
          return reject(failure(400, 'INVALID_MEDIA'))
        }
        try {
          resolve(JSON.parse(stdout))
        } catch {
          reject(failure(400, 'INVALID_MEDIA'))
        }
      }
    )
    // ffprobe may stop after reading just the movie header.
    child.stdin.on('error', () => {})
    child.stdin.end(bytes)
  })
}

function fraction(value) {
  const match = /^([1-9]\d{0,8})\/([1-9]\d{0,8})$/.exec(value)
  check(match)
  return [Number(match[1]), Number(match[2])]
}

// Pipe input is not seekable. Sum actual packet ticks for MP3 and WAV instead
// of trusting advertised duration or assuming a fixed bitrate.
function audioSeconds(audio, packets) {
  check(Array.isArray(packets) && packets.length && packets.length <= 10000)
  let ticks = 0
  for (const packet of packets) {
    const duration = Number(packet?.duration)
    check(
      packet?.stream_index === audio.index &&
        Number.isSafeInteger(duration) &&
        duration > 0 &&
        ticks + duration <= 1e12
    )
    ticks += duration
  }
  const [numerator, denominator] = fraction(audio.time_base)
  return (ticks * numerator) / denominator
}

export async function inspectMedia(bytes, mime) {
  if (mime.startsWith('image/')) return { mime, ...imageSize(bytes, mime) }
  const format = container(bytes, mime)
  const output = await probe(bytes, format)
  const streams = output?.streams
  const names = String(output?.format?.format_name || '').split(',')
  check(names.includes(format) || (format === 'mov' && names.includes('mp4')))
  check(Array.isArray(streams) && streams.length > 0 && streams.length <= 2)
  const videos = streams.filter((item) => item?.codec_type === 'video')
  const audios = streams.filter((item) => item?.codec_type === 'audio')
  check(
    streams.length === videos.length + audios.length &&
      audios.length <= 1 &&
      videos.length === (format === 'mov' ? 1 : 0)
  )
  let seconds
  const inspection = { mime }
  const audio = audios[0]
  if (format === 'mov') {
    const video = videos[0]
    const [numerator, denominator] = fraction(video.avg_frame_rate || video.r_frame_rate)
    const fps = numerator / denominator
    check(
      ['h264', 'hevc'].includes(video.codec_name) &&
        fps >= 23.976 &&
        fps <= 60 &&
        (!audio || ['aac', 'mp3'].includes(audio.codec_name))
    )
    Object.assign(inspection, dimensions(video.width, video.height), { fps })
    const durations = [output.format.duration, ...streams.map((item) => item.duration)]
      .map(Number)
      .filter(Number.isFinite)
    seconds = Math.max(...durations)
  } else {
    const codecs =
      format === 'mp3' ? ['mp3'] : ['pcm_u8', 'pcm_s16le', 'pcm_s24le', 'pcm_s32le', 'pcm_f32le', 'pcm_f64le']
    check(codecs.includes(audio.codec_name))
    seconds = audioSeconds(audio, output.packets)
  }
  check(Number.isFinite(seconds) && seconds >= 2 && seconds <= 15)
  return { ...inspection, durationUs: Math.ceil(seconds * 1_000_000) }
}
