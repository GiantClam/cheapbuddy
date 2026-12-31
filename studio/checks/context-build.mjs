import {readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {questionState} from './input-build.mjs'

// Apply only to the staged Fari checkout. Refuse to patch an unknown release.
function change(source,marker,steps){
  if(source.includes(marker))return source
  for(const [from,to] of steps){
    if(source.split(from).length!==2)throw Error('Unrecognized context component: '+from.slice(0,65))
    source=source.replace(from,()=>to)
  }
  return source
}

export function contextRoutes(source){
  // Browser search keeps its independent eight-result limit. A model request gets
  // one owner-scoped snapshot. Only public, digest-checked matches can leave it.
  return change(source,'function studioAnchorReaderForTurn(',[
    ['async function findProjectAnchors(scope: StudioAnchorScope, query: string, refs: readonly string[] = [], signal?: AbortSignal) {\n  checkAnchorScope(scope);\n  const rows = db().query<AnchorRow,[string,string]>(anchorRows + " ORDER BY id LIMIT 24").all(scope.owner, scope.project);',
    'function readAnchorRows(scope: StudioAnchorScope) {\n  checkAnchorScope(scope);\n  return db().query<AnchorRow,[string,string]>(anchorRows + " ORDER BY id LIMIT 24").all(scope.owner, scope.project);\n}\nasync function findProjectAnchors(scope: StudioAnchorScope, query: string, refs: readonly string[] = [], signal?: AbortSignal, snapshot?: AnchorRow[]) {\n  const rows = snapshot ?? readAnchorRows(scope);'],
    ['if (result.length === 8) break;\n  }\n  checkAnchorScope(scope);',
    'if (result.length === (snapshot ? 4 : 8)) break;\n  }\n  checkAnchorScope(scope);'],
    ['export async function findStudioCreatorAnchors(directory: string, query: string, refs: readonly string[], signal?: AbortSignal) {\n  const identity = currentIdentity();\n  if (!process.env.TOONFLOW_SHARED_INSTANCE_ID || identity?.role !== "user") return [];\n  const project = autoProject(directory, identity.id);\n  if (!project || !query.trim() && !refs.length) return [];\n  return (await findProjectAnchors({owner:identity.id,project,directory},query.slice(0,512),refs,signal)).slice(0,4)\n    .map(match => match.anchor);\n}',
    'export function studioAnchorReaderForTurn(directory:string) {\n'+
    '  const identity=currentIdentity();\n'+
    '  if (!process.env.TOONFLOW_SHARED_INSTANCE_ID || identity?.role!=="user") return;\n'+
    '  const project=autoProject(directory,identity.id);\n'+
    '  if (!project) return;\n'+
    '  const scope={owner:identity.id,project,directory};\n'+
    '  const rows=readAnchorRows(scope);\n'+
    '  return async (query:string,refs:readonly string[],signal?:AbortSignal) => {\n'+
    '    const actor=currentIdentity();\n'+
    '    if (actor?.role!=="user" || actor.id!==scope.owner || !query.trim() && !refs.length) return [];\n'+
    '    checkAnchorScope(scope);\n'+
    '    return (await findProjectAnchors(scope,query.slice(0,512),refs,signal,rows)).map(match=>match.anchor);\n'+
    '  };\n}']
  ])
}

export function contextAgent(source){
  const scoped=change(source,'const cbStatusOnly =',[
    ['const studioDecisionPending = () =>',
    'const cbStatusOnly = () => interactiveStudio && (latestStudioFollowup==="status" || currentRoute?.intentMode==="status" || latestStudioDecision?.action==="check_progress");\n    const studioDecisionPending = () =>'],
    ['if (studioDecisionPending() && !studioDecisionAllows(tool.name))',
    'if (cbStatusOnly() && !studioStatusReadTools.has(tool.name)) throw new Error("本轮只查询进度，不能修改作品或提交任务。");\n          if (studioDecisionPending() && !studioDecisionAllows(tool.name))'],
    ['let anchorSearchTurn: string | undefined;',
    'let anchorSearchTurn: string | undefined;\n'+
    '    type AnchorReader = ReturnType<typeof import("@/routes/workspaces/fariStudioModes").studioAnchorReaderForTurn>;\n'+
    '    let turnAnchors: { turn:string; read?:AnchorReader; results:LockedStudioAnchor[]; refined?:boolean } | undefined;\n'+
    '    const canSearchAnchors = () => studioAnchorsAllowed() && !studioReadOnly() && !cbStatusOnly() && !personalTurn() &&\n'+
    '      !adviceHint && !boardHint && !boardOnly && !studioCanvasEdits && currentRoute?.intentMode!=="advise";'],
    ['if (!turn || !studioAnchorsAllowed() || studioReadOnly() || adviceHint || boardHint || boardOnly ||\n              studioCanvasEdits || personalTurn() || anchorSearchTurn === turn)',
    'if (!turn || !canSearchAnchors() || anchorSearchTurn === turn)'],
    ['        try {\n          const modes = await import("@/routes/workspaces/fariStudioModes");\n          const query = anchorSearch?.turn === userMessageId ? anchorSearch!.query : studioTurnText;\n          anchors = await modes.findStudioCreatorAnchors(cwd, query, active.studioQueue?.followUp ? [] : studioAnchorReferences, signal);\n        } catch { signal.throwIfAborted(); }',
    '        if (canSearchAnchors() && userMessageId) {\n'+
    '          const turn=userMessageId;\n'+
    '          const refs=active.studioQueue?.followUp ? [] : studioAnchorReferences;\n'+
    '          try {\n'+
    '            if (turnAnchors?.turn!==turn) {\n'+
    '              turnAnchors={turn,results:[]};\n'+
    '              const modes=await import("@/routes/workspaces/fariStudioModes");\n'+
    '              turnAnchors.read=modes.studioAnchorReaderForTurn(cwd);\n'+
    '              turnAnchors.results=await turnAnchors.read?.(studioTurnText,refs,signal) ?? [];\n'+
    '              if (turnAnchors.results.length) anchorSearchTurn=turn;\n'+
    '            }\n'+
    '            // An explicit tool query can refine an empty automatic match on the same snapshot once.\n'+
    '            if (anchorSearch?.turn===turn && !turnAnchors.refined && !turnAnchors.results.length) {\n'+
    '              turnAnchors.refined=true;\n'+
    '              turnAnchors.results=await turnAnchors.read?.(anchorSearch.query,refs,signal) ?? [];\n'+
    '            }\n'+
    '            anchors=turnAnchors.results;\n'+
    '          } catch { signal.throwIfAborted(); }\n'+
    '        }'],
    ['      if (personalTurn()) context.tools = [];',
    '      if (context.tools && cbStatusOnly()) context.tools=context.tools.filter(t=>studioStatusReadTools.has(t.name));\n'+
    '      if (context.tools && (!canSearchAnchors() || anchorSearchTurn===userMessageId)) context.tools=context.tools.filter(t=>t.name!=="searchStudioAnchors");\n'+
    '      if (personalTurn()) context.tools = [];']
  ])
  return change(scoped,'const cbAdviceOnly =',[
    ['    const cbStatusOnly =',
    '    const cbAdviceOnly = () => interactiveStudio && (adviceOnly || adviceHint && /^(?:(?:请你?)?(?:仅|只)(?:给我?|提供|提)(?:一些|点)?(?:修改|优化)?建议|(?:please )?(?:only give advice|advice only)|(?:apenas sugestões|só sugestões))(?:[，,。.!！?？；;\\s]|$)/iu.test(studioTurnText.trim()));\n    const cbStatusOnly ='],
    ['if (adviceOnly ? !studioAdviceTool(tool.name, !!canvas, !!studioCanvasScope)',
    'if (cbAdviceOnly() ? !studioAdviceTool(tool.name, !!canvas, !!studioCanvasScope)'],
    ['      if (context.tools && cbStatusOnly())',
    '      if (context.tools && cbAdviceOnly()) context.tools=context.tools.filter(t=>studioAdviceTool(t.name,!!canvas,!!studioCanvasScope));\n      if (context.tools && cbStatusOnly())']
  ])
}

export function contextThreads(source){
  return change(source,'async function renameThread(',[
    ['import { IconCheck, IconChevronDown,','import { ElMessageBox } from "element-plus";\nimport { IconPencil, IconCheck, IconChevronDown,'],
    ['  delete: [item: { file: string; name: string }];','  rename: [file:string, name:string];\n  delete: [item: { file: string; name: string }];'],
    ['                <button type="button" class="threadDelete"',
    '                <button type="button" class="threadDelete threadRename" :disabled="loading" @click.stop="renameThread(item)"\n'+
    '                  :aria-label="renameLabel + \' · \' + item.name" :title="renameLabel"><IconPencil :size="15" aria-hidden="true" /></button>\n'+
    '                <button type="button" class="threadDelete"'],
    ['function requestDelete(item:',
    'const renameLabel=computed(()=>words.value("重命名对话","Rename chat","Renomear conversa"));\n'+
    'async function renameThread(item:{file:string;name:string}) {\n'+
    '  closePopover(false);\n'+
    '  const project=props.projectId;\n'+
    '  const value=await ElMessageBox.prompt(words.value("请输入对话名称","Enter a chat name","Digite o nome da conversa"),renameLabel.value,{\n'+
    '    inputValue:item.name, confirmButtonText:words.value("保存","Save","Salvar"), cancelButtonText:words.value("取消","Cancel","Cancelar"),\n'+
    '    inputValidator:s=>!!s?.trim() && s.trim().length<=80 || words.value("请输入 1–80 个字符的对话名称","Enter 1–80 characters","Use de 1 a 80 caracteres")\n'+
    '  }).catch(()=>null);\n'+
    '  if (value && props.surfaceActive && project===props.projectId && props.items.some(row=>row.file===item.file)) emit("rename",item.file,value.value.trim());\n'+
    '}\nfunction requestDelete(item:'],
    ['.threadDelete:hover {','.threadDelete.threadRename:hover { color:var(--fari-work-ink); }\n.threadDelete:hover {']
  ])
}

export function installContext(runtime){
  const files=[
    ['server/src/agent/runtime/index.ts',contextAgent],
    ['server/src/routes/workspaces/fariStudioModes.ts',contextRoutes]
  ]
  const results=files.map(([relative,transform])=>{
    const path=join(runtime,'apps',relative)
    const text=readFileSync(path,'utf8')
    return {path,before:text,after:transform(text)}
  })
  for(const {path,before,after} of results)if(before!==after)writeFileSync(path,after)
}

export function adaptContext(adapt){
  adapt('../agent/replyStream.ts',questionState)
  adapt('../agent/conversation/messageInput',source=>change(source,'data-edit-impact',[
    ['.projectPicks :deep(.el-tag__content)', '.projectPicks .el-tag__content'],
    ['class="editingBanner"><span>编辑消息</span>',
     'class="editingBanner"><span data-edit-impact>{{ locale.startsWith("zh") ? "重发将替换此处及以后的对话。可先创建分支保留原文。" : "Resending replaces this message and later replies. Branch first to keep them." }}</span>']
  ]))
  adapt('../agent/index',s=>change(s,':rename="renameConversation"',[
    [':forget="forgetConversation" :refresh="loadHistory"',':forget="forgetConversation" :refresh="loadHistory" :rename="renameConversation"']
  ]))
  adapt('FariStudioChat',s=>change(s,'@rename="rename"',[
    s.includes('provide("fariInitialSession", () => {')
      ? ['provide("fariInitialSession", () => {','provide("fariInitialSession", () => {\n  if(workspace.project?.directory!==props.project.directory)return;']
      : ['provide("fariInitialSession", () => route.params.projectId === props.project.id','provide("fariInitialSession", () => workspace.project?.directory === props.project.directory && route.params.projectId === props.project.id'],
    ['provide("fariSessionChanged", (session: string | undefined) => {\n  if (route.params.projectId !== props.project.id) return;',
     'provide("fariSessionChanged", (session: string | undefined) => {\n  if (workspace.project?.directory !== props.project.directory || route.params.projectId !== props.project.id) return;'],
    ['select, loading, forget, refresh }','select, loading, forget, refresh, rename }'],
    ['@delete="item => confirmDeleteSession(item, forget, refresh)"','@rename="rename"\n            @delete="item => confirmDeleteSession(item, forget, refresh)"']
  ]))
  adapt('FariStudioChatThreads',contextThreads)
}
