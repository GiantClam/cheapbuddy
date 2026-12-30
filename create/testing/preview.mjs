import { createServer } from 'vite'
import { startMock } from './mock.mjs'

const port = process.env.SUB2API_URL === 'http://127.0.0.1:5391' ? 5390 : 5380
const origin = 'http://127.0.0.1:' + (port + 1)
if (process.env.SUB2API_URL !== origin || process.env.CHEAPBUDDY_RELAY_URL !== origin) {
  throw new Error('请通过 bash create/testing/start.sh 启动本机验收。')
}
const mock = await startMock(port + 1)
process.env.VITE_STUDIO_MOCK = 'true'
let vite
const close = async () => {
  mock.close()
  mock.closeAllConnections()
  await vite?.close()
}
try {
  vite = await createServer({ server: { host: '127.0.0.1', port, strictPort: true } })
  await vite.listen()
  console.log('本机验收入口 http://127.0.0.1:' + port + '/create/')
  console.log('使用 alice@example.test 或 bob@example.test 和任意虚构密码。请勿输入真实账号或密码。')
  console.log('所有结果均为本机测试素材。按 Ctrl+C 停止。')
  process.once('SIGTERM', close)
  process.once('SIGINT', close)
} catch (error) {
  await close()
  throw error
}
