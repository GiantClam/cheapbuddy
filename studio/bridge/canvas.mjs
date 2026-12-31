// Build only the two native Studio nodes which obtain and confirm a fresh
// price. Keep the upstream UMD files and the original web bundle untouched.
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {mkdirSync,cpSync,readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'

const read=file=>readFileSync(file,'utf8')
function patch(source,old,value) {
  if(source.split(old).length!==2) throw Error('Unexpected Studio canvas source: '+old)
  return source.replace(old,()=>value)
}

export function approvedNodes(source) {
  const before='const confirmed = await confirmMediaCost('
  source=patch(source,before,`const approved = new Map<NodeMediaPriceRequest, {maximum:number;revision:number}>();
    ${before}`)
  source=patch(source,'.then(verifiedStudioCanvasPrice)',`.then(raw => {
        const price = verifiedStudioCanvasPrice(raw) as (NodeMediaPrice & { revision: number; totalAmount:number }) | null;
        if (price) approved.set(request, { maximum:price.totalAmount, revision:price.revision });
        return price;
      })`)
  // Confirm uses the same request object for each item in the batch. Do not
  // persist the approval token on the node or expose it to another run.
  return patch(source,'const request = requests[index]!;',`const input = requests[index]!;
      const creditLimit = approved.get(input);
      if (requireEstimate && !creditLimit) throw new Error("请重新确认制作报价");
      const request = creditLimit ? { ...input, creditLimit } : input;`)
}
export function buildCanvas(runtime,adapt) {
  adapt('../generationCostDialog',source=>patch(source,'studioCostLabel("{0} 积分", { 0: amount })','amount + (/^zh/i.test(document.documentElement.lang) ? " 制作配额" : " quota units")').replace('import { translate as studioCostLabel } from "@toonflow/i18n/vue";',''))
  const target=join(runtime,'build/cheapbuddy-nodes')
  const edits=new Map()
  function edit(file,transform) {
    const path=join(runtime,'packages',file), source=read(path)
    edits.set(path,source)
    writeFileSync(path,transform(source))
  }
  mkdirSync(target,{recursive:true})
  cpSync(join(runtime,'build/nodes'),target,{recursive:true})
  try {
    edit('nodeShared/src/useNodeGeneration.ts',approvedNodes)
    edit('nodeScaffold/src/nodeAi.ts',source=>patch(source,
      'const key = getMediaPriceKey(input);',
      'const key = fresh && studioCatalog ? crypto.randomUUID() : getMediaPriceKey(input);'))
    const hash=createHash('sha256')
    for(const node of ['imageGenerationNode','videoGenerationNode']) {
      const cwd=join(runtime,'packages/nodes',node)
      const bin=join(runtime,'../bin')
      execFileSync(join(bin,'bun'),['run','build','--outDir',target],
        {cwd,env:{...process.env,NODE_ENV:'production',PATH:bin+':'+process.env.PATH},stdio:'inherit'})
      const script=read(join(target,node+'.umd.js'))
      if(!script.includes('creditLimit'))throw Error('Missing native canvas approval for '+node)
      hash.update(script)
    }
    writeFileSync(join(target,'revision'),hash.digest('hex'))
  } finally {
    for(const [file,source] of edits)writeFileSync(file,source)
  }
}

export function installCanvasRoute(runtime) {
  function apply(file,transform) {
    const path=join(runtime,'apps/server/src',file)
    const source=read(path)
    if(source.includes('// CheapBuddy canvas approval'))return
    writeFileSync(path,'// CheapBuddy canvas approval\n'+transform(source))
  }
  apply('app.ts',s=>{
    const match='if (dataDirectory && nodesRoot) await initializePlugins'
    const line=s.split('\n').find(line=>line.trim().startsWith(match))
    if(!line)throw Error('Unknown Studio node loader')
    return patch(s,line,`  let canvasRevision = pluginRevision;
  if (nodesRoot && process.env.CB_BRIDGE_ORIGIN) {
    nodesRoot = resolve(nodesRoot, "../cheapbuddy-nodes");
    const { readFile } = await import("node:fs/promises");
    canvasRevision = (pluginRevision ?? "") + ":" + await readFile(resolve(nodesRoot, "revision"), "utf8");
  }
${line.replace('pluginRevision','canvasRevision')}`)
  })
  apply('routes/ai/media/generate.ts',s=>{
    const old='if (creditLimit && (mediaType !== "3d" || !taskId || owner?.role !== "user" || !res.locals.multiTenantWeb)) {'
    return patch(s,old,`const canvas = process.env.CB_BRIDGE_ORIGIN && (mediaType === "image" || mediaType === "video")
    && nodeId && canvasPath && request.providerId === "multiTenant" && req.get("x-toonflow-workspace") === "1";
  if (creditLimit && ((!canvas && mediaType !== "3d") || !taskId || owner?.role !== "user" || !res.locals.multiTenantWeb)) {`)
      .replace('无效的 3D 报价确认','无效的制作报价确认')
  })
  // Mark estimates read-only. A fresh canvas offer is bound to its workspace.
  // No route can skip the gateway's owner, model, revision and maximum checks.
  for(const [file,marker,firm] of [
    ['price.ts','const price = await withStudioComparison(', 'fresh === true && !compareModels'],
    ['studioNativePriceComparison.ts','const quotes = await withStudioComparison(', 'false']
  ]) apply('routes/ai/media/'+file,s=>{
    const begin=s.indexOf(marker), end=s.indexOf(');\n',begin)
    if(begin===-1 || end===-1)throw Error('Unknown Studio price route')
    // Native comparisons contain nested callbacks; wrap only the price request.
    const call=file==='price.ts'?'u.mediaGeneration.getMediaPrice(cwd, mediaType, parsed.data, controller.signal, fresh, videoDurations)'
      :'u.mediaGeneration.getMediaPrice(cwd, mediaType, parsed.data, attempt, false, videoDurations)'
    s=patch(s,call,`canvasPrice(cwd, ${firm}, () => ${call})`)
    return s+`
function canvasPrice<T>(scope:string|undefined,firm:boolean,request:()=>Promise<T>):Promise<T> {
  if(!process.env.CB_BRIDGE_ORIGIN) return request();
  const billing = Reflect.get(globalThis, Symbol.for("fari.studio.billing"));
  if(!billing?.withCanvasQuote) throw Object.assign(new Error("报价不可用"), {status:503});
  return billing.withCanvasQuote(scope, firm, request);
}
`
  })
}
