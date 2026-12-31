// Build capabilities from Fari's pinned provider definitions. Never execute
// generated provider code when reading metadata. Configuration, scripts and
// unpublished cost data must not be serialized into a browser catalog.
import {createRequire} from 'node:module'
import {createVideoDefaults,managedVideoProviderSource} from '../fari/services/web/toonflow/video-models.mjs'
import {intents,supports} from '../fari/services/web/toonflow/deploy/modes/ui/quickMedia.ts'

const serverRequire=createRequire(new URL('../../.local/runtime/apps/server/package.json',import.meta.url))
const ids=['atlasStudio','atlasCreativeStudio','bailianStudio','bailianBeijingStudio','bailianWorldStudio']
function literal(node){
  if(['StringLiteral','NumericLiteral','BooleanLiteral'].includes(node.type))return node.value
  if(node.type==='NullLiteral')return null
  if(node.type==='UnaryExpression' && node.operator==='-' && node.argument.type==='NumericLiteral')return -node.argument.value
  if(node.type==='ArrayExpression')return node.elements.map(literal)
  if(node.type==='ObjectExpression')return Object.fromEntries(node.properties.map(prop=>{
    const key=prop.key?.name??prop.key?.value
    if(prop.type!=='ObjectProperty'||prop.computed||typeof key!=='string'||['__proto__','constructor','prototype'].includes(key))throw Error('Invalid model property')
    return [key,literal(prop.value)]
  }))
  throw Error('Non-literal provider model: '+node.type)
}
function capabilities(source) {
  const {parse}=serverRequire('@babel/parser')
  const definition=parse(source,{sourceType:'module',plugins:['typescript']}).program.body
    .find(node=>node.type==='ExportDefaultDeclaration').declaration
  const models=literal((definition.expression??definition).properties.find(prop=>prop.key.name==='models').value)
  return new Map(models.map(m=>[m.id,m]))
}
let pending
async function build(){
  const defaults=await createVideoDefaults()
  // Fari only enumerates metadata if the provider is present. A truthy
  // presence marker does not authorize execution. No real credential is read.
  const providers=await Promise.all(ids.map(async id=>({id,kind:'media',source:await managedVideoProviderSource(id),config:{apiKey:true}})))
  const routes=defaults.routes({routes:[]},providers).routes.filter(row=>row.type!=='text')
  const entries=new Map(providers.map(p=>[p.id,capabilities(p.source)]))
  const models=routes.map(route=>{
    const definition=entries.get(route.providerId).get(route.upstreamModelId)
    if(!definition||definition.type!==route.type)throw Error('Missing native model '+route.providerId+' / '+route.upstreamModelId)
    const {id,...metadata}=definition
    const model={...metadata,providerId:'multiTenant',providerLabel:route.providerId,routeId:route.id,modelId:route.id,
      studioDisplayId:route.type+'/'+id,nativeProviderId:route.providerId,upstreamModelId:id,label:definition.label||route.label,enabled:false,
      type:route.type,rules:definition.rules??[],supportsPrice:false,priceLabel:''}
    return {...model,intents:intents.filter(intent=>supports(model,intent))}
  })
  return models
}
// Q15: the pinned definitions serve the static disabled model list and the
// read-only reference browser. Never publish executable routes or tariff data.
export const nativeCatalog=async()=>structuredClone(await(pending??=build()))
