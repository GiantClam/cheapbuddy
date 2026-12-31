import React from "react";
import {translateAdmin} from "../fari/services/admin/src/lib/admin-locale";
const root = process.env.NEXT_PUBLIC_API_URL!;
const selectedLanguage = new URLSearchParams(location.search).get("lang") || navigator.language;
const locale = /^en/i.test(selectedLanguage) ? "en" : "zh-CN";
document.documentElement.lang = locale;
if (!__MARKET_REFERENCE__) {
  const operations=location.pathname.endsWith('/admin/operations');
  const creator=location.pathname.endsWith('/creator/earnings');
  document.title=(locale==='en' ? operations?'Operations':creator?'Creator center':'Market admin'
    : operations?'运营后台':creator?'创作者中心':'市场管理')+' · CheapBuddy';
}
const banner = document.getElementById("market-source");
if (banner && locale === "en") banner.textContent = "CheapBuddy · Local market simulation. Test credits only. No production funds or external payments.";
const state = {user: null as {id:number,role:string}|null, loadFromStorage(){}};
export const useAuthStore = Object.assign((select:Function)=>select(state), {getState:()=>state});
export const useLocaleStore = (select:Function)=>select({locale});
const adminText=(text:string,values?:Record<string,string|number>)=>__MARKET_REFERENCE__?text:translateAdmin(text,locale,values);
export const useAdminI18n = ()=>({locale,t:adminText});
const day=(days:number)=>new Date(Date.now()-days*86400000).toISOString().slice(0,10);
export const useConsoleFilters = ()=>({from:day(6),to:day(0),refreshNonce:0});
export const isNativePrivacySurface = ()=>false;
export const currentAccountSession = ()=>state.user ? {user:state.user} : null;
export const studioLaunchPath = ({listingId=""}={})=>"/chat/?listingId="+(/^mkt\.[a-f0-9]{24}$/.test(listingId)?listingId:"skills");
// Purchasable skill sources must be positively mapped. There is no conversion
// from CheapBuddy studio execution funds, and no payment UI in local mode.
export const WEB_CREDIT_PACKS = "#market-source";
export default function LocalLink({href,children,...attrs}:any) {
  if(location.pathname.endsWith('/admin/operations') && href.startsWith('/')) {
    const view=href.split(/[?#]/)[0].slice(1);
    if(!['tasks','audit','image-safety','studio-analytics','model-center','providers'].includes(view))return <span {...attrs} aria-disabled="true" title={locale==='en'?'Unavailable locally':'本地未接入'}>{children}</span>;
    href='?view='+view+'&lang='+locale+'&'+new URL(href,location.origin).searchParams.toString();
  }
  return <a {...attrs} href={href==="/personal"?"/chat/":href}>{children}</a>;
}
export async function initialize(){
  const res=await fetch(root+"/session",{cache:"no-store"});
  if(!res.ok)throw new Error(locale==="en"?"Sign in to the marketplace.":"需要登录市场账号");
  const identity=await res.json();
  state.user=identity.user;
  if(banner&&!__MARKET_PRETHEME__){
    banner.textContent=locale==='en'?'Local simulation. Test credits only. No external payments.':'本地模拟市场，仅使用测试积分，未接通真实收付款。';
    const nav=document.createElement('nav');
    const link=(href:string,label:string)=>{
      const a=document.createElement('a');
      a.href=href.startsWith('/chat/api/market/')?href+'?lang='+locale:href;
      a.textContent=label;
      if(location.pathname===href)a.setAttribute('aria-current','page');
      nav.append(a);return a;
    }
    const brand=link('/chat/','Cheap');
    const accent=document.createElement('span');accent.textContent='Buddy';brand.append(accent);
    link('/chat/api/market/creator/earnings',locale==='en'?'Creator center':'创作者中心');
    if(identity.user.role==='admin')link('/chat/api/market/admin/skill-market',locale==='en'?'Market admin':'市场管理');
    if(identity.operator)link('/chat/api/market/admin/operations',locale==='en'?'Operations':'运营后台');
    banner.prepend(nav);
  }
}
async function request(path:string, body?:any, method=body===undefined?"GET":"POST"){
  if(!state.user) throw new Error(locale==="en"?"Sign in to continue.":"请先登录");
  const response = await fetch(root+path,{
    method, cache:"no-store",credentials:"same-origin",
    headers:{"Content-Type":"application/json","X-Cheapbuddy-Screen-Owner":String(state.user.id)},
    body:body===undefined?undefined:JSON.stringify(body)
  });
  const result=await response.json().catch(()=>null);
  if(!__MARKET_REFERENCE__ && !response.ok && result?.error?.field==='provider_ref' && result.error.message?.includes('No matching isolated payout receipt'))
    throw new Error(locale==='en'?'No matching local payout receipt. Check the reference and amount.':'未找到匹配的本地付款回执，请核对回执号和金额。');
  if(!response.ok||!result?.success) throw new Error(result?.error?.message || "市场请求失败 ("+response.status+")");
  return result;
}
export async function creditAccountRequest(path:string,body:any,owner:number,method?:string) {
  if (!state.user || owner!==state.user.id) throw new Error("账号已切换，请刷新页面");
  return (await request(path,body,method)).data;
}
const admin="/admin/skill-market";
export const api={
  adminSkillMarketOverview:()=>request(admin+"/overview"),
  adminSkillMarketReview:(id:number,body:any)=>request(admin+"/reviews/"+id,{...body,decision:body.decision==="changes_requested"?"needs_changes":body.decision}),
  adminSkillMarketVerifyTax:(id:number,body:any)=>request(admin+"/creators/"+id+"/verify-tax",body),
  adminSkillMarketAdvancePayout:(id:number,body:any)=>request(admin+"/payouts/"+id+"/advance",body),
  adminSkillMarketResolveRefund:(id:number,body:any)=>request(admin+"/refunds/"+id+"/resolve",body),
  adminSkillMarketToggleFlag:(key:string,body:any)=>request(admin+"/flags/"+encodeURIComponent(key),body,"PUT"),
}

const searchParams=new URLSearchParams(location.search);
export const useSearchParams=()=>searchParams;
function params(obj:Record<string,any>){
 return '?'+new URLSearchParams(Object.entries(obj).filter(([,v])=>v!==undefined&&v!=="all"&&v!=="") as [string,string][]);
}
let modelRevision: string|null = null;
async function ops(path:string,body?:unknown,method=(body==null?'GET':'POST')){
 if(!state.user) throw new Error("Session required");
 const revision=path.startsWith('models')&&method!=='GET'&&modelRevision!=null?{'X-Cheapbuddy-Model-Revision':modelRevision}:{};
 const res=await fetch(root+'/admin/operations/'+path,{method,cache:'no-store',headers:{...revision,'Content-Type':'application/json','X-Cheapbuddy-Screen-Owner':String(state.user.id)},body:body==null?undefined:JSON.stringify(body)});
 const result=await res.json().catch(()=>null);
 if(res.ok&&path==='models'&&method==='GET')modelRevision=res.headers.get('x-cheapbuddy-model-revision');
 if(res.ok&&path.startsWith('models')&&method!=='GET'&&Number.isSafeInteger(result?.data?.revision))modelRevision=String(result.data.revision);
 if(res.status===409&&path.startsWith('models'))throw new Error(locale==='en'?'Model policy changed. Refresh to review.':'模型配置版本已变更，请刷新后重新核对。');
 if(!res.ok||!result||result.success===false)throw new Error(result?.error?.message || (typeof result?.error==='string'?result.error:'HTTP '+res.status));
 return result;
}
export const controlAudit=()=>ops('controls');
export const applyControl=(body:unknown)=>ops('controls',body);
export const reconciliation=()=>ops('reconciliation');
export const productionReviews=(status:string,before?:number)=>ops('production-reviews'+'?status='+encodeURIComponent(status)+(before?'&before='+before:''));
export const checkProduction=(body:unknown)=>ops('production-reviews',body);
const unavailable=async()=>{throw new Error(locale==='en'?'Unavailable in the local simulation':'本地模拟未连接外部服务')};
Object.assign(api,{
 consoleModelCenter:()=>ops('models'),
 adminGetProviders:()=>ops('providers'),
 consoleProviders:()=>ops('health'),
 consoleCreateModel:(v:any)=>ops('models',v),
 consoleSyncModels:(v:any)=>ops('models/sync',v),
 consoleUpdateModel:(id:number,v:any)=>ops('models/'+id,v,'PUT'),
 consoleToggleKillSwitch:(id:number,v:any)=>ops('models/'+id+'/kill-switch',v,'PATCH'),
 consoleRollbackModelRevision:(rev:number,reason:string)=>ops('models/revisions/'+rev+'/rollback',{reason}),
 consoleUpdateRouting:(surface:string,v:any)=>ops('models/routing/'+encodeURIComponent(surface),v,'PUT'),
 consoleUnifiedLogs:(obj:any)=>ops('logs'+params(obj)),
 adminListTasks:(obj:any)=>ops('tasks'+params(obj??{})),
 adminGetTask:(id:number)=>ops('tasks/'+id),
 adminDeleteTask:unavailable,adminRetryTask:unavailable,
 consoleAuditLogs:(obj:any)=>ops('audit-logs'+params(obj)),
 consoleStudioAnalytics:(obj:any)=>ops('usage'+params(obj)),
 imageSafety:(qs:URLSearchParams)=>ops('image-safety?'+qs),
 imageSafetyPolicy:(q:string)=>ops('image-safety/policy'+params({q})),
 updateImageSafetyPolicy:(enabled:boolean,reason:string)=>ops('image-safety/policy',{enabled,reason},'PUT'),
 updateImageSafetyMode:(mode:string,reason:string)=>ops('image-safety/policy',{mode,reason},'PUT'),
 updateImageSafetyRuntimeConfig:(config:any,reason:string)=>ops('image-safety/policy',{mode:config.mode,runtime_config:config,reason},'PUT'),
 consoleUsers:({q}:{q:string})=>ops('image-safety/users'+params({q})),
 addImageSafetyWhitelist:(payload:{user_id?:number,target?:string,targets?:string[],note?:string})=>ops('image-safety/whitelist',payload),
 removeImageSafetyWhitelist:(id:number)=>ops('image-safety/whitelist/'+id,{},'DELETE'),
 imageSafetyLibraries:unavailable,imageSafetyImages:unavailable,imageSafetyKeywords:unavailable,
 addImageSafetyKeywords:unavailable,addImageSafetyImageFile:unavailable,addImageSafetyImageURL:unavailable,
 deleteImageSafetyKeywords:unavailable,deleteImageSafetyImages:unavailable,
 studioSettings:async()=>{
   const {data}=await reconciliation();
   const routes=(data.bridge?.quotes??[]).map((q:any)=>({id:q.groupId+'-'+q.model,type:'text',target:'backend',providerId:'cheapbuddy-'+q.groupId,upstreamModelId:q.model,publicId:q.model,label:q.model,enabled:true,costPrice:null,salePrice:q.input!==null&&q.output!==null?{mode:'perMillionTokens',currency:'USD',input:String(q.input),output:String(q.output)}:null}));
   return {routes,available:[]}
 },
})
export class AdminApiError extends Error {}
export function publicUrl(input:string) {
  if(!input)return '';
  try{const u=new URL(input,location.origin); return u.origin===location.origin && u.pathname.startsWith('/chat/') ? u.href : ''}catch{return ''}
}
