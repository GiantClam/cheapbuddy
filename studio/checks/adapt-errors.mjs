// Keep Fari's server and persisted diagnostics intact. The Studio bridge can
// return the same 401 for an expired viewer and for a revoked group key.
// Do not infer which credential failed or change retry/cost decisions here.
const session = [
  '请检查当前分组和 API Key，或用原账号重新登录后查看进度。',
  'Check the selected group and API key, or sign in again with the same account to view progress.',
  'Confira o grupo e a chave de API ou entre de novo com a mesma conta para ver o progresso.'
]
const funds = [
  '账户余额或当前分组额度不足。请核对余额和额度后重试。',
  'Insufficient funds or group quota. Check your account balance and the selected group’s quota before retrying.',
  'Saldo ou cota insuficiente. Confira o saldo e a cota do grupo antes de tentar novamente.'
]
const encoding = [
  '无法读取文本。请将文件保存为 UTF-8 或带 BOM 的 UTF-16 后重试。',
  'Unable to read this text file. Save it as UTF-8 or UTF-16 with a BOM and try again.',
  'Não foi possível ler o arquivo. Salve como UTF-8 ou UTF-16 com BOM e tente novamente.'
]
const modelFailure = [
  '模型请求失败，请稍后重试。',
  'Model request failed. Try again later.',
  'A solicitação ao modelo falhou. Tente novamente mais tarde.'
]
const label = values => values.map(x=>JSON.stringify(x)).join(', ')
function patch(source, needle, text) {
  if(!source.includes(needle))throw Error('Unrecognized Studio error presenter: '+needle.slice(0,48))
  return source.replaceAll(needle,()=>text)
}

// Call after adaptRecovery. Old conversation snapshots can contain the
// original messages, so translate those directly when rendering as well.
export function adaptErrors(adapt) {
  adapt('../agent/textAttachments.ts', source => patch(source,
    'import { decodeTextFile } from "@toonflow/server/documentFormats";',
    `import { decodeTextFile as decodeStudioText } from "@toonflow/server/documentFormats";
function decodeTextFile(bytes: Uint8Array): string {
  try { return decodeStudioText(bytes); }
  catch { throw new Error(words.value(${label(encoding)})); }
}`))

  adapt('../agent/conversation/messageList', source => {
    let result=patch(source, '{{ item.error }}', '{{ studio ? cheapBuddyMessageError(item.error) : item.error }}')
    result=patch(result, 'const displayedMessages =', `function cheapBuddyMessageError(text: string): string {
  switch (text) {
    case "积分余额不足，请充值后重试":
    case "积分余额不足，请充值后重试。":
      return studioWords.value(${label(funds)});
    case "登录已过期，请重新登录后重试":
    case "登录已过期。请重新登录查看进度。":
    case "Sign in again to view this conversation's progress.":
      return studioWords.value(${label(session)});
    case "模型请求失败，请稍后重试":
    case "模型请求失败，请稍后重试。":
      return studioWords.value(${label(modelFailure)});
    default: return text;
  }
}
const displayedMessages =`)
    return result
  })

  adapt('../agent/conversation', source => {
    let result=patch(source,'登录已过期。请重新登录查看进度。',session[0])
    result=patch(result,"Sign in again to view this conversation's progress.",session[1])
    return patch(result,'Entre novamente para ver o progresso desta conversa.',session[2])
  })
  adapt('FariStudioSessionBanner',source=>patch(
    patch(source,'登录已过期。请用原账号登录，核对分组后回到项目。草稿会保留 30 分钟。',
      '请核对分组和 API Key，或用原账号重新登录后回到项目。草稿会保留 30 分钟。'),
    'Sign in to the same account and confirm your group to reopen this project. Drafts are kept for 30 minutes.',
    'Check your group and API key, or sign back in to the same account to reopen this project. Drafts are kept for 30 minutes.'))
}
