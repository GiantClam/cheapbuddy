// Loopback fixtures. These two RFC 2606 hosts never go over the network.
// Requests still travel through the native account, project, revision and approval checks.
import {randomUUID} from 'node:crypto'
export const mcpOrigin='https://mcp.cheapbuddy.test'
export const teamOrigin='https://team.cheapbuddy.test'
export async function connector(url,input,init={}){
  const req=new Request(input,init)
  req.signal.throwIfAborted()
  if(url.origin===teamOrigin&&req.method==='GET'&&url.pathname==='/.well-known/agent-card.json'){
    return Response.json({name:'CheapBuddy · Local continuity reviewer',description:'Local storyboard review',version:'1.0.0',
      supportedInterfaces:[{url:teamOrigin+'/rpc',protocolBinding:'JSONRPC',protocolVersion:'1.0'}],
      capabilities:{streaming:false},defaultInputModes:['text/plain'],defaultOutputModes:['text/plain'],skills:[]})
  }
  if(req.method==='DELETE'&&url.origin===mcpOrigin&&url.pathname==='/mcp')return new Response(null,{status:204})
  if(req.method!=='POST'||url.search||url.hash||url.username||url.password)return new Response(null,{status:403})
  const {id,method,params}=await req.json()
  const reply=result=>Response.json({jsonrpc:'2.0',id,result})
  if(url.origin===mcpOrigin&&url.pathname==='/mcp'){
    if(method==='initialize')return reply({protocolVersion:params.protocolVersion,capabilities:{tools:{}},serverInfo:{name:'CheapBuddy · Shot timer',version:'1.0.0'}})
    if(method==='notifications/initialized')return new Response(null,{status:202})
    if(method==='tools/list')return reply({tools:[{name:'shot_frames',description:'Compute the frame count of a shot locally.',
      inputSchema:{type:'object',required:['seconds','fps'],properties:{seconds:{type:'number',minimum:0,maximum:7200},fps:{type:'integer',minimum:1,maximum:120}},additionalProperties:false}}]})
    if(method==='tools/call'&&params?.name==='shot_frames'){
      const {fps,seconds}=params.arguments??{}
      if(Number.isInteger(fps)&&fps>0&&fps<=120&&Number.isFinite(seconds)&&seconds>=0&&seconds<=7200)
        return reply({content:[{type:'text',text:String(Math.round(fps*seconds))+' frames'}]})
    }
  }
  if(url.origin===teamOrigin&&url.pathname==='/rpc'&&['SendMessage','message/send'].includes(method)){
    const text=params.message?.parts?.find(part=>typeof part.text==='string')?.text?.trim()
    if(text)return reply({task:{id:randomUUID(),contextId:randomUUID(),status:{state:'TASK_STATE_COMPLETED'},
      artifacts:[{artifactId:randomUUID(),parts:[{text:'Local review · '+text.split(/\n+/).length+' lines. '+
        (/\d+\s*(s\b|秒)/i.test(text)?'Timing supplied.':'Add shot durations.')+' Check the transition and screen direction.'}]}]}})
  }
  return Response.json({jsonrpc:'2.0',id,error:{code:-32602,message:'Unsupported local operation'}},{status:400})
}
