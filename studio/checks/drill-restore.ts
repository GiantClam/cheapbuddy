// Closed, synthetic installation only. Restore a non-billing asset from the
// verified candidate. A production cutover requires its own receipt authority.
import assert from 'node:assert/strict'
import {Database} from 'bun:sqlite'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {copyFileSync,constants,existsSync,lstatSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,realpathSync,renameSync} from 'node:fs'
import {dirname,join,relative,resolve} from 'node:path'
import {capture,prepare,inspect,registry,workspace} from './cold-restore'

const host=resolve('test-results/entry/live')
const tmp=realpathSync(readFileSync(join(host,'current'),'utf8'))
assert.equal(dirname(tmp),host)
assert.match(tmp,/\/run-[\w-]+$/)
const pid=Number(readFileSync(join(host,'owner.pid'),'utf8'))
assert(Number.isInteger(pid)&&pid>1)
assert.throws(()=>process.kill(pid,0),{code:'ESRCH'})
const local=join(tmp,'.local'),journal=join(local,'fixture-journal')
const root=join(local,'fixture-data','local-demo')
assert.equal(root,realpathSync(root))
assert.deepEqual(readdirSync(join(journal,'admissions')),['paused'])
const db=new Database(join(root,'cb-text-replay.sqlite'),{readonly:true})
const counts=db.query<{state:string,n:number},[]>('select status as state,count(*) as n from executions group by status').all()
db.close()
assert(counts.every(row=>['settled','released'].includes(row.state)))
console.log('Closed text requests',counts)
function ledgers(){
  return [join(journal,'fixture-receipts.sqlite'),join(journal,'bridge/receipts.sqlite'),join(root,'cb-text-replay.sqlite'),join(root,'cb-production-receipts.sqlite')].map(file=>{
    const hash=createHash('sha256')
    for(const suffix of ['','-wal','-journal']){
      if(suffix && !existsSync(file+suffix))continue
      hash.update(readFileSync(file+suffix))
    }
    return hash.digest('hex')
  })
}
const before=ledgers()
const recovery=mkdtempSync(join(tmp,'restore-'))
// Copy the closed registry with SQLite's backup API, including committed WAL pages.
const source=join(recovery,'source')
mkdirSync(source,{mode:0o700})
execFileSync('python3',['-c',[
  'import sqlite3,sys',
  'src=sqlite3.connect("file:"+sys.argv[1]+"?mode=ro",uri=True)',
  'dst=sqlite3.connect(sys.argv[2])',
  'src.backup(dst)',
  'assert dst.execute("PRAGMA journal_mode=DELETE").fetchone()[0]=="delete"',
  'assert dst.execute("PRAGMA integrity_check").fetchone()[0]=="ok"',
  'src.close();dst.close()'
].join('\n'),join(root,registry),join(recovery,registry)])
copyFileSync(join(recovery,registry),join(source,registry),constants.COPYFILE_EXCL)
const inventory=inspect(join(root,workspace),join(source,workspace))
const snapshots=join(recovery,'archive'),latest=join(recovery,'authority'),candidate=join(recovery,'candidate')
const archive=capture(source,snapshots,'snapshot',true)
const authority=capture(source,latest,'authority',true)
assert.equal(archive.workspaceHash,inventory)
const refusal=join(recovery,'invalid')
assert.throws(()=>prepare(snapshots,archive,latest,{...authority,sequence:authority.sequence+1},refusal),/watermark/)
assert(!existsSync(refusal))
prepare(snapshots,archive,latest,authority,candidate)
const project=JSON.parse(readFileSync(join(tmp,'project-context.json'),'utf8')).Drill
const directory=join(project.directory,'assets/chat')
assert.equal(realpathSync(directory),directory)
assert(directory.startsWith(join(root,workspace)+'/'))
const names=readdirSync(directory).filter(name=>name.endsWith('.txt'))
assert.equal(names.length,1)
const target=join(directory,names[0]!)
assert(lstatSync(target).isFile())
assert.equal(readFileSync(target,'utf8'),'A06_BODY 演练专用资料')
const copy=join(candidate,relative(root,target))
assert(readFileSync(target).equals(readFileSync(copy)))
const quarantine=join(recovery,'quarantined.txt')
renameSync(target,quarantine)
try{
  assert.notEqual(inspect(join(root,workspace)),inventory)
  copyFileSync(copy,target,constants.COPYFILE_EXCL)
}finally{
  if(!existsSync(target))renameSync(quarantine,target)
}
assert.equal(inspect(join(root,workspace)),inventory)
assert.deepEqual(ledgers(),before)
console.log('Stale authority refused. Missing TXT detected. Verified candidate restored without overwriting a live file.')
console.log('Full inventory match',inventory.slice(0,16),'unchanged ledgers',before.map(hash=>hash.slice(0,12)))
