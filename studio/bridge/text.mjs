import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { randomUUID } from 'node:crypto'
import { BridgeError, account, authorize, check, readJson, upstreamError } from './account.mjs'
import { endpoints, plan } from './routing.mjs'

function modality(part) {
  const type = part?.type
  if (['image','image_url','input_image'].includes(type)) return 'image'
  if (['input_audio','audio','audio_url'].includes(type)) return 'audio'
  if (['video','video_url','input_video'].includes(type)) return 'video'
  if (['file','input_file','document'].includes(type)) return 'pdf'
}
function checkTextOptions(body) {
  if(body==null)return
  const selection=body.tool_choice
  if(selection!=null){
    const type=typeof selection==='string'?selection:selection.type
    check(['auto','none','required','any','tool','function'].includes(type) ||
      type==='allowed_tools' && Array.isArray(selection.tools) && selection.tools.every(t=>t?.type==='function'),
      403,'TOOL_UNAVAILABLE')
  }
  for(const option of ['audio','image_generation','video_generation','web_search_options','image_config',
    'output_modalities','mcp_servers','plugins','extra_body','provider_options',
    'web_search','enable_search','search_options','include_tool_usage','grounding','google_search','search_parameters','functions','function_call','computer_use_preview','file_search','connectors','tool_resources']) {
    check(body[option]==null,403,'TOOL_UNAVAILABLE')
  }
  for(const format of [body.response_format,body.text?.format]){
    if(format!=null)check(['text','json_schema','json_object'].includes(format?.type??format),403,'TOOL_UNAVAILABLE')
  }
  check(body.modalities == null || Array.isArray(body.modalities) && body.modalities.every(m=>m==='text'),
    403,'TOOL_UNAVAILABLE')
}
function describe(body,protocol) {
  const raw = protocol === 'responses' ? body.input : body.messages
  const turns = typeof raw === 'string' ? [{role:'user',content:raw}] : raw
  check(Array.isArray(turns) && turns.length && turns.every(t=>t && typeof t === 'object'))
  const last = turns.findLastIndex(m=>m.role === 'user')
  const inputs = [], history = new Set()
  let prompt = '', bound = false, sideEffect = false
  for (const [index,turn] of turns.entries()) {
    if (turn.role === 'tool' || turn.type === 'function_call_output') sideEffect = true
    const parts = Array.isArray(turn.content) ? turn.content : [{text:turn.content}]
    for (const part of parts) {
      if (part?.type === 'tool_result') sideEffect = true
      if (index === last && typeof part?.text === 'string') prompt += part.text
      const kind = modality(part)
      if (!kind) continue
      if (index === last && (kind === 'audio' || kind === 'video')) bound = true
      if (index !== last) history.add(kind)
      else inputs.push({dataType:kind})
    }
  }
  check(body.tools == null || Array.isArray(body.tools),403,'TOOL_UNAVAILABLE')
  checkTextOptions(body)
  checkTextOptions(body.params)
  const tools = Boolean(body.tools?.length)
  if (tools) check(Array.isArray(body.tools) && body.tools.every(t=>t?.type === 'function' ||
    protocol === 'messages' && !t?.type && t?.name && t?.input_schema),403,'TOOL_UNAVAILABLE')
  const toolName=tool=>tool.function?.name??tool.name
  const names=(body.tools??[]).map(toolName)
  check(names.every(name=>typeof name==='string'&&/^[a-zA-Z0-9_.:-]{1,128}$/.test(name)) &&
    new Set(names).size===names.length,403,'TOOL_UNAVAILABLE')
  if(body.tool_choice && typeof body.tool_choice==='object'){
    const choice=body.tool_choice
    const selected=choice.type==='allowed_tools'?choice.tools:['function','tool'].includes(choice.type)?[choice]:[]
    check(selected.every(t=>names.includes(toolName(t))),403,'TOOL_UNAVAILABLE')
  }
  const historyTokens = Math.ceil(Buffer.byteLength(JSON.stringify(turns.slice(0,last))) / 3)
  return {protocol,model:body.model,prompt,inputs,historyModalities:[...history],historyTokens,tools,
    toolNames:names,strictPdf:history.has('pdf') || inputs.some(i=>i.dataType === 'pdf'),bound,sideEffect}
}
function normalizeBody(input,route) {
  const messages = input.messages
  check(messages.every(m=>['user','assistant'].includes(m.role) && typeof m.content === 'string' && m.content))
  const params = input.params ?? {}
  const common = {model:route.id,stream:true,...params}
  if (route.protocol === 'messages') return {max_tokens:2048,...common,messages}
  if (route.protocol === 'responses') return {...common,input:messages}
  return {...common,messages,stream_options:{include_usage:true}}
}
function textEvents(event,protocol) {
  const events = []
  let text, usage, done = false
  check(!event.error && !['error','response.failed','response.incomplete'].includes(event.type),502,'UPSTREAM_STREAM_ERROR')
  if (protocol === 'chat') {
    text = event.choices?.[0]?.delta?.content
    usage = event.usage
  } else if (protocol === 'responses') {
    if (event.type === 'response.output_text.delta') text = event.delta
    usage = event.response?.usage
    done = event.type === 'response.completed'
  } else {
    if (event.type === 'content_block_delta' && event.delta?.type === 'text_delta') text = event.delta.text
    usage = event.usage ?? event.message?.usage
    done = event.type === 'message_stop'
  }
  if (typeof text === 'string' && text) events.push({type:'text',text})
  if (usage) {
    const input = usage.input_tokens ?? usage.prompt_tokens
    const output = usage.output_tokens ?? usage.completion_tokens
    const count = n => Number.isSafeInteger(n) && n >= 0 ? n : undefined
    events.push({type:'usage',inputTokens:count(input),outputTokens:count(output)})
  }
  if (done) events.push({type:'done'})
  return events
}
function safeText(text,ctx,auth) {
  return text.replaceAll(auth.secret,'[redacted]').replaceAll(ctx.token,'[redacted]')
}
async function write(res,text,signal) {
  signal.throwIfAborted()
  if (!res.write(text)) await once(res,'drain',{signal})
}
const frame = event => 'data: ' + JSON.stringify(event) + '\n\n'

async function forward(response,res,ctx,auth,route,meta,raw) {
  const type = response.headers.get('content-type') ?? ''
  if (!type.includes('text/event-stream')) {
    check(raw && type.includes('application/json'),502,'BAD_STREAM')
    const payload = await readJson(response.body,32*1024*1024)
    check(!payload.error,502,'UPSTREAM_STREAM_ERROR')
    res.setHeader('Content-Type','application/json')
    res.end(safeText(JSON.stringify(payload),ctx,auth))
    return
  }
  res.setHeader('Content-Type','text/event-stream;charset=utf-8')
  res.setHeader('X-Accel-Buffering','no')
  res.flushHeaders()
  if (!raw) await write(res,frame({type:'start',...meta}),ctx.signal)
  let pending = '', complete = false
  const decoder = new TextDecoder('utf-8',{fatal:true})
  async function emit(block) {
    const safe = safeText(block,ctx,auth)
    const data = safe.split(/\r?\n/).filter(l=>l.startsWith('data:')).map(l=>l.slice(5).trimStart()).join('\n')
    if (raw) {
      // Preserve the provider's event types, tool IDs, deltas and stop markers.
      if (data && data !== '[DONE]') {
        const parsed = JSON.parse(data)
        check(!parsed.error && !['error','response.failed'].includes(parsed.type),502,'UPSTREAM_STREAM_ERROR')
      }
      await write(res,safe + '\n\n',ctx.signal)
      return
    }
    if (!data || complete) return
    const events = data === '[DONE]' ? [{type:'done'}] : textEvents(JSON.parse(data),route.protocol)
    for (const event of events) {
      if (event.type === 'done') complete = true
      await write(res,frame(event),ctx.signal)
    }
  }
  for await (const bytes of response.body) {
    pending += decoder.decode(bytes,{stream:true})
    const blocks = pending.split(/\r?\n\r?\n/)
    pending = blocks.pop()
    check(pending.length < 8*1024*1024,502,'BAD_STREAM')
    for (const block of blocks) await emit(block)
  }
  pending += decoder.decode()
  if (pending.trim()) await emit(pending)
  check(raw || complete,502,'INCOMPLETE_STREAM')
  res.end()
}

export async function chat(ctx,res,auth,input,protocol) {
  const raw = Boolean(protocol)
  const opts = describe(input,protocol)
  if (!raw) {
    check(input.params == null || Object.getPrototypeOf(input.params) === Object.prototype)
    check(!input.tools && (input.web==null || [false,'off','auto'].includes(input.web)),403,'TOOL_UNAVAILABLE')
    Object.assign(opts,{preference:input.preference,params:input.params})
  }
  const candidates = plan(auth.routes,opts)
  if(ctx.studioPolicy && opts.prompt.trim()){
    const checkInput=await ctx.studioPolicy({userId:ctx.owner,stage:'input',kind:'text',value:opts.prompt,signal:ctx.signal})
    check(checkInput?.ok===true,503,'STUDIO_SAFETY_UNAVAILABLE')
  }
  let retries = 0, reason
  for (const [index,route] of candidates.entries()) {
    const payload = raw ? {...input,model:route.id} : normalizeBody(input,route)
    // The model config selects the protocol. The browser never supplies a URL or an upstream credential.
    const headers = {'Content-Type':'application/json',Authorization:'Bearer ' + auth.secret}
    if (route.protocol === 'messages') headers['anthropic-version']='2023-06-01'
    const body = JSON.stringify(payload)
    while (true) {
      if (index || retries) {
        ctx.account = await account(ctx)
        const live = await authorize(ctx,auth)
        check(live.secret===auth.secret && live.routes.some(row=>row.id===route.id && row.protocol===route.protocol),
          403,'MODEL_UNAVAILABLE')
      }
      const requestId = randomUUID()
      const response = await ctx.fetch(ctx.relayBase + endpoints.get(route.protocol), {
        method:'POST',headers:{...headers,'X-Request-ID':requestId},body,redirect:'error',
        signal:AbortSignal.any([ctx.signal,AbortSignal.timeout(ctx.streamTimeout)])
      })
      if (response.ok) {
        const meta = {model:route.id,protocol:route.protocol,groupId:auth.groupId,keyId:auth.keyId,requestId,
          retries,fallback:index,reason}
        res.setHeader('X-Request-ID',requestId)
        res.setHeader('X-CheapBuddy-Model',route.id)
        return forward(response,res,ctx,auth,route,meta,raw)
      }
      await response.body?.cancel()
      const reject = upstreamError(response.status)
      if (opts.sideEffect || ctx.signal.aborted || ![500,502,503,504,529].includes(response.status) || !ctx.confirmRetry) throw reject
      // Only a trusted server-side read of the *original* request can authorize retry.
      const receipt = await ctx.confirmRetry({requestId,userId:ctx.owner,keyId:auth.keyId,model:route.id,status:response.status})
      if (receipt?.requestId !== requestId || !['released','uncharged'].includes(receipt.billing) ||
          receipt.reason !== 'transient' || receipt.output !== false || receipt.sideEffect !== false) throw reject
      reason = receipt.reason
      if (index === 0 && retries === 0) {
        retries++
        await delay(ctx.retryDelay,undefined,{signal:ctx.signal})
        continue
      }
      if (index + 1 === candidates.length) throw reject
      break
    }
  }
}
