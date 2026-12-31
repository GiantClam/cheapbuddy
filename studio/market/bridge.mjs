// This module runs only in the authenticated app server or the Studio worker.
// Credentials are never placed in HTML, client storage or a browser response.
import {acceptance} from './delivery-store.mjs';
import {accessDenied} from './access-denied.mjs';
const upstream = 'http://127.0.0.1:4726';
const prefix = '/chat/api/market/';
const error = (status, message) => Object.assign(new Error(message), {status});
const listing = value => {
  if (typeof value !== 'string' || !/^mkt\.[a-f0-9]{24}$/.test(value)) throw error(400,'Invalid skill identifier');
  return value;
};
function headersFor(user) {
  const secret = process.env.CB_MARKET_SECRET;
  if (!secret) throw error(503,'Market service unavailable');
  const id = String(user ?? '');
  if (!/^[1-9]\d{0,18}$/.test(id) || typeof user==='number' && !Number.isSafeInteger(user)) throw error(401,'Account required');
  return {'Authorization':'Bearer '+secret, 'X-Cheapbuddy-User-Id':id, 'Content-Type':'application/json'};
}
export async function canReviewProduction({userId}, action, screenOwner) {
  if (!['list','reconcile'].includes(action)) return false;
  const response=await fetch(upstream+'/api/v1/session',{
    headers:headersFor(userId),redirect:'error',signal:AbortSignal.timeout(5000)
  });
  if (!response.ok) return false;
  const result=await response.json();
  return Number.isSafeInteger(result.user?.id) && result.operator===true &&
    (screenOwner===undefined || String(result.user.id)===screenOwner);
}
export function marketMethods(getUserId,{deliveryRoot}={}) {
  const bindings=new WeakMap();
  async function request(path, body, signal, user) {
    signal?.throwIfAborted();
    const timeout = AbortSignal.timeout(12000);
    const headers = {...headersFor(user ?? await getUserId()), 'X-Cheapbuddy-Caller':'studio'};
    const response = await fetch(upstream+'/api/v1/studio/skills/'+path,{
      method:body===undefined?'GET':'POST', headers, redirect:'error',
      body:body===undefined?undefined:JSON.stringify(body),
      signal:signal?AbortSignal.any([timeout,signal]):timeout,
    });
    const payload = await response.json().catch(()=>null);
    if (!response.ok || payload?.success!==true) throw error(response.ok?502:response.status,payload?.error?.message || 'Market request failed');
    return payload.data;
  }
  return {
    skillMarketCatalog({category='', q='', signal}={}) { return request('catalog?'+new URLSearchParams({category,q}), undefined, signal); },
    skillMarketPublish(input) { return request('publish', input ?? {}); },
    skillMarketQuote(id) { return request(listing(id)+'/quotes', {}); },
    skillMarketOrder(input) { return request('orders', input ?? {}); },
    async skillMarketResolve(id) {
      const owner=String(await getUserId());
      const result=await request('resolve',{listing_id:listing(id)},undefined,owner);
      const order=String(result.receipt_order??'');
      delete result.receipt_order;
      if(!/^(0|[1-9]\d{0,18})$/.test(order)||result.listing_id!==id)throw error(502,'Unbound market order');
      bindings.set(result,{id,owner,order});
      return result;
    },
    async skillMarketMarkDelivered(id,resolved) {
      // The Fari agent fires this hook without awaiting it. Persist before the
      // first await, with the owner and order from this exact server turn.
      const binding=bindings.get(resolved);
      if(!binding || binding.id!==id){console.warn('MARKET_DELIVERY_UNBOUND');return;}
      if(binding.order==='0')return; // creator preview without a purchase
      const event=acceptance(binding.order,id,binding.owner,deliveryRoot);
      for(let n=0;n<3;n++){
        try {await request('delivered',event.body,undefined,binding.owner);event.log('confirmed');return;}
        catch(e){
          if(n===2||e.status<500){
            event.log('handoff_pending');
            console.warn('MARKET_DELIVERY_UNCONFIRMED',event.body.event_id,e.status||503);
            return;
          }
          await new Promise(done=>setTimeout(done,125*(n+1)));
        }
      }
    },
  };
}
const accessible = /^\/(?:creator\/earnings|admin\/skill-market|assets\/(?:admin|creator)\.(?:js|css)|api\/v1\/(?:session|skills(?:\/[a-z0-9.-]+(?:\/quotes)?)?|skill-orders(?:\/[0-9]+\/refund-requests)?|me\/(?:skill-orders|skills(?:\/[a-z0-9.-]+\/visibility)?)|creator\/(?:profile|payout-profile|listings(?:\/[a-z0-9.-]+\/stop-sales)?|skill-drafts|earnings|entries|payouts|payout-quotes)|admin\/skill-market\/(?:overview|reviews\/[0-9]+|creators\/[0-9]+\/verify-tax|payouts\/[0-9]+\/advance|refunds\/[0-9]+\/resolve|flags\/[a-z_]+)))$/;
const opsPath = /^\/(?:admin\/operations|assets\/operations\.(?:js|css)|api\/v1\/admin\/operations\/(?:models(?:\/(?:sync|revisions(?:\/[0-9]+\/rollback)?|routing\/[a-z0-9_-]+|[0-9]+(?:\/kill-switch)?))?|providers|health|logs|usage|audit-logs|tasks(?:\/[0-9]+)?|image-safety(?:\/(?:policy|users|whitelist(?:\/[0-9]+)?))?|controls|reconciliation))$/;
export async function proxyMarket(req,res,userId,options) {
  if (!req.url?.startsWith(prefix)) return false;
  const fail=(status,message)=>{
    res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});
    res.end(JSON.stringify({success:false,error:{message}}));return true;
  };
  try {
    const u = new URL(req.url, 'http://localhost');
    const path = u.pathname.slice(prefix.length-1);
    if (!u.pathname.startsWith(prefix) || !(accessible.test(path)||opsPath.test(path))) return fail(404,'Unknown market endpoint');
    if(!['GET','POST','PUT','PATCH'].includes(req.method)&&!(req.method==='DELETE'&&opsPath.test(path))) return fail(405,'Invalid method');
    if(req.headers['sec-fetch-site']==='cross-site')return fail(403,'Origin denied');
    const headers=headersFor(await userId);
    const revision=req.headers['x-cheapbuddy-model-revision'];
    if(revision&&/^\d+$/.test(revision))headers['X-Cheapbuddy-Model-Revision']=revision;
    const owner=req.headers['x-cheapbuddy-screen-owner'];
    if(owner) headers['X-Cheapbuddy-Screen-Owner']=String(owner);
    let body;
    if(req.method!=='GET'){
      if(req.headers.origin && new URL(req.headers.origin).host!==req.headers.host) return fail(403,'Origin denied');
      if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||''))return fail(415,'Expected JSON');
      let size=0;
      const chunks=[];
      for await(const chunk of req) {
        size+=chunk.length;
        if(size>512*1024)return fail(413,'Market request too large');
        chunks.push(Buffer.from(chunk));
      }
      body=Buffer.concat(chunks);
    }
    const response=await fetch(upstream+u.pathname.slice(prefix.length-1)+u.search,{
      headers,method:req.method,body,redirect:'error',signal:AbortSignal.timeout(15000),
    });
    const allowed=['content-type','content-disposition','cache-control','content-security-policy','x-content-type-options','x-cheapbuddy-market','x-cheapbuddy-model-revision'];
    let buffer=Buffer.from(await response.arrayBuffer());
    if(req.method==='GET'&&response.status===403&&['/admin/skill-market','/admin/operations'].includes(path)
       && (req.headers.accept||'').includes('text/html')) {
      const code=JSON.parse(buffer.toString())?.error?.code;
      if(code==='MARKET_ADMIN_REQUIRED'||code==='OPERATOR_REQUIRED')return accessDenied(req,res,path);
    }
    // Only the permission-checked operator endpoint may read the local journal.
    if(req.method==='GET' && path==='/api/v1/admin/operations/reconciliation' && response.status===200) {
      const {operatorJournal}=await import('./operations-journal.mjs');
      const data=JSON.parse(buffer.toString());
      data.data.bridge=await operatorJournal(options);
      buffer=Buffer.from(JSON.stringify(data));
    }
    res.writeHead(response.status,Object.fromEntries([...response.headers].filter(([k])=>allowed.includes(k))));
    res.end(buffer);return true;
  }catch(e){return fail(e.status||503,'Market unavailable');}
}
