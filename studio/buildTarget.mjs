import {readFileSync,writeFileSync,readdirSync,copyFileSync,unlinkSync,constants} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {resolve,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {adaptOnlineTemplates} from './remix/workbench.mjs'
import {adaptTemplateGallery} from './template-gallery.mjs'
import {stageSamples} from './sample-player.mjs'
import {adaptContext} from './checks/context-build.mjs'
import {adaptErrors} from './checks/adapt-errors.mjs'
import {adaptRecovery} from './bridge/recovery.mjs'
import {adaptProduction,adaptPrevis,adaptFilmResume} from './bridge/production-ui.mjs'
import {buildCanvas} from './bridge/canvas.mjs'
import {adaptMarketSkills} from './market/adapt-skills.mjs'
const root=fileURLToPath(new URL('../',import.meta.url))
const app=resolve(root,'.local/runtime/apps/web')
const replay=process.argv.includes('--replay-samples')
const bundle=replay?'reference-target':process.argv.includes('--stage') ? (process.argv.includes('--verified')?'cheapbuddy-verified':'cheapbuddy-next') : 'cheapbuddy'
const originals=new Map()
const generated=[]
const localSamples=replay||process.argv.includes('--local-samples')
function adapt(file,fn){
  const path=join(app,'src/components/fariStudio',file.endsWith('.ts') ? file : file+'.vue')
  const before=readFileSync(path,'utf8')
  const after=fn(before)
  if(before===after)throw Error('Upstream changed: '+file)
  if(!originals.has(path))originals.set(path,before)
  writeFileSync(path,after)
}
// The baseline tree is restored in finally. Both compiled bundles stay available.
try {
  for(const [name,file] of [['CBLocalSample','SamplePlayer'],['CBTemplatePolicy','TemplatePolicy'],['CBTemplateCard','TemplateCard']]){
    const path=join(app,'src/components/fariStudio',name+'.vue')
    copyFileSync(join(root,'studio',file+'.vue'),path,constants.COPYFILE_EXCL)
    generated.push(path)
  }
  const copyClips=stageSamples(root,adapt,localSamples,code=>{
    const path=join(app,'src/components/fariStudio/CBTemplateIndex.ts')
    writeFileSync(path,code,{flag:'wx'})
    generated.push(path)
  },process.argv.includes('--local-references'),replay)
  // Translate API-backed template names with the same document that owns
  // this request, even when another tab has changed the session fallback.
  adapt('../../lib/http.ts',s=>s.replace('"x-toonflow-workspace": "1"',
    '"x-toonflow-workspace": "1", "x-cb-language": document.documentElement.lang.startsWith("en") ? "en" : "zh"'))
  // CheapBuddy does not host the upstream public project directory. Keep
  // private projects local and use the existing unavailable state.
  adapt('../../pages/home/pages/home/index',s=>s.replace('  void loadExploreProjects();',''))
  adapt('../../pages/home/pages/explore/index',s=>s
    .replace('const unavailable = ref(false);','const unavailable = ref(true);')
    .replace('if (disposed || loading.value || !hasMore', 'if (unavailable.value || disposed || loading.value || !hasMore')
    .replace('<div class="toolbarActions">','<div v-if="!unavailable" class="toolbarActions">')
    .replace('<div class="categoryFilters"', '<div v-if="!unavailable" class="categoryFilters"')
    .replace('aria-live="polite">未开放</div>', `aria-live="polite">{{ words('本站暂未接入社区作品库。','The community gallery is not connected on this site.','Esta galeria da comunidade não está conectada.') }}</div>`))
  // The empty chat and shared panels import a separate upstream logo.
  const mark=readFileSync(join(root,'public/cheapbuddy-mark.svg'),'base64')
  adapt('fariStudioBrand.ts',s=>s.replace('import fariLogoUrl from "@toonflow/assets/fari-logo.png";',
    'const fariLogoUrl="data:image/svg+xml;base64,'+mark+'";'))
  for(const page of ['../../pages/home/index','../../pages/home/pages/home/index',
    'FariStudioInspiration','FariStudioProjectRail','FariStudioQuick','FariStudioPurchaseDialog']){
    adapt(page,s=>s.replaceAll('/fari/logo-symbol.png','/cheapbuddy-mark.svg'))
  }
  adaptRecovery(adapt)
  adaptErrors(adapt)
  adapt('../../pages/home/pages/trumanMap/sceneProject',adaptPrevis)
  adapt('FariStudioAtlasControls',src=>src
    .replace("capabilities.tools && toolChoice !== 'none'", "capabilities.tools && capabilities.features?.includes('parallel_tool_calls') && toolChoice !== 'none'")
    .replace('props.capabilities.tools && toolChoice.value !==', "props.capabilities.tools && props.capabilities.features?.includes('parallel_tool_calls') && toolChoice.value !==")
    .replace('Atlas 模型参数','CheapBuddy 模型参数').replace('Atlas model settings','CheapBuddy model settings')
    .replace('Atlas 原生搜索','当前分组联网检索').replace('Atlas native search','Web search in this group')
    .replace('Atlas 的公开目录未列出这条线路的采样参数。','所在分组未提供这条线路的采样参数。')
    .replace('Atlas does not list sampling controls for this route.', 'This group lists no sampling controls for this route.'))
  adaptContext(adapt)
  // Approval is interactive. A collapsed activity step has no action slot,
  // so folding this tool would leave the specialist waiting until expiry.
  adapt('studioActivity.ts',s=>s.replace('!part.tool.question && Object.hasOwn(operations, part.tool.name)',
    '!part.tool.question && part.tool.name !== "delegateStudioWork" && Object.hasOwn(operations, part.tool.name)'))
  adapt('FariStudioDelegation',src=>src.replace('Studio 积分上限','美元上限（仅文字）').replace('Studio credits maximum','USD maximum, text only'))
  adapt('FariStudioProjectA2a',src=>src
    .replace('单次积分上限','单次上限（USD）').replace('累计积分上限','累计上限（USD）')
    .replace('Credits per run','Per run (USD)').replace('Total credit limit','Total limit (USD)')
    .replace('通过此令牌启动的任务会在授权范围内使用项目所属账号的积分。','仅文字任务。使用项目账号已授权分组，授权失效时停止。')
    .replace('Requests using this token can spend the project owner’s credits within these limits.',"Text only. Uses the project owner’s selected group while authorized."))
  adapt('../agent/automationDialog',src=>src
    .replaceAll(/translate\(['"]每次运行积分上限['"]\)/g,"cbBudgetLabel('run')")
    .replaceAll(/translate\(['"]任务累计积分上限['"]\)/g,"cbBudgetLabel('total')")
    .replace('translate("保存后，任务可在授权预算内自动使用积分。")',"cbBudgetLabel('scope')")
    .replace('translate("请核对自动化任务的积分预算")',"cbBudgetLabel('check')")
    .replace('const runLimit =',`const cbBudgetLabel = (key:'run'|'total'|'scope'|'check') => ({
      run:['单次上限（USD）','Per run (USD)'],total:['累计上限（USD）','Total limit (USD)'],
      scope:['仅文字任务。当前分组授权失效时停止。','Text only. Requires active access to the selected group.'],
      check:['请核对任务预算','Check both limits.']
    })[key][locale.value.startsWith('zh')?0:1];
    const runLimit =`))
  buildCanvas(resolve(root,'.local/runtime'),adapt)
  adapt('FariStudioCanvasActions',s=>s
    .replace('查看预计积分','查看预计制作配额').replace('Estimate credits','Estimate quota')
    .replace('word("积分","credits","créditos")','word("制作配额","quota units","unidades de cota")'))
  adapt('FariStudioVideoSteps',adaptFilmResume)
  adapt('FariStudioFilmReview',s=>s
    .replace('const soundLabel=computed(()=>','const soundLabel=computed(()=>selectedVideo.value?.silentOnly || selectedVideo.value?.model.audio===false ? words.value("新镜头无声","Silent new shots","Novas cenas sem áudio") : ')
    .replace('withAudio.value && seriesVoices.value.length','withAudio.value && !selectedVideo.value?.silentOnly && selectedVideo.value?.model.audio!==false && seriesVoices.value.length')
    .replaceAll('核价不扣积分','核价免费').replaceAll('积分','制作配额')
    .replaceAll("'credits','créditos'", "'quota units','unidades de cota'")
    .replaceAll(' credits',' quota units').replaceAll('credit estimates','quota estimates'))
  adapt('../../stores/settings.ts',s=>s.replace('fariManagedTheme ? "light"', 'fariManagedTheme ? "dark"')
    .replace('fariManagedTheme ? "#c51b55"', 'fariManagedTheme ? "#50e3a4"'))
  adapt('../../pages/home/pages/home/FariStudioCredits',s=>s
    .replaceAll('可用积分','账户余额').replaceAll('Available credits','Account balance')
    .replace('获取积分','前往 CheapBuddy').replace('Get credits','Open CheapBuddy')
    .replace('credits.value.toLocaleString(locale.value)',()=> '"$" + credits.value.toFixed(2)')
    .replace('Number.isSafeInteger(balance.credits)','Number.isFinite(balance.credits)')
    .replace('url: "/api/multiTenant/user/balance"','url: "/api/cheapbuddy/balance"')
    .replace(/<a v-if="shared" class="fariStudioUpgrade"[^<]+<\/a>/,'')
    .replace(':href="creditPage"',':href="creditPage" target="_blank" rel="noopener"')
    .replace(/const creditPage = shared \?[^;]+;/,'const creditPage = document.documentElement.dataset.fariWebOrigin;'))
  adapt('FariStudioGlobalSidebar',s=>s.replace('class="brandName">FariVideo</span>', 'class="brandName">{{ words(\'AI 对话\', \'AI Chat\', \'Conversa IA\') }}</span>')
    .replace('aria-label="FariVideo"',':aria-label="words(\'AI 对话\', \'AI Chat\', \'Conversa IA\')"')
    .replaceAll('FariVideo','CheapBuddy')
    .replace('/fari/logo-symbol.png','/cheapbuddy-mark.svg')
    .replace('const creditsHref = "#/home?fariSection=purchase";','const creditsHref = props.web ? new URL("/chat/api/market/creator/earnings", props.web).href : "";')
    .replace(':href="creditsHref"',':href="creditsHref" rel="noopener" target="_blank"')
    .replace('"订阅与积分包", "Plans and credits", "Planos e créditos"','"创作者中心", "Creator center", "Central do criador"'))
  // Only offer playback for locally shipped examples. Keep the original
  // details and remix actions available even in a poster-only checkout.
  const examples=readdirSync(join(app,'public/assets/fari-showcase')).filter(f=>f.endsWith('.mp4')).map(f=>f.slice(0,-4))
  const available='const bundledExamples = new Set<string>('+JSON.stringify(examples)+');\n'
  adapt('FariStudioHomeShowcase',s=>s.replace('const clips: ShowcaseClip[]',available+'const clips: ShowcaseClip[]')
    .replace('v-if="hoveredClip === clip.file','v-if="bundledExamples.has(clip.file) && hoveredClip === clip.file')
    .replace('<span class="showcasePlay">','<span v-if="bundledExamples.has(clip.file)" class="showcasePlay">')
    .replace('{{ clip.duration }}',`{{ bundledExamples.has(clip.file) ? clip.duration : words('查看介绍','Details','Detalhes') }}`))
  adaptTemplateGallery(adapt,available)
  adapt('FariStudioSkills', adaptMarketSkills)
  adapt('FariStudioCommandPalette',s=>s
    .replace('"订阅与积分包", "Plans and credits", "Planos e créditos"', '"创作者中心", "Creator center", "Central do criador"')
    .replace('credits pricing plans billing 订阅 积分','creator earnings sales 创作者 收益')
    .replace('window.dispatchEvent(new CustomEvent("fari:studio-launch-intent", { detail: { section: "purchase" } }));',
      'const web=document.documentElement.dataset.fariWebOrigin; if(web) window.open(new URL("/chat/api/market/creator/earnings",web).href,"_blank","noopener");'))
  adapt('FariStudioProjectRail',s=>s.replace("web + '/credits'", "web + '/chat/api/market/creator/earnings'")
    .replace('"购买积分", "Buy credits", "Comprar créditos"', '"创作者中心", "Creator center", "Central do criador"'))
  adaptOnlineTemplates(adapt)
  adapt('FariStudioAgentModels',s=>s.replace('优先省积分','优先省钱').replace('Observed credits charged','Observed charges'))
  for (const component of ['Chat','CanvasNodeFrame','Finishing','Assembly','DirectorPilots']) {
    adapt('FariStudio'+component,s=>s.replaceAll('零积分','免费').replaceAll(/0\s*积分/g,'免费').replaceAll('积分','制作配额')
      .replaceAll(/(['"])credits\1\s*,\s*(['"])créditos\2/g,'"quota units","unidades de cota"')
      .replaceAll('0 credits','free').replaceAll('{0} credits','{0} quota units'))
  }
  adapt('FariStudioQuick',src=>adaptProduction(src).replace(/^[\s\S]*?(?=<script)/,s=>s.replaceAll('查看积分报价','查看制作报价').replaceAll('Get credit quote','Get production quote')
    .replaceAll('积分','制作配额').replaceAll('credits\'','quota units\'')
    .replaceAll('Calculating credits','Calculating quota').replaceAll('Credits are charged','Quota is charged')))
  adapt('FariStudioModeBar',s=>s.replaceAll('FariVideo','CheapBuddy')
    .replace('/fari/logo-symbol.png','/cheapbuddy-mark.svg')
    .replace(/const creditUrl = web \?[^;]+;/,'const creditUrl = web ? new URL("/", web).href : undefined;')
    .replace("'积分', 'Credits'","'账户余额', 'Account balance'")
    .replace("'可用积分', 'Available credits'","'账户余额', 'Account balance'")
    .replace("'获取积分', 'Get credits'","'前往 CheapBuddy', 'Open CheapBuddy'")
    .replaceAll("{{ balance ?? '—' }}",()=> "{{ balance == null ? '—' : '$' + balance.toFixed(2) }}")
    .replace('Number.isSafeInteger(data.credits)','Number.isFinite(data.credits)')
    .replace('url: "/api/multiTenant/user/balance"','url: "/api/cheapbuddy/balance"'))
  adapt('FariStudioAccountMenu',s=>s.replace('const accountName = studioDisplayName;', 'const accountName = computed(() => "CheapBuddy");')
    .replace('"订阅与积分", "Plans & credits"','"创作者中心", "Creator center"')
    .replace('if (command === "credits" && sharedStudio) {','if (command === "credits") { window.open(new URL("/chat/api/market/creator/earnings", props.web).href, "_blank", "noopener"); return; }\n  if (command === "billing" || command === "account" || command === "connect") { window.open(props.web, "_blank", "noopener"); return; }\n  if (command === "purchase" && sharedStudio) {'))
  execFileSync('bun',['run','build','--outDir','../../build/'+bundle],{cwd:app,stdio:'inherit',env:{...process.env,PATH:resolve(root,'.local/bin')+':'+process.env.PATH}})
  copyClips(join(root,'.local/runtime/build',bundle))
}finally{
  for(const path of generated)unlinkSync(path)
  for(const [path,original] of originals)writeFileSync(path,original)
}
