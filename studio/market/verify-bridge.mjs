import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {marketMethods,proxyMarket} from './bridge.mjs';
const host=process.env.MKT_TEST_SERVER;
assert.match(host,/^http:\/\/127\.0\.0\.1:\d+$/);
const original=globalThis.fetch;
globalThis.fetch=async (input,init)=>{
  const url=new URL(input);
  assert.equal(url.origin,'http://127.0.0.1:4726');
  return original(host+url.pathname+url.search,init);
};
const service=(id)=>marketMethods(async()=>id,{deliveryRoot:process.env.MKT_TEST_SPOOL});
const author=service(101),buyer=service(102);
const vendor=async (path,opts={})=>original(host+'/api/v1'+path,{...opts,headers:{Authorization:'Bearer '+process.env.CB_MARKET_SECRET,'X-Cheapbuddy-User-Id':'103','Content-Type':'application/json'}});
const overview=async()=> (await (await vendor('/admin/skill-market/overview')).json()).data;
const title='本地工作台市场测试';
const response=await author.skillMarketPublish({title,summary:'三镜头视觉脚本',scenario:'本地样例',tags:['脚本'],category:'video',deliverable_stage:'script_only',instructions:'1. 先确认题材\n2. 起草脚本',estimated_run_credits:12,agreement_version:'v1.0',is_free:true,price_usd:'0',submit_now:true});
assert.ok(response.listing);
const review=(await overview()).reviews.find(r=>r.title===title);
assert.ok(review);
const approved=await vendor('/admin/skill-market/reviews/'+review.review_id,{method:'POST',body:JSON.stringify({decision:'approved',feedback:'local review'})});
assert.equal(approved.status,200);
const market=await buyer.skillMarketCatalog({category:'video',q:title});
const id=market.market[0].listing_id;
assert.equal(market.market[0].title,title);
assert.equal(market.market[0].instructions,undefined);
const q=await buyer.skillMarketQuote(id);
assert.equal(q.unlock_credits,0);
const buy=await buyer.skillMarketOrder({quote_id:q.quote_id,accept_license:true,idempotency_key:'cheapbuddy-local-unlock'});
assert.ok(buy.entitlement);
const resolved=await buyer.skillMarketResolve(id);
assert.ok(resolved.instructions);assert(!("receipt_order" in resolved));
await buyer.skillMarketMarkDelivered(id,resolved);
await assert.rejects(service(105).skillMarketResolve(id),{status:403});
const app=createServer(async(req,res)=>{
 if(!await proxyMarket(req,res,102)) {res.writeHead(404);res.end();}
});
await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
try{
 const get=path=>original('http://127.0.0.1:'+app.address().port+'/chat/api/market/'+path);
 for (const [path,expected] of Object.entries({'api/v1/me/skill-orders':200,'api/v1/studio/skills/resolve':404,'api/v1/admin/skill-market/overview':403,'creator/earnings':200,'assets/creator.css':200,'admin/skill-market':403,'api/v1/credits':404})){
  const resp=await get(path);
  assert.equal(resp.status,expected,path);
  if(path==='api/v1/me/skill-orders'){
    const data=await resp.json();
    assert.ok(data.data[0].first_delivered_at);
  }
 }
 delete process.env.CB_MARKET_SECRET;
 assert.equal((await get('api/v1/session')).status,503);
 console.log('Verified 6 Studio gateway methods, async identity, first-delivery, buyer HTML, CSS, closed admin and private calls.');
} finally {app.closeAllConnections();app.close();}
