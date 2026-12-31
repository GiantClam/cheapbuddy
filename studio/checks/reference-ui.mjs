// Mount the shipped Vue gallery and details in isolation. The only injected
// services are locale, the inert signed-in user, telemetry and an empty remote
// catalogue. All 578 entries come from the original local catalogue functions.
import {createRequire,stripTypeScriptTypes} from 'node:module'
import {mkdirSync,readFileSync,writeFileSync,copyFileSync} from 'node:fs'
import {join,resolve,dirname} from 'node:path'
import {createHash} from 'node:crypto'
import {adaptTemplateGallery} from '../template-gallery.mjs'
import {stageSamples} from '../sample-player.mjs'
const root=process.cwd(),web=resolve('.local/runtime/apps/web')
const ui=join(web,'src/components/fariStudio')
const require=createRequire(join(web,'package.json'))
const {parse,compileScript,compileStyle}=require('vue/compiler-sfc')
const text=f=>readFileSync(f,'utf8')
const hash=s=>createHash('sha256').update(s).digest('hex')
for(const side of ['fari','cheapbuddy']){
  const out=resolve('.local/reference-ui',side),target=side==='cheapbuddy'
  const put=(name,data)=>{mkdirSync(dirname(join(out,name)),{recursive:true});writeFileSync(join(out,name),data)}
  const sources={},files={},icons=new Set()
  let css=text(join(web,'node_modules/element-plus/dist/index.css'))+
    '\n*{box-sizing:border-box}body{font-family:system-ui,sans-serif;margin:0 auto;padding:16px;max-width:1190px;color:var(--el-text-color-primary);background:var(--el-bg-color-page)}button,input{font:inherit}button{cursor:pointer}'
  for(const name of ['FariStudioTemplatePreview.vue','FariStudioHomeTemplates.vue','FariStudioGalleryMedia.vue','FariStudioMotionArtwork.vue','studioGalleryMedia.ts','studioMotionCatalog.ts','studioCatalog.ts','studioLabels.ts']){
    files[name]=text(join(ui,name))
    if(/const localReferences:|\bcbView\b|CBTemplateCard/.test(files[name]))throw Error('Wait for the local app build to restore '+name)
    sources[name]=hash(files[name])
  }
  const adapt=(name,apply)=>{
    const key=name.endsWith('.ts')?name:name+'.vue'
    if(Object.hasOwn(files,key))files[key]=apply(files[key])
  }
  if(target){
    for(const name of ['SamplePlayer','TemplatePolicy','TemplateCard'])files['CB'+(name==='SamplePlayer'?'LocalSample':name)+'.vue']=text('studio/'+name+'.vue')
    stageSamples(root,adapt,false,code=>files['CBTemplateIndex.ts']=code,true)
    adaptTemplateGallery(adapt,true,'const bundledExamples=new Set<string>();\n')
  }
  for(const [name,source] of Object.entries(files)){
    const id='data-v-'+hash(name).slice(0,8)
    let code=source
    if(name.endsWith('.vue')){
      const {descriptor,errors}=parse(source,{filename:name})
      if(errors.length)throw errors[0]
      const sfc=compileScript(descriptor,{id,inlineTemplate:true,genDefaultAs:'__sfc'})
      code=sfc.content+"\n__sfc.__scopeId='"+id+"';export default __sfc"
      for(const st of descriptor.styles){
        const res=compileStyle({source:st.content,id,filename:name,scoped:st.scoped})
        if(res.errors.length)throw res.errors[0]
        css+='\n'+res.code
      }
      for(const m of source.matchAll(/\bIcon[A-Z]\w*\b/g))icons.add(m[0])
    }
    put(name.replace(/\.ts$/,''),stripTypeScriptTypes(code,{mode:'transform'}).replace('from "./studioInspirationMedia.json";','from "./studioInspirationMedia.json" with {type:"json"};'))
  }
  for(const name of ['studioTemplateMarker.mjs','opuscar/catalog.mjs','opuscar/brief-copy.mjs','motion/catalog.mjs','motion/categories.mjs','motion/delivery.mjs','motion/templates.json','motion/previews.json','studioInspirationMedia.json'])put(name,text(join(ui,name)))
  for(const name of ['createVueComponent','defaultAttributes',...Array.from(icons,n=>'icons/'+n)])put(name+'.mjs',text(join(web,'node_modules/@tabler/icons-vue/dist/esm',name+'.mjs')))
  put('icons.js',[...icons].map(n=>"export {default as "+n+"} from './icons/"+n+".mjs'").join('\n'))
  put('vue.js',text(join(web,'node_modules/vue/dist/vue.esm-browser.prod.js')))
  put('studio',`import {ref,computed} from 'vue'
export const locale=ref(document.documentElement.lang),currentUser=ref({id:43,role:"user"})
import {createStudioWords} from './studioLabels'
export const words=computed(()=>createStudioWords(locale.value)),emitStudioTelemetryEvent=()=>{}`)
  put('index.html',`<!doctype html><html class="fari-tv-managed" theme-mode="${target?'dark':'light'}" data-fari-shared-studio="1"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css">
<script type="importmap">{"imports":{"vue":"/vue.js","@tabler/icons-vue":"/icons.js","@toonflow/i18n/vue":"/studio","@/stores/multiTenant":"/studio"}}</script>
<div id="app"></div><script>document.documentElement.lang=location.search==='?en'?'en':'zh-CN'</script>
<script type="module">
import {createApp,h,ref,shallowRef} from 'vue'
import Gallery from './FariStudioHomeTemplates.vue'
import Preview from './FariStudioTemplatePreview.vue'
const dialog=ref(),catalog={categories:shallowRef([]),templates:shallowRef([]),failed:ref(false),loading:ref(false),load(){}}
const active=ref(true)
createApp({setup(){return ()=>[h(Gallery,{catalog,active:active.value,onPreview:t=>{dialog.value.open(t);active.value=false}}),
h(Preview,{ref:dialog,onDismiss:()=>{dialog.value.close();active.value=true}})]}}).mount('#app')
</script>`)
  put('style.css',css+(target?'\n'+text('studio/theme.css'):''))
  put('sources.json',JSON.stringify({sources,components:Object.fromEntries(Object.keys(files).map(n=>[n,hash(files[n])])),css:hash(text(join(out,'style.css')))},null,2))
}
