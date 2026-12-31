import React,{useEffect,useState,useRef} from 'react'
import {applyControl,controlAudit} from './ui-api'

type Entry={revision:number,action:string,actor:number,group_id:number,subject:number,feedback:string,reason:string,created_at:string}
type Case={feedback:string,stage:string,modality:string,decision:string,created_at:string,result:string}
type Snapshot={paused:boolean,changes:Entry[] | null,feedback:Case[] | null,revision:number}
type Request={action:string,subject?:number,group_id?:number,feedback?:string,reason:string}

export default function Controls(){
 const en=(new URLSearchParams(location.search).get('lang')||navigator.language).startsWith('en')
 const t=(zh:string,english:string)=>en?english:zh
 const [data,set]=useState<Snapshot>(),[busy,lock]=useState(false)
 const [subject,person]=useState(''),[group,choose]=useState('')
 const [message,notify]=useState(''),[error,warn]=useState(''),[next,ask]=useState<Request>()
 const [tab,select]=useState('access')
 const [reason,reasonFor]=useState('authorization')
 const dialog=useRef<HTMLDialogElement>(null)
 useEffect(()=>{
   if(!next||!dialog.current)return
   const modal=dialog.current
   modal.showModal()
   return ()=>modal.close()
 },[next])
 const terms:Record<string,string>={
   access:t('账号与分组','Accounts'), queue:t('排空与恢复','Drain and resume'),feedback:t('审核反馈','Feedback'),history:t('操作记录','Activity'),
   revoke:t('撤销授权','Revoke access'),restore:t('恢复授权','Restore access'),drain:t('暂停新任务','Pause new work'),resume:t('恢复新任务','Resume new work'),
   recheck:t('标记待复查','Request another review'),confirmed:t('确认审核结果','Confirm review'),pending:t('待确认','Pending'),
   authorization:t('授权变更','Access change'),recovery:t('故障恢复','Recovery'),incident:t('运行异常','Incident'),content_policy:t('内容规则','Content policy'),false_positive:t('可能误判','Possible false positive'),
   input:t('输入','Input'),output:t('输出','Output'),blocked:t('已拦截','Blocked'),unavailable:t('审核不可用','Unavailable')
 }
 function fail(e:any){
   notify('')
   warn(e.message==='CONTROL_VERSION_CONFLICT'?t('另一位运营人员刚刚提交了变更，请刷新后核对。','Another operator made a change. Refresh before trying again.'):
    t('无法核实操作结果，请刷新查证。','Unable to confirm the operation. Refresh to verify.'))
 }
 async function reload(){
   lock(true);warn('');ask(undefined)
   try{set((await controlAudit()).data)}catch(e){set(undefined);fail(e)}finally{lock(false)}
 }
 useEffect(()=>{void reload()},[])
 const scope=next?.feedback?.slice(0,12) || (next?.subject ? '#'+next.subject+' / '+next.group_id:t('所有分组','All groups'))
 const changes=data?.changes||[]
 const paused=data?.paused??(changes.find(row=>['drain','resume'].includes(row.action))?.action==='drain')
 const valid=/^[1-9]\d{0,14}$/.test(subject)&&/^[1-9]\d{0,14}$/.test(group)
 async function submit(){
    if(!next||!data||busy)return
    lock(true);warn('');notify('')
    try{
      const result=await applyControl({...next,revision:data.revision})
      notify(terms[next.action]+' · '+scope+' · v'+result.data.revision)
      await reload()
    }catch(e){ask(undefined);fail(e)}finally{lock(false)}
 }
 return <section className="finance cb-controls">
   <header><h1>{t('运行控制','Studio controls')}</h1><button disabled={busy} className="adm-btn" onClick={reload}>{t('刷新','Refresh')}</button></header>
   <p>{t('只有本机配置的运营人员可以更改。权限限制在模型目录、询价和派单时重新检查，已结算的回执保持不变。','Only configured operators can make changes. Access is checked on discovery, quotes and dispatch. Settled receipts are preserved.')}</p>
   <div className="control-tabs">{['access','queue','feedback','history'].map(k=><button key={k} aria-pressed={tab===k} data-tab={k} onClick={()=>{select(k);ask(undefined);notify('');warn('')}}>{terms[k]}</button>)}</div>
   <div role="status">{message}</div>{error&&<p role="alert">{error}</p>}
   {data&&<div className="cb-review">
    <header><h2>{terms[tab]}</h2><code>v{data.revision}</code></header>
    {tab==='access'&&<>
      <p>{t('仅改变指定账号在指定分组的使用限制。恢复后仍需有效的本站分组和密钥。','Changes affect only this account and group. Restoring access still requires a valid site group and key.')}</p>
      <div className="controls">
       <label>{t('账号编号','Account ID')}<input inputMode="numeric" maxLength={15} value={subject} onChange={e=>person(e.target.value)} /></label>
       <label>{t('分组编号','Group ID')}<input inputMode="numeric" maxLength={15} value={group} onChange={e=>choose(e.target.value)} /></label>
       <label>{t('原因','Reason')}<select value={reason} onChange={e=>reasonFor(e.target.value)}>{['authorization','incident','recovery'].map(k=><option key={k} value={k}>{terms[k]}</option>)}</select></label>
       {['revoke','restore'].map(action=><button data-action={action} disabled={!valid||busy} className="adm-btn" key={action} onClick={()=>ask({action,subject:+subject,group_id:+group,reason})}>{terms[action]}</button>)}
      </div>
    </>}
    {tab==='queue'&&<>
      <p>{paused?t('已暂停接收新任务，可继续核对原单。','New work is paused. Existing receipts can still be reviewed.'):t('正在接收请求。暂停后会拒绝新任务，已提交的任务仍须核对原请求。','Accepting requests. A pause rejects new work without cancelling existing tasks.')}</p>
      <button data-action="toggle" className="adm-btn" disabled={busy} onClick={()=>ask({action:paused?'resume':'drain',reason:paused?'recovery':'incident'})}>{terms[paused?'resume':'drain']}</button>
    </>}
    {tab==='feedback'&&<>
      <p>{t('只显示反馈编号和处理状态。不存原文或素材。复查不会自动放行或重新派单。','Only the reference and decision are shown. Review cannot grant access or resubmit a job.')}</p>
      {!data.feedback?.length&&<p>{t('暂无待处理的反馈。','No cases to review.')}</p>}
      {data.feedback?.map(row=><article key={row.feedback}><div><strong>{terms[row.stage]} · {row.modality} · {terms[row.decision]}</strong><br/><code>{row.feedback.slice(0,12)}</code>　{terms[row.result]}</div>
       <div className="controls">{['confirmed','recheck'].map(action=><button disabled={busy||row.result===action} data-action={action} className="adm-btn" key={action} onClick={()=>ask({action,feedback:row.feedback,reason:action==='recheck'?'false_positive':'content_policy'})}>{terms[action]}</button>)}</div></article>)}
    </>}
    {tab==='history'&&<>
     <p>{t('最近 100 次操作，按版本倒序。','Last 100 changes, newest first.')}</p>
     {changes.length===0&&<p>{t('还没有变更。','No changes yet.')}</p>}
     {changes.map(row=><article key={row.revision}>
       <div><strong>v{row.revision}　{terms[row.action]}</strong> · {terms[row.reason]}<br/>{t('操作人','Operator')} #{row.actor} · {row.created_at}</div>
       <code>{row.feedback?.slice(0,12)|| (row.subject?'#'+row.subject+' / '+row.group_id:t('所有分组','All groups'))}</code>
      </article>)}
    </>}
   </div>}
   {next&&<dialog ref={dialog} role="dialog" aria-modal="true" aria-labelledby="action-name" aria-describedby="action-scope"
     onCancel={event=>{event.preventDefault();if(!busy)ask(undefined)}}><div>
     <h2 id="action-name">{terms[next.action]}</h2>
     <p id="action-scope">{scope} · {terms[next.reason]}</p>
     <button disabled={busy} className="adm-btn" onClick={()=>ask(undefined)}>{t('取消','Cancel')}</button>
     <button disabled={busy} data-confirm="yes" className="adm-btn" onClick={submit}>{t('确认变更','Confirm change')}</button>
   </div></dialog>}
 </section>
}
