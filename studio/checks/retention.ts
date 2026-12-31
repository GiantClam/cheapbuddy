// Installed in the built Studio service only. A project lock serializes this
// snapshot with writers. Only typed, managed attachment records own files.
import { randomUUID } from 'node:crypto'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync } from 'node:fs'
import type { Database } from 'bun:sqlite'

type Plan = { mediaDirs:string[], assemblyPaths:string[], runIds:string[], filmIds:string[] }
type Intent = { id:string; cwd:string; staging:string; files:string; committed:number }
const upload = /^assets\/chat\/[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}(?:\.[a-zA-Z\d_-]{1,32})?$/
const image = /^\.agent\/attachments\/[a-f\d]{64}\.[a-z\d+_-]{1,32}$/
const conflict = (message:string) => Object.assign(new Error(message), { status:409 })

function checked(cwd:string, path:string) {
  const target = join(cwd,path)
  if (!path || relative(cwd,target) !== path || path.split(sep).includes('..') || path.startsWith(sep))
    throw conflict('Invalid project file')
  let parent = cwd
  for (const component of path.split(sep)) {
    parent = join(parent,component)
    const entry = lstatSync(parent, {throwIfNoEntry:false})
    if (!entry) return undefined
    if (entry.isSymbolicLink()) throw conflict('Linked files cannot be deleted with a conversation.')
  }
  return target
}

function chatFolder(cwd:string, session:string) {
  if (!/^[\w-]{1,200}\.jsonl$/.test(session)) throw conflict('Invalid conversation.')
  const name = join('.agent','sessions',session)
  const path = checked(cwd,name)
  if (!path) throw Object.assign(new Error('Conversation unavailable.'), {status:404})
  return path
}

function managedFiles(session:string) {
  const files = new Set<string>()
  for (const line of readFileSync(session,'utf8').split('\n')) {
    if (!line.trim()) continue
    const row = JSON.parse(line)
    if (row?.type !== 'custom') continue
    if (row.customType === 'toonflowUserMessage' || row.customType === 'toonflowAttachments') {
      for (const f of row.data?.attachments ?? []) if (typeof f?.path === 'string' && upload.test(f.path)) files.add(f.path)
    }
    if (row.customType === 'toonflowImageAttachment') {
      for (const f of [row.data?.path,row.data?.sourcePath]) if (typeof f === 'string' && image.test(f)) files.add(f)
    }
  }
  return files
}

// Keep shared media, script, canvas and project-memory references. Read each
// surviving source once even if several attachments belong to the same chat.
export function removable(db:Database, id:string, cwd:string, session:string, plan:Plan) {
  const path = chatFolder(cwd,session)
  const files = managedFiles(path)
  for (const f of [...plan.mediaDirs,...plan.assemblyPaths]) if (f.startsWith('assets/') && !f.includes('..')) files.add(f)
  if (!files.size) return []
  const protect = (source:string) => {
    const text = source.replaceAll('\\/', '/').replace(/%2f/gi,'/')
    for (const f of files) if (text.includes(f)) files.delete(f)
  }
  function inspect(directory:string) {
    for (const item of readdirSync(directory,{withFileTypes:true})) {
      if (!files.size) return
      const entry = join(directory,item.name)
      if (entry === path || entry === join(cwd,'.agent','attachments')) continue
      if (files.has(relative(cwd,entry))) continue
      if (item.isSymbolicLink()) throw conflict('Check linked project files before deleting.')
      if (item.isDirectory()) inspect(entry)
      if (item.isFile() && /\.(jsonl?|md|txt|yaml|yml|html|csv)$/i.test(item.name)) protect(readFileSync(entry,'utf8'))
    }
  }
  inspect(cwd)
  // Scope references to this project only. The schema is extended by optional
  // Studio modules, so include their project-scoped tables automatically.
  const tables = db.query<{name:string},[]>("SELECT name FROM sqlite_master WHERE type='table'").all()
  for (const {name} of tables) {
    if (!files.size) break
    if (!/^[a-z_]\w*$/i.test(name)) continue
    const columns = db.query<{name:string},[]>(`PRAGMA table_info("${name}")`).all().map(c=>c.name)
    const owner = columns.includes('project') ? 'project' : columns.includes('project_id') ? 'project_id' : undefined
    if (!owner) continue
    for (const row of db.query<Record<string,unknown>,[string]>(`SELECT * FROM "${name}" WHERE ${owner}=?`).all(id)) {
      if (row.session === session && ['studio_shot_reviews','chat_scripts','studio_series_sources','studio_style_reviews'].includes(name)) continue
      if (name === 'runs' && plan.runIds.includes(String(row.id))) continue
      if (name === 'studio_films' && plan.filmIds.includes(String(row.id))) continue
      protect(JSON.stringify(row))
    }
  }
  for (const f of [...files]) if (image.test(f)) files.add(f+'.image2048v1.json')
  return [...files].filter(f=>checked(cwd,f))
}

// Move files outside the tenant's namespace before committing the existing
// cascade. On process loss the SQLite commit bit determines undo vs. cleanup.
function finish(db:Database, intent:Intent) {
  const {id,cwd,staging,committed} = intent
  if (basename(staging) !== id || basename(dirname(staging)) !== '.fari-deletions') throw conflict('Invalid removal staging area')
  const paths:string[] = JSON.parse(intent.files)
  if (!committed) {
    for (let i = paths.length-1; i >= 0; i--) {
      const from = join(staging,String(i))
      if (!lstatSync(from,{throwIfNoEntry:false})) continue
      const to = join(cwd,paths[i]!)
      if (checked(cwd,paths[i]!) || realpathSync(dirname(to)) !== dirname(to)) throw conflict('Conversation recovery conflict.')
      renameSync(from,to)
    }
  }
  rmSync(staging,{recursive:true,force:true})
  db.query('DELETE FROM cb_session_deletion WHERE id=?').run(id)
}

export function recoverDeletions(db:Database) {
  db.exec('CREATE TABLE IF NOT EXISTS cb_session_deletion(id TEXT PRIMARY KEY,cwd TEXT NOT NULL,staging TEXT NOT NULL,files TEXT NOT NULL,committed INTEGER NOT NULL)')
  // Unlike the short-lived staging journal, a restore barrier survives cleanup.
  // It carries opaque local identifiers and file paths, never message content.
  db.exec('CREATE TABLE IF NOT EXISTS cb_retention_origin(singleton INTEGER PRIMARY KEY CHECK(singleton=1), generation TEXT NOT NULL)')
  db.query('INSERT OR IGNORE INTO cb_retention_origin VALUES(1,?)').run(randomUUID())
  db.exec('CREATE TABLE IF NOT EXISTS cb_deleted_sessions(seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, account TEXT NOT NULL, folder TEXT NOT NULL, files TEXT NOT NULL, deleted_at INTEGER NOT NULL)')
  for (const item of db.query<Intent,[]>('SELECT * FROM cb_session_deletion').all()) finish(db,item)
}

export function deleteConversation(db:Database, root:string, cwd:string, session:string, extras:string[], commit:()=>void) {
  if (dirname(cwd)!==resolve(root) || realpathSync(cwd)!==cwd) throw conflict('Project moved.')
  const id=randomUUID()
  const staging=join(dirname(root),'.fari-deletions',id)
  const paths=[relative(cwd,chatFolder(cwd,session)),...extras]
  const intent={id,cwd,staging,files:JSON.stringify(paths),committed:0}
  db.query('INSERT INTO cb_session_deletion (id,cwd,staging,files,committed) VALUES (?,?,?,?,0)').run(id,cwd,staging,intent.files)
  try {
    mkdirSync(staging,{mode:0o700,recursive:true})
    if (realpathSync(staging)!==staging) throw conflict('Invalid removal staging area')
    paths.forEach((path,i)=>{
      const source=checked(cwd,path)
      if (source) renameSync(source,join(staging,String(i)))
    })
    db.transaction(()=>{
      commit()
      db.query('INSERT INTO cb_deleted_sessions(id,account,folder,files,deleted_at) VALUES(?,?,?,?,?)')
        .run(id,basename(root),basename(cwd),intent.files,Date.now())
      db.query('UPDATE cb_session_deletion SET committed=1 WHERE id=?').run(id)
    })()
    intent.committed=1
  } finally {
    finish(db,intent)
  }
}
