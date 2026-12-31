import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
import {planFor} from './recipe.mjs'

const dir = fileURLToPath(new URL('../../.local/remix/',import.meta.url))
const rows = JSON.parse(readFileSync(join(dir,'catalog.json'),'utf8'))
const row = id => rows.find(r=>r.id===id)
const params = r => JSON.parse(r.default_params)
const steps = id => planFor(row(id)).steps
const blocked = {
  ASSETS_MISSING:[163,164,165,182,204,205,206,230,232],
  SOUNDTRACK_REQUIRED:[233,234,235],
  SOURCE_VIDEO_REQUIRED:[231],
  LEGACY_WORKFLOW:[56,57,58,62],
}

test('Each published template has one deterministic classification, never a payment authorization',()=>{
  assert.equal(rows.length,161)
  assert.equal(new Set(rows.map(r=>r.id)).size,161)
  const versions={}, references={}
  for (const r of rows) {
    const plan=planFor(r)
    const raw=params(r)
    assert.deepEqual(plan,planFor({...r,default_params:raw}))
    assert.deepEqual(raw,params(r),'planning must not reorder or rewrite the original recipe')
    const reason=Object.entries(blocked).find(([,ids])=>ids.includes(r.id))?.[0]??null
    assert.equal(plan.reason,reason,r.slug)
    assert.equal(plan.candidate,reason===null)
    assert.equal('authorized' in plan,false)
    if (reason) {
      assert.deepEqual(plan.steps,[])
      continue
    }
    const version=raw.replication.version
    const limit=Math.max(...plan.steps.slice(0,2).map(s=>s.inputs.length))
    versions[version]=(versions[version]??0)+1
    references[limit]=(references[limit]??0)+1
  }
  assert.deepEqual(versions,{1:83,2:60,3:1})
  assert.deepEqual(references,{1:1,2:131,3:11,4:1})
})

test('All compatible plans preserve sorted upload slots, original scene files, exact chronology and request duration',()=>{
  let authored=0, previous=0, differentDuration=0
  for (const r of rows) {
    const plan=planFor(r)
    if (!plan.candidate) continue
    const c=params(r).replication
    assert.equal(plan.seconds,c.duration)
    assert.ok(plan.seconds>=4 && plan.seconds<=15)
    if (r.target_duration_ms!==plan.seconds*1000) differentDuration++
    const photos=c.inputs.map(s=>s.slot_index).sort((a,b)=>a-b).map(n=>'photo:'+n)
    const base=c.scene_image_url || r.detail_url
    const [one,two,video]=plan.steps
    if (r.id===60) {
      assert.deepEqual(one.inputs,[base])
      assert.deepEqual(two.inputs,photos)
    } else {
      assert.deepEqual(one.inputs,[base,...photos])
      assert.deepEqual(two.inputs,[c.last_scene_image_url || one.kind,...photos])
      if (c.last_scene_image_url) authored++
      else previous++
    }
    assert.deepEqual(plan.steps.map(s=>s.kind),r.id===69?['last','first','video']:['first','last','video'])
    assert.deepEqual(video.inputs,['first','last'])
    for (const frame of [one,two]) {
      for (const ref of frame.inputs.filter(v=>v.startsWith('/'))) {
        assert.match(ref,/^\/chat\/remix\/media\/[a-z0-9-]+\.(jpg|webp|png)$/)
        assert.ok(readFileSync(join(dir,'media',ref.split('/').at(-1))).length>0)
      }
      assert.match(frame.prompt,/central 56%/)
      assert.match(frame.prompt,/9:16/)
      for (const [,n] of frame.prompt.matchAll(/\bIMAGE (\d+)\b/gi)) assert.ok(Number(n)<=frame.inputs.length,r.slug)
      for (const subject of c.subjects) assert.ok(frame.prompt.includes('Role '+subject.id+'.'),r.slug)
    }
    assert.match(video.prompt,/silent 9:16/)
    assert.ok(video.prompt.includes('exactly '+c.duration+' seconds'))
    assert.doesNotMatch(video.prompt,/\bIMAGE \d+\b|source video/i)
    for (const step of plan.steps) {
      assert.ok([...step.prompt].length<=(step.kind==='video'?7000:10000))
      assert.doesNotMatch(step.prompt,/audio|soundtrack|music|song|bossa nova|音效|音频|配乐|声音|音轨|原视频UI|器乐|打击乐|合成器节拍|授权 disco|鼓点|@图片|@图|@视频|720p|720×1280|30fps/i)
      assert.doesNotMatch(step.prompt,/https?:\/\/|\/chat\/remix\/|photo:\d+/i)
    }
  }
  assert.deepEqual({authored,previous,differentDuration},{authored:58,previous:85,differentDuration:76})
})

test('Independent endpoints, reversed generation and multiple identity sources are never conflated',()=>{
  const [opening,ending,film]=steps(60)
  assert.match(opening.prompt,/independent fictional performer/)
  assert.doesNotMatch(opening.prompt,/in IMAGE 2|Only the sole person|Redraw the whole person/)
  assert.match(ending.prompt,/adult identity in IMAGE 1/)
  assert.doesNotMatch(ending.prompt,/IMAGE 2/)
  assert.match(film.prompt,/complete occlusion/)
  const [last,first]=steps(69)
  assert.deepEqual(last.inputs,[row(69).detail_url,'photo:1'])
  assert.deepEqual(first.inputs,['last','photo:1'])
  assert.equal(last.prompt.match(/supplies this role \(parent_child\)/g).length,2)
  assert.equal(steps(152)[0].prompt.match(/supplies this role \(couple\)/g).length,2)
  const trio=steps(225)
  for (const s of trio.slice(0,2)) {
    assert.deepEqual(s.inputs.slice(1),['photo:1','photo:2','photo:3'])
    for (const n of [2,3,4]) assert.ok(s.prompt.includes('in IMAGE '+n+' supplies this role'))
    assert.ok(s.prompt.includes('Use IMAGE 1 as the exact source endpoint'))
  }
  const edit=params(row(225))
  edit.replication.inputs.reverse()
  assert.deepEqual(planFor({...row(225),default_params:edit}).steps,trio)
  assert.equal(steps(190)[1].inputs[0],'first')
  assert.equal(steps(207)[1].inputs[0],'first')
  assert.match(steps(185)[0].prompt,/supporting role distinct/)
  assert.match(steps(136)[0].prompt,/in IMAGE 3 supplies this role \(pet\)/)
  assert.match(steps(70)[0].prompt,/fur markings/)
  assert.doesNotMatch(steps(70)[0].prompt,/Redraw the whole person/)
  assert.match(steps(86)[2].prompt,/8.27–9.82秒/)
  assert.match(steps(127)[2].prompt,/五、严格禁止事项/)
  assert.ok(steps(127)[2].prompt.includes('exactly 10 seconds'))
})

test('Invalid or incomplete recipes fail closed, including ambiguous slot and media references',()=>{
  const invalid=(patch,id=225)=>{
    const r=row(id)
    const p=params(r)
    patch(p.replication)
    const plan=planFor({...r,default_params:p})
    assert.equal(plan.candidate,false)
    assert.deepEqual(plan.steps,[])
  }
  for(const patch of [
    {version:4},{enabled:false},{duration:3},{duration:8.2},{duration:16},{aspect_ratio:'16:9'},
    {resolution:'1080p'},{mode:'edit'},{video_model:'MiniMax-H3'},{image_model:'gpt-image-2.5'},
    {model_policy:'global'},{first_prompt:''},{last_prompt:null},{video_prompt:'a'.repeat(7001)},
    {subjects:[null]},{inputs:[]},{inputs:[null]},{independent_first_frame:'true'},
    {last_frame_framing:'unknown'},{priority_frame:'unknown'},{fixed_soundtrack:'special'},
    {source_video_url:'required'},{scene_image_url:'../cover.jpg'},{last_scene_image_url:row(69).detail_url},
    {scene_image_url:'/chat/remix/media/christmas-family-dance-../cover.jpg'},
  ]) invalid(c=>Object.assign(c,patch))
  invalid(c=>c.inputs[0].slot_index=2)
  invalid(c=>c.inputs[0].kind='family')
  invalid(c=>c.subjects[0].input_slot=0)
  invalid(c=>c.subjects[0].id=c.subjects[1].id)
  invalid(c=>delete c.subjects[0].first_state)
  invalid(c=>c.independent_first_frame=false,60)
  invalid(c=>c.priority_frame='last',60)
  assert.equal(planFor({default_params:'{'}).reason,'UNSUPPORTED_RECIPE')
  assert.equal(planFor(null).candidate,false)
  assert.equal(planFor({...row(69),workflow:{...row(69).workflow,privateLastFrame:true}}).reason,'ASSETS_MISSING')
})
