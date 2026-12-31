import { Database } from 'bun:sqlite'
import { expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, symlinkSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { deleteConversation, recoverDeletions, removable } from './retention'

const own = 'assets/chat/00000000-0000-4000-8000-000000000001.txt'
const shared = 'assets/chat/00000000-0000-4000-8000-000000000002.txt'
const anchor = 'assets/chat/00000000-0000-4000-8000-000000000003.png'
const canvas = 'assets/chat/00000000-0000-4000-8000-000000000004.png'
const cache = '.agent/attachments/'+'a'.repeat(64)+'.png'
const derivative = cache+'.image2048v1.json'
const plan = {mediaDirs:[],assemblyPaths:[],runIds:[],filmIds:[]}
const session = 'a.jsonl'
const relative = '.agent/sessions/a.jsonl'
function setup() {
  mkdirSync(resolve('test-results/entry/recovery'),{recursive:true})
  const dir = mkdtempSync(resolve('test-results/entry/recovery/rollback-'))
  const root = join(dir,'account')
  const cwd = join(root,'fari-project-test')
  const db = new Database(join(dir,'data.db'))
  for (const directory of ['.agent/sessions','.agent/attachments','assets/chat']) mkdirSync(join(cwd,directory), {recursive:true})
  for (const file of [own,shared,anchor,canvas,cache,derivative]) writeFileSync(join(cwd,file),'sample')
  const row = (paths:string[])=>JSON.stringify({type:'custom',customType:'toonflowUserMessage',data:{attachments:paths.map(path=>({path}))}})
  writeFileSync(join(cwd,relative),row([own,shared,anchor,canvas,'../../outside'])+'\n'+JSON.stringify({type:'custom',customType:'toonflowImageAttachment',data:{path:cache}}))
  writeFileSync(join(cwd,'.agent/sessions/b.jsonl'),row([shared]))
  writeFileSync(join(cwd,'canvas.json'),JSON.stringify({src:canvas}))
  db.exec('CREATE TABLE anchors (project TEXT, path TEXT); CREATE TABLE counter (id INTEGER)')
  db.query('INSERT INTO anchors VALUES(?,?)').run('project',anchor)
  recoverDeletions(db)
  return {dir,root,cwd,db,dispose(){db.close();rmSync(dir,{recursive:true,force:true})}}
}
test('preview, cancellation, retained chat, anchor, graph and cache scope',()=>{
  const {db,root,cwd,dispose}=setup()
  try {
    const extras=removable(db,'project',cwd,session,plan)
    expect(extras.sort()).toEqual([cache,derivative,own].sort())
    expect(readFileSync(join(cwd,own),'utf8')).toBe('sample')
    deleteConversation(db,root,cwd,session,extras,()=>{})
    for(const f of [relative,own,cache,derivative])expect(existsSync(join(cwd,f))).toBe(false)
    for(const f of [shared,anchor,canvas])expect(existsSync(join(cwd,f))).toBe(true)
    expect(()=>removable(db,'project',cwd,session,plan)).toThrow('Conversation unavailable')
  }finally{dispose()}
})
test('keep works, or reject a linked file without touching it',()=>{
  const {db,root,cwd,dispose}=setup()
  try {
    const link=join(cwd,'assets','other')
    symlinkSync(join(cwd,own),link)
    expect(()=>removable(db,'project',cwd,session,plan)).toThrow('linked project files')
    deleteConversation(db,root,cwd,session,[],()=>{})
    expect(readFileSync(link,'utf8')).toBe('sample')
  }finally{dispose()}
})
test('SQL error restores files and rolls back deletion',()=>{
  const {db,root,cwd,dispose}=setup()
  try {
    expect(()=>deleteConversation(db,root,cwd,session,[own],()=>{
      db.exec('INSERT INTO counter VALUES(10)')
      throw Error('Simulated transaction failure')
    })).toThrow('Simulated transaction failure')
    expect(existsSync(join(cwd,relative))).toBe(true)
    expect(existsSync(join(cwd,own))).toBe(true)
    expect(db.query('SELECT * FROM counter').all()).toHaveLength(0)
    expect(db.query('SELECT * FROM cb_deleted_sessions').all()).toHaveLength(0)
  }finally{dispose()}
})
for(const committed of [false,true]) test('recover after worker exits, committed='+committed,()=>{
  const {db,dir,cwd,dispose}=setup()
  try {
    // Abort a separate worker immediately before or after the real transaction commits.
    const child=spawnSync(process.execPath,['-e',[
      'import {Database} from "bun:sqlite"; import {deleteConversation} from "./studio/checks/retention.ts";',
      'const db=new Database('+JSON.stringify(join(dir,'data.db'))+');',
      'const original=db.transaction.bind(db);',
      'db.transaction=fn=>()=>{const commit=original(fn); commit(); process.exit(43)};',
      'deleteConversation(db,'+[join(dir,'account'),cwd,session,[own]].map(x=>JSON.stringify(x)).join(',')+',()=>{',
      'db.exec("INSERT INTO counter VALUES(10)");',
      committed ? '' : 'process.exit(42);',
      '});',
    ].join('\n')],{encoding:'utf8'})
    expect(child.status,child.stderr).toBe(committed ? 43 : 42)
    expect(existsSync(join(cwd,relative))).toBe(false)
    recoverDeletions(db)
    recoverDeletions(db)
    expect(existsSync(join(cwd,relative))).toBe(!committed)
    expect(existsSync(join(cwd,own))).toBe(!committed)
    expect(db.query('SELECT * FROM counter').all()).toHaveLength(committed ? 1 : 0)
    expect(db.query('SELECT * FROM cb_session_deletion').all()).toHaveLength(0)
    expect(db.query('SELECT * FROM cb_deleted_sessions').all()).toHaveLength(committed ? 1 : 0)
  }finally{dispose()}
})
