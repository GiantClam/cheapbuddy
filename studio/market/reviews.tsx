import React,{useRef,useState} from 'react'
import {productionReviews,checkProduction} from './ui-api'

export default function Reviews({t,refresh}:{t:(a:string,b:string)=>string,refresh:()=>void}){
 const [page,setPage]=useState<any>()
 const [busy,lock]=useState(false)
 const [message,notify]=useState('')
 const [failure,warn]=useState('')
 const [reason,select]=useState('manual_review')
 const [filter,choose]=useState('pending')
 const attempts=useRef(new Map<string,string>())
 const reasons=[
  ['manual_review',t('人工复核','Manual review')], ['missing_receipt',t('缺少回执','Missing receipt')],
  ['amount_mismatch',t('金额异常','Amount mismatch')], ['late_result',t('迟到结果','Late result')],
  ['refund_check',t('退款核对','Refund check')]
 ]
 const outcomes:Record<string,string>={
  pending:t('原单尚未确认。','Receipt pending.'),unchanged:t('原单无变化。','No change.'),
  updated:t('已按原回执更新。','Updated from receipt.'),conflict:t('记录有冲突，请核对原单。','A conflict requires review.')
 }
 function unavailable(e:Error){
  setPage(undefined)
  warn(e.message==='HTTP 403'||e.message==='HTTP 401'?t('账号或权限已变化，请重新登录。','Access changed. Sign in again.'):
   e.message==='HTTP 409'?t('记录已更新，请重新查询。','Record changed. Refresh the list.'):
   t('暂时无法确认回执，请查询原单。','Receipt unavailable. Check the original request.'))
 }
 async function load(status:string,before?:number){
  lock(true);warn('');notify('');choose(status)
  try{setPage((await productionReviews(status,before)).data)}catch(e){unavailable(e as Error)}finally{lock(false)}
 }
 async function review(row:any){
  const {operationId,userId,revision}=row
  const key=[operationId,userId,revision,reason].join(':')
  const reviewId=attempts.current.get(key)||crypto.randomUUID()
  attempts.current.set(key,reviewId)
  lock(true);warn('');notify('')
  try{
   const {data}=await checkProduction({operationId,userId,revision,reason,reviewId})
   attempts.current.delete(key)
   notify(row.requestId+' · '+outcomes[data.outcome]+' '+(data.duplicate?t('已沿用上次结果。','Previous result reused.'):''))
   setPage({...page,items:page.items.map((entry:any)=>entry===row?data.item:entry)})
   refresh()
  }catch(e){unavailable(e as Error)}finally{lock(false)}
 }
 return <section className="cb-review" aria-busy={busy}>
  <h2>{t('核对原始回执','Check original receipts')}</h2>
  <p>{t('按原请求查证并记录复核人和原因。不会重新提交、扣费或退款。','Logs the operator and reason. This check cannot resubmit, debit or refund.')}</p>
  <div className="controls">
   <button className="adm-btn" disabled={busy} onClick={()=>load('pending')}>{t('查询待核对订单','Find pending orders')}</button>
   <button className="adm-btn" disabled={busy} onClick={()=>load('all')}>{t('查询全部订单','Find all orders')}</button>
   <label>{t('原因','Reason')} <select value={reason} disabled={busy} onChange={e=>select(e.target.value)}>{reasons.map(([id,name])=><option value={id} key={id}>{name}</option>)}</select></label>
  </div>
  {failure&&<p role="alert">{failure}</p>}
  <div role="status">{busy?t('核对中…','Checking…'):message}</div>
  {page?.items.length===0&&<p>{t('没有匹配的制作订单。','No matching production orders.')}</p>}
  {page?.items.map((r:any)=><article key={r.userId+':'+r.operationId}>
   <div><strong>{r.model}</strong> · {r.status} · {r.billing}<br/>{r.requestId}<br/>
   {t('账号 / 分组','Account / group')} {r.userId} / {r.groupId}　{t('预留 / 实扣','Hold / charge')} {'$'+r.amount} / {r.actual==null?'—':'$'+r.actual}
   {r.lastReview&&<div>{t('最近复核','Last review')} #{r.lastReview.operatorId} · {r.lastReview.reason} · {r.lastReview.outcome} · {r.lastReview.at}</div>}</div>
   <button className="adm-btn" disabled={busy} onClick={()=>review(r)}>{t('核对原单','Check receipt')}</button>
  </article>)}
  {page?.nextBefore&&<button className="adm-btn" disabled={busy} onClick={()=>load(filter,page.nextBefore)}>{t('下一页','Next page')}</button>}
 </section>
}
