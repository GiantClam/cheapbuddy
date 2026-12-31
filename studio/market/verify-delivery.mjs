// Simulate the Bun Studio process disappearing before an HTTP acknowledgement.
import assert from 'node:assert/strict'
import {marketMethods} from './bridge.mjs'
import {readdirSync,readFileSync} from 'node:fs'
import {join} from 'node:path'
const native=globalThis.fetch
const {MKT_TEST_SERVER:base,MKT_TEST_LISTING:id,MKT_TEST_SPOOL:root}=process.env
assert.match(base,/^http:\/\/127\.0\.0\.1:\d+$/)
let actor=102
let requests=0
globalThis.fetch=async (input,init)=>{
  const target=new URL(input)
  assert.equal(target.origin,'http://127.0.0.1:4726')
  if(target.pathname.endsWith('/delivered')){requests++;throw Error('isolated test interruption')}
  return native(base+target.pathname,init)
}
const service=marketMethods(async()=>actor,{deliveryRoot:root})
const resolved=await service.skillMarketResolve(id)
assert.ok(resolved.instructions)
assert(!('receipt_order' in resolved))
assert.equal(readdirSync(root).filter(n=>n.endsWith('.json')).length,0)
actor=105
const pending=service.skillMarketMarkDelivered(id,resolved)
const files=readdirSync(root).filter(n=>n.endsWith('.json'))
assert.equal(files.length,1)
const row=JSON.parse(readFileSync(join(root,files[0]),'utf8'))
assert.equal(row.owner,'102')
assert.equal(row.listing_id,id)
assert.deepEqual(Object.keys(row).sort(),['accepted_at','event_id','listing_id','order_id','owner'])
if(process.env.MKT_TEST_CRASH==='1'){
  console.log('ACCEPTED_ON_DISK_BEFORE_AWAIT')
  process.exit(0)
}
await pending
assert.equal(requests,3)
assert.equal(readdirSync(root).filter(n=>n.endsWith('.json')).length,1)
console.log('OFFLINE_RECEIPT_PERSISTED_AFTER_RETRIES')
