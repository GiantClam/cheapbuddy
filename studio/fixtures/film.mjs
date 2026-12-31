import {join} from 'node:path'
import {access,writeFile} from 'node:fs/promises'
import {packOpuscarFrame,unpackOpuscarFrame,parseOpuscarJob,runAccountOpuscarProgram} from '../fari/services/web/toonflow/account-opuscar-program.mjs'

// Only pinned renderer entry points can run. No project scripts, package
// installers, network steps or external assets. Each job has a private root.
const allowed=new Set(['setup-deps','animation-check','animation-still','animation-video','animation-encode','render-still','render-video','events','encode'])
const shell=s=>"'"+s.replaceAll("'","'\\''")+"'"
export async function filmRunner(runtime,root,tools){
  const lib=join(runtime,'apps/server/src/utils/workspace/opuscar/library')
  const animationPlaywright=join(lib,'node_modules/playwright-core')
  const chrome='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  if(process.env.CB_TEST_FIXTURES!=='local-only')throw Error('Restricted to local fixtures')
  for(const file of [chrome,join(animationPlaywright,'package.json'),join(lib,'.venv/.lemo-core'),join(lib,'node_modules/.lemo-ok')]){
    try{await access(file)}catch{return undefined}
  }
  process.env.PLAYWRIGHT_CHROME=chrome
  const node=join(root,'render-node')
  const profile='(version 1)(allow default)(deny network-outbound)(allow network-outbound (remote ip "localhost:*"))(allow network-outbound (remote unix-socket))'
  await writeFile(node,'#!/bin/sh\nexec /usr/bin/sandbox-exec -p '+shell(profile)+' /opt/homebrew/bin/node "$@"\n',{flag:'wx',mode:0o500})
  let checked=false
  return async function render(frame,signal,{onProgress}={}){
    const {fields}=unpackOpuscarFrame(frame)
    const {step}=parseOpuscarJob(fields)
    if(!allowed.has(step))return packOpuscarFrame({exitCode:69,outputTail:'Local rendering only. This step needs the isolated production worker.'},[])
    if(step==='animation-check'&&checked)return packOpuscarFrame({exitCode:0,outputTail:'Local browser checked on this worker.'},[])
    const result=await runAccountOpuscarProgram(frame,{lib,animationPlaywright,node,runtime,scratch:root,signal,renderWorkers:2,onProgress,...tools})
    if(step==='animation-check'&&unpackOpuscarFrame(result).fields.exitCode===0)checked=true
    return result
  }
}
