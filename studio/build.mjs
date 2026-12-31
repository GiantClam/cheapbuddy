import {cpSync, mkdirSync, readFileSync, writeFileSync, existsSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {resolve, dirname, join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {readdirSync} from 'node:fs'
import {patchAcceptance} from './market/acceptance.mjs'
import {installCanvasRoute} from './bridge/canvas.mjs'
import {installInputs} from './checks/input-build.mjs'
import {installContext} from './checks/context-build.mjs'
import {installRetention} from './checks/retention-build.mjs'
import {patchSessionTitle} from './checks/session-title-build.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const local = join(root, '.local')
const runtime = join(local,'runtime')
const fari = join(root,'studio/fari/services/web/toonflow')
const env = {...process.env, BUN_INSTALL_CACHE_DIR:join(local,'bun-cache'),PATH:join(local,'bin')+':'+process.env.PATH}
const exec = (cmd,args,cwd=runtime,extra={}) => execFileSync(cmd,args,{cwd,env:{...env,...extra},stdio:'inherit'})
if (readFileSync(join(fari,'upstream.rev'),'utf8').trim()!=='2112d7cd65374d11ce67f64790705618c261f597') throw Error('Check upstream.rev before building')
if (execFileSync('bun',['--version'],{env,encoding:'utf8'}).trim()!=='1.4.5') throw Error('Bun 1.4.5 required')
mkdirSync(local,{recursive:true})
if(!process.argv.includes('--resume')) {
  if(existsSync(runtime)) throw Error('Select a clean .local/runtime or use --resume after a successful overlay')
  cpSync(join(root,'studio/toonflow'),runtime,{recursive:true,verbatimSymlinks:true})
  const lock=join(runtime,'bun.lock')
  writeFileSync(lock,readFileSync(lock,'utf8').replaceAll('http://registry.npm.taobao.org/','https://registry.npmjs.org/').replaceAll('https://registry.npmmirror.com/','https://registry.npmjs.org/'))
  exec('bun',['install','--ignore-scripts','--frozen-lockfile','--registry','https://registry.npmjs.org'])
  for (const part of ['web','agent','assets','3d','adventure','safety']) {
    exec(process.execPath,[join(fari,'deploy/brand-'+part+'.mjs'),runtime])
  }
  writeFileSync(join(local,'overlay.stamp'),'patched\n')
}
if (!existsSync(join(local,'overlay.stamp'))) throw Error('Incomplete Fari overlay')
// No wildcard listener on a developer machine. Leave both input trees immutable.
const file=join(runtime,'apps/server/src/utils/multiTenant/runtime.ts')
const src=readFileSync(file,'utf8').replace('gateway.listen(creationPort, "0.0.0.0")','gateway.listen(creationPort, "127.0.0.1")')
if (!src.includes('gateway.listen(creationPort, "127.0.0.1")')) throw Error('Unknown creation listener')
writeFileSync(file,src)
const inputs=join(runtime,'apps/server/src/utils/ai/textInputs.ts')
const textInputs=readFileSync(inputs,'utf8')
const marker='export function textInputs(provider: Provider, modelId: string): TextInput[] | undefined {'
if(!textInputs.includes(marker))throw Error('Unknown upstream modality resolver')
if(!textInputs.includes('CB_STUDIO_ROUTES'))writeFileSync(inputs,textInputs.replace(marker,marker+`
  if (process.env.CB_BRIDGE_ORIGIN && provider.apiUrl === process.env.CB_BRIDGE_ORIGIN + "/v1") {
    const configured = JSON.parse(process.env.CB_STUDIO_ROUTES || "[]") as Array<{id:string; modalities?:string[]}>;
    const matched = configured.filter(m=>m.id === modelId);
    const inputs:TextInput[] = ["text"];
    if (matched.length && matched.every(m=>m.modalities?.includes("image"))) inputs.push("image");
    return inputs;
  }`))
installRetention(runtime)
installContext(runtime)
installInputs(runtime)
const a2a=join(runtime,'apps/server/src/agent/a2a/fariProjectA2a.ts')
const a2aSource=readFileSync(a2a,'utf8')
if(!a2aSource.includes('CB_LOCAL_ADAPTER')){
  const next=a2aSource.replace('const origin = "https://studio.farivideo.com";',
    'const origin = process.env.CB_LOCAL_ADAPTER ?? "https://studio.farivideo.com";')
  if(next===a2aSource)throw Error("Unknown A2A origin")
  writeFileSync(a2a,next)
}
installCanvasRoute(runtime)
const agentPath=join(runtime,'apps/server/src/agent/runtime/index.ts')
const routePath=join(runtime,'apps/server/src/routes/workspaces/fariStudioModes.ts')
const delivery=patchAcceptance(readFileSync(agentPath,'utf8'),readFileSync(routePath,'utf8'))
writeFileSync(agentPath,patchSessionTitle(delivery.agentSource))
writeFileSync(routePath,delivery.routeSource)
// @types/node in the upstream lock keeps stream option types private. Infer
// the overloads from the public API instead, without changing runtime checks.
const streams = join(runtime,'packages/file/src/index.ts')
const streamSource = readFileSync(streams,'utf8')
if (streamSource.includes('native.ReadStreamOptions')) {
  writeFileSync(streams,streamSource.replaceAll('native.ReadStreamOptions','LocalReadOptions')
    .replaceAll('native.WriteStreamOptions','LocalWriteOptions')
    .replace('type PathStreamOptions<T>',`type LocalReadOptions = Exclude<Parameters<typeof native.createReadStream>[1],string | undefined>;
type LocalWriteOptions = Exclude<Parameters<typeof native.createWriteStream>[1],string | undefined>;
type PathStreamOptions<T>`))
}
if(!process.argv.includes('--bind-only')) {
  for (const kind of ['nodes','tools','ext']) {
    const packages=join(runtime,'packages',kind)
    for (const entry of readdirSync(packages).sort()) {
      const dir=join(packages,entry)
      if(existsSync(join(dir,'package.json'))) exec('bun',['run','build'],dir,{NODE_ENV:'production'})
    }
  }
  for (const app of ['server','web']) exec('bun',['run','build'],join(runtime,'apps',app))
}
