import { resolve4 } from 'node:dns/promises'
import { get } from 'node:https'
import { BlockList, isIP } from 'node:net'

// Adapt the Tokvi studio's synchronous image result handling for Relay. Request
// base64, accepting an HTTPS artifact only when the provider returns a URL.
const maxBytes = 20 * 1024 * 1024
const forbidden = new BlockList()
for (const subnet of [
  '0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16',
  '172.16.0.0/12', '192.0.0.0/24', '192.0.2.0/24', '192.88.99.0/24', '192.168.0.0/16',
  '198.18.0.0/15', '198.51.100.0/24', '203.0.113.0/24', '224.0.0.0/3'
]) {
  const [address, bits] = subnet.split('/')
  forbidden.addSubnet(address, Number(bits))
}

async function fetchImage(value) {
  const signal = AbortSignal.timeout(30_000)
  let url = new URL(value)
  for (let hop = 0; hop < 4; hop++) {
    if (url.protocol !== 'https:' || url.username || url.password || url.port ||
        url.href.length > 4096 || isIP(url.hostname) || url.hostname.includes(':')) throw Error()
    // Check DNS at every redirect, use only the checked address and never
    // forward the account token, API key, cookies or request headers.
    const addresses = await resolve4(url.hostname)
    if (!addresses.length || addresses.some(ip => forbidden.check(ip))) throw Error()
    const response = await new Promise((resolve, reject) => {
      get(url, {
        signal, agent: false, family: 4,
        lookup: (_, options, cb) => cb(null, addresses[0], 4),
        headers: { Accept: 'image/png,image/jpeg,image/webp' }
      }, resolve).once('error', reject)
    })
    if (response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
      response.destroy()
      url = new URL(response.headers.location, url)
      continue
    }
    if (response.statusCode !== 200 || Number(response.headers['content-length']) > maxBytes) {
      response.destroy()
      throw Error()
    }
    const chunks = []
    let size = 0
    for await (const chunk of response) {
      size += chunk.length
      if (size > maxBytes) throw Error()
      chunks.push(chunk)
    }
    return Buffer.concat(chunks)
  }
  throw Error()
}

export async function decodeImage(body) {
  if (!Array.isArray(body?.data) || body.data.length !== 1) throw Error()
  const { b64_json: base64, url } = body.data[0]
  let bytes
  if (typeof base64 === 'string') {
    if (base64.length > Math.ceil(maxBytes / 3) * 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) throw Error()
    bytes = Buffer.from(base64, 'base64')
  } else if (typeof url === 'string') {
    bytes = await fetchImage(url)
  }
  if (!bytes || bytes.length < 20 || bytes.length > maxBytes) throw Error()
  let extension
  if (bytes.length >= 45 && bytes.toString('hex', 0, 16) === '89504e470d0a1a0a0000000d49484452' &&
      bytes.toString('hex', bytes.length - 12) === '0000000049454e44ae426082') {
    const width = bytes.readUInt32BE(16)
    const height = bytes.readUInt32BE(20)
    if (!(width && height && width <= 8192 && height <= 8192 && width * height <= 33554432)) throw Error()
    extension = 'png'
  } else if (bytes.toString('hex', 0, 3) === 'ffd8ff' && bytes.readUInt16BE(bytes.length - 2) === 0xffd9) {
    extension = 'jpg'
  } else if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.readUInt32LE(4) + 8 === bytes.length &&
             /^WEBPVP8[ LX]$/.test(bytes.toString('ascii', 8, 16))) {
    extension = 'webp'
  } else throw Error()
  return { bytes, extension }
}
