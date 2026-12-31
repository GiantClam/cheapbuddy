import {createHash,randomUUID} from 'node:crypto'
import {check} from '../bridge/account.mjs'
import {inspectMedia} from '../bridge/reference-validation.mjs'
import {planFor} from './recipe.mjs'
import {assess,images,scene,video} from './estimate.mjs'
import {content,silentMovie,vertical} from './render.mjs'

const hash=data=>createHash('sha256').update(data).digest('hex')
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b)
const fields=(v,names)=>v&&typeof v==='object'&&Object.keys(v).every(k=>names.includes(k))
const live="status NOT IN ('completed','failed','cancelled')"
function state(run){
  if(!run)return null
  const {id,model,work,step,status,template,estimate,quote}=run
  return {id,template,model,work,step,status,estimate,quote:status==='quoted'?JSON.parse(quote):undefined,
    receipts:JSON.parse(run.receipts),errorCode:JSON.parse(run.receipts).at(-1)?.errorCode,frames:['first','last'].filter(k=>run[k]).map(kind=>({
      kind,url:'/chat/remix/api/frame/'+id+'/'+kind}))}
}

export function workflow(db,folder,{draft,photo,consent,deliver}){
  db.exec("CREATE TABLE IF NOT EXISTS remix_runs(id TEXT PRIMARY KEY,owner INTEGER,template INTEGER,grp INTEGER,key_id INTEGER,model TEXT,signature TEXT,work INTEGER UNIQUE,step INTEGER DEFAULT 0,status TEXT,estimate REAL,quote TEXT,receipts TEXT DEFAULT '[]',first BLOB,last BLOB,rev INTEGER DEFAULT 1);"+
    "CREATE UNIQUE INDEX IF NOT EXISTS one_run ON remix_runs(owner,template) WHERE "+live)
  const sql=q=>db.prepare(q)
  const current=(owner,template)=>sql('SELECT * FROM remix_runs WHERE owner=? AND template=? AND '+live).get(owner,template)
  const lookup=(owner,id)=>sql('SELECT * FROM remix_runs WHERE owner=? AND id=?').get(owner,id)
  function locked(owner,template){
    const run=current(owner,template)
    check(!run?.work,409,'RUN_ACTIVE')
    if(run)sql('DELETE FROM remix_runs WHERE id=? AND owner=? AND work IS NULL').run(run.id,owner)
  }
  function frame(owner,id,kind){
    const row=lookup(owner,id)
    check(['first','last'].includes(kind)&&row?.[kind],404,'FRAME_MISSING')
    return row[kind]
  }
  function transaction(fn){
    db.exec('BEGIN IMMEDIATE')
    try{const result=fn();db.exec('COMMIT');return result}
    catch(error){db.exec('ROLLBACK');throw error}
  }
  function update(run,change){
    const keys=Object.keys(change)
    const result=sql('UPDATE remix_runs SET '+keys.map(key=>key+'=?').join(',')+',rev=rev+1 WHERE owner=? AND id=? AND rev=?')
      .run(...Object.values(change),run.owner,run.id,run.rev)
    check(result.changes,409,'RUN_CHANGED')
    return lookup(run.owner,run.id)
  }
  function checkGroup(run,session){
    check(run.grp===session.groupId&&run.key_id===session.keyId,409,'GROUP_CHANGED')
  }
  function prepare(owner,row,plan){
    const refs=draft(owner,row.id)
    check(consent(owner).accepted,403,'CONSENT_REQUIRED')
    check(row.structure.character_slots.every(slot=>refs.some(x=>x.slot===slot.slot_index)),422,'MISSING_PHOTOS')
    return {refs,signature:hash(JSON.stringify([row.id,plan,refs]))}
  }
  async function inputs(owner,refs,step,run,scope){
    const assets=[],studioInputs=[],files=[]
    for(const ref of step.inputs){
      let source
      if(ref.startsWith('/'))source=await scene(folder,ref)
      else if(ref.startsWith('photo:')){
        const link=refs.find(x=>x.slot===Number(ref.slice(6)))
        check(link,422,'MISSING_PHOTOS')
        source=photo(owner,link.url.split('/').pop())
      }else source={bytes:frame(owner,run.id,ref),mime:'image/png'}
      const {mime}=source,bytes=Buffer.from(source.bytes)
      await inspectMedia(bytes,mime)
      check(await scope.review(bytes,mime,'input'),422,'STUDIO_CONTENT_BLOCKED')
      const role=step.kind==='video'?ref+'_frame':'reference_image'
      const pin={role,id:hash(ref),version:hash(bytes)}
      assets.push(pin)
      studioInputs.push({...pin,mimeType:mime,size:bytes.length,kind:'image'})
      files.push({mimeType:mime,data:bytes.toString('base64')})
    }
    return {assets,studioInputs,files}
  }
  async function rates(owner,row,scope,session,run,model){
    const report=await assess(row,folder,async()=>scope,run?.step||0)
    check(!report.reason,report.reason==='INSUFFICIENT_BALANCE'?402:422,report.reason)
    check(report.group===session.groupId&&report.keyId===session.keyId,409,'GROUP_CHANGED')
    const choice=report.options.find(x=>x.model===model)
    check(choice,422,'IMAGE_EDIT_UNAVAILABLE')
    check(choice.affordable,402,'INSUFFICIENT_BALANCE')
    return choice
  }
  async function quote(ctx,row,body){
    const {owner,session,ensure}=ctx
    check(fields(body,['model','group','keyId','step','version','estimate'])&&images.includes(body.model),400,'INVALID_INPUT')
    check(body.group===session.groupId&&body.keyId===session.keyId,409,'GROUP_CHANGED')
    const plan=planFor(row)
    check(plan.candidate,422,plan.reason)
    let run=current(owner,row.id)
    if(run?.work){
      checkGroup(run,session)
      check(run.status==='ready'||run.status==='quoted',409,'RUN_ACTIVE')
      check(run.model===body.model,409,'MODEL_CHANGED')
    }
    check((run?.step??0)===body.step&&body.step<3,409,'RUN_CHANGED')
    const {refs,signature}=prepare(owner,row,plan)
    check(same(body.version,refs.map(r=>r.url)),409,'ASSET_CHANGED')
    if(run?.work)check(signature===run.signature,409,'ASSET_CHANGED')
    const scope=await ctx.scope()
    const choice=await rates(owner,row,scope,session,run,body.model)
    check(body.estimate===choice.total,409,'QUOTE_CHANGED')
    const step=plan.steps[body.step]
    const {assets,studioInputs}=await inputs(owner,refs,step,run,scope)
    const id=run?.id??randomUUID()
    const context={tool:'remix',project:'template_'+row.id,session:id,version:signature,shot:step.kind}
    const {quote:q}=await scope.run(id,'quotes',{source:'template',operationId:randomUUID(),context,
      groupId:session.groupId,keyId:session.keyId,prompt:step.prompt,assets,studioInputs,
      ...(step.kind==='video'?{model:video,seconds:plan.seconds,ratio:'9:16'}:{model:body.model,n:1})})
    check(q.amount===(step.kind==='video'?choice.film:choice.frame),409,'QUOTE_CHANGED')
    await ensure()
    check(prepare(owner,row,plan).signature===signature,409,'ASSET_CHANGED')
    const stored=JSON.stringify({...q,kind:step.kind,versions:assets.map(a=>a.version),choice})
    if(!run){
      check(!current(owner,row.id),409,'RUN_CHANGED')
      sql('INSERT INTO remix_runs(id,owner,template,grp,key_id,model,signature,status,estimate,quote) VALUES(?,?,?,?,?,?,?,?,?,?)')
        .run(id,owner,row.id,session.groupId,session.keyId,body.model,signature,'quoted',choice.total,stored)
      run=lookup(owner,id)
    }else run=update(run,{grp:session.groupId,key_id:session.keyId,model:body.model,signature,status:'quoted',quote:stored,estimate:choice.total})
    return state(run)
  }
  const reading=new Map()
  async function observe(ctx,row,run,scope){
    // Polling the history and the editor together must not race to settle a step twice.
    const key=run.id+':'+run.rev
    if(!reading.has(key))reading.set(key,collect(ctx,row,run,scope).finally(()=>reading.delete(key)))
    return reading.get(key)
  }
  async function collect(ctx,row,run,scope){
    if(!['submitted','unknown'].includes(run.status))return state(run)
    const q=JSON.parse(run.quote),plan=planFor(row)
    check(plan.candidate&&prepare(run.owner,row,plan).signature===run.signature,409,'ASSET_CHANGED')
    const result=await scope.run(run.id,'tasks/'+q.operationId).catch(error=>{
      if(error.code!=='TASK_UNKNOWN')throw error
    })
    if(!result){
      // A crash can occur before the journal claim. After expiry, production
      // can no longer claim this quote. Never retry an existing operation.
      if(Date.now()<=Date.parse(q.expiresAt))return state(run)
      const checkAgain=await scope.run(run.id,'tasks/'+q.operationId).catch(error=>{
        if(error.code!=='TASK_UNKNOWN')throw error
      })
      if(checkAgain)return state(run)
      return transaction(()=>{
        sql("UPDATE works SET status='pending' WHERE id=? AND owner=?").run(run.work,run.owner)
        return state(update(run,{status:'ready'}))
      })
    }
    const {task}=result
    const done=JSON.parse(run.receipts)
    const receipt={kind:q.kind,model:q.model,billing:task.billing,actual:task.actual,operationId:q.operationId}
    const failed=errorCode=>transaction(()=>{
      sql("UPDATE works SET status='failed' WHERE id=? AND owner=?").run(run.work,run.owner)
      return state(update(run,{status:'failed',receipts:JSON.stringify([...done,{...receipt,errorCode}])}))
    })
    if(task.billing==='released'||['failed','cancelled'].includes(task.status)&&task.billing==='settled')return failed('TASK_FAILED')
    if(task.status!=='succeeded'||task.billing!=='settled')return state(run)
    check(task.model===q.model&&task.groupId===run.grp&&task.keyId===run.key_id,409,'RUN_CHANGED')
    const final=q.kind==='video'
    let bytes
    try{
      const file=await content(scope,run.id,q.operationId)
      if(!final)check(await scope.review(file.bytes,file.mime,'output'),422,'STUDIO_CONTENT_BLOCKED')
      bytes=final?await silentMovie(file.bytes,plan.seconds):await vertical(file.bytes,file.mime)
      if(!final&&run.step===1)check(hash(bytes)!==hash(run.first||run.last),422,'DUPLICATE_FRAME')
      check(await scope.review(bytes,final?'video/mp4':'image/png','output'),422,'STUDIO_CONTENT_BLOCKED')
    }catch(error){
      // An invalid settled result is final. Temporary outages only permit another status read.
      if(error.code==='INVALID_MEDIA'||(Number.isInteger(error.code)&&error.code!==0&&!error.killed&&!error.signal))
        return failed(final?'INVALID_FILM':'INVALID_FRAME')
      if(error.status===422||error.status===415||error.status===410)return failed(error.code)
      throw error
    }
    done.push(receipt)
    await ctx.ensure()
    return transaction(()=>{
      const change={status:final?'completed':'ready',step:run.step+1,receipts:JSON.stringify(done)}
      if(!final)change[q.kind]=bytes
      check(sql('UPDATE works SET status=?,output=? WHERE id=? AND owner=?')
        .run(final?'completed':'pending',final?bytes:null,run.work,run.owner).changes,409,'RUN_CHANGED')
      return state(update(run,change))
    })
  }
  async function submit(ctx,row,body){
    const {owner,session,ensure}=ctx
    check(fields(body,['id','quoteId','amount','approved','acceptMedia'])&&body.approved===true&&body.acceptMedia===true&&
      typeof body.id==='string'&&typeof body.quoteId==='string',400,'APPROVAL_REQUIRED')
    let run=lookup(owner,body.id)
    check(run?.template===row.id,404,'RUN_MISSING')
    checkGroup(run,session)
    const q=JSON.parse(run.quote)
    check(q.quoteId===body.quoteId&&q.amount===body.amount,409,'QUOTE_CHANGED')
    if(run.status!=='quoted')return state(run)
    check(Date.parse(q.expiresAt)>Date.now(),409,'QUOTE_EXPIRED')
    const plan=planFor(row)
    check(plan.candidate,422,plan.reason)
    const {refs,signature}=prepare(owner,row,plan)
    check(signature===run.signature,409,'ASSET_CHANGED')
    const scope=await ctx.scope()
    const choice=await rates(owner,row,scope,session,run,run.model)
    check(same(choice,q.choice),409,'QUOTE_CHANGED')
    const {files,assets}=await inputs(owner,refs,plan.steps[run.step],run,scope)
    check(same(assets.map(a=>a.version),q.versions),409,'ASSET_CHANGED')
    await ensure()
    check(prepare(owner,row,plan).signature===signature,409,'ASSET_CHANGED')
    run=transaction(()=>{
      const work=run.work||deliver(owner,row.id,null,'processing',ctx.fixture)
      sql("UPDATE works SET status='processing' WHERE id=? AND owner=?").run(work,owner)
      return update(run,{work,status:'submitted'})
    })
    try{
      await scope.run(run.id,'tasks',{approved:true,amount:q.amount,quoteId:q.quoteId,files})
    }catch(error){
      // Only the journal knows whether dispatch began. Never reissue on an ambiguous result.
      const prior=await scope.run(run.id,'tasks/'+q.operationId).catch(e=>e.code==='TASK_UNKNOWN'?null:undefined)
      if(prior===null){
        transaction(()=>{
          sql("UPDATE works SET status='pending' WHERE id=? AND owner=?").run(run.work,owner)
          update(run,{status:'ready'})
        })
        throw error
      }
      if(!prior)return state(update(run,{status:'unknown'}))
    }
    return observe(ctx,row,run,scope)
  }
  async function action(ctx,row,method,body){
    const run=current(ctx.owner,row.id)
    if(method==='quote')return quote(ctx,row,body)
    if(method==='confirm')return submit(ctx,row,body)
    if(!run)return null
    if(!run.work&&method==='read')return null
    checkGroup(run,ctx.session)
    if(method==='pause'){
      check(run.id===body?.id&&run.status==='quoted'&&JSON.parse(run.quote).quoteId===body.quoteId,409,'RUN_CHANGED')
      if(!run.work){sql('DELETE FROM remix_runs WHERE id=? AND owner=?').run(run.id,ctx.owner);return null}
      return state(update(run,{status:'ready'}))
    }
    return ['submitted','unknown'].includes(run.status)?observe(ctx,row,run,await ctx.scope()):state(run)
  }
  return {action,frame,locked,
    active:(owner,id)=>state(current(owner,id)),
    work(owner,work){
      const row=sql('SELECT status,step,receipts,quote FROM remix_runs WHERE owner=? AND work=?').get(owner,work)
      if(!row)return
      return {status:row.status,step:row.step,seconds:row.status==='completed'?JSON.parse(row.quote).count:undefined,receipts:JSON.parse(row.receipts).map(({kind,model,actual,billing,errorCode})=>({kind,model,actual,billing,errorCode}))}
    },
    remove(owner,work){sql('DELETE FROM remix_runs WHERE owner=? AND work=?').run(owner,work)}}
}
