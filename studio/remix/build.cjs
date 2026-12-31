const fs=require('node:fs'),path=require('node:path')
const root=path.resolve(__dirname,'../..'),market=root+(fs.existsSync(root+'/.local/remix/tools/node_modules/esbuild')?'/.local/remix/tools':'/.local/market'),web=process.env.REMIX_WEB || root+'/studio/fari/services/web',out=root+'/.local/remix/assets/'
const load=require('node:module').createRequire(market+'/package.json')
const host=__dirname+'/host.tsx',entry=__dirname+'/main.tsx'
const read=name=>fs.readFileSync(name,'utf8')
const aliases=['next/navigation','next/link','next/image','@/lib/account','@/lib/api','@/stores/auth-store','@/lib/session',
 '@/components/credits/credit-account-request','@/components/layout/share-reward-banner','@/components/paywall/paywall','@/components/create/generation-wallet-status']
function patch(page,src,reference){
  if(page.endsWith('/create/[id]/page.tsx'))src=src.replace('const payment = params.get("payment");','const payment = null;')
  if(!reference&&page.includes('/i18n/'))src=src.replace(/("fari\.(?:share\.caption\.\w+|watch\.tagline)":\s*")([^"]*)"/g,(_,key,v)=>key+v.replace(/\bfari\b/gi,'CheapBuddy')+'"')
  if(page.endsWith('/create/[id]/page.tsx')&&!reference){
    src='import {PhotoSteps} from "'+__dirname+'/steps.tsx";\nimport {request as cbRequest} from "'+host+'";\n'+src.replace('const pickPhoto = async',`
  const [photoLocked,lockPhotos]=useState(false)
  const [restoring,setRestoring]=useState(false)
  useEffect(()=>{
    if(!template?.id||historyTaskId||!slots.length)return
    let cancelled=false
    setRestoring(true)
    cbRequest('draft/'+template.id).then(async ({data})=>{
      const loaded=await Promise.all(data.map(async row=>{
        const r=await fetch(row.url,{cache:'no-store'})
        if(!r.ok)throw Error('PHOTO_EXPIRED')
        const blob=await r.blob()
        return [row.slot,{preview:row.url,file:new File([blob],'photo-'+row.slot,{type:blob.type})}]
      }))
      if(!cancelled)setPhotos(Object.fromEntries(loaded))
    }).catch(()=>{if(!cancelled)showToast(locale.startsWith('zh')?'恢复照片失败':'Could not restore photos')})
      .finally(()=>{if(!cancelled)setRestoring(false)})
    return ()=>{cancelled=true}
  },[template?.id,slots.length,historyTaskId])
  const clearPhotos=async()=>{
    setRestoring(true)
    try{await cbRequest('draft/'+template.id,'DELETE')
      Object.values(photos).forEach(p=>URL.revokeObjectURL(p.preview))
      setPhotos({});setHint("");setPhotoSafetyError(null)
    }catch{showToast(locale.startsWith("zh")?"清空失败，请重试":"Could not clear photos")}
    finally{setRestoring(false)}
  }
  const pickPhoto = async`).replace('if (!slots.some((slot)', 'if (photoLocked||restoring||!slots.some((slot)')
        .replace('disabled={templateLoading || templateLoadError || !allPhotosReady || prechecking || photoChecking}', 'disabled aria-describedby="cb-reason"')
        .replace('if (generationStarting.current) return;',`showToast(locale.startsWith("zh")?"制作暂不可用":"Creation unavailable");return;`)
        .replace('if (appSurface || quickRemix)', 'if (appSurface || quickRemix || !historyTaskId)')
        .replace('disabled={templateLoading || !template || templateLoadError || photoChecking || stage !== "idle"}','disabled={photoLocked||restoring||templateLoading || !template || templateLoadError || photoChecking || stage !== "idle"}')
        .replace(/\{quickRemix && template && stage === "idle" && \([\s\S]*?(?=\{reviewRemixFrames && \()/,`{template&&stage==="idle"&&<PhotoSteps key={template.id} templateId={template.id} ready={allPhotosReady}
              versions={Object.keys(photos).map(slot=>new URL(uploadedPhotoURLs.current.get(photos[slot].file)||photos[slot].preview,location.origin).pathname)}
              disabled={photoChecking||restoring||templateLoading||templateLoadError} lockPhotos={lockPhotos} onClear={clearPhotos}/>}
            `)
        .replace('templateSlug: template?.slug, credits: 0','templateSlug: template?.slug')
        .replace('const quickRemix = remixEntry && !appSurface;', 'const quickRemix = (remixEntry || !historyTaskId) && !appSurface;')
  }
  if(page.endsWith('/watch/[token]/page.tsx')){
    src=src.replace('import { headers } from "next/headers";','')
      .replace(/\/\/ Public, no-auth[\s\S]*?(?=  const catalog = native)/,'export default function WatchPage({share,token}){\n  const native=false;\n')
      .replace('<WatchTracker token={token} />','').replace('showSoundButton={!native}','showSoundButton={false}')
  }
  if(page.endsWith('/watch/[token]/page.tsx')&&!reference)src=src.replace(/wwwUrl\((MARKETING_PATHS\.\w+)\)/g,'$1')
  if(page.endsWith('/studio-remix-frame.tsx'))src=src
    .replace('window.location.replace(`/create/','window.location.replace(`/chat/remix/create/')
    .replace('"/login?reauth=1&next="','"/chat/?next="')
  if(page.endsWith('/history/page.tsx'))src=src.replace(/\/fari\/thumbs\/([\w-]+)-[a-f0-9]{12}\.webp/g,'/chat/remix/media/$1.webp')
  if(page.endsWith('/history/page.tsx')&&!reference){
    src='import {Manage} from "'+entry+'";\n'+src.replace('<Link key={item.id} href={href}', '<article className="cb-work" key={item.id}><Link href={isTask&&task.remix&&["processing","pending"].includes(task.status)?"/create/"+task.template_id+"?entry=remix":href}')
      .replace('</Link>\n              );','</Link>{isTask&&<Manage task={task}/>}</article>\n              );')
  }
  if(!reference&&page.endsWith('/safety-dialogs.tsx'))src=src
    .replace('{c.reportSaved}',"{locale.startsWith('zh')?'已在本机保存举报，编号':'Report saved locally, reference'}")
    .replace('{c.aiTitle}',"{locale.startsWith('zh')?'保存照片到模板？':'Save photos to this template?'}")
    .replace('{c.aiIntro}',"{locale.startsWith('zh')?'仅保存在你当前登录的 CheapBuddy 账号中。':'Only saved to your signed-in CheapBuddy account.'}")
    .replace('<p>{c.aiChoice}</p>','')
    .replace(': c.aiAgree}',": locale.startsWith('zh')?'同意并保存':'Agree and save'}")
  if(!reference&&page.endsWith('/create/[id]/page.tsx'))src=src
    .replace('const reset = async (options: { preserveCurrentView?: boolean } = {}) => {', '$&\n    if(historyTaskId&&!options.preserveCurrentView){window.location.assign("/chat/remix/create/"+templateId+"?entry=remix&lang="+encodeURIComponent(locale));return;}')
    .replace('setError(friendlyProviderError(translateRef.current, task.error_message || "") || t("fari.create.errorGeneration"));',
      'setError(task.status==="cancelled"?(locale.startsWith("zh")?"制作已取消。":"Creation cancelled."):(locale.startsWith("zh")?"制作失败。":"Creation failed."));')
    .replace('onClose={() => setStage("idle")} title={t("fari.create.errorTitle")}', 'onClose={() => historyTaskId?void reset():setStage("idle")} title={t("fari.create.errorTitle")}')
    .replace(/<button type="button" onClick=\{\(\) => \{ if \(template\?\.id\) trackFunnelEvent\(template\.id, "generation_retry".*?<\/button>/,
      '<button type="button" className="create-error-retry" disabled>{locale.startsWith("zh")?"无法自动重试，请重新核价":"Check current prices before trying again"}</button>')
    .replace('&& (stage === "idle" || stage === "generating") && (\n              <p className="reference-start-note', '&& stage === "generating" && (\n              <p className="reference-start-note')
    .replace('{t("fari.create.browserPhotoSafety")}',"{locale.startsWith('zh')?'照片仅保存到当前账号，可清空。':'Photos are private to your account. Clear at any time.'}")
    .replace('const [template, setTemplate]', 'const [adaptedSeconds,setAdaptedSeconds]=useState(0); const [template, setTemplate]')
    .replace('setPipelineId(historyTaskId);\n            if (task.status === "completed") {',`setPipelineId(historyTaskId);
            if(task.remix&&["processing","pending"].includes(task.status)){
              window.location.replace("/chat/remix/create/"+templateId+"?entry=remix&lang="+encodeURIComponent(locale))
              return
            }
            if(task.status==="completed"){
              setAdaptedSeconds(task.remix?.seconds||0)`)
    .replace('template.duration > 0 &&','(adaptedSeconds || template.duration) > 0 &&')
    .replace('{template.duration.toLocaleString(locale)} s','{(adaptedSeconds||template.duration).toLocaleString(locale)} s{adaptedSeconds?(locale.startsWith("zh")?" · 无声":" · Silent"):""}')
    .replace('className="reference-preview-sound"', 'className="reference-preview-sound" data-preview={stage==="idle"||!!adaptedSeconds||undefined}')
  if(page.endsWith('/share-media.ts'))src=src.replaceAll('new URL(`/share/','new URL(`/chat/remix/share/')
  if(page.endsWith('/share-sheet.tsx'))src=src.replace('api.getTask(taskId).then','api.shareTask(taskId).then')
    .replace('setOrigin(window.location.origin);','setOrigin(window.location.origin+"/chat/remix");')
  if(page.endsWith('/quick-remix-references.ts'))src=src.replace('/fari/remix/','/chat/remix/media/').replace('filmFrames}/','filmFrames}-').replace('new Set([','new Set(["/chat/remix/media/"+film+".mp4",')
  if(page.endsWith('/public-watch-report.tsx')&&!reference)src=src.replace(/Help us keep FariVideo safe[^"]+/,'Submit a report for local review.').replace(/[^"\n]*24 小时[^"\n]*/g,'提交举报，供本机审核。')
  if(page.endsWith('/safety-dialogs.tsx')&&!reference)src=src.replaceAll('{precheck.purpose}','{disclosure.purpose}').replaceAll('{precheck.handling}','{disclosure.retention}').replace('{precheck.scope}','{disclosure.withdrawal}')
  if(page.endsWith('/studio-catalog-shell.tsx')&&!reference)src=src.replace(/^    \{ id: "purchase".*$/m,'')
  if(page.endsWith('/templates.ts')&&!reference)src=src.replace('raw.credits_cost ?? 20','0')
  if(page.endsWith('/first-party-telemetry.ts'))src=src.replace('export function recordFirstParty(path:string,payload:Record<string,unknown>):Promise<void> {','$& return Promise.resolve();')
  if(!reference&&page.endsWith('/public-watch-report.tsx'))src=src.replace(/(rateLimited|failed): "[^"]*novaeve\.ai[^"]*"/g,(line,kind)=>kind+': '+(/[\u4e00-\u9fff]/.test(line)?'"请稍后再试。"':'"Please try again later."'))
  if(!reference)src=src.replaceAll('Fari 账号','CheapBuddy 账号').replaceAll('Fari account','CheapBuddy account')
    .replace('?? "F"','?? "C"')
    .replace('window.location.href = appSurface ? "/templates" : STUDIO_INSPIRATION;','window.location.href = "/chat/remix/templates?lang="+locale;')
    .replace('window.location.replace(workflow.href);','setStudioWorkflow(true);')
    .replaceAll('/fari/logo-symbol.png','/cheapbuddy-mark.svg').replaceAll('Fari Video','CheapBuddy').replaceAll('FariVideo','CheapBuddy')
  return src
}
async function build(reference){
 const name=reference?'reference':'ui'
 const result=await load('esbuild').build({
  tsconfigRaw:{compilerOptions:{jsx:'react-jsx'}},entryPoints:[entry],outfile:out+name+'.js',bundle:true,jsx:'automatic',minify:true,charset:'utf8',metafile:true,
  nodePaths:[market+'/node_modules'],loader:{'.module.css':'local-css','.css':'empty'},logLimit:8,
  define:{__REFERENCE__:String(reference),'process.env.NODE_ENV':'"production"','process.env.NEXT_PUBLIC_API_URL':'"/chat/remix/api"','process.env':'{}'},
  alias:{react:market+'/node_modules/react','react-dom':market+'/node_modules/react-dom','zustand':market+'/node_modules/zustand','lucide-react':market+'/node_modules/lucide-react',...Object.fromEntries(aliases.map(x=>[x,host])),'@':web+'/src'},
  plugins:[{name:'remix',setup(build){
    build.onResolve({filter:/^\.\/(account|api|session|web-share-reward)$/},args=>({path:host}))
    if(!reference)build.onLoad({filter:/extended-ui-copy\.json$/},({path})=>({loader:'json',contents:read(path).replaceAll('Fari 账号','CheapBuddy 账号').replaceAll('Fari account','CheapBuddy account')}))
    build.onLoad({filter:/\/services\/web\/src\/.*\.tsx?$/},({path})=>({loader:path.endsWith('tsx')?'tsx':'ts',contents:patch(path,read(path),reference)}))
  }}]
 })
 const modules=read(out+name+'.css')
 const cssDir=web+'/src/styles/',files=Object.keys(result.metafile.inputs).filter(n=>n.endsWith('tsx'))
 const theme=load('tailwindcss/loadConfig')(market+'/web-tailwind.config.ts')
 const fonts=read(root+'/public/fari/design/light.css').replace(/url\("\.\/([\w.-]+)\.woff2"\)/g,(_,file)=>'url("data:font/woff2;base64,'+fs.readFileSync(root+'/public/fari/design/'+file+'.woff2').toString('base64')+'")')
 const common=read(cssDir+'globals.css')+fonts+['web-campaign','browser-redesign','studio-inspiration','template-gallery-web'].map(n=>read(cssDir+n+'.css').replace(/^@import.*$/gm,'')).join('\n')
 const css=await load('postcss')([load('tailwindcss')({...theme,content:files.map(file=>({raw:read(file),extension:'tsx'}))}),load('autoprefixer')]).process(common,{from:cssDir+'globals.css'})
 const brand=read(root+'/src/site-layout.css').split(':where(:root)')[0].replace(/url\('\.\/fonts\/([\w-]+\.woff2)'\)/g,(_,n)=>'url(data:font/woff2;base64,'+fs.readFileSync(root+'/src/fonts/'+n).toString('base64')+')')
 fs.writeFileSync(out+name+'.css',css.css+modules+(reference?'':brand+read(__dirname+'/../market/site-theme.css')+read(__dirname+'/theme.css')))
 console.log(name,files.length,'components')
}
fs.mkdirSync(out,{recursive:true})
;(async()=>{if(!process.argv.includes('--ui'))await build(true);await build(false)})().catch(e=>{console.error(e.message);process.exitCode=1})
