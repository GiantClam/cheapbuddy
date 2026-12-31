// Read-only assertions executed in a new process against the isolated restore candidate.
import { Database } from 'bun:sqlite'
import assert from 'node:assert/strict'
import { join, resolve } from 'node:path'
import { readFile, readdir, stat } from 'node:fs/promises'
import { createFastAgentSessionLister } from '../../.local/runtime/apps/server/src/agent/runtime/studioAgentSessionList'
import { registry, workspace } from './cold-restore'

const [root,account,project,removed,shared,individual,count]=process.argv.slice(2)
assert(root.startsWith(resolve('test-results/entry/recovery/fixture-'))&&root.endsWith('/current'))
const path=join(root,workspace,account,project)
const sessions=join(path,'.agent/sessions')
const list=createFastAgentSessionLister({fs:{readFile,readdir,stat},getActiveSession:()=>undefined,fallbackName:()=>''})
const rows=await list.list(sessions)
assert.equal(rows.length,Number(count))
assert.equal(rows.at(-1)?.name,'oldest')
assert(!rows.some(r=>r.name==='doomed'))
assert.equal(await readFile(join(path,shared),'utf8'),'shared by two conversations')
for(const dead of [join(path,individual),join(sessions,'doomed.jsonl'),join(root,workspace,account,removed)]) {
  await assert.rejects(stat(dead),{code:'ENOENT'})
}
const db=new Database(join(root,registry),{readonly:true})
try {
  assert.deepEqual(db.query('SELECT id FROM projects ORDER BY id').all(),[{id:'other'},{id:'survivor'}])
  assert.deepEqual(db.query('SELECT amount FROM receipts ORDER BY id').all(),[{amount:25},{amount:13}])
  assert.equal(db.query('SELECT * FROM cb_session_deletion').all().length,0)
  assert.equal(db.query('SELECT * FROM cb_deleted_sessions').all().length,1)
}finally{db.close()}
console.log(rows.length,'retained, oldest readable; deleted chat/project and unique file absent; shared file, both current receipts and deletion record intact.')
