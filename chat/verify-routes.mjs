import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { setTimeout as wait } from 'node:timers/promises'
import test from 'node:test'

for (const mode of ['dev', 'preview', 'start']) {
  test(mode + ' serves the direct chat shell and protects the CheapBuddy relay', async (t) => {
    const host = '127.0.0.1'
    const relay = createServer((_request, response) => {
      response.writeHead(401, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      response.end(JSON.stringify({ error: { message: 'API key required', code: 'API_KEY_REQUIRED' } }))
    })
    relay.listen(0, host)
    await once(relay, 'listening')
    t.after(() => relay.close())
    const relayPort = relay.address().port

    const server = createServer().listen(0, host)
    await once(server, 'listening')
    const {port} = server.address()
    await new Promise(resolve => server.close(resolve))
    const origin = 'http://' + host + ':' + port
    const relayOrigin = 'http://' + host + ':' + relayPort
    const args = mode === 'start' ? ['scripts/start.mjs'] : [
      'node_modules/vite/bin/vite.js', ...(mode === 'preview' ? ['preview'] : []),
      '--host', host, '--port', String(port), '--strictPort'
    ]
    const proc = spawn(process.execPath, args, {
      stdio: 'ignore',
      env: { ...process.env, PORT: String(port), HOST: host, CB_WEB_ORIGIN: origin, CHEAPBUDDY_RELAY_URL: relayOrigin }
    })
    try {
      for (let i = 0; i < 120; i++) {
        if (proc.exitCode !== null) throw Error(mode + ' exited before the test')
        if (await fetch(origin + '/chat/').then(r => r.ok, () => false)) break
        await wait(100)
      }
      for (const route of ['/chat/', '/chat?lang=en&project=demo', '/chat/?lang=zh&project=demo']) {
        const response = await fetch(origin + route)
        assert.equal(response.status, 200)
        const html = await response.text()
        assert.match(html, /AI 对话 · CheapBuddy/)
        assert.doesNotMatch(html, /<iframe/)
        const scripts = Array.from(html.matchAll(/<script[^>]*src="([^"]+)"/g), m => m[1])
        assert(scripts.length > 0)
        for (const script of scripts) {
          assert.equal(new URL(script, origin).origin, origin)
          assert.equal((await fetch(new URL(script, origin))).status, 200)
        }
      }
      for (const path of ['/', '/api-docs/', '/cheapbuddy-mark.svg']) {
        assert.equal((await fetch(origin + path)).status, 200, path)
      }
      for (const path of ['/v1/models', '/v1/messages']) {
        const response = await fetch(origin + path, { method: path.endsWith('messages') ? 'POST' : 'GET' })
        assert.equal(response.status, 401, path)
        assert.match(response.headers.get('content-type'), /application\/json/)
        assert.match(response.headers.get('cache-control'), /no-store/)
      }
      console.log(mode, 'direct chat shell, same-origin scripts, relay 401')
    } finally {
      if (proc.exitCode === null) {
        proc.kill()
        await once(proc, 'close')
      }
    }
  })
}
