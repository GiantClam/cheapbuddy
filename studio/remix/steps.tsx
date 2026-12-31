import React,{useEffect,useState} from 'react'
import {navigate,request,zh} from './host'

const text=(a:string,b:string)=>zh()?a:b
const price=(v:number)=>'$'+v.toLocaleString('en-US',{maximumFractionDigits:10,minimumFractionDigits:2})
function label(kind:string){
  return kind==='first'?text('首帧','First frame'):kind==='last'?text('尾帧','Last frame'):text('视频','Video')
}
function why(code:string){
  switch(code){
    case 'ASSETS_MISSING':return text('缺少原版参考图。','An original reference is missing.')
    case 'SOUNDTRACK_REQUIRED':return text('需要原版专用配乐。','The original soundtrack is required.')
    case 'SOURCE_VIDEO_REQUIRED':return text('需要指定的源视频。','The source video is required.')
    case 'LEGACY_WORKFLOW':return text('旧版流程没有兼容的本站模型。','No compatible model for this legacy workflow.')
    case 'IMAGE_EDIT_UNAVAILABLE':return text('本组没有支持这些参考图的编辑模型。','No editor in this group accepts all references.')
    case 'VIDEO_UNAVAILABLE':return text('本组未开放 MiniMax-H3。','MiniMax-H3 is unavailable in this group.')
    case 'QUOTE_UNAVAILABLE':return text('分组费率不完整，无法报价。','The group does not have complete rates.')
    case 'INSUFFICIENT_BALANCE':return text('余额或分组额度不足。','Insufficient balance or group quota.')
    case 'ACCOUNT_CHANGED':case 'GROUP_CHANGED':case 'GROUP_UNAVAILABLE':return text('请回到原账号和分组继续。','Return to the original account and group.')
    case 'ASSET_CHANGED':case 'RUN_CHANGED':return text('照片或制作进度已变化，请刷新。','Photos or progress changed. Please refresh.')
    case 'QUOTE_EXPIRED':case 'QUOTE_CHANGED':return text('报价已变更或过期，请重新核价。','The quote changed or expired. Check the price again.')
    case 'STUDIO_CONTENT_BLOCKED':return text('素材未通过审核。','The media did not pass review.')
    case 'UNSUPPORTED_RECIPE':return text('输入条件与本站模型不兼容。','These inputs are not supported.')
    case 'DUPLICATE_FRAME':return text('两张关键帧相同，已停止。','The frames are identical. Production stopped.')
    default:return text('暂时无法继续，请刷新查看进度。','Refresh to check your progress.')
  }
}
export function PhotoSteps({templateId,ready,versions,disabled,lockPhotos,onClear}){
  const [rates,setRates]=useState<any>(null)
  const [selected,choose]=useState('')
  const [run,setRun]=useState<any>(null)
  const [busy,setBusy]=useState(true)
  const [error,setError]=useState('')
  const [expired,setExpired]=useState(false)
  const path='run/'+templateId
  const q=run?.quote
  const step=run?.step||0
  const pending=['submitted','unknown'].includes(run?.status)
  const terminal=['completed','failed'].includes(run?.status)
  const options=rates?.options||[]
  const choice=options.find(x=>x.model===(run?.model||selected))||(!run?.model&&options[0])
  const reason=rates?.reason||(rates&&!choice?'IMAGE_EDIT_UNAVAILABLE':choice&&!choice.affordable?'INSUFFICIENT_BALANCE':'')
  async function refresh(current?:any){
    const state=current===undefined?(await request(path)).data:current
    setRun(state)
    if(state&&['completed','failed'].includes(state.status)){
      setRates(old=>old||{options:[],candidate:true,fixture:state.fixture})
      return
    }
    const {data}=await request('estimate/'+templateId)
    setRates(data)
    choose(model=>data.options.find(x=>x.model===model)?.model||data.options.find(x=>x.affordable)?.model||data.options[0]?.model||'')
  }
  useEffect(()=>{
    refresh().catch(e=>setError(e.code||'ERROR')).finally(()=>setBusy(false))
  },[])
  useEffect(()=>{
    lockPhotos(busy||!!run||!!error)
    return ()=>lockPhotos(false)
  },[busy,run,error])
  useEffect(()=>{
    if(!q)return
    setExpired(false)
    const timer=setTimeout(()=>setExpired(true),Math.max(0,Date.parse(q.expiresAt)-Date.now()))
    return ()=>clearTimeout(timer)
  },[q])
  useEffect(()=>{
    if(busy||error||!pending)return
    const timer=setTimeout(()=>refresh().catch(e=>setError(e.code||'ERROR')),4200)
    return ()=>clearTimeout(timer)
  },[run,busy,error])
  async function action(name:string){
    if(busy||disabled||error)return
    setBusy(true)
    try{
      const body=name==='quote'?{model:choice.model,group:rates.group,keyId:rates.keyId,step,version:versions,estimate:choice.total}
        :name==='pause'?{id:run.id,quoteId:q.quoteId}
        :{id:run.id,quoteId:q.quoteId,amount:q.amount,approved:true,acceptMedia:true}
      const {data}=await request(path+'/'+name,'POST',body)
      if(name==='confirm'&&!data)throw Error('NO_RESULT')
      await refresh(data)
    }catch(e){setError(e.code||'ERROR')}
    finally{setBusy(false)}
  }
  const block=!!reason||!!error||!ready||busy||disabled||pending||!choice
  return <section className="cb-steps" id="cb-reason" aria-live="polite" data-state={error?'error':!rates?'loading':reason||'eligible'} data-run={run?.status||'draft'} data-step={step}>
    <div className="cb-rate">
      <strong>{rates?.candidate?text('竖屏适配版','Portrait edition'):text('模板预览','Template preview')}</strong>
      {rates?.fixture&&<small>{text('本地模拟 · 不扣费','Local test · no charge')}</small>}
      {!!versions.length&&!run&&<button data-cb-clear type="button" disabled={disabled||busy} onClick={onClear}>{text('清空照片','Clear photos')}</button>}
    </div>
    {error?<div role="alert">{why(error)} <button type="button" onClick={()=>location.reload()}>{text('刷新进度','Refresh')}</button></div>:
    !rates?<div>{text('正在核对分组与费率…','Checking rates…')}</div>:<>
      {choice&&!terminal&&<>
        <div className="cb-model">{!run?<select value={choice.model} aria-label={text('图片编辑模型','Image editor')} disabled={busy} onChange={e=>choose(e.target.value)}>
          {options.map(x=><option key={x.model}>{x.model}</option>)}</select>:<b>{choice.model}</b>}
          <span>× 2</span><span>＋ MiniMax-H3 · {rates.seconds}s</span></div>
        <div className="cb-total"><span>{step?text('剩余预估','Remaining'):text('全程预估','Estimated total')} · {text('分组','Group')} {rates.group}</span><strong>{price(choice.remaining)} USD</strong></div>
        <div>{step<2&&<>{price(choice.frame)} × {2-step} ＋ </>}{price(choice.film)} · {text('居中裁切，无声，效果可能与原版不同。','Center crop, silent. Results may differ.')}</div>
      </>}
      {run?.frames.length>0&&<div className="cb-frames">{run.frames.map(frame=>
        <a key={frame.kind} href={frame.url} target="_blank" rel="noopener"><img alt="" src={frame.url}/>{label(frame.kind)} ↗</a>)}</div>}
      {run?.receipts.length>0&&<div data-cb-receipts>{run.receipts.map(r=>
        <span key={r.kind}>{label(r.kind)} {r.billing==='released'?text('已释放','Released'):price(r.actual)}　</span>)}</div>}
      {terminal?<div className="cb-finish">
        {run.status==='completed'?<a href={navigate('/create/'+templateId+'?history_task='+run.work)}>{text('观看成片','Watch video')} ↗</a>:<span>{run.errorCode?why(run.errorCode):text('制作失败，已停止。','Production failed and stopped.')}</span>}
        <a href={navigate('/history')}>{text('作品历史','My creations')} ↗</a></div>:
      pending?<strong>{text('正在核对本步结果与结算，请勿重复提交。','Checking this step and its receipt. Do not resubmit.')}</strong>:
      q?<div className="cb-check">
        <strong>{step+1} / 3　{label(q.kind)} · {q.model}</strong>
        <div>{text('只确认本步。所需照片或关键帧将交给所选模型，视频制作使用临时素材链接。已完成步骤单独结算，不重复扣费。','Approve this step only. Required photos or frames go to the selected model. Video uses temporary media links. Finished steps are billed once.')}</div>
        <div>{expired?why('QUOTE_EXPIRED'):text('报价有效至 ','Valid until ')+new Date(q.expiresAt).toLocaleTimeString()}</div>
        <button className="quick-remix-generate" type="button" data-cb-confirm disabled={block||expired} onClick={()=>action('confirm')}>{busy?text('核对中…','Checking…'):text('确认本步 ','Approve step ')+price(q.amount)}</button>
        <button data-cb-pause type="button" disabled={busy} onClick={()=>action('pause')}>{text('取消本次报价','Cancel quote')}</button>
      </div>:<>
        {reason&&<div>{why(reason)} {text('仅可预览。','Preview only.')}</div>}
        <button className="quick-remix-generate" type="button" data-cb-quote disabled={block} onClick={()=>action('quote')}>
          {reason?text('暂不可制作','Unavailable'):busy?text('正在核价…','Checking…'):!ready?text('请先上传照片','Add photos to start'):
          (step+1)+' / 3　'+label(rates.order[step])+' · '+text('获取报价','Get quote')}</button>
      </>}
      {run?.work&&!terminal&&<a href={navigate('/history')}>{text('保存进度，稍后继续','Continue later in My creations')} ↗</a>}
    </>}
  </section>
}
