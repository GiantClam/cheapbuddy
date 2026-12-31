// V09 visual fixtures render the original Vue SFC, not a replica. Supply only
// the local route, session, API transport and the global i18n hooks.
const fs=require('node:fs'), path=require('node:path'), {createRequire}=require('node:module');
const root=path.resolve(__dirname,'../..'), work=root+'/.local/market';
const vendors=root+'/studio/fari/services/web/toonflow/deploy/modes/ui';
const runtime=root+'/.local/runtime/apps/web', applied=runtime+'/src/components/fariStudio';
const load=createRequire(work+'/package.json'), esbuild=load('esbuild');
const {parse,compileScript,compileStyle}=createRequire(runtime+'/package.json')('vue/compiler-sfc');
const host=`import {ref,computed} from "vue";
import {createStudioWords} from "./studioLabels";
export const locale=ref(document.documentElement.lang),translate=x=>x, currentUser=ref({id:1}),publicWeb=ref(true);
export const words=computed(()=>createStudioWords(locale.value,translate));
export const studioActionWords=words,failure=e=>e.message;
export const useRoute=()=>({query:Object.fromEntries(new URLSearchParams(location.search))});
export const useRouter=()=>({replace:()=>{}});
export const isStudioSafetyRejection=()=>false,showStudioSafetyRejection=()=>{},studioUploadSafetyEnabled=()=>false;
export default async function http({method,url,data,params,signal}){
 const query=new URLSearchParams(Object.entries(params??{}).filter(x=>x[1]!==undefined));
 const result=await fetch(url+'?'+query,{method,body:data&&JSON.stringify(data),headers:{"content-type":"application/json"},signal});
 const json=await result.json();
 if(!result.ok)throw new Error(json?.error?.message??(typeof json?.error==="string"?json.error:"Unavailable"));return json.data;
}`;
(async()=>{
const {adaptMarketSkills}=await import('./adapt-skills.mjs');
for(const baseline of [true,false]){
 const dir=baseline?vendors:applied, out=work+(baseline?'/reference':'/public');
 const filename=dir+'/FariStudioSkills.vue';
 const raw=fs.readFileSync(filename,'utf8');
 const {descriptor}=parse(baseline?raw:adaptMarketSkills(raw),{filename});
 const id='data-v-cheapbuddy';
 const compiled=compileScript(descriptor,{id,inlineTemplate:true});
 const css=compileStyle({source:descriptor.styles[0].content,filename,id,scoped:true});
 if(css.errors.length)throw css.errors[0];
 fs.writeFileSync(out+'/skills.css',fs.readFileSync(runtime+'/node_modules/element-plus/dist/index.css','utf8')+'body{margin:0;font:14px system-ui;background:white}button,input,textarea{font:inherit}button{border:none;background:none;cursor:pointer}*{box-sizing:border-box}'+css.code);
 await esbuild.build({tsconfigRaw:{compilerOptions:{}},bundle:true,minify:true,charset:"utf8",outfile:out+'/skills.js',nodePaths:[runtime+'/node_modules'],alias:{vue:runtime+'/node_modules/vue'},
  define:{'process.env.NODE_ENV':'"production"',__VUE_OPTIONS_API__:'true',__VUE_PROD_DEVTOOLS__:'false',__VUE_PROD_HYDRATION_MISMATCH_DETAILS__:'false'},
  stdin:{contents:`import {createApp} from "vue";import {ElDialog} from "element-plus";import Skills from "skills-sfc";Skills.__scopeId="${id}";createApp(Skills,{active:true}).component("ElDialog",ElDialog).mount("#app")`,resolveDir:dir},
  plugins:[{name:'local-vue-shell',setup(build){
    build.onResolve({filter:/^skills-sfc$/},()=>({path:'component',namespace:'stub'}));
    build.onResolve({filter:/^(vue-router|@toonflow\/i18n\/vue|@\/lib\/http|@\/stores\/multiTenant|\.\/studio|\.\/studioUploadSafety)$/},()=>({path:'host',namespace:'stub'}));
    build.onResolve({filter:/^\.\/kernel\/studioDramaDirector$/},()=>({path:applied+'/kernel/studioDramaDirector.ts'}));
    build.onLoad({filter:/.*/,namespace:'stub'},a=>({contents:a.path==='host'?host:compiled.content,loader:'ts',resolveDir:dir}));
  }}]})
}
})().catch(e=>{console.error(e);process.exitCode=1});
