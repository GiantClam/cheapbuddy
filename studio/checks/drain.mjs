// This rehearsal is restricted to the local development worker in this checkout.
import {execFileSync} from 'node:child_process'
import {writeFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import assert from 'node:assert/strict'
const root=resolve(import.meta.dirname,'../..')
const run=(bin,...args)=>execFileSync(bin,args,{encoding:'utf8'}).trim()
const pid=run('lsof','-t','-iTCP:10889','-sTCP:LISTEN')
assert.match(pid,/^[1-9]\d*$/)
const line=run('ps','-p',pid,'-o','command=')
assert(line.startsWith(root+'/.local/bin/bun ')&&line.includes(root+'/studio/loopback.mjs')&&line.includes(root+'/studio/runtimeEntry.mjs'))
const parent=run('ps','-p',pid,'-o','ppid=')
assert(run('ps','-p',parent,'-o','command=').endsWith('node studio/local.mjs --fixtures'))
async function call(path,method='GET'){
  const resp=await fetch('http://127.0.0.1:10889/fari-studio-'+path,{method,redirect:'error',signal:AbortSignal.timeout(8000)})
  assert(resp.ok,'Unexpected status '+resp.status)
  return resp.json()
}
const before=await call('drain-status')
assert(before.ok&&!before.draining&&before.total===0)
let paused
try{
  await call('feature-drain','POST')
  paused=await call('drain-status')
  assert(paused.ok&&paused.draining&&paused.total===0)
}finally{
  await call('feature-resume','POST')
}
const resumed=await call('drain-status')
assert(resumed.ok&&!resumed.draining&&resumed.total===0)
await writeFile(resolve(root,'test-results/studio/drain.json'),JSON.stringify({before,paused,resumed},null,2))
console.log({before,paused,resumed})
