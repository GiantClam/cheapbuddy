// Bun test with Studio server tsconfig. Never read a running data directory.
import { test, mock } from 'bun:test'
import { Database } from 'bun:sqlite'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { capture, inspect, prepare, registry, workspace } from './cold-restore'
import { recoverDeletions, removable, deleteConversation } from './retention'
import { deleteStudioProjectFolder, assertProjectNotDeleted } from '../../.local/runtime/apps/server/src/utils/workspace/fariProjectDeletion'
import { createSharedAutomationScheduler } from '../../.local/runtime/apps/server/src/agent/runtime/fariSharedAutomations'

mock.module('@/utils/workspace',()=>({ resolveWorkspace:async()=>{throw Error('No online workspace')} }))
mock.module('@/lib/i18n',()=>({ t:String.raw, translateError:String, translateMessage:String }))
const {lockWorkspaceFiles,lockWorkspaceFilesForRead}=await import('../../.local/runtime/apps/server/src/utils/workspace/files')
const isolated=()=>{
  mkdirSync(resolve('test-results/entry/recovery'),{recursive:true})
  return mkdtempSync(resolve('test-results/entry/recovery/fixture-'))
}
const project=()=> 'fari-project-'+randomUUID()
const file=()=> 'assets/chat/'+randomUUID()+'.txt'
const empty={mediaDirs:[],assemblyPaths:[],runIds:[],filmIds:[]}
const logical=(name:string)=>'.agent/sessions/'+name+'.jsonl'
function freeze(db:Database,current:string,dir:string) {
  // Snapshot only while the fixture has no further writers. Let SQLite
  // include all committed WAL rows; never delete or transplant a sidecar.
  mkdirSync(dir,{mode:0o700})
  db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
  db.query('VACUUM INTO ?').run(join(dir,registry))
  inspect(join(current,workspace),join(dir,workspace))
  db.close()
}
const header=(name:string,paths:string[])=>[
  {type:'session',version:3,id:randomUUID(),timestamp:new Date().toISOString()},
  {type:'message',id:'line1',parentId:null,message:{role:'user',content:name}},
  {type:'custom',customType:'toonflowUserMessage',id:'meta1',parentId:'line1',
   data:{messageId:'line1',content:name,attachments:paths.map(path=>({name:'sample.txt',path,mimeType:'text/plain'}))}},
].map(row=>JSON.stringify(row)).join('\n')+'\n'

test('project deletion refuses running automation, file readers, active writer and stale lease before moving files',async()=>{
  const base=isolated()
  const db=new Database(':memory:')
  const scheduler=createSharedAutomationScheduler(db,{
    projectExists:()=>true,authorizeAutomation:async()=>{throw Error('unexpected authorization')},
    revokeAutomation:async()=>{}, run:async()=>{throw Error('unexpected dispatch')}
  })
  try{
    const scope={userId:randomUUID(),projectId:randomUUID()}
    const root=join(base,scope.userId),cwd=join(root,project()),entry=join(cwd,logical('draft'))
    mkdirSync(join(cwd,'.agent/sessions'),{recursive:true})
    writeFileSync(entry,'active')
    for (const lock of [lockWorkspaceFiles, lockWorkspaceFilesForRead]) {
      const release=lock([entry])
      try {assert.throws(()=>lockWorkspaceFiles([cwd]),{status:409,code:'EBUSY'})}
      finally {release()}
    }
    db.query("INSERT INTO studio_automation_tasks(id,owner,project,task,authorization_id,budget,run_id) VALUES(?,?,?,'{}','fixture','{}','running')")
      .run(randomUUID(),scope.userId,scope.projectId)
    assert.throws(()=>scheduler.lockProjectRemoval(scope),{status:409})
    assert.equal(readFileSync(entry,'utf8'),'active')
    db.exec('DELETE FROM studio_automation_tasks')
    const lease=scheduler.lockProjectRemoval(scope)
    assert.throws(()=>scheduler.lockProjectRemoval(scope),{status:409})
    db.exec('UPDATE studio_project_removal_leases SET lease_until=0')
    await assert.rejects(deleteStudioProjectFolder(root,cwd,move=>lease.detach(move)),{status:409})
    lease(false)
    assert.equal(readFileSync(entry,'utf8'),'active')
    const next=scheduler.lockProjectRemoval(scope)
    await deleteStudioProjectFolder(root,cwd,move=>next.detach(move))
    next(true)
    assert.throws(()=>assertProjectNotDeleted(root,cwd),{status:409})
    console.log('In-use project read/write, active automation, competing removal and expired lease rejected. Idle project removed once.')
  }finally{await scheduler.stop();db.close();rmSync(base,{recursive:true,force:true})}
})

for(const count of [51,2050])test('cold archive, replay of later removals, restart and cross-account reuse at '+count,async()=>{
  const base=isolated()
  const current=join(base,'current'),old=join(base,'backup'),authority=join(base,'authority')
  const candidate=join(base,'candidate'),bad=join(base,'rejected')
  const a=randomUUID(),b=randomUUID(),folder=project(),gone=project()
  const account=join(current,workspace,a),source=join(account,folder),second=join(current,workspace,b,folder)
  const shared=file(),privateFile=file()
  const saved=join(source,logical('oldest'))
  let db:Database|undefined
  try{
    for(const dir of [source,second,join(account,gone)]){
      mkdirSync(join(dir,'.agent/sessions'),{recursive:true})
      mkdirSync(join(dir,'assets/chat'),{recursive:true})
    }
    const otherCopy=join(second,privateFile)
    writeFileSync(otherCopy,'B only')
    writeFileSync(join(source,privateFile),'exclusive file')
    writeFileSync(join(source,shared),'shared by two conversations')
    writeFileSync(saved,header('oldest',[shared]))
    writeFileSync(join(source,logical('doomed')),header('doomed',[shared,privateFile]))
    writeFileSync(join(account,gone,logical('project')),header('project',[]))
    writeFileSync(join(second,logical('doomed')),header('B retained',[privateFile]))
    utimesSync(saved,new Date(2020,1,1),new Date(2020,1,1))
    for(let i=2;i<count;i++)writeFileSync(join(source,logical('sample-'+i)),header('item '+i,[]))
    db=new Database(join(current,registry))
    db.exec('PRAGMA journal_mode=WAL')
    db.exec('CREATE TABLE projects (id TEXT PRIMARY KEY,owner TEXT,directory TEXT); CREATE TABLE receipts(id INTEGER PRIMARY KEY, amount INTEGER NOT NULL); INSERT INTO receipts VALUES(1,25)')
    db.query('INSERT INTO projects VALUES(?,?,?)').run('survivor',a,source)
    db.query('INSERT INTO projects VALUES(?,?,?)').run('delete',a,join(account,gone))
    db.query('INSERT INTO projects VALUES(?,?,?)').run('other',b,second)
    recoverDeletions(db)
    assert.throws(()=>capture(current,old,'snapshot',true),/checkpoint and close/)
    const firstCold=join(base,'first-cold')
    freeze(db,current,firstCold)
    db=undefined
    assert.throws(()=>capture(current,old,'snapshot',false),/writers are not drained/)
    const receipt=capture(firstCold,old,'snapshot',true)
    assert.equal(receipt.sequence,0)
    const initial=join(base,'first-authority')
    const first=capture(firstCold,initial,'authority',true)
    const original=join(base,'unchanged')
    prepare(old,receipt,initial,first,original)
    assert.equal(readdirSync(join(original,workspace,a,folder,'.agent/sessions')).length,count)
    db=new Database(join(current,registry))
    db.exec('PRAGMA journal_mode=WAL')
    const extras=removable(db,'survivor',source,'doomed.jsonl',empty)
    assert.deepEqual(extras,[privateFile])
    assert(existsSync(saved)&&existsSync(join(source,privateFile)))
    assert.throws(()=>deleteConversation(db!,account,source,'doomed.jsonl',extras,()=>{throw Error('rollback')}),/rollback/)
    assert.equal(db.query('SELECT * FROM cb_deleted_sessions').all().length,0)
    deleteConversation(db,account,source,'doomed.jsonl',extras,()=>{})
    db.exec('INSERT INTO receipts VALUES(2,13)')
    await deleteStudioProjectFolder(account,join(account,gone))
    db.exec("DELETE FROM projects WHERE id='delete'")
    const latestCold=join(base,'latest-cold')
    freeze(db,current,latestCold)
    db=undefined
    const latest=capture(latestCold,authority,'authority',true)
    assert.equal(latest.sequence,1)
    assert(!existsSync(join(authority,workspace,a)))
    assert.throws(()=>prepare(old,receipt,join(base,'missing'),latest,bad),/no independent/)
    assert.throws(()=>prepare(old,receipt,old,latest,bad),/outdated registry/)
    assert.throws(()=>prepare(old,receipt,authority,{...latest,sequence:2},bad),/watermark/)
    assert.throws(()=>prepare(old,receipt,authority,latest,current),/in-place/)
    assert.throws(()=>prepare(old,receipt,authority,{...latest,workspaceHash:'stale'},bad),/differs from current/)
    const marker=join(authority,workspace,'.fari-deletions',a+'-'+gone+'.deleted')
    rmSync(marker)
    assert.throws(()=>prepare(old,receipt,authority,latest,bad),/watermark/)
    writeFileSync(marker,'')
    assert(!existsSync(bad))
    prepare(old,receipt,authority,latest,candidate)
    // Simulate a cold mount at the original absolute path in this isolated fixture only.
    renameSync(current,join(base,'quarantined'))
    renameSync(candidate,current)
    const restarted=spawnSync(process.execPath,['studio/checks/reopen-fixture.ts',current,a,folder,gone,shared,privateFile,String(count-1)],{encoding:'utf8'})
    assert.equal(restarted.status,0,restarted.stderr)
    console.log('Before deletion',count, 'after replay', restarted.stdout.trim())
    assert.equal(readFileSync(otherCopy,'utf8'),'B only')
    assert.equal(readFileSync(join(second,logical('doomed')),'utf8').includes('B retained'),true)
    assert.equal(readFileSync(join(old,workspace,a,folder,privateFile),'utf8'),'exclusive file')
    assert.throws(()=>assertProjectNotDeleted(account,join(account,gone)),{status:409})
    console.log('Rejected absent or stale authority, bad watermark, in-place restore, changed inventory; sibling account and original snapshot unchanged.')
  }finally{db?.close();rmSync(base,{recursive:true,force:true})}
},30000)
