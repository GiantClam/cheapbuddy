import {workflow} from './workflow.mjs'
import {DatabaseSync} from 'node:sqlite'
import {mkdirSync,readFileSync} from 'node:fs'
import {join} from 'node:path'
import {check, imageModel, videoModel} from '../bridge/account.mjs'
import {inspectMedia,limits} from '../bridge/reference-validation.mjs'
import {randomUUID} from 'node:crypto'

export function eligibility(row) {
  const {image,video}=row.models||{}
  const missing=[!imageModel(image)&&image,!videoModel(video)&&video].filter(Boolean)
  // A price for one stage never authorizes a whole chain. No Fari recipe is
  // currently equivalent to an approved, executable CheapBuddy production.
  return {enabled:false,missing,reason:missing.length?'RATE_UNAVAILABLE':'WORKFLOW_UNAVAILABLE'}
}
export function uploadSlots(row){
  const params=typeof row.default_params==='string'?JSON.parse(row.default_params||'{}'):row.default_params
  const recipe=params?.replication
  if(recipe?.enabled) {
    if(![1,2,3].includes(Number(recipe.version))||Number(recipe.version)===3&&recipe.independent_first_frame===false)return []
    return (recipe.inputs||[]).map(item=>item.slot_index)
  }
  const inputs=params?.workflow?.nodes?.filter(n=>n.kind==='input')
  if(inputs?.length)return inputs.map((_,i)=>i+1)
  return (row.structure?.character_slots||[]).map(s=>s.slot_index)
}
export function openRemixStore(dir,folder){
  const rows=JSON.parse(readFileSync(join(folder,'catalog.json'),'utf8'))
  const byId=new Map(rows.map(row=>[row.id,row])),bySlug=new Map(rows.map(row=>[row.slug,row]))
  check(rows.length===byId.size&&rows.length===bySlug.size&&rows.length>0,503,'CATALOG_INVALID')
  for(const row of rows) {
    const slots=uploadSlots(row)
    check(Number.isSafeInteger(row.id)&&row.id>0&&/^[\w-]+$/.test(row.slug)&&slots.length>=1&&slots.length<=3&&
      new Set(slots).size===slots.length&&slots.every(n=>Number.isSafeInteger(n)&&n>0),503,'BAD_TEMPLATE')
  }
  const get=key=>{
    const row=byId.get(Number(key))||bySlug.get(key)
    check(row,404,'TEMPLATE_MISSING')
    return row
  }
  if(dir!==':memory:')mkdirSync(dir,{recursive:true,mode:0o700})
  const db=new DatabaseSync(dir===':memory:'?dir:join(dir,'remix.sqlite'))
  db.exec(`
    PRAGMA busy_timeout=3000;
    PRAGMA secure_delete=ON;
    CREATE TABLE IF NOT EXISTS permissions(owner INTEGER PRIMARY KEY,version TEXT);
    CREATE TABLE IF NOT EXISTS photos(owner INTEGER,template INTEGER,slot INTEGER,id TEXT UNIQUE,
      mime TEXT,bytes BLOB, PRIMARY KEY(owner,template,slot));
    CREATE TABLE IF NOT EXISTS works(id INTEGER PRIMARY KEY AUTOINCREMENT,owner INTEGER,template INTEGER,
      status TEXT,created TEXT,output BLOB,token TEXT UNIQUE,fixture INTEGER DEFAULT 0);
    CREATE INDEX IF NOT EXISTS by_owner ON works(owner,id);
    CREATE TABLE IF NOT EXISTS member_reports(id INTEGER PRIMARY KEY,owner INTEGER,request TEXT,work INTEGER,
      template INTEGER,reason TEXT,details TEXT,created INTEGER,UNIQUE(owner,request));
    CREATE TABLE IF NOT EXISTS reports(id INTEGER PRIMARY KEY,work INTEGER,reason TEXT,details TEXT,created INTEGER);
  `)
  const sql=q=>db.prepare(q)
  const consent=owner=>({accepted:!!sql('SELECT 1 FROM permissions WHERE owner=? AND version=?').get(owner,'local-photo-v1'),version:'local-photo-v1'})
  function accept(owner,body){
    check(body?.accepted===true&&body.version==='local-photo-v1',409,'CONSENT_VERSION')
    sql('INSERT OR REPLACE INTO permissions VALUES(?,?)').run(owner,body.version)
    return consent(owner)
  }
  function draft(owner,template){
    get(template)
    return sql('SELECT slot,id FROM photos WHERE owner=? AND template=? ORDER BY slot').all(owner,template)
      .map(({slot,id})=>({slot,url:'/chat/remix/api/photos/'+id}))
  }
  async function upload(owner,template,slot,bytes,mime){
    check(consent(owner).accepted,403,'CONSENT_REQUIRED')
    check(uploadSlots(get(template)).includes(slot),422,'INVALID_SLOT')
    check(limits.image.types.includes(mime)&&bytes.length>0&&bytes.length<=limits.image.bytes,415,'IMAGE_REQUIRED')
    await inspectMedia(bytes,mime)
    runs.locked(owner,template)
    const id=randomUUID()
    sql('INSERT OR REPLACE INTO photos VALUES(?,?,?,?,?,?)').run(owner,template,slot,id,mime,bytes)
    return {url:'/chat/remix/api/photos/'+id}
  }
  function photo(owner,id){
    const data=sql('SELECT mime,bytes FROM photos WHERE owner=? AND id=?').get(owner,id)
    check(data,404,'PHOTO_MISSING')
    return data
  }
  function clear(owner,template){
    runs.locked(owner,template)
    sql('DELETE FROM photos WHERE owner=? AND template=?').run(owner,template)
  }
  function authorizeOrder(owner,id) {
    const row=get(id),current=draft(owner,id)
    check(uploadSlots(row).every(n=>current.some(p=>p.slot===n)),422,'MISSING_PHOTOS')
    const policy=eligibility(row)
    check(policy.enabled,422,policy.reason)
    check(false,503,'WORKFLOW_UNAVAILABLE')
  }
  function work(row){
    check(row,404,'WORK_MISSING')
    const t=get(row.template)
    return {id:row.id,remix:runs.work(row.owner,row.id),template_id:t.id,status:row.status,created_at:row.created,template_name:t.name,
      template_localized_names:t.localized_names,cover_url:t.preview_url,fixture:!!row.fixture,
      output_url:row.status==='completed'?'/chat/remix/api/tasks/'+row.id+'/output.mp4':undefined,
      params:JSON.stringify(row.token?{share_token:row.token}:{})}
  }
  const cols='id,owner,template,status,created,token,fixture'
  function task(owner,id){
    return work(sql('SELECT '+cols+' FROM works WHERE id=? AND owner=?').get(id,owner))
  }
  function history(owner,limit,offset){
    const data=sql('SELECT '+cols+' FROM works WHERE owner=? ORDER BY id DESC LIMIT ? OFFSET ?').all(owner,limit,offset)
    return {success:true,data:data.map(work),total:sql('SELECT count(*) n FROM works WHERE owner=?').get(owner).n}
  }
  function remove(owner,id){
    db.exec('BEGIN IMMEDIATE')
    try{
      const run=runs.work(owner,id)
      check(!['submitted','unknown'].includes(run?.status),409,'RUN_ACTIVE')
      check(sql('DELETE FROM works WHERE id=? AND owner=?').run(id,owner).changes,404,'WORK_MISSING')
      runs.remove(owner,id)
      db.exec('COMMIT')
    }catch(error){db.exec('ROLLBACK');throw error}
  }
  function output(owner,id){
    const row=sql("SELECT output FROM works WHERE owner=? AND id=? AND status='completed'").get(owner,id)
    check(row?.output,404,'WORK_MISSING')
    return row.output
  }
  // Only trusted delivery code and isolated test setup can insert completed work.
  function deliver(owner,template,bytes,status='completed',fixture=false){
    get(template)
    check(['completed','failed','pending','cancelled','processing'].includes(status)&&
      (status==='completed'?bytes?.length>0:bytes===null),422,'INVALID_DELIVERY')
    return sql('INSERT INTO works(owner,template,status,created,output,fixture) VALUES (?,?,?,?,?,?)')
      .run(owner,template,status,new Date().toISOString(),bytes,Number(fixture)).lastInsertRowid
  }
  function share(owner,id){
    check(task(owner,id).status==='completed',409,'NOT_FINISHED')
    const {token}=sql("UPDATE works SET token=coalesce(token,?) WHERE owner=? AND id=? AND output IS NOT NULL RETURNING token")
      .get(randomUUID().replaceAll('-',''),owner,id)
    return {token}
  }
  function revoke(owner,id){
    check(sql('UPDATE works SET token=NULL WHERE owner=? AND id=?').run(owner,id).changes,404,'WORK_MISSING')
  }
  function ownsShare(owner,token){
    return !!sql("SELECT 1 FROM works WHERE owner=? AND token=? AND status='completed'").get(owner,token)
  }
  function publicWork(token,video=false){
    const row=sql("SELECT "+(video?'output':'template')+" FROM works WHERE token=? AND status='completed' AND output IS NOT NULL").get(token)
    check(row,404,'SHARE_EXPIRED')
    if(video)return row.output
    const t=get(row.template)
    return {title:t.name,localized_titles:t.localized_names,poster_url:t.preview_url,video_url:'/chat/remix/api/share/'+token+'/output'}
  }
  function validReport(reason,details){
    check(['sexual','child_safety','violence','privacy','other'].includes(reason)&&typeof details==='string'&&details.length<=2000,400,'INVALID_REPORT')
  }
  function memberReport(owner,body){
    const {reason,details='',client_report_id:key,task_id:id=null,template_id:template=null}=body||{}
    validReport(reason,details)
    check(typeof key==='string'&&/^[\w-]{8,100}$/.test(key)&&(id===null)!==(template===null)&&
      Number.isSafeInteger(id??template)&&(id??template)>0,400,'INVALID_REPORT')
    if(id)task(owner,id)
    else get(template)
    const prior=sql('SELECT id,work,template FROM member_reports WHERE owner=? AND request=?').get(owner,key)
    if(prior){
      check(prior.work===id&&prior.template===template,409,'REPORT_CONFLICT')
      return {id:prior.id}
    }
    check(sql('SELECT count(*) n FROM member_reports WHERE owner=? AND created>?').get(owner,Date.now()-60000).n<10,429,'RATE_LIMIT')
    return {id:sql('INSERT INTO member_reports(owner,request,work,template,reason,details,created) VALUES (?,?,?,?,?,?,?)')
      .run(owner,key,id,template,reason,details.trim(),Date.now()).lastInsertRowid}
  }
  function report(token,body){
    const {reason,details=''}=body||{}
    const item=sql("SELECT id FROM works WHERE token=? AND status='completed'").get(token)
    check(item,404,'SHARE_EXPIRED')
    validReport(reason,details)
    check(sql('SELECT count(*) n FROM reports WHERE work=? AND created>?').get(item.id,Date.now()-60000).n<10,429,'RATE_LIMIT')
    return {id:sql('INSERT INTO reports(work,reason,details,created) VALUES (?,?,?,?)').run(item.id,reason,details.trim(),Date.now()).lastInsertRowid}
  }
  const runs=workflow(db,folder,{draft,photo,consent,deliver})
  return {runs,share,revoke,ownsShare,publicWork,report,memberReport,rows,get,consent,accept,draft,upload,photo,clear,authorizeOrder,history,task,remove,output,deliver,close:()=>db.close()}
}
