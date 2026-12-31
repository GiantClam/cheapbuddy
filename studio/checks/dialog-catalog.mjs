// Use the same published card data and creator ordering as the pinned Vue UI.
import {motionCards} from '../../.local/runtime/apps/web/src/components/fariStudio/motion/catalog.mjs'
import {motionCategories} from '../../.local/runtime/apps/web/src/components/fariStudio/motion/categories.mjs'
import {opuscarCards} from '../../.local/runtime/apps/web/src/components/fariStudio/opuscar/catalog.mjs'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const records=JSON.parse(readFileSync('test-results/studio/template-stage.json'))
const motion=motionCards(), groups=[opuscarCards(),...motionCategories.map(c=>motion.filter(row=>row.category.slug===c.slug))]
const order=[]
for(let n=0;n<Math.max(...groups.map(g=>g.length));n++) for(const group of groups)if(group[n])order.push(group[n])
assert.equal(order.length,578)
const title=(c,l)=>c.localized_names?.[l]||c.name
const data=records.map(({id,code,engine,family})=>{
 const item=order.find(c=>id===(c.motion?'motion.':'opuscar.')+c.slug)
 assert(item,code)
 const lang=l=>({name:title(item,l),category:title(item.category,l),
    rank:order.filter(c=>title(c,l)===title(item,l)).indexOf(item)})
 return {id,code,engine,family,zh:lang('zh-CN'),en:lang('en'),search:item.name,rawId:item.id}
})
assert.equal(new Set(data.map(i=>i.rawId)).size,578)
console.log(JSON.stringify(data))
