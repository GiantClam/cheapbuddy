// The development worker only executes the releases signed at startup. A
// catalog entry, a skill manifest and every script path are checked separately.
import {execFileSync,spawn} from 'node:child_process'
import {mkdir,mkdtemp,realpath,readFile,rm,writeFile,utimes} from 'node:fs/promises'
import {join} from 'node:path'
import {createHash,generateKeyPairSync,sign} from 'node:crypto'
const shotTool=`export default {validateConfig(){return {}}, createTools(){return [{
  name:"shotFrames", label:"Shot duration", description:"Calculate the frame count for a shot.",
  parameters:{type:"object",required:["fps","seconds"],properties:{fps:{type:"integer"},seconds:{type:"number"}}},
  execute(_, {fps,seconds}) {
    if(!Number.isInteger(fps)||fps<1||fps>120||!Number.isFinite(seconds)||seconds<0||seconds>7200)throw Error()
    return {content:[{type:"text",text:String(Math.round(fps*seconds))+" frames"}]}
  }
}]}}`
const scripts={
  'frames.sh':['bash','set -eu\nprintf "%d\\n" "$(($1 * $2))" > "$FARI_SKILL_OUTPUT_DIR/frames.txt"\n'],
  'frames.ts':['bun','await Bun.write(process.env.FARI_SKILL_OUTPUT_DIR+"/frames.txt",String(+process.argv[2]*+process.argv[3])+"\\n")'],
  'frames.mjs':['node','import fs from "node:fs";fs.writeFileSync(process.env.FARI_SKILL_OUTPUT_DIR+"/frames.txt",String(+process.argv[2]*+process.argv[3])+"\\n")'],
  'frames.py':['python3','import sys,os\nwith open(os.environ["FARI_SKILL_OUTPUT_DIR"]+"/frames.txt","w") as f: f.write(str(int(sys.argv[1])*int(sys.argv[2]))+"\\n")\n']
}
const text='---\nname: shot-check\ndescription: Review a shot plan without external tools.\n---\nCheck continuity, framing and duration. List missing details before proposing edits.'
const canvas='/*! toonflowNode:{"displayName":"Shot checklist"} */\nwindow.toonflowNodes={};window.toonflowNodes.shotChecklist={template:"<div>Continuity · Timing · Framing</div>"};'
const sha=data=>createHash('sha256').update(data).digest('hex')
async function packaged(root){
  const dir=join(root,'frames')
  await mkdir(join(dir,'scripts'),{recursive:true})
  const files={'SKILL.md':'---\nname: frame-counter\ndescription: Count frames for whole seconds and fps.\n---\nRun scripts/frames.sh with seconds and fps. Export frames.txt.'}
  for(const [name,[,code]] of Object.entries(scripts))files['scripts/'+name]=code
  for(const [name,source] of Object.entries(files)){
    await writeFile(join(dir,name),source,{mode:0o600})
    await utimes(join(dir,name),1,1)
  }
  return execFileSync('/usr/bin/tar',['--format=ustar','-cf','-','-C',dir,...Object.keys(files)],{env:{COPYFILE_DISABLE:'1'}})
}
export async function signedExtensions(runtime,root) {
  const path=join(root,'catalog')
  await mkdir(path,{mode:0o700})
  const {accountExtensionSignedBytes,loadAccountExtensionCatalog}=await import(join(runtime,'apps/server/src/utils/plugins/fariAccountExtensionCatalog.mjs'))
  const {publicKey,privateKey}=generateKeyPairSync('ed25519')
  const entries=[]
  const runtimes=Object.entries(scripts).map(([name,[runtime]])=>({path:'scripts/'+name,runtime}))
  for(const [fields,data] of [
    [{id:'shot-check',kind:'skill',format:'md',name:'Shot plan review · 本地镜头检查'},text],
    [{id:'frame-counter',kind:'skill',format:'tar',name:'Frame count · 帧数报告',files:true,scripts:runtimes},await packaged(root)],
    [{id:'shotTimer',kind:'tool',name:'Shot timing · 镜头计时'},shotTool],
    [{id:'shotChecklist',kind:'node',name:'Shot checklist · 镜头检查表',files:true},canvas]
  ]){
    const manifest={version:'1.0.0',configKeys:[],files:false,...fields,digest:sha(data)}
    entries.push({manifest,signature:sign(null,accountExtensionSignedBytes(manifest),privateKey).toString('base64url')})
    await writeFile(join(path,manifest.digest+'.source'),data,{flag:'wx',mode:0o400})
  }
  const trust=join(path,'public.pem')
  await writeFile(join(path,'catalog.json'),JSON.stringify(entries),{mode:0o400})
  await writeFile(trust,publicKey.export({format:'pem',type:'spki'}),{mode:0o400})
  const releases=await loadAccountExtensionCatalog(path,trust)
  const runner=await createExecutor(runtime,root,releases)
  return {path,trust,runner}
}
async function createExecutor(runtime,root,releases){
  const plugins=join(runtime,'apps/server/src/utils/plugins')
  const bun=await realpath(process.execPath)
  const node=await realpath('/opt/homebrew/bin/node')
  const python=execFileSync('/usr/bin/python3',['-c','import sys;print(sys.executable)'],{encoding:'utf8'}).trim()
  const interpreters={node,bun,bash:'/bin/bash',python3:python}
  const profile=`(version 1)
    (allow default)
    (deny network*)
    (deny file-write*)
    (deny file-read-data)
    (allow file-read-data (literal "/") (subpath "/System") (subpath "/usr/lib") (subpath "/usr/share")
      (subpath "/dev") (subpath "/Library/Developer/CommandLineTools") (subpath "/Applications/Xcode.app")
      (subpath "/opt/homebrew/Cellar") (literal "/bin/bash") (literal "/private/etc/localtime")
      (literal (param "BUN")) (subpath (param "JOB")))
    (allow file-write* (subpath (param "JOB")) (literal "/dev/null"))`
  const sandbox=(cwd,cmd)=>['/usr/bin/sandbox-exec','-D','JOB='+cwd,'-D','BUN='+bun,'-p',profile,...cmd]
  async function execute(job,signal){
    const entry=releases.get((job.kind==='skill'?'frame-counter':'shotTimer')+'@1.0.0')
    if(!entry||entry.manifest.kind!==job.kind||entry.manifest.digest!==job.digest||job.files.length||Object.keys(job.config).length)
      return {ok:false,code:'RELEASE_DENIED'}
    const dir=await realpath(await mkdtemp(join(root,'ext-')))
    try{
      const bytes=await entry.readBytes()
      let command
      if(job.kind==='tool'){
        await writeFile(join(dir,'tool.mjs'),bytes)
        await writeFile(join(dir,'runner.mjs'),`import plugin from './tool.mjs'
          const input=JSON.parse(await Bun.stdin.text())
          const tools=await plugin.createTools({config:plugin.validateConfig({})})
          const result=input.method==='describe'?tools:await tools.find(t=>t.name===input.input.name).execute('local',input.input.arguments)
          console.log(JSON.stringify(result))`)
        command=[bun,'--no-env-file',join(dir,'runner.mjs')]
      }else{
        const {script,runtime:lang,args,outputs}=job.input
        if(job.skill.id!==entry.manifest.id||job.skill.format!=='tar'||!entry.manifest.scripts.some(r=>r.path===script&&r.runtime===lang)
          ||args.length!==2||!args.every(x=>/^[1-9]\d{0,3}$/.test(x))||+args[0]>7200||+args[1]>120
          ||outputs.length!==1||outputs[0]!=='frames.txt')return {ok:false,code:'INPUT_DENIED'}
        const {parseAccountSkill,accountSkillScript}=await import(join(plugins,'fariAccountSkill.ts'))
        const {files}=await parseAccountSkill(bytes,'tar',entry.manifest.id)
        accountSkillScript(files,{path:script,runtime:lang})
        const file=join(dir,script.slice('scripts/'.length))
        await writeFile(file,files.get(script),{mode:0o400})
        command=[interpreters[lang],...({python3:['-I','-B'],bash:['--noprofile','--norc'],bun:['--no-env-file']}[lang]||[]),file,...args]
      }
      const [file,...args]=sandbox(dir,command)
      const stdout=await new Promise((ok,fail)=>{
        const proc=spawn(file,args,{cwd:dir,signal,timeout:8000,killSignal:'SIGKILL',
          env:{HOME:dir,OPENSSL_CONF:'/dev/null',LANG:'C',TMPDIR:dir,FARI_SKILL_OUTPUT_DIR:dir},stdio:['pipe','pipe','pipe']})
        let data=''
        proc.stdout.on('data',b=>{data+=b;if(data.length>32768)proc.kill('SIGKILL')})
        if(process.env.CB_RUNNER_DIAGNOSTICS==='1')proc.stderr.pipe(process.stderr)
        else proc.stderr.resume()
        proc.stdin.on('error',()=>{})
        proc.stdin.end(JSON.stringify({method:job.method,input:job.input}))
        proc.once('error',fail)
        proc.once('close',(code,why)=>code===0?ok(data):fail(Error('Isolated tool failed '+code+' '+why)))
      })
      if(job.kind==='tool')return {ok:true,value:JSON.parse(stdout)}
      const report=await readFile(join(dir,'frames.txt'),'utf8')
      if(!/^\d+\n$/.test(report))throw Error('Invalid report')
      return {ok:true,value:{exitCode:0,stdout:'',stderr:'',truncated:false,outputs:[{path:'frames.txt',base64:Buffer.from(report).toString('base64')}]}}
    }catch(error){
      if(process.env.CB_RUNNER_DIAGNOSTICS==='1')console.error(error.message)
      throw error
    }finally{await rm(dir,{recursive:true,force:true})}
  }
  execute.skillRuntimes=Object.keys(interpreters)
  return execute
}
