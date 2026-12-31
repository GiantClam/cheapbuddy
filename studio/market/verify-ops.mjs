// V12 is served through the same authenticated proxy as the site's operator shell.
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {mkdtempSync,mkdirSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {createServer} from 'node:http'
import {spawn} from 'node:child_process'
import {proxyMarket} from './bridge.mjs'
const work=process.env.MARKET_BUILD
const upstream=process.env.MKT_TEST_SERVER
const secret=process.env.MKT_TEST_SECRET
assert.match(upstream,/^http:\/\/127\.0\.0\.1:\d+$/)
assert.ok(secret)
process.env.CB_MARKET_SECRET=secret
const dir=mkdtempSync(join(work,'ops-'))
mkdirSync(join(dir,'bridge'),{mode:0o700})
const db=new DatabaseSync(join(dir,'bridge/receipts.sqlite'))
db.exec('CREATE TABLE operations (owner INTEGER, id TEXT, digest TEXT, version INTEGER, data TEXT)')
for (const [i,status,billing,amount,actual] of [[1,'completed','settled',0.14,0.07],[2,'unknown','pending_reconciliation',0.15,null],[3,'failed','released',0.20,0],[4,'completed','settled',0.11,0.14]]){
 const requestId='mock-receipt-'+i
 const data={requestId,status,billing,amount,actual,groupId:1,model:'sample-model',reservationId:requestId,transactionId:actual!=null?'mock-lot-'+i:undefined,createdAt:'2026-12-30T08:00:00Z',context:{prompt:'DO_NOT_RETURN_FIXTURE'}}
 db.prepare('INSERT INTO operations VALUES(?,?,?,?,?)').run(102,requestId,'local',1,JSON.stringify(data))
}
db.close()
const native=globalThis.fetch
globalThis.fetch=(url,init)=>{
 const u=new URL(url)
 assert.equal(u.origin,'http://127.0.0.1:4726')
 return native(upstream+u.pathname+u.search,init)
}
const routes=[{groupId:1,id:'demo-operator',protocol:'chat',inputPerMillion:1,outputPerMillion:2,private:'DO_NOT_RETURN_FIXTURE'}]
const app=createServer(async(req,res)=>{
 if(req.headers.authorization!=='Bearer '+secret){res.writeHead(401).end();return}
 const id=Number(req.headers['x-fixture-user'])
 if(!await proxyMarket(req,res,id,{dir,routes}))res.writeHead(404).end()
})
await new Promise(done=>app.listen(0,'127.0.0.1',done))
try {
 const origin='http://127.0.0.1:'+app.address().port
 const get=(id,path)=>native(origin+'/chat/api/market/'+path,{headers:{authorization:'Bearer '+secret,'x-fixture-user':String(id)}})
 for(const id of [102,104]){
   for(const path of ['admin/operations','api/v1/admin/operations/reconciliation','assets/operations.js']){
     const denial=await get(id,path)
     assert.equal(denial.status,403)
     assert(!((await denial.text()).includes('mock-receipt')))
   }
 }
 const receipt=await get(103,'api/v1/admin/operations/reconciliation')
 assert.equal(receipt.status,200)
 const data=(await receipt.json()).data
 assert.equal(data.bridge.state,'available')
 assert(!JSON.stringify(data).includes('DO_NOT_RETURN_FIXTURE'))
 assert.deepEqual(data.bridge.receipts.map(row=>row.check),['mismatch','recorded','pending','recorded'])
 console.log('Operator isolation and sanitized local receipt, mismatch, release and pending checks passed.')
 if(process.env.MARKET_OPS==='1'){
    const proc=spawn('python3',[join(work,'../../studio/market/',process.env.MARKET_A16_EXTRA==='operations'?'extra-screens.py':process.env.MARKET_A16_DENIED==='1'?'denied-screens.py':'operations-screens.py')],{stdio:'inherit',env:{...process.env,MKT_TEST_SERVER:origin,MKT_UPSTREAM:upstream}})
    await new Promise((resolve,reject)=>proc.on('exit',code=>code===0?resolve():reject(Error('Screenshots failed'))))
 }
} finally {
 app.closeAllConnections()
 app.close()
 rmSync(dir,{recursive:true,force:true})
}
