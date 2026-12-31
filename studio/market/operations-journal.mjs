// Byte and field limits keep prompts, uploaded assets, billing credentials,
// private model configs and raw provider payloads out of the operator view.
import {join,isAbsolute} from 'node:path'
import {lstatSync,realpathSync} from 'node:fs'
const identifier=x=>typeof x==='string'&&/^[A-Za-z0-9_.:/-]{1,192}$/.test(x)?x:null
const positive=x=>Number.isSafeInteger(x)&&x>0?x:null
const money=x=>Number.isFinite(x)&&x>=0?x:null
function prices(input){
  if(!Array.isArray(input))return []
  return input.filter(row=>row?.enabled!==false&&identifier(row?.id)&&positive(row.groupId)).map(row=>({
    groupId:row.groupId, model:row.id, input:money(row.inputPerMillion), output:money(row.outputPerMillion),
    protocol:['chat','messages','responses'].includes(row.protocol)?row.protocol:null,
  }))
}
function visible(row){
  const data=JSON.parse(row.data)
  const hold=money(data.amount), actual=money(data.actual), request=identifier(data.requestId)
  const billing=['pending','settled','released','capture_pending','release_pending','pending_reconciliation'].includes(data.billing)?data.billing:'unknown'
  const status=['unknown','failed','completed','succeeded','pending','cancelled','running','submitted','queued'].includes(data.status)?data.status:'unknown'
  const problem=!request || hold===null || (data.reservationId!=null&&data.reservationId!==request) ||
    (actual!==null&&actual>hold) || (billing==='released'&&actual!==0) || (billing==='settled'&&actual===null)
  const marketOrder=data.source==='market'&&typeof data.marketOrder==='string'&&/^[1-9]\d{0,18}$/.test(data.marketOrder)?data.marketOrder:null
  return {request,marketOrder,owner:positive(row.owner),group:positive(data.groupId),model:identifier(data.model),hold,actual,billing,status,
    reservation:identifier(data.reservationId),transaction:identifier(data.transactionId),version:positive(row.version),
    time:typeof data.createdAt==='string'&&Number.isFinite(Date.parse(data.createdAt))?new Date(data.createdAt).toISOString():null,
    check:problem?'mismatch':!['settled','released'].includes(billing)||status==='unknown'?'pending':'recorded'}
}
export async function operatorJournal({dir,routes}={}){
  const quotes=prices(routes)
  let db
  try {
    if(!dir||!isAbsolute(dir))throw Error()
    const file=join(dir,'bridge','receipts.sqlite')
    const parent=lstatSync(join(dir,'bridge'))
    if(!parent.isDirectory()||(parent.mode&0o077)||!lstatSync(file).isFile()||realpathSync(file)!==file)throw Error()
    const {DatabaseSync}=await import('node:sqlite')
    db=new DatabaseSync(file,{readOnly:true,allowExtension:false})
    db.exec('PRAGMA query_only=ON;PRAGMA trusted_schema=OFF;PRAGMA busy_timeout=500;')
    const records=db.prepare('SELECT owner, version, data FROM operations ORDER BY rowid DESC LIMIT 201').all()
    return {quotes,receipts:records.slice(0,200).map(visible),more:records.length>200,state:'available'}
  }catch{return {quotes,state:'unavailable'}}
  finally{db?.close()}
}
