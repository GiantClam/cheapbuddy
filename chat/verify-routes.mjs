import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { setTimeout as wait } from 'node:timers/promises'
import test from 'node:test'

for (const mode of ['dev', 'preview', 'start']) {
  test(mode + ' keeps the shell public and the embedded Studio restricted', async () => {
    const host = '127.0.0.1'
    const server = createServer().listen(0, host)
    await once(server, 'listening')
    const {port} = server.address()
    await new Promise(resolve => server.close(resolve))
    const origin = 'http://' + host + ':' + port
    const args = mode === 'start' ? ['scripts/start.mjs'] : [
      'node_modules/vite/bin/vite.js', ...(mode === 'preview' ? ['preview'] : []),
      '--host',host,'--port',String(port),'--strictPort'
    ]
    const proc = spawn(process.execPath, args, {
      stdio: 'ignore',
      env: {PATH:process.env.PATH, HOME:process.env.HOME, PORT:String(port), HOST:host, CB_WEB_ORIGIN:origin}
    })
    try {
      for (let i=0; i<120; i++) {
        if (proc.exitCode !== null) throw Error(mode + ' exited before the test')
        if (await fetch(origin + '/chat/').then(r => r.ok, () => false)) break
        await wait(100)
      }
      for(const route of ['/chat/', '/chat?lang=en&project=demo', '/chat/?lang=zh&project=demo']){
        const response = await fetch(origin + route)
        assert.equal(response.status, 200)
        const html = await response.text()
        assert.match(html, /AI 对话 · CheapBuddy/)
        assert.doesNotMatch(html, /<iframe/)
        const scripts = Array.from(html.matchAll(/<script[^>]*src="([^"]+)"/g), m=>m[1])
        assert(scripts.length > 0)
        for(const script of scripts) {
          assert.equal(new URL(script,origin).origin,origin)
          assert.equal((await fetch(new URL(script,origin))).status, 200)
        }
      }
      for (const path of ['/', '/api-docs/', '/cheapbuddy-mark.svg', '/fari/studio/launch-intent.html']) {
        assert.equal((await fetch(origin+path)).status,200,path)
      }
      for (const path of ['/chat/api/session', '/chat/api/bridge/unknown', '/chat/api/unknown', '/chat/studio/']) {
        const response=await fetch(origin+path, {redirect:'manual'})
        assert.equal(response.status,401,path)
        assert.match(response.headers.get('content-type'),/application\/json/)
        assert.match(response.headers.get('cache-control'),/no-store/)
      }
      assert.equal((await fetch(origin+'/chat/api/session', {method:'POST', headers:{origin:'https://example.invalid'}})).status,403)
      console.log(mode, 'local entry, script, navigation and docs 200, guest API 401, cross-origin POST 403')
    } finally {
      if (proc.exitCode === null) {
        proc.kill()
        await once(proc, 'close')
      }
    }
  })
}
