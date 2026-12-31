// Local automation and incoming A2A share only a revocable text budget. The
// account/group/key tuple is durable. Session and upstream credentials are not.
import {AsyncLocalStorage} from 'node:async_hooks'
const fail=(status,message)=>{throw Object.assign(Error(message),{status})}
const current=new AsyncLocalStorage()
export const background=()=>current.getStore()
const scopeOf=({userId,projectId,taskId,authorizationId})=>{
  if(![userId,projectId,taskId,authorizationId].every(x=>typeof x==='string'&&x.length>0))fail(403,'Invalid task assignment')
  return JSON.stringify([userId,projectId,taskId,authorizationId])
}
// The UI takes whole USD caps. Store and compare micro-USD, rounding costs up.
function cost(route,usage){
  const price=route.salePrice
  const a=Number(price?.input),b=Number(price?.output),i=usage?.input,o=usage?.output
  if(route.type!=='text'||price?.currency!=='USD'||![a,b].every(n=>Number.isFinite(n)&&n>=0)||
    ![i,o].every(n=>Number.isSafeInteger(n)&&n>=0))fail(403,'Text budget unavailable')
  const amount=Math.ceil(a*i+b*o)
  if(!Number.isSafeInteger(amount)||amount<0)fail(403,'Invalid text price')
  return amount
}
export function backgroundLedger(db,{identity,resume,enter}){
  db.exec(`PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS permissions (scope TEXT PRIMARY KEY,owner INTEGER,grp INTEGER,key_id INTEGER,per_run INTEGER,total INTEGER,active INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS attempts (id TEXT PRIMARY KEY,scope TEXT NOT NULL,run TEXT NOT NULL,held INTEGER NOT NULL,state TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS by_scope ON attempts(scope,run);`)
  const permission=scope=>db.query('SELECT * FROM permissions WHERE scope=? AND active=1').get(scope)
  function verify(scope,actor){
    const entry=permission(scope)
    if(!entry||actor&&entry.owner!==actor)fail(403,'Background authorization revoked')
    return entry
  }
  const reserve=db.transaction(({userId,requestId,route,maximumUsage})=>{
    const task=background()
    if(!task)return
    if(task.userId!==userId)fail(403,'Background owner changed')
    const limit=verify(task.scope)
    const value=cost(route,maximumUsage)
    const used=db.query('SELECT coalesce(sum(held),0) AS total,coalesce(sum(case when run=? then held else 0 end),0) AS partial FROM attempts WHERE scope=?').get(task.run,task.scope)
    if(used.partial+value>limit.per_run||used.total+value>limit.total)fail(402,'Automation budget exceeded')
    db.query("INSERT INTO attempts VALUES (?,?,?,?,'reserved')").run(requestId,task.scope,task.run,value)
    task.rates.set(requestId,route)
  })
  return {
    reserve:input=>reserve.immediate(input),
    settle(id,usage){
      const route=background()?.rates.get(id)
      if(!route)return
      const amount=cost(route,usage)
      db.query("UPDATE attempts SET held=?,state=CASE WHEN held<? THEN 'overrun' ELSE 'settled' END WHERE id=? AND state='reserved'").run(amount,amount,id)
    },
    release(id){
      if(background()?.rates.has(id))db.query("UPDATE attempts SET state='released',held=0 WHERE id=? AND state='reserved'").run(id)
    },
    check(){const task=background();if(task)verify(task.scope)},
    methods:{
      async authorizeAutomation(assignment,{runLimit,totalLimit}){
        const scope=scopeOf(assignment)
        if(![runLimit,totalLimit].every(n=>Number.isSafeInteger(n)&&n>=1&&n<=2147483647)||totalLimit<runLimit)fail(400,'Invalid USD limit')
        const account=await identity()
        db.query('INSERT INTO permissions VALUES (?,?,?,?,?,?,1)').run(scope,account.userId,account.groupId,account.keyId,runLimit*1e6,totalLimit*1e6)
      },
      async revokeAutomation(assignment){
        db.query('UPDATE permissions SET active=0 WHERE scope=?').run(scopeOf(assignment))
      },
      async withAutomation(assignment,run,fn){
        const scope=scopeOf(assignment)
        if(!/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(run))fail(400,'Invalid run')
        const row=verify(scope)
        const key=await resume(row)
        return enter(key,async()=>{
          const owner=await identity()
          verify(scope,owner.userId)
          if(owner.groupId!==row.grp||owner.keyId!==row.key_id)fail(403,'Background group changed')
          return current.run({userId:assignment.userId,scope,run,rates:new Map()},fn)
        })
      }
    }
  }
}
