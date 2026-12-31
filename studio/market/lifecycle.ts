// Called inside an authenticated, extracted Fari workspace, with the original
// personal-skill store, market router and agent acceptance hook.
export async function roundtrip({call,users,gateway,resolve,accept,assert,randomUUID}){
  const skill={name:'两段式本地分镜',summary:'规划镜头与生成封面',scenario:'本地出图测试',tags:['分镜'],instructions:'先确定两个镜头，再确认是否需要封面。'}
  const result=await call(101,'POST','personalSkills/importFile',{filename:'local.json',content:JSON.stringify(skill)})
  const saved=await call(101,'POST','personalSkills',{fields:result.fields})
  const entry={source_skill_id:saved.id,source_revision:1,title:skill.name,scenario:skill.scenario,
   summary:skill.summary,tags:skill.tags,is_free:false,price_usd:'20.00',deliverable_stage:'media_proposal',
   estimated_run_credits:45,preview_video_url:'https://sample.invalid/preview.mp4'}
  await call(101,'POST','marketSkills/publish',entry)
  const record=(await gateway(103,'admin/skill-market/overview')).reviews.find(x=>x.title===skill.name)
  await gateway(103,'admin/skill-market/reviews/'+record.review_id,{decision:'approved',feedback:'isolated fixture'})
  const id=record.listing_id
  const snapshot=await call(1,'GET','marketSkills?category=video')
  assert.equal(snapshot.market.find(x=>x.listing_id===id).unlock_credits,2000)
  assert(!JSON.stringify(snapshot).includes(skill.instructions))
  for(const user of [1,2]){
    const q=await call(user,'POST','marketSkills/quote',{listing_id:id})
    assert.equal(q.unlock_credits,2000)
    const order={quote_id:q.quote_id,accept_license:true,idempotency_key:randomUUID()}
    await call(user,'POST','marketSkills/order',order)
    await call(user,'POST','marketSkills/order',order)
    const ledger=await gateway(user,'me/skill-orders')
    assert.equal(ledger.length,1)
    assert(!ledger[0].first_delivered_at)
  }
  await users.run(1,async()=>{
    const resolved=await resolve(id)
    assert.equal(resolved.instructions,skill.instructions)
    const turn=accept(id,resolved)
    turn.items.push({type:'message',id:'accepted',message:{role:'user',content:'本地镜头草案'}})
    turn.sendUserMessage();turn.sendUserMessage()
    await Promise.all(turn.pending)
    assert.equal(turn.pending.length,1)
  })
  assert((await gateway(1,'me/skill-orders'))[0].first_delivered_at)
  assert(!(await gateway(2,'me/skill-orders'))[0].first_delivered_at)
  console.log('LIFECYCLE: two paid entitlements, one original Studio acceptance, second untouched')
}
