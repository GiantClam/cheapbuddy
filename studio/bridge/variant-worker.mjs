// Runs inside task-worker's isolated Bun instance under the same browser identity.
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {writeFileSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
export async function exerciseVariants({owner,runWithIdentity,project,call,tasks,http,server}){
  const {stageStudioCanvasActions,listStudioCanvasVariantModels}=await import('../../.local/runtime/apps/server/src/routes/workspaces/fariStudioModes.ts')
  const {actionPreviewInput}=await import('../../.local/runtime/apps/server/src/utils/workspace/studioCanvasActions.ts')
  const {directory,id:projectId}=project,file='Canvas.json'
  const target={projectId,directory,file},query='?'+new URLSearchParams(target)
  const seed={id:'lamp',type:'remote-textNode',position:{x:120,y:180},data:{label:'Lamp',textSnapshot:'An amber lamp by the window'}}
  writeFileSync(join(directory,file),JSON.stringify({toonflowCanvas:true,nodes:[seed],edges:[],viewport:{x:0,y:0,zoom:1}}))
  const access={owner:owner.id,project:projectId,directory,file,resolveFile:async path=>{
    assert.equal(path,file)
    return {directory,path:join(directory,path)}
  }}
  const graph=()=>call('/canvasGraph'+query)
  const available=await runWithIdentity(owner,()=>listStudioCanvasVariantModels(access))
  const models=available.map(m=>m.id).sort()
  assert.deepEqual(models,['gpt-image-2.5','gpt-image-2.6'])
  const action={op:'fanout_variants',source:{id:'lamp'},prompt:'A blue lamp in the window',models}
  const decision=(preview,keys=preview.items.map(item=>item.key))=>call('/canvasActions/decision','POST',{...target,id:preview.id,selected:keys})
  const quote=(id,expected=200)=>call('/canvasVariants/quote','POST',{...target,id},false,expected)
  const stage=async()=>{
    const {revision}=await graph()
    const input=actionPreviewInput.parse({file,revision,actions:[action]})
    assert.throws(()=>actionPreviewInput.parse({file,revision,actions:[{...action,models:[models[0],'unknown']}]}))
    await runWithIdentity(owner,()=>stageStudioCanvasActions(access,input,randomUUID(),()=>{}))
    const {preview}=await call('/canvasActions'+query)
    assert.equal(preview.items.filter(i=>i.model).length,2)
    assert.equal((await graph()).canvas.nodes.length,1)
    return preview
  }
  const first=await stage()
  await quote(first.id,409)
  await decision(first)
  assert.equal((await graph()).canvas.nodes.length,3)
  assert.equal((await decision(first)).replayed,true)
  await call('/canvasActions/undo','POST',{...target,id:first.id})
  await call('/canvasActions/undo','POST',{...target,id:first.id},false,409)
  assert.equal((await graph()).canvas.nodes.length,1)
  await quote(first.id,409)
  console.log('PASS native fanout preview, unaccepted branches rejected, decision replay, undo and repeated undo denial')
  const second=await stage()
  await decision(second)
  const id=second.id
  const stale=await quote(id)
  const current=await quote(id)
  const confirm=(token,expected)=>call('/canvasVariants/confirm','POST',{...target,id,token,confirmed:true},false,expected)
  assert.deepEqual(current.rows.map(r=>r.modelId).sort(),models)
  assert.equal(current.total,current.rows.reduce((sum,row)=>sum+row.credits,0))
  await confirm(stale.token,409)
  await confirm(current.token.slice(0,-1)+(current.token.endsWith('0')?'1':'0'),409)
  console.log('PASS dual model quote rows',models.join(', '),'total',current.total,'stale and malformed approvals rejected')
  const results=await Promise.all([0,1].map(()=>http('http://127.0.0.1:'+server.address().port+'/api/faristudio/canvasVariants/confirm',{
    method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({...target,id,token:current.token,confirmed:true})})))
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409])
  const accepted=(await results.find(r=>r.ok).json()).data.tasks
  assert.equal(accepted.length,2)
  for(const admission of accepted){
    assert.equal(admission.state,'accepted')
    const [output]=await tasks.wait(directory,admission.taskId,owner,AbortSignal.timeout(10000))
    assert.equal(output.mimeType,'image/png')
    const receipt=await call('/receipt?projectId='+projectId+'&taskId='+admission.taskId)
    assert.equal(receipt.status,'settled')
    assert.equal(receipt.charged,current.rows.find(r=>r.nodeId===admission.nodeId).credits)
  }
  await confirm(current.token,409)
  await quote(id,409)
  console.log('PASS concurrent confirmations 200/409, two PNG results and original branch receipts settled, no duplicate quote')
}
