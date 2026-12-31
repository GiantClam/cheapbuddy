// Adapt the staged target only. The parent owns main-site sign-in and
// authorization; the original Studio holds drafts in its own tab storage.
function replace(source,match,value) {
  const result=source.replace(match,()=>value)
  if(result===source)throw Error('Unknown Studio recovery source: '+String(match).slice(0,80))
  return result
}
export function recoveryStorage(source) {
  source=replace(source,'const target = new URL("/studio/bridge?recover=1", webOrigin);',
    'const target = new URL("/chat/", webOrigin);')
  source=replace(source,'if (safeHash) target.hash = safeHash;',`const project = /^#\\/p\\/([a-f0-9-]{36})\\//i.exec(safeHash)?.[1];
    if(project)target.searchParams.set("project",project);`)
  source=replace(source,'if (now - parsed.savedAt > STAGE_TTL_MS) {',
    'if (parsed.savedAt > now || now - parsed.savedAt > STAGE_TTL_MS) {')
  source=replace(source,'if (parsed.directory !== scope.directory) {',
    'if (parsed.tabId !== scope.tabId || parsed.sessionFile !== scope.sessionFile || parsed.directory !== scope.directory) {')
  return source+`
const returnKey="cheapbuddy:chat-session-return:v1";
export function rememberChatReturn(project:string,owner:string,hash:string) {
  const route=sanitizeStudioWorkspaceHash(hash);
  const session=new URLSearchParams(route.split("?")[1]).get("session");
  try {
    sessionStorage.removeItem(returnKey);
    if(!project || !session) return true;
    if(!owner || !/^[\\w-]+\\.jsonl$/.test(session) || !route.startsWith("#/p/"+project+"/")) return false;
    const record=JSON.stringify({project,owner,session,tab:getStudioTabId(),at:Date.now()});
    sessionStorage.setItem(returnKey,record);
    return sessionStorage.getItem(returnKey)===record;
  } catch {return false;}
}
export function takeChatReturn(project:string,owner?:string) {
  if(!owner || !project) return;
  try {
    const data=JSON.parse(sessionStorage.getItem(returnKey) || "null");
    if(!data)return;
    sessionStorage.removeItem(returnKey);
    const age=Date.now()-data.at;
    if(data.project===project && data.owner===owner && data.tab===getStudioTabId() &&
      Number.isSafeInteger(age) && age>=0 && age<=STAGE_TTL_MS &&
      typeof data.session==="string" && /^[\\w-]+\\.jsonl$/.test(data.session))return data.session;
  }catch {return;}
}
`
}
export function recoverySession(source) {
  source=replace(source,'  stageRecoverySnapshot,','  stageRecoverySnapshot, rememberChatReturn,')
  // A refreshed parent account must still match the identity in this tab.
  source=replace(source,'if (controller.isExpired()) {\n        controller.clearExpired(true);',
    'if (controller.isExpired()) {\n        if (await controller.probeRecovery({manual:true}) !== "restored") return false;')
  source=replace(source,/export async function attemptSilentStudioRefresh\([\s\S]*?\n}\n\nexport function stageAllRecoveryDrafts/,
    `export async function attemptSilentStudioRefresh(_web?: string, _options?: {force?:boolean}) {
  // Only the parent may initiate the main-site login flow.
  return false;
}

export function stageAllRecoveryDrafts`)
  source=replace(source,'  window.location.assign(target);',`  if (window.parent === window || new URL(target).origin !== studioWebOrigin())
    return {ok:false,blockedReason:"missing_origin"};
  const projectId = new URL(target).searchParams.get("project") || "";
  if (!rememberChatReturn(projectId,readIdentity().userId || "",window.location.hash)) {
    studioSessionStageWarning.value="无法保存原对话的位置，请先复制重要文字。";
    return {ok:false,blockedReason:"storage_failed"};
  }
  window.parent.postMessage({type:"cheapbuddy:recover",projectId},studioWebOrigin());`)
  // A 401 while polling must also protect the draft, even if the parent
  // is still hidden and has not performed its periodic session check.
  source=replace(source,'if (marked && !wasExpired) {',
    'if (marked && !wasExpired) {\n    openStudioReauthModal();')
  source=replace(source,'  stageAllRecoveryDrafts();\n  studioSessionModalOpen.value = true;',`  const result=stageAllRecoveryDrafts();
  studioSessionStageWarning.value=result.ok ? "" : result.blockedReason==="unuploaded_files"
    ? "有文件尚未上传。请先移除待上传文件，登录后重新选择。"
    : "浏览器无法暂存草稿，请先复制重要文字。";
  studioSessionModalOpen.value = true;`)
  source=replace(source,'  const onReturn = () => {',`  window.addEventListener("message",event=>{
    if(studioExit.signal.aborted || window.parent===window || event.source!==window.parent ||
      event.origin!==studioWebOrigin() || event.data?.type!=="cheapbuddy:stage-expired")return;
    markStudioSessionExpired();
    if(!studioSessionModalOpen.value) openStudioReauthModal();
    if(studioSessionExpired.value && studioSessionModalOpen.value)
      window.parent.postMessage({type:"cheapbuddy:staged"},event.origin);
  },{signal:studioExit.signal});
  const onReturn = () => {`)
  return source.replace('当前存在尚未上传完成的本地文件。为避免文件丢失，请留在当前页，或使用下方「邮箱验证码原位登录」在当前页恢复连接。',
    '有文件尚未上传。请先移除待上传文件，登录后重新选择。')
    .replace('当前浏览器无法确认本机草稿暂存。请先复制重要文字，或使用「邮箱验证码原位登录」避免离开页面。',
      '浏览器无法暂存草稿，请先复制重要文字。')
}
export function recoveryBanner(source) {
  source=replace(source,/            <button type="button" class="secondaryAction" :disabled="busy" @click="otpOpen = !otpOpen">[\s\S]*?<\/button>/,'')
  source=replace(source,/        <form v-if="otpOpen[\s\S]*?<\/form>/,'')
  source=replace(source,/const otpOpen = ref\(false\);[\s\S]*?function dismissModal\(/,'function dismissModal(')
  source=replace(source,/async function sendOtp\(\)[\s\S]*?function reloadPage\(/,'function reloadPage(')
  return source.replaceAll('FariVideo','CheapBuddy')
    .replace('computed, onBeforeUnmount, ref','computed, ref')
    .replace('  clearStudioSessionExpired,\n','').replace('  getExpectedStudioUserId,\n','')
    .replace('登录凭证已超过安全有效期。在当前页面完成验证后将直接继续，当前草稿与画布内容完整保留。',
      '登录已过期。请用原账号登录，核对分组后回到项目。草稿会保留 30 分钟。')
    .replace('Your sign-in has reached its security limit. Verify right here to continue—your current draft and canvas stay intact.',
      'Sign in to the same account and confirm your group to reopen this project. Drafts are kept for 30 minutes.')
}
export function adaptRecovery(adapt) {
  adapt('studioRecoveryStaging.ts',recoveryStorage)
  adapt('studioAuthSession.ts',recoverySession)
  // Fari's native film recovery would navigate an expired stream inside
  // the iframe to /studio/bridge. Use the same staged modal as other 401s.
  adapt('studioAgentRecovery.ts',s=>replace(s,
    'if (studioExit.signal.aborted) return;',
    'if (studioExit.signal.aborted || (typeof window!=="undefined" && window.parent!==window)) return;'))
  adapt('FariStudioSessionBanner',recoveryBanner)
  adapt('FariStudioChat',s=>replace(s,
    'provide("fariInitialSession", () => route.params.projectId === props.project.id && typeof route.query.session === "string" ? route.query.session : undefined);',
    `import { takeChatReturn } from "./studioRecoveryStaging";
import { currentUser as chatOwner } from "@/stores/multiTenant";
let restoredChat:{owner:string;project:string;file:string}|undefined;
provide("fariInitialSession", () => {
  const owner=chatOwner.value?.id;
  const project=props.project.id;
  if(!owner || restoredChat?.owner!==owner || restoredChat?.project!==project)restoredChat=undefined;
  if(route.params.projectId!==project)return;
  if(typeof route.query.session==="string"){
    restoredChat=undefined;
    return route.query.session;
  }
  if(!restoredChat && owner){
    const file=takeChatReturn(project,owner);
    if(file)restoredChat={owner,project,file};
  }
  return restoredChat?.file;
});`))
}
