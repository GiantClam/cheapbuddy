// Used only by isolated-host.py --context. Synthetic local responses, trace only fixed labels.
import {existsSync as contextExists,readFileSync as contextRead} from 'node:fs'
function examplesReply(){
  if(!contextExists('scripted'))return
  return JSON.parse(contextRead('scripted','utf8')).reply
}
function examplesDelay(){
  if(!contextExists('scripted'))return 120
  return JSON.parse(contextRead('scripted','utf8')).delay??120
}
function handleContext(body,res){
  const states=contextExists('scripted')?JSON.parse(contextRead('scripted','utf8')):{}
  const messages=body.messages
  const index=messages.findLastIndex(item=>item.role==='user')
  const results=messages.slice(index+1).filter(item=>item.role==='tool')
  const tools=body.tools?.map(tool=>tool.function?.name)??[]
  const marker=/(?:A0[256]_[A-Z]+|ORBIT_\d)/g
  const unique=text=>Array.from(new Set(JSON.stringify(text).match(marker)??[])).sort()
  const task=states.steps?.[results.length]
  const last=messages[index]?.content
  const lastParts=Array.isArray(last)?last:[{type:'text',text:last??''}]
  const parts=lastParts.map(p=>{
    const raw=p.file?.file_data??p.image_url?.url??p.video_url?.url??p.input_audio?.data
    if(!raw)return {type:p.type,chars:p.text?.length??0,tokens:unique(p.text??'')}
    const value=Buffer.from(raw.slice(raw.indexOf(',')+1),'base64')
    return {type:p.type,bytes:value.length,digest:createHash('sha256').update(value).digest('hex').slice(0,16)}
  })
  const capture={
    step:states.name??'idle',
    parts,
    exposed:tools.filter(t=>['searchStudioAnchors','getStudioWorkContext','studio_plan_image','write','getStudioVideoBrief','proposeStudioMedia'].includes(t)),
    markers:unique(messages),toolResult:unique(results),
    accepted:results.filter(r=>JSON.stringify(r).includes('Project anchor lookup complete')).length,
    rejected:results.filter(r=>JSON.stringify(r).includes('unavailable in this turn')).length,
    call:task?.name
  }
  appendFileSync('context.ndjson',JSON.stringify(capture)+'\n')
  if(states.schemas)appendFileSync('schemas.ndjson',JSON.stringify(body.tools?.filter(t=>states.schemas.includes(t.function?.name)).map(t=>({name:t.function.name,schema:t.function.parameters})))+'\n')
  if(states.failure){res.writeHead(422,{'content-type':'application/json'});res.end(JSON.stringify({error:{message:'A06_LOCAL_REFUSAL'}}));return true}
  if(!task)return false
  const call={type:'function',id:'call_'+crypto.randomUUID().replaceAll('-',''),
    function:{name:task.name,arguments:JSON.stringify(task.args??{})}}
  const meta={id:'chatcmpl-'+crypto.randomUUID(),model:body.model,created:Math.floor(Date.now()/1000)}
  const usage={prompt_tokens:32,completion_tokens:17,total_tokens:49}
  if(!body.stream) {
    res.writeHead(200,{'content-type':'application/json','cache-control':'no-store'})
    res.end(JSON.stringify({...meta,object:'chat.completion',usage,
      choices:[{index:0,message:{role:'assistant',content:null,tool_calls:[call]},finish_reason:'tool_calls'}]}))
  }else{
    res.writeHead(200,{'content-type':'text/event-stream','cache-control':'no-store'})
    for(const delta of [{role:'assistant'},{tool_calls:[{index:0,...call}]},null]){
      const chunk={...meta,object:'chat.completion.chunk',
        choices:[{index:0,delta:delta??{},finish_reason:delta?null:'tool_calls'}],...(!delta&&{usage})}
      res.write('data: '+JSON.stringify(chunk)+'\n\n')
    }
    res.end('data: [DONE]\n\n')
  }
  return true
}
