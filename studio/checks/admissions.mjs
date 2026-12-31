// One local journal per Studio installation. No web-facing operator route.
// Persist the switch across process restarts. A crashed writer leaves a lease
// that must be reconciled offline before an operator can reopen admissions.
import {lstatSync,mkdirSync,readdirSync,unlinkSync,writeFileSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'

const marketRecovery=/^\/chat\/api\/market\/api\/v1\/(?:admin\/(?:operations\/production-reviews|skill-market\/(?:refunds\/\d+\/resolve|payouts\/\d+\/advance))|skill-orders\/\d+\/refund-requests|creator\/listings\/[a-z0-9.-]+\/stop-sales)$/
function admissionRequired(method,path) {
  if(method==='GET'||method==='HEAD')return false
  if(path==='/chat/api/session' && (method==='POST'||method==='DELETE'))return false
  if(method==='POST' && (['/chat/api/group','/api/agent/stop','/api/agent/answer','/_fari/session/renew'].includes(path)
     ||marketRecovery.test(path)))return false
  return true
}
export function createAdmissions(directory){
  if(directory===':memory:'){
    const state={paused:false,inFlight:0}
    return {
      status:()=>({...state}),
      pause(){state.paused=true; return this.status()},
      resume(){
        if(state.inFlight)throw Error('Admissions still busy')
        state.paused=false
        return this.status()
      },
      async run(req,res,handle){
        if(!admissionRequired(req.method,new URL(req.url,'http://localhost').pathname))return handle()
        if(state.paused)return deny(res)
        state.inFlight++
        try{return await handle()}finally{state.inFlight--}
      }
    }
  }
  const root=join(resolve(directory),'admissions')
  const pause=join(root,'paused')
  const exclusive=path=>writeFileSync(path,'',{mode:0o600,flag:'wx'})
  const paused=()=>Boolean(lstatSync(pause,{throwIfNoEntry:false}))
  const ready=()=>{
    mkdirSync(root,{recursive:true,mode:0o700})
    const info=lstatSync(root)
    if(!info.isDirectory() || (info.mode&0o077) || (process.getuid && info.uid!==process.getuid()))throw Error('A private admissions directory is required')
  }
  const status=()=>{
    ready()
    const entries=readdirSync(root)
    return {paused:entries.includes('paused'),inFlight:entries.filter(name=>name!=='paused').length}
  }
  function deny(res){
    res.writeHead(503,{'content-type':'application/json; charset=utf-8','cache-control':'private, no-store'})
    res.end(JSON.stringify({code:'STUDIO_DRAINING',message:'工作台暂时只读。请保留草稿，稍后再试。Studio is temporarily read-only. Keep your draft and retry later.'}))
    return true
  }
  return {
    status,
    pause(){
      ready()
      try{ exclusive(pause) }catch(error){ if(error.code!=='EEXIST')throw error }
      return status()
    },
    resume(){
      const current=status()
      if(current.inFlight)throw Error('Reconcile outstanding leases before reopening admissions')
      if(current.paused)unlinkSync(pause)
      return status()
    },
    async run(req,res,handle){
      if(!admissionRequired(req.method,new URL(req.url,'http://localhost').pathname))return handle()
      ready()
      if(paused())return deny(res)
      const lease=join(root,randomUUID())
      exclusive(lease)
      try{
        // If a pause raced with admission, either this request is counted in
        // the drain snapshot or it is rejected before dispatch.
        if(paused())return deny(res)
        return await handle()
      }finally{unlinkSync(lease)}
    }
  }
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  const [action,directory]=process.argv.slice(2)
  if(!['status','pause','resume'].includes(action)||!directory||!lstatSync(directory).isDirectory())
    throw Error('Usage: node studio/checks/admissions.mjs status|pause|resume EXISTING_JOURNAL_DIR')
  console.log(JSON.stringify(createAdmissions(directory)[action]()))
}
