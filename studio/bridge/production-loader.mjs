// Bun intercepts only the named, pinned module. The source tree and the
// standalone Fari reference build remain unchanged.
import {readFileSync} from 'node:fs'
export function adaptPricingScope(source){
  const from='atlasNanoReferences ? { ...quoted, atlasNanoReferences } : quoted).finally('
  if(!source.includes(from))throw Error('Unsupported Studio reference quote')
  const signature='signal?: AbortSignal, fresh = false, videoDurations?: number[]) {'
  if(!source.includes(signature))throw Error('Unsupported Studio pricing signature')
  return source.replace(signature,'signal?: AbortSignal, fresh = false, videoDurations?: number[],cbOrigin?:unknown) {')
    .replace(from,'atlasNanoReferences ? { ...quoted, atlasNanoReferences } : quoted,{directory,readReference,readPriceReference,signal,cbOrigin}).finally(')
}
export function adaptOrigin(source) {
  // Only use a turn already opened and authorized by conversationForTurn.
  // Never use a client-supplied skill, order, task, price or project path.
  const from='...(atlasEditImages && { atlasEditImages }) }, signal);\n    const billing=approvalBilling();'
  if(!source.includes(from))throw Error('Unsupported Studio quote source')
  // The pinned variant handlers omit the runtime policy argument used by
  // the rest of Studio. Resolve it per request, preserving original tier and
  // catalog checks, including on fresh authorization before confirm.
  const variants=source.indexOf('async function variantModels(')
  const end=source.indexOf('export async function stageStudioCanvasActions(')
  const block=source.slice(variants,end)
  const read='const catalog=await u.mediaGeneration.listMediaModels() as Model[];'
  if(variants<0||end<variants||block.split(read).length!==3)throw Error('Unsupported Studio variant policy')
  const scoped=block.replaceAll(read,read+'\n  const policy=normalizeStudioModelPolicy(await studioBillingBridge()?.getModelPolicy?.());')
    .replaceAll('isModelUnlockedForTier(model,tier)','isModelUnlockedForTier(model,tier,policy)')
  source=source.slice(0,variants)+scoped+source.slice(end)
  // Keep the provider's actual dollar amount beside the integer quota. Film
  // and canvas approvals have strict aggregate schemas, so leave those intact.
  const quoteCurrency='...(!req.body.filmPreview && !scope && !pricing?.variantPreview && typeof rawQuote.comparisonCostUsd==="number" && {comparisonCostUsd:rawQuote.comparisonCostUsd}),'
  source=source.replace(': { credits, maximum, revision: quote.data.revision,',match=>match+quoteCurrency)
    .replace('res.json(success(reused ?? { id, credits, expires:director?', 'res.json(success(reused ?? { '+quoteCurrency+' id, credits, expires:director?')
  // Show a common version only for a verified film batch. Never write it to
  // runs.revision. The original request hash and per-line ceiling stay bound.
  const display='revision: quote.data.revision,'
  if(source.split(display).length!==3)throw Error('Unsupported film price revision')
  source=source.replaceAll(display,'revision: rawQuote.batchRevision ?? quote.data.revision,')
  return source.replace(from,`...(atlasEditImages && { atlasEditImages }) }, signal,false,undefined,{
        project:item.id, batch:!!filmId||req.body.filmPreview===true, canvas:!!scope||!!pricing?.variantPreview, film:!!motionAudio || !!opuscarAudio, shot:origin?.continuationStep??((filmId||req.body.filmPreview===true)&&origin?1:undefined),
        session:origin?.session, user:origin ? conversation?.messages.find(m=>m.role==="user" && m.entryId===origin.turn) : undefined,
        template:origin && conversation ? studioTemplateRouteForTurn(conversation.messages,origin.turn,readStudioTemplateSelection) : undefined
      });
    const billing=approvalBilling();`)

}
// Preserve legacy UUIDs and allow exactly the two named production image
// identifiers. The native catalog and live membership checks still apply.
export function adaptVariantModels(source) {
  const original='models:z.array(z.uuid()).min(2).max(4)'
  if(!source.includes(original))throw Error('Unsupported Studio canvas variants')
  return source.replace(original,'models:z.array(z.union([z.uuid(),z.enum(["gpt-image-2.5","gpt-image-2.6"])])).min(2).max(4)')
}
const search='globalThis[Symbol.for("cheapbuddy.publicResearch")]'
export function adaptSearchTool(source){
  const visible='studioModel?.webSearch !== "off" ? [{'
  const execute='const result=await searchStudioWeb(query,signal,studioModel);'
  if(!source.includes(visible)||!source.includes(execute))throw Error('Unsupported Studio search tool')
  return source.replace(visible,`studioModel?.webSearch !== "off" && await ${search}?.available(studioModel?.modelId,studioPrompt,studioModel?.webSearch) ? [{`)
    .replace(execute,`const result=await ${search}.execute(query,currentText,studioPrompt,studioModel?.modelId,studioModel?.webSearch,signal);`)
    .replace('Never put private files or project data in the query.',"Copy an exact public phrase from the latest user's message. Never put private files or project data in the query.")
}
export function adaptAgentOptions(source){
  const manual='validateStudioAtlasOptions(configured.provider, configured.model.id, configured.model.maxOutputTokens, atlasOptions);'
  const route='const searchNeeded = !studioVisualInspectionRequested'
  if(!source.includes(manual)||!source.includes(route))throw Error('Unsupported Studio search controls')
  return source.replace(manual,`await ${search}.validate(options.modelId,configured.model.maxOutputTokens,atlasOptions,options.prompt);`)
    .replace(route,'const searchNeeded = autoRouting && !studioVisualInspectionRequested')
}
if(process.versions.bun && process.env.CB_BRIDGE_ORIGIN){
  const {plugin}=await import('bun')
  plugin({name:'cheapbuddy-quote-reference-scope',setup(build){
    build.onLoad({filter:/\/agent\/tools\/index\.ts$/},({path})=>({
      loader:'ts',contents:adaptSearchTool(readFileSync(path,'utf8'))
    }))
    build.onLoad({filter:/\/routes\/agent\.ts$/},({path})=>({
      loader:'ts',contents:adaptAgentOptions(readFileSync(path,'utf8'))
    }))
    build.onLoad({filter:/\/utils\/workspace\/studioCanvasActions\.ts$/},({path})=>({
      loader:'ts',contents:adaptVariantModels(readFileSync(path,'utf8'))
    }))
    build.onLoad({filter:/\/routes\/workspaces\/fariStudioModes\.ts$/},({path})=>({
      loader:'ts',contents:adaptOrigin(readFileSync(path,'utf8'))
    }))
    build.onLoad({filter:/\/utils\/media\/generation\.ts$/},({path})=>({
      loader:'ts',contents:adaptPricingScope(readFileSync(path,'utf8'))
    }))
  }})
}
