import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { setImmediate } from 'node:timers/promises'
import { adaptRecovery,recoveryStorage } from './recovery.mjs'

const web = new URL('../../.local/runtime/apps/web/src/components/',import.meta.url)
const server = new URL('../../.local/runtime/apps/server/src/utils/workspace/',import.meta.url)
const source = name=>readFileSync(new URL('fariStudio/'+name,web),'utf8')
const { readAgentEvents,createReplyStream }=await import(new URL('agent/replyStream.ts',web))
const { readStudioReplayBranch,replayStudioRun }=await import(new URL('studioRunReplay.ts',server))
const { studioRunReceipt,studioRunOutcomes,hasAcceptedStudioRun }=await import(new URL('studioRunReceipt.ts',server))
const { recoveryForStudioTurn }=await import(new URL('fariStudio/studioRecoveryLink.ts',web))
const { queueFileProblem,queueTextMatches,restoreQueueFiles,queueFileKey }=await import(new URL('fariStudio/studioQueueAttachments.ts',web))
const { studioViewExitRunIds,studioAgentConnectionIssue,studioAgentReplySnapshot,studioRecoveryBackoffMs,STUDIO_RECOVERY_MAX_MISSES }=await import(new URL('fariStudio/studioAgentRecovery.ts',web))
const { createStudioAuthSessionController }=await import(new URL('fariStudio/studioAuthSessionCore.ts',web))
const staging = await import('data:text/javascript;base64,'+Buffer.from(stripTypeScriptTypes(recoveryStorage(source('studioRecoveryStaging.ts')))).toString('base64'))

test('cross-byte Chinese and emoji, multiple records and terminal done without newline',async()=>{
  const bytes=new TextEncoder().encode('{"type":"text","delta":"续🌿写"}\n\n{"type":"done"}')
  const response=new Response(new ReadableStream({start(controller){
    for(const byte of bytes)controller.enqueue(Uint8Array.of(byte))
    controller.close()
  }}))
  const events=readAgentEvents(response,new AbortController().signal)
  assert.deepEqual(await Array.fromAsync(events),[{type:'text',delta:'续🌿写'}])
})
test('89,999 ms remains pending, activity restarts the 90,000 ms deadline, then a recoverable timeout',async t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  let socket,settled=false
  const response=new Response(new ReadableStream({start(c){socket=c}}))
  const events=readAgentEvents(response,new AbortController().signal)
  const next=events.next().finally(()=>{settled=true})
  await setImmediate()
  t.mock.timers.tick(89999)
  await setImmediate()
  assert.equal(settled,false)
  socket.enqueue(new TextEncoder().encode('{"type":"text","delta":"中"}\n'))
  assert.equal((await next).value.delta,'中')
  settled=false
  const timeout=events.next().finally(()=>{settled=true})
  const check=assert.rejects(timeout,e=>e.transportInterrupted===true && studioAgentConnectionIssue(e)==='disconnected')
  await setImmediate()
  t.mock.timers.tick(89999)
  await setImmediate()
  assert.equal(settled,false)
  t.mock.timers.tick(1)
  await check
})
test('abort, abrupt EOF, terminal error, expired and forbidden remain distinct',async()=>{
  const abort=new AbortController()
  const pending=readAgentEvents(new Response(new ReadableStream()),abort.signal).next()
  abort.abort()
  await assert.rejects(pending,{name:'AbortError'})
  const read=response=>Array.fromAsync(readAgentEvents(response,new AbortController().signal))
  await assert.rejects(read(new Response('{"type":"text"}\n')),{transportInterrupted:true})
  await assert.rejects(read(new Response('{"type":"error","message":"refused"}\n')),{terminal:true,message:'refused'})
  for(const status of [401,403]){
    await assert.rejects(read(Response.json({message:'refused'},{status})),e=>
      !!e.terminal && studioAgentConnectionIssue(e)===(status===401?'expired':undefined))
  }
})
test('duplicate replacement checkpoints and tool status updates merge, raw deltas stay ordered',()=>{
  const reply={parts:[],streaming:true}
  const stream=createReplyStream(reply)
  stream.receive({type:'text',blockId:'a',delta:'起'})
  stream.receive({type:'text',blockId:'a',delta:'草'})
  for(let i=0;i<2;i++){
    stream.receive({type:'text',blockId:'a',content:'完整正文'})
    stream.receive({type:'tool',blockId:'b',tool:{id:'call',status:'running'}})
  }
  stream.receive({type:'tool',blockId:'b',tool:{id:'call',status:'done'}})
  stream.finish()
  assert.equal(reply.streaming,false)
  assert.equal(reply.parts.length,2)
  assert.equal(reply.content,'完整正文')
  assert.equal(reply.parts[1].tool.status,'done')
})
test('chat exit detaches, canvas exit ignores other tabs, background polls slow down and retries stop at five',()=>{
  assert.equal(studioViewExitRunIds('chat',new Set(['run']),'run'),undefined)
  assert.equal(studioViewExitRunIds('canvas',new Set(),'run'),undefined)
  assert.deepEqual(studioViewExitRunIds('canvas',new Set(['local','queued']),'remote','queued'),['local'])
  assert.equal(STUDIO_RECOVERY_MAX_MISSES,5)
  assert.deepEqual([0,1,2,3,4,5].map(n=>studioRecoveryBackoffMs(n,false)),[2000,2000,4000,8000,15000,15000])
  assert.equal(studioRecoveryBackoffMs(0,true),8000)
})
test('no reply from another session, branch or run can replace this turn',()=>{
  const reply={role:'assistant',content:'ok',replyTo:'turn'}
  const session={file:'a.jsonl',running:false,messages:[{role:'user',entryId:'turn',studioRun:{id:'run'}},reply]}
  for(const args of [['b.jsonl','run','turn'],['a.jsonl','run','other'],['a.jsonl','other','turn']])
    assert.equal(studioAgentReplySnapshot(session,...args),undefined)
  assert.equal(studioAgentReplySnapshot(session,'a.jsonl','run','turn').reply,reply)
  assert.equal(studioAgentReplySnapshot({...session,running:true,runId:'new'},'a.jsonl','run','turn'),undefined)
})

function journal(){
  const rows=[]
  const add=row=>rows.push({...row,id:'r'+rows.length,parentId:rows.at(-1)?.id??null})
  const custom=(customType,data)=>add({type:'custom',customType,data})
  add({type:'message',message:{role:'user',content:'private user text'}})
  custom('toonflowUserMessage',{studioRunId:'run',messageId:'r0'})
  for(let i=1;i<=33;i++)custom('fariStudioRunPartial',{id:'run',turnId:'r0',text:'snapshot '+i})
  for(let i=0;i<2;i++)custom('fariStudioToolStarted',{runId:'run',turnId:'r0',callId:'call',name:'local',args:'private tool input'})
  for(let i=0;i<2;i++)add({type:'message',message:{role:'toolResult',toolCallId:'call',toolName:'local',details:{toonflowInterrupted:true}}})
  add({type:'message',message:{role:'assistant',content:[{type:'thinking',text:'private'},{type:'text',text:'result'}]}})
  custom('fariStudioRunFinished',{id:'run',outcome:'stopped'})
  return rows
}
const encode=rows=>[{type:'session',version:3,id:'sid'},...rows].map(r=>JSON.stringify(r)).join('\n')
test('journal replay cursor pages are stable, exclude secrets and deduplicate tool receipts without inventing completion',()=>{
  const branch=readStudioReplayBranch(encode(journal()))
  const first=replayStudioRun(branch,'run')
  assert.equal(first.more,true)
  assert.equal(first.events.length,32)
  assert.equal(first.events.at(-1).type,'textCheckpoint')
  assert.equal(first.events[0].type,'accepted')
  const cursor={seq:32,entry:first.events.at(-1).cursor.split(':')[2]}
  const second=replayStudioRun(branch,'run',cursor)
  assert.equal(second.more,false)
  assert.equal(second.cursorMatched,true)
  assert.deepEqual(second,replayStudioRun(branch,'run',cursor))
  assert.deepEqual(second.events.map(item=>item.type),['textCheckpoint','textCheckpoint','toolStarted','toolResult','assistantSaved','finished'])
  assert.equal(second.events[3].outcome,'uncertain')
  assert.equal(second.events.at(-1).outcome,'stopped')
  assert.equal(second.events[0].seq,33)
  assert.doesNotMatch(JSON.stringify([first,second]),/private/)
  assert.equal(replayStudioRun(branch,'run',{...cursor,entry:'changed'}).cursorMatched,false)
  assert.equal(replayStudioRun(branch,'unknown'),undefined)
  assert.equal(studioRunReceipt('run',studioRunOutcomes(branch)).state,'stopped')
  assert.equal(studioRunReceipt('run',studioRunOutcomes(branch.slice(0,-1))).state,'interrupted')
  assert.equal(studioRunReceipt('run',new Map(),'run').state,'running')
  assert.equal(hasAcceptedStudioRun(branch,'run'),true)
})
test('damaged journal, duplicate run admission, rewritten branch and new unconfirmed turn are ineligible for continuation',()=>{
  const entries=journal()
  assert.equal(readStudioReplayBranch(encode(entries)+'\n{'),undefined)
  assert.equal(readStudioReplayBranch(encode([...entries,entries.at(-1)])),undefined)
  assert.equal(replayStudioRun([...entries,{...entries[1],id:'again',parentId:entries.at(-1).id}],'run'),undefined)
  assert.equal(replayStudioRun(readStudioReplayBranch(encode([...entries,{type:'message',id:'new',parentId:'r0',message:{role:'user'}}])),'run'),undefined)
  const row={role:'user',entryId:'turn',studioRun:{id:'run',state:'interrupted'},
    studioCheckpoint:{mode:'continue',scope:'text',partial:'saved',turnId:'turn',runId:'run'}}
  assert.equal(recoveryForStudioTurn([row]).receipt.id,'run')
  assert.equal(recoveryForStudioTurn([row,{role:'user'}]),undefined)
  for(const field of ['hasMedia','hasWrite','hasQuestion','uncertain','failed']){
    assert.equal(recoveryForStudioTurn([{...row,studioCheckpoint:{...row.studioCheckpoint,[field]:true}}]),undefined)
  }
})

function store(){
  const map=new Map()
  return {map,getItem:key=>map.get(key)??null,setItem:(key,value)=>map.set(key,value),removeItem:key=>map.delete(key)}
}
const scope={ownerUserId:'owner',directory:'p',sessionFile:'a.jsonl',tabId:'tab-123456'}
const snapshot={...scope,savedAt:100,prompt:'草稿',attachments:[{name:'a',role:'character',path:'p/a',mimeType:'image/png'}]}
test('staged drafts expire after 30 minutes, preserve uploaded references and role, never cross account, tab or conversation',()=>{
  const storage=store()
  const read=(update={},now=100)=>staging.readRecoverySnapshot({...scope,...update},storage,now)
  assert.deepEqual(staging.stageRecoverySnapshot(snapshot,storage),{ok:true,verified:true})
  assert.equal(read({tabId:'other'}).status,'empty')
  assert.equal(read({sessionFile:'other'}).status,'empty')
  assert.deepEqual(read({},1800100).snapshot,snapshot)
  assert.equal(read({},1800101).status,'empty')
  staging.stageRecoverySnapshot(snapshot,storage)
  assert.equal(read({},99).status,'empty')
  staging.stageRecoverySnapshot(snapshot,storage)
  assert.equal(read({ownerUserId:'other'}).status,'mismatch')
  assert.equal(read().status,'empty')
  for(const k of ['sessionFile','tabId','directory']){
    staging.stageRecoverySnapshot(snapshot,storage)
    storage.setItem([...storage.map.keys()][0],JSON.stringify({...snapshot,[k]:'other'}))
    assert.equal(read().status,'empty')
  }
  assert.equal(staging.stageRecoverySnapshot({...snapshot,hasUnuploadedLocalFiles:true},storage).blockedReason,'unuploaded_files')
  assert.equal(staging.stageRecoverySnapshot(snapshot,{setItem(){throw Error('quota')}}).blockedReason,'storage_failed')
  assert.equal(staging.stageRecoverySnapshot(snapshot,{setItem(){},getItem(){return ''}}).blockedReason,'storage_failed')
})
test('return origin is /chat/ plus project UUID only, original session is consumed once for the correct owner',t=>{
  const storage=store()
  Object.defineProperty(globalThis,'sessionStorage',{value:storage,configurable:true})
  t.after(()=>{delete globalThis.sessionStorage})
  const project='55c7af79-bb5c-4126-8a41-d61fdebac880'
  const hash='#/p/'+project+'/chat?session=abc.jsonl&turn=123&arbitrary=hidden'
  assert.equal(staging.buildSameTabStudioRecoverUrl('https://example.invalid',hash),'https://example.invalid/chat/?project='+project)
  assert.equal(staging.buildSameTabStudioRecoverUrl('https://example.invalid','#//other/redirect'),'https://example.invalid/chat/')
  const save=()=>assert.equal(staging.rememberChatReturn(project,'owner',hash),true)
  save()
  assert.equal(staging.takeChatReturn(project,'other'),undefined)
  save()
  assert.equal(staging.takeChatReturn('different','owner'),undefined)
  save()
  assert.equal(staging.takeChatReturn(project,'owner'),'abc.jsonl')
  assert.equal(staging.takeChatReturn(project,'owner'),undefined)
})
test('401 requires verified same owner and 403 alone does not imply expiry',async()=>{
  let userId='different',restored=0
  const ctrl=createStudioAuthSessionController({isActiveSession:()=>true,expectedUserId:()=>'owner',
    fetchSession:async()=>({ok:true,status:200,userId}),onRestored(){restored++}})
  assert.equal(ctrl.noteFailure({status:403}),false)
  assert.equal(ctrl.noteFailure({status:401}),true)
  assert.equal(await ctrl.probeRecovery({manual:true}),'mismatch')
  assert.equal(ctrl.isExpired(),true)
  assert.equal(restored,0)
  userId='owner'
  assert.equal(await ctrl.probeRecovery({manual:true}),'restored')
  assert.equal(restored,1)
})
test('staged build has parent-only recovery and no hidden OTP form',()=>{
  const patches=new Map()
  adaptRecovery((name,fn)=>patches.set(name,fn(source(name.endsWith('.ts')?name:name+'.vue'))))
  assert.doesNotMatch(patches.get('FariStudioSessionBanner'),/inlineOtpForm" @|fetch\("\/_fari\/reauth|otpOpen/)
  assert.match(patches.get('studioAuthSession.ts'),/event.source!==window.parent/)
  assert.match(patches.get('studioAuthSession.ts'),/event.origin!==studioWebOrigin/)
  assert.match(patches.get('studioAgentRecovery.ts'),/window.parent!==window/)
})

test('queue 4/5 items, 32 MiB and +1, document and raw text limits, same-size changed file rejected',async()=>{
  const check=files=>queueFileProblem(files,zh=>zh)
  const file=(size,mimeType='application/pdf')=>({file:{size},mimeType})
  const max=8*1024*1024
  const four=Array.from({length:4},()=>file(max))
  assert.equal(check(four),undefined)
  assert.match(check([...four,file(1)]),/4/)
  assert.match(check([...four.slice(1),file(max+1,'video/mp4')]),/32 MiB/)
  assert.match(check([file(max+1)]),/8 MiB/)
  assert.equal(check([file(400000,'text/plain')]),undefined)
  assert.match(check([file(400001,'text/plain')]),/400 KB/)
  assert.notEqual(queueFileKey([file(5)]),queueFileKey([file(5)]))
  const bytes=new TextEncoder().encode('one')
  const pin={path:'assets/chat/55c7af79-bb5c-4126-8a41-d61fdebac880.txt',name:'note.txt',mimeType:'text/plain',
    size:bytes.byteLength,sha256:Buffer.from(await crypto.subtle.digest('SHA-256',bytes)).toString('hex')}
  const [restored]=restoreQueueFiles([pin])
  assert.equal(await queueTextMatches(restored,bytes.buffer),true)
  assert.equal(await queueTextMatches(restored,new TextEncoder().encode('two').buffer),false)
})
