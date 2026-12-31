// Offline drill only. The caller supplies an independent receipt of the
// latest closed registry. Never in-place, never a rollback of the database.
import { Database } from 'bun:sqlite'
import { createHash } from 'node:crypto'
import { closeSync, copyFileSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, normalize, resolve } from 'node:path'

export const registry='fari-creator-modes.sqlite'
export const workspace='multiTenant/workspaces'
const markerRoot=workspace+'/.fari-deletions'
const uid='[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}'
const accountRE=new RegExp('^'+uid+'$')
const folderRE=new RegExp('^fari-(project|previs)-'+uid+'$')
const markerRE=new RegExp('^('+uid+')-(fari-(?:project|previs)-'+uid+')\\.deleted$')
type Deleted={seq:number,id:string,account:string,folder:string,files:string,deleted_at:number}
type ColdState={generation:string,events:Deleted[],markers:string[]}
export type Receipt={registryHash:string,workspaceHash:string,sequence:number,generation:string,markerHash:string}
const reject=(reason:string):never=>{throw new Error('Recovery rejected: '+reason)}
const sha=(value:string)=>createHash('sha256').update(value).digest('hex')
const mkdir=(path:string)=>mkdirSync(path,{recursive:true,mode:0o700})

function digest(path:string) {
  const hash=createHash('sha256')
  const fd=openSync(path,'r')
  try {
    const bytes=Buffer.allocUnsafe(65536)
    let count=0
    while ((count=readSync(fd,bytes,0,bytes.length,null))) hash.update(bytes.subarray(0,count))
    return hash.digest('hex')
  }finally{closeSync(fd)}
}

export function inspect(root:string,copy?:string) {
  const census:string[][]=[]
  function walk(sub:string) {
    if(copy)mkdir(join(copy,sub))
    for(const name of readdirSync(join(root,sub)).sort()){
      const rel=join(sub,name), path=join(root,rel)
      const item=lstatSync(path)
      if(item.isDirectory()){
        census.push([rel,'directory'])
        walk(rel)
      }else if(item.isFile() && item.nlink===1){
        census.push([rel,digest(path)])
        if(copy)copyFileSync(path,join(copy,rel))
      }else reject('unsupported link or special file')
    }
  }
  if(realpathSync(root)!==resolve(root))reject('noncanonical workspace')
  walk('')
  return sha(JSON.stringify(census))
}

function state(root:string):ColdState {
  const path=join(root,registry)
  if(realpathSync(root)!==resolve(root) || !lstatSync(path).isFile() || lstatSync(path).nlink!==1)reject('invalid registry')
  if(['-wal','-shm','-journal'].some(suffix=>existsSync(path+suffix)))reject('checkpoint and close SQLite before capture')
  const db=new Database(path,{readonly:true})
  try {
    if(db.query<{integrity_check:string},[]>('PRAGMA integrity_check').get()?.integrity_check!=='ok')reject('SQLite integrity')
    if(db.query('SELECT 1 FROM cb_session_deletion LIMIT 1').get())reject('unfinished deletion')
    const generation=db.query<{generation:string},[]>('SELECT generation FROM cb_retention_origin WHERE singleton=1').get()?.generation
    if(!generation)throw new Error('Missing generation')
    const events=db.query<Deleted,[]>('SELECT * FROM cb_deleted_sessions ORDER BY seq').all()
    if(events.some((r,i)=>r.seq!==i+1))reject('deletion log has gaps')
    const dir=join(root,markerRoot)
    const markers=existsSync(dir)?readdirSync(dir).sort():[]
    for(const name of markers){
      const entry=lstatSync(join(dir,name))
      if(!markerRE.test(name)||!entry.isFile()||entry.size!==0)reject('project cleanup pending or marker invalid')
    }
    return {generation,events,markers}
  }finally{db.close()}
}

// An independently retained receipt is mandatory. The newest registry can
// accompany a snapshot off-host, but it cannot attest to its own freshness.
export function capture(root:string,destination:string,mode:'snapshot'|'authority',quiescent:boolean):Receipt {
  if(!quiescent)reject('writers are not drained')
  if(existsSync(destination)||dirname(resolve(root))!==dirname(resolve(destination)))reject('use a fresh sibling directory')
  const {generation,events,markers}=state(root)
  mkdirSync(destination,{mode:0o700})
  const workspaceHash=inspect(join(root,workspace),mode==='snapshot'?join(destination,workspace):undefined)
  copyFileSync(join(root,registry),join(destination,registry))
  const receipt={generation,sequence:events.length,workspaceHash,registryHash:digest(join(destination,registry)),markerHash:sha(JSON.stringify(markers))}
  if(mode==='authority'){
    const dir=join(destination,markerRoot)
    if(existsSync(join(root,markerRoot)))mkdir(dir)
    for(const name of markers)copyFileSync(join(root,markerRoot,name),join(dir,name))
  }
  return receipt
}

function verify(root:string,receipt:Receipt) {
  if(!receipt || !existsSync(join(root,registry)))reject('no independent recovery authority')
  if(digest(join(root,registry))!==receipt.registryHash)reject('wrong or outdated registry')
  const stored=state(root)
  if(stored.events.length!==receipt.sequence||stored.generation!==receipt.generation||sha(JSON.stringify(stored.markers))!==receipt.markerHash)
    reject('wrong deletion watermark')
  return stored
}

function replay(candidate:string, item:Deleted) {
  if(!accountRE.test(item.account)||!folderRE.test(item.folder))reject('invalid deletion scope')
  const files:string[]=JSON.parse(item.files)
  if(!Array.isArray(files)||!/^\.agent\/sessions\/[\w-]{1,200}\.jsonl$/.test(files[0]??''))reject('invalid conversation marker')
  for(const file of files){
    if(typeof file!=='string'||!/^(\.agent\/(?:sessions|attachments)|assets)\/[^/]/.test(file)||file.includes('\\')||
      file.includes('\0')||normalize(file)!==file||file.split('/').includes('..'))reject('unsafe marker')
    rmSync(join(candidate,workspace,item.account,item.folder,file),{force:true,recursive:true})
  }
}

// Produces a fresh, isolated candidate. Partial candidates are discarded on
// every mismatch. Neither the archive nor any running workspace is writable.
export function prepare(snapshot:string,old:Receipt,authority:string,latest:Receipt,candidate:string) {
  if (existsSync(candidate)||[snapshot,authority].some(p=>dirname(resolve(p))!==dirname(resolve(candidate))))reject('refuse in-place restore')
  if(resolve(snapshot)===resolve(authority))reject('outdated registry cannot be its own authority')
  const source=verify(snapshot,old), target=verify(authority,latest)
  if(source.generation!==target.generation||source.events.length>target.events.length||
      !source.markers.every(name=>target.markers.includes(name))||
      source.events.some((item,i)=>JSON.stringify(item)!==JSON.stringify(target.events[i])))reject('different archive lineage')
  mkdirSync(candidate,{mode:0o700})
  try {
    if(inspect(join(snapshot,workspace),join(candidate,workspace))!==old.workspaceHash)reject('backup bytes changed')
    for(const item of target.events.slice(source.events.length))replay(candidate,item)
    if(existsSync(join(authority,markerRoot)))mkdir(join(candidate,markerRoot))
    for(const name of target.markers) {
      const [,account,folder]=markerRE.exec(name)!
      rmSync(join(candidate,workspace,account!,folder!),{recursive:true,force:true})
      writeFileSync(join(candidate,markerRoot,name),'',{mode:0o600})
    }
    copyFileSync(join(authority,registry),join(candidate,registry))
    verify(candidate,latest)
    if(inspect(join(candidate,workspace))!==latest.workspaceHash)reject('restored inventory differs from current references')
  }catch(error){
    rmSync(candidate,{recursive:true,force:true})
    throw error
  }
}
