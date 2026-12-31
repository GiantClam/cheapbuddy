import React,{useState,useEffect} from 'react'
import {createRoot} from 'react-dom/client'
import Gallery from '@/app/(app)/templates/templates-browser'
import CreatePage from '@/app/(app)/create/[id]/page'
import History from '@/app/(app)/history/page'
import {SafetyDialogs} from '@/components/account/safety-dialogs'
import {StudioRemixFrame} from '@/components/create/studio-remix-frame'
import {ShareSheet} from '@/components/create/share-sheet'
import {ShareHandoff} from '@/components/create/share-handoff'
import Watch from '@/app/watch/[token]/page'
import {useLocaleStore} from '@/stores/locale-store'
import {base,path,init,request,navigate,api,zh,language} from './host'

const root=createRoot(document.getElementById('app')!)
const segment=path.split('/').pop()!
const words=(cn:string,en:string)=>zh()?cn:en
function Notice({expired=false}:{expired?:boolean}){
  useEffect(()=>{
    if(expired)return
    const resume=()=>request('session').then(r=>{if(r.data.owner)location.reload()}).catch(()=>{})
    window.addEventListener('focus',resume)
    return ()=>window.removeEventListener('focus',resume)
  },[expired])
  return <main className="cb-empty">
    <img width={40} src="/cheapbuddy-mark.svg" alt="CheapBuddy"/>
    <h1>{expired?words('内容不存在或链接已失效','Content not found or link expired'):words('登录后使用在线模板','Sign in to use photo templates')}</h1>
    {!expired&&<p>{words('请先登录并选定分组，再继续编辑。','Sign in and select a group to continue editing.')}</p>}
    <a href={expired?navigate('/templates'):navigate('/studio')} target={expired?'_top':'_blank'} rel="noopener">{expired?words('浏览模板','Browse templates'):words('前往 AI 对话','Open AI Chat')}</a>
  </main>
}
function Manage({task}:{task:any}){
  const [error,setError]=useState('')
  const [sharing,setSharing]=useState(false)
  const [active,setActive]=useState(!!JSON.parse(task.params||'{}').share_token)
  useEffect(()=>{
    const refresh=()=>api.getTask(task.id).then(r=>setActive(!!JSON.parse(r.data.params).share_token)).catch(()=>{})
    window.addEventListener('focus',refresh)
    return ()=>window.removeEventListener('focus',refresh)
  },[task.id])
  useEffect(()=>{
    if(!['submitted','unknown'].includes(task.remix?.status))return
    let stopped=false,timer
    async function poll(){
      try{
        const {data}=await request('run/'+task.template_id)
        if(stopped)return
        if(!data||data.work!==task.id||!['submitted','unknown'].includes(data.status)){
          location.reload()
          return
        }
      }catch{
        if(!stopped)setError(words('请回到原分组核对进度','Check progress in the original group'))
        return
      }
      if(!stopped)timer=setTimeout(poll,6000)
    }
    timer=setTimeout(poll,800)
    return ()=>{stopped=true;clearTimeout(timer)}
  },[task.id,task.remix?.status])
  async function remove(link=false){
    if(!confirm(link?words('撤销后，旧链接将无法观看。','Revoke this link?'):words('删除作品及分享链接？','Delete this work and its sharing link?')))return
    try{
      await request('tasks/'+task.id+(link?'/share':''),'DELETE')
      if(link)setActive(false)
      else location.reload()
    }catch{setError(words('操作失败，请刷新后重试','Refresh to retry'))}
  }
  return <div className="cb-actions">
    {!!task.remix?.receipts?.length&&<small>{words('已结算','Settled')} ${Number(task.remix.receipts.reduce((sum,row)=>sum+(row.actual||0),0).toFixed(10))}</small>}
    {task.fixture&&<small>{words('测试作品','Test sample')}</small>}
    <a href={navigate('/create/'+task.template_id)}>{task.remix&&['processing','pending'].includes(task.status)?words('继续制作','Continue'):words('做同款','Remix')}</a>
    {task.output_url&&<>
      <a href={task.output_url} download={'cheapbuddy-'+task.id+'.mp4'}>{words('下载','Download')}</a>
      <button onClick={()=>setSharing(true)}>{words('分享','Share')}</button>
      {sharing&&<ShareSheet open onClose={()=>{setSharing(false);api.getTask(task.id).then(r=>setActive(!!JSON.parse(r.data.params).share_token))}}
          onToast={setError} videoUrl={task.output_url} taskId={task.id} templateId={task.template_id} ownerWebShare/>}
    </>}
    {active&&<button onClick={()=>remove(true)}>{words('撤销分享','Revoke')}</button>}
    <button disabled={['submitted','unknown'].includes(task.remix?.status)} onClick={()=>remove()}>{words('删除','Delete')}</button>{error&&<small role="alert">{error}</small>}
  </div>
}
export {Manage}
function Guidelines(){
  return <main className="cb-empty cb-info">
    <h1>{words('照片和作品分享说明','Photos and sharing')}</h1>
    <section id="privacy">
      <h2>{words('照片隐私','Photo privacy')}</h2>
      <p>{words('同意后，照片按账号和模板保存。替换或清空照片会移除原件。预览不向模型服务发送照片。逐步确认制作时，所选模型将收到本步所需的素材。','Once you agree, photos are saved to your account for this template. Replace or clear them to remove the originals. Previews do not send your photos to a model provider. Each confirmed step sends its required inputs to the selected model.')}</p>
    </section>
    <section id="terms">
      <h2>{words('使用说明','Using photo templates')}</h2>
      <p>{words('仅上传你有权使用的照片。暂无本站完整费率的模板无法生成。只有作者分享后，持有链接的人才能观看成片。可从作品历史撤销分享或删除作品，已保存的副本不受影响。分享没有积分或余额奖励。','Only upload photos you have permission to use. Templates need approved rates before generation. Once shared, anyone with the link can watch the finished video. Revoke or delete it from My creations to disable the link. This cannot remove copies already saved. Sharing earns no credit or balance.')}</p>
    </section>
    <a id="contact" href="/wechat-group-qr.png" target="_blank" rel="noopener">{words('联系 CheapBuddy · 微信群','Contact CheapBuddy · WeChat group')}</a>
    <a href={navigate('/templates')}>{words('浏览模板','Browse templates')}</a>
  </main>
}
async function run(){
  const publicView=path.startsWith('/share/')||path.startsWith('/watch/')
  const session=await init(publicView||path==='/info')
  if(path==='/info')return <Guidelines/>
  document.title=(path==='/history'?words('作品历史','My creations'):words('在线同款','Photo templates'))+' · CheapBuddy'
  if(publicView){
    if(path.startsWith('/share/template/')){
      const t=(await api.getTemplate(segment)).data
      return <><ShareHandoff templateId={t.id} templateSlug={t.slug} share={{video_url:t.driving_video_url,poster_url:t.preview_url,title:t.localized_names?.[language()]||t.name}}/>
        <a className="cb-remix" href={navigate('/create/'+t.id)}>{words('上传照片做同款','Remix with photos')}</a></>
    }
    const item=await request('share/'+segment).then(r=>r.data).catch(()=>null)
    if(path.startsWith('/share/')&&item){
      const author=session.owner&&await request('handoff/'+segment).then(r=>r.data.author).catch(()=>false)
      if(__REFERENCE__||author)return <ShareHandoff share={item} token={segment}/>
    }
    return <Watch share={item} token={segment}/>
  }
  if(path.startsWith('/frame/'))return <StudioRemixFrame id={Number(segment)} origin={session.studioOrigin}/>
  if(!session.owner)return <Notice/>
  if(path==='/history')return <History/>
  if(path.startsWith('/create/'))return <><SafetyDialogs/><CreatePage/></>
  return <Gallery inspiration/>
}
run().then(view=>root.render(view)).catch(()=>root.render(<Notice expired/>))
