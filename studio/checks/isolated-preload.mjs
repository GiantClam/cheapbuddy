// Test-only hooks in a separate Bun process. No modification of the shared runtime tree.
import { plugin } from 'bun'
import { readFileSync, existsSync, appendFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
const root=resolve(process.env.TEST_HOME)
if (!root.includes('/test-results/entry/live/run-') || !resolve(process.env.TOONFLOW_DATA_DIR).startsWith(root+'/')) throw Error('Isolated folder required')
globalThis.failTestSave=path=>{
  if(!path.startsWith(root+'/')||!existsSync(join(root,'capacity')))return
  const target=readFileSync(join(root,'capacity'),'utf8').trim()
  if((target==='attachment'&&path.includes('/assets/chat/'))||(target==='session'&&path.includes('/.agent/sessions/'))){
    appendFileSync(join(root,'events'),'ENOSPC '+target+'\n')
    throw Object.assign(Error('ENOSPC: no space left on device'),{code:'ENOSPC',status:507})
  }
}
plugin({
  name:'test-local-ports',
  setup(build){
    build.onLoad({filter:/\/multiTenant\/mode\.ts$/},({path})=>{
      const original=readFileSync(path,'utf8')
      if(!original.includes('const creationPort = 10888;'))throw Error('Unknown Studio listener')
      return {loader:'ts',contents:original.replace('const creationPort = 10888;', 'const creationPort = 14888;')}
    })
    build.onLoad({filter:/\/utils\/workspace\/files\.ts$/},({path})=>{
      const original=readFileSync(path,'utf8')
      if(!original.includes('await writeAtomic(path, content, { exclusive });'))throw Error('Unknown file writer')
      return {loader:'ts',contents:original.replace('await writeAtomic(path, content, { exclusive });','globalThis.failTestSave(path); await writeAtomic(path, content, { exclusive });')}
    })
  }
})
