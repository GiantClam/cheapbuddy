// Compile the actual pinned Next page bodies and admin primitives. Only the
// Next host's session, navigation and network dependencies are supplied here.
const fs=require('node:fs'), path=require('node:path'), {createRequire}=require('node:module');
const root=path.resolve(__dirname,'../..'), work=root+'/.local/market', src=root+'/studio/fari/services';
const load=createRequire(work+'/package.json');
const esbuild=load('esbuild'), postcss=load('postcss'), tailwind=load('tailwindcss'), autoprefixer=load('autoprefixer');
const host=__dirname+'/ui-api.tsx';
const pretheme=process.env.MARKET_PRETHEME==='1';
function themeStyles(){
 const fonts=fs.readFileSync(root+'/src/site-layout.css','utf8').split(':where(:root)')[0]
  .replace(/url\('\.\/fonts\/([\w-]+\.woff2)'\)/g,(_,name)=>'url(data:font/woff2;base64,'+fs.readFileSync(root+'/src/fonts/'+name).toString('base64')+')');
 return fonts+fs.readFileSync(__dirname+'/site-theme.css','utf8');
}
async function bundle(kind, baseline){
 const operations=kind==='operations', admin=kind!=='creator', service=admin?'admin':'web', base=src+'/'+service;
 const page=operations?__dirname+'/operations.tsx':base+'/src/app/'+(admin?'(admin)/skill-market':'(app)/creator/earnings')+'/page.tsx';
 const destination=process.env.MARKET_CONTEXT_OPS==='1'?root+'/test-results/context/ops/build':
   process.env.MARKET_LOCALE_RETEST==='1'?root+'/test-results/market/segments/'+(process.env.MARKET_LABEL_CHECK==='1'?'labels':'english'):work;
 const out=destination+(baseline?'/reference':pretheme?'/pretheme':'/public');fs.mkdirSync(out,{recursive:true});
 const config=fs.existsSync(base+'/tailwind.config.ts')?base+'/tailwind.config.ts':work+'/web-tailwind.config.ts';
 const theme=load('tailwindcss/loadConfig')(config);
 const style=base+'/src/'+(admin?'app':'styles')+'/globals.css';
 const primitives=base+'/src/components/console/Primitives.tsx';
 const css=await postcss([tailwind({...theme,content:[page,...(operations?[base+'/src/app/**/*.tsx',base+'/src/components/**/*.tsx']:[]),...(admin?[primitives]:[]),__filename]}),autoprefixer]).process(fs.readFileSync(style,'utf8'),{from:style});
 fs.writeFileSync(out+'/'+kind+'.css',css.css+(operations?fs.readFileSync(__dirname+'/operations.css','utf8'):'')+(admin&&!baseline?fs.readFileSync(__dirname+'/admin.css','utf8'):'')+(baseline||pretheme?'':themeStyles()));
 const prefix=baseline?'':'/chat/api/market';
 const classes=admin?'admin-shell fv-shell min-h-[100dvh]':'';
 const note=baseline?'':'<aside id="market-source" style="padding:8px 18px;background:#302819;color:#ffedc1;font-size:13px;text-align:center">CheapBuddy · 本地模拟市场　仅使用测试额度，未接通制作钱包或真实收付款</aside>';
 fs.writeFileSync(out+'/'+kind+'.html',`<!DOCTYPE html><html lang="zh-CN"${baseline||pretheme?'':' data-fv-theme="navy"'}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${admin?'技能市场管理':'创作者中心'}</title><link rel="stylesheet" href="${prefix}/assets/${kind}.css"></head><body class="${classes}">${note}<div id="app" class="${admin?'mx-auto w-full max-w-[1520px] flex-1 px-7 pb-16 pt-6 max-md:px-3.5 max-md:py-4':''}"></div><script defer src="${prefix}/assets/${kind}.js"></script></body></html>`);
 const aliases=['next/link','next/navigation','@/lib/admin-locale','@/lib/account','@/lib/api','@/lib/site','@/lib/native-privacy','@/components/console/ConsoleContext','@/components/credits/credit-account-request','@/stores/auth-store','@/stores/locale-store'];
 await esbuild.build({
  tsconfigRaw:{compilerOptions:{jsx:"react-jsx"}},bundle:true,minify:true,charset:"utf8",jsx:"automatic",nodePaths:[work+'/node_modules'],outfile:out+'/'+kind+'.js',
  stdin:{resolveDir:work,loader:'tsx',contents:`
   import {createRoot} from "react-dom/client";import Page from "${page}";import {initialize} from "${host}";
   const el=document.getElementById("app");
   initialize().then(()=>createRoot(el).render(<Page/>)).catch(e=>{el.textContent=e.message});
  `},
  define:{'__MARKET_PRETHEME__':String(pretheme),'__MARKET_REFERENCE__':String(baseline),'process.env.NEXT_PUBLIC_API_URL':JSON.stringify(prefix+'/api/v1'),'process.env.NODE_ENV':'"production"'},
  alias:{'react':work+'/node_modules/react','react-dom':work+'/node_modules/react-dom','lucide-react':work+'/node_modules/lucide-react',...Object.fromEntries(aliases.map(key=>[key,host])),'@':base+'/src'},
  plugins:[{name:'server-session',setup(build){
    if(operations&&!baseline)build.onLoad({filter:/aliyun-safety-policy-panel[.]tsx$/},args=>{
      const body=fs.readFileSync(args.path,'utf8')
       .replace(/Controls Alibaba Cloud content safety[^"]+/,'This is a local policy simulation. It supports deterministic fixtures and never sends files to cloud moderation.')
       .replace(/控制全站阿里云内容安全审核[^"]+/,'仅对本机测试请求生效。策略用于演练通过、拦截和超时，不会把文本或素材发往云端。')
       .replace('Server ready (','Local fixture ready (').replace('服务端已就绪（','本机测试服务已就绪（')
       .replaceAll('阿里云','本机模拟').replaceAll('全站','本机').replaceAll('Alibaba Cloud','local')
       .replace(/\bAliyun\b/g,'local');
      return {contents:body,loader:'tsx'};
    });
    if(operations&&!baseline)build.onLoad({filter:/aliyun-safety-libraries-panel[.]tsx$/},args=>{
      const body=fs.readFileSync(args.path,'utf8')
       .replace('Dual-Region Sync','Disconnected').replace('新加坡 · 上海双地域直连','本地模拟 · 未接通')
       .replace(/Manage Alibaba Cloud Content Moderation 2.0[^"]+/,'Remote libraries are unavailable locally. No records will be sent or synchronized.')
       .replace(/直接对接阿里云内容安全 2.0[^"]+/,'本机未接入云端词库和图库，无法查询或同步外部记录。')
       .replace('disabled={libsLoading || kwLoading || imgLoading}', 'disabled')
       .replace(/href="https:[^"]+lexiconManage"/,'aria-disabled="true"');
      if(body.includes('https://yundun.console.aliyun.com/'))throw Error('Unreviewed external safety URL');
      return {contents:body,loader:'tsx'};
    });
    if(operations&&!baseline)build.onLoad({filter:/Primitives[.]tsx$/},args=>({
      contents:require('./operations-locale.cjs').render(fs.readFileSync(args.path,'utf8'),args.path),loader:'tsx'
    }));
    build.onLoad({filter:/page\.tsx$/},args=>{
     let body=fs.readFileSync(args.path,'utf8');
     if(!baseline && kind==='admin'){
       // A sticky overlay hides the page-level notice during a failed review.
       const drawers=/{(selected(?:Review|Payout|Refund|Flag)) && \(\s*<div className="space-y-4 text-xs">/g;
       if((body.match(drawers)||[]).length!==4) throw Error('Unknown pinned review drawer layout');
       body=body.replace(drawers,'$&\n            {error && <div className="cb-drawer-error" role="alert">{error}</div>}')
          .replace(/onClose=\{\(\) => setSelected(Review|Payout|Refund|Flag)\(null\)\}/g,'onClose={() => { setError(""); setSelected$1(null) }}');
     }
     // Export travels through the same authenticated proxy. No bearer in JS.
     body=body.replace('Authorization: `Bearer ${session.access_token}`','"X-Cheapbuddy-Screen-Owner": String(session.user.id)');
     if(!baseline)body=body.replaceAll('阿里云内容安全审核','模拟内容审核').replaceAll('Aliyun Content Safety','Simulated content checks').replaceAll('FariVideo','CheapBuddy').replaceAll('farivideo-creator-entries','cheapbuddy-creator-entries');
     if(!baseline&&operations)body=body.replace('configured={policy ? policy.configured : true}','configured={false}')
       .replaceAll('一键同步线上模型','同步本机模型清单').replaceAll('同步线上成本价','同步本机成本记录')
       .replace('聚合全端已接入模型（Shared Studio 路由 · Mind/DashScope 模板网关 · 策略库），实时管控计价毛利、会员档位门控、路由与熔断','查看本机模型与成本快照，管理档位、路由和熔断。本站分组和供应商决定可执行模型。')
       .replace('解除熔断后，Gateway 将立即恢复该模型的积分预占与调用放行。','解除熔断后，仍须通过本站账号、分组和密钥检查。此操作不会增加余额或恢复已失效的授权。')
       .replace('开启熔断后，Gateway /studio/credits/reserve 将立即拒绝该模型并返回 503 MODEL_DISABLED，保护用户积分与体验。','开启熔断后，本机工作台从新目录和新请求中移除此模型。在途制作仍按原请求号核对。')
       .replace('回滚将覆盖当前全部模型档位、熔断状态与路由策略，并立即同步至 Gateway 与 Studio。','回滚将覆盖本机全部模型档位、熔断状态与路由记录，不改动本站正式费率与历史账单。')
       .replace('保存后 Gateway <code>/studio/credits/reserve</code> 立即按新档位强拦截，Studio 前端同步更新解锁角标。','未接通的会员档位会被本机工作台拦截，本站费率和余额保持不变。');
     if(!baseline&&!admin)body=body
       .replace(/我已阅读并同意《CheapBuddy 创作者 Skill 市场协议 v1.0》[^"]+/, '我确认使用本机模拟协议 v1.0 测试发布。原创归属创作者本人，不签订真实协议。')
       .replace('I accept the CheapBuddy Creator Skill Marketplace Agreement v1.0.', 'I acknowledge the local creator terms simulation v1.0. No real agreement is made.')
       .replace(/买家可使用标准充值包与付费会员积分[^"]+/,'本机仅接受有凭证的测试积分，合格月付按 100%、年付当月按 80% 记入。本站会员和余额尚未接通。实际制作另行报价，不扣创作者收益。')
       .replace(/Buyers unlock your Skill once using eligible Web credit packs[^"]+/,'Only verified test credits apply. Site membership and wallet balances are disconnected. Production is quoted separately and does not reduce creator earnings.')
       .replace('充值可购积分包 →','查看模拟市场说明 ↑').replace('Top up eligible credits →','Local market details ↑')
       .replace('尚未在 Studio 产生首次有效执行交付的付费订单','尚未受理首条技能消息的付费订单')
       .replace('have not yet produced a first Studio turn delivery','have no accepted skill message')
       .replace('case "PAYOUT_PROFILE_MISSING":',`case "PAYOUT_FROZEN": return zh ? "此账户暂时冻结提现" : "Payouts are frozen on this account";
         case "PAYOUT_REQUEST_DISABLED": return zh ? "提现申请已暂停" : "Payout requests are paused";
         case "PAYOUT_PROFILE_MISSING":`);
     if(operations&&!baseline){
       // Give the billing-unit selector a full row at phone width.
       body=body.replace(/grid grid-cols-3 gap-2.5(?=">\s*<div>\s*<label className="fv-label">成本单位)/,'grid grid-cols-3 gap-2.5 cb-cost-inputs');
       body=require('./operations-locale.cjs').render(body,args.path);
     }
     return {contents:body,loader:'tsx'};
    });
  }}]
 });
}
(async()=>{for(const baseline of [true,false])for(const kind of (process.argv[2]?[process.argv[2]]:['creator','admin','operations']))await bundle(kind,baseline)})().catch(err=>{console.error(err);process.exitCode=1});
