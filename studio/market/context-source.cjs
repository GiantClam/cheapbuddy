// Compile two additional source pages from the local pinned Fari components.
// Authentication and the role roster are fixtures. No admin sign-in is sent.
const fs=require('node:fs'), path=require('node:path')
const root=path.resolve(__dirname,'../..'), work=root+'/.local/market', base=root+'/studio/fari/services/admin/src'
const load=require('node:module').createRequire(work+'/package.json')
const out=root+'/test-results/context/ops/build'
const fixture=`
import React from 'react'
import {translateAdmin} from "${base}/lib/admin-locale";
const locale=navigator.language.startsWith('en')?'en':'zh-CN'
document.documentElement.lang=locale
export const useAdminI18n=()=>({locale,t:(k,v)=>translateAdmin(k,locale,v)})
export const useRouter=()=>({replace:()=>{throw Error("No navigation expected")}})
export const useAuthStore=select=>select({setAuth(){throw Error('Wrong user')}})
export const api={
  login:async()=>({data:{user:{role:'user'}}}),
  consoleRoles:async()=>({data:{total_admins:1,super_admins:1,scoped_admins:0,active_admins:1,audit_events_30d:1,
      members:[{id:103,email:'operator@example.invalid',username:'Studio operator',is_active:true,admin_scope:'',role_label:'admin',last_login_at:'2026-12-30T08:00:00Z',audit_actions_30d:1}]}})
}
export default function Link(props){return <a {...props}/>}
`
const alias=['next/link','next/navigation','@/lib/admin-locale','@/lib/api','@/stores/auth-store']
async function run(view){
 await load('esbuild').build({bundle:true,jsx:'automatic',charset:'utf8',nodePaths:[work+'/node_modules'],outfile:out+'/'+view+'.js',
  stdin:{resolveDir:work,loader:'tsx',contents:`
   import {createRoot} from "react-dom/client";import Page from "${base}/app/(admin)/${view}/page";
   createRoot(document.getElementById('app')).render(<Page/>)
  `},define:{'process.env.NODE_ENV':'"production"'},
  alias:{'react':work+'/node_modules/react','react-dom':work+'/node_modules/react-dom','lucide-react':work+'/node_modules/lucide-react','@':base},
  plugins:[{name:'fixture',setup(build){
    build.onResolve({filter:/.*/},args=>alias.includes(args.path)?{path:'host',namespace:'private'}:undefined)
    build.onLoad({filter:/.*/,namespace:'private'},()=>({contents:fixture,loader:'tsx',resolveDir:work}))
  }}]})
 const login=view==='login'
 fs.writeFileSync(out+'/'+view+'.html',`<!doctype html><html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/assets/operations.css"><body class="admin-shell fv-shell min-h-[100dvh]"><div id="app" class="${login?'':'mx-auto w-full max-w-[1520px] flex-1 px-7 pb-16 pt-6 max-md:px-3.5 max-md:py-4'}"></div><script src="/assets/${view}.js"></script></body></html>`)
}
Promise.all(['roles','login'].map(run)).catch(e=>{console.error(e);process.exitCode=1})
