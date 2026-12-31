import React,{useState,useEffect,useRef} from 'react'
import Models from '@/app/(admin)/model-center/page'
import Providers from '@/app/(admin)/providers/page'
import Tasks from '@/app/(admin)/tasks/page'
import Usage from '@/app/(admin)/studio-analytics/page'
import Safety from '@/app/(admin)/image-safety/page'
import Audit from '@/app/(admin)/audit/page'
import {reconciliation} from './ui-api'
import Reviews from './reviews'
import Controls from './controls'
const en=(new URLSearchParams(location.search).get('lang') || navigator.language).startsWith('en')
const t=(zh:string,english:string)=>en?english:zh
const sections=[
 ['model-center',t('模型与价格','Model center'),Models],
 ['providers',t('供应商','Providers'),Providers],
 ['tasks',t('任务','Tasks'),Tasks],
 ['studio-analytics',t('用量','Usage'),Usage],
 ['image-safety',t('内容审核','Safety'),Safety],
 ['audit',t('审计','Audit'),Audit],
 ['receipts',t('制作回执','Receipts'),Finance],
 ['exceptions',t('异常订单与恢复','Recovery'),Finance],
 ['reconcile',t('分录核对','Reconciliation'),Finance],
 ...(__MARKET_REFERENCE__||__MARKET_PRETHEME__ ? [] : [['controls',t('运行控制','Studio controls'),Controls] as const]),
] as const
const selected=new URLSearchParams(location.search).get('view')
const [view,title,Page]=sections.find(([key])=>key===selected)??sections[0]
export default function Operations(){
 return <div className="cbops">
 {!__MARKET_REFERENCE__&&<><nav aria-label="Operations">{sections.map(([key,label])=><a key={key} href={'?view='+key+'&lang='+(en?'en':'zh-CN')} aria-current={key===view?'page':undefined}>{label}</a>)}</nav>
 <p className="scope">{t('本机模型策略可收窄已授权的分组目录。价格记录只用于本地核对，实际制作费由本站报价决定。云端审核与真实收付未连接。','Local policy can restrict the authorized catalog. Site quotes determine production fees. Cloud moderation and live payments are disconnected.')}</p></>}
 <Page/>
 </div>
}
// Preserve fractional quota units. In particular, a positive micro-dollar
// receipt must never look like an order that was released for zero.
const usd=(value:number|null)=>value==null?'—':'$'+(Number(value.toFixed(4))===value?value.toFixed(4):String(value))
function Finance(){
 const [data,set]=useState<any>()
 const [error,fail]=useState('')
 const sequence=useRef(0)
 const refresh=()=>{
   const ticket=++sequence.current
   fail('');set(undefined)
   reconciliation().then(r=>{if(ticket===sequence.current)set(r.data)}).catch(()=>{
     if(ticket===sequence.current)fail(t('无法核对最新回执，请确认权限后刷新。','Could not verify current receipts. Check your access and refresh.'))
   })
 }
 useEffect(()=>{refresh();return ()=>{sequence.current++}},[])
 const bridge=data?.bridge
 const rows=bridge?.receipts?.filter((row:any)=>view==='receipts'||row.check!=='recorded')??[]
 return <section className="finance">
 <header><h1>{title}</h1><button className="adm-btn" onClick={refresh}>{t('刷新','Refresh')}</button></header>
 {!__MARKET_REFERENCE__&&!__MARKET_PRETHEME__&&view==='exceptions'&&<Reviews t={t} refresh={refresh}/>}
 {error&&<p role="alert">{error}</p>}
 {!data&&!error&&<p>{t('核对中','Checking')}</p>}
 {data&&(view==='reconcile'?<>
 {(data.unconfirmed_messages>0||data.unmatched_messages>0)&&<p role="alert">{t('尚待确认的交付记录','Unconfirmed handoffs')} {data.unconfirmed_messages} · {t('无法匹配原订单，需人工核查','Unmatched orders, review required')} {data.unmatched_messages}</p>}
 <div className="totals">
 {[[t('待核对交付','Pending deliveries'),data.delivery_pending.length],[t('待审核争议','Open disputes'),data.open_disputes],[t('提现复核中','Payouts in review'),data.payouts_pending],[t('缺少匹配回执','Mismatched payouts'),data.missing_receipts]].map(([label,n])=><div key={label}>{label}<strong>{n}</strong></div>)}
 </div>
 <p>{t('仅对照市场分录和隔离回执。已提交的交付标记每 30 秒重试，最多列出最早的 101 笔待处理记录。','Market entries are checked against simulated receipts. Pending delivery markers retry every 30 seconds. At most 101 pending entries are listed.')}</p>
 {data.delivery_pending.map((r:any)=><p key={r.order_id}>#{r.order_id} · {t('尝试次数','Attempts')} {r.attempts}</p>)}
 </>:<>
 <p>{t('仅核对本机桥接服务最近 200 条制作请求。待定项由原任务按原请求号继续查证，禁止再次提交或手动补扣。','Read-only view of up to 200 recent local production requests. Resolve pending receipts through the original request. Do not resubmit or debit manually.')}</p>
 {bridge?.state!=='available'?<p role="alert">{t('未接通本地制作回执库，无法核对。','The local receipt store is unavailable.')}</p>:
 rows.length===0?<p>{t('当前筛选下没有记录。','No matching records.')}</p>:
 <div className="tablewrap" role="region" aria-label={title} tabIndex={0}><table className="adm-table"><thead><tr>{[t('请求与模型','Request / model'),t('状态','Status'),t('预留','Hold'),t('核销','Final'),t('账户 / 组','Owner / group'),t('回执和流水','Receipt / transaction')].map(k=><th key={k}>{k}</th>)}</tr></thead>
 <tbody>{rows.map((r:any,i:number)=><tr key={i}><td><strong>{r.model}</strong><br/>{r.request}<br/>{r.time}{r.marketOrder&&<><br/>{t('技能订单','Skill order')} #{r.marketOrder}</>}</td><td>{r.status}<br/>{r.billing}<br/><strong>{r.check}</strong></td><td>{usd(r.hold)}</td><td>{usd(r.actual)}</td><td>{r.owner} / {r.group}</td><td>{r.reservation||'—'}<br/>{r.transaction||'—'}</td></tr>)}</tbody></table></div>}
 </>)}
 </section>
}
