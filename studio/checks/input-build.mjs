import {join} from 'node:path'
import {readFileSync,writeFileSync} from 'node:fs'

// Keep the upstream sources unchanged. Only the staged CheapBuddy route uses these rules.
function transform(input,edits){
  for(const [before,after] of edits){
    if(input.includes(after))continue
    if(input.split(before).length!==2)throw Error('Unexpected Studio input implementation: '+before.slice(0,65))
    input=input.replace(before,()=>after)
  }
  return input
}

export function capabilities(source){
  return transform(source,[
    ['    if (matched.length && matched.every(m=>m.modalities?.includes("image"))) inputs.push("image");',
     '    // Only chat-completions has the corresponding native file, audio and video serializers.\n'+
     '    const supported:TextInput[] = provider.protocol==="openai-completions" ? ["image","pdf","audio","video"] : ["image"];\n'+
     '    for (const kind of supported) if (matched.length && matched.every(m=>m.modalities?.includes(kind))) inputs.push(kind);']
  ])
}
export function files(source){
  return transform(source,[
    ['function inspectHeader(bytes: Buffer, input: Input) {','export function inspectHeader(bytes: Buffer, input: Input) {']
  ])
}
// The original event mappers drop the explicit submission requirement and media slots.
// Keep them in both the live stream and restored session snapshot.
export function questionState(source){
  return transform(source,[
    ['question: event.question, options: event.options, fields: event.fields };',
     'question: event.question, options: event.options, fields: event.fields, '+
     '...("confirmBeforeSubmit" in event ? { confirmBeforeSubmit: event.confirmBeforeSubmit===true } : {}), '+
     '...("mediaSlots" in event && Array.isArray(event.mediaSlots) ? { mediaSlots:event.mediaSlots } : {}) };']
  ])
}
export function agentInputs(source){
  return transform(source,[
    ['    nativePdf = selected.inputModalities?.includes("pdf") ?? false;',
     '    nativePdf = selected.inputModalities?.includes("pdf") ?? false;\n'+
     '    // Check only the effective prefix of the active branch, before quota reservation.\n'+
     '    if (process.env.CB_BRIDGE_ORIGIN && sessionFile && !studioRecovery && !studioCaptionRef && !streamingBehavior) {\n'+
     '      const { studioHistoryModalities } = await import("@/utils/ai/studioAutoModel");\n'+
     '      const path = (await resolveWorkspacePath(cwd,".agent/sessions/"+sessionFile)).path;\n'+
     '      const prior = await getAgentSession(cwd,path);\n'+
     '      const turns = prior.messages;\n'+
     '      const before = resendFrom ? turns.findIndex(item=>item.entryId===resendFrom || item.id===resendFrom) : -1;\n'+
     '      const media = studioHistoryModalities(turns, prior.contextUsage?.studioTextContext ?? prior.studioTextContext, before<0?turns.length:before);\n'+
     '      for (const kind of media) if (kind==="video" || kind==="audio" || kind==="image") assertTextMedia(selected.inputModalities,kind,"历史消息");\n'+
     '    }'],
    ['import { pinQueueFiles, verifyQueueFiles } from "@/utils/workspace/studioQueueFiles";',
     'import { pinQueueFiles, verifyQueueFiles, inspectHeader } from "@/utils/workspace/studioQueueFiles";\n'+
     'import { reviewStudioDocument } from "@/utils/ai/studioSafety";'],
    ['      if (attachment.mimeType.startsWith("image/")) await reviewStudioImage("input", bytes, signal);',
     '      if (process.env.CB_BRIDGE_ORIGIN) {\n'+
     '        try { inspectHeader(bytes,attachment); }\n'+
     '        catch { throw Object.assign(new Error(attachment.name+" 的内容与媒体格式不符，请重新选择。"),{status:422}); }\n'+
     '      }\n'+
     '      if (attachment.mimeType.startsWith("image/")) await reviewStudioImage("input", bytes, signal);'],
    ['      const inline = !(nativePdf && readable === "application/pdf") && remainingDocumentChars > 0;',
     '      const inline = !(nativePdf && readable === "application/pdf") && remainingDocumentChars > 0;\n'+
     '      let reviewed:Buffer | undefined;\n'+
     '      if (readable && process.env.CB_BRIDGE_ORIGIN) {\n'+
     '        const pdf = readable==="application/pdf";\n'+
     '        if (pdf && nativePdf && info.size>5*1024*1024) throw Object.assign(new Error(attachment.name+" 超过原生 PDF 5 MiB 上限，请拆分或换用文档抽取。"),{status:400});\n'+
     '        reviewed=await readFile(path,{signal});\n'+
     '        if (pdf && (reviewed.toString("ascii",0,5)!=="%PDF-" || !reviewed.subarray(-2048).includes("%%EOF"))) throw Object.assign(new Error(attachment.name+" 不是完整的 PDF，请重新导出。"),{status:422});\n'+
     '        if (pdf && /\\/Encrypt\\s+(?:\\d+\\s+\\d+\\s+R|<<)/.test(reviewed.subarray(-65536).toString("latin1"))) throw Object.assign(new Error(attachment.name+" 有加密保护，请先解锁再上传。"),{status:422});\n'+
     '        await reviewStudioDocument("input",attachment.name,reviewed,readable,signal);\n'+
     '      }'],
    ['          const bytes = await readFile(path, { signal });\n          signal?.throwIfAborted();\n          if (bytes.length <= 8 * 1024 * 1024)',
     '          const bytes = reviewed ?? await readFile(path, { signal });\n          signal?.throwIfAborted();\n          if (bytes.length <= 8 * 1024 * 1024)'],
    ['        } catch { signal?.throwIfAborted(); }\n      }\n      attachmentContents.push',
     '        } catch {\n'+
     '          signal?.throwIfAborted();\n'+
     '          if (inline && process.env.CB_BRIDGE_ORIGIN) throw Object.assign(new Error(attachment.name+" 未能提取可读正文，请检查损坏、加密或纯扫描页，或改用原生 PDF。"),{status:422});\n'+
     '        }\n      }\n      attachmentContents.push'],
    ['          for (const [index, media] of source.references.entries()) {',
     '          for (const [index, media] of source.references.entries()) {\n'+
     '            if (process.env.CB_BRIDGE_ORIGIN && provider.apiUrl===process.env.CB_BRIDGE_ORIGIN+"/v1") {\n'+
     '              const type=media.dataType==="VIDEO"?"video":media.dataType==="AUDIO"?"audio":"image";\n'+
     '              assertTextMedia(inputModalities,type,typeof media.value==="string"?undefined:media.value.url);\n'+
     '            }']
  ])
}

export function installInputs(runtime){
  const filesToPatch=[
    ['utils/ai/textInputs.ts',capabilities],
    ['utils/workspace/studioQueueFiles.ts',files],
    ['agent/runtime/sessions.ts',questionState],
    ['agent/runtime/index.ts',agentInputs]
  ]
  const computed=filesToPatch.map(([name,fn])=>{
    const path=join(runtime,'apps/server/src',name)
    const original=readFileSync(path,'utf8')
    return {path,original,result:fn(original)}
  })
  for(const {path,result,original} of computed)if(result!==original)writeFileSync(path,result)
}
