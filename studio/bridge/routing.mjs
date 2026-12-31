import {
  rankStudioChatModels, searchStudioTextModels, selectStudioAutoFallbacks
} from '../fari/services/web/toonflow/deploy/modes/ui/studioAutoModel.ts'
import { studioRoutingProfiles } from '../fari/services/web/toonflow/deploy/modes/ui/studioAutoPolicy.ts'
import {canResearch} from './search.mjs'
import { check, id, imageModel, videoModel } from './account.mjs'

export const endpoints = new Map([
  ['chat','/v1/chat/completions'], ['responses','/v1/responses'], ['messages','/v1/messages']
])
const modalities = new Set(['image','pdf','video','audio','text'])
const supported = new Set(['temperature','top_p','reasoning_effort','response_format','max_tokens','max_output_tokens','tool_choice','parallel_tool_calls'])
const rated = x => Number.isFinite(x) && x >= 0

// This allowlist is supplied by the server's verified per-group configuration.
// It is never populated from a browser's model picker or provider price card.
export function verifiedRoutes(routes) {
  check(Array.isArray(routes),503,'INVALID_ROUTES')
  return routes.filter(r => r?.enabled !== false).map(r => {
    check(typeof r.id === 'string' && /^[\w./:@+-]{1,256}$/.test(r.id) && !['auto','fari-auto'].includes(r.id) &&
      endpoints.has(r.protocol) && (!r.contextWindow || Number.isSafeInteger(r.contextWindow) && r.contextWindow > 0),
    503,'INVALID_ROUTES')
    check(r.allowedTools==null || Array.isArray(r.allowedTools) && r.allowedTools.every(name=>
      typeof name==='string' && /^[a-zA-Z0-9_.:-]{1,128}$/.test(name)),503,'INVALID_ROUTES')
    const rates = rated(r.inputPerMillion) && rated(r.outputPerMillion)
      ? {input:r.inputPerMillion,output:r.outputPerMillion} : undefined
    const cost = rates ? (2000 * rates.input + 512 * rates.output) / 1e6 : r.costUSD
    const seen = r.observation
    const observation = seen && Number.isInteger(seen.count) && seen.count >= 5 &&
      rated(seen.successRate) && seen.successRate <= 1 && rated(seen.p50)
      ? {modelId:r.id,count:seen.count,successRate:seen.successRate,p50:seen.p50} : undefined
    return {
      groupId:id(r.groupId), id:r.id, modelId:r.id, label:String(r.label || r.id), protocol:r.protocol,
      studioModelFamily:r.family || r.id, studioSupplier:r.supplier || '', studioWebSearch:canResearch(r),
      allowedTools:r.allowedTools==null?null:[...r.allowedTools],chatOnly:r.tools !== true, inputModalities:(r.modalities ?? ['text']).filter(x => modalities.has(x)),
      studioTokenRates:rates,studioCost:rated(cost) ? cost : undefined,contextWindow:r.contextWindow,
      reasoningLevels:r.reasoningLevels,observation,
      parameters:(r.parameters ?? []).filter(p=>supported.has(p))
    }
  })
}

export function preferences(input) {
  check(!input.preference || studioRoutingProfiles.includes(input.preference))
  return {profile:input.preference || 'balanced'}
}
function criteria(rows, input) {
  const {profile} = preferences(input)
  return {
    historyTokens:input.historyTokens || 0, requiresTools:input.tools !== false, requiresWebSearch:input.web === 'on',
    historyModalities:input.historyModalities ?? [],
    routing:{profile,observations:rows.flatMap(r => r.observation ? [r.observation] : [])}
  }
}
function publicModel(row) {
  return {id:row.id,label:row.label,protocol:row.protocol,family:row.studioModelFamily,
    supplier:row.studioSupplier,comparisonUSD:row.studioCost ?? null,tools:!row.chatOnly,webSearch:row.studioWebSearch,
    modalities:row.inputModalities,contextWindow:row.contextWindow,parameters:row.parameters,observation:row.observation}
}
export function catalog(auth, query) {
  const rows = searchStudioTextModels(auth.routes,query.q || '')
  const ranked = rankStudioChatModels(rows,'',[],criteria(rows,{...query,tools:false}))
  const unique = new Map()
  for (const row of ranked) if (!unique.has(row.studioModelFamily)) unique.set(row.studioModelFamily,row)
  const recommended = [...unique.values()].slice(0,5)
  const current = rows.find(r=>r.id === query.current)
  if (current && !recommended.includes(current)) recommended.splice(4,1,current)
  return {groupId:auth.groupId,keyId:auth.keyId,models:rows.map(publicModel),recommended:recommended.map(publicModel),
    mediaModels:auth.productionModels ? [...auth.productionModels].filter(model=>imageModel(model)||videoModel(model)) : []}
}
export function plan(rows, opts) {
  const allowed = rows.filter(r => (!opts.protocol || r.protocol === opts.protocol) &&
    (!opts.params || Object.keys(opts.params).every(k => r.parameters.includes(k))) &&
    (!opts.tools || !r.chatOnly && (!r.allowedTools || opts.toolNames?.every(name=>r.allowedTools.includes(name)))) && (!opts.strictPdf || r.inputModalities.includes('pdf')))
  const conditions = criteria(allowed,opts)
  const rank = candidates => rankStudioChatModels(candidates,opts.prompt ?? '',opts.inputs ?? [],conditions)
  const automatic = !opts.model || ['auto','fari-auto'].includes(opts.model)
  if (!automatic) {
    const choice = rank(allowed.filter(r=>r.id === opts.model))[0]
    check(choice,403,'MODEL_UNAVAILABLE')
    return [choice]
  }
  const ranked = rank(allowed.filter(r=>!r.chatOnly))
  check(ranked.length,403,'NO_COMPATIBLE_MODEL')
  const first = ranked[0]
  if (opts.bound || first.studioCost === undefined) return [first]
  const eligible = ranked.filter(r=>r.studioCost !== undefined)
  const alternatives = selectStudioAutoFallbacks(eligible,first.id)
  return [first,...alternatives.map(model => eligible.find(r=>r.id === model && !r.chatOnly))]
}
