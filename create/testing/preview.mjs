import { createServer, preview } from 'vite'
import { startMock } from './mock.mjs'

const args = process.argv.slice(2)
if (args.some(arg => arg !== '--built')) throw new Error('仅支持 --built 参数。')
const built = args.includes('--built')
const match = /^http:\/\/127\.0\.0\.1:([1-9]\d*)$/.exec(process.env.SUB2API_URL || '')
const mockPort = Number(match?.[1])
const port = Number(process.env.PORT || mockPort - 1)
const origin = 'http://127.0.0.1:' + mockPort
if (!Number.isSafeInteger(mockPort) || mockPort > 65535 ||
    !Number.isSafeInteger(port) || port < 1 || port > 65535 || port === mockPort ||
    process.env.SUB2API_URL !== origin || process.env.CHEAPBUDDY_RELAY_URL !== origin) {
  throw new Error('本机验收仅允许相同的 127.0.0.1 账号与媒体替身地址。请参阅 create/testing/README.md。')
}
if (built && !process.env.STUDIO_MOCK_DIST) {
  throw new Error('--built 需要 STUDIO_MOCK_DIST，且该目录必须已用 VITE_STUDIO_MOCK=true 构建。')
}
const mock = await startMock(mockPort)
process.env.VITE_STUDIO_MOCK = 'true'
let vite
let closing
const stop = server => new Promise((resolve, reject) => {
  server.close(error => error ? reject(error) : resolve())
  server.closeAllConnections()
})
const close = () => closing ??= (async () => {
  try {
    if (built && vite) await stop(vite.httpServer)
    else await vite?.close()
  } finally {
    await stop(mock)
  }
})()
const proxy = { '/api/': { target: origin, changeOrigin: true } }
try {
  if (built) {
    vite = await preview({
      build: { outDir: process.env.STUDIO_MOCK_DIST },
      preview: { host: '127.0.0.1', port, strictPort: true, proxy }
    })
  } else {
    vite = await createServer({ server: { host: '127.0.0.1', port, strictPort: true, proxy } })
    await vite.listen()
  }
  console.log((built ? '构建产物验收入口（无文件监听） ' : '开发验收入口 ') + 'http://127.0.0.1:' + port + '/create/')
  console.log('使用 alice@example.test 或 bob@example.test 和任意虚构密码。请勿输入真实账号或密码。')
  console.log('所有结果均为本机测试素材。按 Ctrl+C 停止。')
  process.once('SIGTERM', close)
  process.once('SIGINT', close)
} catch (error) {
  await close()
  throw error
}
