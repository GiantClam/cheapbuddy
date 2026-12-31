// Server-only reconciliation. The existing Relay owns reservations and all
// money movements. An operator may re-read a receipt but cannot set a price,
// change an owner, dispatch again, or instruct a wallet to capture or refund.
import {check} from './account.mjs'

const uuid=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/
const reasons=['missing_receipt','amount_mismatch','late_result','refund_check','manual_review']
const integer=n=>Number.isSafeInteger(n) && n>0
const final=state=>state==='settled'||state==='released'
const safeFields=['requestId','quoteId','groupId','keyId','source','model','unit','count','rate',
  'quota','quotaPerUSD','amount','actual','status','billing','reservationId','transactionId','createdAt']
function subset(input,keys) {
  check(input && !Array.isArray(input) && typeof input==='object' && Object.keys(input).every(k=>keys.includes(k)))
}
function itemOf(row) {
  const data=JSON.parse(row.data)
  const result={userId:row.owner,operationId:row.id,revision:row.version}
  for(const key of safeFields)if(data[key]!=null)result[key]=data[key]
  return result
}
export function productionReviews(db,readReceipt,applyReceipt,options) {
  // No prompts, attachments or credentials are copied into these records.
  db.exec(`CREATE TABLE IF NOT EXISTS production_reviews (
    id TEXT PRIMARY KEY, operator INTEGER NOT NULL, owner INTEGER NOT NULL, operation TEXT NOT NULL,
    revision INTEGER NOT NULL, reason TEXT NOT NULL, at TEXT NOT NULL, prior TEXT NOT NULL,
    outcome TEXT, completed TEXT, result TEXT);
    CREATE INDEX IF NOT EXISTS production_reviews_by_task ON production_reviews(owner,operation);
    CREATE INDEX IF NOT EXISTS operation_quote ON operations(owner,json_extract(data,'$.quoteId'));`)
  const now=()=>new Date((options.now??Date.now)()).toISOString()
  const byId=db.prepare('SELECT * FROM production_reviews WHERE id=?')
  const task=db.prepare('SELECT * FROM operations WHERE owner=? AND id=?')
  const counts=db.prepare('SELECT count(*) AS n FROM production_reviews WHERE owner=? AND operation=?')
  const last=db.prepare(`SELECT id AS reviewId, operator AS operatorId, reason, COALESCE(outcome,'pending') AS outcome, at
    FROM production_reviews WHERE owner=? AND operation=? ORDER BY rowid DESC LIMIT 1`)
  const create=db.prepare(`INSERT OR IGNORE INTO production_reviews(id,operator,owner,operation,revision,reason,at,prior)
    VALUES (?,?,?,?,?,?,?,?)`)
  const update=db.prepare('UPDATE operations SET version=version+1,data=? WHERE owner=? AND id=? AND version=?')
  const complete=db.prepare('UPDATE production_reviews SET outcome=?,completed=?,result=? WHERE id=? AND outcome IS NULL')
  function item(row) {
    const result=itemOf(row)
    result.reviewCount=counts.get(row.owner,row.id).n
    if(result.reviewCount)result.lastReview={...last.get(row.owner,row.id)}
    return result
  }
  function list(_actor,params={}) {
    subset(params,['limit','before','status'])
    const {limit=30,before=Number.MAX_SAFE_INTEGER,status='pending'}=params
    check(integer(limit) && limit<=100 && integer(before) && ['pending','all'].includes(status))
    const rows=db.prepare(`SELECT rowid AS cursor,* FROM operations o
      WHERE rowid < ? AND (?='all' OR json_extract(data,'$.billing') NOT IN ('settled','released')
        OR json_extract(data,'$.status') IN ('unknown','partial')
        OR (SELECT COALESCE(outcome,'pending') FROM production_reviews r
             WHERE r.owner=o.owner AND r.operation=o.id ORDER BY rowid DESC LIMIT 1) IN ('pending','conflict'))
      ORDER BY rowid DESC LIMIT ?`).all(before,status,limit+1)
    return {items:rows.slice(0,limit).map(item),nextBefore:rows.length>limit?rows[limit-1].cursor:null}
  }
  async function reconcile(actor,params) {
    subset(params,['userId','operationId','revision','reviewId','reason'])
    const {userId,operationId,revision,reviewId,reason}=params
    check(integer(userId)&&integer(revision)&&uuid.test(operationId)&&uuid.test(reviewId)&&reasons.includes(reason))
    check(typeof options.billingReceipt==='function',503,'RECEIPT_SERVICE_REQUIRED')
    const previous=task.get(userId,operationId)
    check(previous,404,'TASK_UNKNOWN')
    function replay(old) {
      check(old.operator===actor.userId && old.owner===userId && old.operation===operationId &&
        old.revision===revision && old.reason===reason,409,'IDEMPOTENCY_CONFLICT')
      return {item:item(task.get(userId,operationId)),reviewId,outcome:old.outcome??'pending',duplicate:true}
    }
    const old=byId.get(reviewId)
    if(old)return replay(old)
    check(previous.version===revision,409,'REVIEW_STALE')
    const before=itemOf(previous)
    if(!create.run(reviewId,actor.userId,userId,operationId,revision,reason,now(),JSON.stringify(before)).changes)
      return replay(byId.get(reviewId))
    const candidate=JSON.parse(previous.data)
    let outcome='pending', failure=false
    try {
      const row=await readReceipt(userId,candidate)
      if(row) {
        check(row.reservationId===candidate.requestId,502,'INVALID_RECEIPT')
        applyReceipt(candidate,row)
        if(final(before.billing)){
          outcome=before.billing===row.status && before.actual===candidate.actual &&
            (!before.transactionId || before.transactionId===row.transactionId) ? 'unchanged':'conflict'
        }else if(['release_pending','capture_pending'].includes(before.billing) &&
          (final(row.status) || ['release_pending','capture_pending'].includes(row.status)) &&
          row.status!==before.billing && !final(candidate.billing))outcome='conflict'
        else if(JSON.stringify(candidate)!==previous.data)outcome='updated'
      }
    } catch(error) {
      if(error?.code==='INVALID_RECEIPT')outcome='conflict'
      else failure=true
    }
    db.exec('BEGIN IMMEDIATE')
    try {
      if(task.get(userId,operationId).version!==revision)outcome='conflict'
      else if(outcome==='updated')check(update.run(JSON.stringify(candidate),userId,operationId,revision).changes,
        409,'REVIEW_STALE')
      // A conflicting or late receipt remains evidence only. Never change a
      // terminal amount, replace a previous decision or accept an operator sum.
      const result=itemOf(task.get(userId,operationId))
      check(complete.run(outcome,now(),JSON.stringify(result),reviewId).changes,409,'REVIEW_STALE')
      db.exec('COMMIT')
    } catch(error) {
      db.exec('ROLLBACK')
      throw error
    }
    check(!failure,503,'RECEIPT_UNAVAILABLE')
    return {item:item(task.get(userId,operationId)),reviewId,outcome,duplicate:false}
  }
  return {list,reconcile}
}
