// Copied into the local build workspace by verify-routes.mjs.
import {Database} from "bun:sqlite"
import {AsyncLocalStorage} from "node:async_hooks"
import {randomUUID} from "node:crypto"
import assert from "node:assert/strict"
import {z} from "../runtime/apps/server/node_modules/zod"
import express from "../runtime/apps/server/node_modules/express"
import {isStudioPersonalSkill} from "../runtime/apps/server/src/utils/workspace/studioChatTools"
import {extractSkillFromZipBuffer, parseSkillMarkdownOrJson} from "../runtime/apps/server/src/utils/workspace/studioSkillImport"
import {personalSkillMigration, readPersonalSkill, listPersonalSkills, savePersonalSkill, deletePersonalSkill, personalSkillMarkdown} from "../runtime/apps/server/src/utils/workspace/studioPersonalSkills"
import {marketMethods} from "../../studio/market/bridge.mjs"

const host=process.env.MKT_TEST_SERVER!
assert.match(host,/^http:\/\/127\.0\.0\.1:\d+$/)
const native=globalThis.fetch
globalThis.fetch=async (input,init)=>{
  const target=new URL(String(input))
  assert.equal(target.origin,'http://127.0.0.1:4726')
  return native(host+target.pathname+target.search,init)
}
const users=new AsyncLocalStorage<number>()
const methods=marketMethods(async()=>users.getStore(),{deliveryRoot:process.env.MKT_TEST_SPOOL})
function studioBillingBridge(){return methods}
const graphInput=z.object({})
const local=new Database(':memory:')
local.exec(personalSkillMigration)
const db=()=>local
const actor=()=>({id:String(users.getStore())})
const emitStudioTelemetry=()=>{}
const fail=(status:number,message:string)=>{throw Object.assign(new Error(message),{status})}
const success=(data:any)=>({data})
const router=express.Router()
/* upstream endpoints */

const app=express()
const session=randomUUID()
app.use(express.json())
app.use('/api/faristudio',(req,res,next)=>{
  if(req.headers.authorization!=='Bearer '+session)return res.sendStatus(401)
  users.run(Number(req.headers['x-fixture-user']),next)
},router)
app.use((e,req,res,_next)=>res.status(Number(e.status)||500).json({error:e.message}))
const srv=app.listen(0,'127.0.0.1')
await new Promise(resolve=>srv.once('listening',resolve))
async function call(id:number, method:string, path:string, body?:any, code=200){
  const response=await native('http://127.0.0.1:'+srv.address().port+'/api/faristudio/'+path,{
    method,headers:{'Content-Type':'application/json',Authorization:'Bearer '+session,'X-Fixture-User':String(id)},
    body:body===undefined?undefined:JSON.stringify(body),
  })
  const data=await response.json()
  assert.equal(response.status,code,path+' '+(data.error||''))
  if(code===200)assert.equal(response.headers.get('cache-control'),'private, no-store')
  console.log('WORKSPACE',id,method,path.split('?')[0],code)
  return data.data
}
async function gateway(id:number,path:string,body?:any){
  const res=await native(host+'/api/v1/'+path,{
    headers:{'Content-Type':'application/json',Authorization:'Bearer '+process.env.CB_MARKET_SECRET,'X-Cheapbuddy-User-Id':String(id)},
    method:body?'POST':'GET',body:body?JSON.stringify(body):undefined
  })
  assert.equal(res.status,200,path)
  return (await res.json()).data
}
function acceptTurn(marketId,marketSkill) {
  const items:any[]=[],events:any[]=[],pending:any[]=[]
  const history={getBranch:()=>items}
  const studioTrace={skill:()=>{}}
  const modesModule={markStudioMarketSkillDelivered:(id:string,skill:any)=>{
    const p=markStudioMarketSkillDelivered(id,skill)
    pending.push(p)
    return p
  }}
  let messageAccepted=false,marketTurnId
  const projectMentionTail=false,personalSkill=null,officialSkill=null,skill=null,selectedStudioTools=null,studioGraph=null
  const automation=null,attachments=[],mentions=[],prompt="demo"
  const getAgentUserMessage=()=>undefined,active={},latestStudioMarker=undefined,send=(data:any)=>events.push(data)
  /* upstream message event */
  return {items,events,pending,sendUserMessage}
}

try{
 if(process.env.MARKET_A16_EXTRA==='skills'){
    const proc=Bun.spawn(['python3',process.env.MARKET_BUILD+'/../../studio/market/extra-screens.py'],{
      stdout:'inherit',stderr:'inherit',env:{...process.env,MKT_PERSONAL_BASE:'http://127.0.0.1:'+srv.address().port,MKT_PERSONAL_TOKEN:session},
    })
    assert.equal(await proc.exited,0)
 }else if(process.env.CB_MARKET_LIFECYCLE==='1'){
  const {roundtrip}=await import("../../studio/market/lifecycle.ts")
  await roundtrip({call,users,gateway,resolve:resolveStudioMarketSkillForTurn,accept:acceptTurn,assert,randomUUID})
 } else {
  const fields={name:'本地分镜示例',summary:'三个镜头',scenario:'测验',tags:['脚本'],instructions:'确认场景后写三个镜头'}
  const input=await call(101,'POST','personalSkills/importFile',{filename:'script.json',content:JSON.stringify(fields)})
  const saved=await call(101,'POST','personalSkills',{fields:input.fields})
  assert.equal(saved.revision,1)
  const updated=await call(101,'PUT','personalSkills',{id:saved.id,revision:1,fields:{...fields,instructions:'提交新版本的私有分镜说明'}})
  assert.equal(updated.revision,2)
  const publish={source_skill_id:saved.id,source_revision:2,title:fields.name,scenario:fields.scenario,summary:fields.summary,tags:fields.tags,is_free:true,deliverable_stage:'script_only'}
  await call(101,'POST','marketSkills/publish',{...publish,source_revision:1},409)
  await call(102,'POST','marketSkills/publish',publish,404)
  await call(101,'POST','marketSkills/publish',{...publish,instructions:'untrusted'},400)
  await call(101,'POST','marketSkills/publish',publish)
  const dashboard=await gateway(103,'admin/skill-market/overview')
  const review=dashboard.reviews.find(r=>r.title===fields.name)
  await gateway(103,'admin/skill-market/reviews/'+review.review_id,{decision:'approved',feedback:'mock approval'})
  const catalog=await call(102,'GET','marketSkills?category=video')
  const id=catalog.market.find(r=>r.title===fields.name).listing_id
  assert(!JSON.stringify(catalog).includes(updated.instructions))
  await call(102,'POST','marketSkills/quote',{listing_id:'invalid'},400)
  const q=await call(102,'POST','marketSkills/quote',{listing_id:id})
  const order={quote_id:q.quote_id,accept_license:true,idempotency_key:randomUUID()}
  await call(102,'POST','marketSkills/order',{...order,accept_license:false},400)
  await call(102,'POST','marketSkills/order',order)
  await call(102,'POST','marketSkills/order',order)
  await users.run(102,async()=>{
    const resolved=await resolveStudioMarketSkillForTurn(id)
    assert.equal(resolved.instructions,updated.instructions)
    const turn=acceptTurn(id,resolved)
    turn.sendUserMessage()
    assert.equal(turn.pending.length,0)
    const initial=await gateway(102,'me/skill-orders')
    assert.equal(initial.length,1)
    assert.ok(!initial[0].first_delivered_at)
    turn.items.push({type:'message',id:'first',message:{role:'user',content:'分镜示例'}})
    turn.sendUserMessage()
    turn.sendUserMessage()
    turn.items.push({type:'message',id:'later',message:{role:'user',content:'后续补充'}})
    turn.sendUserMessage()
    assert.equal(turn.events.length,2)
    assert.equal(turn.pending.length,1)
    await assert.rejects(Promise.reject(new Error("local generation failed after acceptance")), /local generation failed/)
    await Promise.all(turn.pending)
    const after=await gateway(102,'me/skill-orders')
    assert.ok(after[0].first_delivered_at)
    console.log('R143-R146 original handlers and first user event passed. Simulated generation error did not undo delivery. No real model or render invoked.')
  })
 }
}finally{srv.closeAllConnections?.();srv.close();local.close()}
