// This is a private process-to-process spool, never a public web asset. Each
// receipt is linked atomically only after the complete record is on disk.
import {mkdirSync,realpathSync,statSync,openSync,closeSync,writeFileSync,fsyncSync,linkSync,unlinkSync,appendFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {join,resolve} from 'node:path'
import {randomUUID} from 'node:crypto'

export const localDeliveryRoot=fileURLToPath(new URL('../../.local/market/delivery',import.meta.url))
export function acceptance(order,listing,owner,root=localDeliveryRoot){
  if(!/^[1-9]\d{0,18}$/.test(order)||!/^[1-9]\d{0,18}$/.test(owner)||!/^mkt\.[a-f0-9]{24}$/.test(listing))
    throw Error('Invalid local delivery binding')
  const accepted_at=new Date().toISOString()
  const event_id=order+'-'+randomUUID()
  const body={listing_id:listing,order_id:order,accepted_at,event_id}
  const tmp=join(root,'.'+event_id)
  let durable=false
  function log(state){
    try{appendFileSync(join(root,'events.ndjson'),JSON.stringify({at:new Date().toISOString(),event_id,state})+'\n',{mode:0o600})}
    catch{console.warn('MARKET_DELIVERY_LOG_FAILED',event_id)}
  }
  try{
    mkdirSync(root,{recursive:true,mode:0o700})
    if(realpathSync(root)!==resolve(root)||(statSync(root).mode&0o077))throw Error('Unsafe delivery spool')
    const fd=openSync(tmp,'wx',0o600)
    try{writeFileSync(fd,JSON.stringify({...body,owner}));fsyncSync(fd)}
    finally{closeSync(fd)}
    linkSync(tmp,join(root,event_id+'.json'))
    const dir=openSync(root,'r')
    try{fsyncSync(dir)}finally{closeSync(dir)}
    durable=true
    log('accepted')
  }catch{
    console.warn('MARKET_DELIVERY_SPOOL_FAILED',event_id)
  }finally{
    try{unlinkSync(tmp)}catch{}
  }
  return {body,durable,log:state=>{if(durable)log(state)}}
}
